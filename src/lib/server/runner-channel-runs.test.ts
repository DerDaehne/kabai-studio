// Agent runs over the real channel: studio's end against the real `runner start`, and against a raw socket where a
// machine must misbehave.
import { randomBytes } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { migrate, openDb } from './db';
import { issuePairingCode, pairRunner } from './domain/runners';
import { subscribe } from './events';
import { createRunnerChannel, type RunnerChannel } from './runner-channel';
import { ConnectionRuns, END_GRACE_MS, LOSS_GRACE_MS } from './runner-channel-runs';
import { CREDENTIAL_FILE, FLOOR_FILE } from './runner-pair';
import {
	CLOSE,
	DEAD_MAN_GRACE_MS,
	DEAD_MAN_MS,
	MAX_FRAME_BYTES,
	PROTOCOL_VERSION,
	parseRunnerFrame,
	type RunnerFrame,
	type ServerFrame,
	type SpawnFrame,
	type SpawnOrder
} from './runner-protocol';
import { runnerStartCommand, type AgentRuns, type StartContext } from './runner-start';

const MIB = 1024 * 1024;
const BASE = 'a'.repeat(40);
let db: ReturnType<typeof openDb>;
let server: Server;
let channel: RunnerChannel;
let origin: string;
let home: string;
let logged: string[];
let stop: AbortController;
let running: Promise<unknown>[];
const sockets: WebSocket[] = [];

beforeEach(async () => {
	db = openDb(':memory:');
	migrate(db);
	channel = createRunnerChannel(db, { origin: () => 'http://127.0.0.1:3000' });
	server = createServer().on('upgrade', channel.handleUpgrade);
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	origin = `127.0.0.1:${(server.address() as AddressInfo).port}`;
	home = mkdtempSync(join(tmpdir(), 'studio-runner-runs-'));
	logged = [];
	stop = new AbortController();
	running = [];
	for (const level of ['log', 'info', 'warn', 'error'] as const)
		vi.spyOn(console, level).mockImplementation((...args) => void logged.push(String(args)));
});

afterEach(async () => {
	vi.restoreAllMocks();
	stop.abort();
	await Promise.all(running);
	for (const socket of sockets.splice(0)) socket.terminate();
	channel.close();
	await new Promise((resolve) => server.close(resolve));
	db.close();
	rmSync(home, { recursive: true, force: true });
});

const pair = (name = 'workstation') => pairRunner(db, { code: issuePairingCode().code, name });

const order = (run = 7): SpawnOrder => ({
	run,
	workspace: 'site',
	ticket: 'KS-12',
	agent: 'claude',
	token: randomBytes(32).toString('base64url')
});

const connected = () => vi.waitFor(() => expect(channel.connected().size).toBe(1));

/** Opens a run; its messages are collected and `abort` ends studio's interest in it. */
function open(run = 7, onMessage?: (message: unknown) => void) {
	const messages: unknown[] = [];
	const abort = new AbortController();
	const spawn = order(run);
	const machine = channel.openRun('workstation', spawn, {
		onMessage: (message, inWorktree) => {
			messages.push(inWorktree === undefined ? message : [message, inWorktree]);
			onMessage?.(message);
		},
		signal: abort.signal
	});
	return { ...machine, spawn, messages, abort: () => abort.abort() };
}

/** The real `runner start` with the given runs, paired with this studio. */
async function startMachine(runs?: AgentRuns, extra: Partial<StartContext> = {}) {
	const dir = join(home, 'config', 'kabai-studio');
	mkdirSync(dir, { recursive: true });
	const studioOrigin = `http://${origin}`;
	const { credential } = pair();
	writeFileSync(
		join(dir, CREDENTIAL_FILE),
		JSON.stringify({ studioOrigin, name: 'workstation', credential })
	);
	writeFileSync(join(dir, FLOOR_FILE), JSON.stringify({ studioOrigin, slots: 2 }));
	const result = runnerStartCommand({
		env: { HOME: home, XDG_CONFIG_HOME: join(home, 'config') },
		platform: 'linux',
		locale: 'en',
		version: '9.9.9',
		log: (line) => logged.push(line),
		signal: stop.signal,
		runs,
		...extra
	});
	running.push(result);
	return result;
}

