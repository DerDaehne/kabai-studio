// Runs on a paired machine's pool, through the real runner and the real /runner channel: a machine's hello opens its
// pool with the slots it reported, its loss closes it again, and 40 s after the loss its active runs end.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { translate } from '../i18n/index';
import type { WaitCause } from '../lage';
import { assemblePrompt } from './agents/prompt';
import { migrate, openDb } from './db';
import * as board from './domain/board';
import type { Actor } from './domain/core';
import { answerQuestion, requestHuman } from './domain/questions';
import { issuePairingCode, pairRunner } from './domain/runners';
import * as runs from './domain/runs';
import type { Executor, ExecutorFacts, RunContext } from './executors/contract';
import { limits, startRunner, type ApprovalPolicy } from './runner';
import { installRunnerChannel, type RunnerChannel } from './runner-channel';
import { publish, subscribe } from './events';
import { CLOSE, DEAD_MAN_GRACE_MS, DEAD_MAN_MS, PROTOCOL_VERSION } from './runner-protocol';

const user: Actor = { kind: 'user' };
const system: Actor = { kind: 'system' };
const MACHINE = 'workstation';
const DEADLINE_MS = DEAD_MAN_MS + DEAD_MAN_GRACE_MS;

type Call = {
	run: RunContext;
	io: Parameters<Executor['execute']>[1];
	done: (facts?: ExecutorFacts) => void;
	abortedWithToken?: boolean;
};

let db: ReturnType<typeof openDb>;
let channel: RunnerChannel;
let server: Server;
let port: number;
const sockets: WebSocket[] = [];
const cleanups: (() => void)[] = [];

beforeEach(async () => {
	db = openDb(':memory:');
	migrate(db);
	channel = installRunnerChannel(db);
	server = createServer().on('upgrade', channel.handleUpgrade);
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
	cleanups.splice(0).forEach((cleanup) => cleanup());
	vi.useRealTimers();
	for (const socket of sockets.splice(0)) socket.terminate();
	channel.close();
	await new Promise((resolve) => server.close(resolve));
	db.close();
});

function setup() {
	const projectId = board.createProject(db, user, { key: 'STU', name: 'Studio' }).id;
	const column = board.columns(db, projectId).find((c) => c.step === 'implement')!.id;
	const newTicket = () =>
		board.createTicket(db, user, projectId, { title: 'T', column_id: column }).id;
	const profile = (pool: string) =>
		runs.createProfile(
			db,
			user,
			pool.startsWith(runs.RUNNER_POOL_PREFIX)
				? { name: pool, executor: 'acp', agent: 'coder', pool }
				: // a cloud model: no cold start watch with its own timers
					{ name: pool, executor: 'builtin', provider: 'anthropic', model: 'm', pool }
		).id;
	const machinePool = profile(`runner:${MACHINE}`);
	const cloud = profile('cloud');
	// written directly: these tests queue agents of several machines into one project, which setWorkspace would refuse
	const workspaceFor = (profileId: number) => {
		const { executor, pool } = runs.getProfile(db, profileId);
		if (executor !== 'acp') return;
		db.prepare("UPDATE projects SET machine = ?, workspace = 'app' WHERE id = ?").run(
			pool.slice(runs.RUNNER_POOL_PREFIX.length),
			projectId
		);
	};
	const queue = (profileId: number, ticketId = newTicket()) => {
		workspaceFor(profileId);
		return runs.createRun(db, user, { ticketId, profileId }).id;
	};
	const state = (id: number) => db.prepare('SELECT state FROM runs WHERE id = ?').get(id)!.state;
	const error = (id: number) => db.prepare('SELECT error FROM runs WHERE id = ?').get(id)!.error;
	return { projectId, newTicket, profile, machinePool, cloud, queue, state, error };
}

