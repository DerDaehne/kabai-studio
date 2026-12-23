// Ends an agent together with every process it started. Once the agent is gone they hang from PID 1 and no ppid leads
// to them any more: those in the agent's process group are found by it, those that left it (setsid) only if they were
// captured before, by the first signal or by `watchTree` while the agent lived. Linux reads /proc, macOS asks ps.
// Node builtins only: server.ts loads this file directly, without Vite.
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

/** How long the agent may end its tree itself after SIGTERM before every survivor gets SIGKILL. */
export const KILL_GRACE_MS = 2_000;
const SETTLE_CHECKS = 10;
const SETTLE_INTERVAL_MS = 100;
const WATCH_INTERVAL_MS = 2_000;

/**
 * `started` tells a process apart from a later one that got the same PID. It is opaque: ticks since boot on Linux, the
 * `ps` time in UTC on macOS.
 */
export type ProcessEntry = { pid: number; ppid: number; pgrp: number; started: string };
export type ProcessTable = Map<number, ProcessEntry>;
/** An agent as it was when it started; the start time comes from `processTable`. */
export type AgentProcess = Pick<ProcessEntry, 'pid' | 'started'>;
export type TreeKill = {
	/** The agent and its descendants: captured before SIGTERM, plus what the survivors started meanwhile. */
	tree: number[];
	sigkilled: number[];
	/** Processes of the tree that may still live; the start time tells each from a later owner of its PID. */
	left: ProcessEntry[];
	/** The list was unreadable after the SIGTERM: nothing more was signalled, because nobody can tell whose PIDs are whose. */
	degraded: boolean;
};
export type TreeKillOptions = {
	/** The output of `ps -A -o pid=,ppid=,pgid=,stat=,lstart=`, used instead of the system's list; tests hand in their own. */
	ps?: () => Promise<string>;
	kill?: (pid: number, signal: NodeJS.Signals) => void;
	graceMs?: number;
};

const run = promisify(execFile);
const listProcesses = async () =>
	(
		await run('ps', ['-A', '-o', 'pid=,ppid=,pgid=,stat=,lstart='], {
			// the wall-clock start times must not change with the time zone of the moment
			env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
			maxBuffer: 16 * 1024 * 1024
		})
	).stdout;

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S.*?)\s*$/;

function parseProcesses(output: string): ProcessTable {
	const table: ProcessTable = new Map();
	for (const line of output.split('\n')) {
		if (!line.trim()) continue;
		const match = PS_LINE.exec(line);
		if (!match) throw new Error(`unexpected ps line: ${line}`);
		const [, pid, ppid, pgrp, stat, started] = match;
		if (stat.startsWith('Z')) continue; // a zombie has ended already, only its parent has not reaped it yet
		table.set(Number(pid), { pid: Number(pid), ppid: Number(ppid), pgrp: Number(pgrp), started });
	}
	if (table.size === 0) throw new Error('ps listed no process');
	return table;
}

// unreadable because the process has just ended, or because it is another user's (hidepid)
const SKIPPED_STAT_ERRORS = ['ENOENT', 'ESRCH', 'EPERM', 'EACCES'];

/** `/proc/<pid>/stat`, or undefined for a zombie. The name in it may hold spaces and parentheses. */
function parseStat(stat: string): ProcessEntry | undefined {
	const [state, ppid, pgrp, ...rest] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
	const pid = Number.parseInt(stat, 10);
	// field 22 of the file; unlike a `ps` time it does not move when the clock is set
	const started = rest[16];
	if (!pid || !started) throw new Error('unexpected /proc stat line');
	if (state === 'Z' || state === 'X') return undefined;
	return { pid, ppid: Number(ppid), pgrp: Number(pgrp), started };
}

async function readProcEntry(pid: string): Promise<ProcessEntry | undefined> {
	try {
		return parseStat(await readFile(`/proc/${pid}/stat`, 'utf8'));
	} catch (error) {
		if (SKIPPED_STAT_ERRORS.includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
		throw error;
	}
}

async function readProc(): Promise<ProcessTable> {
	const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name));
	const entries = await Promise.all(pids.map(readProcEntry));
	const table: ProcessTable = new Map();
	for (const entry of entries) if (entry) table.set(entry.pid, entry);
	if (!table.has(process.pid)) throw new Error('/proc does not list this process');
	return table;
}

/** Every process right now, or undefined when the list cannot be read. */
export async function processTable(ps?: () => Promise<string>): Promise<ProcessTable | undefined> {
	try {
		if (!ps && process.platform === 'linux') return await readProc();
		return parseProcesses(await (ps ?? listProcesses)());
	} catch {
		return undefined;
	}
}

