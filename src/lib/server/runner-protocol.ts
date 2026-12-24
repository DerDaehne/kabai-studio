// What the runner channel's two ends agree on. Dependency-free: both server.ts (runner side) and the bundle load it.
import { MAX_COMMITS, MAX_RESULT_TEXT, MAX_STAT_LINES, type AgentResult } from '../agent-result.ts';

export const RUNNER_PATH = '/runner';
export const PROTOCOL_VERSION = 2;
/** The largest frame either end accepts; a longer one closes the connection with 1009. */
export const MAX_FRAME_BYTES = 4 * 1024 * 1024;
/** Silence this long ends a connection, on either side. */
export const DEAD_AFTER_MS = 30_000;
/**
 * A runner that lost its channel this long ends its agents; the server fails their runs DEAD_MAN_GRACE_MS later, so they
 * are gone by then. Code, not runner.json: the server relies on the deadline, so a machine must not lengthen it.
 */
export const DEAD_MAN_MS = 30_000;
export const DEAD_MAN_GRACE_MS = 10_000;
/** How long a runner waits for its agents to end before it gives up and drops the connection. */
export const END_AGENTS_TIMEOUT_MS = 5_000;

/** WebSocket close codes in the application range (4000-4999). */
export const CLOSE = {
	badProtocol: 4400,
	revoked: 4401,
	badFrame: 4402,
	replaced: 4403
} as const;

/** A message of the Agent Client Protocol, passed through the channel as it is. */
export type AcpMessage = Record<string, unknown>;

/** What studio asks a machine to start: workspace and agent are keys of its runner.json, ticket a ref like `KS-12`. */
export type SpawnOrder = {
	run: number;
	workspace: string;
	ticket: string;
	agent: string;
	/** The run token for the agent's MCP calls; it travels in this frame only and into no log. */
	token: string;
};

export type SpawnFrame = { type: 'spawn' } & SpawnOrder;
export type ServerAcpFrame = { type: 'acp'; run: number; message: AcpMessage };
export type EndFrame = { type: 'end'; run: number };
export type ServerFrame = SpawnFrame | ServerAcpFrame | EndFrame;

export type SpawnedFrame = { type: 'spawned'; run: number; branch: string; base: string };
export type RefusedFrame = { type: 'refused'; run: number; code: string };
export type RunnerAcpFrame = ServerAcpFrame & { inWorktree?: boolean };
export type EndedFrame = {
	type: 'ended';
	run: number;
	reason: 'exited' | 'killed';
	/** Null when a signal ended the process. */
	exitCode: number | null;
	stderrTail: string;
	/** Why the machine had to end the run, if it did not simply end. */
	code?: string;
	/** Null when the machine could not read it; absent from a machine that never does. */
	result?: AgentResult | null;
};
export type RunnerFrame = SpawnedFrame | RefusedFrame | RunnerAcpFrame | EndedFrame;

/**
 * Runs foreign code from a socket or timer event, where a throw or a rejection would end the whole process. The failure
 * handler must not log the error's text: it can quote a message, and a message can carry a run token.
 */
export const guarded = (action: () => unknown, onFailure: (err: unknown) => void): void =>
	void new Promise((resolve) => resolve(action())).catch(onFailure);

/** What of an error may be logged: its code or class, never its text. */
export const errorKind = (err: unknown): string =>
	(err as { code?: string } | null)?.code ?? (err instanceof Error ? err.name : typeof err);

const MAX_NAME_LENGTH = 256;
/**
 * Control characters, line separators, characters without width (bidi marks and overrides among them) and lone
 * surrogates: never in a name or key, since these reach terminals, the database and the UI, where two names must not look
 * alike.
 */
export const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\u034F]/u;
const COMMIT_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MAX_STDERR_TAIL = 4096;
const REFUSAL_CODE = /^[a-z][a-z0-9_]{0,63}$/;

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isName = (value: unknown): value is string =>
	typeof value === 'string' &&
	value.length > 0 &&
	value.length <= MAX_NAME_LENGTH &&
	!UNPRINTABLE.test(value);
const isRunId = (value: unknown): value is number =>
	Number.isSafeInteger(value) && (value as number) > 0;

