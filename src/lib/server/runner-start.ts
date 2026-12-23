// `kabai-studio runner start`: keeps this machine connected to studio. It reads the credential and the local floor that
// `runner pair` left behind and holds one WebSocket to /runner open, reconnecting with backoff. It opens no database and
// no listening port. Node builtins, ws and relative .ts imports only: server.ts loads this file directly, without Vite.
import { readFileSync, statSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join, sep } from 'node:path';
import { WebSocket } from 'ws';
import { translate, type Locale, type MessageKey } from '../i18n/index.ts';
import { isLoopbackHost } from './auth.ts';
import { defaultConfigDir } from './data-dir.ts';
import { DomainError, formatError } from './domain/error.ts';
import { CREDENTIAL_FILE, FLOOR_FILE, readFloor, type PairResult } from './runner-pair.ts';
import { floorSummary } from './runner-floor.ts';
import { createAgentRuns } from './machine/agent-runs.ts';
import {
	CLOSE,
	DEAD_AFTER_MS,
	DEAD_MAN_MS,
	MAX_FRAME_BYTES,
	PROTOCOL_VERSION,
	RUNNER_PATH,
	errorKind,
	guarded,
	parseServerFrame,
	type EndFrame,
	type RunnerFrame,
	type ServerAcpFrame,
	type ServerFrame,
	type SpawnFrame
} from './runner-protocol.ts';
import { killTree, processTable, type watchTree } from './tree-kill.ts';

const MAX_REFUSAL_BODY = 4096;
export const MIN_BACKOFF_MS = 1_000;
export const MAX_BACKOFF_MS = 30_000;
/** How long ending every agent may take; well under the server's time for our hello. */
export const END_AGENTS_TIMEOUT_MS = 5_000;

/**
 * Reaches studio on the connection the run was spawned on, and nothing once that one is gone. Returns the bytes it has
 * queued; `sent` is called once they have left, and never when it returns 0.
 */
export type Reply = (frame: RunnerFrame, sent?: () => void) => number;

/** The agent runs of this machine, as the channel drives them. */
export type AgentRuns = {
	spawn: (frame: SpawnFrame, reply: Reply) => void | Promise<void>;
	acp: (frame: ServerAcpFrame) => void | Promise<void>;
	/** Also called for a run that is unknown or whose spawn failed; a failure here costs the connection. */
	end: (frame: EndFrame) => void | Promise<void>;
	/** Resolves once no agent process is left; may be called again while a call is still running. */
	endAll: () => Promise<void>;
};

export type StartContext = {
	env: Record<string, string | undefined>;
	platform: string;
	locale: Locale;
	version: string;
	log: (line: string) => void;
	/** Aborting stops the runner for good (Ctrl+C, service stop). */
	signal?: AbortSignal;
	random?: () => number;
	createSocket?: (url: string, headers: Record<string, string>) => WebSocket;
	/**
	 * The agents this runner started, PID to start time as `processTable` lists it; it ends their trees when it loses studio
	 * for good or for too long. An agent leaves the map once its whole tree has ended.
	 */
	agents?: Map<number, string>;
	runs?: AgentRuns;
	/** How process trees are ended and looked up; tests hand in fakes, so none of theirs can reach a real process. */
	processes?: Processes;
};

export type Processes = {
	killTree: typeof killTree;
	processTable: typeof processTable;
	watchTree?: typeof watchTree;
};

type Say = (key: MessageKey, params?: Record<string, string | number>) => string;
type Credential = { studioOrigin: string; name: string; credential: string };

/** Runs until the credential is refused, the protocol differs, or the signal aborts; every end is `{exitCode, message}`. */
export async function runnerStartCommand(ctx: StartContext): Promise<PairResult> {
	const say: Say = (key, params) => translate(ctx.locale, key, params);
	try {
		const setup = prepare(ctx, say);
		return await keepConnected(setup, ctx, say);
	} catch (err) {
		if (!(err instanceof DomainError)) throw err;
		return { exitCode: 1, message: formatError(err) };
	}
}

