import type { MessageKey } from '#lib/i18n/index.ts';
import { t } from '#lib/i18n/t.ts';
import { page } from '$app/state';
import type { PlannedWorker } from '#lib/worker.ts';
import type { Suggestion } from '#lib/shell/commands.ts';
import { clock, formatCount, type RunTraceState } from '#lib/trace/trace.ts';

/** One run of a ticket as its tab in the Run-Akte shows it; times are ISO in UTC. */
export type RunTab = {
	id: number;
	state: RunTraceState;
	/** `null` once the profile has been deleted. */
	profile: string | null;
	startedAt: string | null;
	finishedAt: string | null;
	tokensIn: number;
	tokensOut: number;
	/** USD; 0 for a local model. */
	cost: number;
	resumedFrom: number | null;
	resumeReason: 'context_budget' | 'recovery' | 'quota' | 'halt' | null;
	/** The human paused it (`:anhalten`); it reads „angehalten“. */
	halted: boolean;
	/** Halted and not resumed yet: `:fortsetzen` continues it. */
	resumable: boolean;
	/** Only while queued: why the run does not start yet. */
	waitText?: string;
};

export type StartProfile = PlannedWorker;

/**
 * The profiles a run can start with; `preselected` is the one staffed for the ticket's next step, `chain` who the
 * staffing puts to work from that step on.
 */
export type RunStart = {
	profiles: StartProfile[];
	preselected?: number;
	chain: PlannedWorker[];
	/** The run in the way of a „Starten“, to be looked at instead. */
	openRun?: number | null;
};

export const runViewHref = (runId: number) => `?run=${runId}&facet=spur`;

const ORIGINS: Record<NonNullable<RunTab['resumeReason']>, MessageKey> = {
	context_budget: 'runs.origin.contextBudget',
	recovery: 'runs.origin.recovery',
	quota: 'runs.origin.quota',
	halt: 'runs.origin.halt'
};

/** Why a continuation run exists; a continuation without a reason is the one the human's answer queued. */
export function originText(tab: RunTab): string | undefined {
	if (tab.resumedFrom === null) return undefined;
	return t(tab.resumeReason ? ORIGINS[tab.resumeReason] : 'runs.origin.answer');
}

/** How long the run has worked, up to `now` while it still does; empty before it started. */
export function durationText(tab: Pick<RunTab, 'startedAt' | 'finishedAt'>, now: number): string {
	if (!tab.startedAt) return '';
	const end = tab.finishedAt ? Date.parse(tab.finishedAt) : now;
	return clock(Math.max(0, end - Date.parse(tab.startedAt)));
}

// a cloud run's cost often stays below a cent, so a few more digits keep it from reading as nothing
const dollars = (cost: number) =>
	new Intl.NumberFormat(page.data.locale, {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: 2,
		maximumFractionDigits: 4
	}).format(cost);

export const usageText = (tab: Pick<RunTab, 'tokensIn' | 'tokensOut' | 'cost'>) =>
	t('runs.usage', {
		in: formatCount(tab.tokensIn),
		out: formatCount(tab.tokensOut),
		cost: dollars(tab.cost)
	});

const ACTIVE = new Set<RunTraceState>(['queued', 'running', 'waiting_approval']);
export const isStoppable = (tab: RunTab) => ACTIVE.has(tab.state);
export const isPausable = (tab: RunTab) =>
	tab.state === 'running' || tab.state === 'waiting_approval';

/** The selected run if `fits` it, else the newest run that fits (tabs are newest first). */
function targetOf(tabs: RunTab[], selected: number | undefined, fits: (tab: RunTab) => boolean) {
	const chosen = tabs.find((tab) => tab.id === selected);
	return chosen && fits(chosen) ? chosen : tabs.find(fits);
}

/** The run `x` cancels: the selected one while it is active, else the newest active one. */
export const stopTarget = (tabs: RunTab[], selected?: number): RunTab | undefined =>
	targetOf(tabs, selected, isStoppable);

/**
 * The Run-Akte's `:anhalten` (always for this ticket's run, even while none works, so it never halts every run from
 * here) and, while one of its runs is halted, its `:fortsetzen`.
 */
export function haltCommands(
	tabs: RunTab[],
	selected: number | undefined,
	act: { pause: (tab: RunTab | undefined) => void; resume: (tab: RunTab) => void }
): Suggestion[] {
	const pausable = targetOf(tabs, selected, isPausable);
	const resumable = targetOf(tabs, selected, (tab) => tab.resumable);
	const pause: Suggestion = {
		id: 'pause',
		label: ':anhalten',
		detail: pausable ? t('runs.pauseOne', { id: pausable.id }) : t('runs.pauseNone'),
		run: () => act.pause(pausable)
	};
	if (!resumable) return [pause];
	const resume = {
		id: 'resume',
		label: ':fortsetzen',
		detail: t('commands.resumeRun', { id: resumable.id })
	};
	return [pause, { ...resume, run: () => act.resume(resumable) }];
}

// server texts name `:starten` in every language, so the English interface finds it too
const START_ALIASES = [':run', ':starten'];

/** Takes the place of the start commands, and `:starten` still finds it. */
const viewCommand = (runId: number): Suggestion => ({
	id: 'run',
	label: t('runs.command.viewName'),
	aliases: [t('runs.command.name'), ...START_ALIASES],
	detail: t('runs.command.view', { id: runId }),
	href: runViewHref(runId)
});

/**
 * The ticket's start commands: `:starten` (`:start`) starts with the chosen profile, `:starten <name>` with another
 * one; the older `:run` and the German `:starten` find them too. Without any profile it leads to where one is created instead.
 */
export function runCommands(
	profiles: StartProfile[],
	chosen: number | undefined,
	startWith: (profileId: number) => void,
	openRun?: number | null
): Suggestion[] {
	if (openRun) return [viewCommand(openRun)];
	const command = t('runs.command.name');
	const profile = profiles.find((p) => p.id === chosen);
	if (!profile)
		return [
			{
				id: 'run',
				label: command,
				aliases: START_ALIASES,
				detail: t('runs.command.createProfile'),
				href: '/settings/profiles'
			}
		];
	const others = profiles.filter((p) => p !== profile);
	return [
		{
			id: 'run',
			label: command,
			aliases: START_ALIASES,
			detail: t('runs.command.startWith', { name: profile.name }),
			run: () => startWith(profile.id)
		},
		...others.map((other) => ({
			id: `run-${other.id}`,
			label: `${command} ${other.name}`,
			aliases: START_ALIASES.map((alias) => `${alias} ${other.name}`),
			detail: t('runs.command.startOther'),
			run: () => startWith(other.id)
		}))
	];
}
