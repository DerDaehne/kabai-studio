// The checkpoint of one run between studio and its coding agent. Neither side is trusted: studio may be taken over,
// the agent may misbehave. Every message is rebuilt from an allowlist, so the caller must send what this returns and
// never the line it received. This checks the protocol only; it is no sandbox for the agent process.
// Node builtins only: server.ts loads this file directly, without Vite.
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MAX_FRAME_BYTES, type AcpMessage, type RunnerAcpFrame } from '../runner-protocol.ts';

export type GateOptions = {
	run: number;
	/** The absolute, existing worktree folder of the run. */
	worktree: string;
	studioOrigin: string;
	token: string;
	maxFrameBytes?: number;
};

/**
 * What to send where, in this order. After a `failure` the run cannot go on: end this one run, keep the connection.
 */
export type Verdict = {
	toAgent: AcpMessage[];
	toStudio: RunnerAcpFrame[];
	failure?: 'acp_message_too_large' | 'acp_message_too_deep';
};

type Fields = Record<string, unknown>;
type Id = string | number;
type Envelope =
	| { kind: 'request'; id: Id; method: string; params: unknown }
	| { kind: 'notification'; method: string; params: unknown }
	| { kind: 'response'; id: Id; answer: { result: unknown } | { error: unknown } }
	| { kind: 'unusableId' };

const MAX_DEPTH = 64;
const MAX_ID_LENGTH = 128;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INVALID_REQUEST = -32600;
const TOKEN_MARKER = '[run token]';
/** A held-back rest of a text stream this long that still looks like the token is not let out. */
const TOKEN_HINT_LENGTH = 8;

const isObject = (value: unknown): value is Fields =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (value: unknown, key: string): unknown =>
	isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;

const isId = (id: unknown): id is Id =>
	Number.isSafeInteger(id) || (typeof id === 'string' && id.length <= MAX_ID_LENGTH);

/** `1` and `"1"` are different requests. */
const idKey = (id: Id) => `${typeof id}:${id}`;

// ---- shapes: what of a received value is taken over. Anything a shape does not name is not there afterwards.

type Shape = (value: unknown) => unknown;

const text: Shape = (value) => (typeof value === 'string' ? value : undefined);
const number: Shape = (value) => (typeof value === 'number' ? value : undefined);
const flag: Shape = (value) => (typeof value === 'boolean' ? value : undefined);

const list =
	(item: Shape): Shape =>
	(value) =>
		Array.isArray(value) ? value.map(item).filter((entry) => entry !== undefined) : undefined;

const record =
	(shapes: Record<string, Shape>) =>
	(value: unknown): Fields | undefined => {
		if (!isObject(value)) return undefined;
		const taken = Object.entries(shapes).map(([key, shape]) => [key, shape(own(value, key))]);
		return Object.fromEntries(taken.filter(([, entry]) => entry !== undefined));
	};

const variants =
	(tag: string, kinds: Record<string, Record<string, Shape>>): Shape =>
	(value) => {
		const kind = own(value, tag);
		if (typeof kind !== 'string' || !Object.hasOwn(kinds, kind)) return undefined;
		return { [tag]: kind, ...record(kinds[kind])(value) };
	};

/** Free-form JSON such as a tool's input: everything but `_meta` and `__proto__`. */
const json: Shape = (value) => {
	if (Array.isArray(value)) return value.map(json);
	if (!isObject(value)) return value;
	const kept = Object.entries(value).filter(([key]) => key !== '_meta' && key !== '__proto__');
	return Object.fromEntries(kept.map(([key, entry]) => [key, json(entry)]));
};

const content = variants('type', {
	text: { text },
	image: { data: text, mimeType: text, uri: text },
	audio: { data: text, mimeType: text },
	resource_link: {
		uri: text,
		name: text,
		title: text,
		description: text,
		mimeType: text,
		size: number
	},
	resource: { resource: record({ uri: text, mimeType: text, text, blob: text }) }
});

const toolCallFields: Record<string, Shape> = {
	toolCallId: text,
	title: text,
	kind: text,
	status: text,
	content: list(
		variants('type', {
			content: { content },
			diff: { path: text, oldText: text, newText: text },
			terminal: { terminalId: text }
		})
	),
	locations: list(record({ path: text, line: number })),
	rawInput: json,
	rawOutput: json
};