function prepare(ctx: Pick<StartContext, 'env' | 'platform'>, say: Say) {
	const dir = defaultConfigDir(ctx.platform, ctx.env);
	const credential = readCredential(join(dir, CREDENTIAL_FILE), say);
	const url = channelUrl(credential.studioOrigin, say);
	const floorFile = join(dir, FLOOR_FILE);
	if (!isReadable(floorFile))
		throw new DomainError(
			'runner_json_missing',
			say('cli.runner.start.floorMissing', { file: floorFile }),
			say('cli.runner.start.notPaired.hint', { origin: credential.studioOrigin })
		);
	refuseWritableByOthers(floorFile, ctx.env.HOME, say);
	const floor = readFloor(floorFile, credential.studioOrigin, say);
	if (!floor) throw new Error('unreachable: floor file checked above');
	return { credential, url, floor, summary: floorSummary(floor) };
}

/** runner.json decides what runs here, so nobody but its owner may be able to change it. */
function refuseWritableByOthers(file: string, home: string | undefined, say: Say) {
	if (!(statSync(file).mode & 0o022)) return;
	// relative to the home folder: this goes into service logs, which should not name it
	const shown =
		home && file.startsWith(home + sep) ? `~/"${file.slice(home.length + 1)}"` : `"${file}"`;
	throw new DomainError(
		'runner_json_unsafe',
		say('cli.runner.start.floorUnsafe', { file: shown }),
		say('cli.runner.start.floorUnsafe.hint', { file: shown })
	);
}

const isReadable = (file: string) => {
	try {
		readFileSync(file);
		return true;
	} catch {
		return false;
	}
};

function readCredential(file: string, say: Say): Credential {
	let parsed: Partial<Credential> | null;
	try {
		parsed = JSON.parse(readFileSync(file, 'utf8'));
	} catch (err) {
		const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
		throw new DomainError(
			missing ? 'not_paired' : 'credential_file_invalid',
			say(missing ? 'cli.runner.start.notPaired' : 'cli.runner.start.credentialInvalid', { file }),
			say('cli.runner.start.notPaired.hint', { origin: '<url>' })
		);
	}
	if (
		typeof parsed?.studioOrigin !== 'string' ||
		typeof parsed.name !== 'string' ||
		typeof parsed.credential !== 'string'
	)
		throw new DomainError(
			'credential_file_invalid',
			say('cli.runner.start.credentialInvalid', { file }),
			say('cli.runner.start.notPaired.hint', { origin: '<url>' })
		);
	return parsed as Credential;
}

/** wss:// for https, ws:// only for a studio on this machine: the credential never goes out unencrypted. */
export function channelUrl(studioOrigin: string, say: Say): string {
	const origin = URL.parse(studioOrigin);
	if (origin?.protocol === 'https:') return `wss://${origin.host}${RUNNER_PATH}`;
	if (origin?.protocol === 'http:' && isLoopbackHost(origin.hostname))
		return `ws://${origin.host}${RUNNER_PATH}`;
	throw new DomainError(
		'insecure_url',
		say('cli.runner.start.insecureUrl', { host: origin?.host ?? studioOrigin }),
		say('cli.runner.start.insecureUrl.hint')
	);
}

const fatal = (code: string, message: string, hint: string) => new DomainError(code, message, hint);

type Setup = ReturnType<typeof prepare>;

const keepConnected = (setup: Setup, ctx: StartContext, say: Say): Promise<PairResult> =>
	new Promise((resolve) => new Connection(setup, ctx, say, resolve).connect());

class Connection {
	private readonly setup: Setup;
	private readonly ctx: StartContext;
	private readonly say: Say;
	private readonly resolve: (result: PairResult) => void;
	private readonly rePair: string;
	private attempt = 0;
	private socket: WebSocket | null = null;
	private retryTimer: ReturnType<typeof setTimeout> | undefined;
	private deadTimer: ReturnType<typeof setTimeout> | undefined;
	private deadMan: ReturnType<typeof setTimeout> | undefined;
	private readonly agents: Map<number, string>;
	private readonly runs: AgentRuns;
	private readonly processes: Processes;
	/** Processes that may have outlived their tree, PID to start time; they are only watched, never signalled. */
	private readonly leftovers = new Map<number, string>();
	/** A tree was ended without ps: what the agent started cannot be found any more, only a restart clears this. */
	private childrenUnknown = false;
	private finished = false;

