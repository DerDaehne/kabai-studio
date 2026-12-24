// Translates what a coding agent reports over ACP into run events and live phases, shaped like `builtin`'s. The agent
// is a program studio does not control: every field may be missing or of another type, updates repeat and overtake.
import type {
	ContentBlock,
	SessionUpdate,
	ToolCallUpdate,
	ToolKind
} from '@agentclientprotocol/sdk';
// only the unstable schema knows the token usage of a turn
import type { PromptResponse } from '@agentclientprotocol/sdk/unstable';
import { createHash } from 'node:crypto';
import type { ToolCall } from '../agents/trace';
import type { Usage } from '../domain/runs';
import { tooDeep } from '../machine/acp-gate';
import { UNPRINTABLE } from '../runner-protocol';
import { mask } from '../secrets';
import { pathsOf } from './acp-approval';
import type { ApprovalRequest, ExecutorFacts, ExecutorIo } from './contract';
import { messageEvent, reasoningEvent, toolCallEvent, toolResultEvent } from './step-events';

export type AcpIo = Pick<ExecutorIo, 'emit' | 'phase'>;
export type TurnFacts = Pick<ExecutorFacts, 'lastMessage' | 'usage'>;

/** How much of a step's text or thought is kept; of a longer one, the end. */
export const TEXT_LIMIT = 100_000;
const TOO_LARGE = '[output too large to transfer]';
// studio adds the counts of many runs up in SQLite, and a sum past 2^53 cannot be read back
const MAX_TOKENS = 1e12;
// keys that the run end and the runner write themselves
const RESERVED_KEYS = new Set(['handoff', 'model_loading', 'result']);
const STUDIO_TOOL = /^(?:mcp__studio__|studio_)(\w{1,64})$/;
const MAX_CALL_ID = 128;
// the only kinds that may name a tool: any other word could pose as a studio tool
const TOOL_KINDS: ReadonlySet<string> = new Set<ToolKind>([
	'read',
	'edit',
	'delete',
	'move',
	'search',
	'execute',
	'think',
	'fetch',
	'switch_mode',
	'other'
]);

// what the policy judges a call by, however the agent reports it later; `switch_mode` and unknown kinds weigh most
const NEVER_ALLOWED: ReadonlySet<string> = new Set(['switch_mode', 'move']);
const CHANGING: ReadonlySet<string> = new Set(['edit', 'delete']);

type Spoken = { text: string; reasoning: string };
type Step = Spoken & {
	number: number;
	reasoningChars: number;
	recorded: boolean;
	hasCall: boolean;
};
/** What the updates of one call have said so far. */
type CallFields = {
	title?: string;
	studioTool?: string;
	kind?: string;
	input?: unknown;
	content?: unknown[];
	rawOutput?: unknown;
	/** The gate on the machine dropped output that did not fit into a frame. */
	truncated?: boolean;
};
/** What a question about a call is judged by, also after the call has finished. */
type Judged = {
	/** Once reported as changing files; a diff counts as that. */
	changingKind?: string;
	/** Once reported as a kind that is never allowed. */
	barredKind?: string;
	/** Every path an update named. */
	reported: Set<unknown>;
	/** The paths of the last question that named any. */
	asked: unknown[];
};
type Call = CallFields & {
	key: string;
	step: number;
	spoken: Spoken;
	/** Set once the `tool_call` event is written. */
	written?: ToolCall;
};

/** The translation of one prompt turn. */
export function acpEvents(io: AcpIo) {
	const turn = new Turn(io);
	return {
		/** Takes the `update` of a `session/update` notification; kinds the trace does not show are ignored. */
		update: (update: SessionUpdate) => turn.update(update),
		/**
		 * Writes the call a permission request is about, before `io.approval` writes the request, and returns what to pass
		 * to it: the call as asked for now, under a key of its own per request; undefined when the request names no call.
		 * `confirmed` are the paths of this request that the machine found inside the worktree.
		 */
		permission: (toolCall: ToolCallUpdate, confirmed?: readonly unknown[]) =>
			turn.permission(toolCall, confirmed),
		/**
		 * Writes what the last step still holds; `response` is missing when the agent gave none. Not for a cancelled run:
		 * `emit` throws then.
		 */
		end: (response?: PromptResponse) => turn.end(response)
	};
}

class Turn {
	readonly #io: AcpIo;
	/** The calls still running; of a finished one only its key stays, so that its input and output are freed. */
	readonly #calls = new Map<string, Call>();
	readonly #finished = new Set<string>();
	readonly #judged = new Map<string, Judged>();
	/** Permission requests per call; the runner stores each under a key of its own. */
	readonly #questions = new Map<string, number>();
	#step = openStep(1);
	#lastMessage?: string;
	#cost?: number;

	constructor(io: AcpIo) {
		this.#io = io;
	}

	update(update: SessionUpdate) {
		if (tooDeep(update)) return;
		switch (update?.sessionUpdate) {
			case 'agent_thought_chunk':
				return this.#chunk('reasoning', update.content);
			case 'agent_message_chunk':
				return this.#chunk('text', update.content);
			case 'tool_call':
			case 'tool_call_update':
				return this.#toolCall(update);
			case 'usage_update':
				if (update.cost?.currency === 'USD')
					this.#cost = reported(update.cost.amount) ?? this.#cost;
		}
	}

