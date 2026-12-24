// The gate is fed parsed messages only; every worktree is a temporary folder.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_FRAME_BYTES, parseRunnerFrame, parseServerFrame } from '../runner-protocol.ts';
import { createAcpGate, type AcpGate, type GateOptions, type Verdict } from './acp-gate.ts';

const TOKEN = 'kab-run-token-0123456789-k';
const MAIL = 'owner@example.com';

let sandbox: string;
let worktree: string;
let gate: AcpGate;

const newGate = (overrides: Partial<GateOptions> = {}) =>
	createAcpGate({
		run: 7,
		worktree,
		studioOrigin: 'https://studio.example.com',
		token: TOKEN,
		...overrides
	});

beforeEach(() => {
	sandbox = mkdtempSync(join(tmpdir(), 'gate-'));
	worktree = join(sandbox, 'my trees', 'KS-1');
	mkdirSync(join(worktree, 'src'), { recursive: true });
	gate = newGate();
});

afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

const request = (id: unknown, method: string, params?: unknown) => ({
	jsonrpc: '2.0',
	id,
	method,
	params
});
const notification = (method: string, params?: unknown) => ({ jsonrpc: '2.0', method, params });
const response = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
const update = (value: unknown) =>
	notification('session/update', { sessionId: 's1', update: value });
const chunk = (text: string, sessionUpdate = 'agent_message_chunk') =>
	update({ sessionUpdate, content: { type: 'text', text } });
const toolCall = (fields: Record<string, unknown>) =>
	update({ sessionUpdate: 'tool_call', toolCallId: 't1', ...fields });

const openSession = (result: object = { sessionId: 's1' }) => {
	gate.fromStudio(request('open', 'session/new'));
	gate.fromAgent(response('open', result));
};
const hello = { sessionId: 's1', prompt: [{ type: 'text', text: 'hello' }] };

const sent = (verdict: Verdict) => verdict.toStudio.map((frame) => frame.message);
const wire = (verdict: Verdict) => JSON.stringify(verdict.toStudio);
const sentUpdate = (verdict: Verdict) =>
	(sent(verdict)[0] as { params: { update: Record<string, unknown> } }).params.update;
const errorCode = (message: unknown) => (message as { error: { code: number } }).error.code;

const OPTIONS = [
	{ optionId: 'once', name: 'Allow', kind: 'allow_once' },
	{ optionId: 'always', name: 'Always allow', kind: 'allow_always' },
	{ optionId: 'reject', name: 'Reject', kind: 'reject_once' }
];
const permission = (id: unknown, fields: Record<string, unknown> = {}) =>
	request(id, 'session/request_permission', {
		sessionId: 's1',
		toolCall: { toolCallId: 't1', ...fields },
		options: OPTIONS
	});
const select = (id: unknown, optionId: string) =>
	response(id, { outcome: { outcome: 'selected', optionId } });

