import { describe, expect, it, vi } from 'vitest';
import { agentCounts, countsText, overviewSentence, type AgentCounts } from './agent-counts';

const page = vi.hoisted(() => ({ data: { locale: 'de' } }));
vi.mock('$app/state', () => ({ page }));

const run = (state: string, projectId = 1, ticket = `T-${projectId}-${state}`) => ({
	state,
	ticket,
	project: { id: projectId }
});
const waits = (ref: string, reason = 'failure', projectId = 1) => ({
	ref,
	reason,
	project: { id: projectId }
});
const counts = (working: number, waiting: number): AgentCounts => ({
	working,
	waiting,
	questions: 0
});

describe('agentCounts', () => {
	const runs = [run('running'), run('waiting'), run('queued'), run('paused'), run('running', 2)];

	it('counts every waiting ticket, and the questions among them', () => {
		const waiting = [waits('A-1'), waits('A-2', 'question'), waits('B-1', 'stalled', 2)];
		expect(agentCounts(runs, waiting)).toEqual({ working: 2, waiting: 3, questions: 1 });
		expect(agentCounts(runs, waiting, 2)).toEqual({ working: 1, waiting: 1, questions: 0 });
	});

	it('counts a ticket that waits in one place only, not also as working', () => {
		expect(agentCounts([run('running', 1, 'A-1')], [waits('A-1')])).toEqual(counts(0, 1));
	});

	it('counts neither a queued nor a halted run', () => {
		expect(agentCounts([run('queued'), run('paused')], [])).toEqual(counts(0, 0));
	});
});

describe('the overview sentence', () => {
	it.each([
		[0, 0, null, 'ruhig, nichts wartet auf dich', 'quiet, nothing is waiting for you'],
		[1, 0, null, '1 arbeitet, nichts wartet auf dich', '1 working, nothing is waiting for you'],
		[0, 1, null, '1 wartet auf dich', '1 waiting for you'],
		[2, 1, null, '2 arbeiten, 1 wartet auf dich', '2 working, 1 waiting for you'],
		[1, 2, null, '1 arbeitet, 2 warten auf dich', '1 working, 2 waiting for you'],
		[
			0,
			0,
			'stop',
			'alles gestoppt, nichts wartet auf dich',
			'everything stopped, nothing is waiting for you'
		],
		[0, 1, 'pause', 'alles angehalten, 1 wartet auf dich', 'everything paused, 1 waiting for you']
	] as const)('reads %i working, %i waiting, halt %s', (working, waiting, halt, de, en) => {
		expect(overviewSentence(counts(working, waiting), halt)).toBe(de);
		page.data.locale = 'en';
		expect(overviewSentence(counts(working, waiting), halt)).toBe(en);
		page.data.locale = 'de';
	});

	it('names both numbers of a project, or that it is idle', () => {
		expect(countsText(counts(2, 2), 'ruhig')).toBe('2 arbeiten, 2 warten');
		expect(countsText(counts(0, 1), 'ruhig')).toBe('1 wartet');
		expect(countsText(counts(0, 0), 'ruhig')).toBe('ruhig');
	});
});
