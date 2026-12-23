import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate, openDb } from '../db';
import { subscribe, type StudioEvent } from '../events';
import * as board from './board';
import { DomainError, type Actor } from './core';
import * as questions from './questions';
import { failRun } from './run-end';
import * as runs from './runs';
import type { Step } from './variants';

const user: Actor = { kind: 'user' };
const system: Actor = { kind: 'system' };

function setup(startStep: Step = 'implement') {
	const db = openDb(':memory:');
	migrate(db);
	const projectId = board.createProject(db, user, { key: 'STU', name: 'Studio' }).id;
	const columnId = (step: Step) =>
		db.prepare('SELECT id FROM columns WHERE project_id = ? AND step = ?').get(projectId, step)!
			.id as number;
	const ticketId = board.createTicket(db, user, projectId, {
		title: 'T',
		column_id: columnId(startStep)
	}).id;
	const profileId = runs.createProfile(db, user, {
		name: 'Test',
		executor: 'builtin',
		provider: 'openai-compatible',
		model: 'm'
	}).id;
	const agent: Actor = {
		kind: 'agent',
		runId: runs.createRun(db, user, { ticketId, profileId }).id
	};
	const column = () =>
		db
			.prepare('SELECT c.step FROM tickets t JOIN columns c ON c.id = t.column_id WHERE t.id = ?')
			.get(ticketId)?.step;
	const ask = (options?: questions.QuestionOption[]) =>
		questions.requestHuman(db, agent, ticketId, { question: 'A oder B?', options }).id;
	const comments = () =>
		db.prepare('SELECT author_kind, author, body FROM comments ORDER BY id').all();
	return { db, ticketId, profileId, agent, column, columnId, ask, comments };
}

function caught(fn: () => unknown): DomainError {
	try {
		fn();
	} catch (err) {
		if (err instanceof DomainError) return err;
		throw err;
	}
	throw new Error('expected a DomainError');
}

describe('requestHuman', () => {
	it('records the question as comment and question and leaves the ticket in its step', () => {
		const { db, ticketId, agent, column, ask } = setup('implement');
		const events: StudioEvent[] = [];
		const off = subscribe((e) => events.push(e));
		const id = ask([{ label: 'A', effect: 'schnell' }, { label: 'B' }]);
		off();
		expect(column()).toBe('implement');
		expect(events.map((e) => e.type)).toEqual(['comment.added', 'question.asked']);
		expect(
			db.prepare('SELECT author, body, run_id FROM comments WHERE ticket_id = ?').get(ticketId)
		).toEqual({
			author: 'agent (Run 1)',
			body: 'A oder B?\n1. A — schnell\n2. B',
			run_id: agent.runId
		});
		expect(
			db.prepare('SELECT run_id, options, answer FROM questions WHERE id = ?').get(id)
		).toEqual({
			run_id: agent.runId,
			options: '[{"label":"A","effect":"schnell"},{"label":"B"}]',
			answer: null
		});
	});

	it('rejects more than three options, blank labels and a blank question without writing anything', () => {
		const { db, agent, ticketId, column, ask } = setup();
		const four = [{ label: '1' }, { label: '2' }, { label: '3' }, { label: '4' }];
		expect(caught(() => ask(four)).code).toBe('too_many_options');
		expect(caught(() => ask([{ label: '  ' }])).code).toBe('empty_option');
		expect(caught(() => questions.requestHuman(db, agent, ticketId, { question: ' ' })).code).toBe(
			'empty_question'
		);
		expect(column()).toBe('implement');
		expect(db.prepare('SELECT count(*) AS n FROM questions').get()?.n).toBe(0);
		expect(db.prepare('SELECT count(*) AS n FROM comments').get()?.n).toBe(0);
	});
});