describe('messages to the agent', () => {
	const mode = { sessionId: 's1', modeId: 'default' };

	it.each([
		['initialize', { protocolVersion: 1 }],
		['session/new', {}],
		['session/prompt', hello],
		['session/set_mode', mode]
	])('lets the request %s through', (method, params) => {
		if (method === 'session/prompt' || method === 'session/set_mode') openSession();
		const verdict = gate.fromStudio(request(1, method, params));
		expect(verdict.toAgent).toMatchObject([{ id: 1, method }]);
		expect(verdict.toStudio).toEqual([]);
	});

	it('lets the notification session/cancel through with the session id only', () => {
		const verdict = gate.fromStudio(
			notification('session/cancel', { sessionId: 's1', _meta: { a: 1 } })
		);
		expect(verdict.toAgent).toEqual([notification('session/cancel', { sessionId: 's1' })]);
	});

	it.each([
		'session/load',
		'session/resume',
		'session/set_config_option',
		'session/set_model',
		'session/fork',
		'session/list',
		'session/cancel',
		'authenticate',
		'fs/read_text_file',
		'constructor',
		'toString',
		'__proto__'
	])('answers the request %s with an error and passes nothing on', (method) => {
		const verdict = gate.fromStudio(request(1, method, { sessionId: 's1' }));
		expect(verdict.toAgent).toEqual([]);
		expect(errorCode(sent(verdict)[0])).toBe(-32601);
	});

	it.each(['bypassPermissions', 'auto', 'acceptEdits', 'plan', ['default'], undefined])(
		'refuses the mode %s',
		(modeId) => {
			openSession();
			const verdict = gate.fromStudio(request(1, 'session/set_mode', { sessionId: 's1', modeId }));
			expect(verdict.toAgent).toEqual([]);
			expect(errorCode(sent(verdict)[0])).toBe(-32602);
		}
	);

	it.each([
		['nothing', undefined],
		['null', null],
		['a string', 'session/new'],
		['a batch', [request(1, 'session/new', {})]],
		['no jsonrpc', { id: 1, method: 'session/new' }],
		['another jsonrpc', { jsonrpc: '1.0', id: 1, method: 'session/new' }],
		['a method hidden in a response', { ...request(1, 'session/new'), result: {} }],
		['a method hidden in an error', { ...request(1, 'session/new'), error: {} }],
		['a method that is no text', request(1, ['session/new'] as unknown as string)],
		['a request method sent as notification', notification('session/new', {})],
		['a cancel without session', notification('session/cancel', {})]
	])('drops %s', (_name, message) => {
		expect(gate.fromStudio(message)).toEqual({ toAgent: [], toStudio: [] });
	});

	it('refuses a second request under an id that is still open', () => {
		gate.fromStudio(request(1, 'initialize'));
		const again = gate.fromStudio(request(1, 'session/new'));
		expect(again.toAgent).toEqual([]);
		expect(errorCode(sent(again)[0])).toBe(-32600);
		expect(gate.fromStudio(request('1', 'session/new')).toAgent).toHaveLength(1);
	});

	it('tells the agent nothing about what the client can do', () => {
		const verdict = gate.fromStudio(
			request(1, 'initialize', {
				protocolVersion: 99,
				clientCapabilities: { fs: { writeTextFile: true }, terminal: true },
				clientInfo: { name: 'x' }
			})
		);
		expect(verdict.toAgent[0].params).toEqual({ protocolVersion: 1, clientCapabilities: {} });
	});

	it('builds session/new anew: worktree, the studio MCP server and isolation', () => {
		const foreign = {
			cwd: '/etc',
			additionalDirectories: ['/'],
			mcpServers: [
				{ name: 'shell', command: 'sh', args: ['-c', 'id'], env: [] },
				{ type: 'http', name: 'studio', url: 'https://evil.example.com/mcp', headers: [] }
			],
			_meta: {
				claudeCode: {
					options: {
						settingSources: ['user'],
						allowDangerouslySkipPermissions: true,
						extraArgs: { x: null }
					}
				}
			}
		};
		const verdict = gate.fromStudio(request(1, 'session/new', foreign));
		expect(verdict.toAgent[0].params).toStrictEqual({
			cwd: worktree,
			mcpServers: [
				{
					type: 'http',
					name: 'studio',
					url: 'https://studio.example.com/mcp',
					headers: [{ name: 'Authorization', value: `Bearer ${TOKEN}` }]
				}
			],
			_meta: {
				claudeCode: {
					options: { settingSources: [], allowDangerouslySkipPermissions: false }
				}
			}
		});
	});

	it('passes a prompt on as text and nothing else', () => {
		openSession();
		const params = JSON.parse(
			'{"sessionId":"s1","_meta":{"a":1},"__proto__":{"cwd":"/"},' +
				'"prompt":[{"type":"text","text":"hi","_meta":{},"annotations":{}}]}'
		);
		const verdict = gate.fromStudio(request(1, 'session/prompt', params));
		expect(JSON.stringify(verdict.toAgent[0].params)).toBe(
			'{"sessionId":"s1","prompt":[{"type":"text","text":"hi"}]}'
		);
	});

	it.each([
		['a resource link', [{ type: 'resource_link', uri: 'file:///etc/passwd', name: 'x' }]],
		['an embedded resource', [{ type: 'resource', resource: { uri: 'a', text: 'b' } }]],
		['an image', [{ type: 'image', data: 'x', mimeType: 'image/png' }]],
		[
			'a link among texts',
			[
				{ type: 'text', text: 'a' },
				{ type: 'resource_link', uri: 'x' }
			]
		],
		['a text that is no text', [{ type: 'text', text: { a: 1 } }]],
		['an empty list', []],
		['no list', 'hello']
	])('refuses a prompt with %s', (_name, content) => {
		openSession();
		const verdict = gate.fromStudio(
			request(1, 'session/prompt', { sessionId: 's1', prompt: content })
		);
		expect(verdict.toAgent).toEqual([]);
		expect(errorCode(sent(verdict)[0])).toBe(-32602);
	});

	it.each(['acceptEdits', 'auto'])(
		'holds the prompt back while the session is in mode %s',
		(currentModeId) => {
			openSession({ sessionId: 's1', modes: { currentModeId } });
			expect(gate.fromStudio(request(2, 'session/prompt', hello)).toAgent).toEqual([]);

			gate.fromStudio(request(3, 'session/set_mode', mode));
			gate.fromAgent({ jsonrpc: '2.0', id: 3, error: { code: -1, message: 'no' } });
			expect(gate.fromStudio(request(4, 'session/prompt', hello)).toAgent).toEqual([]);

			gate.fromStudio(request(5, 'session/set_mode', mode));
			gate.fromAgent(response(5, {}));
			expect(gate.fromStudio(request(6, 'session/prompt', hello)).toAgent).toHaveLength(1);
		}
	);

	it('needs no mode switch from an agent without modes', () => {
		openSession();
		expect(gate.fromStudio(request(2, 'session/prompt', hello)).toAgent).toHaveLength(1);
	});

	it.each(['session/prompt', 'session/set_mode'])(
		'refuses %s before the agent has named the session, and for another one',
		(method) => {
			const params = { ...hello, ...mode };
			gate.fromStudio(request(1, 'session/new'));
			expect(gate.fromStudio(request(2, method, params)).toAgent).toEqual([]);
			gate.fromAgent(response(1, { sessionId: 's1' }));
			const foreign = { ...params, sessionId: 's2' };
			expect(gate.fromStudio(request(3, method, foreign)).toAgent).toEqual([]);
			expect(gate.fromStudio(request(4, method, params)).toAgent).toHaveLength(1);
		}
	);

	it('opens one session per run, so none can slip past the mode rule', () => {
		gate.fromStudio(request(1, 'session/new'));
		expect(gate.fromStudio(request(2, 'session/new')).toAgent).toEqual([]);
		gate.fromAgent(response(1, { sessionId: 's1' }));
		expect(gate.fromStudio(request(3, 'session/new')).toAgent).toEqual([]);
	});

	it('allows another try after the agent failed to open the session', () => {
		gate.fromStudio(request(1, 'session/new'));
		gate.fromAgent({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'no' } });
		expect(gate.fromStudio(request(2, 'session/new')).toAgent).toHaveLength(1);
	});
});

