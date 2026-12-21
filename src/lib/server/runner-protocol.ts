// What the runner channel's two ends agree on. Dependency-free: both server.ts (runner side) and the bundle load it.
export const RUNNER_PATH = '/runner';
export const PROTOCOL_VERSION = 1;
/** Silence this long ends a connection, on either side. */
export const DEAD_AFTER_MS = 30_000;
/**
 * A runner that lost its channel this long ends its agents; the server fails their runs DEAD_MAN_GRACE_MS later, so they
 * are gone by then. Code, not runner.json: the server relies on the deadline, so a machine must not lengthen it.
 */
export const DEAD_MAN_MS = 30_000;
export const DEAD_MAN_GRACE_MS = 10_000;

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
};
export type RunnerFrame = SpawnedFrame | RefusedFrame | RunnerAcpFrame | EndedFrame;