describe('a ticket moved to done', () => {
	it('has no open question any more: the system retracts it and says so in a comment', () => {
		const { db, ticketId, ask, columnId, comments } = setup('implement');
		const id = ask();
		const events: StudioEvent[] = [];
		const off = subscribe((e) => events.push(e));
		board.moveTicket(db, user, ticketId, columnId('done'));
		off();
		expect(questions.latestOpenQuestion(db, ticketId)).toBeUndefined();
		expect(events.map((e) => e.type)).toContain('question.retracted');
		expect(comments().at(-1)).toMatchObject({ author_kind: 'system', author: 'system' });
		expect(comments().at(-1)!.body).toContain(String(id));
	});

	it('keeps the open question of a ticket that moves anywhere else', () => {
		const { db, ticketId, ask, columnId } = setup('implement');
		ask();
		board.moveTicket(db, user, ticketId, columnId('backlog'));
		expect(questions.latestOpenQuestion(db, ticketId)).toBeDefined();
	});
});

describe('latestOpenQuestion', () => {
	it('is undefined without a question, and reports the newest one while it has no answer yet', () => {
		const { db, ticketId, ask } = setup();
		expect(questions.latestOpenQuestion(db, ticketId)).toBeUndefined();
		const id = ask([{ label: 'A' }, { label: 'B' }]);
		expect(questions.latestOpenQuestion(db, ticketId)).toEqual({
			id,
			question: 'A oder B?',
			options: [{ label: 'A' }, { label: 'B' }],
			answer: null
		});
	});

	it('stops reporting a question once the human answers it, without collecting or changing anything', () => {
		const { db, ticketId, ask } = setup();
		const id = ask();
		questions.answerQuestion(db, user, id, { text: 'Ja' });
		expect(questions.latestOpenQuestion(db, ticketId)).toBeUndefined();
		// a pure read: neither collected_at nor the answer itself moved
		expect(db.prepare('SELECT answer, collected_at FROM questions WHERE id = ?').get(id)).toEqual({
			answer: '{"text":"Ja"}',
			collected_at: null
		});
	});
});

describe('answers', () => {
	it('only the human answers, and only with an existing option or non-empty text', () => {
		const { db, agent, ask } = setup();
		const id = ask([{ label: 'A' }, { label: 'B' }]);
		expect(caught(() => questions.answerQuestion(db, agent, id, { option: 1 })).code).toBe(
			'requires_human'
		);
		expect(caught(() => questions.answerQuestion(db, user, id, { option: 3 })).message).toContain(
			'1–2'
		);
		expect(caught(() => questions.answerQuestion(db, user, id, { text: ' ' })).code).toBe(
			'invalid_answer'
		);
		questions.answerQuestion(db, user, id, { option: 2 });
		expect(db.prepare('SELECT answer FROM questions WHERE id = ?').get(id)?.answer).toBe(
			'{"option":2}'
		);
	});

	it('the human can retract or change an answer until the agent collects it; afterwards a change is refused', () => {
		const { db, ticketId, agent, ask } = setup();
		const id = ask([{ label: 'A' }, { label: 'B' }]);
		expect(questions.collectAnswer(db, agent, ticketId)?.answer).toBeNull();
		questions.answerQuestion(db, user, id, { option: 1 });
		questions.retractAnswer(db, user, id);
		expect(caught(() => questions.retractAnswer(db, user, id)).code).toBe('not_answered');
		questions.answerQuestion(db, user, id, { text: 'Weder noch, C.' });

		const collected = questions.collectAnswer(db, agent, ticketId);
		expect(collected).toEqual({
			id,
			question: 'A oder B?',
			options: [{ label: 'A' }, { label: 'B' }],
			answer: { text: 'Weder noch, C.' }
		});
		const late = caught(() => questions.retractAnswer(db, user, id));
		expect(late.code).toBe('answer_collected');
		expect(late.message).toContain('schon übernommen');
		expect(late.hint).toContain('zurück (r)');
		expect(caught(() => questions.answerQuestion(db, user, id, { option: 1 })).code).toBe(
			'answer_collected'
		);
		expect(questions.collectAnswer(db, agent, ticketId)?.answer).toEqual({
			text: 'Weder noch, C.'
		});
	});

	it('reports only the newest question, so an old answer never stands for a newer open question', () => {
		const { db, ticketId, agent, ask } = setup();
		const first = ask([{ label: 'A' }, { label: 'B' }]);
		questions.answerQuestion(db, user, first, { option: 1 });
		expect(questions.collectAnswer(db, agent, ticketId)).toMatchObject({
			id: first,
			answer: { option: 1 }
		});

		const second = questions.requestHuman(db, agent, ticketId, { question: 'C oder D?' }).id;
		expect(questions.collectAnswer(db, agent, ticketId)).toEqual({
			id: second,
			question: 'C oder D?',
			options: [],
			answer: null
		});
	});

	it('announces asking, answering, retracting and collecting on the bus', () => {
		const { db, ticketId, agent, ask } = setup();
		const events: StudioEvent[] = [];
		const off = subscribe((e) => events.push(e));
		const id = ask();
		questions.answerQuestion(db, user, id, { text: 'Ja' });
		questions.retractAnswer(db, user, id);
		questions.answerQuestion(db, user, id, { text: 'Ja' });
		questions.collectAnswer(db, agent, ticketId);
		questions.collectAnswer(db, agent, ticketId);
		off();
		expect(events.filter((e) => e.type.startsWith('question.')).map((e) => e.type)).toEqual([
			'question.asked',
			'question.answered',
			'question.retracted',
			'question.answered',
			'question.collected'
		]);
	});
});