/** An executor that works until the test ends it or its run is aborted, like a real one whose agent runs on the machine. */
function hangingExecutor() {
	const calls: Call[] = [];
	const executor: Executor = {
		execute: (run, io) =>
			new Promise<ExecutorFacts>((done, fail) => {
				const call: Call = { run, io, done: (facts = { ending: 'end_turn' }) => done(facts) };
				io.signal.addEventListener('abort', () => {
					call.abortedWithToken = runs.runForToken(db, run.token) !== undefined;
					fail(new Error('aborted'));
				});
				calls.push(call);
			})
	};
	const call = (runId: number) => calls.find((c) => c.run.id === runId)!;
	return { executor, calls, call };
}

function start(executor: Executor, approve?: ApprovalPolicy) {
	const executors = { builtin: executor, acp: executor };
	const runner = startRunner(db, executors, undefined, undefined, { approve });
	cleanups.push(runner.stop);
	return runner;
}

const pair = (name = MACHINE) => pairRunner(db, { code: issuePairingCode().code, name });

/** A machine's real handshake: the credential on the upgrade, then hello, then the server's welcome. */
async function connect(credential: string, slots = 2) {
	const socket = new WebSocket(`ws://127.0.0.1:${port}/runner`, {
		headers: { authorization: `Bearer ${credential}` }
	});
	sockets.push(socket);
	await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
	const welcome = new Promise((resolve) => socket.once('message', resolve));
	socket.send(
		JSON.stringify({
			type: 'hello',
			protocol: PROTOCOL_VERSION,
			version: '1.0.0',
			slots,
			workspaces: [],
			agents: []
		})
	);
	await welcome;
	return socket;
}