	constructor(setup: Setup, ctx: StartContext, say: Say, resolve: (result: PairResult) => void) {
		this.setup = setup;
		this.ctx = ctx;
		this.say = say;
		this.resolve = resolve;
		this.agents = ctx.agents ?? new Map();
		this.processes = ctx.processes ?? { killTree, processTable };
		this.runs =
			ctx.runs ??
			createAgentRuns({
				floor: setup.floor,
				studioOrigin: setup.credential.studioOrigin,
				env: ctx.env,
				platform: ctx.platform,
				say,
				log: ctx.log,
				agents: this.agents,
				processes: this.processes
			});
		this.rePair = say('cli.runner.start.rePair.hint', { origin: setup.credential.studioOrigin });
		ctx.signal?.addEventListener('abort', () =>
			this.finish({ exitCode: 0, message: say('cli.runner.start.stopped') })
		);
	}

	connect() {
		if (this.finished) return;
		const { credential, url } = this.setup;
		const headers = { authorization: `Bearer ${credential.credential}` };
		const create =
			this.ctx.createSocket ??
			((target, h) => new WebSocket(target, { headers: h, maxPayload: MAX_FRAME_BYTES }));
		const socket = create(url, headers);
		this.socket = socket;
		this.rearmDeadline();
		let welcomed = false;
		socket.on('open', () => this.greet(socket));
		socket.on('ping', () => this.rearmDeadline());
		socket.on('message', (data) => {
			this.rearmDeadline();
			// ws still delivers what was already on the way after this end asked to close
			if (this.socket !== socket || socket.readyState === WebSocket.CLOSING) return;
			const text = data.toString();
			if (!welcomed && isWelcome(text)) {
				welcomed = true;
				return this.welcome();
			}
			const frame = welcomed ? parseServerFrame(text) : null;
			if (frame) return this.dispatch(socket, frame);
			this.ctx.log(this.say('cli.runner.start.frameNotSupported'));
			socket.close(1008, 'frame_not_supported');
		});
		socket.on('unexpected-response', (_request, response) => this.refused(socket, response));
		socket.on('error', () => {});
		socket.on('close', (code, reason) => this.closed(socket, code, reason.toString()));
	}

	/** No agent of an earlier connection may work beside a run that studio starts on this one. */
	private greet(socket: WebSocket) {
		guarded(
			async () => {
				const gone = await this.endAgents();
				if (this.socket !== socket || this.finished) return;
				if (!gone) return socket.terminate();
				socket.send(JSON.stringify(this.hello()));
			},
			() => socket.terminate()
		);
	}

	private welcome() {
		const { credential } = this.setup;
		this.attempt = 0;
		clearTimeout(this.deadMan);
		this.deadMan = undefined;
		const params = { origin: credential.studioOrigin, name: credential.name };
		this.ctx.log(this.say('cli.runner.start.connected', params));
	}

	private dispatch(socket: WebSocket, frame: ServerFrame) {
		const { run } = frame;
		// the runs call this from their own events, so it must not throw into them either
		const reply: Reply = (answer, sent) => {
			let queued = 0;
			guarded(
				() => {
					if (this.socket !== socket || this.finished) return;
					const text = JSON.stringify(answer);
					socket.send(text, sent);
					queued = Buffer.byteLength(text);
				},
				(err) => void this.abortRun(socket, run, err)
			);
			return queued;
		};
		if (frame.type === 'end') return void this.endRun(socket, run);
		if (frame.type === 'acp')
			return guarded(
				() => this.runs.acp(frame),
				(err) => {
					const ended = { reason: 'killed', exitCode: null, stderrTail: '' } as const;
					void this.abortRun(socket, run, err, () => reply({ type: 'ended', run, ...ended }));
				}
			);
		guarded(
			() => this.runs.spawn(frame, reply),
			(err) =>
				void this.abortRun(socket, run, err, () =>
					reply({ type: 'refused', run, code: 'spawn_failed' })
				)
		);
	}

	/** Studio takes a run for over once it is told so, so it is told only after the agent has ended. */
	private async abortRun(socket: WebSocket, run: number, err: unknown, tellStudio?: () => void) {
		this.ctx.log(this.say('cli.runner.start.runFailed', { run, kind: errorKind(err) }));
		const late = this.say('cli.runner.start.endTimedOut');
		const ended = await withinEndTimeout(this.endRun(socket, run), late);
		if (ended === late) {
			this.ctx.log(late);
			return socket.terminate();
		}
		if (ended) tellStudio?.();
	}

