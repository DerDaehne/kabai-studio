import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
	aliveOf,
	endTestProcesses,
	removeAgentScripts,
	startAgentTree,
	startOutsider
} from './agent-tree.fixture';
import { KILL_GRACE_MS, killTree, processTable } from './tree-kill';

afterEach(endTestProcesses);
afterAll(removeAgentScripts);

const sorted = (pids: number[]) => [...pids].sort((a, b) => a - b);

describe('killTree with real processes', () => {
	it('ends an agent with its child, grandchild and a child in a session of its own within 5 s, SIGKILL only after the grace and only to survivors, once even when asked twice', async () => {
		const tree = await startAgentTree();
		const outsider = await startOutsider();
		const signals: { pid: number; signal: string; at: number }[] = [];
		const begin = Date.now();
		const kill = (pid: number, signal: NodeJS.Signals) => {
			signals.push({ pid, signal, at: Date.now() - begin });
			process.kill(pid, signal);
		};

		const agent = (await processTable())!.get(tree.agent)!;
		const first = killTree(agent, { kill });
		const second = killTree(agent, { kill });
		const [result, again] = await Promise.all([first, second]);
		const elapsed = Date.now() - begin;

		expect(again).toBe(result);
		expect(elapsed).toBeLessThanOrEqual(5000);
		expect(result).toMatchObject({ left: [], degraded: false });
		expect(sorted(result.tree)).toEqual(sorted(Object.values(tree)));
		// the agent itself ends on SIGTERM; its descendants stay behind as orphans until SIGKILL
		expect(sorted(result.sigkilled)).toEqual(sorted([tree.child, tree.grandchild, tree.detached]));
		expect(signals.filter((s) => s.signal === 'SIGTERM').map((s) => s.pid)).toEqual([tree.agent]);
		const sigkills = signals.filter((s) => s.signal === 'SIGKILL');
		expect(sorted(sigkills.map((s) => s.pid))).toEqual(sorted(result.sigkilled));
		for (const s of sigkills) expect(s.at).toBeGreaterThanOrEqual(KILL_GRACE_MS);

		expect(await aliveOf(tree)).toEqual([]);
		expect((await processTable())!.has(outsider)).toBe(true);
	});
});

/** One ps output per call, the last one repeated: the table before SIGTERM, after the grace, and after SIGKILL. */
function psSequence(...tables: [pid: number, ppid: number, started: string][][]) {
	let call = 0;
	return async () => {
		const rows = tables[Math.min(call++, tables.length - 1)];
		return rows.map(([pid, ppid, started]) => `  ${pid}  ${ppid} S    ${started}`).join('\n');
	};
}

function recorder() {
	const signals: [number, NodeJS.Signals][] = [];
	return {
		signals,
		kill: (pid: number, signal: NodeJS.Signals) => void signals.push([pid, signal])
	};
}

