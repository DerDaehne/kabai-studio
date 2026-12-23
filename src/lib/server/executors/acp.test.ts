// The ACP executor inside a real run, against a machine with the real channel, the real gate and an SDK agent.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as board from '../domain/board';
import { mcpEndpoint } from '../mcp';
import { acpWorld, type AgentTurn, type World } from './acp.fixture';
import { studioTools } from './studio-mcp-client';

let world: World;
afterEach(async () => {
	vi.useRealTimers();
	await world.close();
});

const settled = async (id: number) => {
	await vi.waitFor(() =>
		expect(['queued', 'running', 'waiting_approval']).not.toContain(world.run(id).state)
	);
	return world.run(id);
};

const chunk = (text: string) => ({
	sessionUpdate: 'agent_message_chunk',
	content: { type: 'text', text }
});

/** Calls a studio tool the way an agent does: over MCP with the token of its session. */
async function studioCall(token: string, name: string, args: object) {
	const studio = await studioTools(mcpEndpoint(world.db), token, new AbortController().signal);
	const call = studio.tools[name].execute!(args, { toolCallId: 't', messages: [], context: {} });
	await call;
	await studio.close();
}

describe('a run of a coding agent', () => {
	it('fills the trace from the agent, stores the branch and ends succeeded', async () => {
		world = await acpWorld();
		let prompt: string[] = [];
		world.machine.script.prompt = async (turn) => {
			prompt = turn.prompt;
			await turn.update(chunk('Exported the list.'));
			await turn.update({
				sessionUpdate: 'tool_call',
				toolCallId: 'a',
				title: 'read',
				kind: 'read',
				status: 'completed',
				rawInput: { filePath: 'list.csv' },
				content: [{ type: 'content', content: { type: 'text', text: 'id,title' } }]
			});
			return { usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 } };
		};

		const id = world.start();
		const run = await settled(id);

		expect(run).toMatchObject({
			state: 'succeeded',
			branch: 'studio/STU-1',
			tokens_in: 120,
			tokens_out: 30
		});
		expect(prompt).toHaveLength(2);
		expect(prompt[1]).toContain('Export the list');
		const types = world.events(id).map((event) => event.type);
		expect(types).toEqual(expect.arrayContaining(['message', 'tool_call', 'tool_result', 'log']));
		expect(world.events(id).find((event) => event.key === 'handoff')!.payload.text).toBe(
			'Exported the list.'
		);
	});

	it('keeps the note that the machine dropped output too large for a frame', async () => {
		world = await acpWorld();
		world.machine.script.prompt = async (turn) => {
			await turn.update({
				sessionUpdate: 'tool_call',
				toolCallId: 'a',
				title: 'read',
				kind: 'read'
			});
			world.machine.sendUnchecked(1, {
				jsonrpc: '2.0',
				method: 'session/update',
				params: {
					sessionId: 'session-1',
					update: {
						sessionUpdate: 'tool_call_update',
						toolCallId: 'a',
						status: 'completed',
						truncated: true
					}
				}
			});
			await turn.update(chunk('Done.'));
			return {};
		};

		const id = world.start();
		await settled(id);

		const result = world.events(id).find((event) => event.type === 'tool_result')!;
		expect(result.payload.result).toContain('[output too large to transfer]');
	});

	it('ends the agent before the run ends, also after a normal turn', async () => {
		world = await acpWorld();

		await settled(world.start());

		expect(world.machine.frames.map((frame) => frame.type)).toContain('end');
	});

	it('sets the default mode before the prompt when the agent starts in another one', async () => {
		world = await acpWorld();
		world.machine.script.modes = {
			currentModeId: 'bypassPermissions',
			availableModes: [{ id: 'default', name: 'Default' }]
		};

		const run = await settled(world.start());

		expect(run.state).toBe('succeeded');
		const methods = world.machine.toAgent.flatMap((m) => ('method' in m ? [m.method] : []));
		expect(methods).toEqual(['initialize', 'session/new', 'session/set_mode', 'session/prompt']);
	});

	it('leaves the mode of an agent alone that starts in default or names none', async () => {
		world = await acpWorld();
		world.machine.script.modes = { currentModeId: 'default', availableModes: [] };

		await settled(world.start());

		const methods = world.machine.toAgent.flatMap((m) => ('method' in m ? [m.method] : []));
		expect(methods).not.toContain('session/set_mode');
	});

	it('queues the run of the next step after finish_step and starts a new session for it', async () => {
		world = await acpWorld();
		const prompts: string[] = [];
		world.machine.script.prompt = async (turn) => {
			prompts.push(turn.prompt.join('\n'));
			if (prompts.length === 1)
				await studioCall(turn.token, 'finish_step', { result: 'done', summary: 'Exported.' });
			return {};
		};
		const ticketId = world.newTicket();

		const first = world.start(ticketId);
		await settled(first);
		await vi.waitFor(() => expect(prompts).toHaveLength(2));

		expect(world.run(first).state).toBe('succeeded');
		expect(board.ticket(world.db, ticketId).column_step).toBe('critique');
	});
});

