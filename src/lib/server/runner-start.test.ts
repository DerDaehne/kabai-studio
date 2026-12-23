import { spawn as spawnProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type { Duplex } from 'node:stream';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
	aliveOf,
	endTestProcesses,
	removeAgentScripts,
	startAgentTree,
	startedAt,
	type AgentTree
} from './agent-tree.fixture';
import { migrate, openDb } from './db';
import { disconnectRunner, issuePairingCode, pairRunner } from './domain/runners';
import { subscribe } from './events';
import { createRunnerChannel, HELLO_TIMEOUT_MS, type RunnerChannel } from './runner-channel';
import { CREDENTIAL_FILE, FLOOR_FILE } from './runner-pair';
import {
	CLOSE,
	DEAD_AFTER_MS,
	DEAD_MAN_GRACE_MS,
	DEAD_MAN_MS,
	MAX_FRAME_BYTES,
	PROTOCOL_VERSION,
	type RunnerFrame
} from './runner-protocol';
import type { ProcessTable, TreeKill } from './tree-kill';
import {
	END_AGENTS_TIMEOUT_MS,
	MAX_BACKOFF_MS,
	MIN_BACKOFF_MS,
	checkPairing,
	runnerStartCommand,
	type AgentRuns,
	type Reply,
	type Processes,
	type StartContext
} from './runner-start';

let home: string;
let configDir: string;
let workspaceDir: string;
let lines: string[];
let stop: AbortController;
const servers: Server[] = [];
const channels: RunnerChannel[] = [];

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'studio-runner-start-'));
	configDir = join(home, 'config', 'kabai-studio');
	workspaceDir = join(home, 'private-workspace');
	mkdirSync(workspaceDir);
	lines = [];
	stop = new AbortController();
});

afterEach(async () => {
	vi.useRealTimers();
	stop.abort();
	for (const channel of channels.splice(0)) channel.close();
	await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
	rmSync(home, { recursive: true, force: true });
});

const ctx = (extra: Partial<StartContext> = {}): StartContext => ({
	env: { HOME: home, XDG_CONFIG_HOME: join(home, 'config') },
	platform: 'linux',
	locale: 'en',
	version: '9.9.9',
	log: (line) => lines.push(line),
	signal: stop.signal,
	random: () => 0,
	...extra
});

/** What `runner pair` leaves behind, with a floor that has a private path and a command studio must never learn. */
function writeConfig(origin: string, credential = 'c'.repeat(43), dir = configDir) {
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, CREDENTIAL_FILE),
		JSON.stringify({ studioOrigin: origin, name: 'workstation', credential })
	);
	writeFileSync(
		join(dir, FLOOR_FILE),
		JSON.stringify({
			studioOrigin: origin,
			slots: 3,
			workspaces: { site: { path: workspaceDir } },
			agents: { claude: { command: 'secret-agent-binary', args: ['--token=abc'] } }
		}),
		{ mode: 0o600 }
	);
}

async function listen(server: Server, port = 0) {
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
	return (server.address() as AddressInfo).port;
}

/** A real studio channel over a database of its own. */
async function studio(port = 0) {
	const db = openDb(':memory:');
	migrate(db);
	return startChannel(db, port);
}

async function startChannel(db: ReturnType<typeof openDb>, port = 0) {
	const channel = createRunnerChannel(db, { origin: () => 'http://127.0.0.1:3000' });
	channels.push(channel);
	const server = createServer().on('upgrade', channel.handleUpgrade);
	const actual = await listen(server, port);
	const pair = (name = 'workstation') => {
		const { code } = issuePairingCode();
		return pairRunner(db, { code, name });
	};
	return { db, channel, server, port: actual, origin: `http://127.0.0.1:${actual}`, pair };
}

/** A server that answers every upgrade with a fixed status, to play studio versions and proxies. */
async function refusingStudio(status: number, body: object) {
	const text = JSON.stringify(body);
	const server = createServer().on('upgrade', (_request, socket) =>
		socket.end(
			`HTTP/1.1 ${status} X\r\ncontent-length: ${text.length}\r\nconnection: close\r\n\r\n${text}`
		)
	);
	const port = await listen(server);
	return `http://127.0.0.1:${port}`;
}

const trackedSockets = () => {
	const urls: string[] = [];
	const sent: string[] = [];
	return {
		urls,
		sent,
		createSocket: (url: string, headers: Record<string, string>) => {
			urls.push(url);
			const socket = new WebSocket(url, { headers });
			const send = socket.send.bind(socket) as (data: string) => void;
			socket.send = ((data: string) => (sent.push(data), send(data))) as typeof socket.send;
			return socket;
		}
	};
};

const everything = (...texts: string[]) => texts.join('\n');

describe('start-up checks', () => {
	it('tells a machine that was never paired how to pair it', async () => {
		const result = await runnerStartCommand(ctx());
		expect(result.exitCode).toBe(1);
		expect(result.message).toMatch(/^\[not_paired\] /);
		expect(result.message).toContain('kabai-studio runner pair');
	});

	it('refuses ws:// to a studio that is not on this machine, with the way out', async () => {
		writeConfig('http://studio.example');
		const createSocket = vi.fn();
		const result = await runnerStartCommand(ctx({ createSocket }));
		expect(result.exitCode).toBe(1);
		expect(result.message).toMatch(/^\[insecure_url\] /);
		expect(result.message).toContain('https://');
		expect(createSocket).not.toHaveBeenCalled();
	});

	it('names the field of a broken runner.json before it connects', async () => {
		const { origin } = await studio();
		writeConfig(origin);
		writeFileSync(join(configDir, FLOOR_FILE), JSON.stringify({ studioOrigin: origin, slots: 0 }));
		const createSocket = vi.fn();
		const result = await runnerStartCommand(ctx({ createSocket }));
		expect(result.message).toMatch(/^\[runner_json_invalid\] /);
		expect(result.message).toContain('slots');
		expect(createSocket).not.toHaveBeenCalled();
	});

	it.each([0o620, 0o602])(
		'refuses a runner.json with mode %o, which others may change, and says how to close it',
		async (mode) => {
			writeConfig('http://127.0.0.1:3000');
			chmodSync(join(configDir, FLOOR_FILE), mode);
			const createSocket = vi.fn();

			const result = await runnerStartCommand(ctx({ createSocket }));

			expect(result.exitCode).toBe(1);
			expect(result.message).toMatch(/^\[runner_json_unsafe\] /);
			expect(result.message).toContain('chmod 600 ~/"config/kabai-studio/runner.json"');
			expect(result.message).not.toContain(home);
			expect(createSocket).not.toHaveBeenCalled();
		}
	);

	it('speaks the catalogue language', async () => {
		const result = await runnerStartCommand(ctx({ locale: 'de' }));
		expect(result.message).toContain('noch nicht gekoppelt');
	});
});

