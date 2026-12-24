// The whole way of a coding ticket without a model or the internet: a real `runner pair` and `runner start` on loopback,
// the fake agent in a real git repository, and the human's approval. The only processes signalled are the ones started here.
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { getRequest, setResponse } from '@sveltejs/kit/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startFakeModel, type FakeModel } from '../../../tests/browser/fake-model.ts';
import { POST as pairRoute } from '../../routes/runner/pair/+server';
import { migrate, openDb } from './db';
import { ticketResult } from './domain/agent-result';
import * as board from './domain/board';
import { acceptTicket, startTicket } from './domain/intents';
import { issuePairingCode } from './domain/runners';
import * as runs from './domain/runs';
import { acpApproval } from './executors/acp-approval';
import { acpExecutor } from './executors/acp';
import { MACHINE, seed, serveMachines, user } from './executors/acp.fixture';
import { builtinExecutor } from './executors/builtin';
import { mcpEndpoint } from './mcp';
import { startRunner } from './runner';
import { runnerChannel } from './runner-channel';
import { FLOOR_FILE } from './runner-pair';
import { killTree, processTable, type ProcessEntry } from './tree-kill';

// the pairing route takes studio's database from this module
const studioDb = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('./db', async (importOriginal) => ({
	...(await importOriginal<typeof import('./db')>()),
	db: () => studioDb.current
}));

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FAKE_AGENT = fileURLToPath(new URL('./machine/fake-acp-agent.ts', import.meta.url));
const IDENTITY = 'Repository Owner <owner@example.com>';
const SUBJECT = 'Add the greeting';
// generous for a machine under load; the normal run takes a few seconds
const WAIT = { timeout: 60_000, interval: 50 };
const TEST_MS = 150_000;

let db: ReturnType<typeof openDb>;
let root: string;
let workspace: string;
let marker: string;
let studio: Awaited<ReturnType<typeof serveMachines>>;
let origin: string;
let engine: ReturnType<typeof startRunner>;
let model: FakeModel | undefined;
let machine: { child: ChildProcess; output: () => string } | undefined;

beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), 'studio-milestone-'));
	vi.stubEnv('HOME', join(root, 'home'));
	vi.stubEnv('XDG_CONFIG_HOME', join(root, 'home', 'config'));
	vi.stubEnv('XDG_DATA_HOME', join(root, 'home', 'data'));
	workspace = join(root, 'workspace');
	marker = join(root, 'agents');
	createRepository();
	db = openDb(':memory:');
	migrate(db);
	studioDb.current = db;
	studio = await serveMachines(db, studioRoutes(mcpEndpoint(db)));
	origin = `http://127.0.0.1:${studio.port}`;
	const executors = { builtin: builtinExecutor(db), acp: acpExecutor(db) };
	engine = startRunner(db, executors, undefined, undefined, { approve: acpApproval(db) });
});

