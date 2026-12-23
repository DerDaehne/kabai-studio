import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
	aliveOf,
	endTestProcesses,
	removeAgentScripts,
	startAgentTree,
	startGroupAgent,
	startOutsider,
	stillRuns
} from './agent-tree.fixture';
import { KILL_GRACE_MS, killTree, processTable, watchTree, type AgentProcess } from './tree-kill';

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

describe('killTree and what is born in the group of the agent during the grace', () => {
	/** A tool of an agent: says it is ready, then starts one more process when `moment` comes and ends. */
	const tool = (moment: string) => `const { spawn } = require('node:child_process');
		const late = () => {
			const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
			process.stdout.write(child.pid + '\\n');
			process.exit();
		};
		${moment}
		process.stdout.write('ready\\n');
		setInterval(() => {}, 1000);`;
	const startTool = (moment: string) =>
		`spawn(process.execPath, ['-e', ${JSON.stringify(tool(moment))}], { stdio: 'inherit' });`;

	const expectTheLateOneEnded = async (agent: AgentProcess, nextLine: () => Promise<string>) => {
		const ending = killTree(agent);
		const late = Number(await nextLine());

		expect((await ending).left).toEqual([]);
		expect(await stillRuns(late)).toBe(false);
	};

	it('ends what a tool starts once the agent is gone, the tool ending before the grace does', async () => {
		const onceOrphaned =
			'const agent = process.ppid; setInterval(() => process.ppid !== agent && late(), 20);';
		const { agent, nextLine } = await startGroupAgent(
			`${startTool(onceOrphaned)} setInterval(() => {}, 1000);`
		);

		await expectTheLateOneEnded(agent, nextLine);
	});

	it('ends what an agent starts on SIGTERM before it ends', async () => {
		const { agent, nextLine } = await startGroupAgent(
			`process.on('SIGTERM', () => { spawnHold(); process.exit(); });
			process.stdout.write('ready\\n');
			setInterval(() => {}, 1000);`
		);

		await expectTheLateOneEnded(agent, nextLine);
	});

	it('ends what a tool starts on SIGTERM when the agent had ended by itself', async () => {
		const { agent, handle, nextLine } = await startGroupAgent(
			`${startTool("process.on('SIGTERM', late);")}
			process.stdin.once('data', () => process.exit());`
		);
		const exited = once(handle, 'exit');
		handle.stdin!.write('end\n');
		await exited;

		await expectTheLateOneEnded(agent, nextLine);
	});
});

/** One ps output per call, the last one repeated: the table before SIGTERM, after the grace, and after SIGKILL. */
type Row = [pid: number, ppid: number, started: string, pgrp?: number];

function psSequence(...tables: Row[][]) {
	let call = 0;
	return async () => {
		const rows = tables[Math.min(call++, tables.length - 1)];
		return rows
			.map(([pid, ppid, started, pgrp = pid]) => `  ${pid}  ${ppid}  ${pgrp} S    ${started}`)
			.join('\n');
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
			`  ${pid}  ${ppid}  ${pid} ${stat.padEnd(4)} Sun Oct  4 09:06:4${pid % 10} 2026`;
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

	it("signals nothing of a group after the grace when the agent's PID is a stranger's by then", async () => {
		const { signals, kill } = recorder();
		const ps = psSequence(
			[
				[500, 1, STARTED],
				[501, 500, BOOT, 500]
			],
			[
				[500, 1, BOOT],
				[502, 500, BOOT, 500]
			],
			[[1, 0, BOOT]]
		);

		await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([[500, 'SIGTERM']]);
	});

	it('does nothing for an agent that is gone already', async () => {
		const { signals, kill } = recorder();
		const result = await killTree(agent, { ps: psSequence([[1, 0, BOOT]]), kill, graceMs: 0 });
		expect(signals).toEqual([]);
		expect(result).toEqual({ tree: [], sigkilled: [], left: [], degraded: false });
	});
});

describe.runIf(process.platform === 'linux')('processTable on Linux', () => {
	it('reads parent and start time of a process whose name holds spaces and parentheses, the same in any time zone and without ps', async () => {
		const child = spawn(
			process.execPath,
			['-e', "process.title = 'a) Z 1 (b'; console.log(); setInterval(() => {}, 1000)"],
			{ stdio: ['ignore', 'pipe', 'ignore'] }
		);
		try {
			await once(child.stdout!, 'data');
			const first = (await processTable())!.get(child.pid!)!;
			vi.stubEnv('TZ', 'Asia/Tokyo');
			vi.stubEnv('PATH', '');
			const second = (await processTable())!.get(child.pid!)!;

			expect(first).toEqual({
				pid: child.pid,
				ppid: process.pid,
				pgrp: expect.any(Number),
				started: expect.any(String)
			});
			expect(first.started).toMatch(/^\d+$/);
			// ticks since boot: this process was here before its child
			const own = (await processTable())!.get(process.pid)!;
			expect(Number(first.started)).toBeGreaterThan(Number(own.started));
			expect(second).toEqual(first);
		} finally {
			vi.unstubAllEnvs();
			child.kill('SIGKILL');
		}
	});
});