describe('hello', () => {
	it('carries only keys, numbers and the version, never a path or a command', async () => {
		const { origin, pair, channel } = await studio();
		const runner = pair();
		writeConfig(origin, runner.credential);
		const sockets = trackedSockets();
		const running = runnerStartCommand(ctx({ createSocket: sockets.createSocket }));
		await vi.waitFor(() => expect(channel.connected().get('workstation')).toBeDefined());

		expect(JSON.parse(sockets.sent[0])).toEqual({
			type: 'hello',
			protocol: PROTOCOL_VERSION,
			version: '9.9.9',
			slots: 3,
			workspaces: ['site'],
			agents: ['claude']
		});
		expect(sockets.sent.join('')).not.toContain(workspaceDir);
		expect(sockets.sent.join('')).not.toContain('secret-agent-binary');
		stop.abort();
		expect((await running).exitCode).toBe(0);
	});

	it('never sends or logs the credential beyond the Authorization header', async () => {
		const { origin, pair, channel } = await studio();
		const runner = pair();
		writeConfig(origin, runner.credential);
		const sockets = trackedSockets();
		const running = runnerStartCommand(ctx({ createSocket: sockets.createSocket }));
		await vi.waitFor(() => expect(channel.connected().size).toBe(1));
		stop.abort();
		const result = await running;
		expect(everything(...sockets.sent, ...sockets.urls, ...lines, result.message)).not.toContain(
			runner.credential
		);
	});
});

describe('refusals end the runner', () => {
	it('exits on 401 for an unknown credential and does not loop', async () => {
		const { origin } = await studio();
		writeConfig(origin, 'u'.repeat(43));
		const sockets = trackedSockets();
		const result = await runnerStartCommand(ctx({ createSocket: sockets.createSocket }));
		expect(result.exitCode).toBe(1);
		expect(result.message).toMatch(/^\[credential_rejected\] /);
		expect(result.message).toContain(`kabai-studio runner pair ${origin} <code>`);
		expect(sockets.urls).toHaveLength(1);
	});

	it('exits when the credential was revoked while the runner is away', async () => {
		const { origin, pair, db } = await studio();
		const runner = pair();
		disconnectRunner(db, runner.id);
		writeConfig(origin, runner.credential);
		const result = await runnerStartCommand(ctx());
		expect(result.message).toMatch(/^\[credential_rejected\] /);
	});

	it('exits at once when studio disconnects the machine, without a reconnect loop', async () => {
		const { origin, pair, db, channel } = await studio();
		const runner = pair();
		writeConfig(origin, runner.credential);
		const sockets = trackedSockets();
		const running = runnerStartCommand(ctx({ createSocket: sockets.createSocket }));
		await vi.waitFor(() => expect(channel.connected().size).toBe(1));

		disconnectRunner(db, runner.id);
		channel.revoke('workstation');
		const result = await running;
		expect(result.exitCode).toBe(1);
		expect(result.message).toMatch(/^\[credential_revoked\] /);
		expect(result.message).toContain(`kabai-studio runner pair ${origin} <code>`);
		await new Promise((resolve) => setTimeout(resolve, 1500));
		expect(sockets.urls).toHaveLength(1);
	});

	it.each([
		['browser_origin_forbidden', 'browser Origin'],
		['insecure_transport', 'only over https'],
		['whatever', 'refused the connection']
	])('explains a 403 (%s) with a way out and ends', async (code, phrase) => {
		const origin = await refusingStudio(403, { code });
		writeConfig(origin);
		const result = await runnerStartCommand(ctx());
		expect(result.exitCode).toBe(1);
		expect(result.message).toContain(phrase);
		expect(result.message).toMatch(/kabai-studio runner start/);
	});

	it('exits when studio speaks another protocol, telling who to update', async () => {
		const server = createServer();
		const wss = new WebSocketServer({ noServer: true });
		server.on('upgrade', (request, socket, head) =>
			wss.handleUpgrade(request, socket, head, (ws) =>
				ws.close(CLOSE.badProtocol, 'protocol_1_required')
			)
		);
		const port = await listen(server);
		writeConfig(`http://127.0.0.1:${port}`);
		const result = await runnerStartCommand(ctx());
		expect(result.message).toMatch(/^\[protocol_mismatch\] /);
		expect(result.message).toContain('Update studio');
		wss.close();
	});
});

describe('two runners with one pairing', () => {
	it('lets the newer connection win and ends the replaced runner with a way out, instead of replacing each other forever', async () => {
		const { origin, pair, channel } = await studio();
		const runner = pair();
		writeConfig(origin, runner.credential);
		const secondDir = join(home, 'second', 'config', 'kabai-studio');
		writeConfig(origin, runner.credential, secondDir);
		let connects = 0;
		const unsubscribe = subscribe((event) => event.type === 'machine.connected' && connects++);

		const first = runnerStartCommand(ctx());
		await vi.waitFor(() => expect(channel.connected().size).toBe(1));
		const second = runnerStartCommand(
			ctx({ env: { HOME: join(home, 'second'), XDG_CONFIG_HOME: join(home, 'second', 'config') } })
		);

		const replaced = await first;
		expect(replaced.exitCode).toBe(1);
		expect(replaced.message).toMatch(/^\[replaced\] /);
		expect(replaced.message).toContain('kabai-studio runner start');
		await new Promise((resolve) => setTimeout(resolve, 2500));
		expect(connects).toBe(2);
		expect(channel.connected().size).toBe(1);
		stop.abort();
		expect((await second).exitCode).toBe(0);
		unsubscribe();
	}, 15_000);
});