const ask = (id: string, fields: object) => ({ toolCallId: id, ...fields });
const file = (kind: string, filePath: string) => ({
	title: kind,
	kind,
	rawInput: { filePath }
});
const decisions = (id: number) =>
	world.events(id).flatMap((e) => (e.type === 'permission_decision' ? [e.payload] : []));

/** Runs an agent that asks these calls one after another and returns the run with the outcomes. */
async function askingRun(calls: object[], setup: Parameters<typeof acpWorld>[0] = {}) {
	world = await acpWorld(setup);
	const outcomes: object[] = [];
	world.machine.script.prompt = async (turn) => {
		for (const [index, call] of calls.entries())
			outcomes.push(await turn.ask(ask(`call-${index}`, call)));
		return {};
	};
	const id = world.start();
	const run = await settled(id);
	return { id, run, outcomes };
}

const ALLOWED = { outcome: 'selected', optionId: 'yes-1' };
const REJECTED = { outcome: 'selected', optionId: 'no-1' };

describe('the permission policy of a coding agent', () => {
	it.each([
		['a studio tool', { title: 'mcp__studio__whoami', kind: 'other', rawInput: {} }, 'studio_tool'],
		['reading in the worktree', file('read', 'src/list.ts'), 'worktree'],
		['editing in the worktree', file('edit', 'src/list.ts'), 'worktree'],
		['deleting in the worktree', file('delete', 'src/list.ts'), 'worktree']
	])('allows %s', async (_name, call, by) => {
		const { id, outcomes } = await askingRun([call]);

		expect(outcomes).toEqual([ALLOWED]);
		expect(decisions(id)).toEqual([{ decision: 'allow_once', by }]);
	});

	it.each([
		['reading outside the worktree', file('read', '/etc/hostname')],
		['editing outside the worktree', file('edit', '../list.ts')],
		['moving a file, whose destination the machine does not check', file('move', 'a.ts')],
		['a shell command', { title: 'ls', kind: 'execute', rawInput: { command: 'ls' } }],
		['the network', { title: 'fetch', kind: 'fetch', rawInput: { url: 'https://example.com' } }],
		['a call whose own input is missing', { kind: 'read', locations: [{ path: 'a.ts' }] }],
		[
			'a call whose own input is empty',
			{ kind: 'read', rawInput: {}, locations: [{ path: 'a.ts' }] }
		],
		['a command titled like a studio tool', { title: 'mcp__studio__x', kind: 'execute' }],
		['a tool of another server', { title: 'mcp__other__whoami', kind: 'other', rawInput: {} }]
	])('rejects %s', async (_name, call) => {
		const { id, run, outcomes } = await askingRun([call]);

		expect(outcomes).toEqual([REJECTED]);
		expect(decisions(id)).toEqual([{ decision: 'reject', by: 'policy_default' }]);
		expect(run.state).toBe('succeeded');
	});

	it.each(['critique', 'refine'] as const)(
		'rejects changing files in the step %s',
		async (step) => {
			const { outcomes } = await askingRun([file('edit', 'a.ts'), file('read', 'a.ts')], { step });

			expect(outcomes).toEqual([REJECTED, ALLOWED]);
		}
	);

	it.each([
		['a path outside', { filePath: '/etc/hostname' }, 'read'],
		['a command', { command: 'other' }, 'read']
	])(
		'rejects what the running call supplies for a request without input: %s',
		async (_name, rawInput, kind) => {
			world = await acpWorld();
			let outcome: object = {};
			world.machine.script.prompt = async (turn) => {
				await turn.update({ sessionUpdate: 'tool_call', toolCallId: 'a', kind, rawInput });
				outcome = await turn.ask(ask('a', { locations: [{ path: 'inside.txt' }] }));
				return {};
			};

			await settled(world.start());

			expect(outcome).toEqual(REJECTED);
		}
	);

	it.each([
		['only lasting options', ['allow_always', 'reject_always'], file('read', 'a'), 'cancelled'],
		['only lasting options', ['allow_always', 'reject_always'], file('move', 'a'), 'reject_always'],
		['no option at all', [], file('read', 'a'), 'cancelled'],
		['no option at all', [], file('move', 'a'), 'cancelled']
	])('answers safely with %s', async (_name, kinds, call, expected) => {
		world = await acpWorld();
		let outcome: { outcome: string; optionId?: string } = { outcome: '' };
		world.machine.script.prompt = async (turn) => {
			const options = kinds.map((kind) => ({ optionId: kind, name: kind, kind }));
			outcome = (await turn.ask(ask('a', call), options)) as typeof outcome;
			return {};
		};

		await settled(world.start());

		expect(outcome.optionId ?? outcome.outcome).toBe(expected);
	});

	it('fails the run when the policy fails', async () => {
		const { run } = await askingRun([file('read', 'a')], {
			approve: () => async () => {
				throw new Error('policy broke');
			}
		});

		expect(run).toMatchObject({ state: 'failed', error: '[executor_error] policy broke' });
	});
});

