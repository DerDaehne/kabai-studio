// A paired machine for the tests of the ACP executor: the real /runner channel on one side, the real gate and an
// in-memory SDK agent on the other, so that only the agent process is missing.
import * as acp from '@agentclientprotocol/sdk';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { migrate, openDb } from '../db';
import * as board from '../domain/board';
import type { Actor } from '../domain/core';
import { issuePairingCode, pairRunner } from '../domain/runners';
import * as runs from '../domain/runs';
import type { Step } from '../domain/variants';
import { createAcpGate, type AcpGate, type Verdict } from '../machine/acp-gate';
import { startRunner, type ApprovalPolicy } from '../runner';
import { installRunnerChannel } from '../runner-channel';
import { PROTOCOL_VERSION, type ServerFrame, type SpawnFrame } from '../runner-protocol';
import { acpExecutor } from './acp';
import type { Executor } from './contract';
import { acpApproval } from './acp-approval';

export const MACHINE = 'workstation';
export const user: Actor = { kind: 'user' };

export type AgentTurn = {
	/** The text blocks of the prompt. */
	prompt: string[];
	/** The run token the machine put into `session/new`. */
	token: string;
	update: (update: object) => Promise<void>;
	ask: (toolCall: object, options?: object[]) => Promise<acp.RequestPermissionResponse['outcome']>;
	/** Resolves once studio sends `session/cancel`. */
	cancelled: Promise<void>;
	/** The agent process ends without answering. */
	die: (exitCode: number | null, stderrTail?: string) => void;
};
export type AgentScript = {
	prompt?: (turn: AgentTurn) => Promise<object> | object;
	modes?: acp.SessionModeState;
	initialize?: () => Promise<object> | object;
	setMode?: () => Promise<object> | object;
};
/** What the machine does with a spawn instead of starting the agent. */
export type SpawnReply = (
	spawn: SpawnFrame,
	send: (frame: object) => void
) => boolean | Promise<boolean>;

export const OPTIONS = [
	{ optionId: 'no-1', name: 'Reject', kind: 'reject_once' },
	{ optionId: 'yes-1', name: 'Allow', kind: 'allow_once' },
	{ optionId: 'ever', name: 'Always', kind: 'allow_always' }
];

type Session = { gate: AcpGate; toAgent: ReadableStreamDefaultController<acp.AnyMessage> };

export class FakeMachine {
	/** Every frame studio sent, in order. */
	readonly frames: ServerFrame[] = [];
	/** Every ACP message the gate let through to the agent. */
	readonly toAgent: acp.AnyMessage[] = [];
	readonly worktree = mkdtempSync(join(tmpdir(), 'acp-'));
	script: AgentScript = {};
	/** What the machine reports as result with the end of a run; a runner without the field sends none. */
	result?: unknown;
	onSpawn: SpawnReply = () => false;
	/** `ignore`: the machine never reports the end of a run. */
	onEnd: 'report' | 'ignore' = 'report';
	private readonly sessions = new Map<number, Session>();
	private socket!: WebSocket;

	async connect(port: number, credential: string, slots: number) {
		this.socket = new WebSocket(`ws://127.0.0.1:${port}/runner`, {
			headers: { authorization: `Bearer ${credential}` }
		});
		await new Promise((resolve, reject) => this.socket.once('open', resolve).once('error', reject));
		const welcome = new Promise((resolve) => this.socket.once('message', resolve));
		const hello = { type: 'hello', protocol: PROTOCOL_VERSION, version: '1.0.0', slots };
		this.send({ ...hello, workspaces: ['app'], agents: ['coder'] });
		await welcome;
		this.socket.on('message', (data) => void this.receive(JSON.parse(String(data))));
	}

	send = (frame: object) => this.socket.send(JSON.stringify(frame));

	/** An ACP message past the gate, as a machine that does not check could send it. */
	sendUnchecked = (run: number, message: object, inWorktree?: boolean) =>
		this.send({ type: 'acp', run, message, inWorktree });

	close() {
		this.socket.terminate();
		rmSync(this.worktree, { recursive: true, force: true });
	}

	private async receive(frame: ServerFrame) {
		this.frames.push(frame);
		if (frame.type === 'spawn') return this.spawn(frame);
		if (frame.type === 'acp') return this.pass(frame.run, (gate) => gate.fromStudio(frame.message));
		if (this.onEnd === 'report') this.ended(frame.run, 'killed', null);
	}

	private ended(run: number, reason: 'exited' | 'killed', exitCode: number | null, tail = '') {
		this.sessions.delete(run);
		const { result } = this;
		this.send({ type: 'ended', run, reason, exitCode, stderrTail: tail, result });
	}

	private pass(run: number, ask: (gate: AcpGate) => Verdict) {
		const session = this.sessions.get(run);
		if (!session) return;
		const { toAgent, toStudio } = ask(session.gate);
		for (const message of toAgent) {
			this.toAgent.push(message as acp.AnyMessage);
			session.toAgent.enqueue(message as acp.AnyMessage);
		}
		toStudio.forEach(this.send);
	}

