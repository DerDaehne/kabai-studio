// The message sequences follow what opencode and claude-agent-acp send, shortened to the fields that matter.
import { randomBytes } from 'node:crypto';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { SessionUpdate, ToolCallUpdate } from '@agentclientprotocol/sdk';
import type { PromptResponse, Usage } from '@agentclientprotocol/sdk/unstable';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTrace, type TraceEvent } from '../../trace/trace';
import { migrate, openDb } from '../db';
import { mask, setSecret } from '../secrets';
import { acpEvents, TEXT_LIMIT } from './acp-events';
import type { PhaseReport } from './contract';
import { REASONING_LIMIT, RESULT_LIMIT } from './step-events';

/** Keeps events as the run does: masked, and a key only once. */
function recorder() {
	const events: TraceEvent[] = [];
	const phases: PhaseReport[] = [];
	const turn = acpEvents({
		emit: ({ type, key, payload }) => {
			expect(events.map((event) => event.key)).not.toContain(key);
			const seq = events.length + 1;
			events.push({
				seq,
				type,
				key: key ?? null,
				payload: JSON.parse(JSON.stringify(mask(payload)))
			});
			return { seq, duplicate: false };
		},
		phase: (report) => phases.push(report)
	});
	const send = (...updates: object[]) =>
		updates.forEach((update) => turn.update(update as SessionUpdate));
	const ofType = (type: string) => events.filter((event) => event.type === type);
	return { turn, events, phases, send, ofType };
}

const text = (value: string) => ({ type: 'text', text: value });
const thought = (value: string) => ({
	sessionUpdate: 'agent_thought_chunk',
	content: text(value)
});
const said = (value: string) => ({ sessionUpdate: 'agent_message_chunk', content: text(value) });
const output = (value: string) => [{ type: 'content', content: text(value) }];
const announced = (toolCallId: string, fields: object = {}) => ({
	sessionUpdate: 'tool_call',
	toolCallId,
	title: 'bash',
	kind: 'execute',
	status: 'pending',
	rawInput: {},
	...fields
});
const updated = (toolCallId: string, fields: object) => ({
	sessionUpdate: 'tool_call_update',
	toolCallId,
	...fields
});
const answered = (usage: Partial<Usage>): PromptResponse =>
	({ stopReason: 'end_turn', usage }) as PromptResponse;

const OPENCODE_TURN = [
	thought('The user wants a file.\n'),
	thought('I list the directory first.'),
	announced('call_1'),
	updated('call_1', { status: 'in_progress', rawInput: { command: 'ls -a' } }),
	updated('call_1', { status: 'in_progress', content: output('.\n..\n') }),
	updated('call_1', {
		status: 'completed',
		content: output('.\n..\n'),
		rawOutput: { output: '.\n..\n', metadata: { exit: 0 } }
	}),
	said('The folder is empty. '),
	said('I write hello.txt.'),
	announced('call_2', { title: 'write', kind: 'edit' }),
	updated('call_2', {
		status: 'in_progress',
		rawInput: { filePath: 'hello.txt', content: 'hi\n' }
	}),
	updated('call_2', { status: 'completed', content: output('Wrote file successfully.') }),
	said('Done.')
];

const CLAUDE_TURN = [
	said('I list the directory.'),
	announced('toolu_1', { title: 'Terminal' }),
	updated('toolu_1', {
		title: 'ls -a',
		rawInput: { command: 'ls -a', description: 'List the directory' }
	}),
	updated('toolu_1', { status: 'completed', content: output('.\n..'), rawOutput: '.\n..' }),
	said('The folder is empty.')
];

afterEach(() => void vi.unstubAllEnvs());

