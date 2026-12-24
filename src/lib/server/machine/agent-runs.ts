// The agent runs of a runner machine. What studio names are keys of runner.json and a ticket reference; command,
// folder and environment come from this machine alone. A run starts only if every check passes, and it is over only
// when no process of its agent is left.
// Node builtins and relative .ts imports only: server.ts loads this file directly, without Vite.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { AgentResult } from '../../agent-result.ts';
import type { MessageKey } from '../../i18n/index.ts';
import { defaultDataDir } from '../data-dir.ts';
import type { AgentCommand, Floor, Workspace } from '../runner-floor.ts';
import {
	END_AGENTS_TIMEOUT_MS,
	MAX_FRAME_BYTES,
	errorKind,
	type RunnerAcpFrame,
	type ServerAcpFrame,
	type SpawnFrame
} from '../runner-protocol.ts';
import type { AgentRuns, Processes, Reply } from '../runner-start.ts';
import { KILL_GRACE_MS, watchTree, type AgentProcess, type ProcessEntry } from '../tree-kill.ts';
import { createAcpGate, Secrets, type AcpGate, type Verdict } from './acp-gate.ts';
import {
	agentEnvironment,
	cleanOutput,
	localIdentity,
	OutputTail,
	readLines,
	secretValues,
	studioMcpAnswers
} from './agent-process.ts';
import { readResult, sendable } from './result.ts';
import {
	prepareWorktree,
	WorktreeError,
	type Worktree,
	type WorktreeErrorCode
} from './worktree.ts';

/** A longer line is no message any more; the gate shortens what is merely over the frame limit. */
const MAX_LINE_BYTES = 4 * MAX_FRAME_BYTES;
// What one run may hold in memory: the line being read, what studio has not taken and what the agent has not read.
/** Above this much unsent to studio, the output of the agent is not read any further. */
const PAUSE_OUTPUT_BYTES = MAX_FRAME_BYTES / 4;
const MAX_UNSENT_BYTES = 4 * MAX_FRAME_BYTES;
const MAX_UNREAD_BYTES = 2 * MAX_FRAME_BYTES;
/** How long the output of an ended agent may take to arrive. */
export const DRAIN_MS = 500;
/** Ending the tree, draining and reading together stay this much under the time the runner waits for an end. */
const END_ROOM_MS = 500;
export const RESULT_TIMEOUT_MS = END_AGENTS_TIMEOUT_MS - KILL_GRACE_MS - DRAIN_MS - END_ROOM_MS;
/** How much of a git message the terminal shows. */
const MAX_REASON_LENGTH = 500;
/** The pause before a failed end is tried again, doubled each time up to the maximum. */
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;

export type AgentRunsContext = {
	floor: Floor;
	studioOrigin: string;
	env: Record<string, string | undefined>;
	platform: string;
	say: (key: MessageKey, params?: Record<string, string | number>) => string;
	log: (line: string) => void;
	/** PID to start time of every agent that may run; the runner ends these trees itself when it has to. */
	agents: Map<number, string>;
	processes: Processes;
	mcpTimeoutMs?: number;
	resultTimeoutMs?: number;
};

type LiveAgent = {
	child: ChildProcessWithoutNullStreams;
	gate: AcpGate;
	stderr: OutputTail;
	clean: (raw: string) => string;
	/** What the agent left in its worktree, without the secrets of this machine. */
	result: (signal: AbortSignal) => Promise<AgentResult | null>;
	closed: Promise<void>;
	/** Bytes queued for studio that have not left yet. */
	unsent: number;
	/** The agent is gone; what is left in its pipes is read out without pausing. */
	gone?: boolean;
	/** Undefined when its PID was someone else's by the time it was looked up. */
	process?: AgentProcess;
};

/** Takes the secrets and private paths of this machine out of a text. */
type Clean = (raw: string) => string;

type EndReason = 'exited' | 'killed';

type Run = {
	id: number;
	/** Workspace and ticket: what has a worktree of its own. */
	folder: string;
	reply: Reply;
	cancelled: AbortController;
	live?: LiveAgent;
	/** Settles once the start has been answered. */
	started?: Promise<void>;
	ending?: Promise<void>;
	/** How it began to end; a later try or the exit the runner caused itself do not change it. */
	reason?: EndReason;
	retry?: { timer?: ReturnType<typeof setTimeout>; delayMs: number };
	/** Why the run cannot go on; sent with its end. */
	failure?: string;
};

