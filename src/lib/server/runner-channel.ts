// The server end of the runner channel: a WebSocket on /runner that only a paired machine may open. adapter-node's
// handler never sees an upgrade request, so this runs from a 'server.on("upgrade")' hook that server.ts attaches.
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { isLoopbackHost } from './auth';
import { runnerByCredential } from './domain/runners';
import { isMachineKey, MACHINE_KEY_MAX } from './domain/runs';
import { publish } from './events';
import {
	ConnectionRuns,
	disconnected,
	type MachineRun,
	type RunHooks
} from './runner-channel-runs';
import {
	CLOSE,
	DEAD_AFTER_MS,
	MAX_FRAME_BYTES,
	PROTOCOL_VERSION,
	RUNNER_PATH,
	errorKind,
	guarded,
	parseRunnerFrame,
	type ServerFrame,
	type SpawnOrder
} from './runner-protocol';

export const PING_INTERVAL_MS = 10_000;
export const HELLO_TIMEOUT_MS = 10_000;
export const REVOKE_GRACE_MS = 1_000;
const MAX_KEYS = 200;

export type ConnectedRunner = {
	connectedAt: number;
	slots: number;
	workspaces: string[];
	agents: string[];
	version: string;
};

export type RunnerChannel = {
	handleUpgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
	connected: () => ReadonlyMap<string, ConnectedRunner>;
	/** Starts a run on a connected machine; throws `runner_disconnected` when it is not connected. */
	openRun: (machine: string, spawn: SpawnOrder, hooks: RunHooks) => MachineRun;
	/** Closes the open socket of a runner whose credential was just revoked. */
	revoke: (name: string) => void;
	close: () => void;
};

type Hello = Omit<ConnectedRunner, 'connectedAt'> & { protocol: number };

const refuse = (socket: Duplex, status: 401 | 403 | 404, code: string) => {
	const body = JSON.stringify({ code });
	// A client that never closes its half would otherwise hold the descriptor for good (as ws's own abortHandshake does).
	socket.once('finish', socket.destroy);
	socket.end(
		`HTTP/1.1 ${status} ${status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Not Found'}\r\n` +
			`content-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\n` +
			`cache-control: no-store\r\nconnection: close\r\n\r\n${body}`
	);
};

const bearer = (request: IncomingMessage): string | null => {
	const match = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '');
	return match ? match[1] : null;
};

/**
 * The machine's input is cleaned here and nowhere later: a key with control or bidi characters is left out, and a key
 * reported twice counts once, because the pages list machine keys as unique.
 */
const keyList = (value: unknown): string[] | null =>
	Array.isArray(value) &&
	value.length <= MAX_KEYS &&
	value.every((key) => typeof key === 'string' && key.length > 0 && key.length <= MACHINE_KEY_MAX)
		? [...new Set((value as string[]).filter(isMachineKey))]
		: null;

/** Null unless the frame is a well-formed `hello`; only keys, numbers and the version are ever accepted. */
function parseHello(data: string): Hello | null {
	let frame: Record<string, unknown>;
	try {
		frame = JSON.parse(data);
	} catch {
		return null;
	}
	const { type, protocol, version, slots, workspaces, agents } = frame ?? {};
	const workspaceKeys = keyList(workspaces);
	const agentKeys = keyList(agents);
	if (
		type !== 'hello' ||
		typeof protocol !== 'number' ||
		typeof version !== 'string' ||
		version.length > MACHINE_KEY_MAX ||
		!Number.isInteger(slots) ||
		(slots as number) < 1 ||
		!workspaceKeys ||
		!agentKeys
	)
		return null;
	return {
		protocol,
		version,
		slots: slots as number,
		workspaces: workspaceKeys,
		agents: agentKeys
	};
}

/** Pings the peer and drops it after `DEAD_AFTER_MS` of silence. */
function keepAlive(socket: WebSocket) {
	let lastHeard = Date.now();
	const pinger = setInterval(() => {
		if (Date.now() - lastHeard >= DEAD_AFTER_MS) return socket.terminate();
		socket.ping();
	}, PING_INTERVAL_MS);
	return { heard: () => (lastHeard = Date.now()), stopPinging: () => clearInterval(pinger) };
}