/** A machine played by hand: whatever it sends is studio's untrusted input. */
async function rawMachine(credential: string) {
	const socket = new WebSocket(`ws://${origin}/runner`, {
		headers: { authorization: `Bearer ${credential}` }
	});
	sockets.push(socket);
	const received: ServerFrame[] = [];
	socket.on('message', (data) => received.push(JSON.parse(data.toString())));
	await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
	const hello = { type: 'hello', protocol: PROTOCOL_VERSION, version: '1', slots: 1 };
	socket.send(JSON.stringify({ ...hello, workspaces: [], agents: [] }));
	await vi.waitFor(() => expect(received).toHaveLength(1));
	const send = (frame: unknown) => socket.send(JSON.stringify(frame));
	return { socket, received, send };
}

const closeCode = (socket: WebSocket) =>
	new Promise<number>((resolve) => socket.once('close', resolve));

/** Runs that answer a spawn with `spawned`, echo every ACP message and end on `end`. */
function echoingRuns() {
	const spawns: SpawnFrame[] = [];
	const replies = new Map<number, (frame: RunnerFrame) => void>();
	const reply = (frame: RunnerFrame) => replies.get(frame.run)!(frame);
	const runs: AgentRuns = {
		spawn: (frame, send) => {
			spawns.push(frame);
			replies.set(frame.run, send);
			send({ type: 'spawned', run: frame.run, branch: 'studio/KS-12', base: BASE });
		},
		acp: ({ run, message }) => reply({ type: 'acp', run, message, inWorktree: true }),
		end: ({ run }) =>
			reply({ type: 'ended', run, reason: 'killed', exitCode: null, stderrTail: 'bye' }),
		endAll: async () => {}
	};
	return { runs, spawns };
}

describe('a run on a connected machine', () => {
	it('goes there and back: spawn, ACP messages in both directions and end', async () => {
		const machine = echoingRuns();
		void startMachine(machine.runs);
		await connected();

		const run = open();
		expect(await run.spawned).toEqual({
			type: 'spawned',
			run: 7,
			branch: 'studio/KS-12',
			base: BASE
		});
		run.send({ method: 'initialize', id: 1 });
		await vi.waitFor(() => expect(run.messages).toEqual([[{ method: 'initialize', id: 1 }, true]]));
		run.end();

		expect(await run.ended).toEqual({
			type: 'ended',
			run: 7,
			reason: 'killed',
			exitCode: null,
			stderrTail: 'bye'
		});
		expect(machine.spawns).toEqual([{ type: 'spawn', ...run.spawn }]);
	});

	it.each([
		['1 MiB', MIB],
		['just under 4 MiB', 4 * MIB - 1024]
	])('carries a message of %s in both directions', async (_label, bytes) => {
		void startMachine(echoingRuns().runs);
		await connected();
		const run = open();
		const text = 'x'.repeat(bytes);

		run.send({ text });

		await vi.waitFor(() => expect(run.messages).toEqual([[{ text }, true]]));
	});

	it('is refused by the machine for a workspace its runner.json does not have, settling both promises', async () => {
		void startMachine();
		await connected();

		const run = open();

		const refused = { type: 'refused', run: 7, code: 'workspace_unknown' };
		expect(await run.spawned).toEqual(refused);
		expect(await run.ended).toEqual(refused);
	});

	it('keeps the run token out of every log line of both ends', async () => {
		void startMachine(echoingRuns().runs);
		await connected();
		const run = open();
		await run.spawned;
		run.end();
		await run.ended;
		stop.abort();
		await Promise.all(running);

		expect(logged.length).toBeGreaterThan(0);
		expect(logged.join('\n')).not.toContain(run.spawn.token);
	});

	it('cannot be opened on a machine that is not connected', () => {
		expect(() => open()).toThrow(expect.objectContaining({ code: 'runner_disconnected' }));
	});

	it('cannot be opened twice under one id, which would orphan the first', async () => {
		await rawMachine(pair().credential);
		open();
		expect(() => open()).toThrow('already open');
	});

	it('is not spawned for a signal that has already aborted', async () => {
		const machine = await rawMachine(pair().credential);
		const hooks = { onMessage: () => {}, signal: AbortSignal.abort() };

		expect(() => channel.openRun('workstation', order(), hooks)).toThrow('aborted');
		open(8);

		await vi.waitFor(() => expect(machine.received.at(-1)).toMatchObject({ run: 8 }));
		expect(machine.received).toHaveLength(2);
	});

	it('misses no message that arrives together with spawned', async () => {
		const machine = await rawMachine(pair().credential);
		const run = open();
		machine.send({ type: 'spawned', run: 7, branch: 'b', base: BASE });
		machine.send({ type: 'acp', run: 7, message: { n: 1 } });
		await vi.waitFor(() => expect(run.messages).toEqual([{ n: 1 }]));
	});
});