/** The connection drops without a close handshake, the way a lost network or a crashed runner ends it. */
async function lose(socket: WebSocket) {
	// the bus event itself, not vi.waitFor: that one moves a fake clock on while it polls
	const gone = new Promise<void>((resolve) => {
		const unsubscribe = subscribe((event) => {
			if (event.type !== 'machine.disconnected') return;
			unsubscribe();
			resolve();
		});
	});
	socket.terminate();
	await gone;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const causeCodes = (runId: number) =>
	runs.waitReason(db, runId, limits())!.causes.map((cause) => cause.code);

describe("a machine's pool", () => {
	it('keeps a run queued while its machine is not connected and starts it on the machine’s hello alone', async () => {
		const s = setup();
		const { credential } = pair();
		const fake = hangingExecutor();
		start(fake.executor);
		const run = s.queue(s.machinePool);
		await flush();
		expect(s.state(run)).toBe('queued');

		await connect(credential);

		await vi.waitFor(() => expect(s.state(run)).toBe('running'));
	});

	it('runs at most as many runs at once as the machine reported slots, and a full pool waits with real numbers', async () => {
		const s = setup();
		const { credential } = pair();
		const fake = hangingExecutor();
		start(fake.executor);
		const queued = [s.queue(s.machinePool), s.queue(s.machinePool), s.queue(s.machinePool)];

		await connect(credential, 2);

		await vi.waitFor(() => expect(queued.map(s.state)).toEqual(['running', 'running', 'queued']));
		expect(runs.waitReason(db, queued[2], limits())!.causes[0]).toEqual({
			code: 'pool_full',
			pool: `runner:${MACHINE}`,
			active: 2,
			limit: 2
		});
	});

	it('closes again when the machine goes, so a new run waits for it', async () => {
		const s = setup();
		const { credential } = pair();
		const fake = hangingExecutor();
		start(fake.executor);
		await lose(await connect(credential));

		const run = s.queue(s.machinePool);
		await flush();

		expect(s.state(run)).toBe('queued');
		expect(causeCodes(run)).toEqual(['machine_offline']);
	});
});

describe('fail-closed pools of machines', () => {
	it('gives a runner pool without a connected machine no slot in the claim and the wait reason, even without a pairing, while other pools keep the default', () => {
		const s = setup();
		const ghost = s.profile('runner:ghost');
		const gpu = runs.createProfile(db, user, {
			name: 'gpu',
			executor: 'builtin',
			provider: 'anthropic',
			model: 'm',
			pool: 'gpu'
		}).id;
		pair(); // a paired machine that is not connected
		const limits = { global: 10, pools: {} };
		const [never, unpaired, other] = [s.queue(s.machinePool), s.queue(ghost), s.queue(gpu)];

		expect(runs.claimRun(db, system, limits)?.id).toBe(other);
		expect(runs.claimRun(db, system, limits)).toBeUndefined();

		for (const run of [never, unpaired]) {
			const reason = runs.waitReason(db, run, limits)!;
			expect(reason.poolLimit).toBe(0);
			expect(reason.causes.map((cause) => cause.code)).not.toContain('pool_full');
		}
		expect(runs.DEFAULT_POOL_SLOTS).toBe(1);
		const second = s.queue(gpu);
		expect(runs.waitReason(db, second, limits)).toMatchObject({ poolLimit: 1 });
	});
});

describe('why a run of a machine waits', () => {
	const WAY_OUT =
		'Ausweg: Dort `kabai-studio runner start` ausführen (bzw. unter Einstellungen → Rechner koppeln) oder den Durchlauf abbrechen und mit einem anderen Profil starten.';

	it('names the machine and the way out, never a full pool of 0: never connected, not connected since, not paired', async () => {
		const s = setup();
		const { credential } = pair();
		const ghost = s.profile('runner:ghost');
		const [mine, other] = [s.queue(s.machinePool), s.queue(ghost)];
		const reason = (run: number) => runs.waitReason(db, run, limits())!;

		expect(reason(mine).causes).toEqual([{ code: 'machine_never_connected', machine: MACHINE }]);
		expect(reason(mine).text).toBe(`Rechner „${MACHINE}“ wurde noch nie verbunden. ${WAY_OUT}`);
		expect(reason(other).causes).toEqual([{ code: 'machine_unpaired', machine: 'ghost' }]);
		expect(reason(other).text).toBe(`Rechner „ghost“ ist nicht gekoppelt. ${WAY_OUT}`);

		await lose(await connect(credential));
		const seen = db.prepare('SELECT last_seen_at FROM runners WHERE name = ?').get(MACHINE)!
			.last_seen_at as string;
		const since = `${seen.slice(0, 16)} UTC`;
		expect(reason(mine).causes).toEqual([{ code: 'machine_offline', machine: MACHINE, since }]);
		expect(reason(mine).text).toBe(
			`Rechner „${MACHINE}“ ist nicht verbunden seit ${since}. ${WAY_OUT}`
		);
	});

	it('adds the other causes after the machine', () => {
		const s = setup();
		pair();
		s.queue(s.machinePool);
		const second = s.queue(s.machinePool);
		const reason = runs.waitReason(db, second, { global: 0, pools: {} })!;
		expect(reason.text).toBe(
			`Rechner „${MACHINE}“ wurde noch nie verbunden. Außerdem: das globale Limit ist erreicht (0 von 0 aktiv), vor ihm in der Warteschlange: 1. ${WAY_OUT}`
		);
	});

	it.each(['en', 'de'] as const)(
		'tells the board (%s) which machine it waits for and the way out, cancelling the run included',
		(locale) => {
			const causes: WaitCause[] = [
				{ code: 'machine_offline', machine: MACHINE, since: '2026-10-18 15:02 UTC' },
				{ code: 'machine_never_connected', machine: MACHINE },
				{ code: 'machine_unpaired', machine: MACHINE }
			];
			const cancel = locale === 'en' ? 'cancel the run' : 'den Durchlauf abbrechen';
			const texts = causes.map(({ code, ...params }) =>
				translate(locale, `lage.wait.${code}`, params)
			);
			const quoted = locale === 'en' ? `"${MACHINE}"` : `„${MACHINE}“`;
			for (const text of texts) {
				expect(text).toContain(quoted);
				expect(text).toContain(cancel);
			}
			expect(texts[0]).toContain('2026-10-18 15:02 UTC');
			expect(texts[0]).toContain('kabai-studio runner start');
			expect(texts[1]).toContain('kabai-studio runner start');
		}
	);
});

describe('the server dead-man for a lost machine', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	});

	/** Two active runs on the machine (one waiting for an approval), one queued behind them and one cloud run. */
	async function busyMachine() {
		const s = setup();
		const { credential } = pair();
		const fake = hangingExecutor();
		const approve: ApprovalPolicy = () => new Promise(() => {}); // the approval never comes
		const statesAtStart = new Map<number, unknown[]>();
		const tokensAtStart = new Map<number, boolean[]>();
		const watched: Executor = {
			execute: (run, io) => {
				const earlier = fake.calls.filter((call) => call.run.profile.pool !== 'cloud').slice(0, 2);
				statesAtStart.set(
					run.id,
					earlier.map((call) => s.state(call.run.id))
				);
				tokensAtStart.set(
					run.id,
					earlier.map((call) => runs.runForToken(db, call.run.token) !== undefined)
				);
				return fake.executor.execute(run, io);
			}
		};
		start(watched, approve);
		const [running, waiting, queued] = [
			s.queue(s.machinePool),
			s.queue(s.machinePool),
			s.queue(s.machinePool)
		];
		const cloud = s.queue(s.cloud);
		const socket = await connect(credential, 2);
		await vi.waitFor(() => expect(fake.calls).toHaveLength(3));
		void fake.call(waiting).io.approval({ key: 'call-1', kind: 'execute', title: 'ls' });
		expect([running, waiting, queued, cloud].map(s.state)).toEqual([
			'running',
			'waiting_approval',
			'queued',
			'running'
		]);
		return {
			...{ s, fake, credential, socket, running, waiting, queued, cloud },
			...{ statesAtStart, tokensAtStart }
		};
	}

	it('fails the active runs of the pool 40 s after the loss with runner_disconnected and a way out, revoking their tokens before the executor sees the signal', async () => {
		const m = await busyMachine();
		await lose(m.socket);

		vi.advanceTimersByTime(DEADLINE_MS - 1);
		await flush();
		expect([m.running, m.waiting].map(m.s.state)).toEqual(['running', 'waiting_approval']);

		vi.advanceTimersByTime(1);
		await flush();

		for (const run of [m.running, m.waiting]) {
			expect(m.s.state(run)).toBe('failed');
			expect(m.s.error(run)).toBe(
				`[runner_disconnected] Rechner „${MACHINE}“ war länger als 40 s nicht verbunden; seine Agents wurden dort beendet.`
			);
			const call = m.fake.call(run);
			expect(call.io.signal.aborted).toBe(true);
			expect(call.abortedWithToken).toBe(false);
			expect(runs.runForToken(db, call.run.token)).toBeUndefined();
		}
		const comments = db
			.prepare('SELECT author_kind, run_id, body FROM comments ORDER BY id')
			.all()
			.filter((comment) => String(comment.body).includes('runner_disconnected'));
		expect(comments.map((comment) => comment.run_id)).toEqual([m.running, m.waiting]);
		for (const comment of comments) {
			expect(comment.author_kind).toBe('system');
			expect(comment.body).toMatch(
				/\nAusweg: Rechner wieder verbinden \(dort `kabai-studio runner start`\) und den Durchlauf neu starten\.$/
			);
		}
		expect(m.s.state(m.queued)).toBe('queued'); // its pool has room now, but no machine
		expect(causeCodes(m.queued)).toEqual(['machine_offline']);
		expect(m.s.state(m.cloud)).toBe('running');
		expect(m.fake.call(m.cloud).io.signal.aborted).toBe(false);
	});

	it('leaves the runs of another machine alone when one machine is lost', async () => {
		const s = setup();
		const fake = hangingExecutor();
		start(fake.executor);
		const otherPool = s.profile('runner:other');
		const lostRun = s.queue(s.machinePool);
		const otherRun = s.queue(otherPool);
		const lostSocket = await connect(pair().credential, 1);
		await connect(pair('other').credential, 1);
		await vi.waitFor(() => expect(fake.calls).toHaveLength(2));

		await lose(lostSocket);
		vi.advanceTimersByTime(DEADLINE_MS);
		await flush();

		expect([lostRun, otherRun].map(s.state)).toEqual(['failed', 'running']);
		expect(fake.call(otherRun).io.signal.aborted).toBe(false);
	});

	it('does not lengthen the deadline when a second disconnect arrives', async () => {
		const m = await busyMachine();
		await lose(m.socket);
		vi.advanceTimersByTime(5000);
		publish({ type: 'machine.disconnected', actor: system, name: MACHINE });
		vi.advanceTimersByTime(DEADLINE_MS - 5000);
		await flush();
		expect([m.running, m.waiting].map(m.s.state)).toEqual(['failed', 'failed']);
	});

	const INTERRUPTED = `[runner_disconnected] Die Verbindung zu Rechner „${MACHINE}“ war unterbrochen; seine Agents werden dort beendet.`;

	/** Both runs have ended for the interruption before the queued run of the same pool starts on the new connection. */
	async function expectEndedBeforeTheNextRun(m: Awaited<ReturnType<typeof busyMachine>>) {
		await vi.waitFor(() => expect(m.s.state(m.queued)).toBe('running'));
		for (const run of [m.running, m.waiting]) {
			expect(m.s.state(run)).toBe('failed');
			expect(m.s.error(run)).toBe(INTERRUPTED);
			const call = m.fake.call(run);
			expect(call.io.signal.aborted).toBe(true);
			expect(call.abortedWithToken).toBe(false);
			expect(m.statesAtStart.get(m.queued)).toEqual(['failed', 'failed']);
			expect(m.tokensAtStart.get(m.queued)).toEqual([false, false]);
		}
		const comment = db.prepare('SELECT body FROM comments WHERE run_id = ?').get(m.running)!
			.body as string;
		expect(comment).toMatch(/\nAusweg: Den Durchlauf neu starten\.$/);
		expect(m.s.state(m.cloud)).toBe('running');
	}

	it('fails the active runs when the machine is back after 3 s, before the claim starts a new run on it', async () => {
		const m = await busyMachine();
		await lose(m.socket);
		vi.advanceTimersByTime(3000);
		await flush();
		expect([m.running, m.waiting].map(m.s.state)).toEqual(['running', 'waiting_approval']);

		await connect(m.credential, 2);

		await expectEndedBeforeTheNextRun(m);
		vi.advanceTimersByTime(10 * DEADLINE_MS);
		await flush();
		expect(m.s.state(m.queued)).toBe('running');
	});

	it('fails the active runs of a replaced connection the same way', async () => {
		const m = await busyMachine();
		const replaced = new Promise((resolve) => m.socket.once('close', resolve));

		await connect(m.credential, 2);

		expect(await replaced).toBe(CLOSE.replaced);
		await expectEndedBeforeTheNextRun(m);
	});

	it('starts the deadline afresh when the machine is lost again after a reconnect', async () => {
		const m = await busyMachine();
		await lose(m.socket);
		vi.advanceTimersByTime(DEADLINE_MS / 2);
		const again = await connect(m.credential, 2);
		await vi.waitFor(() => expect(m.s.state(m.queued)).toBe('running'));
		vi.advanceTimersByTime(1000);
		await lose(again);
		vi.advanceTimersByTime(DEADLINE_MS - 1);
		await flush();
		expect(m.s.state(m.queued)).toBe('running');
		vi.advanceTimersByTime(1);
		await flush();
		expect(m.s.state(m.queued)).toBe('failed');
	});

	it('leaves an answer that a run lost before its first sign of life never showed to the next run', async () => {
		const s = setup();
		const { credential } = pair();
		const fake = hangingExecutor();
		const runner = start(fake.executor);
		const ticketId = s.newTicket();
		const socket = await connect(credential);
		const asking = s.queue(s.machinePool, ticketId);
		await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
		const questionId = requestHuman(db, { kind: 'agent', runId: asking }, ticketId, {
			question: 'Export all columns or only id and title?',
			options: [{ label: 'All' }, { label: 'Only id and title' }]
		}).id;
		fake.call(asking).done();
		await vi.waitFor(() => expect(s.state(asking)).toBe('paused'));
		expect(answerQuestion(db, user, questionId, { option: 2 }).resumesRun).toBe(true);
		const collected = () =>
			db.prepare('SELECT collected_at FROM questions WHERE id = ?').get(questionId)!.collected_at;
		const resumed = db.prepare('SELECT max(id) AS id FROM runs').get()!.id as number;
		await vi.waitFor(() => expect(s.state(resumed)).toBe('running'));
		fake.call(resumed).io.emit({ type: 'log', payload: { kind: 'prompt' } }); // no sign of life

		await lose(socket);
		vi.advanceTimersByTime(DEADLINE_MS);
		await flush();

		expect(s.error(resumed)).toMatch(/^\[runner_disconnected\] /);
		expect(collected()).toBeNull();
		const next = runs.createRun(db, user, { ticketId, profileId: s.cloud }).id;
		const prompt = assemblePrompt(db, {
			id: next,
			ticketId,
			profile: runs.getProfile(db, s.cloud)
		}).user;
		expect(prompt).toContain('Answer: 2. Only id and title');
	});
});