describe('a turn of opencode', () => {
	it('becomes steps with their calls and results', () => {
		const { turn, send, events } = recorder();

		send(...OPENCODE_TURN);
		const facts = turn.end();

		expect(events.map((event) => `${event.type} ${event.key}`)).toEqual([
			'reasoning step:1:reasoning',
			'tool_call call_1',
			'tool_result call_1:result',
			'log step:1',
			'message step:2:message',
			'tool_call call_2',
			'tool_result call_2:result',
			'log step:2',
			'message step:3:message',
			'log step:3'
		]);
		expect(events[1].payload).toMatchObject({
			step: 1,
			tool: 'execute',
			args: { command: 'ls -a' },
			target: 'ls -a'
		});
		expect(events[2].payload).toMatchObject({ step: 1, result: '.\n..\n', isError: false });
		expect(events[3].payload).toEqual({ kind: 'step', step: 1 });
		expect(facts).toStrictEqual({ lastMessage: 'Done.' });
	});

	it('shows the reason, the target and the short result of each call in the trace', () => {
		const { turn, send, events } = recorder();

		send(...OPENCODE_TURN);
		turn.end();
		const steps = buildTrace(events).items.flatMap((item) =>
			item.kind === 'step' ? [item.step] : []
		);

		expect(steps.map((step) => step.number)).toEqual([1, 2, 3]);
		expect(steps[0].calls[0]).toMatchObject({
			target: 'ls -a',
			reason: 'I list the directory first.',
			reasonSource: 'reasoning',
			result: { isError: false }
		});
		expect(steps[1].calls[0]).toMatchObject({
			target: 'hello.txt',
			reason: 'I write hello.txt.',
			reasonSource: 'text',
			result: { summary: '1 Zeilen geschrieben' }
		});
		expect(steps[2].message).toBe('Done.');
	});

	it('reports every chunk and the running output as a live phase', () => {
		const { send, phases } = recorder();

		send(...OPENCODE_TURN.slice(0, 5));

		expect(phases).toEqual([
			{ name: 'thinking', step: 1, text: 'The user wants a file.\n' },
			{
				name: 'thinking',
				step: 1,
				text: 'The user wants a file.\nI list the directory first.'
			},
			{ name: 'tool', step: 1, text: '.\n..\n', tokens: 0 }
		]);
	});
});

describe('a turn of claude', () => {
	it('has the same shape although the title changes and output comes only at the end', () => {
		const { turn, send, events, phases } = recorder();

		send(...CLAUDE_TURN);
		turn.end();

		expect(events.map((event) => event.type)).toEqual([
			'message',
			'tool_call',
			'tool_result',
			'log',
			'message',
			'log'
		]);
		expect(events[1].payload).toMatchObject({
			step: 1,
			tool: 'execute',
			target: 'ls -a',
			reason: 'I list the directory.'
		});
		expect(events[2].payload).toMatchObject({ result: '.\n..', isError: false });
		expect(phases.map((phase) => phase.name)).toEqual(['writing', 'writing']);
	});
});

