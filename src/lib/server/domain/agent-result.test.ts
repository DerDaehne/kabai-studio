import { describe, expect, it } from 'vitest';
import type { AgentResult } from '../../agent-result';
import { migrate, openDb } from '../db';
import { maskRunToken } from '../secrets';
import * as board from './board';
import type { Actor } from './core';
import { resultPayload, ticketResult } from './agent-result';
import * as runs from './runs';

const user: Actor = { kind: 'user' };
const system: Actor = { kind: 'system' };

const result = (subject: string): AgentResult => ({
	branch: 'studio/STU-1',
	base: 'abc',
	commits: [{ hash: 'abc1234', subject }],
	commitTotal: 1,
	stat: [],
	fileTotal: 0,
	statSummary: '',
	uncommitted: 0
});

function world() {
	const db = openDb(':memory:');
	migrate(db);
	const projectId = board.createProject(db, user, { key: 'STU', name: 'Studio' }).id;
	runs.setWorkspace(db, user, projectId, { machine: 'box', workspace: 'app' });
	const column_id = board.columns(db, projectId).find((c) => c.step === 'implement')!.id;
	const ticketId = board.createTicket(db, user, projectId, { title: 'A ticket', column_id }).id;
	const profileId = runs.createProfile(db, user, {
		name: 'coder',
		executor: 'acp',
		agent: 'coder',
		pool: 'runner:box'
	}).id;
	/** A run that reached the machine; `stored` is what it left, `undefined` when it left nothing. */
	const run = (stored?: AgentResult | null, state: 'succeeded' | 'running' = 'succeeded') => {
		const id = runs.createRun(db, user, { ticketId, profileId }).id;
		runs.startRun(db, system, id);
		runs.setRunBranch(db, id, 'studio/STU-1');
		if (stored !== undefined)
			runs.appendEvent(db, system, id, {
				type: 'log',
				key: 'result',
				payload: resultPayload('box', stored)
			});
		if (state === 'succeeded') runs.finishRun(db, system, id, { state });
		return id;
	};
	return { db, ticketId, run };
}

describe('the result of a ticket', () => {
	it('is nothing before a run on a machine has ended', () => {
		const w = world();
		w.run(undefined, 'running');

		expect(ticketResult(w.db, w.ticketId)).toEqual({});
	});

	it('is the one of the newest run that left one', () => {
		const w = world();
		w.run(result('first'));
		const second = w.run(result('second'));

		expect(ticketResult(w.db, w.ticketId)).toEqual({
			latest: { runId: second, machine: 'box', result: result('second') }
		});
	});

	it.each([
		['nothing', undefined],
		['an unreadable result', null]
	])('keeps the older one and names a later run that left %s', (_, stored) => {
		const w = world();
		const first = w.run(result('first'));
		const second = w.run(stored);

		expect(ticketResult(w.db, w.ticketId)).toMatchObject({
			latest: { runId: first },
			missingRunId: second
		});
	});

	it('is stored with its texts masked, then cut', () => {
		const forget = maskRunToken('token-of-the-run-123456');
		try {
			const subject = `${'x'.repeat(190)} token-of-the-run-123456 ${'y'.repeat(50)}`;

			const stored = resultPayload('box', result(subject)).result!.commits[0].subject;

			expect(stored).toBe(`${'x'.repeat(190)} [run toke…`);
		} finally {
			forget();
		}
	});
});
