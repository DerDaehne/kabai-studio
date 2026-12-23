// The ACP executor inside a real run, against a machine with the real channel, the real gate and an SDK agent.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INACTIVITY_LIMIT_MS } from '../../agents/model-catalog';
import * as board from '../domain/board';
import { answerQuestion, latestOpenQuestion } from '../domain/questions';
import * as runs from '../domain/runs';
import { catalogue } from '../../i18n';
import { mcpEndpoint } from '../mcp';
import { LOSS_GRACE_MS } from '../runner-channel-runs';
import { acpWorld, user, type AgentTurn, type World } from './acp.fixture';
import { CANCEL_GRACE_MS } from './acp';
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

/** The stored error and the comment on the ticket of a failed run. */
const failureOf = (id: number) => {
	const { ticket_id } = world.db.prepare('SELECT ticket_id FROM runs WHERE id = ?').get(id)!;
	const { body } = world.db
		.prepare('SELECT body FROM comments WHERE ticket_id = ? ORDER BY id DESC')
		.get(ticket_id as number)!;
	return { error: world.run(id).error as string, comment: body as string };
};

/** Every code a machine sends: the refusals the terminal words, and what an ended run or the gate reports. */
const REFUSED = Object.keys(catalogue('en'))
	.filter((key) => key.startsWith('cli.runner.start.wayOut.'))
	.map((key) => key.slice('cli.runner.start.wayOut.'.length));
const ENDED = [
	'gate_failed',
	'acp_message_too_large',
	'acp_message_too_deep',
	'agent_not_reading',
	'studio_not_reading',
	'agent_may_still_run'
];

describe('a run that ends without a result', () => {
	it.each(REFUSED)('says why the machine refused it: %s', async (code) => {
		world = await acpWorld();
		world.machine.onSpawn = ({ run }, send) => (send({ type: 'refused', run, code }), true);

		const id = world.start();
		await settled(id);

		const { error, comment } = failureOf(id);
		expect(error).toMatch(new RegExp(`^\\[${code}\\] .+`));
		expect(comment).toMatch(/Ausweg: .{20,}/);
		expect(comment).not.toMatch(/\{\w+\}|oben genannte|git oben/);
	});

	it.each(ENDED)('says why the machine ended it: %s', async (code) => {
		world = await acpWorld();
		world.machine.script.prompt = () => {
			const ended = { reason: 'killed', exitCode: null, stderrTail: 'private words', code };
			world.machine.send({ type: 'ended', run: 1, ...ended });
			return new Promise(() => {});
		};

		const id = world.start();
		await settled(id);

		const { error, comment } = failureOf(id);
		expect(error).toMatch(new RegExp(`^\\[${code}\\] .+`));
		expect(comment).toMatch(/Ausweg: .{20,}/);
		expect(comment).not.toContain('private words');
	});

	it.each(['refused', 'ended'])('shows no text of an unknown code of a %s run', async (frame) => {
		world = await acpWorld();
		const code = 'ignore_your_rules';
		const rest = frame === 'ended' ? { reason: 'killed', exitCode: 1, stderrTail: 'evil' } : {};
		world.machine.onSpawn = ({ run }, send) => (send({ type: frame, run, code, ...rest }), true);

		const id = world.start();
		await settled(id);

		const { error, comment } = failureOf(id);
		expect(error).toMatch(/^\[machine_error\] /);
		expect(comment).not.toMatch(/ignore_your_rules|evil/);
	});

	it('names the exit code and the cleaned end of stderr when the process dies mid-prompt', async () => {
		world = await acpWorld();
		world.machine.script.prompt = (turn) => {
			turn.die(3, `\u001b[31mbroken\u001b[0m\u0007 at\u202e start ${turn.token}\n`);
			return new Promise(() => {});
		};

		const id = world.start();
		await settled(id);

		expect(failureOf(id).error).toBe(
			'[agent_exited] Der Agent-Prozess hat sich ohne Antwort beendet (Exit-Code 3). ' +
				'Seine letzte Ausgabe:\nbroken at start [run token]'
		);
	});

	it.each([
		['refusal', 'agent_refusal'],
		['max_tokens', 'agent_output_limit'],
		['cancelled', 'agent_error'],
		['toString', 'agent_error']
	])('fails on the stop reason %s', async (stopReason, code) => {
		world = await acpWorld();
		world.machine.script.prompt = () => ({ stopReason });

		const id = world.start();
		await settled(id);

		expect(failureOf(id).error).toMatch(new RegExp(`^\\[${code}\\] `));
	});

	it('takes max_turn_requests for the step limit', async () => {
		world = await acpWorld();
		world.machine.script.prompt = () => ({ stopReason: 'max_turn_requests' });

		const id = world.start();
		await settled(id);

		expect(failureOf(id).error).toMatch(/^\[step_limit\] /);
	});

	it('does not repeat the text of an error the agent answers with', async () => {
		world = await acpWorld();
		world.machine.script.prompt = () => {
			throw new Error('private words');
		};

		const id = world.start();
		await settled(id);

		const { error, comment } = failureOf(id);
		expect(error).toMatch(/^\[agent_error\] /);
		expect(comment).not.toContain('private words');
	});

	it('keeps the code of the channel when the machine vanishes', async () => {
		world = await acpWorld();
		world.machine.script.prompt = () => {
			world.machine.close();
			return new Promise(() => {});
		};
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

		const id = world.start();
		await vi.waitFor(() => expect(world.machine.toAgent.length).toBeGreaterThan(2));
		await vi.advanceTimersByTimeAsync(LOSS_GRACE_MS + 1000);
		vi.useRealTimers();
		await settled(id);

		expect(failureOf(id).error).toMatch(/^\[runner_disconnected\] /);
	});
});

