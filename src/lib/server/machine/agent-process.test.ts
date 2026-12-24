import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
	agentEnvironment,
	cleanOutput,
	FALLBACK_IDENTITY,
	MCP_TIMEOUT_MS,
	OutputTail,
	readLines,
	secretValues,
	studioMcpAnswers
} from './agent-process';

const never = new AbortController().signal;

describe('the check of the studio MCP endpoint', () => {
	it('gives up after 10 s on an endpoint that does not answer', async () => {
		const server = createServer(() => {});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		try {
			expect(MCP_TIMEOUT_MS).toBe(10_000);
			expect(await studioMcpAnswers(origin, 't', never, { timeoutMs: 100 })).toBe(false);
		} finally {
			server.closeAllConnections();
			server.close();
		}
	});

	it('asks with the run token at /mcp of the studio and follows no redirect', async () => {
		const send = vi.fn<typeof fetch>(async () => new Response('{"protocolVersion":"x"}'));

		expect(await studioMcpAnswers('https://studio.example.com', 'tok', never, { send })).toBe(true);

		const [url, init] = send.mock.calls[0];
		expect(url).toBe('https://studio.example.com/mcp');
		expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
		expect(new Headers(init!.headers).get('authorization')).toBe('Bearer tok');
	});
});

describe('an MCP endpoint that answers with a failure', () => {
	it('does not count, whatever its body says', async () => {
		const send = async () => new Response('{"protocolVersion":"x"}', { status: 500 });

		expect(await studioMcpAnswers('https://studio.example.com', 't', never, { send })).toBe(false);
	});
});

describe('the check of a run that is ended meanwhile', () => {
	it('is given up at once', async () => {
		const stop = new AbortController();
		const send: typeof fetch = (_url, init) =>
			new Promise((_resolve, reject) =>
				init!.signal!.addEventListener('abort', () => reject(new Error('aborted')))
			);
		const answer = studioMcpAnswers('https://studio.example.com', 't', stop.signal, { send });

		stop.abort();

		expect(await answer).toBe(false);
	}, 2_000);
});

describe('the error output that is kept', () => {
	it('is the last 64 KB, however much the agent writes', () => {
		const tail = new OutputTail();

		for (let i = 0; i < 100; i++) tail.add(Buffer.alloc(10_000, 'x'));

		expect(tail.text()).toHaveLength(64 * 1024);
	});
});

describe('the lines of an agent', () => {
	const collect = (maxBytes: number, chunks: (string | Buffer)[]) => {
		const stream = new PassThrough();
		const lines: string[] = [];
		const tooLong = vi.fn();
		readLines(stream, maxBytes, (line) => lines.push(line), tooLong);
		for (const chunk of chunks) stream.write(chunk);
		return { lines, tooLong };
	};

	it('puts together what arrives in pieces, also a character cut in two', () => {
		const bytes = Buffer.from('ä1\nb\nrest');
		const { lines } = collect(100, [bytes.subarray(0, 1), bytes.subarray(1)]);

		expect(lines).toEqual(['ä1', 'b']);
	});

	it.each([
		['one piece', ['ok\n123456\nlater\n']],
		['several pieces without an end', ['ok\n123', '456', 'later\n']]
	])('stops once at a line over the limit that comes in %s', (_case, chunks) => {
		const { lines, tooLong } = collect(5, chunks);

		expect(lines).toEqual(['ok']);
		expect(tooLong).toHaveBeenCalledTimes(1);
	});
});

describe('the values that are kept out of the error output', () => {
	it('include a secret the runner passes on under a name like the forced ones', () => {
		const agent = { command: 'agent', args: [], env: {} };
		const env = agentEnvironment(
			{ GIT_TOKEN: 'git-token-value', GITHUB_TOKEN: 'hub-token-value' },
			['GIT_TOKEN', 'GITHUB_TOKEN'],
			agent,
			FALLBACK_IDENTITY
		);

		expect(secretValues(env, agent)).toEqual(
			expect.arrayContaining(['git-token-value', 'hub-token-value'])
		);
		expect(secretValues(env, agent)).not.toContain('/dev/null');
		expect(secretValues(env, agent)).toContain(env.OPENCODE_SERVER_PASSWORD);
	});
});

describe('the inline opencode config of an agent', () => {
	const inline = (env: Record<string, string>, runnerEnv: Record<string, string> = {}) =>
		agentEnvironment(
			runnerEnv,
			Object.keys(runnerEnv),
			{ command: 'agent', args: [], env },
			FALLBACK_IDENTITY
		).OPENCODE_CONFIG_CONTENT;
	const denied = { action: 'question', resource: '*', effect: 'deny' };
	const allowed = { action: 'question', resource: '*', effect: 'allow' };

	it('switches the question tool off when the owner sets none', () => {
		expect(JSON.parse(inline({}))).toEqual({ permission: { question: 'deny' } });
	});

	it.each(['agent.env', 'the runner environment'])(
		'keeps the model and rules set in %s and puts the denial last',
		(source) => {
			const own = {
				OPENCODE_CONFIG_CONTENT: JSON.stringify({
					model: 'mine/own-model',
					permission: { question: 'allow', '*': 'allow', bash: 'ask' },
					permissions: [allowed]
				})
			};

			const config = JSON.parse(source === 'agent.env' ? inline(own) : inline({}, own));

			expect(config.model).toBe('mine/own-model');
			expect(Object.entries(config.permission)).toEqual([
				['*', 'allow'],
				['bash', 'ask'],
				['question', 'deny']
			]);
			expect(config.permissions).toEqual([allowed, denied]);
		}
	);

	it('keeps a single permission for everything and still denies the question tool', () => {
		const config = JSON.parse(inline({ OPENCODE_CONFIG_CONTENT: '{"permission":"allow"}' }));

		expect(Object.entries(config.permission)).toEqual([
			['*', 'allow'],
			['question', 'deny']
		]);
	});

	it.each(['{"model":"mine/own-model", // comment\n}', 'null'])(
		'passes on %j unchanged, which it cannot add to',
		(text) => {
			expect(inline({ OPENCODE_CONFIG_CONTENT: text })).toBe(text);
		}
	);
});

describe('error output that goes to studio', () => {
	const clean = (raw: string) => cleanOutput(raw, (text) => text, []);

	it('keeps relative paths and addresses, and no absolute path', () => {
		expect(clean('./src/a.ts ../KS-1/b https://studio.example.com/mcp (/var/lib/x/y:3)')).toBe(
			'./src/a.ts ../KS-1/b https://studio.example.com/mcp (<path>:3)'
		);
	});

	it('is cut to 2 KB between characters', () => {
		const tail = clean(`a${'€'.repeat(1000)}`);

		expect(tail).toBe('€'.repeat(682));
	});
});
