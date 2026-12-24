// The real `runner start` against the real /runner channel, with the fake agent in a real git repository. The only
// processes ever signalled are the ones these runs start.
import { execFileSync, spawn as spawnProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { migrate, openDb } from '../db';
import { issuePairingCode, pairRunner } from '../domain/runners';
import {
	END_AGENTS_TIMEOUT_MS,
	type RunnerFrame,
	type SpawnFrame,
	type SpawnedFrame
} from '../runner-protocol';
import { createRunnerChannel, type RunnerChannel } from '../runner-channel';
import type { RunEnd } from '../runner-channel-runs';
import { CREDENTIAL_FILE, FLOOR_FILE } from '../runner-pair';
import { runnerStartCommand, type StartContext } from '../runner-start';
import { KILL_GRACE_MS, killTree, processTable, watchTree, type TreeKill } from '../tree-kill';
import { createAgentRuns, DRAIN_MS, RESULT_TIMEOUT_MS, type AgentRunsContext } from './agent-runs';

// no input makes the real gate throw, so this one does when the agent says so
vi.mock('./acp-gate', async (importOriginal) => {
	const real = await importOriginal<typeof import('./acp-gate')>();
	return {
		...real,
		createAcpGate: (options: Parameters<typeof real.createAcpGate>[0]) => {
			const gate = real.createAcpGate(options);
			const fromAgent = gate.fromAgent.bind(gate);
			gate.fromAgent = (message) => {
				if (JSON.stringify(message).includes('break the gate'))
					throw new Error(`secret ${options.worktree}`);
				return fromAgent(message);
			};
			return gate;
		}
	};
});

const FAKE_AGENT = fileURLToPath(new URL('./fake-acp-agent.ts', import.meta.url));
const TOKEN = 'run-token-0123456789-abcdefghijklmnop';

let home: string;
let repo: string;
let marker: string;
let lines: string[];
let db: ReturnType<typeof openDb>;
let channel: RunnerChannel;
let server: Server;
/** Studio's ends of the channel connections, to stop it from reading. */
let studioSockets: Socket[];
let origin: string;
let credential: string;
let mcp: (response: ServerResponse, authorization: string | undefined) => void;
const stops: AbortController[] = [];
const running: Promise<unknown>[] = [];

const gitIn = (folder: string, ...args: string[]) =>
	execFileSync('git', args, {
		cwd: folder,
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
		encoding: 'utf8'
	}).trim();

const answerMcp: typeof mcp = (response, authorization) => {
	if (authorization !== `Bearer ${TOKEN}`) return void response.writeHead(401).end();
	response.writeHead(200, { 'content-type': 'application/json' });
	response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '1' } }));
};

beforeEach(async () => {
	home = mkdtempSync(join(tmpdir(), 'studio-agent-runs-'));
	repo = join(home, 'private-workspace');
	marker = join(home, 'started');
	mkdirSync(repo);
	gitIn(repo, 'init', '-q', '-b', 'main');
	gitIn(
		repo,
		'-c',
		'user.name=seed',
		'-c',
		'user.email=seed@example.com',
		'commit',
		'--allow-empty',
		'-qm',
		'seed'
	);
	writeFileSync(
		join(home, '.gitconfig'),
		'[user]\n\tname = Global Person\n\temail = global@example.com\n'
	);
	lines = [];
	mcp = answerMcp;
	db = openDb(':memory:');
	migrate(db);
	channel = createRunnerChannel(db, { origin: () => undefined });
	server = createServer((request, response) => mcp(response, request.headers.authorization));
	studioSockets = [];
	server.on('upgrade', (request, socket, head) => {
		studioSockets.push(socket as Socket);
		channel.handleUpgrade(request, socket, head);
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	credential = pairRunner(db, { code: issuePairingCode().code, name: 'workstation' }).credential;
});

afterEach(async () => {
	vi.unstubAllEnvs();
	for (const stop of stops.splice(0)) stop.abort();
	await Promise.all(running.splice(0));
	channel.close();
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
	db.close();
	rmSync(home, { recursive: true, force: true });
});

type FloorPatch = {
	slots?: number;
	envAllow?: string[];
	agents?: Record<string, object>;
	workspaces?: Record<string, object>;
};

function writeConfig(patch: FloorPatch = {}) {
	const dir = join(home, 'config', 'kabai-studio');
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, CREDENTIAL_FILE),
		JSON.stringify({ studioOrigin: origin, name: 'workstation', credential })
	);
	const fake = {
		command: process.execPath,
		args: [FAKE_AGENT],
		env: { FAKE_AGENT_MARKER: marker }
	};
	writeFileSync(
		join(dir, FLOOR_FILE),
		JSON.stringify({
			studioOrigin: origin,
			slots: 2,
			workspaces: { app: { path: repo, unattended: true }, attended: { path: repo } },
			agents: { fake },
			...patch
		}),
		{ mode: 0o600 }
	);
}

const environment = () => ({
	HOME: home,
	PATH: process.env.PATH,
	XDG_CONFIG_HOME: join(home, 'config'),
	XDG_DATA_HOME: join(home, 'data')
});