describe('when a tool call is written', () => {
	it('waits for the input', () => {
		const { send, events } = recorder();

		send(announced('a'), updated('a', { status: 'in_progress', content: output('…\n') }));

		expect(events).toEqual([]);
	});

	it('is written for a permission request that comes first, once', () => {
		const { turn, send, ofType } = recorder();
		const whoami = { toolCallId: 'a', title: 'mcp__studio__whoami', rawInput: {} };
		send(announced('a', { title: 'mcp__studio__whoami', kind: 'other' }));

		const request = turn.permission(whoami as ToolCallUpdate);
		expect(ofType('tool_call')).toHaveLength(1);
		send(updated('a', { rawInput: { late: true } }), updated('a', { status: 'completed' }));

		expect(request).toEqual({
			key: 'a',
			kind: 'other',
			title: 'mcp__studio__whoami',
			input: {}
		});
		expect(ofType('tool_call').map((event) => event.payload.tool)).toEqual(['whoami']);
	});

	it('does not take the explanation of a permission request for output', () => {
		const { turn, send, ofType } = recorder();
		const request = { toolCallId: 'a', content: output('I create a file.') };

		turn.permission(request as ToolCallUpdate);
		send(updated('a', { status: 'failed' }));

		expect(ofType('tool_result')[0].payload.result).toBe('');
	});

	it('is written for a result that comes without input', () => {
		const { send, ofType } = recorder();

		send(announced('a'), updated('a', { status: 'failed', content: output('rejected') }));

		expect(ofType('tool_call')[0].payload).toMatchObject({ args: {}, tool: 'execute' });
		expect(ofType('tool_result')[0].payload).toMatchObject({
			isError: true,
			result_summary: 'Fehler: rejected'
		});
	});

	it('refuses a permission request nested without end', () => {
		const { turn, events } = recorder();

		const request = turn.permission({ toolCallId: 'a', rawInput: nested(100_000) });

		expect(request).toBeUndefined();
		expect(events).toEqual([]);
	});

	it('takes the result from the raw output when there is no content', () => {
		const { send, ofType } = recorder();

		send(announced('a', { status: 'completed', rawOutput: { exit: 0 } }));

		expect(ofType('tool_result')[0].payload.result).toBe('{"exit":0}');
	});

	it('keeps the name of a studio tool when the title changes', () => {
		const { send, ofType } = recorder();

		send(announced('a', { title: 'mcp__studio__whoami' }));
		send(updated('a', { title: 'Who am I', status: 'completed' }));

		expect(ofType('tool_call')[0].payload.tool).toBe('whoami');
	});

	it('counts all the thought of a step, the cut part included', () => {
		const { turn, send, ofType } = recorder();

		send(thought('a'.repeat(REASONING_LIMIT)), thought('b'.repeat(7)));
		turn.end();

		expect(ofType('reasoning')[0].payload.charsTotal).toBe(REASONING_LIMIT + 7);
	});

	it('writes no second event for repeated or late updates', () => {
		const { turn, send, events } = recorder();
		const done = updated('a', { status: 'completed', content: output('ok') });

		send(announced('a'), updated('a', { rawInput: { command: 'ls' } }), done);
		send(done, announced('a', { rawInput: { command: 'rm' } }), updated('a', { status: 'failed' }));
		turn.permission({ toolCallId: 'a' });

		expect(events.map((event) => event.type)).toEqual(['tool_call', 'tool_result']);
	});

	it('takes over an update that overtook the announcement', () => {
		const { send, ofType } = recorder();

		send(updated('a', { rawInput: { command: 'ls' } }), announced('a'));

		expect(ofType('tool_call').map((event) => event.payload.args)).toEqual([{ command: 'ls' }]);
	});

	it.each([
		['mcp__studio__finish_step', 'finish_step'],
		['studio_notes_search', 'notes_search'],
		['cat studio_notes', 'execute'],
		['/repo/studio_x.ts', 'execute']
	])('names the tool of a call titled %s %s', (title, tool) => {
		const { send, ofType } = recorder();

		send(announced('a', { title, status: 'completed' }));

		expect(ofType('tool_call')[0].payload.tool).toBe(tool);
	});

	it('keeps calls without text between them in one step', () => {
		const { turn, send, events } = recorder();

		send(
			announced('a', { status: 'completed' }),
			announced('b', { status: 'completed' }),
			said('\n'),
			announced('c', { status: 'completed' })
		);
		turn.end();

		const steps = events.filter((event) => event.type === 'log').map((event) => event.key);
		expect(steps).toEqual(['step:1']);
	});

	it('keeps a late result in the step of its call', () => {
		const { send, ofType } = recorder();

		send(announced('a'), said('Meanwhile.'), updated('a', { status: 'completed' }));

		expect(ofType('tool_result')[0].payload.step).toBe(1);
	});
});