describe.runIf(process.platform === 'linux')('a /proc that does not list this process', () => {
	it('is no process list, so that nothing counts as gone because of it', async () => {
		vi.resetModules();
		vi.doMock('node:fs/promises', async (original) => ({
			...(await original<typeof import('node:fs/promises')>()),
			readdir: async () => []
		}));
		try {
			const blind = await import('./tree-kill');

			expect(await blind.processTable()).toBeUndefined();
		} finally {
			vi.doUnmock('node:fs/promises');
			vi.resetModules();
		}
	});
});

describe('killTree after the agent is gone', () => {
	it('ends what an agent left behind that was ended by hand, the child in a session of its own too', async () => {
		const tree = await startAgentTree();
		const agent = (await processTable())!.get(tree.agent)!;
		watchTree(agent, { intervalMs: 50 });
		await sleep(400);

		process.kill(tree.agent, 'SIGKILL');
		await vi.waitFor(async () => expect(await aliveOf(tree)).not.toContain(tree.agent));
		expect(await aliveOf(tree)).toHaveLength(3);
		const result = await killTree(agent);

		expect(result.left).toEqual([]);
		expect(await aliveOf(tree)).toEqual([]);
	});
});

describe('killTree and what it remembers, against a given process table', () => {
	const STARTED = 'Sun Oct 18 17:00:00 2026';
	const CHILD = 'Sun Oct 18 17:00:01 2026';
	const LATER = 'Sun Oct 18 17:00:09 2026';

	it('neither signals nor keeps a remembered PID that another process has by now', async () => {
		const agent = { pid: 700, started: STARTED };
		const { signals, kill } = recorder();
		watchTree(agent, {
			intervalMs: 5,
			ps: psSequence([
				[700, 1, STARTED],
				[701, 700, CHILD],
				[702, 700, CHILD]
			])
		});
		await sleep(50);
		const ps = psSequence(
			[
				[701, 1, LATER],
				[702, 1, CHILD]
			],
			[[701, 1, LATER]]
		);

		const result = await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([[702, 'SIGTERM']]);
		expect(result.left).toEqual([]);
	});

	it('finds again what outlived an earlier call, though its parent is gone', async () => {
		const agent = { pid: 800, started: STARTED };
		const { signals, kill } = recorder();
		const table = psSequence([
			[800, 1, STARTED],
			[801, 800, CHILD]
		]);
		let reads = 0;
		await killTree(agent, {
			ps: () => (reads++ === 0 ? table() : Promise.reject(new Error('ps failed'))),
			kill,
			graceMs: 0
		});
		signals.length = 0;

		await killTree(agent, { ps: psSequence([[801, 1, CHILD]], [[1, 0, CHILD]]), kill, graceMs: 0 });

		expect(signals).toEqual([[801, 'SIGTERM']]);
	});

	it('ends a new child of a survivor that got the PID of a process of the tree that is gone', async () => {
		const agent = { pid: 900, started: STARTED };
		const { signals, kill } = recorder();
		const ps = psSequence(
			[
				[900, 1, STARTED],
				[901, 900, CHILD]
			],
			[
				[900, 1, STARTED],
				[901, 900, LATER]
			],
			[[1, 0, STARTED]]
		);

		await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals.filter(([, name]) => name === 'SIGKILL').map(([pid]) => pid)).toEqual([
			900, 901
		]);
	});

	it('ends the process group of an agent that was gone before anything was looked at', async () => {
		const { signals, kill } = recorder();
		const ps = psSequence(
			[
				[601, 1, CHILD, 600],
				[602, 601, CHILD, 602],
				[603, 1, CHILD, 603]
			],
			[[603, 1, CHILD]]
		);

		await killTree({ pid: 600, started: STARTED }, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([
			[601, 'SIGTERM'],
			[602, 'SIGTERM']
		]);
	});

	it("leaves a group alone that was seen empty, since its id may be someone else's by now", async () => {
		const agent = { pid: 620, started: STARTED };
		const { signals, kill } = recorder();
		const emptied = vi.fn(psSequence([[1, 0, STARTED]]));
		watchTree(agent, { intervalMs: 5, ps: emptied });
		await vi.waitFor(() => expect(emptied.mock.calls.length).toBeGreaterThan(1));

		const result = await killTree(agent, {
			ps: psSequence([[621, 1, LATER, 620]]),
			kill,
			graceMs: 0
		});

		expect(signals).toEqual([]);
		expect(result.left).toEqual([]);
	});

	it('counts the group as long as a remembered member is still in it', async () => {
		const agent = { pid: 640, started: STARTED };
		const { signals, kill } = recorder();
		const seen = vi.fn(psSequence([[641, 1, CHILD, 640]]));
		watchTree(agent, { intervalMs: 5, ps: seen });
		await vi.waitFor(() => expect(seen.mock.calls.length).toBeGreaterThan(1));
		const ps = psSequence(
			[
				[641, 1, CHILD, 640],
				[642, 1, LATER, 640]
			],
			[[1, 0, STARTED]]
		);

		await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([
			[641, 'SIGTERM'],
			[642, 'SIGTERM']
		]);
	});

	it('ends what a remembered process has started since, though the agent is gone', async () => {
		const agent = { pid: 660, started: STARTED };
		const { signals, kill } = recorder();
		const seen = vi.fn(
			psSequence([
				[660, 1, STARTED],
				[661, 660, CHILD]
			])
		);
		watchTree(agent, { intervalMs: 5, ps: seen });
		await vi.waitFor(() => expect(seen.mock.calls.length).toBeGreaterThan(1));
		const ps = psSequence(
			[
				[661, 1, CHILD],
				[662, 661, LATER]
			],
			[[1, 0, STARTED]]
		);

		await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([
			[661, 'SIGTERM'],
			[662, 'SIGTERM']
		]);
	});

	it('signals nothing of a group after the grace in which nothing was captured before it', async () => {
		const agent = { pid: 960, started: STARTED };
		const { signals, kill } = recorder();
		const seen = vi.fn(
			psSequence([
				[960, 1, STARTED],
				[961, 960, CHILD]
			])
		);
		watchTree(agent, { intervalMs: 5, ps: seen });
		await vi.waitFor(() => expect(seen.mock.calls.length).toBeGreaterThan(1));
		const ps = psSequence(
			[[961, 1, CHILD]],
			[
				[961, 1, CHILD],
				[962, 1, LATER, 960]
			],
			[[1, 0, STARTED]]
		);

		await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals).toEqual([
			[961, 'SIGTERM'],
			[961, 'SIGKILL']
		]);
	});

	it("never adopts the group of a stranger that got the agent's PID, also after that stranger is gone", async () => {
		const agent = { pid: 630, started: STARTED };
		const { signals, kill } = recorder();
		const strangers = vi.fn(
			psSequence([
				[630, 1, LATER, 630],
				[631, 630, LATER, 630]
			])
		);
		watchTree(agent, { intervalMs: 5, ps: strangers });
		await vi.waitFor(() => expect(strangers.mock.calls.length).toBeGreaterThan(1));

		await killTree(agent, { ps: psSequence([[631, 1, LATER, 630]]), kill, graceMs: 0 });

		expect(signals).toEqual([]);
	});

	it.each<[string, Row]>([
		['has left it', [671, 1, CHILD, 671]],
		['is gone and its PID reused in it', [671, 1, LATER, 670]]
	])('leaves a group alone whose remembered member %s', async (_case, member) => {
		const agent = { pid: 670, started: STARTED };
		const { signals, kill } = recorder();
		const seen = vi.fn(
			psSequence(
				[
					[670, 1, STARTED],
					[671, 670, CHILD, 671]
				],
				[[671, 1, CHILD, 671]]
			)
		);
		watchTree(agent, { intervalMs: 5, ps: seen });
		await vi.waitFor(() => expect(seen.mock.calls.length).toBeGreaterThan(3));
		const ps = psSequence([member, [672, 1, LATER, 670]], [[1, 0, STARTED]]);

		await killTree(agent, { ps, kill, graceMs: 0 });

		expect(signals.map(([pid]) => pid)).not.toContain(672);
	});

	it('stops looking at a tree once all of it has ended', async () => {
		const agent = { pid: 970, started: STARTED };
		const seen = vi.fn(psSequence([[970, 1, STARTED]]));
		watchTree(agent, { intervalMs: 5, ps: seen });

		await killTree(agent, { ps: psSequence([[1, 0, STARTED]]), graceMs: 0 });
		const looks = seen.mock.calls.length;
		await sleep(100);

		expect(seen.mock.calls.length).toBe(looks);
	});

	it('reports what it cannot see as left when the list is unreadable after the SIGKILL', async () => {
		const agent = { pid: 950, started: STARTED };
		const { kill } = recorder();
		const table = psSequence([[950, 1, STARTED]]);
		let reads = 0;

		const result = await killTree(agent, {
			ps: () => (reads++ < 2 ? table() : Promise.reject(new Error('ps failed'))),
			kill,
			graceMs: 0
		});

		expect(result.left.map(({ pid }) => pid)).toEqual([950]);
	});
});