/** `runner start` as server.ts runs it; `stop` is Ctrl+C. */
async function startMachine(patch: FloorPatch = {}, extra: Partial<StartContext> = {}) {
	writeConfig(patch);
	const stop = new AbortController();
	stops.push(stop);
	const sockets: WebSocket[] = [];
	const result = runnerStartCommand({
		env: environment(),
		platform: 'linux',
		locale: 'en',
		version: '1.0.0',
		log: (line) => lines.push(line),
		signal: stop.signal,
		random: () => 0,
		createSocket: (url, headers) => {
			const socket = new WebSocket(url, { headers });
			sockets.push(socket);
			return socket;
		},
		...extra
	});
	running.push(result);
	await vi.waitFor(() => expect(channel.connected().size).toBe(1), { timeout: 5_000 });
	return { stop, result, sockets };
}

type Order = { workspace?: string; agent?: string; ticket?: string };

let lastRun = 0;

/** A run as studio's executor drives it: what the agent says is collected in `said`. */
function openRun(order: Order = {}) {
	const run = ++lastRun;
	const abort = new AbortController();
	let said = '';
	const answered = new Map<number, unknown>();
	const machine = channel.openRun(
		'workstation',
		{ run, workspace: 'app', ticket: `KS-${run}`, agent: 'fake', token: TOKEN, ...order },
		{
			signal: abort.signal,
			onMessage: (message: any) => {
				said += message.params?.update?.content?.text ?? '';
				if (message.method === undefined) answered.set(message.id, message);
			}
		}
	);
	const ask = (id: number, method: string, params: object) =>
		machine.send({ jsonrpc: '2.0', id, method, params });
	const answer = (id: number) =>
		vi.waitFor(() => expect(answered.has(id)).toBe(true), { timeout: 8_000 });
	const spawned = async () => {
		const frame = await machine.spawned;
		expect(frame.type).toBe('spawned');
		return frame as SpawnedFrame;
	};
	/** Sends the prompt without waiting for its end. */
	const prompt = async (...commands: string[]) => {
		await spawned();
		ask(1, 'initialize', {});
		ask(2, 'session/new', {});
		await answer(2);
		const text = commands.join('\n');
		ask(3, 'session/prompt', { sessionId: 'fake', prompt: [{ type: 'text', text }] });
	};
	/** The PIDs of what the agent has started, once it has named `count` of them. */
	const children = async (count: number) => {
		const named = () =>
			[...said.matchAll(/(?:child|detached) (\d+)/g)].map(([, pid]) => Number(pid));
		await vi.waitFor(() => expect(named()).toHaveLength(count), { timeout: 8_000 });
		return named();
	};
	return { ...machine, run, spawned, prompt, answer, children, said: () => said };
}

const agentPids = () =>
	existsSync(marker) ? readFileSync(marker, 'utf8').trim().split('\n').map(Number) : [];

async function expectGone(pids: number[]) {
	await vi.waitFor(
		async () => {
			const table = (await processTable())!;
			expect(pids.filter((pid) => table.has(pid))).toEqual([]);
		},
		{ timeout: 5_000, interval: 50 }
	);
}

const worktreeOf = (ticket: string) =>
	join(home, 'data', 'kabai-studio', 'worktrees', 'app', ticket);
const refused = async (run: ReturnType<typeof openRun>) =>
	((await run.ended) as RunEnd & { code?: string }).code;

describe('a run on this machine', () => {
	it('starts the fake agent in the worktree of the ticket, which answers a prompt and reaches the studio MCP', async () => {
		await startMachine();
		const run = openRun();

		const spawned = await run.spawned();
		await run.prompt('write hello.txt hi there', 'garbage', 'mcp', 'say done');
		await run.answer(3);

		expect(spawned).toMatchObject({
			branch: `studio/KS-${run.run}`,
			base: gitIn(repo, 'rev-parse', 'HEAD')
		});
		expect(readFileSync(join(worktreeOf(`KS-${run.run}`), 'hello.txt'), 'utf8')).toBe('hi there');
		expect(run.said()).toContain('mcp 200');
		expect(run.said()).toContain('done');
		run.end();
		expect(await run.ended).toMatchObject({ type: 'ended', reason: 'killed' });
	});

	it('names start and end in the terminal, in the language of the machine and without the token', async () => {
		await startMachine({}, { locale: 'de' });
		const run = openRun();
		await run.spawned();
		run.end();
		await run.ended;

		expect(lines).toContain(`Durchlauf ${run.run}: Agent „fake“ im Workspace „app“ gestartet.`);
		expect(lines).toContain(`Durchlauf ${run.run}: Agent beendet.`);
		expect(lines.join('\n')).not.toContain(TOKEN);
		expect(lines.join('\n')).not.toContain(home);
	});
});