describe('a profile whose run is working on a machine', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	});

	/** One run working on the machine's only slot, on a profile someone is about to change. */
	async function workingRun() {
		const s = setup();
		const { credential } = pair();
		const fake = hangingExecutor();
		start(fake.executor);
		const run = s.queue(s.machinePool);
		const socket = await connect(credential, 1);
		await vi.waitFor(() => expect(s.state(run)).toBe('running'));
		const change = (patch: Partial<runs.Profile>) => () =>
			runs.updateProfile(db, user, s.machinePool, patch);
		return { s, fake, socket, run, change };
	}

	const PLACE_CHANGES: [string, Partial<runs.Profile>][] = [
		['machine', { pool: 'runner:other' }],
		['agent', { agent: 'reviewer' }],
		['kind', { executor: 'builtin', provider: 'anthropic', model: 'm', pool: 'cloud' }]
	];

	it.each(PLACE_CHANGES)(
		'refuses to change its %s, so the loss of the machine still ends the run',
		async (_, patch) => {
			const m = await workingRun();

			expect.soft(m.change(patch)).toThrow(`dieses Profils sind noch offen: ${m.run}.`);
			await lose(m.socket);
			vi.advanceTimersByTime(DEADLINE_MS);
			await flush();

			expect(m.s.state(m.run)).toBe('failed');
			expect(m.s.error(m.run)).toContain(`[runner_disconnected] Rechner „${MACHINE}“`);
		}
	);

	it('still counts the run on the machine it works on after a refused move', async () => {
		const m = await workingRun();
		const sameMachine = runs.createProfile(db, user, {
			name: 'second',
			executor: 'acp',
			agent: 'coder',
			pool: `runner:${MACHINE}`
		}).id;

		expect.soft(m.change({ pool: 'runner:other' })).toThrow();
		const next = m.s.queue(sameMachine);
		await flush();

		expect(m.s.state(next)).toBe('queued');
		expect(causeCodes(next)).toEqual(['pool_full']);
	});

	it('takes a new name and the change once the run has ended', async () => {
		const m = await workingRun();

		m.change({ name: 'renamed', pool: `runner:${MACHINE}`, agent: 'coder' })();
		m.fake.call(m.run).done();
		await vi.waitFor(() => expect(m.s.state(m.run)).not.toBe('running'));
		m.change({ pool: 'runner:other' })();

		expect(runs.getProfile(db, m.s.machinePool)).toMatchObject({
			name: 'renamed',
			pool: 'runner:other'
		});
	});
});