describe('an answer continues the paused run', () => {
	const answeredAt = new Date('2026-10-03T12:00:00.000Z');
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(answeredAt);
	});
	afterEach(() => vi.useRealTimers());

	/** A run working in implement that asked the human and paused, as an executor ends after request_human. */
	function pausedAfterAsking() {
		const s = setup('implement');
		const pausedRun = s.agent.runId!;
		runs.startRun(s.db, system, pausedRun);
		const id = s.ask([{ label: 'A' }, { label: 'B' }]);
		runs.finishRun(s.db, system, pausedRun, { state: 'paused' });
		const followUps = () =>
			s.db
				.prepare(
					'SELECT id, state, trigger, priority, resumed_from_run_id, resume_reason, not_before, column_id FROM runs WHERE id <> ? ORDER BY id'
				)
				.all(pausedRun);
		const answer = () =>
			s.db.prepare('SELECT answer FROM questions WHERE id = ?').get(id)!.answer as string | null;
		return { ...s, id, pausedRun, followUps, answer };
	}

	it.each([
		['no workspace', null],
		['its workspace on another machine', { machine: 'laptop', workspace: 'app' }]
	])('keeps the answer and names the way out when the coding agent has %s', (_, workspace) => {
		const s = pausedAfterAsking();
		const { id: projectId } = s.db.prepare('SELECT id FROM projects').get()!;
		runs.setWorkspace(s.db, user, Number(projectId), workspace);
		const { agent_profile_id: profileId } = s.db
			.prepare('SELECT agent_profile_id FROM runs WHERE id = ?')
			.get(s.pausedRun)!;
		// written directly: updateProfile refuses to move a profile whose run still waits for this answer
		s.db
			.prepare(
				"UPDATE agent_profiles SET executor = 'acp', agent = 'coder', pool = 'runner:box' WHERE id = ?"
			)
			.run(profileId);

		questions.answerQuestion(s.db, user, s.id, { option: 2 });

		expect(s.answer()).toBe('{"option":2}');
		expect(s.followUps()).toEqual([]);
		expect(
			s.db.prepare('SELECT body FROM comments ORDER BY id DESC LIMIT 1').get()!.body
		).toContain('setzt keinen Durchlauf fort');
	});

	it('keeps the ticket in its step and queues the follow-up with human priority and no start time', () => {
		const s = pausedAfterAsking();
		const events: StudioEvent[] = [];
		const off = subscribe((e) => events.push(e));

		questions.answerQuestion(s.db, user, s.id, { option: 2 });
		off();

		expect(s.column()).toBe('implement');
		expect(s.followUps()).toEqual([
			{
				id: expect.any(Number),
				state: 'queued',
				trigger: 'resume',
				priority: 'human',
				resumed_from_run_id: s.pausedRun,
				resume_reason: null,
				not_before: null,
				column_id: s.columnId('implement')
			}
		]);
		expect(runs.freshRunsInChain(s.db, s.followUps()[0].id as number)).toBe(0);
		expect(events.map((e) => e.type)).toEqual([
			'question.answered',
			'run.created',
			'run.prioritized'
		]);
	});

	it('replaces the answer given before the follow-up run starts and queues no second run', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		const [first] = s.followUps();

		questions.answerQuestion(s.db, user, s.id, { text: 'Weder noch, C.' });

		expect(s.answer()).toBe('{"text":"Weder noch, C."}');
		expect(s.followUps()).toEqual([first]);
		expect(s.column()).toBe('implement');
	});

	it('takes the answer back before the follow-up run starts: the run is cancelled, the question is open again and the ticket stays', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		const events: StudioEvent[] = [];
		const off = subscribe((e) => events.push(e));

		questions.retractAnswer(s.db, user, s.id);
		off();

		expect(s.answer()).toBeNull();
		expect(s.followUps()).toMatchObject([{ state: 'cancelled' }]);
		expect(s.column()).toBe('implement');
		expect(events.map((e) => e.type)).toEqual(['run.state_changed', 'question.retracted']);

		questions.answerQuestion(s.db, user, s.id, { option: 2 });
		expect(s.followUps()).toMatchObject([{ state: 'cancelled' }, { state: 'queued' }]);
		expect(s.column()).toBe('implement');
	});

	it('cancels a running follow-up run that has not collected the answer yet, reopens the question and names the retracted answer on the ticket', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		const followUp = s.followUps()[0].id as number;
		runs.startRun(s.db, system, followUp);

		expect(questions.retractAnswer(s.db, user, s.id)).toEqual([followUp]);

		expect(s.answer()).toBeNull();
		expect(s.followUps()).toMatchObject([{ id: followUp, state: 'cancelled' }]);
		expect(s.comments().at(-1)?.body).toContain(`Durchlauf ${followUp} abgebrochen`);
	});

	it('cancels a follow-up run that already collected the answer, reopens the question with a fresh collection and names the retracted answer on the ticket', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		const followUp = s.followUps()[0].id as number;
		runs.startRun(s.db, system, followUp);
		questions.collectShownAnswer(s.db, followUp);
		const collectedAt = () =>
			s.db.prepare('SELECT collected_at FROM questions WHERE id = ?').get(s.id)!.collected_at;
		expect(collectedAt()).not.toBeNull();

		expect(questions.retractAnswer(s.db, user, s.id)).toEqual([followUp]);

		expect(s.answer()).toBeNull();
		expect(collectedAt()).toBeNull();
		expect(s.followUps()).toMatchObject([{ id: followUp, state: 'cancelled' }]);
		expect(s.comments().at(-2)).toMatchObject({ body: 'Antwort: 1. A' });
		expect(s.comments().at(-1)).toEqual({
			author_kind: 'system',
			author: 'system',
			body: `Antwort „1. A“ auf Frage ${s.id} zurückgenommen, Durchlauf ${followUp} abgebrochen. Was Durchlauf ${followUp} getan hat, steht in seinem Verlauf.`
		});
	});

	it('shows only the new answer to the next follow-up run, which continues the asking run and collects it once', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		const cancelled = s.followUps()[0].id as number;
		runs.startRun(s.db, system, cancelled);
		questions.collectShownAnswer(s.db, cancelled);
		questions.retractAnswer(s.db, user, s.id);
		expect(questions.uncollectedAnswer(s.db, s.ticketId)).toBeUndefined();

		questions.answerQuestion(s.db, user, s.id, { option: 2 });

		expect(questions.uncollectedAnswer(s.db, s.ticketId)).toMatchObject({ answer: { option: 2 } });
		const next = s.followUps()[1];
		expect(next).toMatchObject({ state: 'queued', resumed_from_run_id: s.pausedRun });
		runs.startRun(s.db, system, next.id as number);
		questions.collectShownAnswer(s.db, next.id as number);
		questions.collectShownAnswer(s.db, next.id as number);
		expect(s.comments().filter((c) => /^Antwort:/.test(c.body as string))).toEqual([
			{ author_kind: 'user', author: 'user', body: 'Antwort: 1. A' },
			{ author_kind: 'user', author: 'user', body: 'Antwort: 2. B' }
		]);
	});

	it('refuses to take the answer back once the follow-up run reported its step finished, and cancels nothing', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		const followUp = s.followUps()[0].id as number;
		runs.startRun(s.db, system, followUp);
		questions.collectShownAnswer(s.db, followUp);
		s.db.prepare("UPDATE runs SET step_result = 'done' WHERE id = ?").run(followUp);

		const refused = caught(() => questions.retractAnswer(s.db, user, s.id));

		expect(refused.code).toBe('answer_collected');
		expect(refused.message).toContain(`Durchlauf ${followUp}`);
		expect(refused.hint).toContain('zurück (r)');
		expect(s.answer()).toBe('{"option":1}');
		expect(s.followUps()).toMatchObject([{ id: followUp, state: 'running' }]);
	});

	it.each(['succeeded', 'failed', 'paused', 'cancelled'] as const)(
		'refuses to take the answer back after a follow-up run that collected it ended %s, and changes nothing',
		(end) => {
			const s = pausedAfterAsking();
			questions.answerQuestion(s.db, user, s.id, { option: 1 });
			const followUp = s.followUps()[0].id as number;
			runs.startRun(s.db, system, followUp);
			questions.collectShownAnswer(s.db, followUp);
			if (end === 'failed') failRun(s.db, followUp, s.ticketId, new Error('model_unreachable'));
			else runs.finishRun(s.db, system, followUp, { state: end });
			const commentsBefore = s.comments();

			const refused = caught(() => questions.retractAnswer(s.db, user, s.id));

			expect(refused.code).toBe('answer_collected');
			expect(refused.message).toContain(`Durchlauf ${followUp}`);
			expect(refused.hint).toContain('zurück (r)');
			expect(s.answer()).toBe('{"option":1}');
			expect(s.followUps()).toMatchObject([{ id: followUp, state: end }]);
			expect(s.comments()).toEqual(commentsBefore);
		}
	);

	it('does not cancel the run that asked the newest question when an older answer is taken back', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		const followUp = s.followUps()[0].id as number;
		runs.startRun(s.db, system, followUp);
		questions.collectShownAnswer(s.db, followUp);
		questions.requestHuman(s.db, { kind: 'agent', runId: followUp }, s.ticketId, {
			question: 'Und jetzt?'
		});

		expect(caught(() => questions.retractAnswer(s.db, user, s.id)).code).toBe('answer_collected');
		expect(s.followUps()).toMatchObject([{ id: followUp, state: 'running' }]);
	});

	it('still refuses to change an answer a started follow-up run works with, and names the way to take it back', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		runs.startRun(s.db, system, s.followUps()[0].id as number);

		const refused = caught(() => questions.answerQuestion(s.db, user, s.id, { option: 2 }));

		expect(refused.code).toBe('answer_in_use');
		expect(refused.hint).toContain('Antwort ändern (u)');
		expect(s.answer()).toBe('{"option":1}');
	});

	it('writes only the final answer to the history, as a comment of the human, when the agent collects it', () => {
		const s = pausedAfterAsking();
		const commentsBefore = s.comments();
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		questions.retractAnswer(s.db, user, s.id);
		questions.answerQuestion(s.db, user, s.id, { option: 2 });
		expect(s.comments()).toEqual(commentsBefore);

		const resumed: Actor = { kind: 'agent', runId: s.followUps()[1].id as number };
		questions.collectAnswer(s.db, resumed, s.ticketId);
		questions.collectAnswer(s.db, resumed, s.ticketId);

		expect(s.comments()).toEqual([
			...commentsBefore,
			{ author_kind: 'user', author: 'user', body: 'Antwort: 2. B' }
		]);
	});

	it('writes a free answer to the history as given', () => {
		const s = pausedAfterAsking();
		questions.answerQuestion(s.db, user, s.id, { text: 'Weder noch, C.' });
		questions.collectAnswer(s.db, { kind: 'agent', runId: s.pausedRun }, s.ticketId);
		expect(s.comments().at(-1)).toEqual({
			author_kind: 'user',
			author: 'user',
			body: 'Antwort: Weder noch, C.'
		});
	});

	it('leaves the ticket where the human moved it, and still continues the run', () => {
		const s = pausedAfterAsking();
		board.moveTicket(s.db, user, s.ticketId, s.columnId('critique'));
		questions.answerQuestion(s.db, user, s.id, { option: 1 });
		expect(s.column()).toBe('critique');
		expect(s.followUps()).toMatchObject([{ state: 'queued', column_id: s.columnId('critique') }]);
	});

	it.each([
		{
			case: 'a question no run asked',
			ask: (s: ReturnType<typeof setup>) =>
				questions.requestHuman(s.db, user, s.ticketId, { question: 'A oder B?' }).id,
			reason: 'die Frage stammt aus keinem Durchlauf'
		},
		{
			case: 'a run that is not paused',
			ask: (s: ReturnType<typeof setup>) => s.ask(),
			reason: 'Durchlauf 1 ist „queued“, nicht angehalten'
		},
		{
			case: 'a paused run whose profile was deleted',
			ask: (s: ReturnType<typeof setup>) => {
				runs.startRun(s.db, system, s.agent.runId!);
				const id = s.ask();
				runs.finishRun(s.db, system, s.agent.runId!, { state: 'paused' });
				runs.deleteProfile(s.db, user, s.profileId);
				return id;
			},
			reason: 'das Agent-Profil von Durchlauf 1 ist gelöscht'
		}
	])(
		'keeps the answer to $case, leaves the ticket in its step and says how to go on',
		({ ask, reason }) => {
			const s = setup('implement');
			const id = ask(s);

			questions.answerQuestion(s.db, user, id, { text: 'Ja' });

			expect(s.db.prepare('SELECT answer FROM questions WHERE id = ?').get(id)).toEqual({
				answer: '{"text":"Ja"}'
			});
			expect(s.column()).toBe('implement');
			expect(s.db.prepare('SELECT count(*) AS n FROM runs').get()).toEqual({ n: 1 });
			expect(s.comments().at(-1)).toEqual({
				author_kind: 'system',
				author: 'system',
				body: `Die Antwort auf Frage ${id} setzt keinen Durchlauf fort: ${reason}.\nAusweg: Starte einen Durchlauf für das Ticket, er liest die Antwort.`
			});
		}
	);
});