describe('what keeps an agent from starting', () => {
	it.each<[string, Order, string]>([
		['a workspace without unattended', { workspace: 'attended' }, 'unattended_not_allowed'],
		['an unknown workspace', { workspace: 'other' }, 'workspace_unknown'],
		['__proto__ as workspace', { workspace: '__proto__' }, 'workspace_unknown'],
		['constructor as workspace', { workspace: 'constructor' }, 'workspace_unknown'],
		['an unknown agent', { agent: 'other' }, 'agent_not_allowed'],
		['__proto__ as agent', { agent: '__proto__' }, 'agent_not_allowed'],
		['constructor as agent', { agent: 'constructor' }, 'agent_not_allowed'],
		['a ticket that is no reference', { ticket: '../KS-1' }, 'invalid_ticket_ref']
	])('refuses %s without starting a process', async (_case, order, code) => {
		await startMachine();

		expect(await refused(openRun(order))).toBe(code);

		expect(agentPids()).toEqual([]);
		expect(lines.join('\n')).toContain(`not started (${code})`);
		expect(lines.join('\n')).not.toContain(home);
	});

	it('takes no more runs than it has slots, also while the first is still being prepared', async () => {
		await startMachine({ slots: 1 });
		const first = openRun();
		const second = openRun();

		expect(await refused(second)).toBe('no_free_slot');
		await first.spawned();
		expect(await refused(openRun())).toBe('no_free_slot');
		first.end();
		await first.ended;
		await openRun().spawned();
	});

	it('takes no second run of a ticket whose worktree an agent is in, whatever slots are free', async () => {
		await startMachine({ slots: 2 });
		const first = openRun({ ticket: 'KS-5' });
		await first.spawned();

		expect(await refused(openRun({ ticket: 'KS-5' }))).toBe('ticket_already_running');

		await openRun({ ticket: 'KS-6' }).spawned();
		first.end();
		await first.ended;
		await openRun({ ticket: 'KS-5' }).spawned();
	});

	it('takes a ticket of the same number in another workspace', async () => {
		const second = join(home, 'second-workspace');
		execFileSync('git', ['clone', '-q', repo, second]);
		await startMachine({
			workspaces: {
				app: { path: repo, unattended: true },
				other: { path: second, unattended: true }
			}
		});
		await openRun({ ticket: 'KS-5' }).spawned();

		await openRun({ workspace: 'other', ticket: 'KS-5' }).spawned();
	});

	it.each<[string, typeof mcp]>([
		['refuses the token', (response) => void response.writeHead(401).end()],
		['sends it elsewhere', (response) => void response.writeHead(307, { location: '/x' }).end()],
		['answers with something else', (response) => void response.writeHead(200).end('<html>')]
	])('refuses with studio_mcp_unreachable when the MCP endpoint %s', async (_case, handler) => {
		await startMachine();
		mcp = handler;

		expect(await refused(openRun())).toBe('studio_mcp_unreachable');
		expect(agentPids()).toEqual([]);
	});

	const printed = () => lines.join('\n');

	it('names the setting that keeps a repository from being used, and tells studio only the code', async () => {
		gitIn(repo, 'config', 'filter.x.smudge', 'some-program');
		await startMachine();
		const run = openRun();

		expect(await run.ended).toEqual({
			type: 'refused',
			run: run.run,
			code: 'repository_runs_programs'
		});
		expect(printed()).toContain('sets filter.x.smudge');
		expect(printed()).toContain('move it from');
		expect(printed()).not.toContain(TOKEN);
		expect(printed()).not.toContain(home);
	});

	it('keeps control characters of the git configuration out of the terminal', async () => {
		gitIn(repo, 'config', 'filter.\x1b[2J\x07x.smudge', 'some-program');
		await startMachine();

		expect(await refused(openRun())).toBe('repository_runs_programs');

		expect(printed()).toContain('sets filter.[2Jx.smudge');
		expect(printed()).not.toMatch(/[^\P{Cc}\n]/u);
	});

	it('names the folder in the way, relative to the home folder', async () => {
		await startMachine();
		mkdirSync(worktreeOf('KS-77'), { recursive: true });
		writeFileSync(join(worktreeOf('KS-77'), 'mine'), '');

		expect(await refused(openRun({ ticket: 'KS-77' }))).toBe('worktree_conflict');

		expect(printed()).toContain('~/data/kabai-studio/worktrees/app/KS-77');
		expect(printed()).toContain('git worktree prune');
		expect(printed()).not.toContain(home);
	});

	it('names the cause of a start that failed for no expected reason', async () => {
		// spawn throws on such an argument, a failure nothing has named a code for
		const agents = { fake: { command: process.execPath, args: ['\0'] } };
		await startMachine({ agents });

		expect(await refused(openRun())).toBe('spawn_failed');

		expect(printed()).toMatch(/Run \d+: ERR_INVALID_ARG_VALUE\n/);
		expect(printed()).not.toContain(home);
	});

	it('ends a run that is still being prepared without ever starting its agent', async () => {
		await startMachine();
		let held: ServerResponse | undefined;
		mcp = (response) => void (held = response);
		const run = openRun();
		await vi.waitFor(() => expect(held).toBeDefined(), { timeout: 8_000 });

		run.end();

		expect(await run.ended).toMatchObject({ type: 'ended', reason: 'killed' });
		answerMcp(held!, `Bearer ${TOKEN}`);
		await sleep(500);
		expect(agentPids()).toEqual([]);
	});

	it('refuses a command that does not exist', async () => {
		await startMachine({ agents: { fake: { command: 'no-such-agent-binary' } } });

		expect(await refused(openRun())).toBe('agent_start_failed');
	});

	it('runs no file of the repository for a command that is a relative path', async () => {
		const script = `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)}, '1')\n`;
		writeFileSync(join(repo, 'agent'), script, { mode: 0o755 });
		gitIn(repo, 'add', 'agent');
		gitIn(repo, '-c', 'user.name=seed', '-c', 'user.email=seed@example.com', 'commit', '-qm', 'a');
		await startMachine({ agents: { fake: { command: './agent' } } });

		expect(await refused(openRun())).toBe('agent_start_failed');
		await sleep(500);
		expect(existsSync(marker)).toBe(false);
	});

	it('refuses, and ends the process again, when the process list cannot be read', async () => {
		const processes = {
			processTable: async () => undefined,
			killTree: vi.fn()
		};
		await startMachine({}, { processes });

		expect(await refused(openRun())).toBe('process_list_unreadable');

		expect(processes.killTree).not.toHaveBeenCalled();
		await expectGone(agentPids());
	});
});

