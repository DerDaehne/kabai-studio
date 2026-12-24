import { describe, expect, it } from 'vitest';
import { assemblePrompt, resumeHistoryOf } from '../agents/prompt';
import { migrate, openDb } from '../db';
import { subscribe, type StudioEvent } from '../events';
import { holdsUnannounced } from './announced';
import * as board from './board';
import type { Actor } from './core';
import { returnTicket, startTicket } from './intents';
import { answerQuestion, latestOpenQuestion } from './questions';
import * as runs from './runs';
import { setStaffing } from './staffing';
import { finishStep, queueNextStep, queueUnblockedSuccessors, type StepResult } from './steps';
import type { Step } from './variants';

const user: Actor = { kind: 'user' };
const system: Actor = { kind: 'system' };
const LIMITS = { global: 9, pools: { local: 9, cloud: 9, 'runner:box': 9 } };
const NOBODY = { model: null, coding: null, critique: null };

/** A software project with a workspace on `box`, a ticket that passes every exit condition and one local model. */
function setup() {
	const db = openDb(':memory:');
	migrate(db);
	const projectId = board.createProject(db, user, { key: 'ANN', name: 'Kette' }, 'software').id;
	runs.setWorkspace(db, user, projectId, { machine: 'box', workspace: 'app' });
	const model = (name: string, extra: Partial<runs.Profile> = {}) =>
		runs.createProfile(db, user, {
			name,
			executor: 'builtin',
			provider: 'openai-compatible',
			model: 'm',
			base_url: 'http://127.0.0.1:1',
			...extra
		}).id;
	const online = (name: string) => model(name, { provider: 'anthropic', pool: 'cloud' });
	const coder = (name: string) =>
		runs.createProfile(db, user, { name, executor: 'acp', agent: 'coder', pool: 'runner:box' }).id;
	const columnOf = (step: Step) => board.columns(db, projectId).find((c) => c.step === step)!.id;
	const ticket = () => {
		const { id } = board.createTicket(db, user, projectId, {
			title: 'Export',
			description: 'CSV export',
			size: 'S'
		});
		board.completeTasks(db, user, id, board.addTasks(db, user, id, ['Kriterium']).ids);
		return id;
	};
	const newest = (ticketId: number) =>
		db
			.prepare(
				`SELECT r.id, r.state, r.agent_profile_id AS profile, c.step FROM runs r
				JOIN columns c ON c.id = r.column_id WHERE r.ticket_id = ? ORDER BY r.id DESC LIMIT 1`
			)
			.get(ticketId) as { id: number; state: string; profile: number; step: Step };
	/** Claims as the runner does: undefined while nothing may start. */
	const claim = () => runs.claimRun(db, system, LIMITS, new Date(), holdsUnannounced);
	/** Ends the claimed run's step and queues the chain's next run. */
	const finish = (ticketId: number, result: StepResult = 'done') => {
		const { id } = newest(ticketId);
		const outcome = finishStep(db, { kind: 'agent', runId: id }, ticketId, {
			result,
			summary: 'Handoff'
		});
		runs.finishRun(db, system, id, { state: outcome.then === 'human' ? 'paused' : 'succeeded' });
		queueNextStep(db, id);
	};
	/** Claims and finishes one step per result. */
	const work = (ticketId: number, ...results: StepResult[]) => {
		for (const result of results) {
			expect(claim()).toBeDefined();
			finish(ticketId, result);
		}
	};
	const comments = (ticketId: number) =>
		db
			.prepare('SELECT body FROM comments WHERE ticket_id = ? ORDER BY id')
			.all(ticketId)
			.map((row) => row.body as string);
	const asked = (ticketId: number) => latestOpenQuestion(db, ticketId);
	const answer = (ticketId: number, option: number) =>
		answerQuestion(db, user, asked(ticketId)!.id, { option });
	/** The next step was not started; the ticket waits for the human's answer. */
	const expectHeld = (ticketId: number, question: string) => {
		expect(claim()).toBeUndefined();
		expect(newest(ticketId).state).toBe('paused');
		expect(asked(ticketId)?.question).toContain(question);
	};
	return {
		db,
		projectId,
		model,
		online,
		coder,
		columnOf,
		ticket,
		newest,
		claim,
		finish,
		work,
		comments,
		asked,
		answer,
		expectHeld
	};
}

