import type { HaltKind } from './live.ts';
import { t, tCount } from './i18n/t.ts';

export type AgentCounts = { working: number; waiting: number };

type CountedRun = { state: string; project: { id: number } };

/** Queued and halted runs count as neither: no agent works on them and nothing asks the human. */
export function agentCounts(
	runs: CountedRun[],
	strayQuestions: number[],
	projectId?: number
): AgentCounts {
	const here = (id: number) => projectId === undefined || id === projectId;
	const inState = (state: string) =>
		runs.filter((run) => run.state === state && here(run.project.id)).length;
	return {
		working: inState('running'),
		waiting: inState('waiting') + strayQuestions.filter(here).length
	};
}

/** "2 working, 1 waiting"; `idle` when there is neither. */
export function countsText({ working, waiting }: AgentCounts, idle: string): string {
	const parts = [
		working && tCount('agents.working', working),
		waiting && tCount('agents.waiting', waiting)
	];
	return parts.filter(Boolean).join(', ') || idle;
}

function noneWorking(halt: HaltKind | null, waiting: number): string {
	if (halt === 'stop') return t('agents.stopped');
	if (halt === 'pause') return t('agents.paused');
	return waiting ? '' : t('agents.quiet');
}

/** The overview's one sentence about what is going on. */
export function overviewSentence({ working, waiting }: AgentCounts, halt: HaltKind | null): string {
	const parts = [
		working ? tCount('agents.working', working) : noneWorking(halt, waiting),
		waiting ? tCount('agents.waitingForYou', waiting) : t('agents.nothingWaits')
	];
	return parts.filter(Boolean).join(', ');
}