const chunk = { content, messageId: text };

const sessionUpdate = variants('sessionUpdate', {
	user_message_chunk: chunk,
	agent_message_chunk: chunk,
	agent_thought_chunk: chunk,
	tool_call: toolCallFields,
	tool_call_update: toolCallFields,
	plan: { entries: list(record({ content: text, priority: text, status: text })) },
	usage_update: { used: number, size: number, cost: record({ amount: number, currency: text }) },
	current_mode_update: { currentModeId: text },
	session_info_update: { title: text, updatedAt: text }
});

const permissionParams = record({
	sessionId: text,
	toolCall: record(toolCallFields),
	options: list(record({ optionId: text, name: text, kind: text }))
});

/** The requests studio may send, each with what of the agent's result goes back. */
const RESULTS: Record<string, Shape> = {
	initialize: record({
		protocolVersion: number,
		agentCapabilities: record({
			loadSession: flag,
			promptCapabilities: record({ image: flag, audio: flag, embeddedContext: flag }),
			mcpCapabilities: record({ http: flag, sse: flag })
		}),
		agentInfo: record({ name: text, title: text, version: text })
	}),
	'session/new': record({
		sessionId: text,
		modes: record({
			currentModeId: text,
			availableModes: list(record({ id: text, name: text, description: text }))
		})
	}),
	'session/prompt': record({
		stopReason: text,
		usage: record({
			totalTokens: number,
			inputTokens: number,
			outputTokens: number,
			thoughtTokens: number,
			cachedReadTokens: number,
			cachedWriteTokens: number
		})
	}),
	'session/set_mode': record({})
};

const agentError = record({ code: number, message: text });

// ---- envelope

function classify(message: unknown): Envelope | null {
	if (!isObject(message) || own(message, 'jsonrpc') !== '2.0') return null;
	const has = (key: string) => Object.hasOwn(message, key);
	const { id, method, params, result, error } = message;
	if (has('method')) {
		if (has('result') || has('error') || typeof method !== 'string') return null;
		if (!has('id')) return { kind: 'notification', method, params };
		return isId(id) ? { kind: 'request', id, method, params } : { kind: 'unusableId' };
	}
	if (!isId(id) || has('result') === has('error')) return null;
	return { kind: 'response', id, answer: has('result') ? { result } : { error } };
}

export function tooDeep(value: unknown): boolean {
	const open: [unknown, number][] = [[value, 1]];
	while (open.length > 0) {
		const [entry, depth] = open.pop()!;
		if (typeof entry !== 'object' || entry === null) continue;
		if (depth > MAX_DEPTH) return true;
		for (const child of Object.values(entry)) open.push([child, depth + 1]);
	}
	return false;
}

const reply = (id: Id | null, body: Fields): AcpMessage => ({ jsonrpc: '2.0', id, ...body });
const refusal = (id: Id | null, code: number, message: string) =>
	reply(id, { error: { code, message } });
// JSON-RPC: a request whose id cannot be used is answered under id null
const UNUSABLE_ID = refusal(null, INVALID_REQUEST, 'Request id not usable.');

// ---- what must not leave the machine

type Rule = { find: RegExp; put: string };

const literal = (needle: string) => needle.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/** The ways a path gets written: plain, as a file URL, percent-encoded, inside JSON. File URLs come first. */
function spellings(path: string): string[] {
	const forms = [
		path,
		JSON.stringify(path).slice(1, -1),
		path.replaceAll('/', '\\/'),
		pathToFileURL(path).pathname,
		encodeURI(path)
	];
	const all = [...forms.map((form) => `file://${form}`), ...forms];
	return [...new Set(all)];
}

// One pass is enough because nothing is replaced by nothing: what stands around a removed path cannot join up.
const replaceAll = (value: string, rules: Rule[]) =>
	rules.reduce((result, { find, put }) => result.replace(find, () => put), value);

export class Secrets {
	private readonly token: string;
	/** Rules that are right however the text goes on; the others need to see what follows. */
	private readonly certain: Rule[];
	private readonly all: Rule[];
	private readonly starts: string[];

