import { t, tCount } from '#lib/i18n/t.ts';
import type { MessageKey } from '#lib/i18n/index.ts';
import type { HaltKind, LiveRun } from '#lib/live.ts';
import { toast } from '#lib/ui/toast.svelte.ts';
import { invalidateLive } from './live.svelte';

/** How the server refuses a run it cannot pause or resume. */
type Refusal = { code: string; message: string; hint: string };
/** A halted run `:fortsetzen all` could not resume, e.g. because its profile is gone. */
type SkippedResume = Refusal & { runId: number };

export const resumedText = (count: number) => tCount('shell.halt.resumed', count);

const RELEASED_TEXT: Record<HaltKind, MessageKey> = {
	stop: 'shell.halt.released.stop',
	pause: 'shell.halt.released.pause'
};

const countOf = (allRuns: LiveRun[], state: LiveRun['state']) =>
	allRuns.filter((run) => run.state === state).length;

/** The state word of a halt. */
export const haltWord = (halt: HaltKind) =>
	t(halt === 'stop' ? 'shell.halt.stopped' : 'shell.halt.paused');

/** What a halt holds back: a stop counts the waiting runs, a pause the runs it paused. */
export const haltDetail = (halt: HaltKind, allRuns: LiveRun[]) =>
	halt === 'stop'
		? t('shell.halt.queuedCount', { count: countOf(allRuns, 'queued') })
		: t('shell.halt.pausedCount', { count: countOf(allRuns, 'paused') });

const activeRunsText = (count: number, what: 'shell.halt.willStop' | 'shell.halt.willPause') =>
	count === 0 ? t('shell.halt.noneActive') : tCount(what, count);

/** The confirmation before `:stop`: what gets cancelled and how the queue goes on. */
export const stopQuestion = (activeRuns: number) =>
	`${activeRunsText(activeRuns, 'shell.halt.willStop')} ${t('shell.halt.queueWaits')}`;

/** The confirmation before a global `:anhalten`: what gets paused, what is lost and how everything goes on. */
export const pauseQuestion = (activeRuns: number) =>
	[
		activeRunsText(activeRuns, 'shell.halt.willPause'),
		activeRuns ? t('shell.halt.stepDiscarded') : '',
		t('shell.halt.queueWaits')
	]
		.filter(Boolean)
		.join(' ');

/** Calls a halt route; on a refusal or a broken connection a toast names the way out and offers to try again. */
async function call<T>(
	method: 'POST' | 'DELETE',
	path: string,
	failure: string,
	retry: () => void
) {
	const response = await fetch(path, { method }).catch(() => undefined);
	if (response?.ok) return (await response.json()) as T;
	const refusal = response?.status === 400 ? ((await response.json()) as Refusal) : undefined;
	const wayOut = refusal
		? t('shell.halt.refused', { message: refusal.message, hint: refusal.hint })
		: t('shell.halt.unreachable', { failure });
	toast(wayOut, 'error', undefined, { label: t('shell.halt.retry'), run: retry });
}

/** Without waiting for the event, which a broken connection would lose. */
async function done(message: string, tone: 'success' | 'error' = 'success') {
	toast(message, tone);
	await invalidateLive();
}

const skippedText = (skipped: SkippedResume[]) =>
	skipped
		.map(({ runId, message, hint }) => ` ${t('shell.halt.skipped', { id: runId, message, hint })}`)
		.join('');

export async function stopAll() {
	const answer = await call<{ cancelled: number }>(
		'POST',
		'/api/halt',
		t('shell.halt.stopFailed'),
		() => void stopAll()
	);
	if (answer) await done(tCount('shell.halt.didStop', answer.cancelled));
}

export async function pauseAll() {
	const answer = await call<{ paused: number }>(
		'POST',
		'/api/pause',
		t('shell.halt.pauseFailed'),
		() => void pauseAll()
	);
	if (answer) await done(tCount('shell.halt.didPause', answer.paused));
}

export async function pauseRun(runId: number) {
	const path = `/api/runs/${runId}/pause`;
	if (await call('POST', path, t('shell.halt.pauseFailed'), () => void pauseRun(runId)))
		await done(t('shell.halt.didPauseRun', { id: runId }));
}

export async function resumeRun(runId: number) {
	const path = `/api/runs/${runId}/resume`;
	if (await call('POST', path, t('shell.halt.resumeFailed'), () => void resumeRun(runId)))
		await done(resumedText(1));
}

/**
 * `:fortsetzen all` and the halt banner's „Fortsetzen“: every halted run resumes and the halt is lifted; a run that
 * could not resume is named with its way out, so the human knows exactly which run still needs attention.
 */
export async function resumeAll() {
	const answer = await call<{
		resumed: number;
		released: HaltKind | null;
		skipped: SkippedResume[];
	}>('DELETE', '/api/halt', t('shell.halt.resumeFailed'), () => void resumeAll());
	if (!answer) return;
	const message =
		resumedText(answer.resumed) +
		(answer.released ? ` ${t(RELEASED_TEXT[answer.released])}` : '') +
		skippedText(answer.skipped);
	await done(message, answer.skipped.length ? 'error' : 'success');
}