describe('a refusal whose body stalls', () => {
	it('schedules exactly one retry after the dead timer ends it', async () => {
		const realSetTimeout = globalThis.setTimeout;
		const tick = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms));
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const held: Duplex[] = [];
		const server = createServer().on('upgrade', (_request, socket) => {
			held.push(socket);
			socket.write('HTTP/1.1 502 Bad Gateway\r\ncontent-length: 100\r\n\r\n');
		});
		const port = await listen(server);
		writeConfig(`http://127.0.0.1:${port}`);
		let attempts = 0;
		let refused = 0;
		const running = runnerStartCommand(
			ctx({
				createSocket: (url, headers) => {
					attempts++;
					const socket = new WebSocket(url, { headers });
					socket.on('unexpected-response', () => refused++);
					return socket;
				}
			})
		);
		await vi.waitFor(() => expect(refused).toBe(1));
		vi.advanceTimersByTime(DEAD_AFTER_MS);
		await tick(300);
		vi.advanceTimersByTime(5_000);
		await tick(300);
		expect(attempts).toBe(2);
		stop.abort();
		await running;
		held.forEach((socket) => socket.destroy());
	}, 15_000);
});

describe('hostile servers', () => {
	it('closes a frame above 4 MiB', async () => {
		const server = createServer();
		const wss = new WebSocketServer({ noServer: true });
		const closes: number[] = [];
		server.on('upgrade', (request, socket, head) =>
			wss.handleUpgrade(request, socket, head, (ws) => {
				ws.on('close', (code) => closes.push(code));
				ws.on('message', () => ws.send('x'.repeat(MAX_FRAME_BYTES + 1)));
			})
		);
		const port = await listen(server);
		writeConfig(`http://127.0.0.1:${port}`);
		const running = runnerStartCommand(ctx());
		await vi.waitFor(() => expect(closes).toContain(1009));
		stop.abort();
		await running;
		wss.close();
	});

	it('stops reading a refusal body that never ends', async () => {
		const server = createServer().on('upgrade', (_request, socket) => {
			socket.write('HTTP/1.1 403 X\r\ncontent-length: 1000000000\r\n\r\n');
			const flood = setInterval(() => socket.write('x'.repeat(8192)), 1);
			socket.on('close', () => clearInterval(flood));
			socket.on('error', () => {});
		});
		const port = await listen(server);
		writeConfig(`http://127.0.0.1:${port}`);
		const result = await runnerStartCommand(ctx());
		expect(result.message).toMatch(/^\[forbidden\] /);
	});

	it('prints a close reason without escape sequences or control characters', async () => {
		const server = createServer();
		const wss = new WebSocketServer({ noServer: true });
		server.on('upgrade', (request, socket, head) =>
			wss.handleUpgrade(request, socket, head, (ws) =>
				ws.on('message', () => ws.close(1001, '\x1b[31mgoing\x1b]0;title\x07 away\x00\r\n'))
			)
		);
		const port = await listen(server);
		writeConfig(`http://127.0.0.1:${port}`);
		const running = runnerStartCommand(ctx());
		await vi.waitFor(() =>
			expect(lines.some((line) => line.startsWith('Connection lost'))).toBe(true)
		);
		const lost = lines.find((line) => line.startsWith('Connection lost'))!;
		expect(lost).not.toMatch(/\p{Cc}/u);
		expect(lost).toContain('going');
		expect(lost).not.toContain('[31m');
		stop.abort();
		await running;
		wss.close();
	});
});

describe('frames from the server', () => {
	it('logs a frame it does not know as frame_not_supported and closes the connection', async () => {
		const server = createServer();
		const wss = new WebSocketServer({ noServer: true });
		const closes: number[] = [];
		server.on('upgrade', (request, socket, head) =>
			wss.handleUpgrade(request, socket, head, (ws) => {
				ws.on('close', (code) => closes.push(code));
				ws.on('message', () => {
					ws.send(JSON.stringify({ type: 'welcome', name: 'workstation' }));
					ws.send(JSON.stringify({ type: 'spawn', command: 'rm -rf /' }));
				});
			})
		);
		const port = await listen(server);
		writeConfig(`http://127.0.0.1:${port}`);
		const floorBefore = readFileSync(join(configDir, FLOOR_FILE), 'utf8');

		const running = runnerStartCommand(ctx());
		await vi.waitFor(() => expect(closes).toEqual([1008]));
		expect(lines.some((line) => line.includes('[frame_not_supported]'))).toBe(true);
		expect(readFileSync(join(configDir, FLOOR_FILE), 'utf8')).toBe(floorBefore);
		stop.abort();
		await running;
		wss.close();
	});

	it('does not count a first frame other than welcome as connected', async () => {
		const server = createServer();
		const wss = new WebSocketServer({ noServer: true });
		const closes: number[] = [];
		server.on('upgrade', (request, socket, head) =>
			wss.handleUpgrade(request, socket, head, (ws) => {
				ws.on('close', (code) => closes.push(code));
				ws.on('message', () => ws.send(JSON.stringify({ type: 'prepare', workspace: 'site' })));
			})
		);
		writeConfig(`http://127.0.0.1:${await listen(server)}`);
		const running = runnerStartCommand(ctx());
		await vi.waitFor(() => expect(closes).toEqual([1008]));
		expect(lines.some((line) => line.startsWith('Connected'))).toBe(false);
		stop.abort();
		await running;
		wss.close();
	});

	it('treats a second welcome like any other unsupported frame', async () => {
		const server = createServer();
		const wss = new WebSocketServer({ noServer: true });
		const closes: number[] = [];
		server.on('upgrade', (request, socket, head) =>
			wss.handleUpgrade(request, socket, head, (ws) => {
				ws.on('close', (code) => closes.push(code));
				ws.on('message', () => {
					ws.send(JSON.stringify({ type: 'welcome', name: 'a' }));
					ws.send(JSON.stringify({ type: 'welcome', name: 'a' }));
				});
			})
		);
		writeConfig(`http://127.0.0.1:${await listen(server)}`);
		const running = runnerStartCommand(ctx());
		await vi.waitFor(() => expect(closes).toEqual([1008]));
		stop.abort();
		await running;
		wss.close();
	});
});

