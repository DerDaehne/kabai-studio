import { describe, expect, it } from 'vitest';
import { migrate, openDb } from '../db';
import * as board from './board';
import * as notes from './notes';
import { DomainError, type Actor } from './core';
import { resumeRun, pauseRun } from './halt';
import { returnTicket, startTicket } from './intents';
import { answerQuestion, latestOpenQuestion } from './questions';
import * as runs from './runs';
import { planFrom, shownKey } from '#lib/worker.ts';
import {
	profileForStep,
	projectStaff,
	projectStaffs,
	setStaffing,
	STAFF_ROLES,
	StaffingChanged,
	type Staffing
} from './staffing';
import { finishStep, queueNextStep, type StepResult } from './steps';
import type { Step, Variant } from './variants';

const user: Actor = { kind: 'user' };
const system: Actor = { kind: 'system' };
const HOME = { machine: 'box', workspace: 'app' };
const NOBODY: Staffing = { model: null, coding: null, critique: null };

const chosenStaff = (db: Parameters<typeof projectStaff>[0], projectId: number) => {
	const staff = projectStaff(db, projectId);
	return Object.fromEntries(STAFF_ROLES.map((role) => [role, staff.chosen(role)?.id ?? null]));
};

/** A software project with a workspace on `box`, and a ticket that passes every exit condition. */
function setup(variant: Variant = 'software') {
	const db = openDb(':memory:');
	migrate(db);
	const projectId = board.createProject(db, user, { key: 'STF', name: 'Besetzung' }, variant).id;
	if (variant === 'software') runs.setWorkspace(db, user, projectId, HOME);
	const model = (name: string) =>
		runs.createProfile(db, user, {
			name,
			executor: 'builtin',
			provider: 'openai-compatible',
			model: 'm',
			base_url: 'http://127.0.0.1:1'
		}).id;
	const agent = (name: string, machine = HOME.machine) =>
		runs.createProfile(db, user, {
			name,
			executor: 'acp',
			agent: 'coder',
			pool: `runner:${machine}`
		}).id;
	const columnOf = (step: Step) => board.columns(db, projectId).find((c) => c.step === step)!.id;
	const ticket = (step: Step = 'backlog') => {
		const { id } = board.createTicket(db, user, projectId, {
			title: 'Export',
			description: 'CSV export',
			size: 'S',
			column_id: columnOf(step)
		});
		board.completeTasks(db, user, id, board.addTasks(db, user, id, ['Kriterium']).ids);
		return id;
	};
	const newest = (ticketId: number) =>
		db
			.prepare(
				`SELECT r.id, r.agent_profile_id AS profile, c.step FROM runs r
				JOIN columns c ON c.id = r.column_id WHERE r.ticket_id = ? ORDER BY r.id DESC LIMIT 1`
			)
			.get(ticketId) as { id: number; profile: number; step: Step };
	/** Lets the newest run finish its step and follows the chain, as the runner does. */
	const work = (ticketId: number, result: StepResult = 'done') => {
		const { id } = newest(ticketId);
		runs.startRun(db, system, id);
		const outcome = finishStep(db, { kind: 'agent', runId: id }, ticketId, {
			result,
			summary: 'Handoff'
		});
		runs.finishRun(db, system, id, { state: outcome.then === 'human' ? 'paused' : 'succeeded' });
		queueNextStep(db, id);
		return newest(ticketId);
	};
	/** Who worked each step, from the start until the chain stops. */
	const chainOf = (ticketId: number) => {
		startTicket(db, user, ticketId);
		const seen: [Step, number][] = [];
		let run = newest(ticketId);
		while (seen.length < 6) {
			seen.push([run.step, run.profile]);
			const next = work(ticketId);
			if (next.id === run.id) break;
			run = next;
		}
		return seen;
	};
	const lastComment = (ticketId: number) =>
		db
			.prepare('SELECT body FROM comments WHERE ticket_id = ? ORDER BY id DESC LIMIT 1')
			.get(ticketId)!.body as string;
	return { db, projectId, model, agent, ticket, newest, work, chainOf, columnOf, lastComment };
}