	/** `worktrees` are the ways to name the one worktree folder. */
	constructor(token: string, worktreeNames: string[]) {
		// the longer name first: the shorter may be its end, as with a real path behind a link
		const worktrees = [...new Set(worktreeNames)].sort((a, b) => b.length - a.length);
		const rule = (needle: string, put: string, after = ''): Rule => ({
			find: new RegExp(literal(needle) + after, 'gu'),
			put
		});
		const inside = worktrees.flatMap((path) => spellings(`${path}/`));
		// not followed by more of a file name: `KS-1` is not the start of `KS-12` or `KS-1.bak`
		const notAName = '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}_-])';
		this.token = token;
		this.certain = [rule(token, TOKEN_MARKER), ...inside.map((needle) => rule(needle, './'))];
		this.all = [
			...this.certain,
			...worktrees.flatMap(spellings).map((needle) => rule(needle, '.', notAName)),
			...worktrees
				.map((path) => dirname(path))
				.filter((parent) => parent !== sep)
				.flatMap((parent) => spellings(`${parent}/`))
				.map((needle) => rule(needle, '../'))
		];
		// a dot after the folder may still turn out to begin `.bak`, so it is held back with the path
		const dotted = worktrees.flatMap(spellings).map((needle) => `${needle}.x`);
		this.starts = [token, ...inside, ...dotted];
	}

	/** Every string and every key of a value, without the token and the worktree path. */
	scrub(value: unknown): unknown {
		if (typeof value === 'string') return replaceAll(value, this.all);
		if (Array.isArray(value)) return value.map((entry) => this.scrub(entry));
		if (!isObject(value)) return value;
		return Object.fromEntries(
			Object.entries(value).map(([key, entry]) => [replaceAll(key, this.all), this.scrub(entry)])
		);
	}

	/** Splits a piece of streamed text before a rest that may be the start of a secret the next piece completes. */
	split(value: string): [string, string] {
		const done = replaceAll(value, this.certain);
		const cut = done.length - Math.max(...this.starts.map((start) => overlap(done, start)));
		return [done.slice(0, cut), done.slice(cut)];
	}

	/** The rest of a stream that ends here. */
	rest(held: string): string {
		return held.length >= TOKEN_HINT_LENGTH && this.token.startsWith(held) ? TOKEN_MARKER : held;
	}
}

/** The length of the longest end of `value` that begins `secret` without completing it. */
function overlap(value: string, secret: string): number {
	for (let length = Math.min(value.length, secret.length - 1); length > 0; length--)
		if (value.endsWith(secret.slice(0, length))) return length;
	return 0;
}

// ---- inWorktree

export const PATH_KEYS: readonly string[] = [
	'filepath',
	'filePath',
	'path',
	'file_path',
	'notebook_path'
];

const isWithin = (root: string, path: string) => path === root || path.startsWith(root + sep);
const namesGit = (path: string) => path.toLowerCase().split(sep).includes('.git');

/** Where a path leads; for a file that does not exist yet, where its nearest existing folder does. Null if unclear. */
function realTarget(path: string): string | null {
	let existing = path;
	try {
		// throws for every other reason than absence: too long, below a file, a NUL byte, no permission
		while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing);
		// throws for a link to nowhere, too: writing to it would create its target
		return realpathSync(existing);
	} catch {
		return null;
	}
}

function isInside(worktree: string, realWorktree: string, path: unknown): boolean {
	if (typeof path !== 'string' || path === '' || path.startsWith('~')) return false;
	// `..` after a link leads elsewhere than the text says; a URL is not the path it looks like here
	if (path.split(sep).includes('..') || /^[a-z][a-z0-9+.-]+:/i.test(path)) return false;
	const full = resolve(worktree, path);
	const real = realTarget(full);
	if (real === null || !isWithin(realWorktree, real)) return false;
	return !namesGit(relative(worktree, full)) && !namesGit(relative(realWorktree, real));
}

/** Every path a tool call names; null when it may touch paths it does not name. */
function namedPaths(toolCall: unknown): unknown[] | null {
	const rawInput = own(toolCall, 'rawInput');
	// a command can reach anything, whatever paths are listed next to it
	if (own(toolCall, 'kind') === 'execute' || own(rawInput, 'command') !== undefined) return null;
	const locations = own(toolCall, 'locations') ?? [];
	const diffs = own(toolCall, 'content') ?? [];
	if (!Array.isArray(locations) || !Array.isArray(diffs)) return null;
	const inInput = PATH_KEYS.map((key) => own(rawInput, key)).filter((path) => path !== undefined);
	return [
		...locations.map((location) => own(location, 'path')),
		...diffs.filter((entry) => own(entry, 'type') === 'diff').map((entry) => own(entry, 'path')),
		...inInput
	];
}