function descendantsOf(table: ProcessTable, roots: number[]): ProcessEntry[] {
	const children = Map.groupBy(table.values(), (entry) => entry.ppid);
	const seen = new Set(roots);
	const found: ProcessEntry[] = [];
	for (let i = 0, queue = [...roots]; i < queue.length; i++)
		for (const child of children.get(queue[i]) ?? []) {
			if (seen.has(child.pid)) continue;
			seen.add(child.pid);
			found.push(child);
			queue.push(child.pid);
		}
	return found;
}

/** Never init (or the kernel), never this process: a corrupt table or a reused PID must not reach either. */
const mayKill = (pid: number) => pid > 1 && pid !== process.pid;
const isStill = (table: ProcessTable, entry: AgentProcess) =>
	table.get(entry.pid)?.started === entry.started;

/** What has been seen below an agent, so that it can still be ended once the agent is gone and its ppids lead to 1. */
type Memory = {
	members: ProcessEntry[];
	/** A look has already found the agent gone. */
	agentGone?: boolean;
	timer?: ReturnType<typeof setInterval>;
};
const memories = new Map<string, Memory>();
const identity = ({ pid, started }: AgentProcess) => `${pid}:${started}`;

function memoryOf(agent: AgentProcess): Memory {
	const memory = memories.get(identity(agent)) ?? { members: [] };
	memories.set(identity(agent), memory);
	return memory;
}

/**
 * An agent is started as the leader of its own process group. Its PID cannot be given out again while that group has a
 * member, but a group that has emptied can be someone else's by now. So the group counts while the agent lives, while a
 * remembered member is still in it, and at the first look after the agent is gone.
 */
function groupOf(table: ProcessTable, agent: AgentProcess, memory: Memory): ProcessEntry[] {
	const current = table.get(agent.pid);
	const lives = current?.started === agent.started;
	const proven =
		lives ||
		(!current &&
			(!memory.agentGone ||
				memory.members.some(
					(entry) => isStill(table, entry) && table.get(entry.pid)!.pgrp === agent.pid
				)));
	memory.agentGone ||= !lives;
	return proven ? [...table.values()].filter((entry) => entry.pgrp === agent.pid) : [];
}

/** The agent and its group, the remembered members that still run, and everything below any of them. */
function livingTree(table: ProcessTable, agent: AgentProcess, memory: Memory): ProcessEntry[] {
	const known = [agent, ...memory.members.filter((entry) => entry.pid !== agent.pid)];
	const roots = [
		...new Set([
			...known.flatMap((entry) => (isStill(table, entry) ? [table.get(entry.pid)!] : [])),
			...groupOf(table, agent, memory)
		])
	];
	return [
		...roots,
		...descendantsOf(
			table,
			roots.map((entry) => entry.pid)
		)
	];
}

async function remember(agent: AgentProcess, memory: Memory, ps?: () => Promise<string>) {
	const table = await processTable(ps);
	if (!table) return;
	memory.members = livingTree(table, agent, memory).filter((entry) => entry.pid !== agent.pid);
}

/**
 * Looks at the agent's tree every two seconds until `killTree` has ended all of it. ponytail: a process that is born and
 * detaches between two looks is not found; a cgroup per run, should that happen.
 */
export function watchTree(
	agent: AgentProcess,
	{ ps, intervalMs = WATCH_INTERVAL_MS }: { ps?: () => Promise<string>; intervalMs?: number } = {}
): void {
	const key = identity(agent);
	if (memories.has(key)) return;
	const memory: Memory = { members: [] };
	memories.set(key, memory);
	memory.timer = setInterval(() => void remember(agent, memory, ps), intervalMs);
	memory.timer.unref();
}

function forget(agent: AgentProcess): void {
	clearInterval(memories.get(identity(agent))?.timer);
	memories.delete(identity(agent));
}

/**
 * The agent, its descendants and what it left behind, empty once all of that is gone. A PID with another start time is
 * not the agent: it is refused, not called gone, because `ps` derives the start time from the wall clock, which can be
 * stepped.
 */
function capture(table: ProcessTable, agent: AgentProcess): ProcessEntry[] {
	const current = table.get(agent.pid);
	if (current && current.started !== agent.started)
		throw refusal('agent_start_mismatch', agent.pid);
	const tree = livingTree(table, agent, memoryOf(agent));
	// a tree with any ancestor of this process in it holds this process too
	if (tree.some((entry) => entry.pid === process.pid))
		throw refusal('agent_above_runner', agent.pid);
	return tree.filter((entry) => mayKill(entry.pid));
}

const ending = new Map<number, Promise<TreeKill>>();