describe('the answer the next run shows and collects', () => {
	const options = [{ label: 'A' }, { label: 'B' }];

	it('is that of the newest question once it is answered and not yet collected', () => {
		const { db, ticketId, agent, ask } = setup();
		const id = ask(options);
		expect(questions.uncollectedAnswer(db, ticketId)).toBeUndefined();

		questions.answerQuestion(db, user, id, { option: 2 });
		expect(questions.uncollectedAnswer(db, ticketId)).toEqual({
			question: 'A oder B?',
			options,
			answer: { option: 2 }
		});

		questions.collectAnswer(db, agent, ticketId);
		expect(questions.uncollectedAnswer(db, ticketId)).toBeUndefined();
	});

	it('is never the answer of an older question while a newer one is open', () => {
		const { db, ticketId, agent, ask } = setup();
		const first = ask(options);
		questions.answerQuestion(db, user, first, { option: 1 });
		questions.requestHuman(db, agent, ticketId, { question: 'C oder D?' });

		expect(questions.uncollectedAnswer(db, ticketId)).toBeUndefined();
	});

	it('collects nothing, and writes no comment, when the answer is already collected or there is none', () => {
		const { db, ticketId, agent, ask, comments } = setup();
		const answerComments = () => comments().filter((c) => /^Antwort:/.test(c.body as string));
		const id = ask(options);
		questions.collectShownAnswer(db, agent.runId!);
		expect(answerComments()).toEqual([]);

		questions.answerQuestion(db, user, id, { option: 1 });
		questions.collectShownAnswer(db, agent.runId!);
		questions.collectShownAnswer(db, agent.runId!);
		expect(answerComments()).toHaveLength(1);
		expect(questions.uncollectedAnswer(db, ticketId)).toBeUndefined();
	});
});
