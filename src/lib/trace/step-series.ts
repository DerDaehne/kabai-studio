import type { MessageKey } from '#lib/i18n/index.ts';
import { t, tCount } from '#lib/i18n/t.ts';
import { formatCount, isStepLog, stepTokens, withLiveEvent } from './trace';
import type { TraceEvent } from './trace';

/**
 * One run's step/token count for one minute of its time series. `tokensIn`/`tokensOut` are `undefined` when any
 * step in that minute has no token fields in its payload (an older run that predates them) — a gap, never a
 * silent zero.
 */
export type SeriesPoint = {
	/** The minute's start, UTC, e.g. `2026-10-08T16:42:00Z`. */
	minute: string;
	steps: number;
	tokensIn?: number;
	tokensOut?: number;
};

export type RunSeries = {
	runId: number;
	points: SeriesPoint[];
};

/** `date` truncated to its minute, in the same form the server buckets `run_events.created_at` into. */
export const minuteKey = (date: Date): string => `${date.toISOString().slice(0, 16)}:00Z`;

const minuteIndex = (key: string) => Date.parse(key) / 60_000;
const minuteAt = (index: number) => minuteKey(new Date(index * 60_000));

const emptyPoint = (minute: string): SeriesPoint => ({
	minute,
	steps: 0,
	tokensIn: 0,
	tokensOut: 0
});

/** The step's token fields as a pair, or `undefined` the moment either is missing — never a lone `tokensOut`. */
function tokensOf(
	payload: Record<string, unknown>
): { tokensIn: number; tokensOut: number } | undefined {
	const { tokensIn, tokensOut } = payload;
	return typeof tokensIn === 'number' && typeof tokensOut === 'number'
		? { tokensIn, tokensOut }
		: undefined;
}

/** Folds one more step into a minute's point; a step without both token fields turns the whole minute into a gap. */
function withStep(point: SeriesPoint, payload: Record<string, unknown>): SeriesPoint {
	const added = point.tokensIn === undefined ? undefined : tokensOf(payload);
	return {
		minute: point.minute,
		steps: point.steps + 1,
		tokensIn: added && point.tokensIn !== undefined ? point.tokensIn + added.tokensIn : undefined,
		tokensOut:
			added && point.tokensOut !== undefined ? point.tokensOut + added.tokensOut : undefined
	};
}

/** Every minute strictly between `from` and `to` (both exclusive), oldest first, as empty points. */
function fillGap(from: string, to: string): SeriesPoint[] {
	const points: SeriesPoint[] = [];
	for (let i = minuteIndex(from) + 1; i < minuteIndex(to); i++)
		points.push(emptyPoint(minuteAt(i)));
	return points;
}

/**
 * Appends one live step event (`run.event` with `eventType: 'log'`, `payload.kind: 'step'`) to the series, keeping
 * it equal to what reloading `stepSeries` would return: a minute skipped by this event (no event arrived for it)
 * becomes a zero point, and the window slides — the point count never grows past what the series already held, so
 * the oldest points fall off the front as new ones are appended. A step whose minute is not after the last point's
 * minute (e.g. the client clock running a little behind the server, right at a minute boundary) folds into the
 * last point instead of appending out of order. Any other event is ignored.
 */
export function advanceSeries(
	series: RunSeries,
	event: TraceEvent,
	receivedAt = new Date()
): RunSeries {
	if (event.type !== 'log' || event.payload.kind !== 'step') return series;
	const minute = minuteKey(receivedAt);
	const last = series.points.at(-1);
	if (last && minute <= last.minute) {
		return { ...series, points: [...series.points.slice(0, -1), withStep(last, event.payload)] };
	}
	const windowSize = series.points.length;
	const gap = last ? fillGap(last.minute, minute) : [];
	const points = [...series.points, ...gap, withStep(emptyPoint(minute), event.payload)];
	return { ...series, points: windowSize ? points.slice(-windowSize) : points };
}

const trend = (values: number[]): MessageKey => {
	if (values.length < 2) return 'trace.series.steady';
	const mid = Math.floor(values.length / 2);
	const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
	const first = sum(values.slice(0, mid));
	const second = sum(values.slice(mid));
	if (second > first) return 'trace.series.rising';
	if (second < first) return 'trace.series.falling';
	return 'trace.series.steady';
};

/** The step sparkline announced as a sentence, e.g. "12 Schritte in 30 min, steigend". */
export function stepsSeriesText(points: SeriesPoint[], windowMinutes: number): string {
	const total = points.reduce((sum, p) => sum + p.steps, 0);
	return tCount('trace.series.steps', total, {
		count: formatCount(total),
		minutes: windowMinutes,
		trend: t(trend(points.map((p) => p.steps)))
	});
}

/**
 * The token sparkline announced as a sentence; an old run without token data in some or all minutes says so
 * explicitly instead of reporting a lower (or zero) total.
 */
export function tokensSeriesText(points: SeriesPoint[], windowMinutes: number): string {
	const known = points.filter((p) => p.tokensIn !== undefined);
	if (known.length === 0) return t('trace.series.noTokens', { minutes: windowMinutes });
	const values = known.map((p) => (p.tokensIn ?? 0) + (p.tokensOut ?? 0));
	const text = t('trace.series.tokens', {
		count: formatCount(values.reduce((sum, value) => sum + value, 0)),
		minutes: windowMinutes,
		trend: t(trend(values))
	});
	return known.length < points.length ? `${text} ${t('trace.series.gap')}` : text;
}

/** What the start page holds of one running run: its newest events and the figures that fold from them. */
export type RunFold = {
	events: TraceEvent[];
	steps: number;
	tokens: number;
	series: SeriesPoint[];
};

/**
 * The run with one live event folded in. An event already held changes nothing, so a repeat counts no step twice;
 * `undefined` means events before it were missed and the caller loads the run again.
 */
export function foldLiveEvent(
	run: RunFold,
	runId: number,
	event: TraceEvent,
	receivedAt = new Date()
): RunFold | undefined {
	const events = withLiveEvent(run.events, event);
	if (!events) return undefined;
	if (events === run.events) return run;
	return {
		events,
		steps: run.steps + (isStepLog(event) ? 1 : 0),
		tokens: run.tokens + stepTokens(event),
		series: advanceSeries({ runId, points: run.series }, event, receivedAt).points
	};
}