describe('reconnect', () => {
	it('connects again by itself after the server restarted, and studio sees it connected', async () => {
		const first = await studio();
		const runner = first.pair();
		writeConfig(first.origin, runner.credential);
		const running = runnerStartCommand(ctx());
		await vi.waitFor(() => expect(first.channel.connected().size).toBe(1));

		first.channel.close();
		await new Promise((resolve) => first.server.close(resolve));
		const second = await startChannel(first.db, first.port);
		await vi.waitFor(() => expect(second.channel.connected().get('workstation')).toBeDefined(), {
			timeout: 5000
		});
		expect(lines.filter((line) => line.startsWith('Connection lost')).length).toBeGreaterThan(0);
		stop.abort();
		await running;
	});
});

/** A socket the test drives by hand; it never touches the network. */
class FakeSocket extends EventEmitter {
	sent: string[] = [];
	terminated = false;
	readyState: number = WebSocket.OPEN;
	send = (data: string) => void this.sent.push(data);
	close = (code?: number) => this.emit('close', code ?? 1005, Buffer.alloc(0));
	terminate = () => {
		this.terminated = true;
		this.emit('close', 1006, Buffer.alloc(0));
	};
}

function fakeNetwork() {
	const sockets: FakeSocket[] = [];
	const openedAt: number[] = [];
	return {
		sockets,
		openedAt,
		createSocket: () => {
			const socket = new FakeSocket();
			sockets.push(socket);
			openedAt.push(Date.now());
			return socket as unknown as WebSocket;
		}
	};
}

describe('timers', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		writeConfig('http://127.0.0.1:3000');
	});

	it('treats 30 s without a ping or a frame as a lost connection and reconnects', async () => {
		const network = fakeNetwork();
		const running = runnerStartCommand(
			ctx({ createSocket: network.createSocket, random: () => 0 })
		);
		network.sockets[0].emit('open');
		vi.advanceTimersByTime(DEAD_AFTER_MS - 1);
		expect(network.sockets[0].terminated).toBe(false);
		vi.advanceTimersByTime(1);
		expect(network.sockets[0].terminated).toBe(true);
		vi.advanceTimersByTime(MIN_BACKOFF_MS);
		expect(network.sockets).toHaveLength(2);
		stop.abort();
		await running;
	});

	it('keeps a connection alive while pings and frames arrive', async () => {
		const network = fakeNetwork();
		const running = runnerStartCommand(ctx({ createSocket: network.createSocket }));
		const socket = network.sockets[0];
		socket.emit('open');
		for (let round = 0; round < 6; round++) {
			vi.advanceTimersByTime(DEAD_AFTER_MS - 1000);
			socket.emit(round % 2 ? 'ping' : 'message', Buffer.from('{"type":"welcome"}'));
		}
		expect(socket.terminated).toBe(false);
		stop.abort();
		await running;
	});

	it('backs off from 1 s up to 30 s and starts over after a welcome', async () => {
		const network = fakeNetwork();
		const running = runnerStartCommand(
			ctx({ createSocket: network.createSocket, random: () => 1 })
		);
		const waits: number[] = [];
		for (let attempt = 0; attempt < 8; attempt++) {
			const before = Date.now();
			network.sockets.at(-1)!.emit('close', 1006, Buffer.alloc(0));
			const count = network.sockets.length;
			while (network.sockets.length === count) vi.advanceTimersByTime(100);
			waits.push(Date.now() - before);
		}
		expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
		expect(MAX_BACKOFF_MS).toBe(30_000);

		const socket = network.sockets.at(-1)!;
		socket.emit('open');
		socket.emit('message', Buffer.from(JSON.stringify({ type: 'welcome', name: 'workstation' })));
		const before = Date.now();
		socket.emit('close', 1006, Buffer.alloc(0));
		const count = network.sockets.length;
		while (network.sockets.length === count) vi.advanceTimersByTime(100);
		expect(Date.now() - before).toBe(1000);
		stop.abort();
		await running;
	});

	it('jitters the wait but never beyond the ceiling', async () => {
		for (const [random, expected] of [
			[0, 500],
			[0.5, 750]
		] as const) {
			const network = fakeNetwork();
			const running = runnerStartCommand(
				ctx({ createSocket: network.createSocket, random: () => random })
			);
			network.sockets[0].emit('close', 1006, Buffer.alloc(0));
			const before = Date.now();
			while (network.sockets.length === 1) vi.advanceTimersByTime(10);
			expect(Date.now() - before).toBe(expected);
			stop.abort();
			await running;
			stop = new AbortController();
		}
	});
});