describe('a run that talks to its machine', () => {
	it('takes no frame from another machine, neither in the executor nor in run_events', async () => {
		const s = setup();
		const mine = pair();
		const other = pair('other');
		const received: unknown[] = [];
		const executor: Executor = {
			execute: async (run, io) => {
				const order = { run: run.id, workspace: 'site', ticket: 'STU-1', agent: 'claude' };
				const machine = channel.openRun(
					MACHINE,
					{ ...order, token: run.token },
					{
						onMessage: (message) => {
							received.push(message);
							io.emit({ type: 'message', payload: { text: String(message.text) } });
						},
						signal: io.signal
					}
				);
				await machine.ended;
				return { ending: 'end_turn' };
			}
		};
		start(executor);
		const socket = await connect(mine.credential);
		const stranger = await connect(other.credential);
		const run = s.queue(s.machinePool);
		await vi.waitFor(() => expect(s.state(run)).toBe('running'));
		const messages = () =>
			db
				.prepare("SELECT payload FROM run_events WHERE run_id = ? AND type = 'message'")
				.all(run)
				.map((event) => String(event.payload));
		const say = (from: WebSocket, text: string) =>
			from.send(JSON.stringify({ type: 'acp', run, message: { text } }));

		say(stranger, 'forged');
		stranger.send(
			JSON.stringify({ type: 'ended', run, reason: 'exited', exitCode: 0, stderrTail: '' })
		);
		stranger.ping();
		await new Promise((resolve) => stranger.once('pong', resolve));
		say(socket, 'genuine');

		await vi.waitFor(() => expect(messages()).toHaveLength(1));
		expect(received).toEqual([{ text: 'genuine' }]);
		expect(messages()[0]).toContain('genuine');
		expect(s.state(run)).toBe('running');
	});
});