describe('the memory of a turn', () => {
	setFlagsFromString('--expose-gc');
	const collect = runInNewContext('gc') as () => void;

	it('holds nothing of what a finished call carried', async () => {
		const { send, ofType } = recorder();
		const finishACall = () => {
			const carried = [{ command: 'ls' }, output('out'), { exit: 0 }];
			const [rawInput, content, rawOutput] = carried;
			send(updated('a', { rawInput }), updated('a', { status: 'completed', content, rawOutput }));
			return carried.map((value) => new WeakRef(value));
		};

		const refs = finishACall();
		await new Promise((resolve) => setTimeout(resolve));
		collect();

		expect(refs.map((ref) => ref.deref() === undefined)).toEqual([true, true, true]);
		// the turn must still be alive for this to say anything
		send(updated('a', { status: 'completed' }));
		expect(ofType('tool_result')).toHaveLength(1);
	});
});

describe('what an agent may send wrongly', () => {
	it.each([
		['nothing', null],
		['no kind', {}],
		['an unknown kind', { sessionUpdate: 'account_update', email: 'x' }],
		['a plan', { sessionUpdate: 'plan', entries: [] }],
		['a chunk without content', { sessionUpdate: 'agent_message_chunk' }],
		['a chunk whose text is a number', said(7 as unknown as string)],
		['an image chunk', { sessionUpdate: 'agent_message_chunk', content: { type: 'image' } }],
		['a call without id', { sessionUpdate: 'tool_call', title: 'bash' }],
		['a call with a number as id', announced(7 as unknown as string)],
		['a usage update without cost', { sessionUpdate: 'usage_update' }],
		['a nesting without end', updated('a', { rawInput: nested(100_000) })]
	])('ignores %s', (_name, update) => {
		const { turn, events, phases } = recorder();

		turn.update(update as SessionUpdate);

		expect(turn.end()).toStrictEqual({});
		expect(events).toEqual([]);
		expect(phases).toEqual([]);
	});

	it('survives fields of the wrong type in a call', () => {
		const { send, ofType } = recorder();

		send(
			announced('a', { title: 7, kind: null, rawInput: 'ls', content: 'text' }),
			updated('a', { status: 'completed', content: [null, { type: 'content' }, { type: 'diff' }] })
		);

		expect(ofType('tool_call')[0].payload).toMatchObject({ tool: 'other', args: 'ls' });
		expect(ofType('tool_result')[0].payload.result).toBe('');
	});

	it('says that output was dropped on the machine', () => {
		const { send, ofType } = recorder();

		send(announced('a', { status: 'completed', truncated: true }));

		expect(ofType('tool_result')[0].payload.result).toBe('[output too large to transfer]');
	});

	it.each([
		'handoff',
		'model_loading',
		'result',
		'step:1',
		'step:1:message',
		'a:result',
		'a:permission'
	])('does not let a call id take the key %s', (id) => {
		const { turn, send, events } = recorder();

		send(announced(id, { status: 'completed' }), said('next'));
		turn.end();

		const call = events.find((event) => event.type === 'tool_call')!;
		expect(call.key).not.toBe(id);
		expect(events.find((event) => event.type === 'tool_result')?.key).toBe(`${call.key}:result`);
	});

	it('keeps apart call ids that differ only in their escaping', () => {
		const { send, ofType } = recorder();

		send(announced('a:b', { status: 'completed' }), announced('a%3Ab', { status: 'completed' }));

		expect(new Set(ofType('tool_call').map((event) => event.key)).size).toBe(2);
	});

	it('keeps the end of a huge text', () => {
		const { turn, send, phases } = recorder();

		for (let i = 0; i < 5; i++) send(said('a'.repeat(TEXT_LIMIT)));
		send(said('end'));

		expect(phases.at(-1)!.text!.length).toBeLessThanOrEqual(2 * TEXT_LIMIT);
		expect(turn.end().lastMessage).toMatch(/end$/);
	});
});