describe('who works which step', () => {
	it('gives refining, planning and review to the model profile and implementing to the coding agent', () => {
		const s = setup();
		const model = s.model('Lokal');
		const coder = s.agent('Coder');

		expect(s.chainOf(s.ticket())).toEqual([
			['refine', model],
			['plan', model],
			['implement', coder],
			['critique', model]
		]);
	});

	it('lets the coding agent do every step while there is no model profile at all', () => {
		const s = setup();
		const coder = s.agent('Coder');

		expect(s.chainOf(s.ticket())).toEqual([
			['refine', coder],
			['plan', coder],
			['implement', coder],
			['critique', coder]
		]);
	});

	it('uses the model profile for every step without a coding agent', () => {
		const s = setup();
		const model = s.model('Lokal');

		expect(s.chainOf(s.ticket()).map(([, profile]) => profile)).toEqual([
			model,
			model,
			model,
			model
		]);
	});

	it('uses the model profile for every step without a workspace', () => {
		const s = setup();
		const model = s.model('Lokal');
		s.agent('Coder');
		runs.setWorkspace(s.db, user, s.projectId, null);

		expect(profileForStep(s.db, s.projectId, 'implement')).toBe(model);
	});

	it.each(['knowledge', 'direct'] as const)(
		'never implements with a coding agent in %s',
		(variant) => {
			const s = setup(variant);
			const model = s.model('Lokal');
			s.agent('Coder');
			// a project that once was software may still hold a workspace
			s.db.prepare("UPDATE projects SET machine = 'box', workspace = 'app'").run();

			expect(profileForStep(s.db, s.projectId, 'implement')).toBe(model);
		}
	);

	it('forgets the coding agent once its machine no longer holds the workspace', () => {
		const s = setup();
		const model = s.model('Lokal');
		const coder = s.agent('Coder');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, coding: coder });

		runs.setWorkspace(s.db, user, s.projectId, { machine: 'laptop', workspace: 'app' });

		expect(profileForStep(s.db, s.projectId, 'implement')).toBe(model);
		expect(chosenStaff(s.db, s.projectId).coding).toBeNull();
	});

	it('takes the chosen profiles over the last used and the first by name', () => {
		const s = setup();
		s.model('Alpha');
		s.agent('Alpha coder');
		const [model, coder, critic] = [s.model('Zeta'), s.agent('Zeta coder'), s.model('Kritiker')];
		setStaffing(s.db, user, s.projectId, { model, coding: coder, critique: critic });

		expect(s.chainOf(s.ticket())).toEqual([
			['refine', model],
			['plan', model],
			['implement', coder],
			['critique', critic]
		]);
	});

	it('does not let the review profile become the model profile by having reviewed last', () => {
		const s = setup();
		const model = s.model('Lokal');
		const critic = s.model('Zweite Meinung');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, critique: critic });
		s.chainOf(s.ticket());

		expect(profileForStep(s.db, s.projectId, 'refine')).toBe(model);
	});

	it('falls back to the default when a chosen profile is deleted, and the chain goes on', () => {
		const s = setup();
		const model = s.model('Alpha');
		const chosen = s.model('Zeta');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, model: chosen });
		const id = s.ticket();
		startTicket(s.db, user, id);
		const first = s.newest(id);
		runs.startRun(s.db, system, first.id);
		finishStep(s.db, { kind: 'agent', runId: first.id }, id, {
			result: 'done',
			summary: 'Umfang'
		});
		runs.finishRun(s.db, system, first.id, { state: 'succeeded' });

		runs.deleteProfile(s.db, user, chosen);
		queueNextStep(s.db, first.id);

		expect(s.newest(id)).toMatchObject({ step: 'plan', profile: model });
		expect(chosenStaff(s.db, s.projectId)).toEqual(NOBODY);
	});

	it('says on the ticket that nobody can work the next step once the last profile is gone', () => {
		const s = setup();
		const only = s.model('Lokal');
		const id = s.ticket();
		startTicket(s.db, user, id);
		const first = s.newest(id);
		runs.startRun(s.db, system, first.id);
		finishStep(s.db, { kind: 'agent', runId: first.id }, id, {
			result: 'done',
			summary: 'Umfang'
		});
		runs.finishRun(s.db, system, first.id, { state: 'succeeded' });
		runs.deleteProfile(s.db, user, only);

		expect(queueNextStep(s.db, first.id)).toBeUndefined();
		expect(s.lastComment(id)).toMatch(/kein Agent-Profil[\s\S]*Ausweg: /);
	});
});

