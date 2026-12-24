import { describe, expect, it, vi } from 'vitest';
import { agentCounts, countsText, overviewSentence, type AgentCounts } from './agent-counts';

const page = vi.hoisted(() => ({ data: { locale: 'de' } }));
vi.mock('$app/state', () => ({ page }));

const run = (state: string, projectId = 1) => ({ state, project: { id: projectId } });
const counts = (working: number, waiting: number): AgentCounts => ({ working, waiting });

describe('agentCounts', () => {
	const runs = [run('running'), run('waiting'), run('queued'), run('paused'), run('running', 2)];

	it('counts a run that waits for the human as waiting, never as working', () => {
		expect(agentCounts(runs, [])).toEqual(counts(2, 1));
	});

	it('counts neither a queued nor a halted run', () => {
		expect(agentCounts([run('queued'), run('paused')], [])).toEqual(counts(0, 0));
	});

	it('adds questions no waiting run stands for, and narrows both to one project', () => {
		expect(agentCounts(runs, [2, 2], 2)).toEqual(counts(1, 2));
		expect(agentCounts(runs, [2], 1)).toEqual(counts(1, 1));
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