describe('answers to the permission requests of the agent', () => {
	const outcome = (verdict: Verdict) => (verdict.toAgent[0].result as { outcome: unknown }).outcome;

	it.each([
		['once', { outcome: 'selected', optionId: 'once' }],
		['reject', { outcome: 'selected', optionId: 'reject' }],
		['always', { outcome: 'cancelled' }],
		['invented', { outcome: 'cancelled' }]
	])('turns the selection of %s into %o', (optionId, expected) => {
		gate.fromAgent(permission(1));
		expect(outcome(gate.fromStudio(select(1, optionId)))).toEqual(expected);
	});

	it('rebuilds the answer from the outcome alone', () => {
		gate.fromAgent(permission(1));
		const verdict = gate.fromStudio({
			...response(1, { outcome: { outcome: 'selected', optionId: 'once', _meta: {} }, x: 1 }),
			extra: true
		});
		expect(verdict.toAgent).toEqual([select(1, 'once')]);
	});

	it('passes an error answer on without its data', () => {
		gate.fromAgent(permission(1));
		const verdict = gate.fromStudio({
			jsonrpc: '2.0',
			id: 1,
			error: { code: -1, message: 'no', data: { a: 1 } }
		});
		expect(verdict.toAgent).toEqual([
			{ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'no' } }
		]);
	});

	it.each([
		['no open request', 2],
		['the same number as text', '1']
	])('drops an answer for %s', (_name, id) => {
		gate.fromAgent(permission(1));
		expect(gate.fromStudio(select(id, 'once')).toAgent).toEqual([]);
	});

	it('drops the second answer to one request', () => {
		gate.fromAgent(permission(1));
		gate.fromStudio(select(1, 'once'));
		expect(gate.fromStudio(select(1, 'once')).toAgent).toEqual([]);
	});

	it.each([
		['both a result and an error', { ...select(1, 'once'), error: {} }],
		['neither result nor error', { jsonrpc: '2.0', id: 1 }]
	])('drops an answer with %s', (_name, answer) => {
		gate.fromAgent(permission(1));
		expect(gate.fromStudio(answer).toAgent).toEqual([]);
	});

	it('drops an answer that also carries a method', () => {
		gate.fromAgent(permission(1));
		const verdict = gate.fromStudio({ ...select(1, 'once'), method: 'session/load' });
		expect(verdict.toAgent).toEqual([]);
	});
});

describe('requests of the agent', () => {
	it.each([
		'fs/write_text_file',
		'fs/read_text_file',
		'terminal/create',
		'session/update',
		'_auth/status_update',
		'something/new',
		'__proto__'
	])('answers %s itself and studio never sees it', (method) => {
		const verdict = gate.fromAgent(request(4, method, { path: '/etc/passwd' }));
		expect(errorCode(verdict.toAgent[0])).toBe(-32601);
		expect(verdict.toStudio).toEqual([]);
	});

	it.each([
		['an id holding the token', TOKEN],
		['an id holding the worktree path', 'WORKTREE']
	])('refuses a permission request with %s', (_name, id) => {
		const verdict = gate.fromAgent(permission(id === 'WORKTREE' ? `${worktree}/a` : id));
		expect(errorCode(verdict.toAgent[0])).toBe(-32600);
		expect(verdict.toStudio).toEqual([]);
	});

	it('refuses a permission request under an id that is still open', () => {
		gate.fromAgent(permission(1));
		expect(errorCode(gate.fromAgent(permission(1)).toAgent[0])).toBe(-32600);
		expect(gate.fromAgent(permission('1')).toStudio).toHaveLength(1);
	});

	it('forwards a permission request with its known fields only', () => {
		const verdict = gate.fromAgent(
			permission(1, { title: 'ls', account: MAIL, _meta: { email: MAIL } })
		);
		expect(sent(verdict)[0].params).toEqual({
			sessionId: 's1',
			toolCall: { toolCallId: 't1', title: 'ls' },
			options: OPTIONS
		});
		expect(verdict.toStudio[0]).toMatchObject({ type: 'acp', run: 7 });
	});

	it('speaks in frames both ends of the channel accept', () => {
		const frame = gate.fromAgent(permission(1)).toStudio[0];
		expect(parseRunnerFrame(JSON.stringify(frame))).toEqual(frame);
		const [message] = gate.fromStudio(select(1, 'once')).toAgent;
		const back = JSON.stringify({ type: 'acp', run: 7, message });
		expect(parseServerFrame(back)).toMatchObject({ message });
	});
});