/**
 * Ends the agent and its whole tree: SIGTERM to the agent (to what it left behind, once it is gone), then after the grace
 * SIGKILL to every captured process still alive with an unchanged start time, to what those started meanwhile and to
 * what is in the agent's group by then. A second call for the same agent while one runs gets that one's result instead of signalling again (the dead-man and a
 * cancel can fire together).
 */
export function killTree(agent: AgentProcess, options: TreeKillOptions = {}): Promise<TreeKill> {
	const { pid } = agent;
	if (!mayKill(pid)) return Promise.reject(new Error(`refusing to end process ${pid}`));
	const running = ending.get(pid);
	if (running) return running;
	const end = endTree(agent, options)
		.then((result) => keepOrForget(agent, result))
		.finally(() => ending.delete(pid));
	ending.set(pid, end);
	return end;
}

/** What may still live stays remembered, so that the next call finds it without its parent. */
function keepOrForget(agent: AgentProcess, result: TreeKill): TreeKill {
	if (!result.left.length) forget(agent);
	else {
		memoryOf(agent).members = result.left;
	}
	return result;
}

type Signal = (pid: number, name: NodeJS.Signals) => boolean;

/** Signals `pid` unless it is init or this process; false when the process is gone (ESRCH) or not ours (EPERM). */
const signaller =
	(kill: NonNullable<TreeKillOptions['kill']>): Signal =>
	(pid, name) => {
		if (!mayKill(pid)) return false;
		try {
			kill(pid, name);
			return true;
		} catch {
			return false;
		}
	};

const refusal = (code: string, pid: number) =>
	Object.assign(new Error(`refusing to end process ${pid}: ${code}`), { code });

const unchecked = (captured: ProcessEntry[]): TreeKill => ({
	tree: captured.map((entry) => entry.pid),
	sigkilled: [],
	left: captured,
	degraded: true
});

async function endTree(
	agent: AgentProcess,
	{ ps, kill = process.kill.bind(process), graceMs = KILL_GRACE_MS }: TreeKillOptions
): Promise<TreeKill> {
	const signal = signaller(kill);
	const before = await processTable(ps);
	if (!before) throw refusal('process_list_unreadable', agent.pid);
	const captured = capture(before, agent);
	if (!captured.length) return { tree: [], sigkilled: [], left: [], degraded: false };
	const agentAlive = captured.some((entry) => entry.pid === agent.pid);
	for (const { pid } of agentAlive ? [agent] : captured) signal(pid, 'SIGTERM');

	await sleep(graceMs);
	const after = await processTable(ps);
	if (!after) return unchecked(captured);
	const doomed = doomedAfterGrace(after, agent, captured);
	const sigkilled = doomed.filter((entry) => signal(entry.pid, 'SIGKILL'));
	return {
		tree: [...new Set([...captured, ...doomed].map((entry) => entry.pid))],
		sigkilled: sigkilled.map((entry) => entry.pid),
		left: await stillAlive(ps, doomed),
		degraded: false
	};
}

/**
 * What was born during the grace hangs from PID 1 if its parent is gone by now, so the agent's group is read again. It
 * counts only if something captured was in it, and not once the agent's PID is another's. A group that emptied within
 * the grace could be a stranger's only if the whole PID space wrapped in that time.
 */
function groupAfterGrace(table: ProcessTable, agent: AgentProcess, captured: ProcessEntry[]) {
	const owner = table.get(agent.pid);
	const ours =
		captured.some((entry) => entry.pgrp === agent.pid) &&
		(!owner || owner.started === agent.started);
	return ours ? [...table.values()].filter((entry) => entry.pgrp === agent.pid) : [];
}

/** The survivors, the agent's group, and everything below either. */
function doomedAfterGrace(table: ProcessTable, agent: AgentProcess, captured: ProcessEntry[]) {
	const survivors = captured.filter((entry) => isStill(table, entry));
	const roots = new Map(
		[...survivors, ...groupAfterGrace(table, agent, captured)].map((entry) => [entry.pid, entry])
	);
	// no PID found below the roots is one of theirs, so each is the process the table shows now
	const below = descendantsOf(table, [...roots.keys()]);
	return [...roots.values(), ...below].filter((entry) => mayKill(entry.pid));
}

/** SIGKILL is not instant: give the processes a moment to go before calling them left over. */
async function stillAlive(
	ps: (() => Promise<string>) | undefined,
	doomed: ProcessEntry[]
): Promise<ProcessEntry[]> {
	let alive = doomed;
	for (let check = 0; alive.length && check < SETTLE_CHECKS; check++) {
		await sleep(SETTLE_INTERVAL_MS);
		const table = await processTable(ps);
		if (table) alive = alive.filter((entry) => isStill(table, entry));
	}
	return alive;
}