/** Whatever a socket event reaches, a bus listener included, costs at most this connection. */
const dropOnFailure = (socket: WebSocket, name: string) => (action: () => void) =>
	guarded(action, (err) => {
		console.error(`runner channel: connection of ${name} dropped (${errorKind(err)})`);
		socket.terminate();
	});

class Channel implements RunnerChannel {
	private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
	private readonly runners = new Map<string, ConnectedRunner>();
	private readonly sockets = new Map<string, WebSocket>();
	/** The runs opened on the registered socket of each machine. */
	private readonly runs = new Map<string, ConnectionRuns>();
	/** The runs of the last lost connection of each machine, to be rejected once the machine is back. */
	private readonly lost = new Map<string, ConnectionRuns>();
	/** Every socket past the upgrade, registered or not, with the machine it belongs to. */
	private readonly open = new Map<WebSocket, string>();
	private readonly db: DatabaseSync;
	private readonly origin: () => string | undefined;

	constructor(db: DatabaseSync, origin: () => string | undefined) {
		this.db = db;
		this.origin = origin;
	}

	connected = () => this.runners;

	openRun = (machine: string, spawn: SpawnOrder, hooks: RunHooks): MachineRun => {
		const runs = this.runs.get(machine);
		if (!runs) throw disconnected(machine);
		return runs.open(spawn, hooks);
	};