	private async spawn(spawn: SpawnFrame) {
		if (await this.onSpawn(spawn, this.send)) return;
		const { run, token } = spawn;
		const gate = createAcpGate({
			run,
			worktree: this.worktree,
			studioOrigin: 'http://studio.invalid',
			token
		});
		this.startAgent(run, gate);
		this.send({ type: 'spawned', run, branch: `studio/${spawn.ticket}`, base: 'a'.repeat(40) });
	}

	private startAgent(run: number, gate: AcpGate) {
		let toAgent!: ReadableStreamDefaultController<acp.AnyMessage>;
		const readable = new ReadableStream<acp.AnyMessage>({ start: (c) => void (toAgent = c) });
		const writable = new WritableStream<acp.AnyMessage>({
			write: (message) => this.pass(run, (g) => g.fromAgent(message))
		});
		this.sessions.set(run, { gate, toAgent });
		this.agent(run).connect({ readable, writable });
	}

	private agent(run: number) {
		const cancelled = Promise.withResolvers<void>();
		let token = '';
		return acp
			.agent()
			.onRequest('initialize', async () => ({
				protocolVersion: 1,
				...(await this.script.initialize?.())
			}))
			.onRequest('session/new', ({ params }) => {
				const [server] = params.mcpServers as { headers: { value: string }[] }[];
				token = server.headers[0].value.replace('Bearer ', '');
				return { sessionId: 'session-1', modes: this.script.modes };
			})
			.onRequest('session/set_mode', async () => ({ ...(await this.script.setMode?.()) }))
			.onNotification('session/cancel', () => cancelled.resolve())
			.onRequest('session/prompt', async ({ params, client }) => {
				const sessionId = params.sessionId;
				const turn: AgentTurn = {
					prompt: params.prompt.map((block) => (block as { text: string }).text),
					token,
					update: (update) =>
						client.notify('session/update', { sessionId, update: update as acp.SessionUpdate }),
					ask: async (toolCall, options = OPTIONS) => {
						const request = { sessionId, toolCall, options } as acp.RequestPermissionRequest;
						return (await client.request('session/request_permission', request)).outcome;
					},
					cancelled: cancelled.promise,
					die: (exitCode, tail) => this.ended(run, 'exited', exitCode, tail)
				};
				const response = await (this.script.prompt ?? (() => ({})))(turn);
				return { stopReason: 'end_turn', ...response } as acp.PromptResponse;
			});
	}
}

export type World = Awaited<ReturnType<typeof acpWorld>>;
type Db = ReturnType<typeof openDb>;

/** Studio's HTTP server on loopback: the /runner channel, and whatever `onRequest` answers. */
export async function serveMachines(db: Db, onRequest?: RequestListener) {
	const channel = installRunnerChannel(db);
	const server: Server = createServer(onRequest).on('upgrade', channel.handleUpgrade);
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const close = async () => {
		channel.close();
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	};
	return { port: (server.address() as AddressInfo).port, close };
}

/** A software project with a workspace on the machine and a coding agent profile. */
export function seed(db: Db, step: Step) {
	const projectId = board.createProject(db, user, { key: 'STU', name: 'Studio' }).id;
	runs.setWorkspace(db, user, projectId, { machine: MACHINE, workspace: 'app' });
	const column_id = board.columns(db, projectId).find((c) => c.step === step)!.id;
	const profileId = runs.createProfile(db, user, {
		name: 'coder',
		executor: 'acp',
		agent: 'coder',
		pool: `${runs.RUNNER_POOL_PREFIX}${MACHINE}`
	}).id;
	const newTicket = () =>
		board.createTicket(db, user, projectId, { title: 'Export the list', column_id }).id;
	const start = (ticketId = newTicket()) => runs.createRun(db, user, { ticketId, profileId }).id;
	return { projectId, profileId, newTicket, start };
}

/** What a test reads of a run. */
function readers(db: Db) {
	const run = (id: number) =>
		db
			.prepare('SELECT state, error, branch, tokens_in, tokens_out FROM runs WHERE id = ?')
			.get(id)!;
	const events = (id: number) =>
		db
			.prepare(
				'SELECT type, idempotency_key AS key, payload FROM run_events WHERE run_id = ? ORDER BY seq'
			)
			.all(id)
			.map((event) => ({
				type: event.type as string,
				key: event.key as string,
				payload: JSON.parse(event.payload as string)
			}));
	return { run, events };
}

/** The runner with the ACP executor and its policy, and a connected machine. */
export async function acpWorld({
	step = 'implement' as Step,
	approve = acpApproval as (db: Db) => ApprovalPolicy,
	slots = 2,
	wrap = (executor: Executor): Executor => executor
} = {}) {
	const db = openDb(':memory:');
	migrate(db);
	const channel = await serveMachines(db);
	const world = seed(db, step);
	const runner = startRunner(db, { acp: wrap(acpExecutor(db)) }, undefined, undefined, {
		approve: approve(db)
	});
	const machine = new FakeMachine();
	const { code } = issuePairingCode();
	await machine.connect(channel.port, pairRunner(db, { code, name: MACHINE }).credential, slots);
	const close = async () => {
		runner.stop();
		machine.close();
		await channel.close();
		db.close();
	};
	return { db, runner, machine, close, ...world, ...readers(db) };
}
