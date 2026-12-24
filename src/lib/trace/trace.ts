import type { MessageKey } from '#lib/i18n/index.ts';
import { t } from '#lib/i18n/t.ts';
import { leadText } from '#lib/markdown.ts';
import { page } from '$app/state';

/** One stored or live run event, in seq order; the server has masked the payload already. */
export type TraceEvent = {
	seq: number;
	type: string;
	key: string | null;
	payload: Record<string, unknown>;
};

export type RunTraceState =
	'queued' | 'running' | 'waiting_approval' | 'paused' | 'succeeded' | 'failed' | 'cancelled';

/** One run of a ticket as the Run-Akte loads it. */
export type RunTrace = {
	id: number;
	state: RunTraceState;
	/** Only for a failed run; `wayOut` is '' when the failure comment is missing. */
	failure?: { code: string; message: string; wayOut: string };
	/** The run that continues this paused one. */
	continuedBy?: number;
	/** Whether this run holds on a question the human has not answered yet. */
	waitsForAnswer: boolean;
	/** The human paused it (`:anhalten`). */
	halted: boolean;
	events: TraceEvent[];
};

/** A transient `run.phase` of the live stream; phases are never stored. */
export type Phase = {
	name: string;
	elapsedMs: number;
	tokens?: number;
	tokensPerSecond?: number;
	lastLine?: string;
};

export type TraceCall = {
	/** The tool call id; the result arrives under the key `<id>:result`. */
	id: string;
	tool: string;
	target: string;
	reason: string;
	reasonSource: string;
	args: unknown;
	result?: { summary: string; text: string; isError: boolean };
};

export type TraceStep = {
	number: number;
	reasoning?: { text: string; charsTotal: number };
	message?: string;
	calls: TraceCall[];
};

export type Intervention = {
	kind: string;
	attempt: number;
	max: number;
	reason: string;
	hint: string;
};

export type TraceItem =
	| { kind: 'step'; seq: number; step: TraceStep }
	| { kind: 'intervention'; seq: number; intervention: Intervention }
	| { kind: 'loading'; seq: number; text: string; hint: string };

export type Trace = {
	items: TraceItem[];
	/** The handoff; `generated` when the system wrote it because the agent left none. */
	report?: { text: string; generated: boolean };
	/** The hint of the newest model loading notice, for the ticker of a loading phase. */
	loadingHint?: string;
};

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');
const numberOf = (value: unknown) => (typeof value === 'number' ? value : 0);

/** Groups a run's events into steps and the notices between them; events the trace does not show are left out. */
export function buildTrace(events: TraceEvent[]): Trace {
	const trace: Trace = { items: [] };
	const steps = new Map<number, TraceStep>();
	for (const event of events) {
		if (event.key === 'handoff') trace.report = reportOf(event.payload);
		else if (event.type === 'intervention') addIntervention(trace, event);
		else if (event.type === 'log' && event.payload.phase === 'model_loading')
			addLoading(trace, event);
		else if (typeof event.payload.step === 'number') addToStep(stepOf(trace, steps, event), event);
	}
	return trace;
}

const reportOf = (payload: TraceEvent['payload']) => ({
	text: textOf(payload.text),
	generated: payload.generated === true
});

function addIntervention(trace: Trace, { seq, payload }: TraceEvent) {
	const intervention: Intervention = {
		kind: textOf(payload.kind),
		attempt: numberOf(payload.attempt),
		max: numberOf(payload.max),
		reason: textOf(payload.reason),
		hint: textOf(payload.hint)
	};
	trace.items.push({ kind: 'intervention', seq, intervention });
}

function addLoading(trace: Trace, { seq, payload }: TraceEvent) {
	const hint = textOf(payload.hint);
	trace.items.push({ kind: 'loading', seq, text: textOf(payload.text), hint });
	trace.loadingHint = hint;
}

function stepOf(trace: Trace, steps: Map<number, TraceStep>, { seq, payload }: TraceEvent) {
	const number = payload.step as number;
	const known = steps.get(number);
	if (known) return known;
	const step: TraceStep = { number, calls: [] };
	steps.set(number, step);
	trace.items.push({ kind: 'step', seq, step });
	return step;
}

function addToStep(step: TraceStep, event: TraceEvent) {
	const { type, payload } = event;
	if (type === 'reasoning')
		step.reasoning = { text: textOf(payload.text), charsTotal: numberOf(payload.charsTotal) };
	else if (type === 'message') step.message = textOf(payload.text);
	else if (type === 'tool_call') step.calls.push(callOf(event));
	else if (type === 'tool_result') addResult(step, event);
}

const callOf = ({ seq, key, payload }: TraceEvent): TraceCall => ({
	id: key ?? `seq-${seq}`,
	tool: textOf(payload.tool),
	target: textOf(payload.target),
	reason: textOf(payload.reason),
	reasonSource: textOf(payload.reason_source),
	args: payload.args
});

function addResult(step: TraceStep, { key, payload }: TraceEvent) {
	const call = step.calls.find((c) => `${c.id}:result` === key);
	if (!call) return;
	call.result = {
		summary: textOf(payload.result_summary),
		text: textOf(payload.result),
		isError: payload.isError === true
	};
}

/** The reason of a call as the trace says it: honestly empty, or marked when it came from the reasoning. */
export function reasonText({ reason, reasonSource }: Pick<TraceCall, 'reason' | 'reasonSource'>) {
	if (!reason) return t('trace.noReason');
	return reasonSource === 'reasoning' ? t('trace.thinks', { text: reason }) : reason;
}