	// An arrow property, because it is handed to server.on('upgrade') detached from this object.
	handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
		socket.on('error', () => socket.destroy());
		try {
			this.authorize(request, socket, head);
		} catch (err) {
			console.error('runner channel: upgrade failed', err);
			socket.destroy();
		}
	};

	private authorize(request: IncomingMessage, socket: Duplex, head: Buffer) {
		// URL.parse answers null for targets like "//a:99999" where new URL would throw out of the listener.
		if (URL.parse(request.url ?? '/', 'http://studio')?.pathname !== RUNNER_PATH)
			return refuse(socket, 404, 'not_found');
		// A browser always sends Origin on a WebSocket; the runner is no browser, so any Origin is a page after the credential.
		if ('origin' in request.headers) return refuse(socket, 403, 'browser_origin_forbidden');
		if (this.plainRemote()) return refuse(socket, 403, 'insecure_transport');
		const credential = bearer(request);
		const runner = credential === null ? null : runnerByCredential(this.db, credential);
		if (runner === null) return refuse(socket, 401, 'credential_rejected');
		this.wss.handleUpgrade(request, socket, head, (ws) => this.admit(ws, runner));
	}

	// Does not wait for the peer's close handshake: the machine leaves the register now, the socket a moment later.
	revoke(name: string) {
		for (const [socket, owner] of this.open) {
			if (owner !== name) continue;
			this.open.delete(socket);
			this.unregister(socket, name);
			socket.close(CLOSE.revoked, 'credential_revoked');
			setTimeout(() => socket.terminate(), REVOKE_GRACE_MS).unref();
		}
	}

	// The machines leave the register now, while the database is still open: a terminated socket reports its close later.
	close() {
		for (const [socket, name] of this.open) {
			this.open.delete(socket);
			this.unregister(socket, name);
			socket.terminate();
		}
		this.wss.close();
	}

	// The credential never travels in clear text to a remote studio; ORIGIN is what the operator says studio is.
	private plainRemote() {
		const url = URL.parse(this.origin() ?? '');
		return url !== null && url.protocol === 'http:' && !isLoopbackHost(url.hostname);
	}

	// Runs inside socket events, where a throw would take the whole server down; a missed stamp only shows a stale time.
	private touchLastSeen(name: string) {
		try {
			this.db.prepare("UPDATE runners SET last_seen_at = datetime('now') WHERE name = ?").run(name);
		} catch (err) {
			console.error('runner channel: could not store last seen', err);
		}
	}

	private admit(socket: WebSocket, { id, name }: { id: number; name: string }) {
		this.open.set(socket, name);
		const { heard, stopPinging } = keepAlive(socket);
		const helloTimer = setTimeout(
			() => socket.close(CLOSE.badFrame, 'hello_timeout'),
			HELLO_TIMEOUT_MS
		);
		let greeted = false;

		socket.on('pong', heard);
		const safely = dropOnFailure(socket, name);
		const onMessage = (data: RawData, isBinary: boolean) => {
			heard();
			// ws still delivers what was already on the way after this end asked to close
			if (socket.readyState !== WebSocket.OPEN) return;
			const text = isBinary ? '' : data.toString();
			if (greeted) return this.receive(socket, name, text);
			const hello = parseHello(text);
			if (hello === null) return socket.close(CLOSE.badFrame, 'frame_not_supported');
			if (hello.protocol !== PROTOCOL_VERSION)
				return socket.close(CLOSE.badProtocol, `protocol_${PROTOCOL_VERSION}_required`);
			if (!this.stillPaired(id)) return socket.close(CLOSE.revoked, 'credential_revoked');
			greeted = true;
			clearTimeout(helloTimer);
			this.register(socket, name, hello);
		};
		socket.on('message', (data, isBinary) => safely(() => onMessage(data, isBinary)));
		socket.on('close', () => {
			clearTimeout(helloTimer);
			stopPinging();
			this.open.delete(socket);
			safely(() => this.unregister(socket, name));
		});
		socket.on('error', () => socket.terminate());
	}

	// Only the registered socket reaches runs, and only those opened on it: never those of another machine.
	private receive(socket: WebSocket, name: string, text: string) {
		const frame = parseRunnerFrame(text);
		if (frame === null) return socket.close(CLOSE.badFrame, 'frame_not_supported');
		if (this.sockets.get(name) === socket) this.runs.get(name)?.receive(frame);
	}

	// Runs inside a socket event, where a throw would take the whole server down; an unreadable row counts as not paired.
	private stillPaired(id: number) {
		try {
			return this.db.prepare('SELECT 1 FROM runners WHERE id = ?').get(id) !== undefined;
		} catch (err) {
			console.error('runner channel: could not check the pairing', err);
			return false;
		}
	}

	private register(socket: WebSocket, name: string, hello: Hello) {
		this.sockets.get(name)?.close(CLOSE.replaced, 'replaced');
		this.loseRuns(name);
		this.sockets.set(name, socket);
		const send = (frame: ServerFrame) => socket.send(JSON.stringify(frame));
		this.runs.set(name, new ConnectionRuns(name, send));
		const { protocol: _protocol, ...summary } = hello;
		this.runners.set(name, { connectedAt: Date.now(), ...summary });
		this.touchLastSeen(name);
		publish({ type: 'machine.connected', actor: { kind: 'system' }, name });
		// only now: the listeners above have ended these runs, so their executors' rejections change nothing
		this.lost.get(name)?.fail();
		this.lost.delete(name);
		socket.send(JSON.stringify({ type: 'welcome', name }));
	}

	private unregister(socket: WebSocket, name: string) {
		if (this.sockets.get(name) !== socket) return;
		this.sockets.delete(name);
		this.runners.delete(name);
		this.loseRuns(name);
		this.touchLastSeen(name);
		publish({ type: 'machine.disconnected', actor: { kind: 'system' }, name });
	}

	private loseRuns(name: string) {
		const runs = this.runs.get(name);
		if (!runs) return;
		this.runs.delete(name);
		runs.lose();
		this.lost.set(name, runs);
	}
}

export const createRunnerChannel = (
	db: DatabaseSync,
	{ origin = () => process.env.ORIGIN }: { origin?: () => string | undefined } = {}
): RunnerChannel => new Channel(db, origin);

let installed: RunnerChannel | null = null;
const none: RunnerChannel = {
	handleUpgrade: (_request, socket) => refuse(socket, 404, 'not_found'),
	connected: () => new Map(),
	openRun: (machine) => {
		throw disconnected(machine);
	},
	revoke: () => {},
	close: () => {}
};

/** Called once by the init hook; server.ts attaches the handler to the HTTP server after the bundle has loaded. */
export const installRunnerChannel = (db: DatabaseSync): RunnerChannel => {
	installed?.close();
	return (installed = createRunnerChannel(db));
};

/** The installed channel, or an empty one where none runs (vite dev, tests). */
export const runnerChannel = (): RunnerChannel => installed ?? none;