/** The real tree kill, whose outcome is spoiled by `spoil` until `release` is called. */
function stubbornTreeKill(spoil: (result: TreeKill, pid: number) => TreeKill) {
	let stuck = true;
	const kill = vi.fn(async (...[agent]: Parameters<typeof killTree>) => {
		const result = await killTree(agent, { graceMs: 100 });
		return stuck ? spoil(result, agent.pid) : result;
	});
	return { kill, processes: { processTable, killTree: kill }, release: () => void (stuck = false) };
}

const stillPending = (promise: Promise<unknown>) =>
	Promise.race([promise.then(() => false), sleep(300).then(() => true)]);

describe('a run whose agent cannot be ended at once', () => {
	const entry = (pid: number) => ({ pid, ppid: 1, pgrp: pid, started: 'x' });

	it.each<[string, Parameters<typeof stubbornTreeKill>[0]]>([
		['has a process left', (result, pid) => ({ ...result, left: [entry(pid)] })],
		['could not be checked', (result) => ({ ...result, degraded: true })],
		[
			'is refused',
			() => {
				throw Object.assign(new Error('no'), { code: 'agent_start_mismatch' });
			}
		]
	])('keeps its slot while the tree %s, and ends unasked once it is gone', async (_case, spoil) => {
		const tree = stubbornTreeKill(spoil);
		await startMachine({ slots: 1 }, { processes: tree.processes });
		const run = openRun();
		await run.prompt('exit 3');

		expect(await stillPending(run.ended)).toBe(true);
		expect(await refused(openRun())).toBe('no_free_slot');
		tree.release();

		expect(await run.ended).toMatchObject({ reason: 'exited', exitCode: 3 });
		await openRun().spawned();
	});

	it('tries again with growing pauses, not in a busy loop', async () => {
		const tree = stubbornTreeKill((result) => ({ ...result, degraded: true }));
		await startMachine({}, { processes: tree.processes });
		const run = openRun();
		await run.prompt('exit 3');

		await sleep(2_000);

		// after 0, 0.5 and 1.5 s, each attempt taking its grace
		expect(tree.kill.mock.calls.length).toBeGreaterThanOrEqual(2);
		expect(tree.kill.mock.calls.length).toBeLessThanOrEqual(3);
		tree.release();
		await run.ended;
	});

	it('never pauses longer than half a minute between two tries', async () => {
		const degraded = { tree: [], sigkilled: [], left: [], degraded: true };
		const kill = vi.fn<typeof killTree>(async () => degraded);
		const { runs, order, collect } = directRuns({ processes: { processTable, killTree: kill } });
		await runs.spawn(order(1), collect);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			await expect(runs.end({ type: 'end', run: 1 })).rejects.toThrow();
			await vi.advanceTimersByTimeAsync(600_000);

			// six tries with a growing pause, then one every 30 s
			expect(kill.mock.calls.length).toBeGreaterThan(20);
		} finally {
			vi.useRealTimers();
			kill.mockImplementation(killTree);
			await runs.endAll();
		}
	});

	it('ends the agent itself through its handle when the tree kill is refused', async () => {
		let refusing = true;
		const refusedKill = async (...[agent]: Parameters<typeof killTree>) => {
			if (refusing) throw new Error('refused');
			return killTree(agent);
		};
		await startMachine({}, { processes: { processTable, killTree: refusedKill } });
		const run = openRun();
		await run.prompt(`flood ${17 * 1024 * 1024}`, 'hang');

		await expectGone(agentPids());
		refusing = false;

		expect(await run.ended).toMatchObject({ reason: 'killed' });
	});
});

describe('an agent the runner killed through its handle', () => {
	it('is reported as killed, also when its own exit is what brings the next try', async () => {
		let refusals = 1;
		const refusedOnce = async (...[agent]: Parameters<typeof killTree>) => {
			if (refusals-- > 0) throw new Error('refused');
			return killTree(agent);
		};
		await startMachine({}, { processes: { processTable, killTree: refusedOnce } });
		const run = openRun();
		// a line too long makes the runner end the agent, without studio asking for it
		await run.prompt(`flood ${17 * 1024 * 1024}`, 'hang');

		expect(await run.ended).toMatchObject({ reason: 'killed' });
		await expectGone(agentPids());
	});
});

/** The runs of a machine without a channel: what they send to studio is collected here. */
function directRuns(context: Partial<AgentRunsContext> = {}) {
	const env = environment();
	const agents = {
		fake: { command: process.execPath, args: [FAKE_AGENT], env: { FAKE_AGENT_MARKER: marker } }
	};
	const runs = createAgentRuns({
		floor: {
			studioOrigin: origin,
			slots: 2,
			envAllow: ['PATH', 'HOME'],
			stdioMcp: {},
			workspaces: { app: { path: repo, unattended: true } },
			agents
		},
		studioOrigin: origin,
		env,
		platform: 'linux',
		say: (key) => key,
		log: (line) => lines.push(line),
		agents: new Map(),
		processes: { processTable, killTree },
		...context
	});
	const sent: RunnerFrame[] = [];
	const collect = (frame: RunnerFrame) => {
		sent.push(frame);
		return 0;
	};
	const order = (run: number, ticket = `KS-${run}`): SpawnFrame => ({
		type: 'spawn',
		run,
		workspace: 'app',
		ticket,
		agent: 'fake',
		token: TOKEN
	});
	const types = () => sent.map(({ type }) => type);
	/** Sends the prompt once the session is there. */
	const prompt = async (run: number, ...commands: string[]) => {
		const ask = (id: number, method: string, params: object) =>
			runs.acp({ type: 'acp', run, message: { jsonrpc: '2.0', id, method, params } });
		ask(1, 'initialize', {});
		ask(2, 'session/new', {});
		await vi.waitFor(() => expect(JSON.stringify(sent)).toContain('"sessionId":"fake"'), {
			timeout: 8_000
		});
		const text = commands.join('\n');
		ask(3, 'session/prompt', { sessionId: 'fake', prompt: [{ type: 'text', text }] });
	};
	return { runs, sent, types, collect, order, prompt };
}