type Order = { workspace: Workspace; agent: AgentCommand };

type RefusalCode =
	| 'workspace_unknown'
	| 'agent_not_allowed'
	| 'unattended_not_allowed'
	| 'run_already_open'
	| 'ticket_already_running'
	| 'no_free_slot'
	| 'studio_mcp_unreachable'
	| 'agent_start_failed'
	| 'process_list_unreadable'
	| 'spawn_failed'
	| WorktreeErrorCode;

class Refusal extends Error {
	readonly code: RefusalCode | 'agent_may_still_run';

	constructor(code: Refusal['code']) {
		super(code);
		this.code = code;
	}
}

const refusalCode = (err: unknown) =>
	err instanceof Refusal || err instanceof WorktreeError
		? (err.code as RefusalCode)
		: 'spawn_failed';

const folderOf = ({ workspace, ticket }: SpawnFrame) => `${workspace}/${ticket}`;

class MachineRuns implements AgentRuns {
	private readonly context: AgentRunsContext;
	private readonly runs = new Map<number, Run>();

	constructor(context: AgentRunsContext) {
		this.context = context;
	}

	spawn = async (frame: SpawnFrame, reply: Reply): Promise<void> => {
		const order = this.check(frame);
		if (typeof order === 'string') return this.refuse(frame.run, reply, order);
		const run: Run = {
			id: frame.run,
			folder: folderOf(frame),
			reply,
			cancelled: new AbortController()
		};
		this.runs.set(run.id, run);
		try {
			await this.start(run, frame, order);
		} catch (err) {
			// ended meanwhile: the end has answered
			if (this.runs.get(run.id) !== run) return;
			this.runs.delete(run.id);
			const reason = this.reasonFor(err, frame, order.workspace);
			this.refuse(run.id, reply, refusalCode(err), reason);
		}
	};

	acp = ({ run: id, message }: ServerAcpFrame): void => {
		const run = this.runs.get(id);
		if (run) this.pass(run, (gate) => gate.fromStudio(message));
	};

	end = async ({ run: id }: { run: number }): Promise<void> => {
		const run = this.runs.get(id);
		if (run) await this.endRun(run);
	};

	endAll = async (): Promise<void> => {
		// the connection is lost or the runner stops: nobody is left to read a result for
		for (const run of this.runs.values()) run.cancelled.abort();
		const ends = await Promise.allSettled([...this.runs.values()].map((run) => this.endRun(run)));
		const failed = ends.find((end) => end.status === 'rejected');
		if (failed) throw failed.reason;
	};

	/** The checks that need no waiting, in the order studio is told about them. */
	private check(frame: SpawnFrame): Order | RefusalCode {
		const { run, workspace, agent } = frame;
		const { floor } = this.context;
		if (!Object.hasOwn(floor.workspaces, workspace)) return 'workspace_unknown';
		if (!Object.hasOwn(floor.agents, agent)) return 'agent_not_allowed';
		// nobody can answer a question of the agent yet, so every run is unattended
		if (floor.workspaces[workspace].unattended !== true) return 'unattended_not_allowed';
		if (this.runs.has(run)) return 'run_already_open';
		// two agents in one worktree would work over each other
		if ([...this.runs.values()].some(({ folder }) => folder === folderOf(frame)))
			return 'ticket_already_running';
		if (this.runs.size >= floor.slots) return 'no_free_slot';
		return { workspace: floor.workspaces[workspace], agent: floor.agents[agent] };
	}

	/** Studio gets the code alone; why, and what to do about it, is said on this machine. */
	private refuse(run: number, reply: Reply, code: RefusalCode, reason?: string) {
		const { log, say } = this.context;
		if (reason) log(say('cli.runner.start.refusedReason', { run, reason }));
		const wayOut = say(`cli.runner.start.wayOut.${code}`);
		log(say('cli.runner.start.runRefused', { run, code, wayOut }));
		reply({ type: 'refused', run, code });
	}