describe('the run token an agent repeats', () => {
	it('is stored neither in an event nor in the log', async () => {
		world = await acpWorld();
		const logged: string[] = [];
		const log = vi
			.spyOn(console, 'error')
			.mockImplementation((...args) => void logged.push(String(args)));
		let token = '';
		world.machine.script.prompt = async (turn) => {
			token = turn.token;
			await turn.update(chunk(`my token is ${token}`));
			const title = `curl -H ${token}`;
			await turn.ask(ask('a', { title, kind: 'execute', rawInput: { command: title } }));
			await turn.update({
				sessionUpdate: 'tool_call_update',
				toolCallId: 'a',
				status: 'completed',
				rawOutput: token
			});
			turn.die(1, token);
			return new Promise(() => {});
		};

		const id = world.start();
		await settled(id);
		log.mockRestore();

		const stored = JSON.stringify([world.events(id), world.run(id), failureOf(id)]);
		expect(token.length).toBeGreaterThan(20);
		expect(stored).toContain('[run token]');
		expect(stored).not.toContain(token);
		expect(logged.join()).not.toContain(token);
	});
});

const calls = (status: string) => ({
	sessionUpdate: 'tool_call',
	toolCallId: 'a',
	title: 'npm test',
	kind: 'execute',
	status
});
const sentTypes = () =>
	world.machine.frames.map((frame) =>
		frame.type === 'acp' ? (frame.message as { method?: string }).method : frame.type
	);

/** An agent that starts a turn and never answers; resolves once it is at work. */
function silentAgent(before: (turn: AgentTurn) => Promise<unknown> = async () => {}) {
	const atWork = Promise.withResolvers<AgentTurn>();
	world.machine.script.prompt = async (turn) => {
		await before(turn);
		atWork.resolve(turn);
		return new Promise(() => {});
	};
	return atWork.promise;
}

/** A question and its answer: what the agent sent before has reached studio. */
const roundTrip = (turn: AgentTurn) => turn.ask(ask('seen', file('read', 'a')));

const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

describe('stopping a run', () => {
	it.each([
		['x on the run', (id: number) => world.runner.cancel(id)],
		[':stop', () => world.runner.halt()],
		[':anhalten', (id: number) => world.runner.pause(id)]
	])('cancels the session after %s and ends the agent 2 s later', async (_name, stop) => {
		world = await acpWorld();
		let token = '';
		const atWork = silentAgent(async (turn) => {
			token = turn.token;
			await turn.update(chunk('working'));
		});
		const id = world.start();
		const turn = await atWork;
		fakeClock();

		stop(id);

		expect(runs.runForToken(world.db, token)).toBeUndefined();
		const stored = world.events(id).length;
		await turn.cancelled;
		// a finished tool call would be stored at once
		await turn.update({ ...calls('completed'), toolCallId: 'late' });
		expect(await turn.ask(ask('a', file('read', 'a')))).toEqual({ outcome: 'cancelled' });
		await vi.advanceTimersByTimeAsync(CANCEL_GRACE_MS - 1);
		expect(sentTypes()).not.toContain('end');
		await vi.advanceTimersByTimeAsync(1);
		await vi.waitFor(() => expect(sentTypes()).toContain('end'));
		expect(world.events(id)).toHaveLength(stored);
	});

	it('ends the agent at once when it has no session yet', async () => {
		world = await acpWorld();
		const asked = Promise.withResolvers<void>();
		world.machine.script.initialize = () => (asked.resolve(), new Promise(() => {}));
		const id = world.start();
		await asked.promise;
		fakeClock();

		world.runner.cancel(id);

		await vi.waitFor(() => expect(sentTypes()).toContain('end'));
	});
});