describe('the frame limit', () => {
	it('accepts a frame of exactly 4 MiB from a machine and closes a longer one with 1009', async () => {
		const machine = await rawMachine(pair().credential);
		const frameOf = (bytes: number) => {
			const empty = JSON.stringify({ type: 'acp', run: 1, message: { t: '' } });
			return empty.replace('""', `"${'x'.repeat(bytes - empty.length)}"`);
		};
		const closed = closeCode(machine.socket);
		machine.socket.send(frameOf(MAX_FRAME_BYTES));
		machine.socket.ping();
		await new Promise((resolve) => machine.socket.once('pong', resolve));

		machine.socket.send(frameOf(MAX_FRAME_BYTES + 1));

		expect(await closed).toBe(1009);
		expect(MAX_FRAME_BYTES).toBe(4 * MIB);
	});

	it('makes the runner close a longer frame from studio with 1009', async () => {
		const codes: number[] = [];
		void startMachine(echoingRuns().runs, {
			createSocket: (url, headers) => {
				const socket = new WebSocket(url, { headers, maxPayload: MAX_FRAME_BYTES });
				socket.on('close', (code) => codes.push(code));
				socket.on('error', (err) => logged.push(err.message));
				return socket;
			}
		});
		await connected();
		const run = open();

		run.send({ text: 'x'.repeat(MAX_FRAME_BYTES) });

		await vi.waitFor(() => expect(logged).toContain('Max payload size exceeded'));
		await vi.waitFor(() => expect(codes).toHaveLength(1));
	});
});

describe('frames from a machine', () => {
	async function openOne() {
		const machine = await rawMachine(pair().credential);
		const run = open();
		const ends: unknown[] = [];
		void run.ended.then((end) => ends.push(end));
		return { ...machine, run, messages: run.messages, ends };
	}
	const ended = { type: 'ended', run: 7, reason: 'exited', exitCode: 0, stderrTail: '' };
	const acp = (n: number, run = 7) => ({ type: 'acp', run, message: { n } });

	it.each([
		['text that is not JSON', 'not json'],
		['a list', '[]'],
		['a type studio does not know', { type: 'welcome', run: 7 }],
		['a second hello', { type: 'hello', protocol: PROTOCOL_VERSION }],
		['a run that is no positive integer', { ...acp(1), run: '7' }],
		['an ACP message that is no object', { type: 'acp', run: 7, message: 'hi' }],
		['an inWorktree that is no boolean', { ...acp(1), inWorktree: 'yes' }],
		['a spawned without a branch', { type: 'spawned', run: 7, base: 'abc' }],
		['a refusal code that is free text', { type: 'refused', run: 7, code: 'No! <script>' }],
		['an unknown end reason', { ...ended, reason: 'bored' }],
		['an exit code that is no integer', { ...ended, exitCode: '0' }],
		['a stderr tail that is no text', { ...ended, stderrTail: 1 }]
	])('closes the connection on %s', async (_label, frame) => {
		const { socket, messages, ends } = await openOne();
		const closed = closeCode(socket);

		socket.send(typeof frame === 'string' ? frame : JSON.stringify(frame));

		expect(await closed).toBe(CLOSE.badFrame);
		expect([messages, ends]).toEqual([[], []]);
	});

	it('closes the connection on a binary frame', async () => {
		const { socket } = await openOne();
		const closed = closeCode(socket);
		socket.send(Buffer.from(JSON.stringify(acp(1))));
		expect(await closed).toBe(CLOSE.badFrame);
	});

	it('drops frames for an unknown run, a second ended and whatever follows the end, and stays open', async () => {
		const { send, messages, ends, run, socket } = await openOne();

		send(acp(1, 99));
		send({ ...ended, run: 99 });
		send(acp(2));
		send(ended);
		send({ ...ended, exitCode: 1 });
		send(acp(3));
		socket.ping();
		await new Promise((resolve) => socket.once('pong', resolve));

		expect(messages).toEqual([{ n: 2 }]);
		expect(ends).toEqual([ended]);
		expect(await run.spawned).toEqual(ended);
		expect(channel.connected().size).toBe(1);
	});

	it('ignores a refusal after the run has spawned', async () => {
		const { send, ends } = await openOne();
		send({ type: 'spawned', run: 7, branch: 'b', base: BASE });
		send({ type: 'refused', run: 7, code: 'no_free_slot' });
		send(ended);
		await vi.waitFor(() => expect(ends).toEqual([ended]));
	});

	it('drops unknown fields and keeps only the end of a long stderr', async () => {
		const { send, run } = await openOne();
		send({ ...ended, stderrTail: `${'a'.repeat(5000)}end`, path: '/home' });

		const end = await run.ended;

		expect(end).toEqual({ ...ended, stderrTail: `${'a'.repeat(4093)}end` });
	});

	it('sends nothing more for a run that has ended', async () => {
		const { send, run, received } = await openOne();
		send(ended);
		await run.ended;

		run.send({ n: 1 });
		run.end();
		open(8);
		await vi.waitFor(() => expect(received.at(-1)).toMatchObject({ run: 8 }));

		expect(received.map((frame) => String(frame.type))).toEqual(['welcome', 'spawn', 'spawn']);
	});
});