describe('a running chain and who was announced at its start', () => {
	it('asks before a coding agent that came after the start implements', () => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		s.work(id, 'done');
		s.coder('Coder');
		s.work(id, 'done');

		s.expectHeld(id, 'Coder · on box');
		expect(s.newest(id).step).toBe('implement');
	});

	it('asks before the online profile that stands in for the deleted one, after an approval too', () => {
		const s = setup();
		const local = s.model('Lokal');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, model: local });
		const [predecessor, id] = [s.ticket(), s.ticket()];
		startTicket(s.db, user, id);
		const { id: refining } = s.claim()!;
		const agent: Actor = { kind: 'agent', runId: refining };
		finishStep(s.db, agent, id, { result: 'done', summary: 'Handoff' });
		runs.finishRun(s.db, system, refining, { state: 'succeeded' });
		// the approval the chain waits for comes up between the step and the next one
		board.linkRelation(s.db, user, predecessor, id, 'blocks');
		queueNextStep(s.db, refining);
		s.online('Wolke');
		runs.deleteProfile(s.db, user, local);
		board.moveTicket(s.db, user, predecessor, s.columnOf('done'));
		queueUnblockedSuccessors(s.db, predecessor);

		s.expectHeld(id, 'Wolke · online');
	});

	it('asks after an answer too, keeps the answer in the history and what the run before left in reach', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		const first = s.claim()!.id;
		const agent: Actor = { kind: 'agent', runId: first };
		s.db
			.prepare(
				`INSERT INTO run_events (run_id, seq, type, payload, idempotency_key)
				VALUES (?1, 2, 'message', '{"step":1,"text":"erster Schritt"}', 'a'),
					(?1, 3, 'log', '{"step":1,"kind":"step"}', 'b')`
			)
			.run(first);
		runs.appendEvent(s.db, system, first, {
			type: 'message',
			key: 'handoff',
			payload: { text: 'halb fertig' }
		});
		finishStep(s.db, agent, id, { result: 'blocked', summary: 'CSV oder JSON?' });
		runs.finishRun(s.db, system, first, { state: 'paused' });
		runs.updateProfile(s.db, user, local, { provider: 'anthropic', pool: 'cloud' });
		answerQuestion(s.db, user, s.asked(id)!.id, { text: 'CSV' });

		s.expectHeld(id, 'Lokal · online');
		expect(s.comments(id)).toContain('Antwort: CSV');

		// changed once more between the yes and the start, so it is asked a second time
		s.answer(id, 1);
		runs.updateProfile(s.db, user, local, { model: 'other' });
		s.expectHeld(id, 'Lokal · online');
		s.answer(id, 1);
		const resumed = s.claim()!.id;
		expect(JSON.stringify(resumeHistoryOf(s.db, resumed, 10_000))).toContain('erster Schritt');
		const profile = runs.getProfile(s.db, local);
		const { user: prompt } = assemblePrompt(s.db, { id: resumed, ticketId: id, profile });
		expect(prompt).toContain('halb fertig');
	});

	it('starts fresh after a yes when the held run was meant to start fresh', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		const first = s.claim()!.id;
		s.db
			.prepare(
				`INSERT INTO run_events (run_id, seq, type, payload, idempotency_key)
				VALUES (?1, 2, 'message', '{"step":1,"text":"erster Schritt"}', 'a'),
					(?1, 3, 'log', '{"step":1,"kind":"step"}', 'b')`
			)
			.run(first);
		runs.finishRun(s.db, system, first, { state: 'paused' });
		runs.createRun(s.db, user, {
			ticketId: id,
			profileId: local,
			resumedFromRunId: first,
			resumeReason: 'recovery'
		});
		runs.updateProfile(s.db, user, local, { pool: 'cloud' });
		s.expectHeld(id, 'Lokal · online');
		s.answer(id, 1);

		expect(resumeHistoryOf(s.db, s.claim()!.id, 10_000)).toBeUndefined();
	});

	it('asks when a review sends the ticket back to someone new', () => {
		const s = setup();
		const coder = s.coder('Coder');
		s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		s.work(id, 'done', 'done', 'done');
		runs.updateProfile(s.db, user, coder, { agent: 'other' });
		s.work(id, 'back');

		s.expectHeld(id, 'Coder · on box');
		expect(s.newest(id).step).toBe('implement');
	});

	it('goes on with the named profile after yes and does not ask about it again', () => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		const wolke = s.online('Wolke');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, model: wolke });
		s.work(id, 'done');
		s.expectHeld(id, 'Wolke · online');

		expect(s.answer(id, 1)).toEqual({ resumesRun: true });
		s.work(id, 'done');
		expect(s.claim()).toMatchObject({ profile: { name: 'Wolke' } });
		expect(s.asked(id)).toBeUndefined();
	});

	it('leaves the ticket stopped after no, and a new start announces who works then', () => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		const wolke = s.online('Wolke');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, model: wolke });
		s.work(id, 'done');
		s.expectHeld(id, 'Wolke · online');

		expect(s.answer(id, 2)).toEqual({ resumesRun: false });
		expect(s.claim()).toBeUndefined();

		startTicket(s.db, user, id);
		expect(s.claim()).toMatchObject({ profile: { name: 'Wolke' } });
	});

	it('goes on with another local model without cost and names the change once', () => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		const other = s.model('Zweitmodell');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, model: other });
		s.work(id, 'done', 'done', 'done');

		expect(s.asked(id)).toBeUndefined();
		const named = s.comments(id).filter((body) => body.includes('Zweitmodell · local'));
		expect(named).toHaveLength(1);
		expect(named[0]).toContain('costs nothing');
	});

	it.each([
		['moved online', { pool: 'cloud' }],
		['given another provider', { provider: 'anthropic' }]
	])('asks about a profile %s under the same name', (_, patch: Partial<runs.Profile>) => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, local, patch);

		s.expectHeld(id, 'Lokal · ');
	});

	it('asks before the local pool sends the ticket to an address outside the own network', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, local, { base_url: 'https://models.example.com/v1' });

		s.expectHeld(id, 'Lokal · online (models.example.com)');
		expect(s.comments(id).join()).not.toContain('costs nothing');
	});

	it('goes on with a model server in the home network', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, local, { base_url: 'http://172.16.0.20:8080/v1' });

		expect(s.claim()).toBeDefined();
		expect(s.asked(id)).toBeUndefined();
	});

	it('holds every queued run that needs a yes, not only the first of them', () => {
		const s = setup();
		const local = s.model('Lokal');
		const ids = [s.ticket(), s.ticket()];
		for (const id of ids) startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, local, { pool: 'cloud' });

		expect(s.claim()).toBeUndefined();
		expect(ids.map((id) => s.newest(id).state)).toEqual(['paused', 'paused']);
		for (const id of ids) expect(s.asked(id)).toBeDefined();
	});

	it('tells that the held run went from queued to paused', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, local, { pool: 'cloud' });
		const events: StudioEvent[] = [];
		const unsubscribe = subscribe((event) => events.push(event));
		try {
			expect(s.claim()).toBeUndefined();
		} finally {
			unsubscribe();
		}

		expect(events).toContainEqual(
			expect.objectContaining({ type: 'run.state_changed', from: 'queued', to: 'paused' })
		);
	});

	it('asks about another online model in the same profile', () => {
		const s = setup();
		const wolke = s.online('Wolke');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, wolke, { model: 'expensive' });

		s.expectHeld(id, 'Wolke · online (api.anthropic.com)');
	});

	it('forgets whom an earlier start had named', () => {
		const s = setup();
		const wolke = s.online('Wolke');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, wolke, { model: 'second' });
		s.expectHeld(id, 'Wolke · online');
		s.answer(id, 2);
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, wolke, { model: 'm' });

		s.expectHeld(id, 'Wolke · online');
	});

	it('takes returning a ticket for a new announcement', () => {
		const s = setup();
		const wolke = s.online('Wolke');
		const id = s.ticket();
		startTicket(s.db, user, id);
		s.work(id, 'done', 'done', 'done', 'done');
		runs.updateProfile(s.db, user, wolke, { model: 'second' });
		returnTicket(s.db, user, id, 'Bitte noch einmal');

		expect(s.claim()).toBeDefined();
		expect(s.asked(id)).toBeUndefined();
	});

	it('takes no answer in the human own words for its question', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, local, { pool: 'cloud' });
		s.expectHeld(id, 'Lokal · online');

		expect(() => answerQuestion(s.db, user, s.asked(id)!.id, { text: 'ja' })).toThrow(
			expect.objectContaining({ code: 'invalid_answer' })
		);
		expect(s.asked(id)).toBeDefined();
		expect(s.claim()).toBeUndefined();
	});

	it('names a local model that was given another address under the same name', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, local, { base_url: 'http://127.0.0.1:2' });
		s.work(id, 'done');

		expect(s.comments(id).join()).toContain('Lokal · local works on this ticket from now on');
	});

	it('takes a renamed profile for the same one', () => {
		const s = setup();
		const wolke = s.online('Wolke');
		const id = s.ticket();
		startTicket(s.db, user, id);
		runs.updateProfile(s.db, user, wolke, { name: 'Himmel' });

		expect(s.claim()).toBeDefined();
		expect(s.asked(id)).toBeUndefined();
	});

	it('asks in the language the start came from', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id, undefined, undefined, 'de');
		runs.updateProfile(s.db, user, local, { pool: 'cloud' });

		s.expectHeld(id, 'Jetzt wäre Lokal · online (127.0.0.1) dran.');
		expect(s.asked(id)!.options.map((option) => option.label)).toEqual([
			'Ja, damit weitermachen',
			'Nein, anhalten'
		]);
	});

	it('starts a chain without a recorded announcement as before', () => {
		const s = setup();
		const local = s.model('Lokal');
		const id = s.ticket();
		board.moveTicket(s.db, user, id, s.columnOf('refine'));
		runs.createRun(s.db, user, { ticketId: id, profileId: local });
		runs.updateProfile(s.db, user, local, { provider: 'anthropic', pool: 'cloud' });

		expect(s.claim()).toBeDefined();
		expect(s.asked(id)).toBeUndefined();
	});
});

it('tells open pages that a staffing was saved', () => {
	const s = setup();
	const events: StudioEvent[] = [];
	const unsubscribe = subscribe((event) => events.push(event));
	try {
		setStaffing(s.db, user, s.projectId, NOBODY);
	} finally {
		unsubscribe();
	}

	expect(events).toMatchObject([{ type: 'project.staffed', projectId: s.projectId }]);
});
