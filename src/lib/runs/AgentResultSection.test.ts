import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import type { AgentResult } from '#lib/agent-result.ts';
import AgentResultSection from './AgentResultSection.svelte';

vi.mock('$app/state', () => ({ page: { data: { locale: 'en' } } }));

const result: AgentResult = {
	branch: 'studio/STU-1; rm -rf ~',
	base: 'abc',
	commits: [{ hash: 'abc1234', subject: '<img src=x> **bold**' }],
	commitTotal: 3,
	stat: [' <b>.txt | 1 +'],
	fileTotal: 4,
	statSummary: '4 files changed',
	uncommitted: 2
};

const show = (patch: Partial<AgentResult> = {}, missingRunId?: number) =>
	render(AgentResultSection, {
		props: {
			result: {
				latest: { runId: 7, machine: 'box', result: { ...result, ...patch } },
				missingRunId
			},
			ticketRef: 'STU-1'
		}
	}).body;

describe('the result section of a ticket', () => {
	it('is not there without a result or an ended run', () => {
		const body = render(AgentResultSection, { props: { result: {}, ticketRef: 'STU-1' } }).body;

		expect(body).not.toContain('<section');
	});

	it('shows subjects and file names as plain text and says how many are left out', () => {
		const body = show();

		expect(body).toContain('&lt;img src=x> **bold**');
		expect(body).toContain('&lt;b>.txt');
		expect(body).not.toContain('<img');
		expect(body).toContain('… and 2 more');
		expect(body).toContain('… and 3 more');
		expect(body).toContain('2 changes are not committed');
	});

	it('builds the merge command from the ticket, whatever branch the machine reports', () => {
		expect(show()).toContain('<code>git merge heads/studio/STU-1</code>');
		expect(show()).toContain('Approving merges nothing');
		expect(show()).toContain('project folder on “box”, switch to your own branch');
	});

	it('offers no command without a commit', () => {
		const body = show({ commits: [], commitTotal: 0, uncommitted: 0 });

		expect(body).toContain('No commits on the branch');
		expect(body).not.toContain('git merge');
		expect(body).not.toContain('not committed');
	});

	it('warns about another branch and about a later run without a result', () => {
		const body = show({ otherBranch: 'elsewhere' }, 9);

		expect(body).toContain('At that time the worktree was on “elsewhere”, not on “studio/STU-1”');
		expect(body).toContain('Run 9 ended without a result');
		expect(body).toContain('state after run 7, not the current one');
	});
});