const agentStarted = () =>
	vi.waitFor(() => expect(agentPids()).toHaveLength(1), { timeout: 8_000 });

describe('the start and the end of a run crossing each other', () => {
	it('says nothing after the end of a run that was still being prepared', async () => {
		let held: ServerResponse | undefined;
		mcp = (response) => void (held = response);
		const { runs, order, collect, types } = directRuns();
		const spawning = runs.spawn(order(1), collect);
		await vi.waitFor(() => expect(held).toBeDefined(), { timeout: 8_000 });

		await runs.end({ type: 'end', run: 1 });
		await spawning;

		expect(types()).toEqual(['ended']);
	});

	it('answers one end, after spawned, for an end that arrives before the agent has been looked up', async () => {
		const looked = Promise.withResolvers<void>();
		const slowTable = async () => {
			await looked.promise;
			return processTable();
		};
		const { runs, order, collect, types } = directRuns({
			processes: { processTable: slowTable, killTree }
		});
		const spawning = runs.spawn(order(1), collect);
		await agentStarted();

		const ending = runs.end({ type: 'end', run: 1 });
		await sleep(200);
		looked.resolve();
		await Promise.all([spawning, ending]);

		expect(types()).toEqual(['spawned', 'ended']);
		await expectGone(agentPids());
	});

	/** A floor whose agent is this Node script, which gets the marker file as \`marker\`. */
	const floorRunning = (script: string): AgentRunsContext['floor'] => ({
		studioOrigin: origin,
		slots: 1,
		envAllow: [],
		stdioMcp: {},
		workspaces: { app: { path: repo, unattended: true } },
		agents: {
			fake: {
				command: process.execPath,
				args: ['-e', `const marker = ${JSON.stringify(marker)}; ${script}`],
				env: {}
			}
		}
	});

	it("never signals a tree for an agent whose PID is another process's when it is looked up", async () => {
		const strangersTable = async () => {
			await agentStarted();
			await expectGone(agentPids());
			const [pid] = agentPids();
			return new Map([[pid, { pid, ppid: 1, pgrp: pid, started: 'later' }]]);
		};
		const kill = vi.fn(killTree);
		const { runs, order, collect, types } = directRuns({
			processes: { processTable: strangersTable, killTree: kill },
			floor: floorRunning("require('fs').writeFileSync(marker, '' + process.pid)")
		});

		await runs.spawn(order(1), collect);
		await vi.waitFor(() => expect(types()).toContain('ended'), { timeout: 8_000 });

		expect(kill).not.toHaveBeenCalled();
	});

	it('ends what an agent that is gone before it is looked up has left in its group', async () => {
		const lateTable = async () => {
			await vi.waitFor(() => expect(agentPids()).toHaveLength(2), { timeout: 8_000 });
			await expectGone(agentPids().slice(0, 1));
			return processTable();
		};
		const script = `const child = require('child_process').spawn(process.execPath,
			['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
			require('fs').writeFileSync(marker, process.pid + '\\n' + child.pid);
			child.unref();`;
		const { runs, order, collect, types } = directRuns({
			processes: { processTable: lateTable, killTree },
			floor: floorRunning(script)
		});

		await runs.spawn(order(1), collect);
		await vi.waitFor(() => expect(types()).toContain('ended'), { timeout: 8_000 });

		await expectGone(agentPids());
	});

	it('starts no second process for a run that is open already', async () => {
		const { runs, order, collect, types } = directRuns();
		await runs.spawn(order(1), collect);
		await agentStarted();

		await runs.spawn(order(1, 'KS-2'), collect);
		await sleep(300);

		expect(types()).toEqual(['spawned', 'refused']);
		expect(agentPids()).toHaveLength(1);
		await runs.endAll();
	});

	it('does not call all runs ended while one of their agents may still run', async () => {
		const tree = stubbornTreeKill((result) => ({ ...result, degraded: true }));
		const { runs, order, collect, types } = directRuns({ processes: tree.processes });
		await runs.spawn(order(1), collect);

		await expect(runs.endAll()).rejects.toMatchObject({ code: 'agent_may_still_run' });

		expect(types()).toEqual(['spawned']);
		tree.release();
		await runs.endAll();
		expect(types()).toEqual(['spawned', 'ended']);
	});

	it(
		'passes on the output still in the pipe before the end of an agent',
		{ timeout: 15_000 },
		async () => {
			// signals nothing and reads nothing, so the output is still unread when the run ends
			const nothingKilled = async () => ({ tree: [], sigkilled: [], left: [], degraded: false });
			const { runs, order, prompt, sent } = directRuns({
				processes: { processTable, killTree: nothingKilled }
			});
			// studio takes nothing, so the output is held back from the first megabyte on
			const stuck = (frame: RunnerFrame) => {
				sent.push(frame);
				return JSON.stringify(frame).length;
			};
			await runs.spawn(order(1), stuck);
			const long = `say ${'y'.repeat(100_000)}`;
			await prompt(
				1,
				...Array<string>(11).fill(long),
				'wait 500',
				'say TAIL',
				'write done x',
				'hang'
			);
			const agent = (await processTable())!.get(agentPids()[0])!;
			await vi.waitFor(() => expect(existsSync(join(worktreeOf('KS-1'), 'done'))).toBe(true), {
				timeout: 8_000
			});

			await runs.end({ type: 'end', run: 1 });

			expect(sent.at(-1)!.type).toBe('ended');
			expect(JSON.stringify(sent.at(-2))).toContain('TAIL');
			await killTree(agent, { graceMs: 100 });
		}
	);

	it('ends a run whose next message alone is more than the agent may be behind', async () => {
		const { runs, order, collect, prompt, sent } = directRuns();
		await runs.spawn(order(1), collect);

		await prompt(1, 'x'.repeat(9 * 1024 * 1024));

		await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ code: 'agent_not_reading' }), {
			timeout: 8_000
		});
	});

	it('ends a run that has more waiting for studio than it may hold', async () => {
		const { runs, order, sent } = directRuns();
		const hoarding = (frame: RunnerFrame) => {
			sent.push(frame);
			return 20 * 1024 * 1024;
		};
		await runs.spawn(order(1), hoarding);

		// the first answer of the agent is already more than that
		runs.acp({
			type: 'acp',
			run: 1,
			message: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }
		});

		await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ code: 'studio_not_reading' }), {
			timeout: 8_000
		});
	});
});