function fields(text: string): Fields | null {
	try {
		const frame: unknown = JSON.parse(text);
		return isObject(frame) && isRunId(frame.run) ? frame : null;
	} catch {
		return null;
	}
}

/** Null unless the text is a well-formed frame for the runner; unknown fields are dropped. */
export function parseServerFrame(text: string): ServerFrame | null {
	const frame = fields(text);
	if (!frame) return null;
	const { type, message, workspace, ticket, agent, token } = frame;
	const run = frame.run as number;
	if (type === 'end') return { type, run };
	if (type === 'acp') return isObject(message) ? { type, run, message } : null;
	if (type !== 'spawn') return null;
	if (!isName(workspace) || !isName(ticket) || !isName(agent) || !isName(token)) return null;
	return { type, run, workspace, ticket, agent, token };
}

/** Null unless the text is a well-formed frame from a machine, which is untrusted input. */
export function parseRunnerFrame(text: string): RunnerFrame | null {
	const frame = fields(text);
	if (!frame) return null;
	const run = frame.run as number;
	if (frame.type === 'spawned') return parseSpawned(run, frame);
	if (frame.type === 'ended') return parseEnded(run, frame);
	if (frame.type === 'refused') return parseRefused(run, frame);
	return frame.type === 'acp' ? parseRunnerAcp(run, frame) : null;
}

const parseSpawned = (run: number, { branch, base }: Fields): SpawnedFrame | null =>
	isName(branch) && typeof base === 'string' && COMMIT_HASH.test(base)
		? { type: 'spawned', run, branch, base }
		: null;

const isCode = (value: unknown): value is string =>
	typeof value === 'string' && REFUSAL_CODE.test(value);

const parseRefused = (run: number, { code }: Fields): RefusedFrame | null =>
	isCode(code) ? { type: 'refused', run, code } : null;

function parseRunnerAcp(run: number, { message, inWorktree }: Fields): RunnerAcpFrame | null {
	if (!isObject(message)) return null;
	if (inWorktree === undefined) return { type: 'acp', run, message };
	return typeof inWorktree === 'boolean' ? { type: 'acp', run, message, inWorktree } : null;
}

function parseEnded(
	run: number,
	{ reason, exitCode, stderrTail, code, result }: Fields
): EndedFrame | null {
	if (reason !== 'exited' && reason !== 'killed') return null;
	if (exitCode !== null && !Number.isInteger(exitCode)) return null;
	if (typeof stderrTail !== 'string') return null;
	if (code !== undefined && !isCode(code)) return null;
	const tail = stderrTail.slice(-MAX_STDERR_TAIL);
	const ended = { type: 'ended', run, reason, exitCode: exitCode as number | null } as const;
	return {
		...ended,
		stderrTail: tail,
		...(code !== undefined && { code }),
		...(result !== undefined && { result: parseResult(result) })
	};
}

const isCount = (value: unknown): value is number =>
	Number.isSafeInteger(value) && (value as number) >= 0;

/** One line of plain text: nothing that hides, reorders or breaks it. */
const oneLine = (value: unknown): string =>
	typeof value === 'string'
		? value.replace(new RegExp(UNPRINTABLE, 'gu'), '\uFFFD').slice(0, MAX_RESULT_TEXT)
		: '';

const commit = (value: unknown) => {
	const { hash, subject } = isObject(value) ? value : ({} as Fields);
	return { hash: oneLine(hash), subject: oneLine(subject) };
};

/** A result without the shape counts as unreadable; it never costs the end of the run. */
function parseResult(value: unknown): AgentResult | null {
	if (!isObject(value)) return null;
	const { commits, stat, commitTotal, fileTotal, uncommitted, otherBranch } = value;
	if (!Array.isArray(commits) || !Array.isArray(stat)) return null;
	if (!isCount(commitTotal) || !isCount(fileTotal) || !isCount(uncommitted)) return null;
	return {
		branch: oneLine(value.branch),
		base: oneLine(value.base),
		commits: commits.slice(0, MAX_COMMITS).map(commit),
		commitTotal,
		stat: stat.slice(0, MAX_STAT_LINES).map(oneLine),
		fileTotal,
		statSummary: oneLine(value.statSummary),
		uncommitted,
		...(typeof otherBranch === 'string' && { otherBranch: oneLine(otherBranch) })
	};
}