describe('the staff of all projects at once', () => {
	it('keeps the profile each project used last apart', () => {
		const s = setup();
		const alpha = s.model('Alpha');
		const zeta = s.model('Zeta');
		const other = board.createProject(s.db, user, { key: 'OTH', name: 'Other' }).id;
		const column = board.columns(s.db, other).find((c) => c.step === 'implement')!.id;
		const theirs = board.createTicket(s.db, user, other, { title: 'T', column_id: column }).id;
		runs.createRun(s.db, user, { ticketId: s.ticket('implement'), profileId: alpha });
		runs.createRun(s.db, user, { ticketId: theirs, profileId: zeta });

		const staffs = projectStaffs(s.db);

		expect(staffs.get(s.projectId)!.worker('refine')!.id).toBe(alpha);
		expect(staffs.get(other)!.worker('refine')!.id).toBe(zeta);
	});
});

describe('a profile picked for one run', () => {
	it('works this run only; the next step and the next start follow the staffing', () => {
		const s = setup();
		const usual = s.model('Alpha');
		const picked = s.model('Zeta');
		const id = s.ticket();

		startTicket(s.db, user, id, picked);

		expect(s.newest(id).profile).toBe(picked);
		expect(s.work(id)).toMatchObject({ step: 'plan', profile: usual });
		expect(profileForStep(s.db, s.projectId, 'refine')).toBe(usual);
	});

	it('stays with its continuation after a pause, which still does not count as use', () => {
		const s = setup();
		const usual = s.model('Alpha');
		const picked = s.model('Zeta');
		const id = s.ticket();
		const { runId } = startTicket(s.db, user, id, picked);
		runs.startRun(s.db, system, runId);
		pauseRun(s.db, user, runId);

		resumeRun(s.db, user, runId);

		expect(s.newest(id)).toMatchObject({ profile: picked });
		expect(profileForStep(s.db, s.projectId, 'refine')).toBe(usual);
	});

	it('stays with the continuation after an answered question', () => {
		const s = setup();
		s.model('Alpha');
		const picked = s.model('Zeta');
		const id = s.ticket();
		const { runId } = startTicket(s.db, user, id, picked);
		runs.startRun(s.db, system, runId);
		finishStep(s.db, { kind: 'agent', runId }, id, { result: 'blocked', summary: 'CSV?' });
		runs.finishRun(s.db, system, runId, { state: 'paused' });

		answerQuestion(s.db, user, latestOpenQuestion(s.db, id)!.id, { text: 'ja' });

		expect(s.newest(id).id).toBeGreaterThan(runId);
		expect(s.newest(id).profile).toBe(picked);
	});

	it('is not one-off when it is the staffed profile anyway', () => {
		const s = setup();
		s.model('Alpha');
		const id = s.ticket();
		const { runId } = startTicket(s.db, user, id, profileForStep(s.db, s.projectId, 'refine'));

		expect(s.db.prepare('SELECT one_off_profile AS o FROM runs WHERE id = ?').get(runId)).toEqual({
			o: 0
		});
	});
});

describe('returning a ticket', () => {
	it('starts implementing again with the coding agent', () => {
		const s = setup();
		s.model('Lokal');
		const coder = s.agent('Coder');
		const id = s.ticket('acceptance');

		returnTicket(s.db, user, id, 'Spalte fehlt');

		expect(s.newest(id)).toMatchObject({ step: 'implement', profile: coder });
	});
});

describe('the review handoff', () => {
	const NOTE = 'Geprüft hat dasselbe Profil';

	it('says when the review ran on the profile that did the work', () => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket('implement');
		startTicket(s.db, user, id);
		s.work(id);

		s.work(id);

		expect(s.lastComment(id)).toBe(
			'Handoff\n\nHinweis: Geprüft hat dasselbe Profil („Lokal“), das auch die Arbeit gemacht hat. Ein Prüf-Profil auf der Projektseite gibt einen zweiten Blick.'
		);
	});

	it.each(['a review profile', 'a coding agent as author'])('stays quiet with %s', (who) => {
		const s = setup();
		s.model('Lokal');
		if (who === 'a review profile')
			setStaffing(s.db, user, s.projectId, { ...NOBODY, critique: s.model('Zweite Meinung') });
		else s.agent('Coder');
		const id = s.ticket('implement');
		startTicket(s.db, user, id);
		s.work(id);

		s.work(id);

		expect(s.lastComment(id)).not.toContain(NOTE);
	});

	it('is not added to the handoff of the work itself, not even after a review sent it back', () => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket('implement');
		startTicket(s.db, user, id);
		s.work(id);
		expect(s.lastComment(id)).toBe('Handoff');
		s.work(id, 'back');

		s.work(id);

		expect(s.lastComment(id)).toBe('Handoff');
	});
});