describe('a side that does not read', () => {
	const MiB = 1024 * 1024;

	it('stops the agent from writing while studio does not read, and loses nothing', async () => {
		const { sockets } = await startMachine();
		const run = openRun();
		const pumped = join(worktreeOf(`KS-${run.run}`), 'pumped');
		const progress = () => (existsSync(pumped) ? Number(readFileSync(pumped, 'utf8')) : 0);
		await run.spawned();
		await run.prompt('wait 200', 'pump 400');
		studioSockets[0].pause();

		await sleep(3_000);

		// 40 MB were asked for; the runner holds about 1 MB, the rest of what got out sits in kernel buffers
		expect(progress()).toBeLessThan(250);
		expect(sockets[0].bufferedAmount).toBeLessThan(4 * MiB);

		studioSockets[0].resume();
		await run.answer(3);
		expect(run.said().length).toBe(400 * 100_000);
	}, 30_000);

	it('ends only the run of an agent that does not read what studio sends', async () => {
		await startMachine();
		const other = openRun();
		await other.spawned();
		const run = openRun();
		await run.prompt('deaf', 'say deaf', 'hang');
		await vi.waitFor(() => expect(run.said()).toContain('deaf'), { timeout: 8_000 });

		const text = 'x'.repeat(3 * MiB);
		for (let id = 4; id < 8; id++)
			run.send({
				jsonrpc: '2.0',
				id,
				method: 'session/prompt',
				params: { sessionId: 'fake', prompt: [{ type: 'text', text }] }
			});

		expect(await run.ended).toMatchObject({ reason: 'killed', code: 'agent_not_reading' });
		await other.prompt('say still here');
		await other.answer(3);
		expect(channel.connected().size).toBe(1);
	}, 30_000);
});

describe('the environment of the agent', () => {
	it('holds only what runner.json allows, and nothing overrides what is forced', async () => {
		const overridden = {
			GIT_CONFIG_GLOBAL: '/home/x/.gitconfig',
			GIT_AUTHOR_NAME: 'Someone Else',
			OPENCODE_DISABLE_CLAUDE_CODE: '0',
			CLAUDE_CODE_DISABLE_AUTO_MEMORY: '0',
			OPENCODE_SERVER_PASSWORD: 'mine'
		};
		await startMachine(
			{
				agents: {
					fake: {
						command: process.execPath,
						args: [FAKE_AGENT],
						env: { OWN: 'yes', ...overridden }
					}
				}
			},
			{
				env: {
					...environment(),
					PATH: `.:relative:${process.env.PATH}:`,
					CANARY: 'canary',
					STUDIO_SECRET_KEY: 'key'
				}
			}
		);
		const run = openRun();
		await run.prompt('env env.json');
		await run.answer(3);
		const env = JSON.parse(readFileSync(join(worktreeOf(`KS-${run.run}`), 'env.json'), 'utf8'));

		expect(env).not.toHaveProperty('CANARY');
		expect(env).not.toHaveProperty('STUDIO_SECRET_KEY');
		expect(env).not.toHaveProperty('XDG_DATA_HOME');
		expect(env).toMatchObject({
			HOME: home,
			OWN: 'yes',
			PATH: process.env
				.PATH!.split(':')
				.filter((entry) => entry.startsWith('/'))
				.join(':'),
			GIT_CONFIG_GLOBAL: '/dev/null',
			GIT_CONFIG_NOSYSTEM: '1',
			GIT_TERMINAL_PROMPT: '0',
			OPENCODE_DISABLE_CLAUDE_CODE: '1',
			CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
			GIT_AUTHOR_NAME: 'kabai studio agent',
			GIT_COMMITTER_EMAIL: 'agent@studio.invalid'
		});
		expect(env.OPENCODE_SERVER_PASSWORD).toMatch(/^[\w-]{43}$/);
		expect(Object.values(env)).not.toContain(TOKEN);
	});

	const author = async () => {
		const run = openRun();
		await run.prompt('write a.txt a', 'commit by the agent');
		await run.answer(3);
		return gitIn(worktreeOf(`KS-${run.run}`), 'log', '-1', '--format=%an <%ae> %cn <%ce>');
	};

	it('commits under the identity of the repository', async () => {
		gitIn(repo, 'config', 'user.name', 'Repo Person');
		gitIn(repo, 'config', 'user.email', 'repo@example.com');
		await startMachine();

		expect(await author()).toBe('Repo Person <repo@example.com> Repo Person <repo@example.com>');
	});

	it('commits as the studio agent without one, never as the global identity', async () => {
		// the runner reads the repository with git, which would see this one
		vi.stubEnv('GIT_CONFIG_GLOBAL', join(home, '.gitconfig'));
		await startMachine();

		expect(await author()).toBe(
			'kabai studio agent <agent@studio.invalid> kabai studio agent <agent@studio.invalid>'
		);
	});
});