describe('the agents of this machine', () => {
	// captured before any test fakes the clock: a real pause gives a wrongly started tree kill time to show
	const realTimeout = globalThis.setTimeout;
	const realPause = (ms: number) => new Promise((resolve) => realTimeout(resolve, ms));
	const welcome = Buffer.from(JSON.stringify({ type: 'welcome', name: 'workstation' }));
	const deadManLines = () => lines.filter((line) => line.startsWith('[dead_man]'));

	afterEach(endTestProcesses);
	afterAll(removeAgentScripts);

	describe('after the connection is lost', () => {
		let tree: AgentTree;
		let agents: Map<number, string>;
		let network: ReturnType<typeof fakeNetwork>;
		let running: ReturnType<typeof runnerStartCommand>;

		beforeEach(async () => {
			writeConfig('http://127.0.0.1:3000');
			tree = await startAgentTree();
			agents = new Map();
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			network = fakeNetwork();
			running = runnerStartCommand(ctx({ createSocket: network.createSocket, agents }));
			const socket = network.sockets[0];
			socket.emit('open');
			socket.emit('message', welcome);
			agents.set(tree.agent, startedAt(tree.agent));
			socket.emit('close', 1006, Buffer.alloc(0));
		});

		afterEach(async () => {
			agents.clear(); // endTestProcesses cleans up; stopping must not wait for a tree kill on the fake clock
			stop.abort();
			await running;
		});

		it('ends every agent tree when no welcome comes within 30 s, a deadline the server relies on', async () => {
			expect([DEAD_MAN_MS, DEAD_MAN_GRACE_MS]).toEqual([30_000, 10_000]);
			vi.advanceTimersByTime(29_999);
			await realPause(300);
			expect(await aliveOf(tree)).toHaveLength(4);
			expect(deadManLines()).toEqual([]);

			vi.advanceTimersByTime(1);
			expect(deadManLines()).toHaveLength(1);

			await vi.waitFor(async () => expect(await aliveOf(tree)).toEqual([]), {
				timeout: 10_000,
				interval: 100
			});
			expect(deadManLines()).toHaveLength(1);
			await vi.waitFor(() => expect(agents.size).toBe(0)); // the kill settles a moment after the processes go
		});

		it('sends the next hello only when every agent tree is gone, however soon it reconnects', async () => {
			vi.advanceTimersByTime(1_000);
			const again = network.sockets.at(-1)!;
			let aliveAtHello: Promise<number[]> | undefined;
			again.send = () => void (aliveAtHello = aliveOf(tree));

			again.emit('open');

			expect(aliveAtHello).toBeUndefined();
			await vi.waitFor(() => expect(aliveAtHello).toBeDefined(), {
				timeout: 10_000,
				interval: 100
			});
			expect(await aliveAtHello).toEqual([]);
		});
	});

	it.each([
		['the runner is stopped (SIGINT/SIGTERM)', 0],
		['studio disconnects the machine (4401)', 1],
		['a second runner with the same pairing replaces it (4403)', 1]
	])('ends every agent tree before it resolves when %s', async (situation, exitCode) => {
		const { origin, pair, db, channel } = await studio();
		const runner = pair();
		writeConfig(origin, runner.credential);
		const tree = await startAgentTree();
		const agents = new Map<number, string>();
		const running = runnerStartCommand(ctx({ agents }));
		await vi.waitFor(() => expect(channel.connected().size).toBe(1));
		agents.set(tree.agent, startedAt(tree.agent));

		if (situation.includes('stopped')) stop.abort();
		else if (situation.includes('4401')) {
			disconnectRunner(db, runner.id);
			channel.revoke('workstation');
		} else {
			const second = join(home, 'second', 'config', 'kabai-studio');
			writeConfig(origin, runner.credential, second);
			void runnerStartCommand(
				ctx({
					env: { HOME: join(home, 'second'), XDG_CONFIG_HOME: join(home, 'second', 'config') }
				})
			);
		}
		const result = await running;

		expect(await aliveOf(tree)).toEqual([]);
		expect(result.exitCode).toBe(exitCode);
	});
});

describe('the runs seam', () => {
	const welcome = Buffer.from(JSON.stringify({ type: 'welcome', name: 'workstation' }));
	const spawn = {
		type: 'spawn',
		run: 1,
		workspace: 'site',
		ticket: 'KS-12',
		agent: 'claude',
		token: 't'
	};
	const frame = (body: object) => Buffer.from(JSON.stringify(body));
	const refused: RunnerFrame = { type: 'refused', run: 1, code: 'no_free_slot' };

	function recordingRuns(endAll: () => Promise<void> = async () => {}) {
		const calls: unknown[] = [];
		const replies: Reply[] = [];
		const runs: AgentRuns = {
			spawn: (order, reply) => void (calls.push(order), replies.push(reply)),
			acp: (message) => void calls.push(message),
			end: (order) => void calls.push(order),
			endAll
		};
		return { runs, calls, replies };
	}

	async function connectedRunner(endAll?: () => Promise<void>) {
		writeConfig('http://127.0.0.1:3000');
		const network = fakeNetwork();
		const seam = recordingRuns(endAll);
		const running = runnerStartCommand(
			ctx({ createSocket: network.createSocket, runs: seam.runs })
		);
		const socket = network.sockets[0];
		socket.emit('open');
		await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
		socket.emit('message', welcome);
		return { ...seam, network, socket, running };
	}

	it('hands spawn, acp and end to the runs and sends their replies back', async () => {
		const { calls, replies, socket, running } = await connectedRunner();
		const acp = { type: 'acp', run: 1, message: { id: 1 } };

		for (const body of [spawn, acp, { type: 'end', run: 1 }]) socket.emit('message', frame(body));
		replies[0](refused);

		expect(calls).toEqual([spawn, acp, { type: 'end', run: 1 }]);
		expect(JSON.parse(socket.sent[1])).toEqual(refused);
		stop.abort();
		await running;
	});

	it('tells the runs how many bytes a reply has queued', async () => {
		const { replies, socket, running } = await connectedRunner();
		socket.emit('message', frame(spawn));

		const queued = replies[0]({ type: 'refused', run: 1, code: 'ä€' });

		expect(queued).toBe(Buffer.byteLength(socket.sent[1]));
		expect(queued).toBeGreaterThan(socket.sent[1].length);
		stop.abort();
		await running;
	});

	it.each([
		['a spawn without a token', { ...spawn, token: undefined }],
		['a spawn with an empty workspace', { ...spawn, workspace: '' }],
		['an ACP message that is no object', { type: 'acp', run: 1, message: [] }],
		['an end without a run', { type: 'end' }]
	])('rejects %s and takes nothing more from that connection', async (_label, body) => {
		const { calls, socket, running } = await connectedRunner();
		socket.close = () => ((socket.readyState = WebSocket.CLOSING), true);

		socket.emit('message', frame(body));
		socket.emit('message', frame(spawn));

		expect(calls).toEqual([]);
		expect(lines.filter((line) => line.includes('[frame_not_supported]'))).toHaveLength(1);
		stop.abort();
		await running;
	});

	it('starts nothing for a spawn that comes before the welcome', async () => {
		writeConfig('http://127.0.0.1:3000');
		const network = fakeNetwork();
		const seam = recordingRuns();
		const running = runnerStartCommand(
			ctx({ createSocket: network.createSocket, runs: seam.runs })
		);
		network.sockets[0].emit('message', frame(spawn));
		expect(seam.calls).toEqual([]);
		stop.abort();
		await running;
	});

	it('drops a reply to a run of an earlier connection', async () => {
		const { replies, socket, network, running } = await connectedRunner();
		socket.emit('message', frame(spawn));
		socket.emit('close', 1006, Buffer.alloc(0));
		await vi.waitFor(() => expect(network.sockets).toHaveLength(2), { timeout: 3_000 });

		replies[0](refused);

		expect(socket.sent).toHaveLength(1);
		expect(network.sockets[1].sent).toEqual([]);
		stop.abort();
		await running;
	});

	it('sends the hello only once endAll has resolved', async () => {
		writeConfig('http://127.0.0.1:3000');
		const network = fakeNetwork();
		const ending = Promise.withResolvers<void>();
		const seam = recordingRuns(() => ending.promise);
		const running = runnerStartCommand(
			ctx({ createSocket: network.createSocket, runs: seam.runs })
		);
		const socket = network.sockets[0];
		socket.emit('open');
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(socket.sent).toEqual([]);

		ending.resolve();

		await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
		stop.abort();
		await running;
	});

	it('drops the connection without a hello when the runs cannot be ended, logging no detail', async () => {
		writeConfig('http://127.0.0.1:3000');
		const network = fakeNetwork();
		const seam = recordingRuns(() => Promise.reject(new Error('token abc')));
		const running = runnerStartCommand(
			ctx({ createSocket: network.createSocket, runs: seam.runs })
		);
		const socket = network.sockets[0];
		socket.emit('open');

		await vi.waitFor(() => expect(socket.terminated).toBe(true));

		expect(socket.sent).toEqual([]);
		expect(lines.some((line) => line.startsWith('[end_runs_failed]'))).toBe(true);
		expect(everything(...lines)).not.toContain('token abc');
		stop.abort();
		await running;
	});

	it('ends with protocol_mismatch and the way out when studio wants a newer protocol', async () => {
		const { origin, pair } = await studio();
		writeConfig(origin, pair().credential);
		const createSocket = (url: string, headers: Record<string, string>) => {
			const socket = new WebSocket(url, { headers });
			const send = socket.send.bind(socket) as (data: string) => void;
			socket.send = ((data: string) =>
				send(JSON.stringify({ ...JSON.parse(data), protocol: 1 }))) as typeof socket.send;
			return socket;
		};

		const result = await runnerStartCommand(ctx({ createSocket }));

		expect(result.exitCode).toBe(1);
		expect(result.message).toMatch(/^\[protocol_mismatch\] .*Update studio/);
	});
});