	/** What the terminal may show of an error: neither the token nor an absolute path. */
	private reasonFor(err: unknown, { token }: SpawnFrame, { path }: Workspace) {
		if (err instanceof Refusal) return undefined;
		if (!(err instanceof WorktreeError)) return errorKind(err);
		const { platform, env } = this.context;
		const dataDir = defaultDataDir(platform, env);
		const names: [string, string][] = [
			[path, '<workspace>'],
			[env.HOME ?? '', '~'],
			// a folder below the home folder stays readable as ~/…
			[env.HOME && dataDir.startsWith(env.HOME) ? '' : dataDir, '<data>']
		];
		// the message can quote the repository's git configuration, which may hold escape sequences
		const message = err.message.replace(/[^\P{Cc}\n\t]/gu, '');
		return cleanOutput(message, (text) => text.replaceAll(token, '[run token]'), names);
	}

	private async start(run: Run, frame: SpawnFrame, order: Order) {
		const { studioOrigin, mcpTimeoutMs } = this.context;
		const { signal } = run.cancelled;
		const worktree = await this.worktreeFor(frame, order.workspace);
		signal.throwIfAborted();
		const reached = await studioMcpAnswers(studioOrigin, frame.token, signal, {
			timeoutMs: mcpTimeoutMs
		});
		signal.throwIfAborted();
		if (!reached) throw new Refusal('studio_mcp_unreachable');
		const identity = await localIdentity(order.workspace.path);
		signal.throwIfAborted();

		// no await from here until `run.live` is set: an `end` in between would miss the process
		const env = agentEnvironment(
			this.context.env,
			this.context.floor.envAllow,
			order.agent,
			identity
		);
		run.live = this.launch(run, frame, order, worktree, env);
		run.started = this.identify(run, frame, worktree);
		await run.started;
	}

	private worktreeFor({ workspace, ticket }: SpawnFrame, { path }: Workspace): Promise<Worktree> {
		const { platform, env } = this.context;
		const root = join(defaultDataDir(platform, env), 'worktrees');
		if (!isAbsolute(root)) throw new Refusal('spawn_failed');
		return prepareWorktree({ workspaceKey: workspace, workspacePath: path, ref: ticket, root });
	}

	private launch(
		run: Run,
		{ token }: SpawnFrame,
		{ workspace, agent }: Order,
		worktree: Worktree,
		env: Record<string, string>
	): LiveAgent {
		const { studioOrigin } = this.context;
		const gate = createAcpGate({ run: run.id, worktree: worktree.path, studioOrigin, token });
		// a relative command would be looked up in the worktree, among the repository's files
		if (agent.command.includes('/') && !isAbsolute(agent.command))
			throw new Refusal('agent_start_failed');
		// whatever can still fail has to fail before there is a process to lose
		const clean = this.cleaner(token, workspace, agent, worktree, env);
		const child = spawn(agent.command, agent.args, {
			cwd: worktree.path,
			env,
			detached: true, // a Ctrl+C in the terminal reaches the runner, which then ends the whole tree
			stdio: 'pipe'
		});
		child.on('error', () => {});
		if (child.pid === undefined) throw new Refusal('agent_start_failed');

		const live: LiveAgent = {
			child,
			gate,
			stderr: new OutputTail(),
			clean,
			result: this.resultReader(run.id, worktree, clean, [token, ...secretValues(env, agent)]),
			unsent: 0,
			closed: new Promise((resolve) => child.once('close', () => resolve()))
		};
		for (const stream of [child.stdin, child.stdout, child.stderr]) stream.on('error', () => {});
		child.stderr.on('data', live.stderr.add);
		readLines(
			child.stdout,
			MAX_LINE_BYTES,
			(line) => this.fromAgent(run, line),
			() => this.fail(run, 'acp_message_too_large')
		);
		child.once('exit', () => this.endQuietly(run, 'exited'));
		return live;
	}

	private cleaner(
		token: string,
		workspace: Workspace,
		agent: AgentCommand,
		worktree: Worktree,
		env: Record<string, string>
	) {
		const { platform, env: runnerEnv } = this.context;
		const secrets = new Secrets(token, [worktree.path, realpathSync(worktree.path)]);
		const names: [string, string][] = [
			...secretValues(env, agent).map((value): [string, string] => [value, '[secret]']),
			[workspace.path, '<workspace>'],
			[realpathSync(workspace.path), '<workspace>'],
			[defaultDataDir(platform, runnerEnv), '<data>'],
			[runnerEnv.HOME ?? '', '~']
		];
		return (raw: string) => cleanOutput(raw, (text) => secrets.scrub(text) as string, names);
	}