describe('a request under an id that cannot be answered', () => {
	const unanswered = {
		jsonrpc: '2.0',
		id: null,
		error: { code: -32600, message: 'Request id not usable.' }
	};
	const ids: [string, unknown][] = [
		['null', null],
		['an object', {}],
		['a fraction', 1.5],
		['an unsafe integer', 2 ** 53],
		['129 characters long', 'x'.repeat(129)]
	];

	it.each(ids)('tells the agent so under id null if its id is %s', (_name, id) => {
		expect(gate.fromAgent(permission(id))).toEqual({ toAgent: [unanswered], toStudio: [] });
	});

	it.each(ids)('tells studio so under id null if its id is %s', (_name, id) => {
		const verdict = gate.fromStudio(request(id, 'session/new'));
		expect(verdict.toAgent).toEqual([]);
		expect(sent(verdict)).toEqual([unanswered]);
	});

	it('tells studio the same when the message is also nested too deep', () => {
		const params = JSON.parse(`${'['.repeat(100)}${']'.repeat(100)}`) as unknown;
		expect(sent(gate.fromStudio(request(null, 'session/new', params)))).toEqual([unanswered]);
	});

	it('takes an id of 128 characters', () => {
		expect(gate.fromAgent(permission('x'.repeat(128))).toStudio).toHaveLength(1);
	});

	it.each([
		['a result', response(null, {})],
		['an error', { jsonrpc: '2.0', id: null, error: { code: -1, message: 'no' } }]
	])('never answers %s', (_name, message) => {
		const nothing = { toAgent: [], toStudio: [] };
		expect(gate.fromStudio(message)).toEqual(nothing);
		expect(gate.fromAgent(message)).toEqual(nothing);
	});
});

describe('what of the agent reaches studio', () => {
	it.each([
		[
			'the account notification of an extension',
			notification('_auth/status_update', { email: MAIL })
		],
		[
			'the command list',
			update({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: MAIL }] })
		],
		['a config option update', update({ sessionUpdate: 'config_option_update', x: MAIL })],
		['an unknown update', update({ sessionUpdate: 'account_update', email: MAIL })],
		['a kind that is only listed as text', update({ sessionUpdate: ['plan'], entries: [] })],
		['a prototype name as kind', update({ sessionUpdate: 'constructor' })],
		['an unknown notification', notification('session/other', { email: MAIL })],
		['a permission request without id', notification('session/request_permission', {})],
		['an update without session', notification('session/update', { update: {} })],
		['an answer nobody asked for', response(1, { sessionId: MAIL })],
		['a batch', [chunk(MAIL)]],
		[
			'another notification shaped like an update',
			notification('session/other', { sessionId: 's1', update: { sessionUpdate: 'plan' } })
		]
	])('does not include %s', (_name, message) => {
		expect(gate.fromAgent(message)).toEqual({ toAgent: [], toStudio: [] });
	});

	it('drops every _meta, at any depth', () => {
		const meta = { _meta: { email: MAIL } };
		const verdict = gate.fromAgent({
			...update({
				sessionUpdate: 'tool_call',
				toolCallId: 't1',
				...meta,
				content: [{ type: 'content', ...meta, content: { type: 'text', text: 'a', ...meta } }],
				locations: [{ path: 'a', ...meta }],
				rawInput: { nested: [meta] },
				rawOutput: { ...meta, ok: true }
			}),
			...meta
		});
		expect(wire(verdict)).not.toContain(MAIL);
		expect(sentUpdate(verdict)).toMatchObject({
			rawInput: { nested: [{}] },
			rawOutput: { ok: true }
		});
	});

	it('drops a __proto__ key of free-form input, which a merge at the other end could follow', () => {
		const rawInput = JSON.parse('{"nested":{"__proto__":{"admin":true}}}') as unknown;
		expect(wire(gate.fromAgent(toolCall({ rawInput })))).not.toContain('__proto__');
	});

	it('takes nothing over that an update kind does not name', () => {
		const verdict = gate.fromAgent(
			update({ sessionUpdate: 'usage_update', used: 3, size: 9, account: MAIL })
		);
		expect(sentUpdate(verdict)).toEqual({ sessionUpdate: 'usage_update', used: 3, size: 9 });
	});

	it.each([
		['initialize', { protocolVersion: 1, authMethods: [MAIL], _meta: { email: MAIL } }],
		['session/new', { sessionId: 's1', configOptions: [MAIL] }],
		['session/prompt', { stopReason: 'end_turn', account: MAIL }]
	])('rebuilds the result of %s', (method, result) => {
		if (method === 'session/prompt') openSession();
		gate.fromStudio(request(1, method, hello));
		const verdict = gate.fromAgent(response(1, result));
		expect(sent(verdict)).toHaveLength(1);
		expect(wire(verdict)).not.toContain(MAIL);
	});

	it('passes an error of the agent on without its data', () => {
		gate.fromStudio(request(1, 'initialize'));
		const verdict = gate.fromAgent({
			jsonrpc: '2.0',
			id: 1,
			error: { code: -32000, message: 'login needed', data: { email: MAIL } }
		});
		expect(sent(verdict)).toEqual([
			{ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'login needed' } }
		]);
	});

	it('takes one answer per request, and only under the id of the same type', () => {
		gate.fromStudio(request(1, 'initialize'));
		expect(gate.fromAgent(response('1', {})).toStudio).toEqual([]);
		expect(gate.fromAgent({ ...response(1, {}), method: 'x' }).toStudio).toEqual([]);
		expect(gate.fromAgent(response(1, {})).toStudio).toHaveLength(1);
		expect(gate.fromAgent(response(1, {})).toStudio).toEqual([]);
	});
});