describe('choosing the staffing', () => {
	it('is only the human’s', () => {
		const s = setup();
		expect(() => setStaffing(s.db, { kind: 'agent', runId: 1 }, s.projectId, NOBODY)).toThrow(
			expect.objectContaining({ code: 'requires_human' })
		);
	});

	it.each([
		['a coding agent as model profile', 'model', 'agent'],
		['a coding agent as review profile', 'critique', 'agent'],
		['a model as coding agent', 'coding', 'model'],
		['a coding agent of another machine', 'coding', 'elsewhere']
	] as const)('refuses %s and keeps what was saved', (_, role, kind) => {
		const s = setup();
		const ids = {
			model: s.model('Lokal'),
			agent: s.agent('Coder'),
			elsewhere: s.agent('Fern', 'laptop')
		};

		let refusal: unknown;
		try {
			setStaffing(s.db, user, s.projectId, { ...NOBODY, [role]: ids[kind] });
		} catch (err) {
			refusal = err;
		}

		expect(refusal).toBeInstanceOf(DomainError);
		expect((refusal as DomainError).code).toBe('profile_not_fitting');
		expect(chosenStaff(s.db, s.projectId)).toEqual(NOBODY);
	});
});

describe('the plan of a start', () => {
	const names = (plan: { name: string }[]) => plan.map((worker) => worker.name);
	const cloud = (s: ReturnType<typeof setup>, name: string) =>
		runs.createProfile(s.db, user, {
			name,
			executor: 'builtin',
			provider: 'anthropic',
			model: 'm',
			pool: 'cloud'
		}).id;

	it('names who starts and who implements later', () => {
		const s = setup();
		s.model('Lokal');
		s.agent('Coder');

		const { plan } = startTicket(s.db, user, s.ticket());

		expect(plan.map(({ name, machine, local }) => ({ name, machine, local }))).toEqual([
			{ name: 'Lokal', machine: null, local: true },
			{ name: 'Coder', machine: 'box', local: false }
		]);
	});

	it('names an online reviewer behind a local start', () => {
		const s = setup();
		const model = s.model('Lokal');
		setStaffing(s.db, user, s.projectId, { model, coding: null, critique: cloud(s, 'Wolke') });

		expect(names(startTicket(s.db, user, s.ticket()).plan)).toEqual(['Lokal', 'Wolke']);
	});

	it('names the online profile that goes on after a local pick', () => {
		const s = setup();
		const local = s.model('Lokal');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, model: cloud(s, 'Wolke') });

		expect(names(startTicket(s.db, user, s.ticket(), local).plan)).toEqual(['Lokal', 'Wolke']);
	});

	it('names the steps a review can send the ticket back to', () => {
		const s = setup();
		const model = cloud(s, 'Wolke');
		const critique = s.model('Zweite Meinung');
		setStaffing(s.db, user, s.projectId, { model, coding: null, critique });
		s.agent('Coder');

		const { plan } = startTicket(s.db, user, s.ticket('implement'));

		expect(names(plan)).toEqual(['Coder', 'Zweite Meinung', 'Wolke']);
	});

	const shownFor = (s: ReturnType<typeof setup>, step: Step) => {
		const staff = projectStaff(s.db, s.projectId);
		return shownKey(planFrom(undefined, staff.chain(step)));
	};
	const queued = (s: ReturnType<typeof setup>) =>
		s.db.prepare('SELECT count(*) AS n FROM runs').get()!.n;

	it('starts what was shown', () => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket();

		startTicket(s.db, user, id, undefined, shownFor(s, 'backlog'));

		expect(queued(s)).toBe(1);
	});

	it.each([
		['the staffing changed', (s: ReturnType<typeof setup>) => cloudStaff(s)],
		[
			'the shown profile went online',
			(s: ReturnType<typeof setup>) => s.db.exec("UPDATE agent_profiles SET pool = 'cloud'")
		]
	])('starts nothing and moves nothing once %s', (_, change) => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket();
		const shown = shownFor(s, 'backlog');
		change(s);

		expect(() => startTicket(s.db, user, id, undefined, shown)).toThrow(StaffingChanged);
		expect(queued(s)).toBe(0);
		expect(board.ticket(s.db, id).column_step).toBe('backlog');
	});

	function cloudStaff(s: ReturnType<typeof setup>) {
		setStaffing(s.db, user, s.projectId, { ...NOBODY, model: cloud(s, 'Wolke') });
	}

	it('refuses a picked profile that was deleted after it was shown, with a way out for a human', () => {
		const s = setup();
		s.model('Alpha');
		const picked = s.model('Zeta');
		const id = s.ticket();
		const staff = projectStaff(s.db, s.projectId);
		const shown = shownKey(planFrom(staff.planned(picked), staff.chain('backlog')));
		runs.deleteProfile(s.db, user, picked);

		expect(() => startTicket(s.db, user, id, picked, shown)).toThrow(
			expect.objectContaining({
				code: 'staffing_changed',
				hint: expect.stringContaining('starte dann noch einmal')
			})
		);
	});

	it('gives nothing back once the shown implementer changed', () => {
		const s = setup();
		s.model('Lokal');
		const id = s.ticket('acceptance');
		const shown = shownFor(s, 'implement');
		s.agent('Coder');

		expect(() => returnTicket(s.db, user, id, 'Spalte fehlt', shown)).toThrow(StaffingChanged);
		expect(queued(s)).toBe(0);
		expect(board.ticket(s.db, id).column_step).toBe('acceptance');
		expect(s.db.prepare('SELECT count(*) AS n FROM comments').get()).toEqual({ n: 0 });
	});
});