afterEach(async () => {
	const agents = await agentProcesses();
	await stopMachine();
	for (const agent of agents) await endIfStillRunning(agent);
	engine.stop();
	await model?.close();
	model = undefined;
	await studio.close();
	db.close();
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

/** The routes of studio a machine and its agent reach over HTTP. */
function studioRoutes(mcp: ReturnType<typeof mcpEndpoint>): RequestListener {
	return async (incoming, outgoing) => {
		const request = await getRequest({ request: incoming, base: origin });
		const url = new URL(request.url);
		const event = { request, url, getClientAddress: () => '127.0.0.1', locals: { locale: 'en' } };
		const response =
			url.pathname === '/runner/pair' ? await pairRoute(event as never) : await mcp(request);
		setResponse(outgoing, response);
	};
}

function git(...args: string[]) {
	return execFileSync('git', args, {
		cwd: workspace,
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
		encoding: 'utf8'
	}).trim();
}

/** A repository with an identity of its own, another one for everything else, and unfinished work of the owner. */
function createRepository() {
	mkdirSync(workspace);
	mkdirSync(join(root, 'home'));
	writeFileSync(
		join(root, 'home', '.gitconfig'),
		'[user]\n\tname = Global Person\n\temail = global@example.com\n'
	);
	git('init', '-q', '-b', 'main');
	git('config', 'user.name', 'Repository Owner');
	git('config', 'user.email', 'owner@example.com');
	writeFileSync(join(workspace, 'readme.txt'), 'first line\n');
	git('add', '-A');
	git('commit', '-qm', 'seed');
	writeFileSync(join(workspace, 'readme.txt'), 'first line\nnot committed yet\n');
	writeFileSync(join(workspace, 'draft.txt'), 'untracked\n');
}

const workspaceState = () => ({
	branch: git('branch', '--show-current'),
	head: git('rev-parse', 'HEAD'),
	status: git('status', '--porcelain'),
	readme: readFileSync(join(workspace, 'readme.txt'), 'utf8'),
	draft: readFileSync(join(workspace, 'draft.txt'), 'utf8')
});

/** Nothing of the owner's configuration may be read: the machine gets this environment and no other. */
function machineEnvironment() {
	const { HOME, XDG_CONFIG_HOME, XDG_DATA_HOME, PATH } = process.env;
	if (!HOME?.startsWith(root)) throw new Error(`HOME is not the temporary one: ${HOME}`);
	return { HOME, XDG_CONFIG_HOME, XDG_DATA_HOME, PATH };
}

/** `kabai-studio runner pair`, then what its owner adds to runner.json by hand. */
async function pairMachine() {
	const { code } = issuePairingCode();
	const args = ['server.ts', 'runner', 'pair', origin, code, '--name', MACHINE];
	const options = { cwd: REPOSITORY_ROOT, env: machineEnvironment(), timeout: 60_000 };
	await promisify(execFile)(process.execPath, args, options);

	const file = join(process.env.XDG_CONFIG_HOME!, 'kabai-studio', FLOOR_FILE);
	const floor = JSON.parse(readFileSync(file, 'utf8'));
	floor.workspaces = { app: { path: workspace, unattended: true } };
	const env = { FAKE_AGENT_MARKER: marker };
	floor.agents = { coder: { command: process.execPath, args: [FAKE_AGENT], env } };
	writeFileSync(file, JSON.stringify(floor));
}

/** `kabai-studio runner start` as a process of its own, resolved once studio sees the machine. */
async function startMachine() {
	const child = spawn(process.execPath, ['server.ts', 'runner', 'start'], {
		cwd: REPOSITORY_ROOT,
		env: machineEnvironment(),
		stdio: ['ignore', 'pipe', 'pipe']
	});
	let output = '';
	for (const stream of [child.stdout!, child.stderr!])
		stream.on('data', (chunk) => (output += chunk));
	machine = { child, output: () => output };
	await vi.waitFor(() => expect(runnerChannel().connected().size, output).toBe(1), WAIT);
}

/** Ctrl+C on the machine; it ends its agents itself. Returns the exit code. */
async function stopMachine() {
	if (!machine) return undefined;
	const { child } = machine;
	machine = undefined;
	if (child.exitCode !== null || child.signalCode !== null) return child.exitCode;
	const exited = once(child, 'exit');
	child.kill('SIGTERM');
	// shorter than the hook timeout, so that the cleanup goes on; what its agents leave is ended after it
	const giveUp = setTimeout(() => child.kill('SIGKILL'), 8_000);
	const [code] = await exited;
	clearTimeout(giveUp);
	return code as number | null;
}

/** The process IDs the agents wrote down when they started. */
const agentIds = () =>
	existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean).map(Number) : [];

/** What still runs of the agents: each leads a process group that holds whatever it started. */
async function agentProcesses(): Promise<ProcessEntry[]> {
	const ids = new Set(agentIds());
	const table = (await processTable())!;
	return [...table.values()].filter(({ pid, pgrp }) => ids.has(pid) || ids.has(pgrp));
}

async function endIfStillRunning({ pid, started }: ProcessEntry) {
	if ((await processTable())?.get(pid)?.started === started)
		await killTree({ pid, started }, { graceMs: 0 });
}

const finishStep = (summary: string) =>
	`tool finish_step ${JSON.stringify({ result: 'done', summary })}`;

/** A small ticket whose description tells the fake agent what to do in which step. */
function writeTicket(ticketId: number) {
	const task = board.addTask(db, user, ticketId, 'greeting.txt exists');
	const description = [
		'Write the greeting file.',
		`on refine ${finishStep('The scope is clear.')}`,
		`on plan ${finishStep('One file, one commit.')}`,
		'on implement write greeting.txt hello',
		'on implement child',
		`on implement commit ${SUBJECT}`,
		`on implement tool complete_tasks {"task_ids":[${task.id}]}`,
		`on implement ${finishStep('Committed the greeting.')}`,
		`on critique ${finishStep('Not refuted.')}`
	].join('\n');
	board.updateTicket(db, user, ticketId, { description, size: 'XS' });
}

const column = (ticketId: number) => board.ticket(db, ticketId).column_step;

/** Waits until the chain has stopped: no run of the ticket is queued or working. */
const chainStopped = (ticketId: number) =>
	vi.waitFor(() => {
		const active = db
			.prepare(
				"SELECT id FROM runs WHERE ticket_id = ? AND state IN ('queued', 'running', 'waiting_approval')"
			)
			.all(ticketId);
		expect(active, machine?.output()).toEqual([]);
	}, WAIT);

const runsOf = (ticketId: number) =>
	db
		.prepare(
			`SELECT c.step, p.executor, r.state, r.step_result AS result, r.error FROM runs r
			JOIN columns c ON c.id = r.column_id JOIN agent_profiles p ON p.id = r.agent_profile_id
			WHERE r.ticket_id = ? ORDER BY r.id`
		)
		.all(ticketId)
		.map((row) => ({ ...row }));

const succeeded = (step: string, executor: 'acp' | 'builtin') => ({
	step,
	executor,
	state: 'succeeded',
	result: 'done',
	error: null
});

/** Pairs and starts a machine, then lets the human start the ticket and waits for the chain to end. */
async function startAndWait(ticketId: number) {
	await pairMachine();
	await startMachine();
	startTicket(db, user, ticketId);
	await chainStopped(ticketId);
}

function expectCommitOnTicketBranch(ref: string) {
	const branch = `studio/${ref}`;
	const format = '--format=%an <%ae>|%cn <%ce>|%s';
	expect(git('log', format, `main..${branch}`)).toBe(`${IDENTITY}|${IDENTITY}|${SUBJECT}`);
	expect(git('show', `${branch}:greeting.txt`)).toBe('hello');
}

function expectStoredResult(ticketId: number, ref: string) {
	expect(ticketResult(db, ticketId)).toEqual({
		latest: expect.objectContaining({
			machine: MACHINE,
			result: expect.objectContaining({
				branch: `studio/${ref}`,
				commits: [expect.objectContaining({ subject: SUBJECT })],
				stat: [expect.stringContaining('greeting.txt')],
				fileTotal: 1,
				uncommitted: 0
			})
		})
	});
}

async function approveAndExpectNothingLeft(ticketId: number) {
	expect(await agentProcesses()).toEqual([]);
	acceptTicket(db, user, ticketId);
	expect(column(ticketId)).toBe('done');
	expect(await stopMachine()).toBe(0);
}

describe('a coding ticket worked over a paired machine', () => {
	it(
		'goes from start to approval with the coding agent alone',
		async () => {
			const ticketId = seed(db, 'backlog').newTicket();
			writeTicket(ticketId);
			const before = workspaceState();

			await startAndWait(ticketId);

			expect(runsOf(ticketId)).toEqual(
				['refine', 'plan', 'implement', 'critique'].map((step) => succeeded(step, 'acp'))
			);
			expect(column(ticketId)).toBe('acceptance');
			expect(agentIds()).toHaveLength(4);
			const { ref } = board.ticket(db, ticketId);
			expectCommitOnTicketBranch(ref);
			expectStoredResult(ticketId, ref);
			expect(workspaceState()).toEqual(before);
			await approveAndExpectNothingLeft(ticketId);
		},
		TEST_MS
	);

	it(
		'runs only the implement step on the machine when the project has a model profile',
		async () => {
			const ticketId = seed(db, 'backlog').newTicket();
			writeTicket(ticketId);
			model = await startFakeModel();
			runs.createProfile(db, user, {
				name: 'model',
				executor: 'builtin',
				provider: 'openai-compatible',
				base_url: model.baseUrl,
				model: 'fake'
			});
			// the model's turn ends with finish_step, so one reply is one step
			for (const summary of ['Refined.', 'Planned.', 'Not refuted.'])
				model.reply({ call: { name: 'finish_step', args: { result: 'done', summary } } });

			await startAndWait(ticketId);

			expect(runsOf(ticketId)).toEqual([
				succeeded('refine', 'builtin'),
				succeeded('plan', 'builtin'),
				succeeded('implement', 'acp'),
				succeeded('critique', 'builtin')
			]);
			expect(column(ticketId)).toBe('acceptance');
			expect(agentIds()).toHaveLength(1);
			expectCommitOnTicketBranch(board.ticket(db, ticketId).ref);
			await approveAndExpectNothingLeft(ticketId);
		},
		TEST_MS
	);
});