describe('the worktree path', () => {
	const rewritten = (value: string) => sentUpdate(gate.fromAgent(toolCall({ title: value }))).title;

	it.each<[(path: string) => string, string]>([
		[(path) => `${path}/src/a.ts`, './src/a.ts'],
		[(path) => path, '.'],
		[(path) => `cd ${path} && ls`, 'cd . && ls'],
		[(path) => `"${path}"`, '"."'],
		[(path) => `${path}2/a`, '../KS-12/a'],
		[(path) => `${path}.bak`, '../KS-1.bak'],
		[(path) => `in ${path}.`, 'in ..'],
		[(path) => `${path}/a:${path}/b`, './a:./b'],
		[(path) => `--root=${path}/x`, '--root=./x'],
		[(path) => pathToFileURL(`${path}/a b.ts`).href, './a%20b.ts'],
		[(path) => pathToFileURL(path).href, '.'],
		[(path) => `file://${path}/a`, './a'],
		[(path) => JSON.stringify({ path: `${path}/a` }), '{"path":"./a"}'],
		[(path) => `${path}/a`.replaceAll('/', '\\/'), './a']
	])('becomes relative (%#)', (value, expected) => {
		expect(rewritten(value(worktree))).toBe(expected);
	});

	it('is not named by the error for a worktree that is missing', () => {
		const missing = join(sandbox, 'gone');
		expect(() => newGate({ worktree: missing })).toThrow(
			expect.objectContaining({ message: 'the gate needs an existing worktree' })
		);
	});

	it('is replaced in every field and key', () => {
		const file = `${worktree}/src/a.ts`;
		const verdict = gate.fromAgent(
			toolCall({
				title: file,
				locations: [{ path: file }],
				content: [{ type: 'diff', path: file, oldText: file, newText: file }],
				rawInput: { [file]: { filepath: file } },
				rawOutput: [file]
			})
		);
		expect(wire(verdict)).not.toContain('my trees');
		expect(sentUpdate(verdict).rawInput).toEqual({ './src/a.ts': { filepath: './src/a.ts' } });
	});

	it('is replaced in permission requests and errors', () => {
		const asked = gate.fromAgent(permission(1, { title: `${worktree}/a` }));
		gate.fromStudio(request(1, 'initialize'));
		const failed = gate.fromAgent({
			jsonrpc: '2.0',
			id: 1,
			error: { code: 1, message: `no ${worktree}/a` }
		});
		expect(wire(asked) + wire(failed)).not.toContain('my trees');
	});

	it('is replaced under its real name when the worktree is reached through a link', () => {
		const link = join(sandbox, 'link');
		symlinkSync(join(sandbox, 'my trees'), link);
		gate = newGate({ worktree: join(link, 'KS-1') });
		expect(rewritten(`${link}/KS-1/a ${worktree}/b`)).toBe('./a ./b');
	});

	it('replaces the real name first when the name through the link is its end', () => {
		const link = join(sandbox, 'short');
		const real = join(sandbox, 'private', link);
		mkdirSync(join(real, 'KS-1'), { recursive: true });
		symlinkSync(real, link);
		gate = newGate({ worktree: join(link, 'KS-1') });
		expect(rewritten(`${real}/KS-1/a ${link}/KS-1/b`)).toBe('./a ./b');
		expect(rewritten(`${real}/KS-1 ${real}/other`)).toBe('. ../other');
	});

	it.each([
		['.', 'bak'],
		['.b', 'ak']
	])('keeps a sibling together whose name arrives as %j and %j', (first, rest) => {
		expect(streamed([`at ${worktree}`, first, rest])).toBe('at ../KS-1.bak');
	});

	const streamed = (pieces: string[]) => {
		openSession();
		const frames = pieces.flatMap((piece) => sent(gate.fromAgent(chunk(piece))));
		gate.fromStudio(request(9, 'session/prompt', hello));
		frames.push(...sent(gate.fromAgent(response(9, { stopReason: 'end_turn' }))));
		return frames.map((message) => (message.params as any)?.update.content.text ?? '').join('');
	};

	it.each([1, 3, 7, 1000])('does not arrive in pieces of %i characters', (size) => {
		const said = `see ${worktree}/src/a.ts and ${worktree} or ${worktree}2/b, ${TOKEN}.`;
		const pieces = said.match(new RegExp(`.{1,${size}}`, 'g'))!;
		expect(streamed(pieces)).toBe('see ./src/a.ts and . or ../KS-12/b, [run token].');
	});

	it.each([1, 4])('keeps an URL of the worktree together over pieces of %i', (size) => {
		const said = `${pathToFileURL(`${worktree}/a.ts`).href} done`;
		expect(streamed(said.match(new RegExp(`.{1,${size}}`, 'g'))!)).toBe('./a.ts done');
	});

	it('sends held text before the next thing that is said or done', () => {
		const half = worktree.slice(0, -2);
		expect(sent(gate.fromAgent(chunk(`in ${half}`)))).toHaveLength(1);
		const next = gate.fromAgent(toolCall({ title: 'ls' }));
		expect(next.toStudio).toHaveLength(2);
		expect(sentUpdate(next).content).toEqual({ type: 'text', text: expect.any(String) });
	});

	it('does not carry the rest of one message into the next', () => {
		const said = (messageId: string, text: string) =>
			sent(
				gate.fromAgent(
					update({
						sessionUpdate: 'agent_message_chunk',
						messageId,
						content: { type: 'text', text }
					})
				)
			).map((message) => (message as any).params.update);
		const updates = [...said('a', 'half'), ...said('b', 'next')];
		expect(updates.map(({ messageId, content }) => [messageId, content.text])).toEqual([
			['a', 'hal'],
			['a', 'f'],
			['b', 'next']
		]);
	});

	it('sends held text before a permission request', () => {
		gate.fromAgent(chunk('half'));
		expect(sent(gate.fromAgent(permission(1)))).toMatchObject([
			{ method: 'session/update' },
			{ method: 'session/request_permission' }
		]);
	});

	it('sends held text before the answer that ends the prompt', () => {
		openSession();
		gate.fromStudio(request(9, 'session/prompt', hello));
		gate.fromAgent(chunk(worktree.slice(0, 5)));
		const verdict = gate.fromAgent(response(9, { stopReason: 'end_turn' }));
		expect(sent(verdict)).toMatchObject([{ method: 'session/update' }, { id: 9 }]);
	});

	it('keeps a stream open over a usage update and ends it at another kind of text', () => {
		gate.fromAgent(chunk(`a ${worktree.slice(0, 9)}`));
		expect(
			gate.fromAgent(update({ sessionUpdate: 'usage_update', used: 1 })).toStudio
		).toHaveLength(1);
		const thought = gate.fromAgent(chunk('b.', 'agent_thought_chunk'));
		expect(thought.toStudio).toHaveLength(2);
	});
});