describe('the end of a lost machine’s runs that cannot be written', () => {
	it('is logged and leaves server and connection standing', async () => {
		setup();
		const { credential } = pair();
		start(hangingExecutor().executor);
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const prepare = db.prepare.bind(db);
		vi.spyOn(db, 'prepare').mockImplementation((sql) => {
			if (sql.includes('p.pool = ?')) throw new Error('database is locked');
			return prepare(sql);
		});

		const socket = await connect(credential);

		expect(socket.readyState).toBe(WebSocket.OPEN);
		expect(errors.mock.calls.map(String).join()).toContain('database is locked');
		vi.restoreAllMocks();
	});
});

describe('taking an answer back on a paired machine', () => {
	it('cancels the follow-up run working on the machine: its token is gone before its executor sees the abort, and its slot frees', async () => {
		const s = setup();
		const { credential } = pair();
		const fake = hangingExecutor();
		const runner = start(fake.executor);
		const ticketId = s.newTicket();
		await connect(credential, 1);
		const asking = s.queue(s.machinePool, ticketId);
		await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
		const questionId = requestHuman(db, { kind: 'agent', runId: asking }, ticketId, {
			question: 'Export all columns or only id and title?',
			options: [{ label: 'All' }, { label: 'Only id and title' }]
		}).id;
		fake.call(asking).done();
		await vi.waitFor(() => expect(s.state(asking)).toBe('paused'));
		answerQuestion(db, user, questionId, { option: 2 });
		const resumed = db.prepare('SELECT max(id) AS id FROM runs').get()!.id as number;
		await vi.waitFor(() => expect(s.state(resumed)).toBe('running'));
		fake.call(resumed).io.emit({ type: 'message', payload: { text: 'Working on it.' } });

		expect(runner.retractAnswer(questionId)).toEqual([resumed]);

		expect(s.state(resumed)).toBe('cancelled');
		expect(fake.call(resumed).io.signal.aborted).toBe(true);
		expect(fake.call(resumed).abortedWithToken).toBe(false);
		const other = s.queue(s.machinePool);
		await vi.waitFor(() => expect(s.state(other)).toBe('running'));
	});
});