	permission(
		toolCall: ToolCallUpdate,
		confirmed: readonly unknown[] = []
	): ApprovalRequest | undefined {
		// a request's content and output explain the question; they are not output of the tool
		const asked = tooDeep(toolCall)
			? undefined
			: { ...toolCall, content: undefined, rawOutput: undefined };
		const key = asked && keyOf(asked);
		if (!key) return undefined;
		const call = this.#runningCall(key);
		// nothing of a finished call carries over to a new question about it
		const now: CallFields = call ?? {};
		merge(now, asked);
		const judged = this.#judgedBy(key);
		// `asked` has no content, but a diff in the question is a change all the same
		noteStrictKind(judged, toolCall.kind, toolCall.content);
		const paths = pathsOf(toolCall);
		// a question without paths is about the files of the one before
		if (paths.length > 0) judged.asked = paths;
		// the worktree itself: agents name it before they know the folder of a command
		const elsewhere = [...judged.reported].filter((path) => path !== '.');
		const named = [...elsewhere, ...judged.asked];
		if (call) this.#writeCall(call);
		const question = (this.#questions.get(key) ?? 0) + 1;
		this.#questions.set(key, question);
		return {
			// `eventKey` never ends a key like this
			key: question === 1 ? key : `${key}%r${question}`,
			kind: now.kind ?? 'other',
			judgedKind: judged.barredKind ?? judged.changingKind,
			...(named.some((path) => !confirmed.includes(path)) && { namesUnconfirmed: true }),
			title: printable(now.title ?? ''),
			input: asked.rawInput ?? now.input ?? {}
		};
	}

	end(response?: PromptResponse): TurnFacts {
		const { reasoning, text, hasCall } = this.#step;
		if (reasoning || text || hasCall) this.#closeStep();
		const usage = usageOf(response?.usage, this.#cost);
		return {
			...(this.#lastMessage && { lastMessage: this.#lastMessage }),
			...(usage && { usage })
		};
	}

	#chunk(part: keyof Spoken, content: ContentBlock) {
		const piece: unknown = content?.type === 'text' ? content.text : undefined;
		if (typeof piece !== 'string' || !piece) return;
		// text or thought after a tool call starts the next step; blank text does not
		if (this.#step.hasCall) {
			if (!piece.trim()) return;
			this.#closeStep();
		}
		const step = this.#step;
		step[part] = keptEnd(step[part] + piece);
		if (part === 'reasoning') step.reasoningChars += piece.length;
		const name = part === 'reasoning' ? 'thinking' : 'writing';
		this.#io.phase({ name, step: step.number, text: step[part] });
	}

	#toolCall(update: ToolCallUpdate) {
		const key = keyOf(update);
		if (!key) return;
		this.#noteReported(key, update);
		const call = this.#runningCall(key);
		if (!call) return;
		merge(call, update);
		if (update.status === 'completed' || update.status === 'failed')
			return this.#writeResult(call, update.status === 'failed');
		if (hasInput(call.input)) this.#writeCall(call);
		const output = textOf(update.content);
		if (output) this.#io.phase({ name: 'tool', step: call.step, text: output, tokens: 0 });
	}

	#judgedBy(key: string): Judged {
		const judged = this.#judged.get(key) ?? { reported: new Set(), asked: [] };
		this.#judged.set(key, judged);
		return judged;
	}

	#noteReported(key: string, update: ToolCallUpdate) {
		const judged = this.#judgedBy(key);
		noteStrictKind(judged, update.kind, update.content);
		for (const path of pathsOf(update)) judged.reported.add(path);
	}

	/** A call starts with the first update naming it; undefined once it has finished. */
	#runningCall(key: string): Call | undefined {
		if (this.#finished.has(key)) return undefined;
		return this.#calls.get(key) ?? this.#openCall(key);
	}

	#openCall(key: string): Call {
		this.#recordTexts();
		const step = this.#step;
		step.hasCall = true;
		const spoken = { text: step.text, reasoning: step.reasoning };
		const call: Call = { key, step: step.number, spoken };
		this.#calls.set(key, call);
		return call;
	}

	#writeCall(call: Call): ToolCall {
		if (call.written) return call.written;
		const tool = call.studioTool ?? call.kind ?? 'other';
		call.written = { tool, args: call.input ?? {} };
		this.#io.emit(toolCallEvent(call.key, call.step, call.written, call.spoken));
		return call.written;
	}

	#writeResult(call: Call, isError: boolean) {
		const written = this.#writeCall(call);
		const output = textOf(call.content) || jsonText(call.rawOutput);
		// in front, where the result limit cannot cut it off
		const result = [call.truncated && TOO_LARGE, output].filter(Boolean).join('\n');
		this.#io.emit(toolResultEvent(call.key, call.step, written, result, isError));
		this.#calls.delete(call.key);
		this.#finished.add(call.key);
	}

	#recordTexts() {
		const step = this.#step;
		if (step.recorded) return;
		step.recorded = true;
		if (step.reasoning)
			this.#io.emit(reasoningEvent(step.number, step.reasoning, step.reasoningChars));
		const text = step.text.trim();
		if (!text) return;
		this.#lastMessage = text;
		this.#io.emit(messageEvent(step.number, text));
	}

	/** The domain counts a run's steps by these `log` events. */
	#closeStep() {
		this.#recordTexts();
		const { number } = this.#step;
		this.#io.emit({ type: 'log', key: `step:${number}`, payload: { kind: 'step', step: number } });
		this.#step = openStep(number + 1);
	}
}