/** The error names no path: it may end up in a message to studio. */
function realFolder(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		throw new Error('the gate needs an existing worktree');
	}
}

// ---- the gate

type Stream = { key: string; sessionId: unknown; update: Fields; held: string };

class Gate {
	private readonly run: number;
	private readonly worktree: string;
	private readonly realWorktree: string;
	private readonly maxFrameBytes: number;
	private readonly mcpServer: Fields;
	private readonly secrets: Secrets;
	/** Studio's requests the agent has not answered: id key to method. */
	private readonly asked = new Map<string, string>();
	/** The agent's permission requests studio has not answered: id key to the options it may select. */
	private readonly permissions = new Map<string, Set<string>>();
	/** A run has one session; `id` is null until the agent has named it. */
	private session: { id: string | null; needsDefaultMode: boolean } | null = null;
	private stream: Stream | null = null;

	constructor({ run, worktree, studioOrigin, token, maxFrameBytes }: GateOptions) {
		if (!token) throw new Error('the gate needs the run token');
		this.run = run;
		this.worktree = resolve(worktree);
		this.realWorktree = realFolder(this.worktree);
		this.maxFrameBytes = maxFrameBytes ?? MAX_FRAME_BYTES;
		this.mcpServer = {
			type: 'http',
			name: 'studio',
			url: new URL('/mcp', studioOrigin).href,
			headers: [{ name: 'Authorization', value: `Bearer ${token}` }]
		};
		this.secrets = new Secrets(token, [this.worktree, this.realWorktree]);
	}

	// ---- studio to agent

	fromStudio(message: unknown): Verdict {
		const verdict: Verdict = { toAgent: [], toStudio: [] };
		const envelope = classify(message);
		if (envelope?.kind === 'unusableId') {
			this.send(verdict, UNUSABLE_ID);
			return verdict;
		}
		if (tooDeep(message)) {
			if (envelope?.kind === 'request')
				this.send(verdict, refusal(envelope.id, INVALID_REQUEST, 'Message nested too deeply.'));
			return verdict;
		}
		if (envelope?.kind === 'response') this.answerAgent(verdict, envelope);
		else if (envelope?.kind === 'request') this.askAgent(verdict, envelope);
		else if (envelope?.method === 'session/cancel') this.cancel(verdict, envelope.params);
		return verdict;
	}