describe('what the frame parser lets through', () => {
	const spawned = { type: 'spawned', run: 1, branch: 'studio/KS-1', base: BASE };
	const refused = (code: string) => ({ type: 'refused', run: 1, code });
	const ended = { type: 'ended', run: 1, reason: 'killed', exitCode: null, stderrTail: 'x' };
	const parse = (frame: object) => parseRunnerFrame(JSON.stringify(frame));

	it('takes names of 256 characters, codes of 64 and both hash lengths', () => {
		expect(parse({ ...spawned, branch: 'b'.repeat(256) })).not.toBeNull();
		expect(parse({ ...spawned, base: 'f'.repeat(64) })).not.toBeNull();
		expect(parse(refused('a'.repeat(64)))).not.toBeNull();
	});

	it.each([
		['a run of 0', { ...spawned, run: 0 }],
		['a negative run', { ...spawned, run: -1 }],
		['a run that is no safe integer', { ...spawned, run: 2 ** 53 }],
		['a branch of 257 characters', { ...spawned, branch: 'b'.repeat(257) }],
		['a branch with an escape sequence', { ...spawned, branch: 'a\u001b[2J' }],
		['a branch with a line break', { ...spawned, branch: 'a\nb' }],
		['a branch with a bidi override', { ...spawned, branch: 'a\u202eb' }],
		['a spawned without a base', { ...spawned, base: undefined }],
		['a base that is no commit hash', { ...spawned, base: 'main' }],
		['a base one character short', { ...spawned, base: 'a'.repeat(39) }],
		['a base with text behind the hash', { ...spawned, base: `${BASE} && x` }],
		['a code of 65 characters', refused('a'.repeat(65))],
		['a code with a tail', refused('ok then')],
		['an end with a code that is none', { ...ended, code: 'at /home/x' }]
	])('rejects %s', (_label, frame) => {
		expect(parse(frame)).toBeNull();
	});

	it('passes on why the machine had to end a run', () => {
		expect(parse({ ...ended, code: 'gate_failed' })).toEqual({ ...ended, code: 'gate_failed' });
		expect(parse(ended)).toEqual(ended);
	});
});