describe('a question that changes while it is open', () => {
	const asked = { title: 'read a', kind: 'read', rawInput: { filePath: 'a' } };
	const change = (fields: object) => ({
		sessionUpdate: 'tool_call_update',
		toolCallId: 'a',
		...fields
	});

	/** The outcome of a question, when `meanwhile` happens before the policy decides. */
	async function outcomeAfter(meanwhile: (turn: AgentTurn) => Promise<unknown>) {
		const decision = Promise.withResolvers<void>();
		world = await acpWorld({
			approve: () => async () => {
				await decision.promise;
				return { decision: 'allow_once', by: 'test' };
			}
		});
		let outcome: object = {};
		world.machine.script.prompt = async (turn) => {
			const answer = turn.ask(ask('a', asked));
			await vi.waitFor(() => expect(world.run(1).state).toBe('waiting_approval'));
			await meanwhile(turn);
			await turn.update(chunk('seen'));
			await vi.waitFor(() => expect(world.events(1).map((e) => e.key)).toContain('step:1'));
			decision.resolve();
			outcome = await answer;
			return {};
		};
		await settled(world.start());
		return outcome;
	}

	it.each([
		['the input', { rawInput: { filePath: 'b' } }],
		['the title', { title: 'read b' }],
		['the kind', { kind: 'edit' }],
		['the call completing', { status: 'completed' }],
		['the call failing', { status: 'failed' }]
	])('is answered cancelled after a change of %s', async (_name, fields) => {
		const outcome = await outcomeAfter((turn) => turn.update(change(fields)));

		expect(outcome).toEqual({ outcome: 'cancelled' });
	});

	it('is answered cancelled when the same call is asked again with another input', async () => {
		const outcome = await outcomeAfter(async (turn) => {
			void turn.ask(ask('a', { ...asked, rawInput: { filePath: 'b' } }));
		});

		expect(outcome).toEqual({ outcome: 'cancelled' });
	});

	it('keeps its answer when an update repeats what was asked', async () => {
		const outcome = await outcomeAfter((turn) =>
			turn.update(change({ ...asked, status: 'pending' }))
		);

		expect(outcome).toEqual(ALLOWED);
	});
});