describe('a secret', () => {
	function storedSecret() {
		vi.stubEnv('STUDIO_SECRET_KEY', randomBytes(32).toString('base64'));
		const db = openDb(':memory:');
		migrate(db);
		const secret = `sk-${randomBytes(24).toString('hex')}`;
		setSecret(db, `provider-${randomBytes(4).toString('hex')}`, secret);
		return secret;
	}
	const parts = (secret: string) => [secret.slice(0, 12), secret.slice(-12)];
	const expectNoPartOf = (secret: string, value: unknown) =>
		parts(secret).forEach((part) => expect(JSON.stringify(value)).not.toContain(part));

	it('is masked in text, thought, input and output', () => {
		const secret = storedSecret();
		const { turn, send, events } = recorder();

		send(
			thought(`I use ${secret.slice(0, 10)}`),
			thought(secret.slice(10)),
			said(`The key is ${secret}.`),
			announced(secret, { rawInput: { command: `echo ${secret}` } }),
			updated(secret, { status: 'failed', content: output(`${secret} is wrong`) })
		);
		turn.end();

		expectNoPartOf(secret, events);
	});

	it('does not leak when the result limit cuts it', () => {
		const secret = storedSecret();
		const { send, events } = recorder();
		const result = `${'x'.repeat(RESULT_LIMIT - 20)}${secret}`;

		send(announced('a', { status: 'completed', content: output(result) }));

		expectNoPartOf(secret, events);
	});

	it('does not leak when the reasoning limit cuts it', () => {
		const secret = storedSecret();
		const { turn, send, events } = recorder();

		send(thought(`${secret}${'x'.repeat(REASONING_LIMIT - 20)}`));
		turn.end();

		expectNoPartOf(secret, events);
	});

	it('does not leak when the buffer of a huge text cuts it', () => {
		const secret = storedSecret();
		const { turn, send, events } = recorder();

		send(said(`${'x'.repeat(TEXT_LIMIT)}${secret}${'x'.repeat(TEXT_LIMIT - 20)}`));
		const { lastMessage } = turn.end();

		expectNoPartOf(secret, [events, lastMessage]);
	});
});

describe('the usage of a turn', () => {
	const costs = (amount: number, currency = 'USD') => ({
		sessionUpdate: 'usage_update',
		used: 10,
		size: 100,
		cost: { amount, currency }
	});

	it('adds cached input to the input and takes the cost (claude)', () => {
		const { turn, send } = recorder();
		send({ sessionUpdate: 'usage_update', used: 10, size: 100 }, costs(0.02), costs(0.05));

		const response = answered({
			inputTokens: 3,
			outputTokens: 70,
			cachedReadTokens: 1000,
			cachedWriteTokens: 200
		});

		expect(turn.end(response)).toStrictEqual({
			usage: { tokensIn: 1203, tokensOut: 70, cost: 0.05 }
		});
	});

	it('leaves the cost out when the agent knows none (opencode)', () => {
		const { turn, send } = recorder();
		send(costs(0));

		const response = answered({ inputTokens: 900, outputTokens: 70 });

		expect(turn.end(response)).toStrictEqual({ usage: { tokensIn: 900, tokensOut: 70 } });
	});

	it.each([
		['no response', undefined],
		['no usage', answered(undefined as unknown as Usage)],
		['only zeros, as after a cancel', answered({ inputTokens: 0, outputTokens: 0 })],
		['cached input only', answered({ cachedReadTokens: 5 })],
		['null as input', answered({ inputTokens: null as unknown as number, cachedReadTokens: 5 })],
		['negative numbers', answered({ inputTokens: -5, outputTokens: -1 })]
	])('stays absent with %s', (_name, response) => {
		const { turn, send } = recorder();
		send(costs(1, 'EUR'), costs('1' as unknown as number), costs(-1));

		expect(turn.end(response)).toStrictEqual({});
	});
});

function nested(depth: number): unknown {
	let value: unknown = 1;
	for (let i = 0; i < depth; i++) value = [value];
	return value;
}

describe('a permission request that reports output', () => {
	it('does not put it into the result of the call', () => {
		const { turn, ofType } = recorder();

		turn.permission({ toolCallId: 'a', title: 'ls', rawOutput: 'asked, not run' });
		turn.update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' });

		expect(ofType('tool_result')[0].payload.result).toBe('');
	});
});