describe('the end of a run', () => {
	const startWithChildren = async (...commands: string[]) => {
		const machine = await startMachine();
		const run = openRun();
		await run.prompt('child', 'detached', ...commands, 'hang');
		const pids = [...(await run.children(2)), ...agentPids()];
		return { ...machine, run, pids };
	};

	it('leaves no process after end, not even one in a session of its own', async () => {
		const { run, pids } = await startWithChildren('ignore-sigterm');
		const begin = Date.now();

		run.end();

		expect(await run.ended).toMatchObject({ reason: 'killed', exitCode: null });
		await expectGone(pids);
		expect(Date.now() - begin).toBeLessThanOrEqual(5_000);
	});

	it('starts the agent as the leader of its own process group, out of reach of a Ctrl+C', async () => {
		await startMachine();
		await openRun().spawned();
		await agentStarted();

		const table = (await processTable())!;

		expect(table.get(agentPids()[0])!.pgrp).toBe(agentPids()[0]);
	});

	it('ends what an agent leaves behind that ends by itself', async () => {
		const often = {
			processTable,
			killTree: (...[agent]: Parameters<typeof killTree>) => killTree(agent, { graceMs: 200 }),
			watchTree: (...[agent]: Parameters<typeof watchTree>) => watchTree(agent, { intervalMs: 50 })
		};
		await startMachine({}, { processes: often });
		const run = openRun();
		// ten looks at the tree
		await run.prompt('child', 'detached', 'wait 500', 'exit 3');
		const pids = await run.children(2);

		expect(await run.ended).toMatchObject({ reason: 'exited', exitCode: 3 });
		await expectGone(pids);
	});

	it('ends the ordinary children of an agent that ends before anything has looked at its tree', async () => {
		await startMachine();
		const run = openRun();
		await run.prompt('child', 'wait 200', 'exit 0');
		const pids = await run.children(1);

		expect(await run.ended).toMatchObject({ reason: 'exited', exitCode: 0 });
		await expectGone(pids);
	});

	it('leaves no process after the connection is lost', async () => {
		const { sockets, pids } = await startWithChildren();

		sockets[0].terminate();

		await expectGone(pids);
		await vi.waitFor(() => expect(channel.connected().size).toBe(1), { timeout: 5_000 });
	});

	it('leaves no process when the runner is stopped', async () => {
		const { stop, result, pids } = await startWithChildren();

		stop.abort();
		await result;

		await expectGone(pids);
	});

	it.each(['SIGTERM', 'SIGINT', 'SIGHUP'] as const)(
		'leaves no process when the runner process gets %s',
		async (signal) => {
			writeConfig();
			const runner = spawnProcess(process.execPath, ['server.ts', 'runner', 'start'], {
				cwd: fileURLToPath(new URL('../../../../', import.meta.url)),
				env: environment(),
				stdio: 'ignore'
			});
			const exited = new Promise((resolve) => runner.once('exit', resolve));
			try {
				await vi.waitFor(() => expect(channel.connected().size).toBe(1), { timeout: 8_000 });
				const run = openRun();
				await run.prompt('child', 'detached', 'hang');
				const pids = [...(await run.children(2)), ...agentPids()];

				runner.kill(signal);

				expect(await exited).toBe(0);
				await expectGone(pids);
			} finally {
				runner.kill('SIGKILL');
			}
		},
		20_000
	);

	it('ends the run with a code when the agent writes a line that is too long, and keeps the connection', async () => {
		await startMachine();
		const run = openRun();

		await run.prompt(`flood ${17 * 1024 * 1024}`, 'hang');

		expect(await run.ended).toMatchObject({ reason: 'killed', code: 'acp_message_too_large' });
		await expectGone(agentPids());
		expect(channel.connected().size).toBe(1);
	});

	it.each([
		['a message the gate refuses as too deep', 'deep', 'acp_message_too_deep'],
		['a gate that throws', 'say break the gate', 'gate_failed']
	])('passes nothing on any more after %s', async (_case, command, code) => {
		await startMachine();
		const run = openRun();

		await run.prompt(command, 'say afterwards', 'hang');

		expect(await run.ended).toMatchObject({ reason: 'killed', code });
		expect(run.said()).not.toContain('afterwards');
		await expectGone(agentPids());
	});

	it('ends only the run whose gate throws, and the text of the error stays on the machine', async () => {
		await startMachine();
		const other = openRun();
		await other.spawned();
		const run = openRun();

		await run.prompt('say break the gate', 'hang');

		expect(await run.ended).toMatchObject({ reason: 'killed', code: 'gate_failed' });
		expect(lines.join('\n')).not.toContain(home);
		expect(channel.connected().size).toBe(1);
		await other.prompt('say still here');
		await other.answer(3);
	});

	it('sends what the gate still holds back before the end of an agent that exits mid-word', async () => {
		await startMachine();
		const run = openRun();
		const start = worktreeOf(`KS-${run.run}`).slice(0, 6);

		await run.prompt(`partial ${start}`, 'exit 0');
		await run.ended;

		expect(run.said()).toBe(start);
	});

	it('sends at most 2 KB of the error output, without token, paths or secrets', async () => {
		await startMachine({
			agents: {
				fake: {
					command: process.execPath,
					args: [FAKE_AGENT],
					env: { API_KEY: 'sk-very-secret-value', FAKE_AGENT_MARKER: marker }
				}
			}
		});
		const run = openRun();
		const worktree = worktreeOf(`KS-${run.run}`);
		await run.prompt(
			`stderr ${'ü'.repeat(3000)}`,
			`stderr at ${worktree}/a.ts and ${repo}/.git with ${TOKEN}`,
			`stderr ${home}/.config/x sk-very-secret-value /etc/agent/config.json file:///srv/a/b`,
			'exit 1'
		);
		const { stderrTail } = (await run.ended) as { stderrTail: string } & RunEnd;

		expect(Buffer.byteLength(stderrTail)).toBeLessThanOrEqual(2048);
		expect(stderrTail).toContain(
			'at ./a.ts and <workspace>/.git with [run token]\n~/.config/x [secret] <path> <path>\n'
		);
		expect(stderrTail).not.toContain('�');
	});
});