describe('killTree against a given process table', () => {
	const me = process.pid;
	const BOOT = 'Sun Oct 18 09:06:42 2026';
	const STARTED = 'Sun Oct 18 17:00:00 2026';
	const agent = { pid: 500, started: STARTED };

	it('sends SIGKILL to no captured PID whose start time changed and to no process outside the tree, but to what the survivors started meanwhile', async () => {
		const { signals, kill } = recorder();
		const ps = psSequence(
			[
				[1, 0, BOOT],
				[me, 1, BOOT],
				[500, me, STARTED],
				[501, 500, 'Sun Oct 18 17:00:01 2026'],
				[502, 501, 'Sun Oct 18 17:00:02 2026'],
				[600, 1, 'Sun Oct 18 17:00:03 2026']
			],
			[
				[1, 0, BOOT],
				[me, 1, BOOT],
				[501, 1, 'Sun Oct 18 17:00:09 2026'], // the PID now belongs to another process
				[502, 1, 'Sun Oct 18 17:00:02 2026'],
				[503, 502, 'Sun Oct 18 17:00:05 2026'],
				[600, 1, 'Sun Oct 18 17:00:03 2026']
			],
			[
				[1, 0, BOOT],
				[me, 1, BOOT],
				[501, 1, 'Sun Oct 18 17:00:09 2026'],
				[600, 1, 'Sun Oct 18 17:00:03 2026']
			]
		);

		const result = await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([
			[500, 'SIGTERM'],
			[502, 'SIGKILL'],
			[503, 'SIGKILL']
		]);
		expect(result).toEqual({
			tree: [500, 501, 502, 503],
			sigkilled: [502, 503],
			left: [],
			degraded: false
		});
	});

	it('neither signals nor searches below a captured PID that another process reuses, and spares its child', async () => {
		const { signals, kill } = recorder();
		const ps = psSequence(
			[
				[1, 0, BOOT],
				[500, 1, STARTED],
				[501, 500, 'Sun Oct 18 17:00:01 2026'],
				[502, 501, 'Sun Oct 18 17:00:02 2026']
			],
			[
				[1, 0, BOOT],
				[502, 1, 'Sun Oct 18 17:00:02 2026'],
				[501, 1, 'Sun Oct 18 17:00:09 2026'], // 501 died, its PID is reused
				[777, 501, 'Sun Oct 18 17:00:10 2026']
			]
		);

		await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([
			[500, 'SIGTERM'],
			[502, 'SIGKILL']
		]);
	});

	it('counts a zombie as ended, in the Linux and the BSD stat notation', async () => {
		const { signals, kill } = recorder();
		const row = (pid: number, ppid: number, stat: string) =>
			`  ${pid}  ${ppid} ${stat.padEnd(4)} Sun Oct  4 09:06:4${pid % 10} 2026`;
		const table = [
			row(1, 0, 'Ss'),
			row(500, 1, 'S+'),
			row(501, 500, 'Z'),
			row(502, 500, 'Z+'),
			row(503, 500, 'S')
		].join('\n');

		const result = await killTree(
			{ pid: 500, started: 'Sun Oct  4 09:06:40 2026' },
			{ ps: async () => table, kill, graceMs: 0 }
		);

		expect(result.tree).toEqual([500, 503]);
		expect(signals).toEqual([
			[500, 'SIGTERM'],
			[500, 'SIGKILL'],
			[503, 'SIGKILL']
		]);
	});

	it('never signals init or this process, even when a corrupt table puts init below the agent', async () => {
		const { signals, kill } = recorder();
		const table: [number, number, string][] = [
			[1, 500, BOOT],
			[me, 8, BOOT],
			[500, 7, STARTED]
		];

		const result = await killTree(agent, { ps: psSequence(table), kill, graceMs: 0 });

		expect(signals).toEqual([
			[500, 'SIGTERM'],
			[500, 'SIGKILL']
		]);
		expect(result.tree).toEqual([500]);
		for (const pid of [0, 1, me])
			await expect(killTree({ pid, started: BOOT }, { kill })).rejects.toThrow('refusing');
		expect(signals).toHaveLength(2);
	});

	it.each([
		['this process', 500],
		['a process above this one', 400]
	])('signals nothing when the tree of the agent holds %s', async (_case, parentOfRunner) => {
		const { signals, kill } = recorder();
		const ps = psSequence([
			[500, 1, STARTED],
			[parentOfRunner === 400 ? 400 : me, 500, BOOT],
			...(parentOfRunner === 400 ? [[me, 400, BOOT] as [number, number, string]] : [])
		]);

		await expect(killTree(agent, { ps, kill, graceMs: 0 })).rejects.toMatchObject({
			code: 'agent_above_runner'
		});
		expect(signals).toEqual([]);
	});

	it('signals nothing when the PID now belongs to an ancestor of this process, its start time being another', async () => {
		const { signals, kill } = recorder();
		const ps = psSequence([
			[500, 1, BOOT],
			[me, 500, BOOT]
		]);

		await expect(killTree(agent, { ps, kill, graceMs: 0 })).rejects.toMatchObject({
			code: 'agent_start_mismatch'
		});
		expect(signals).toEqual([]);
	});

	it.each([
		[
			'missing',
			async () => Promise.reject(Object.assign(new Error('spawn ps ENOENT'), { code: 'ENOENT' }))
		],
		['unreadable', async () => 'ps: unknown option -- o']
	])('signals nothing when ps is %s, since nobody can tell whose PID it is', async (_case, ps) => {
		const { signals, kill } = recorder();
		await expect(killTree(agent, { ps, kill, graceMs: 0 })).rejects.toMatchObject({
			code: 'process_list_unreadable'
		});
		expect(signals).toEqual([]);
	});

	it('signals nothing after the SIGTERM when ps fails by then, and reports the whole tree as left', async () => {
		const { signals, kill } = recorder();
		const table = psSequence([
			[500, 1, STARTED],
			[501, 500, BOOT]
		]);
		let reads = 0;
		const ps = async () => (reads++ === 0 ? table() : Promise.reject(new Error('ps failed')));

		const result = await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([[500, 'SIGTERM']]);
		expect(result).toMatchObject({ tree: [500, 501], sigkilled: [], degraded: true });
		expect(result.left.map(({ pid, started }) => [pid, started])).toEqual([
			[500, STARTED],
			[501, BOOT]
		]);
	});

	it('does nothing for an agent that is gone already', async () => {
		const { signals, kill } = recorder();
		const result = await killTree(agent, { ps: psSequence([[1, 0, BOOT]]), kill, graceMs: 0 });
		expect(signals).toEqual([]);
		expect(result).toEqual({ tree: [], sigkilled: [], left: [], degraded: false });
	});
});
