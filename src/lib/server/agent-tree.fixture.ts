// Test agents for the tree kill: a Node process with a child, a grandchild and a child in a session of its own (setsid),
// the way agents start shell commands that leave their process group. Plain Node processes, no shell tools, so the
// tests run on Linux and macOS alike.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { killTree, processTable, type ProcessEntry } from './tree-kill';

export type AgentTree = { agent: number; child: number; grandchild: number; detached: number };

let scripts: { dir: string; hold: string; agent: string } | undefined;

function writeScripts() {
	const dir = mkdtempSync(join(tmpdir(), 'studio-agent-tree-'));
	const hold = join(dir, 'hold.cjs');
	const child = join(dir, 'child.cjs');
	const agent = join(dir, 'agent.cjs');
	writeFileSync(hold, 'setInterval(() => {}, 1000);\n');
	writeFileSync(
		child,
		`const { spawn } = require('node:child_process');
const grandchild = spawn(process.execPath, [${JSON.stringify(hold)}], { stdio: 'ignore' });
process.stdout.write(String(grandchild.pid));
setInterval(() => {}, 1000);
`
	);
	writeFileSync(
		agent,
		`const { spawn } = require('node:child_process');
const child = spawn(process.execPath, [${JSON.stringify(child)}], { stdio: ['ignore', 'pipe', 'ignore'] });
const detached = spawn(process.execPath, [${JSON.stringify(hold)}], { detached: true, stdio: 'ignore' });
child.stdout.once('data', (grandchild) =>
	process.stdout.write(JSON.stringify({ child: child.pid, grandchild: Number(grandchild), detached: detached.pid }) + '\\n')
);
setInterval(() => {}, 1000);
`
	);
	return { dir, hold, agent };
}

const handles: ChildProcess[] = [];
/** Every process a test started, with its start time, so the cleanup never signals a PID that was reused since. */
const started: ProcessEntry[] = [];
/** The test agents: whatever they started is ended through them, also when their tree never came up. */
const agents: ProcessEntry[] = [];

async function track(pids: number[], into = started) {
	const table = await processTable();
	if (!table) throw new Error('these tests need ps');
	for (const pid of pids) {
		const entry = table.get(pid);
		if (entry) into.push(entry);
	}
}

/** Starts a test agent and resolves once its whole tree runs. */
export async function startAgentTree(): Promise<AgentTree> {
	scripts ??= writeScripts();
	const agent = spawn(process.execPath, [scripts.agent], { stdio: ['ignore', 'pipe', 'inherit'] });
	handles.push(agent);
	await track([agent.pid!], agents);
	const line = await new Promise<string>((resolve, reject) => {
		agent.stdout!.once('data', (data: Buffer) => resolve(data.toString()));
		agent.once('exit', () => reject(new Error('the test agent ended before its tree was up')));
	});
	const tree = { agent: agent.pid!, ...(JSON.parse(line) as Omit<AgentTree, 'agent'>) };
	await track(Object.values(tree));
	return tree;
}

/**
 * Starts this Node script as an agent leading its own process group, the way the runner starts one, and resolves at its
 * first line of output. `spawnHold` in the script starts a process that only waits and prints its PID.
 */
export async function startGroupAgent(script: string) {
	scripts ??= writeScripts();
	const source = `const { spawn } = require('node:child_process');
const spawnHold = () => process.stdout.write(spawn(process.execPath, [${JSON.stringify(scripts.hold)}], { stdio: 'ignore' }).pid + '\\n');
${script}`;
	const handle = spawn(process.execPath, ['-e', source], {
		detached: true,
		stdio: ['pipe', 'pipe', 'inherit']
	});
	handles.push(handle);
	const lines = createInterface({ input: handle.stdout! })[Symbol.asyncIterator]();
	await track([handle.pid!], agents);
	const nextLine = async () => (await lines.next()).value as string;
	await nextLine();
	return { agent: agents.at(-1)!, handle, nextLine };
}

/** Whether this process, born during a test, still runs; if so the cleanup ends it. */
export async function stillRuns(pid: number): Promise<boolean> {
	const before = started.length;
	await track([pid]);
	return started.length > before;
}

/** A process outside every agent tree. */
export async function startOutsider(): Promise<number> {
	scripts ??= writeScripts();
	const outsider = spawn(process.execPath, [scripts.hold], { stdio: 'ignore' });
	handles.push(outsider);
	await track([outsider.pid!]);
	return outsider.pid!;
}

/** When a process of a test agent started, as the runner records it for its agents. */
export const startedAt = (pid: number) => started.find((entry) => entry.pid === pid)!.started;

/** The processes of the tree that still run. */
export async function aliveOf(tree: AgentTree): Promise<number[]> {
	const table = await processTable();
	if (!table) throw new Error('these tests need ps');
	return Object.values(tree).filter((pid) => {
		const entry = started.find((known) => known.pid === pid);
		return entry !== undefined && table.get(pid)?.started === entry.started;
	});
}

/** Ends whatever a test left running, also after a failure; call it from afterEach. */
export async function endTestProcesses(): Promise<void> {
	for (const agent of agents.splice(0)) {
		const table = await processTable();
		if (table?.get(agent.pid)?.started === agent.started) await killTree(agent, { graceMs: 0 });
	}
	const table = await processTable();
	for (const entry of started.splice(0))
		if (table?.get(entry.pid)?.started === entry.started) process.kill(entry.pid, 'SIGKILL');
	for (const handle of handles.splice(0)) handle.kill('SIGKILL');
}

/** Removes the scripts; call it from afterAll. */
export function removeAgentScripts(): void {
	if (scripts) rmSync(scripts.dir, { recursive: true, force: true });
	scripts = undefined;
}
