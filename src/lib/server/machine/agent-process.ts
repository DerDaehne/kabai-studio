// What an agent process gets and what comes back from it: its environment and git identity, the check that it will
// reach studio, the lines it writes and what of its error output may leave the machine.
// Node builtins and relative .ts imports only: server.ts loads this file directly, without Vite.
import { randomBytes } from 'node:crypto';
import { delimiter, isAbsolute } from 'node:path';
import type { Readable } from 'node:stream';
import { DEFAULT_ENV_ALLOW, type AgentCommand } from '../runner-floor.ts';
import { git } from './worktree.ts';

export type Identity = { name: string; email: string };
export const FALLBACK_IDENTITY: Identity = {
	name: 'kabai studio agent',
	email: 'agent@studio.invalid'
};
export const MCP_TIMEOUT_MS = 10_000;
/** How much of the raw error output is kept to be cleaned; far more than what is sent. */
const RAW_STDERR_BYTES = 64 * 1024;
export const MAX_STDERR_BYTES = 2048;
const MIN_SECRET_LENGTH = 8;

type Env = Record<string, string | undefined>;

/** `user.name` and `user.email` of the repository itself; never the ones the owner has set for everything. */
export async function localIdentity(workspacePath: string): Promise<Identity> {
	const local = (key: string) =>
		git(workspacePath, ['config', '--local', '--get', key]).then(
			(value) => value.trim(),
			() => ''
		);
	const [name, email] = await Promise.all([local('user.name'), local('user.email')]);
	return name && email ? { name, email } : FALLBACK_IDENTITY;
}

/** Relative entries of PATH are looked up in the working folder, which here holds whatever the repository holds. */
function withoutRelativePaths(env: Record<string, string>): Record<string, string> {
	const { PATH, ...rest } = env;
	const absolute = PATH?.split(delimiter).filter(isAbsolute).join(delimiter);
	return absolute ? { ...rest, PATH: absolute } : rest;
}

/** opencode's own question tool reaches nobody here; whatever else the owner's inline config says stays. */
function withoutQuestionTool(inline = '{}'): string {
	try {
		const config = JSON.parse(inline);
		const { permission, permissions } = config;
		const rules = typeof permission === 'string' ? { '*': permission } : { ...permission };
		delete rules.question; // the last matching rule wins, so ours has to be added at the end
		config.permission = { ...rules, question: 'deny' };
		if (Array.isArray(permissions))
			permissions.push({ action: 'question', resource: '*', effect: 'deny' });
		return JSON.stringify(config);
	} catch {
		return inline; // not plain JSON: the owner's text is worth more than this switch
	}
}

/** What every agent gets on top; nothing overrides it. */
function forcedEnvironment(identity: Identity) {
	return {
		OPENCODE_DISABLE_CLAUDE_CODE: '1',
		CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
		GIT_CONFIG_GLOBAL: '/dev/null',
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_TERMINAL_PROMPT: '0',
		GIT_AUTHOR_NAME: identity.name,
		GIT_AUTHOR_EMAIL: identity.email,
		GIT_COMMITTER_NAME: identity.name,
		GIT_COMMITTER_EMAIL: identity.email
	};
}

/** Only what runner.json allows of the runner's environment, then the agent's own, then what nothing overrides. */
export function agentEnvironment(
	runnerEnv: Env,
	envAllow: string[],
	agent: AgentCommand,
	identity: Identity
): Record<string, string> {
	const allowed = envAllow.flatMap((name) => {
		const value = Object.hasOwn(runnerEnv, name) ? runnerEnv[name] : undefined;
		return value === undefined ? [] : [[name, value]];
	});
	const own: Record<string, string> = { ...Object.fromEntries(allowed), ...agent.env };
	return withoutRelativePaths({
		...own,
		OPENCODE_CONFIG_CONTENT: withoutQuestionTool(own.OPENCODE_CONFIG_CONTENT),
		OPENCODE_SERVER_PASSWORD: randomBytes(32).toString('base64url'),
		...forcedEnvironment(identity)
	});
}

