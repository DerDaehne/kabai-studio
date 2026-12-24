import type { HaltKind } from './live.ts';
import { t, tCount } from './i18n/t.ts';

export type AgentCounts = { working: number; waiting: number; questions: number };

type CountedRun = { state: string; ticket: string; project: { id: number } };
type CountedTicket = { ref: string; reason: string; project: { id: number } };

/**
 * Counts tickets: a waiting one is not also working, and queued and halted runs count as neither.
 * `questions` are the waiting tickets that wait on an open question.
 */
export function agentCounts(
	runs: CountedRun[],
	waiting: CountedTicket[],
	projectId?: number
): AgentCounts {
	const here = (id: number) => projectId === undefined || id === projectId;
	const held = new Set(waiting.map((ticket) => ticket.ref));
	const mine = waiting.filter((ticket) => here(ticket.project.id));
	return {
		working: runs.filter(
			(run) => run.state === 'running' && here(run.project.id) && !held.has(run.ticket)
		).length,
		waiting: mine.length,
		questions: mine.filter((ticket) => ticket.reason === 'question').length
	};
}

/** "2 working, 1 waiting"; `idle` when there is neither. */
export function countsText(
	{ working, waiting }: Omit<AgentCounts, 'questions'>,
	idle: string
): string {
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
export function overviewSentence(
	{ working, waiting }: Omit<AgentCounts, 'questions'>,
	halt: HaltKind | null
): string {
	const parts = [
		working ? tCount('agents.working', working) : noneWorking(halt, waiting),
		waiting ? tCount('agents.waitingForYou', waiting) : t('agents.nothingWaits')
	];
	return parts.filter(Boolean).join(', ');
}