const openStep = (number: number): Step => ({
	number,
	reasoning: '',
	reasoningChars: 0,
	text: '',
	recorded: false,
	hasCall: false
});

/** Masked before cutting, so that a secret at the cut is still recognised. */
const keptEnd = (text: string) =>
	text.length > 2 * TEXT_LIMIT ? mask(text).slice(-TEXT_LIMIT) : text;

function keyOf(update: ToolCallUpdate): string | undefined {
	const id: unknown = update?.toolCallId;
	return typeof id === 'string' && id ? eventKey(id) : undefined;
}

/** The event key of a call: its id, which must never take a key studio writes itself, such as `step:1` or `handoff`. */
function eventKey(id: string): string {
	// an id that cannot be stored as it is goes by a digest of its escaped form, which keeps lone surrogates apart
	if (id.length > MAX_CALL_ID || UNPRINTABLE.test(id))
		return `%#${createHash('sha256').update(JSON.stringify(id)).digest('hex')}`;
	const masked = mask(id);
	if (RESERVED_KEYS.has(masked)) return `%${masked}`;
	return masked.replaceAll('%', '%25').replaceAll(':', '%3A');
}

/** A title is the agent's text and reaches the UI: what would hide or reorder it shows as a replacement character. */
const printable = (text: string) => text.replace(new RegExp(UNPRINTABLE, 'gu'), '\uFFFD');

/** Agents announce a call with `{}` and send its input later. */
const hasInput = (input: unknown) =>
	typeof input === 'object' && input !== null
		? Object.keys(input).length > 0
		: input !== undefined && input !== null;

/** An update carries only what changed. */
function merge(call: CallFields, update: ToolCallUpdate & { truncated?: unknown }) {
	const { title, kind, rawInput, content, rawOutput, truncated } = update;
	if (typeof title === 'string') {
		call.title = title;
		call.studioTool ??= STUDIO_TOOL.exec(title)?.[1];
	}
	if (typeof kind === 'string') call.kind = TOOL_KINDS.has(kind) ? kind : 'other';
	if (hasInput(rawInput)) call.input = rawInput;
	if (Array.isArray(content)) call.content = content;
	if (rawOutput !== undefined && rawOutput !== null) call.rawOutput = rawOutput;
	if (truncated === true) call.truncated = true;
}

const isDiff = (entry: unknown) => (entry as { type?: unknown } | null)?.type === 'diff';

function noteStrictKind(call: Judged, kind: unknown, content: unknown) {
	if (typeof kind === 'string') {
		if (!TOOL_KINDS.has(kind)) call.barredKind = 'unknown';
		else if (NEVER_ALLOWED.has(kind)) call.barredKind = kind;
		else if (CHANGING.has(kind)) call.changingKind = kind;
	}
	if (Array.isArray(content) && content.some(isDiff)) call.changingKind ??= 'edit';
}

type TextContent = { type?: unknown; content?: { type?: unknown; text?: unknown } } | null;

/** The text of a tool call's content; diffs and terminals carry none. */
function textOf(content: unknown): string {
	if (!Array.isArray(content)) return '';
	return (content as TextContent[])
		.map((entry) => (entry?.type === 'content' ? entry.content : undefined))
		.map((block) => (block?.type === 'text' ? block.text : undefined))
		.filter((text) => typeof text === 'string')
		.join('\n');
}

const jsonText = (value: unknown) =>
	typeof value === 'string' ? value : (JSON.stringify(value) ?? '');

/** An amount the agent really reported: agents send 0 for what they do not know. */
const reported = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

const tokens = (value: unknown) =>
	Number.isSafeInteger(value) && reported(value) && (value as number) <= MAX_TOKENS
		? (value as number)
		: undefined;

/** The sum of the turn; cached input counts as input. What is unknown stays absent. */
function usageOf(usage: PromptResponse['usage'], cost: number | undefined): Usage | undefined {
	const input: unknown = usage?.inputTokens;
	const tokensIn =
		typeof input === 'number'
			? tokens(
					input + (tokens(usage?.cachedReadTokens) ?? 0) + (tokens(usage?.cachedWriteTokens) ?? 0)
				)
			: undefined;
	const tokensOut = tokens(usage?.outputTokens);
	const sum: Usage = {
		...(tokensIn && { tokensIn }),
		...(tokensOut && { tokensOut }),
		...(cost && { cost })
	};
	return Object.keys(sum).length > 0 ? sum : undefined;
}