describe('a listener that fails', () => {
	const acp = (run: number, message: object) => ({ type: 'acp', run, message });

	it('ends only its run; the connection and the other runs go on', async () => {
		const machine = await rawMachine(pair().credential);
		const failing = open(7, () => {
			throw new Error('secret token');
		});
		const other = open(8);

		machine.send(acp(7, {}));
		machine.send(acp(8, { n: 1 }));

		await expect(failing.ended).rejects.toMatchObject({ code: 'runner_message_failed' });
		await vi.waitFor(() => expect(other.messages).toEqual([{ n: 1 }]));
		expect(channel.connected().size).toBe(1);
		await vi.waitFor(() => expect(machine.received.at(-1)).toEqual({ type: 'end', run: 7 }));
		expect(logged.join('\n')).not.toContain('secret');
	});

	it('survives a message nested too deeply to handle, and so does another machine', async () => {
		const machine = await rawMachine(pair().credential);
		const bystander = await rawMachine(pair('other').credential);
		const run = open(7, (message) => void JSON.stringify(message));
		const depth = 1_000_000;
		const nested = `${'['.repeat(depth)}${']'.repeat(depth)}`;

		machine.socket.send(`{"type":"acp","run":7,"message":{"a":${nested}}}`);

		await expect(run.ended).rejects.toMatchObject({ code: 'runner_message_failed' });
		expect(channel.connected().size).toBe(2);
		expect(bystander.socket.readyState).toBe(WebSocket.OPEN);
	});

	it.each(['machine.connected', 'machine.disconnected'])(
		'costs only the connection when a listener of %s throws',
		async (type) => {
			const unsubscribe = subscribe((event) => {
				if (event.type === type) throw new Error('bus listener');
			});
			const runner = pair();
			const socket = new WebSocket(`ws://${origin}/runner`, {
				headers: { authorization: `Bearer ${runner.credential}` }
			});
			sockets.push(socket);
			await new Promise((resolve) => socket.once('open', resolve));
			const closed = closeCode(socket);
			const hello = { type: 'hello', protocol: PROTOCOL_VERSION, version: '1', slots: 1 };
			socket.send(JSON.stringify({ ...hello, workspaces: [], agents: [] }));
			if (type === 'machine.disconnected') {
				await new Promise((resolve) => socket.once('message', resolve));
				socket.close();
			}

			await closed;
			await vi.waitFor(() => expect(logged.join('\n')).toContain('dropped (Error)'));
			unsubscribe();
		}
	);
});

it('takes nothing more from a connection after a frame it could not read', async () => {
	const machine = await rawMachine(pair().credential);
	const run = open();
	run.ended.catch(() => {});

	machine.socket.send('nonsense');
	machine.send({ type: 'acp', run: 7, message: { n: 1 } });
	await closeCode(machine.socket);

	expect(run.messages).toEqual([]);
});