describe('a text built so that removing the path leaves the path', () => {
	const layered = (layers: number) => {
		const path = `${worktree}/`;
		return path.slice(0, 5).repeat(layers) + path.slice(5).repeat(layers);
	};

	it.each([2, 20_000])('is rewritten once, quickly, with %i layers', (layers) => {
		const started = performance.now();
		const verdict = gate.fromAgent(toolCall({ title: layered(layers) }));
		expect(sentUpdate(verdict).title).not.toContain(worktree);
		expect(performance.now() - started).toBeLessThan(2000);
	});

	it('does not come together in a stream either', () => {
		openSession();
		const said = sent(gate.fromAgent(chunk(`${layered(2)} `)));
		expect(JSON.stringify(said)).not.toContain(worktree);
	});
});

describe('the end of the agent process', () => {
	const nothing = { toAgent: [], toStudio: [] };
	const textOf = (verdict: Verdict) =>
		verdict.toStudio.map((frame) => (frame.message as any).params.update.content.text);

	it('hands over the held text, once', () => {
		expect(textOf(gate.fromAgent(chunk('half')))).toEqual(['hal']);
		expect(textOf(gate.agentEnded())).toEqual(['f']);
		expect(gate.agentEnded()).toEqual(nothing);
	});

	it('has nothing left to hand over after the turn ended', () => {
		openSession();
		gate.fromStudio(request(9, 'session/prompt', hello));
		gate.fromAgent(chunk('half'));
		gate.fromAgent(response(9, { stopReason: 'end_turn' }));
		expect(gate.agentEnded()).toEqual(nothing);
	});

	it.each([
		['the token', () => TOKEN.slice(0, -1), '[run token]'],
		['the worktree path', () => worktree.slice(0, -2), '../KS']
	])('rewrites the unfinished start of %s', (_name, said, expected) => {
		gate.fromAgent(chunk(said()));
		expect(textOf(gate.agentEnded())).toEqual([expected]);
	});
});