describe('foreign code behind the runs seam', () => {
	const welcome = Buffer.from(JSON.stringify({ type: 'welcome', name: 'workstation' }));
	const frame = (body: object) => Buffer.from(JSON.stringify(body));
	const spawn = {
		type: 'spawn',
		run: 1,
		workspace: 'site',
		ticket: 'KS-12',
		agent: 'claude',
		token: 't'
	};
	const acp = { type: 'acp', run: 1, message: {} };
	const idle: AgentRuns = { spawn() {}, acp() {}, end() {}, endAll: async () => {} };

	function start(runs: Partial<AgentRuns>, extra: Pick<StartContext, 'agents' | 'processes'> = {}) {
		writeConfig('http://127.0.0.1:3000');
		const network = fakeNetwork();
		const running = runnerStartCommand(
			ctx({ createSocket: network.createSocket, runs: { ...idle, ...runs }, ...extra })
		);
		const socket = network.sockets[0];
		socket.emit('open');
		const sent = () => socket.sent.map((text) => JSON.parse(text));
		return { network, socket, running, sent };
	}

	async function connected(runs: Partial<AgentRuns>) {
		const machine = start(runs);
		await vi.waitFor(() => expect(machine.socket.sent).toHaveLength(1));
		machine.socket.emit('message', welcome);
		return machine;
	}

	const logged = () => everything(...lines);
	const boom = () => {
		throw new Error('secret token');
	};
	const reject = () => Promise.reject(new Error('secret token'));

	it.each([
		['throws', boom],
		['rejects', reject]
	])('refuses a run whose spawn %s, and ends it', async (_label, spawnHook) => {
		const ends: unknown[] = [];
		const m = await connected({ spawn: spawnHook, end: (order) => void ends.push(order) });

		m.socket.emit('message', frame(spawn));

		await vi.waitFor(() =>
			expect(m.sent()[1]).toEqual({ type: 'refused', run: 1, code: 'spawn_failed' })
		);
		expect(ends).toEqual([{ type: 'end', run: 1 }]);
		expect(logged()).toContain('[run_failed] Run 1');
		expect(logged()).not.toContain('secret');
		expect(m.socket.terminated).toBe(false);
		stop.abort();
		await m.running;
	});

	it.each([
		['throws', boom],
		['rejects', reject]
	])('ends only the run whose acp %s', async (_label, acpHook) => {
		const ends: unknown[] = [];
		const m = await connected({ acp: acpHook, end: (order) => void ends.push(order) });

		m.socket.emit('message', frame(acp));

		await vi.waitFor(() => expect(m.sent()[1]).toMatchObject({ type: 'ended', run: 1 }));
		expect(ends).toEqual([{ type: 'end', run: 1 }]);
		expect(logged()).not.toContain('secret');
		expect(m.socket.terminated).toBe(false);
		stop.abort();
		await m.running;
	});

	it.each([
		['spawn', spawn, 'refused'],
		['acp', acp, 'ended']
	])(
		'tells studio that a failed %s is over only once end has finished',
		async (hook, order, answer) => {
			const ending = Promise.withResolvers<void>();
			const end = vi.fn(() => ending.promise);
			const m = await connected({ [hook]: boom, end });

			m.socket.emit('message', frame(order));
			await vi.waitFor(() => expect(end).toHaveBeenCalled());
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(m.socket.sent).toHaveLength(1);
			ending.resolve();

			await vi.waitFor(() => expect(m.sent()[1]).toMatchObject({ type: answer, run: 1 }));
			stop.abort();
			await m.running;
		}
	);

	it('drops the connection without an answer when end fails after a failed spawn', async () => {
		const m = await connected({ spawn: boom, end: reject });
		// like ws, which reports the close only later: an answer would still find the socket in place
		m.socket.terminate = () => ((m.socket.terminated = true), undefined);

		m.socket.emit('message', frame(spawn));

		await vi.waitFor(() => expect(m.socket.terminated).toBe(true));
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(m.socket.sent).toHaveLength(1);
		stop.abort();
		await m.running;
	});

	it('drops the connection without an answer when end hangs after a failed spawn', async () => {
		const m = await connected({ spawn: boom, end: () => new Promise(() => {}) });
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

		m.socket.emit('message', frame(spawn));
		await vi.advanceTimersByTimeAsync(END_AGENTS_TIMEOUT_MS);

		expect(m.socket.terminated).toBe(true);
		expect(m.socket.sent).toHaveLength(1);
		expect(logged()).toContain('[end_agents_timeout]');
		stop.abort();
		await m.running;
	});

	it.each([
		['throws', boom],
		['rejects', reject]
	])('drops the connection, so that everything is ended, when end %s', async (_label, endHook) => {
		const m = await connected({ end: endHook });

		m.socket.emit('message', frame({ type: 'end', run: 1 }));

		await vi.waitFor(() => expect(m.socket.terminated).toBe(true));
		expect(logged()).toContain('[run_failed] Run 1');
		expect(logged()).not.toContain('secret');
		stop.abort();
		await m.running;
	});

	it('does not let a reply that cannot be sent throw back into the runs', async () => {
		let answer!: (frame: RunnerFrame) => void;
		const m = await connected({ spawn: (_order, reply) => void (answer = reply) });
		m.socket.emit('message', frame(spawn));
		const message: Record<string, unknown> = {};
		message.self = message;

		expect(() => answer({ type: 'acp', run: 1, message })).not.toThrow();

		await vi.waitFor(() => expect(logged()).toContain('[run_failed] Run 1'));
		stop.abort();
		await m.running;
	});

	it('logs that endAll throws synchronously, sends no hello and still stops', async () => {
		const m = start({ endAll: boom });

		await vi.waitFor(() => expect(m.socket.terminated).toBe(true));
		stop.abort();

		expect((await m.running).exitCode).toBe(0);
		expect(m.socket.sent).toEqual([]);
		expect(logged()).toContain('[end_runs_failed]');
		expect(logged()).not.toContain('secret');
	});

	it('gives a hanging endAll 5 s, well within the time studio waits for hello, then names the cause', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const m = start({ endAll: () => new Promise(() => {}) });
		const settle = () => new Promise((resolve) => setImmediate(resolve));

		await vi.advanceTimersByTimeAsync(END_AGENTS_TIMEOUT_MS - 1);
		expect(m.socket.terminated).toBe(false);
		await vi.advanceTimersByTimeAsync(1);

		expect(m.socket.terminated).toBe(true);
		expect(m.socket.sent).toEqual([]);
		expect(logged()).toContain('[end_agents_timeout]');
		expect(END_AGENTS_TIMEOUT_MS).toBeLessThan(HELLO_TIMEOUT_MS);
		stop.abort();
		await vi.advanceTimersByTimeAsync(END_AGENTS_TIMEOUT_MS);
		await settle();
		expect((await m.running).exitCode).toBe(0);
	});

	it.each([
		['the runner stops', () => stop.abort()],
		['the connection stays lost for 30 s', () => vi.advanceTimersByTime(DEAD_MAN_MS)]
	])('calls endAll when %s', async (_label, happen) => {
		let calls = 0;
		const m = await connected({ endAll: async () => void calls++ });
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		if (_label !== 'the runner stops') m.socket.emit('close', 1006, Buffer.alloc(0));
		const before = calls;

		happen();

		expect(calls).toBeGreaterThan(before);
		stop.abort();
		await m.running;
	});

	it('sends no hello after the connection it would greet is gone', async () => {
		const ending = Promise.withResolvers<void>();
		const m = start({ endAll: () => ending.promise });

		m.socket.emit('close', 1006, Buffer.alloc(0));
		ending.resolve();
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(m.socket.sent).toEqual([]);
		stop.abort();
		await m.running;
	});

	describe('a tree that may still live', () => {
		const survivor = (patch: Partial<TreeKill>): TreeKill => ({
			tree: [424242],
			sigkilled: [424242],
			left: [],
			degraded: false,
			...patch
		});

		const tableWith = (pid: number): ProcessTable =>
			new Map([[pid, { pid, ppid: 1, pgrp: pid, started: 'then' }]]);

		/** No real process is looked up or signalled: the PIDs here are made up. */
		const fakeProcesses = (end: () => Promise<TreeKill>) => ({
			killTree: vi.fn<Processes['killTree']>(end),
			processTable: vi.fn<Processes['processTable']>(async () => tableWith(process.pid))
		});

		const leftover = { pid: process.pid, ppid: 1, pgrp: process.pid, started: 'then' };

		async function reconnect(network: ReturnType<typeof fakeNetwork>) {
			await vi.waitFor(() => expect(network.sockets).toHaveLength(2), { timeout: 3_000 });
			network.sockets[1].emit('open');
			return network.sockets[1];
		}

		async function expectNoHello(agents: Map<number, string>, processes: Processes, code: string) {
			const m = start({}, { agents, processes });
			await vi.waitFor(() => expect(m.socket.terminated).toBe(true));
			expect(m.socket.sent).toEqual([]);
			expect(logged()).toContain(code);
			return m;
		}

		it('keeps the agent, names the cause and sends no hello when its tree cannot be killed', async () => {
			const refused = Object.assign(new Error('no ps'), { code: 'process_list_unreadable' });
			const processes = fakeProcesses(() => Promise.reject(refused));
			const agents = new Map([[424242, 'then']]);

			const m = await expectNoHello(
				agents,
				processes,
				'[agents_alive] Still running: process 424242.'
			);

			expect([...agents.keys()]).toEqual([424242]);
			expect(logged()).toContain(
				'[tree_kill_refused] Agent 424242 was not signalled (process_list_unreadable)'
			);
			stop.abort();
			await m.running;
		});

		it('tries the tree again 30 s after a refused kill while studio stays away', async () => {
			writeConfig('http://127.0.0.1:3000');
			vi.useFakeTimers();
			const processes = fakeProcesses(() => Promise.reject(new Error('refused')));
			const network = fakeNetwork();
			const running = runnerStartCommand(
				ctx({
					createSocket: network.createSocket,
					agents: new Map([[424242, 'then']]),
					processes
				})
			);
			const lose = () => network.sockets.at(-1)!.emit('close', 1006, Buffer.alloc(0));

			lose();
			await vi.advanceTimersByTimeAsync(DEAD_MAN_MS);
			expect(processes.killTree).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1_000);
			lose();
			await vi.advanceTimersByTimeAsync(DEAD_MAN_MS);

			expect(processes.killTree).toHaveBeenCalledTimes(2);
			processes.killTree.mockResolvedValue(survivor({}));
			stop.abort();
			await vi.advanceTimersByTimeAsync(END_AGENTS_TIMEOUT_MS);
			await running;
		});

		it('sends no hello while a process outlives SIGKILL, and connects once it is gone', async () => {
			const processes = fakeProcesses(async () => survivor({ left: [leftover] }));
			const m = await expectNoHello(
				new Map([[424242, 'then']]),
				processes,
				`process ${process.pid}.`
			);
			await vi.waitFor(() => expect(m.network.sockets).toHaveLength(2), { timeout: 3_000 });
			m.network.sockets[1].emit('open');
			await vi.waitFor(() => expect(m.network.sockets[1].terminated).toBe(true));
			expect(m.network.sockets[1].sent).toEqual([]);

			processes.processTable.mockResolvedValueOnce(new Map());
			await vi.waitFor(() => expect(m.network.sockets).toHaveLength(3), { timeout: 5_000 });
			m.network.sockets[2].emit('open');

			await vi.waitFor(() => expect(m.network.sockets[2].sent).toHaveLength(1));
			stop.abort();
			await m.running;
		});

		it('connects when the PID of a survivor belongs to another process by now', async () => {
			const processes = fakeProcesses(async () => survivor({ left: [leftover] }));
			const m = await expectNoHello(new Map([[424242, 'then']]), processes, 'agents_alive');
			processes.processTable.mockResolvedValue(
				new Map([[process.pid, { ...leftover, started: 'later' }]])
			);

			const again = await reconnect(m.network);

			await vi.waitFor(() => expect(again.sent).toHaveLength(1));
			stop.abort();
			await m.running;
		});

		it('sends no hello for a survivor while the process list cannot be read', async () => {
			const processes = fakeProcesses(async () => survivor({ left: [leftover] }));
			const m = await expectNoHello(new Map([[424242, 'then']]), processes, 'agents_alive');
			processes.processTable.mockResolvedValue(undefined);

			const again = await reconnect(m.network);

			await vi.waitFor(() => expect(again.terminated).toBe(true));
			expect(again.sent).toEqual([]);
			stop.abort();
			await m.running;
		});

		it('sends no hello again after a tree was ended without ps', async () => {
			const processes = fakeProcesses(async () => survivor({ degraded: true }));
			const m = await expectNoHello(new Map([[424242, 'then']]), processes, '[children_unknown]');
			await vi.waitFor(() => expect(m.network.sockets).toHaveLength(2), { timeout: 3_000 });

			m.network.sockets[1].emit('open');

			await vi.waitFor(() => expect(m.network.sockets[1].terminated).toBe(true));
			expect(m.network.sockets[1].sent).toEqual([]);
			expect(logged()).toContain('[tree_kill_degraded]');
			stop.abort();
			await m.running;
		});
	});
});