describe('a run whose connection is lost', () => {
	async function lostRun() {
		const runner = pair();
		const machine = await rawMachine(runner.credential);
		const run = open();
		let settled = false;
		const lost = run.ended.finally(() => (settled = true));
		lost.catch(() => {});
		await lose(machine.socket);
		return { runner, run, lost, isSettled: () => settled };
	}
	const disconnected = expect.objectContaining({ code: 'runner_disconnected' });
	async function lose(socket: WebSocket) {
		socket.terminate();
		// not vi.waitFor: that one moves a fake clock on while it polls
		while (channel.connected().size > 0) await new Promise((resolve) => setImmediate(resolve));
	}

	it('stays open until the machine is back, then both promises reject', async () => {
		const { runner, run, lost, isSettled } = await lostRun();
		expect(isSettled()).toBe(false);

		await rawMachine(runner.credential);

		await expect(lost).rejects.toEqual(disconnected);
		await expect(run.spawned).rejects.toEqual(disconnected);
	});

	it('rejects at once when it is ended while the machine is away', async () => {
		const { run, lost } = await lostRun();
		run.end();
		await expect(lost).rejects.toEqual(disconnected);
	});

	it('does not reach the machine on its new connection', async () => {
		const { runner, run } = await lostRun();
		const again = await rawMachine(runner.credential);

		run.send({ n: 1 });
		run.end();
		open(8);
		await vi.waitFor(() => expect(again.received.at(-1)).toMatchObject({ run: 8 }));

		expect(again.received).toHaveLength(2);
	});

	it('takes no frame from the replaced connection', async () => {
		const runner = pair();
		const first = await rawMachine(runner.credential);
		first.socket.pause(); // the old end does not see the 4403 yet and keeps talking
		await rawMachine(runner.credential);
		const run = open(8);

		first.send({ type: 'acp', run: 8, message: { n: 1 } });
		await new Promise((resolve) => setTimeout(resolve, 200));

		expect(run.messages).toEqual([]);
	});

	it('leaves the other runs open when one of them is ended', async () => {
		const machine = await rawMachine(pair().credential);
		const [a, b] = [open(7), open(8)];
		let settled = false;
		b.ended.finally(() => (settled = true)).catch(() => {});
		await lose(machine.socket);

		a.end();

		await expect(a.ended).rejects.toEqual(disconnected);
		await new Promise((resolve) => setImmediate(resolve));
		expect(settled).toBe(false);
	});

	it('rejects when its connection is replaced by a new one', async () => {
		const runner = pair();
		await rawMachine(runner.credential);
		const run = open();
		await rawMachine(runner.credential);
		await expect(run.spawned).rejects.toEqual(disconnected);
		await expect(run.ended).rejects.toEqual(disconnected);
	});

	it('rejects at once when studio aborts it while the machine is away', async () => {
		const { run, lost } = await lostRun();
		run.abort();
		await expect(lost).rejects.toEqual(disconnected);
	});

	it('rejects at once when it was already aborted as the connection went', async () => {
		const machine = await rawMachine(pair().credential);
		const run = open();
		run.abort();
		machine.socket.terminate();
		await expect(run.ended).rejects.toEqual(disconnected);
	});

	it('is given up after the loss grace when the machine never returns', async () => {
		const machine = await rawMachine(pair().credential);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const run = open();
		let settled = false;
		run.ended.finally(() => (settled = true)).catch(() => {});
		await lose(machine.socket);

		vi.advanceTimersByTime(LOSS_GRACE_MS - 1);
		await new Promise((resolve) => setImmediate(resolve));
		expect(settled).toBe(false);
		vi.advanceTimersByTime(1);

		await expect(run.ended).rejects.toEqual(disconnected);
		expect(LOSS_GRACE_MS).toBeGreaterThan(DEAD_MAN_MS + DEAD_MAN_GRACE_MS);
	});
});

describe('a machine that does not report the end', () => {
	afterEach(() => vi.useRealTimers());

	it.each([
		['end() is called', (run: ReturnType<typeof open>) => run.end()],
		['studio aborts the run', (run: ReturnType<typeof open>) => run.abort()]
	])('is given up 10 s after %s, and told to end it', async (_label, stopRun) => {
		const machine = await rawMachine(pair().credential);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const run = open();
		let settled = false;
		run.ended.finally(() => (settled = true)).catch(() => {});
		stopRun(run);

		vi.advanceTimersByTime(END_GRACE_MS - 1);
		await new Promise((resolve) => setImmediate(resolve));
		expect(settled).toBe(false);
		vi.advanceTimersByTime(1);

		await expect(run.ended).rejects.toMatchObject({ code: 'runner_unresponsive' });
		while (machine.received.at(-1)?.type !== 'end')
			await new Promise((resolve) => setImmediate(resolve));
	});
});

describe('the timer and abort listener of a run', () => {
	afterEach(() => vi.useRealTimers());

	function openAlone() {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const runs = new ConnectionRuns('workstation', () => {});
		const abort = new AbortController();
		const run = runs.open(order(), { onMessage: () => {}, signal: abort.signal });
		return { runs, run, abort };
	}

	it('keeps the first deadline when the connection is lost after end()', async () => {
		const { runs, run } = openAlone();
		run.end();
		vi.advanceTimersByTime(END_GRACE_MS - 1);

		runs.lose();
		vi.advanceTimersByTime(1);

		expect(vi.getTimerCount()).toBe(0);
		await expect(run.ended).rejects.toMatchObject({ code: 'runner_unresponsive' });
	});

	it('are both gone once the run has ended', () => {
		const { runs, run, abort } = openAlone();
		run.end();
		expect(vi.getTimerCount()).toBe(1);

		runs.receive({ type: 'ended', run: 7, reason: 'killed', exitCode: null, stderrTail: '' });

		expect(vi.getTimerCount()).toBe(0);
		expect(getEventListeners(abort.signal, 'abort')).toEqual([]);
	});
});