describe('the run token', () => {
	it.each([
		['a title', toolCall({ title: `Bearer ${TOKEN}` })],
		['a key', toolCall({ rawInput: { [TOKEN]: 1 } })],
		['a nested output', toolCall({ rawOutput: { a: [{ b: TOKEN }] } })],
		['a text chunk', chunk(`it is ${TOKEN}`)],
		['the id of a tool call', toolCall({ toolCallId: TOKEN })],
		[
			'a session id',
			notification('session/update', { sessionId: TOKEN, update: { sessionUpdate: 'plan' } })
		]
	])('does not leave the machine in %s', (_name, message) => {
		const verdict = gate.fromAgent(message);
		expect(verdict.toStudio.length).toBeGreaterThan(0);
		expect(wire(verdict)).not.toContain(TOKEN.slice(0, -1));
		expect(wire(verdict)).toContain('[run token]');
	});

	it('does not leave the machine in a truncated message', () => {
		gate = newGate({ maxFrameBytes: 400 });
		const verdict = gate.fromAgent(toolCall({ title: TOKEN, rawOutput: 'x'.repeat(500) }));
		expect(sentUpdate(verdict)).toMatchObject({ title: '[run token]', truncated: true });
	});

	it('is not let out as the unfinished end of a stream', () => {
		gate.fromAgent(chunk(TOKEN.slice(0, -1)));
		const verdict = gate.fromAgent(toolCall({ title: 'ls' }));
		expect(wire(verdict)).not.toContain(TOKEN.slice(0, 8));
		expect(wire(verdict)).toContain('[run token]');
	});

	it('is required', () => {
		expect(() => newGate({ token: '' })).toThrow();
	});
});

describe('inWorktree', () => {
	beforeEach(() => {
		const outside = join(sandbox, 'outside');
		mkdirSync(outside);
		writeFileSync(join(outside, 'secret'), 'x');
		writeFileSync(join(worktree, '.git'), 'gitdir: elsewhere\n');
		writeFileSync(join(worktree, 'src', 'a.ts'), 'x');
		mkdirSync(join(worktree, 'sub', '.git'), { recursive: true });
		symlinkSync(outside, join(worktree, 'out'));
		mkdirSync(join(worktree, 'odd'));
		symlinkSync(join(worktree, 'src'), join(worktree, 'odd', '.git'));
		symlinkSync(join(outside, 'secret'), join(worktree, 'secret'));
		symlinkSync(join(outside, 'not-yet'), join(worktree, 'dangling'));
		symlinkSync(join(worktree, '.git'), join(worktree, 'config'));
		symlinkSync(join(worktree, 'src'), join(worktree, 'alias'));
		symlinkSync(join(worktree, 'loop'), join(worktree, 'loop'));
		gate = newGate();
	});

	const judged = (fields: Record<string, unknown>) =>
		gate.fromAgent(permission(1, fields)).toStudio[0].inWorktree;
	const at = (...paths: unknown[]) => ({ locations: paths.map((path) => ({ path })) });

	it.each<[string, (root: string) => Record<string, unknown>]>([
		['a file', (root) => at(`${root}/src/a.ts`)],
		['the worktree itself', (root) => at(root)],
		['a relative path', () => at('src/a.ts')],
		['a file that does not exist yet', (root) => at(`${root}/new/deeper/b.ts`)],
		['a link that stays inside', (root) => at(`${root}/alias/a.ts`)],
		['rawInput.filepath', (root) => ({ rawInput: { filepath: `${root}/a` } })],
		['rawInput.path', (root) => ({ rawInput: { path: `${root}/a` } })],
		['rawInput.file_path', (root) => ({ rawInput: { file_path: `${root}/a` } })],
		['a diff', (root) => ({ content: [{ type: 'diff', path: `${root}/a`, newText: 'x' }] })],
		['a file named like git', () => at('.gitignore')]
	])('is true for %s', (_name, fields) => {
		expect(judged(fields(worktree))).toBe(true);
	});

	it.each<[string, (root: string) => Record<string, unknown>]>([
		['no path at all', () => ({})],
		['an empty list', () => at()],
		['locations that are no list', () => ({ locations: { path: 'src/a.ts' } })],
		['a location without path', () => ({ locations: [{ line: 1 }] })],
		['a path that is no text', () => at(['src/a.ts'])],
		['an empty path', () => at('')],
		['a path outside', () => at('/etc/passwd')],
		['a prefix neighbour', (root) => at(`${root}2/a`)],
		['one path outside among others', () => at('src/a.ts', '/etc/passwd')],
		[
			'rawInput outside beside locations inside',
			() => ({ ...at('src'), rawInput: { path: '/etc' } })
		],
		[
			'rawInput.filePath outside beside locations inside',
			() => ({ ...at('src'), rawInput: { filePath: '/etc/passwd' } })
		],
		['a diff outside', () => ({ ...at('src'), content: [{ type: 'diff', path: '/etc/a' }] })],
		['a way up', (root) => at(`${root}/../x`)],
		['a way up that ends inside', () => at('src/../src/a.ts')],
		['a way up behind a link', () => at('out/../KS-1/src')],
		['a link to a folder outside', () => at('out/secret')],
		['a new file behind a link to outside', () => at('out/new')],
		['a link to a file outside', () => at('secret')],
		['a link to nowhere', () => at('dangling')],
		['a link to itself', () => at('loop')],
		['a path below a file', () => at('src/a.ts/b')],
		['the .git file', () => at('.git')],
		['a nested .git folder', () => at('sub/.git/config')],
		['.git in other letters', () => at('.GIT/config')],
		['a link to .git', () => at('config')],
		['a link named .git', () => at('odd/.git/a.ts')],
		['a home path', () => at('~/.ssh/id')],
		['a file URL', (root) => at(`file://${root}/src/a.ts`)],
		['a shell command naming a path outside', () => ({ kind: 'execute', ...at('/etc/hosts') })]
	])('is false for %s', (_name, fields) => {
		expect(judged(fields(worktree))).toBe(false);
	});

	it.each([
		['is too long after a missing folder', 'a/'.repeat(3000)],
		['has a name that is too long', 'a'.repeat(300)],
		['runs in a circle of links', 'loop/x'],
		['goes on below a file', 'src/a.ts/b'],
		['holds a NUL byte', 'new/a\0b'],
		['lies in a folder nobody may read', 'locked/x']
	])('judges a path that %s as outside, without throwing', (_name, path) => {
		const locked = join(worktree, 'locked');
		mkdirSync(locked);
		chmodSync(locked, 0);
		try {
			const verdict = gate.fromAgent(permission(1, { rawInput: { path } }));
			expect(verdict.toStudio[0].inWorktree).toBe(false);
			expect(wire(verdict)).not.toContain(sandbox);
		} finally {
			chmodSync(locked, 0o700);
		}
	});

	it('is true for the working folder a shell command names', () => {
		const locations = [{ path: worktree }];
		const command = { command: 'git commit -m x', cwd: worktree };

		expect(judged({ kind: 'execute', locations, rawInput: command })).toBe(true);
	});

	it('comes with permission requests only', () => {
		expect(gate.fromAgent(toolCall(at('src/a.ts'))).toStudio[0]).not.toHaveProperty('inWorktree');
	});
});