	private resultReader(run: number, worktree: Worktree, clean: Clean, secrets: string[]) {
		const { resultTimeoutMs = RESULT_TIMEOUT_MS } = this.context;
		const withoutSecrets = (text: string) =>
			secrets.reduce((rest, secret) => rest.replaceAll(secret, '[secret]'), text);
		return async (cancelled: AbortSignal): Promise<AgentResult | null> => {
			const signal = AbortSignal.any([cancelled, AbortSignal.timeout(resultTimeoutMs)]);
			const result = await readResult(worktree, signal, (err) => {
				if (!cancelled.aborted) this.sayNoResult(run, clean, err as Error);
			});
			return result && sendable(result, withoutSecrets);
		};
	}

	private sayNoResult(run: number, clean: Clean, { message }: Error) {
		// the message can quote the repository's git configuration, which may hold escape sequences
		const printable = message.replace(/[^\P{Cc}\n\t]/gu, '');
		const reason = clean(printable).slice(0, MAX_REASON_LENGTH);
		this.context.log(this.context.say('cli.runner.start.noResult', { run, reason }));
	}

	/** Records the agent by PID and start time, then tells studio that it runs. */
	private async identify(run: Run, { workspace, agent }: SpawnFrame, worktree: Worktree) {
		const live = run.live!;
		const { child } = live;
		const table = await this.context.processes.processTable();
		if (!table) {
			child.kill('SIGKILL'); // through the handle, which never reaches another process
			throw new Refusal('process_list_unreadable');
		}
		this.record(live, table.get(child.pid!));
		this.context.log(
			this.context.say('cli.runner.start.agentStarted', { run: run.id, agent, workspace })
		);
		run.reply({ type: 'spawned', run: run.id, branch: worktree.branch, base: worktree.base });
	}

	private record(live: LiveAgent, entry: ProcessEntry | undefined) {
		const pid = live.child.pid!;
		// only our own child is the agent; anything else under its PID came after it
		if (entry && entry.ppid !== process.pid) return;
		// gone already: no start time, but what it left in its process group can still be ended
		live.process = { pid, started: entry?.started ?? '' };
		if (!entry) return;
		this.context.agents.set(pid, entry.started);
		(this.context.processes.watchTree ?? watchTree)(entry);
	}

	private fromAgent(run: Run, line: string) {
		let message: unknown;
		try {
			message = JSON.parse(line);
		} catch {
			return; // not a message: agents print all sorts of things
		}
		this.pass(run, (gate) => gate.fromAgent(message));
	}

	/** Every way through the gate. What goes wrong there ends this run alone, and its text stays here. */
	private pass(run: Run, ask: (gate: AcpGate) => Verdict) {
		if (!run.live || run.failure) return;
		let verdict: Verdict;
		try {
			verdict = ask(run.live.gate);
			this.deliver(run, run.live, verdict);
		} catch {
			return this.fail(run, 'gate_failed');
		}
		if (verdict.failure) this.fail(run, verdict.failure);
	}

	private deliver(run: Run, live: LiveAgent, { toAgent, toStudio }: Verdict) {
		for (const message of toAgent) this.writeToAgent(run, live, message);
		for (const frame of toStudio) this.sendToStudio(run, live, frame);
	}

	private writeToAgent(run: Run, { child }: LiveAgent, message: object) {
		const line = Buffer.from(`${JSON.stringify(message)}\n`);
		if (child.stdin.writableLength + line.length > MAX_UNREAD_BYTES)
			return this.fail(run, 'agent_not_reading');
		child.stdin.write(line);
	}

	private sendToStudio(run: Run, live: LiveAgent, frame: RunnerAcpFrame) {
		const { stdout } = live.child;
		const bytes: number = run.reply(frame, () => {
			live.unsent -= bytes;
			if (live.unsent <= PAUSE_OUTPUT_BYTES) stdout.resume();
		});
		live.unsent += bytes;
		if (live.unsent > MAX_UNSENT_BYTES) {
			stdout.destroy();
			this.fail(run, 'studio_not_reading');
		} else if (live.unsent > PAUSE_OUTPUT_BYTES && !live.gone) stdout.pause();
	}