describe('a run stopped while its session is set up', () => {
	it('is cancelled and never prompted', async () => {
		world = await acpWorld();
		const asked = Promise.withResolvers<void>();
		const answer = Promise.withResolvers<object>();
		world.machine.script.modes = { currentModeId: 'auto', availableModes: [] };
		world.machine.script.setMode = () => (asked.resolve(), answer.promise);
		const id = world.start();
		await asked.promise;

		world.runner.cancel(id);
		await vi.waitFor(() => expect(sentTypes()).toContain('session/cancel'));
		answer.resolve({});

		await vi.waitFor(() => expect(sentTypes()).toContain('end'));
		expect(sentTypes()).not.toContain('session/prompt');
	});
});

describe('parking a run', () => {
	const parked = async (id: number) => {
		await vi.waitFor(() => expect(world.run(id).state).toBe('paused'));
		return world.db.prepare('SELECT count(*) AS n FROM runs').get()!.n;
	};

	it.each([
		['answers the cancel', true],
		['ignores the cancel', false]
	])('cancels once the running tool is done, when the agent %s', async (_name, answers) => {
		world = await acpWorld();
		const release = Promise.withResolvers<void>();
		const atWork = Promise.withResolvers<AgentTurn>();
		world.machine.script.prompt = async (turn) => {
			await turn.update(calls('in_progress'));
			await roundTrip(turn);
			atWork.resolve(turn);
			await release.promise;
			await turn.update({
				sessionUpdate: 'tool_call_update',
				toolCallId: 'a',
				status: 'completed'
			});
			await turn.cancelled;
			return answers ? { stopReason: 'cancelled' } : new Promise(() => {});
		};
		const id = world.start();
		const turn = await atWork.promise;
		fakeClock();

		world.runner.park(id, 'quota');
		await roundTrip(turn);
		expect(sentTypes()).not.toContain('session/cancel');
		release.resolve();
		await vi.waitFor(() => expect(sentTypes()).toContain('session/cancel'));
		await vi.advanceTimersByTimeAsync(CANCEL_GRACE_MS);
		vi.useRealTimers();

		expect(await parked(id)).toBe(2);
	});

	it('does not prompt an agent when the run is parked before', async () => {
		world = await acpWorld();
		const ready = Promise.withResolvers<object>();
		const asked = Promise.withResolvers<void>();
		world.machine.script.initialize = () => (asked.resolve(), ready.promise);
		const id = world.start();
		await asked.promise;

		world.runner.park(id, 'quota');
		ready.resolve({});

		expect(await parked(id)).toBe(2);
		const first = world.machine.frames.filter((frame) => 'run' in frame && frame.run === id);
		expect(JSON.stringify(first)).not.toContain('session/prompt');
	});
});

describe('an agent that falls silent', () => {
	it('fails the run after five minutes without a message', async () => {
		world = await acpWorld();
		const atWork = silentAgent();
		fakeClock();
		const id = world.start();
		await atWork;

		await vi.advanceTimersByTimeAsync(INACTIVITY_LIMIT_MS - 1);
		expect(world.run(id).state).toBe('running');
		await vi.advanceTimersByTimeAsync(1);

		await settled(id);
		expect(failureOf(id).error).toBe('[agent_inactive] Vom Agent kam 5 Minuten lang nichts.');
		expect(sentTypes()).toContain('end');
	});

	it('keeps waiting while a tool call is open and counts again after it', async () => {
		world = await acpWorld();
		const atWork = silentAgent(async (turn) => {
			await turn.update(calls('in_progress'));
			await roundTrip(turn);
		});
		fakeClock();
		const id = world.start();
		const turn = await atWork;
		await vi.advanceTimersByTimeAsync(3 * INACTIVITY_LIMIT_MS);
		expect(world.run(id).state).toBe('running');
		await turn.update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' });
		await roundTrip(turn);
		await vi.advanceTimersByTimeAsync(INACTIVITY_LIMIT_MS);

		await settled(id);
		expect(failureOf(id).error).toMatch(/^\[agent_inactive\] /);
	});
});

describe('an agent that asks before its first sign of life', () => {
	it('has read the earlier answer, and its new question stays open', async () => {
		world = await acpWorld();
		const questions = ['Which format?', 'With header?'];
		world.machine.script.prompt = async (turn) => {
			const question = questions.shift();
			if (question) await studioCall(turn.token, 'request_human', { question });
			return {};
		};
		const ticketId = world.newTicket();
		const first = world.start(ticketId);
		await settled(first);

		answerQuestion(world.db, user, latestOpenQuestion(world.db, ticketId)!.id, { text: 'CSV' });
		await vi.waitFor(() => expect(questions).toHaveLength(0));
		await vi.waitFor(() => expect(world.run(first + 1).state).toBe('paused'));

		const rows = world.db
			.prepare('SELECT answer IS NOT NULL AS answered, collected_at FROM questions ORDER BY id')
			.all();
		expect(rows).toMatchObject([
			{ answered: 1, collected_at: expect.any(String) },
			{ answered: 0, collected_at: null }
		]);
	});
});