	/** True once the run's agent has ended. One that cannot be ended on its own goes with all the others, before the next hello. */
	private endRun(socket: WebSocket, run: number): Promise<boolean> {
		return new Promise((resolve) => resolve(this.runs.end({ type: 'end', run }))).then(
			() => true,
			(err) => {
				this.ctx.log(this.say('cli.runner.start.runFailed', { run, kind: errorKind(err) }));
				socket.terminate();
				return false;
			}
		);
	}

	private hello() {
		const { summary } = this.setup;
		return {
			type: 'hello',
			protocol: PROTOCOL_VERSION,
			version: this.ctx.version,
			slots: summary.slots,
			workspaces: summary.workspaces,
			agents: summary.agents
		};
	}

	private refused(socket: WebSocket, response: IncomingMessage) {
		let body = '';
		let settled = false;
		const settle = () => {
			if (settled || this.socket !== socket) return;
			settled = true;
			const error = this.refusal(response.statusCode ?? 0, bodyCode(body));
			if (error) return this.fail(error);
			this.socket = null;
			socket.terminate();
			this.scheduleRetry(`HTTP ${response.statusCode}`);
		};
		response.on('data', (chunk: Buffer) => {
			body += chunk.toString();
			if (body.length < MAX_REFUSAL_BODY) return;
			response.destroy();
			settle();
		});
		for (const event of ['end', 'close', 'error']) response.on(event, settle);
	}

	/** Fatal for 401 and 403; anything else (a proxy's 502, a deploy in progress) is worth another try. */
	private refusal(status: number, code: string): DomainError | null {
		if (status === 401)
			return fatal('credential_rejected', this.say('cli.runner.start.rejected'), this.rePair);
		if (status !== 403) return null;
		const known = code === 'browser_origin_forbidden' || code === 'insecure_transport';
		const key = known ? code : 'other';
		const params = { origin: this.setup.credential.studioOrigin };
		return fatal(
			known ? code : 'forbidden',
			this.say(`cli.runner.start.refused.${key}`, params),
			this.say(`cli.runner.start.refused.${key}.hint`)
		);
	}

	private closed(socket: WebSocket, code: number, reason: string) {
		clearTimeout(this.deadTimer);
		if (this.socket !== socket || this.finished) return;
		this.socket = null;
		if (code === CLOSE.revoked)
			return this.fail(
				fatal('credential_revoked', this.say('cli.runner.start.revoked'), this.rePair)
			);
		if (code === CLOSE.replaced)
			return this.fail(
				fatal(
					'replaced',
					this.say('cli.runner.start.replaced'),
					this.say('cli.runner.start.replaced.hint')
				)
			);
		if (code === CLOSE.badProtocol)
			return this.fail(
				fatal(
					'protocol_mismatch',
					this.say('cli.runner.start.protocol'),
					this.say('cli.runner.start.protocol.hint')
				)
			);
		this.scheduleRetry(printable(reason) || String(code));
	}