	private fail(run: Run, code: string) {
		run.failure ??= code;
		this.endQuietly(run, 'killed');
	}

	/** For the ends nobody waits for. */
	private endQuietly(run: Run, reason: EndReason) {
		this.finish(run, reason).catch((err) =>
			this.context.log(
				this.context.say('cli.runner.start.runFailed', { run: run.id, kind: errorKind(err) })
			)
		);
	}

	private async endRun(run: Run): Promise<void> {
		if (run.live) return this.finish(run, 'killed');
		// still preparing: there is no process, and the start gives up at its next step
		run.cancelled.abort();
		this.runs.delete(run.id);
		run.reply({ type: 'ended', run: run.id, reason: 'killed', exitCode: null, stderrTail: '' });
	}

	private finish(run: Run, reason: EndReason): Promise<void> {
		const first = (run.reason ??= reason);
		run.ending ??= this.endAgent(run, first).catch((err) => {
			run.ending = undefined;
			this.retryLater(run, first);
			throw err;
		});
		return run.ending;
	}

	/** A run keeps its slot until its agent is gone, so the end is tried until it succeeds. */
	private retryLater(run: Run, reason: EndReason) {
		const retry = (run.retry ??= { delayMs: FIRST_RETRY_MS });
		if (retry.timer) return;
		retry.timer = setTimeout(() => {
			retry.timer = undefined;
			if (this.runs.get(run.id) === run) this.endQuietly(run, reason);
		}, retry.delayMs);
		retry.timer.unref();
		retry.delayMs = Math.min(retry.delayMs * 2, MAX_RETRY_MS);
	}

	private async endAgent(run: Run, reason: EndReason) {
		await run.started?.catch(() => {});
		if (this.runs.get(run.id) !== run) return;
		const live = run.live!;
		await this.killAgent(live);
		live.gone = true;
		live.child.stdout.resume();
		await drained(live);
		this.flush(run, live);
		const result = await live.result(run.cancelled.signal);
		clearTimeout(run.retry?.timer);
		this.runs.delete(run.id);
		this.report(run, live, reason, result);
	}

	private async killAgent({ child, process }: LiveAgent) {
		if (!process) return void child.kill('SIGKILL');
		let result;
		try {
			result = await this.context.processes.killTree(process);
		} catch (err) {
			child.kill('SIGKILL'); // the agent at least; its descendants are tried again
			throw err;
		}
		if (result.left.length || result.degraded) throw new Refusal('agent_may_still_run');
		this.context.agents.delete(process.pid);
	}

	private flush(run: Run, live: LiveAgent) {
		try {
			this.deliver(run, live, { ...live.gate.agentEnded(), toAgent: [] });
		} catch {
			run.failure ??= 'gate_failed';
		}
	}

	private report(
		run: Run,
		{ child, stderr, clean }: LiveAgent,
		reason: EndReason,
		result: AgentResult | null
	) {
		const status = child.exitCode ?? child.signalCode ?? '?';
		const key = run.failure
			? 'cli.runner.start.agentFailed'
			: reason === 'exited'
				? 'cli.runner.start.agentExited'
				: 'cli.runner.start.agentStopped';
		this.context.log(this.context.say(key, { run: run.id, status, code: run.failure ?? '' }));
		run.reply({
			type: 'ended',
			run: run.id,
			reason,
			exitCode: child.exitCode,
			stderrTail: clean(stderr.text()),
			result,
			...(run.failure && { code: run.failure })
		});
	}
}

/** Waits until the pipes of an ended agent are read out, but not for a process that keeps them open. */
async function drained({ child, closed }: LiveAgent) {
	const deadline = Promise.withResolvers<void>();
	const timeout = setTimeout(deadline.resolve, DRAIN_MS);
	await Promise.race([closed, deadline.promise]);
	clearTimeout(timeout);
	child.stdout.destroy();
	child.stderr.destroy();
	child.stdin.destroy();
}

export const createAgentRuns = (context: AgentRunsContext): AgentRuns => new MachineRuns(context);