/** The short result of a call; '' while it runs or when its tool family has no summary. */
export function resultText(result: TraceCall['result']): string {
	if (!result) return '';
	return result.summary || (result.isError ? t('trace.error') : '');
}

export const firstLine = (text: string) =>
	text
		.split('\n')
		.find((line) => line.trim())
		?.trim() ?? '';

/** One line of a markdown text for a compact row: the first line of its first paragraph, as plain text. */
export const gist = (text: string) => firstLine(leadText(text));

/** What a step without a call does, for the compact line. */
export function stepGist(step: TraceStep): string {
	if (step.message) return gist(step.message);
	if (step.reasoning) return t('trace.thinks', { text: gist(step.reasoning.text) });
	return t('trace.step', { number: step.number });
}

const PHASES: Record<string, MessageKey> = {
	thinking: 'trace.phase.thinking',
	writing: 'trace.phase.writing',
	tool: 'trace.phase.tool',
	compacting: 'trace.phase.compacting',
	model_loading: 'trace.phase.model_loading',
	model_downloading: 'trace.phase.model_downloading'
};
const LOADING_PHASES = new Set(['model_loading', 'model_downloading']);

/** The ticker line of a running run's current phase. */
export function tickerText(phase: Phase, loadingHint = ''): string {
	const name = PHASES[phase.name] ? t(PHASES[phase.name]) : phase.name;
	const parts = [t('trace.phase.since', { phase: name, time: clock(phase.elapsedMs) })];
	if (phase.tokens !== undefined)
		parts.push(t('trace.phase.tokens', { count: formatCount(phase.tokens) }));
	if (phase.tokensPerSecond !== undefined)
		parts.push(t('trace.phase.tokenRate', { count: formatCount(phase.tokensPerSecond) }));
	const line = LOADING_PHASES.has(phase.name) ? loadingHint : phase.lastLine;
	return line ? `${parts.join(' · ')} — ${line}` : parts.join(' · ');
}

/** `m:ss`, also past an hour (`75:02`). */
export function clock(ms: number) {
	const seconds = Math.floor(ms / 1000);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export const formatCount = (n: number) => new Intl.NumberFormat(page.data.locale).format(n);

const INTERVENTIONS: Record<string, MessageKey> = {
	length_stop: 'trace.intervention.length_stop',
	stagnation: 'trace.intervention.stagnation',
	context_budget: 'trace.intervention.context_budget',
	quota: 'trace.intervention.quota'
};
export const interventionLabel = (kind: string) =>
	INTERVENTIONS[kind] ? t(INTERVENTIONS[kind]) : kind;

/** The stored event a live `run.event` carries. */
export const liveTraceEvent = (event: Record<string, unknown>): TraceEvent => ({
	seq: event.seq as number,
	type: event.eventType as string,
	key: (event.key as string | undefined) ?? null,
	payload: event.payload as TraceEvent['payload']
});

/**
 * The run's events with a live one added. `undefined` means events before it were missed (between load and
 * subscription, or while the connection was down): the caller loads the trace again.
 */
export function withLiveEvent(events: TraceEvent[], event: TraceEvent): TraceEvent[] | undefined {
	const last = events.at(-1)?.seq ?? 0;
	if (event.seq <= last) return events;
	return event.seq === last + 1 ? [...events, event] : undefined;
}

/** A live phase with the newest stored event the page had seen when it arrived; a newer one outdates it. */
export type LivePhase = Phase & { afterSeq: number };

/** The catalogue name of what a running run does: a live phase no stored event is newer than, else what the events say. */
export function phaseName(events: TraceEvent[], live?: LivePhase): string {
	const last = events.at(-1);
	if (live && live.afterSeq >= (last?.seq ?? 0)) return live.name;
	if (hasOpenCall(events)) return 'tool';
	if (last?.type === 'log' && last.payload.phase === 'model_loading') return 'model_loading';
	return 'working';
}

/** Whether a call in the trailing calls and results has no result yet. */
function hasOpenCall(events: TraceEvent[]): boolean {
	const answered = new Set<string | null>();
	for (const { type, key } of events.toReversed()) {
		if (type === 'tool_result') answered.add(key);
		else if (type !== 'tool_call') return false;
		else if (!answered.has(`${key}:result`)) return true;
	}
	return false;
}

/** The tokens one stored event adds to its run's total: only a finished step reports any. */
export const isStepLog = ({ type, payload }: TraceEvent) =>
	type === 'log' && payload.kind === 'step';

export const stepTokens = (event: TraceEvent) =>
	isStepLog(event) ? numberOf(event.payload.tokensIn) + numberOf(event.payload.tokensOut) : 0;

/** The run's token total as the tile shows it; zero means no step reported usage yet, not that none was used. */
export const tokenFigure = (total: number, format: (n: number) => string) =>
	total > 0 ? format(total) : '–';

/** A finished run's length in words, e.g. "7 min" or "1 hr 5 min". */
export function spokenDuration(ms: number, locale: string): string {
	const spoken = (value: number, unit: 'second' | 'minute' | 'hour') =>
		new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value);
	const seconds = Math.round(ms / 1000);
	if (seconds < 60) return spoken(seconds, 'second');
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return spoken(minutes, 'minute');
	const rest = minutes % 60;
	const hours = spoken(Math.floor(minutes / 60), 'hour');
	return rest ? `${hours} ${spoken(rest, 'minute')}` : hours;
}