describe('no profile at all', () => {
	it('points a software project with only a coding agent at the workspace', () => {
		const s = setup();
		runs.setWorkspace(s.db, user, s.projectId, null);
		s.agent('Coder');

		expect(() => startTicket(s.db, user, s.ticket())).toThrow(
			expect.objectContaining({
				code: 'no_profile',
				hint: expect.stringContaining('unter „Workspace“')
			})
		);
	});
});

describe('the review handoff across rounds', () => {
	const NOTE = 'Geprüft hat dasselbe Profil';

	it('counts a draft as the work that was reviewed', () => {
		const s = setup('knowledge');
		s.model('Lokal');
		const id = s.ticket('draft');
		const noteId = notes.createNote(s.db, user, {
			slug: 'ergebnis',
			title: 'Ergebnis',
			body: 'Text',
			projectIds: [s.projectId]
		}).id;
		notes.linkTicket(s.db, user, noteId, id, 'documents');
		startTicket(s.db, user, id);
		s.work(id);

		s.work(id);

		expect(s.lastComment(id)).toContain(NOTE);
	});

	it('compares with whoever did the work last', () => {
		const s = setup();
		const alpha = s.model('Alpha');
		const zeta = s.model('Zeta');
		setStaffing(s.db, user, s.projectId, { ...NOBODY, model: alpha });
		const id = s.ticket('implement');
		startTicket(s.db, user, id);
		s.work(id);
		s.work(id, 'back');
		// the queued rework runs on Zeta, the review after it on Alpha again
		s.db
			.prepare("UPDATE runs SET agent_profile_id = ? WHERE ticket_id = ? AND state = 'queued'")
			.run(zeta, id);
		s.work(id);

		s.work(id);

		expect(s.lastComment(id)).not.toContain(NOTE);
	});

	it('does not count an implementing run that never finished its step', () => {
		const s = setup();
		s.model('Alpha');
		const zeta = s.model('Zeta');
		const id = s.ticket('implement');
		startTicket(s.db, user, id);
		s.work(id);
		const fail = (runId: number) => {
			runs.startRun(s.db, system, runId);
			runs.finishRun(s.db, system, runId, { state: 'failed', error: 'weg' });
		};
		fail(s.newest(id).id);
		board.moveTicket(s.db, user, id, s.columnOf('implement'));
		fail(startTicket(s.db, user, id, zeta).runId);
		board.moveTicket(s.db, user, id, s.columnOf('critique'));
		startTicket(s.db, user, id);

		s.work(id);

		expect(s.lastComment(id)).toContain(NOTE);
	});
});