/** An MCP `initialize` with the run token: agents do not report a failing MCP server, so it is asked beforehand. */
export async function studioMcpAnswers(
	studioOrigin: string,
	token: string,
	signal: AbortSignal,
	{ timeoutMs = MCP_TIMEOUT_MS, send = fetch } = {}
): Promise<boolean> {
	try {
		const response = await send(new URL('/mcp', studioOrigin).href, {
			method: 'POST',
			redirect: 'error', // a redirect could lead the run token elsewhere
			signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
			headers: {
				authorization: `Bearer ${token}`,
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream'
			},
			body: JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'initialize',
				params: {
					protocolVersion: '2025-06-18',
					capabilities: {},
					clientInfo: { name: 'kabai-studio-runner', version: '1' }
				}
			})
		});
		const answer = await response.text();
		return response.ok && answer.includes('"protocolVersion"');
	} catch {
		return false;
	}
}

/** Calls `onLine` per line; a line longer than `maxBytes` calls `onTooLong` once and ends the reading. */
export function readLines(
	stream: Readable,
	maxBytes: number,
	onLine: (line: string) => void,
	onTooLong: () => void
): void {
	let parts: Buffer[] = [];
	let size = 0;
	let tooLong = false;
	const take = (part: Buffer) => {
		parts.push(part);
		size += part.length;
		if (size <= maxBytes) return true;
		tooLong = true;
		parts = [];
		onTooLong();
		return false;
	};
	stream.on('data', (chunk: Buffer) => {
		if (tooLong) return;
		let start = 0;
		for (let end; (end = chunk.indexOf('\n', start)) >= 0; start = end + 1) {
			if (!take(chunk.subarray(start, end))) return;
			onLine(Buffer.concat(parts).toString());
			parts = [];
			size = 0;
		}
		take(chunk.subarray(start));
	});
}

export class OutputTail {
	private kept = Buffer.alloc(0);

	add = (chunk: Buffer) => {
		this.kept = Buffer.concat([this.kept, chunk]).subarray(-RAW_STDERR_BYTES);
	};

	text = () => this.kept.toString();
}

/** Two or more segments after a slash that does not continue a word, a relative path or a URL. */
const ABSOLUTE_PATH = /(?<![\p{L}\p{N}_.~/>\]-])\/[\p{L}\p{N}_.@+-]+(?:\/[\p{L}\p{N}_.@+~%-]*)+/gu;

/** The values of the agent's environment that are not to be quoted: all but the harmless ones every agent gets. */
export function secretValues(env: Record<string, string>, agent: AgentCommand): string[] {
	const harmless = new Set([
		...DEFAULT_ENV_ALLOW,
		...Object.keys(forcedEnvironment(FALLBACK_IDENTITY))
	]);
	const passedOn = Object.entries(env).filter(([name]) => !harmless.has(name));
	return [...passedOn.map(([, value]) => value), ...Object.values(agent.env)].filter(
		(value) => value.length >= MIN_SECRET_LENGTH
	);
}

/**
 * The end of the error output as it may go to studio. `scrub` removes the run token and the worktree; `names` are
 * further texts to replace; whatever else looks like an absolute path goes too.
 */
export function cleanOutput(
	raw: string,
	scrub: (text: string) => string,
	names: [needle: string, put: string][]
): string {
	const longestFirst = names
		.filter(([needle]) => needle.length > 1)
		.sort(([a], [b]) => b.length - a.length);
	const replaced = longestFirst.reduce(
		(text, [needle, put]) => text.replaceAll(needle, () => put),
		scrub(raw)
	);
	const bytes = Buffer.from(replaced.replaceAll('file://', '').replace(ABSOLUTE_PATH, '<path>'));
	let start = Math.max(0, bytes.length - MAX_STDERR_BYTES);
	while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start++; // not inside a character
	return bytes.subarray(start).toString();
}