	private scheduleRetry(reason: string) {
		if (this.finished) return;
		this.armDeadMan();
		this.attempt++;
		const ceiling = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** (this.attempt - 1));
		const random = this.ctx.random ?? Math.random;
		const wait = Math.round(ceiling / 2 + (random() * ceiling) / 2);
		this.ctx.log(
			this.say('cli.runner.start.lost', { reason, seconds: Math.max(1, Math.round(wait / 1000)) })
		);
		this.retryTimer = setTimeout(() => this.connect(), wait);
	}

	/** Studio fails the runs of a machine that stays away for long, so their agents end here before that. */
	private armDeadMan() {
		this.deadMan ??= setTimeout(() => {
			this.deadMan = undefined;
			if (this.agents.size > 0)
				this.ctx.log(
					this.say('cli.runner.start.deadMan', {
						seconds: DEAD_MAN_MS / 1000,
						count: this.agents.size
					})
				);
			void this.endAgents();
		}, DEAD_MAN_MS);
	}

	/** True once no agent process can still be alive; otherwise the log says why. Never rejects, never takes long. */
	private async endAgents(): Promise<boolean> {
		const late = this.say('cli.runner.start.endTimedOut');
		const problem = await withinEndTimeout(this.endEveryAgent(), late);
		if (problem) this.ctx.log(problem);
		return !problem;
	}

	/** Why an agent may still be alive, if one may. */
	private async endEveryAgent(): Promise<string | undefined> {
		const runsEnded = new Promise((resolve) => resolve(this.runs.endAll())).then(
			() => true,
			() => false
		);
		await this.killAgentTrees();
		if (!(await runsEnded)) return this.say('cli.runner.start.endRunsFailed');
		if (this.childrenUnknown) return this.say('cli.runner.start.childrenUnknown');
		const alive = await this.stillAlive();
		if (alive.length === 0) return undefined;
		return this.say('cli.runner.start.agentsAlive', { pids: alive.join(', ') });
	}

	/** An agent whose kill fails stays in the map, to be tried again before the next hello. */
	private async killAgentTrees() {
		const agents = [...this.agents];
		const ends = await Promise.allSettled(
			agents.map(([pid, started]) => this.processes.killTree({ pid, started }))
		);
		ends.forEach((end, index) => {
			const [pid] = agents[index];
			if (end.status === 'rejected')
				return this.ctx.log(
					this.say('cli.runner.start.treeKillRefused', {
						pid,
						cause: errorKind(end.reason)
					})
				);
			this.agents.delete(pid);
			end.value.left.forEach(({ pid, started }) => this.leftovers.set(pid, started));
			if (!end.value.degraded) return;
			this.childrenUnknown = true;
			this.ctx.log(this.say('cli.runner.start.treeKillDegraded', { pid }));
		});
	}

	private async stillAlive() {
		const table = this.leftovers.size > 0 ? await this.processes.processTable() : undefined;
		for (const [pid, started] of this.leftovers)
			if (table && table.get(pid)?.started !== started) this.leftovers.delete(pid);
		return [...this.agents.keys(), ...this.leftovers.keys()];
	}

	private rearmDeadline() {
		clearTimeout(this.deadTimer);
		this.deadTimer = setTimeout(() => this.socket?.terminate(), DEAD_AFTER_MS);
	}

	private fail(error: DomainError) {
		this.finish({ exitCode: 1, message: formatError(error) });
	}

	private finish(result: PairResult) {
		if (this.finished) return;
		this.finished = true;
		clearTimeout(this.retryTimer);
		clearTimeout(this.deadTimer);
		clearTimeout(this.deadMan);
		this.socket?.terminate();
		// the local emergency stop: whatever ends the runner, no agent outlives it
		void this.endAgents().finally(() => this.resolve(result));
	}
}

/** What `work` resolves to, or `late` once ending takes longer than it may. */
async function withinEndTimeout<T, L>(work: Promise<T>, late: L): Promise<T | L> {
	const deadline = Promise.withResolvers<L>();
	const timeout = setTimeout(() => deadline.resolve(late), END_AGENTS_TIMEOUT_MS);
	const first = await Promise.race([work, deadline.promise]);
	clearTimeout(timeout);
	return first;
}

/** The server's close reason goes to a terminal: no escape sequences, no control characters. */
const printable = (text: string) =>
	text
		.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
		.replace(/\p{Cc}/gu, '')
		.slice(0, 100);

const isWelcome = (text: string) => {
	try {
		return JSON.parse(text)?.type === 'welcome';
	} catch {
		return false;
	}
};

/** The machine-readable code of a refusal's JSON body; a proxy's own error page has none. */
const bodyCode = (body: string) => {
	try {
		return String(JSON.parse(body).code ?? '');
	} catch {
		return '';
	}
};

/** The checks `runner start` makes before it connects, for callers that must not write anything unless they would pass. */
export function checkPairing(
	ctx: Pick<StartContext, 'env' | 'platform' | 'locale'>
): PairResult | undefined {
	try {
		prepare(ctx, (key, params) => translate(ctx.locale, key, params));
		return undefined;
	} catch (err) {
		if (!(err instanceof DomainError)) throw err;
		return { exitCode: 1, message: formatError(err) };
	}
}