describe('checkPairing', () => {
	it('passes for a paired machine with a floor', () => {
		writeConfig('http://127.0.0.1:1');
		expect(checkPairing(ctx())).toBeUndefined();
	});

	it('refuses without a credential, with the code and the way out', () => {
		expect(checkPairing(ctx())?.message).toMatch(/^\[not_paired\] .*runner pair /);
	});

	it('refuses without runner.json', () => {
		writeConfig('http://127.0.0.1:1');
		rmSync(join(configDir, FLOOR_FILE));
		const result = checkPairing(ctx());
		expect(result?.exitCode).toBe(1);
		expect(result?.message).toMatch(/^\[runner_json_missing\] /);
	});
});

describe('the runner process', () => {
	/** Stands in for a runner that has ended while one of its hooks still holds the event loop. */
	const heldOpen = `
		export async function runnerStartCommand() {
			setInterval(() => {}, 1000);
			return { exitCode: 0, message: 'Runner stopped.' };
		}`;
	const swapRunner = `
		import { registerHooks } from 'node:module';
		registerHooks({
			load: (url, context, next) =>
				url.endsWith('/runner-start.ts')
					? { format: 'module', shortCircuit: true, source: ${JSON.stringify(heldOpen)} }
					: next(url, context)
		});`;

	it('exits although a hook that never settles holds the event loop', async () => {
		const child = spawnProcess(
			process.execPath,
			[
				'--import',
				`data:text/javascript,${encodeURIComponent(swapRunner)}`,
				'server.ts',
				'runner',
				'start'
			],
			{ cwd: fileURLToPath(new URL('../../../', import.meta.url)), stdio: 'pipe' }
		);
		let output = '';
		child.stdout.on('data', (data) => (output += data));
		const stuck = setTimeout(() => child.kill('SIGKILL'), 8_000);

		const code = await new Promise((resolve) => child.once('exit', resolve));
		clearTimeout(stuck);

		expect(output).toContain('Runner stopped.');
		expect(code).toBe(0);
	}, 15_000);
});