	private cancel(verdict: Verdict, params: unknown) {
		const sessionId = own(params, 'sessionId');
		if (typeof sessionId !== 'string') return;
		verdict.toAgent.push({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
	}

	private askAgent(verdict: Verdict, { id, method, params }: Envelope & { kind: 'request' }) {
		const refuse = (code: number, why: string) => this.send(verdict, refusal(id, code, why));
		if (!Object.hasOwn(RESULTS, method)) return refuse(METHOD_NOT_FOUND, 'Method not allowed.');
		if (this.asked.has(idKey(id))) return refuse(INVALID_REQUEST, 'Request id is still open.');
		const unfit = this.outOfOrder(method, params);
		if (unfit) return refuse(INVALID_REQUEST, unfit);
		const rebuilt = this.paramsFor(method, params);
		if (!rebuilt) return refuse(INVALID_PARAMS, 'Parameters not allowed.');
		this.asked.set(idKey(id), method);
		if (method === 'session/new') this.session = { id: null, needsDefaultMode: false };
		verdict.toAgent.push({ jsonrpc: '2.0', id, method, params: rebuilt });
	}

	/** Why a request cannot come now, or null. */
	private outOfOrder(method: string, params: unknown): string | null {
		if (method === 'session/new') return this.session ? 'A run has one session.' : null;
		if (method !== 'session/prompt' && method !== 'session/set_mode') return null;
		if (!this.session?.id || own(params, 'sessionId') !== this.session.id)
			return 'Unknown session.';
		if (method === 'session/prompt' && this.session.needsDefaultMode)
			return 'Set the session mode "default" before the prompt.';
		return null;
	}

	/** Null when studio's parameters are not acceptable. */
	private paramsFor(method: string, params: unknown): Fields | null {
		if (method === 'initialize') return { protocolVersion: 1, clientCapabilities: {} };
		if (method === 'session/new') return this.newSession();
		const sessionId = own(params, 'sessionId');
		if (typeof sessionId !== 'string') return null;
		if (method === 'session/set_mode')
			return own(params, 'modeId') === 'default' ? { sessionId, modeId: 'default' } : null;
		const prompt = own(params, 'prompt');
		if (!Array.isArray(prompt) || prompt.length === 0) return null;
		// text only: a link or an embedded resource would have the agent read what studio names
		const isText = (block: unknown) =>
			own(block, 'type') === 'text' && typeof own(block, 'text') === 'string';
		if (!prompt.every(isText)) return null;
		return {
			sessionId,
			prompt: prompt.map((block) => ({ type: 'text', text: own(block, 'text') }))
		};
	}

	private newSession(): Fields {
		const options = { settingSources: [], allowDangerouslySkipPermissions: false };
		return {
			cwd: this.worktree,
			mcpServers: [this.mcpServer],
			_meta: { claudeCode: { options } }
		};
	}

	private answerAgent(verdict: Verdict, { id, answer }: Envelope & { kind: 'response' }) {
		const offered = this.permissions.get(idKey(id));
		if (!offered) return;
		this.permissions.delete(idKey(id));
		if ('error' in answer) {
			const error = agentError(answer.error) ?? {};
			verdict.toAgent.push(reply(id, { error }));
			return;
		}
		const outcome = own(answer.result, 'outcome');
		const optionId = own(outcome, 'optionId');
		const selected =
			own(outcome, 'outcome') === 'selected' &&
			typeof optionId === 'string' &&
			offered.has(optionId);
		// anything else unblocks the agent without allowing
		const chosen = selected ? { outcome: 'selected', optionId } : { outcome: 'cancelled' };
		verdict.toAgent.push(reply(id, { result: { outcome: chosen } }));
	}

	// ---- agent to studio

	fromAgent(message: unknown): Verdict {
		const verdict: Verdict = { toAgent: [], toStudio: [] };
		if (tooDeep(message)) return { ...verdict, failure: 'acp_message_too_deep' };
		const envelope = classify(message);
		if (envelope?.kind === 'response') this.answerStudio(verdict, envelope);
		else if (envelope?.kind === 'request') this.askStudio(verdict, envelope);
		else if (envelope?.kind === 'unusableId') verdict.toAgent.push(UNUSABLE_ID);
		else if (envelope?.method === 'session/update') this.update(verdict, envelope.params);
		return verdict;
	}

	/** To be called when the agent process is gone: what a stream still holds back. Harmless to repeat. */
	agentEnded(): Verdict {
		const verdict: Verdict = { toAgent: [], toStudio: [] };
		this.flush(verdict);
		return verdict;
	}

	private answerStudio(verdict: Verdict, { id, answer }: Envelope & { kind: 'response' }) {
		const method = this.asked.get(idKey(id));
		if (method === undefined) return;
		this.asked.delete(idKey(id));
		this.flush(verdict);
		if ('error' in answer) {
			if (method === 'session/new') this.session = null;
			return this.send(verdict, reply(id, { error: agentError(answer.error) ?? {} }));
		}
		const result = RESULTS[method](answer.result) ?? {};
		this.followSession(method, result);
		this.send(verdict, reply(id, { result }));
	}

	/** An agent may start in the mode the user's own settings name; no prompt runs before it is `default`. */
	private followSession(method: string, result: unknown) {
		if (method === 'session/set_mode') this.session!.needsDefaultMode = false;
		if (method !== 'session/new') return;
		const id = own(result, 'sessionId');
		const mode = own(own(result, 'modes'), 'currentModeId');
		this.session = {
			id: typeof id === 'string' ? id : null,
			needsDefaultMode: mode !== undefined && mode !== 'default'
		};
	}

	private askStudio(verdict: Verdict, { id, method, params }: Envelope & { kind: 'request' }) {
		const refuse = (code: number, why: string) => verdict.toAgent.push(refusal(id, code, why));
		if (method !== 'session/request_permission')
			return refuse(METHOD_NOT_FOUND, 'Method not available on this client.');
		// an id that had to be rewritten could not be matched with its answer
		if (this.permissions.has(idKey(id)) || this.secrets.scrub(id) !== id)
			return refuse(INVALID_REQUEST, 'Request id not usable.');
		const rebuilt = permissionParams(params);
		if (!rebuilt) return refuse(INVALID_PARAMS, 'Parameters not allowed.');
		const paths = namedPaths(own(params, 'toolCall'));
		const inWorktree =
			paths !== null &&
			paths.length > 0 &&
			paths.every((path) => isInside(this.worktree, this.realWorktree, path));
		this.permissions.set(idKey(id), this.selectable(rebuilt));
		this.flush(verdict);
		this.send(verdict, { jsonrpc: '2.0', id, method, params: rebuilt }, inWorktree);
	}

	/** Never `allow_always`: it outlives the question and can widen what the agent does unasked, up to another mode. */
	private selectable(params: Fields): Set<string> {
		const options = (params.options ?? []) as Fields[];
		const narrow = options.filter(({ kind }) =>
			['allow_once', 'reject_once', 'reject_always'].includes(kind as string)
		);
		const ids = narrow.map(({ optionId }) => optionId);
		return new Set(ids.filter((id): id is string => typeof id === 'string'));
	}

	private update(verdict: Verdict, params: unknown) {
		const sessionId = own(params, 'sessionId');
		const update = sessionUpdate(own(params, 'update')) as Fields | undefined;
		if (typeof sessionId !== 'string' || !update) return;
		const piece = own(update.content, 'text');
		if (String(update.sessionUpdate).endsWith('_chunk') && typeof piece === 'string')
			return this.streamText(verdict, sessionId, update, piece);
		// usage carries no text, so it does not end the sentence a chunk stream is in
		if (update.sessionUpdate !== 'usage_update') this.flush(verdict);
		this.sendUpdate(verdict, sessionId, update);
	}

	// A secret can arrive in pieces of a few characters, which only studio would put together again.
	private streamText(verdict: Verdict, sessionId: string, update: Fields, piece: string) {
		const key = JSON.stringify([sessionId, update.sessionUpdate, update.messageId]);
		if (this.stream?.key !== key) this.flush(verdict);
		const [out, held] = this.secrets.split((this.stream?.held ?? '') + piece);
		this.stream = held ? { key, sessionId, update, held } : null;
		if (out) this.sendUpdate(verdict, sessionId, withText(update, out));
	}

	private flush(verdict: Verdict) {
		if (!this.stream) return;
		const { sessionId, update, held } = this.stream;
		this.stream = null;
		this.sendUpdate(verdict, sessionId, withText(update, this.secrets.rest(held)));
	}

	private sendUpdate(verdict: Verdict, sessionId: unknown, update: Fields) {
		const message = { jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } };
		if (this.fits(this.frame(message))) return this.send(verdict, message);
		const { content: _content, rawOutput: _rawOutput, ...rest } = update;
		const params = { sessionId, update: { ...rest, truncated: true } };
		this.send(verdict, { ...message, params });
	}

	// ---- what goes to studio

	/** The frame as it goes on the wire: the only way out, so nothing leaves unscrubbed or too large. */
	private frame(message: AcpMessage, inWorktree?: boolean): RunnerAcpFrame {
		const clean = this.secrets.scrub(message) as AcpMessage;
		return {
			type: 'acp',
			run: this.run,
			message: clean,
			...(inWorktree === undefined ? {} : { inWorktree })
		};
	}

	private fits(frame: RunnerAcpFrame): boolean {
		return Buffer.byteLength(JSON.stringify(frame)) <= this.maxFrameBytes;
	}

	private send(verdict: Verdict, message: AcpMessage, inWorktree?: boolean) {
		const frame = this.frame(message, inWorktree);
		if (this.fits(frame)) verdict.toStudio.push(frame);
		else verdict.failure = 'acp_message_too_large';
	}
}

const withText = (update: Fields, value: string): Fields => ({
	...update,
	content: { type: 'text', text: value }
});

export type AcpGate = Pick<Gate, 'fromStudio' | 'fromAgent' | 'agentEnded'>;

/** The gate of one run; it remembers the open requests of both sides. */
export const createAcpGate = (options: GateOptions): AcpGate => new Gate(options);