describe('the result of a run', () => {
	const endedResult = async (run: ReturnType<typeof openRun>) =>
		((await run.ended) as Extract<RunEnd, { type: 'ended' }>).result;

	it('comes with the end: the commits and changes on the ticket branch, without secrets of this machine', async () => {
		await startMachine(
			{ envAllow: ['PATH', 'AGENT_KEY'] },
			{ env: { ...environment(), AGENT_KEY: 'key-of-this-machine' } }
		);
		const run = openRun();
		await run.prompt('write a.txt one', 'commit add a key-of-this-machine', 'write b.txt two');
		await run.answer(3);
		run.end();

		expect(await endedResult(run)).toMatchObject({
			branch: `studio/KS-${run.run}`,
			commits: [{ subject: 'add a [secret]' }],
			commitTotal: 1,
			fileTotal: 1,
			uncommitted: 1
		});
	});

	/** Commits a message of 5 MiB in one line, more than a frame may hold. */
	async function endWithHugeSubject(subject: string) {
		const run = openRun();
		await run.prompt('write a.txt one', 'commit x');
		await run.answer(3);
		writeFileSync(join(home, 'message'), subject);
		const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
		const commit = ['commit', '--allow-empty', '-qF', join(home, 'message')];
		gitIn(worktreeOf(`KS-${run.run}`), ...identity, ...commit);
		run.end();
		return run;
	}

	// git works through megabytes here, slowly on a busy machine
	const HUGE_SUBJECT_TEST_MS = 30_000;

	it(
		'is shortened for a huge subject, and the channel and the other runs stay',
		async () => {
			await startMachine();
			const bystander = openRun();
			await bystander.prompt('hang');

			const run = await endWithHugeSubject('x'.repeat(5 * 1024 * 1024));

			const result = await endedResult(run);
			expect(result).toMatchObject({ commitTotal: 2 });
			expect(result!.commits[0].subject).toMatch(/^x{1900,2000}/);
			expect(channel.connected().size).toBe(1);
			bystander.end();
			expect(await bystander.ended).toMatchObject({ type: 'ended', reason: 'killed' });
		},
		HUGE_SUBJECT_TEST_MS
	);

	it(
		'is missing, with the reason in the terminal, when git prints more than the runner reads',
		async () => {
			await startMachine();

			// combining marks have no width, so git does not cut them
			const run = await endWithHugeSubject(`x${'\u0301'.repeat(3 * 1024 * 1024)}`);

			expect(await endedResult(run)).toBeNull();
			expect(channel.connected().size).toBe(1);
			expect(lines.join('\n')).toMatch(/ending without a result: git log failed: .*maxBuffer/);
			expect(lines.join('\n')).not.toContain(home);
		},
		HUGE_SUBJECT_TEST_MS
	);

	it('is read within the time the runner waits for the end of a run, with room to spare', () => {
		const slowestEnd = KILL_GRACE_MS + DRAIN_MS + RESULT_TIMEOUT_MS;

		expect(END_AGENTS_TIMEOUT_MS - slowestEnd).toBeGreaterThanOrEqual(500);
	});

	it('is null, and the run still ends, when reading takes too long', async () => {
		const { runs, order, collect, types, sent } = directRuns({ resultTimeoutMs: 0 });
		await runs.spawn(order(1), collect);

		await runs.end({ type: 'end', run: 1 });

		expect(types()).toEqual(['spawned', 'ended']);
		expect(sent.at(-1)).toMatchObject({ result: null });
		expect(lines).toContain('cli.runner.start.noResult');
	});

	it('is not read any more when everything is ended at once', async () => {
		const { runs, order, collect, sent } = directRuns();
		await runs.spawn(order(1), collect);

		await runs.endAll();

		expect(sent.at(-1)).toMatchObject({ type: 'ended', result: null });
		expect(lines).not.toContain('cli.runner.start.noResult');
	});
});