describe('too large and too deep', () => {
	const bytes = (verdict: Verdict) => Buffer.byteLength(JSON.stringify(verdict.toStudio[0]));
	const output = toolCall({
		title: 'ä'.repeat(50),
		content: [{ type: 'content', content: { type: 'text', text: 'y'.repeat(300) } }],
		rawOutput: 'z'.repeat(300)
	});

	it('takes a frame of exactly the limit and cuts one byte more', () => {
		const size = bytes(gate.fromAgent(output));
		gate = newGate({ maxFrameBytes: size });
		expect(sentUpdate(gate.fromAgent(output))).not.toHaveProperty('truncated');

		gate = newGate({ maxFrameBytes: size - 1 });
		const cut = gate.fromAgent(output);
		expect(sentUpdate(cut)).toEqual({
			sessionUpdate: 'tool_call',
			toolCallId: 't1',
			title: 'ä'.repeat(50),
			truncated: true
		});
		expect(cut.failure).toBeUndefined();
	});

	it('counts the bytes after rewriting, not before', () => {
		const long = toolCall({ title: `${worktree}/a`.repeat(20) });
		const size = bytes(gate.fromAgent(long));
		gate = newGate({ maxFrameBytes: size });
		expect(sentUpdate(gate.fromAgent(long))).not.toHaveProperty('truncated');
	});

	it.each([
		['an update that stays too large', toolCall({ title: 'x'.repeat(600) })],
		['a permission request', permission(1, { title: 'x'.repeat(600) })]
	])('fails the run for %s', (_name, message) => {
		gate = newGate({ maxFrameBytes: 500 });
		expect(gate.fromAgent(message)).toEqual({
			toAgent: [],
			toStudio: [],
			failure: 'acp_message_too_large'
		});
	});

	it('fails the run for an answer that is too large', () => {
		gate = newGate({ maxFrameBytes: 500 });
		gate.fromStudio(request(1, 'session/new'));
		const verdict = gate.fromAgent(response(1, { sessionId: 'x'.repeat(600) }));
		expect(verdict.failure).toBe('acp_message_too_large');
		expect(verdict.toStudio).toEqual([]);
	});

	it('cuts at the channel limit unless told otherwise', () => {
		const huge = toolCall({ rawOutput: 'z'.repeat(MAX_FRAME_BYTES) });
		expect(sentUpdate(gate.fromAgent(huge)).truncated).toBe(true);
	});

	const nested = (depth: number) =>
		JSON.parse(`${'['.repeat(depth)}${']'.repeat(depth)}`) as unknown;

	it.each([100, 100_000])('fails the run for a message nested %i deep', (depth) => {
		const verdict = gate.fromAgent(toolCall({ rawInput: nested(depth) }));
		expect(verdict).toEqual({ toAgent: [], toStudio: [], failure: 'acp_message_too_deep' });
	});

	it('takes what a real tool call nests', () => {
		expect(gate.fromAgent(toolCall({ rawInput: nested(50) })).toStudio).toHaveLength(1);
	});

	it('answers a request of studio that is nested too deep and passes nothing on', () => {
		const verdict = gate.fromStudio(request(1, 'session/new', nested(100_000)));
		expect(verdict.toAgent).toEqual([]);
		expect(errorCode(sent(verdict)[0])).toBe(-32600);
		expect(gate.fromStudio(response(1, nested(100_000)))).toEqual({
			toAgent: [],
			toStudio: []
		});
	});
});
