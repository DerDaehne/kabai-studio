import type { DatabaseSync } from 'node:sqlite';
import type { StudioEvent } from '../events';
import {
	appendComment,
	applyMove,
	blockingPredecessors,
	columns,
	ticket,
	writeMove,
	type Predecessor,
	type Ticket
} from './board';
import { DomainError, stepName, tx, type Actor } from './core';
import { abandonHaltedRuns, createRun, notInWork, prioritizeRun } from './runs';
import { FALLBACK_LOCALE, type Locale } from '../../i18n/index.ts';
import type { PlannedWorker } from '#lib/worker.ts';
import { announce } from './announced';
import { assertShown, noProfile, projectStaff } from './staffing';

type Emit = (event: StudioEvent) => void;

// The human's intents: each is one call and needs no knowledge of the variant's columns.

function requireHuman(actor: Actor, intent: string) {
	if (actor.kind === 'user') return;
	throw new DomainError(
		'requires_human',
		`${intent} ist Sache des Menschen.`,
		'Beende deinen Schritt mit finish_step; wie es danach weitergeht, entscheidet Studio oder der Mensch.'
	);
}

/**
 * „Starten“: moves a backlog ticket into the first work step of its variant and queues its run ahead of background work;
 * a ticket already in a work step only gets the run. The human may start a blocked ticket on purpose, so the answer
 * names its open predecessors instead of refusing.
 */
export function startTicket(
	db: DatabaseSync,
	actor: Actor,
	ticketId: number,
	profileId?: number,
	shown?: string,
	language: Locale = FALLBACK_LOCALE
): { runId: number; plan: PlannedWorker[]; predecessors: Predecessor[] } {
	return tx(db, (emit) => {
		requireHuman(actor, '„Starten“');
		const t = ticket(db, ticketId);
		if (t.column_phase !== 'open' && t.column_phase !== 'work') throw notInWork(actor, t);
		if (t.column_phase === 'open') {
			const cols = columns(db, t.project_id);
			writeMove(
				db,
				emit,
				actor,
				t,
				cols.find((c) => c.phase === 'work')!
			);
		}
		const run = queueRunForHuman(db, emit, actor, t, language, profileId, shown);
		return { ...run, predecessors: blockingPredecessors(db, t.id) };
	});
}

/** „freigeben“: from acceptance to done; open tasks, open children or a missing note refuse it with a way out. */
export function acceptTicket(db: DatabaseSync, actor: Actor, ticketId: number) {
	tx(db, (emit) => {
		requireHuman(actor, 'Freigeben');
		const t = ticket(db, ticketId);
		if (t.column_phase !== 'acceptance')
			throw new DomainError(
				'not_in_acceptance',
				`${t.ref} liegt in „${stepName(actor, t.column_step)}“, nicht in der Freigabe.`,
				'Freigeben geht, sobald „Prüfen“ bestanden ist und das Ticket in der Freigabe liegt.'
			);
		abandonHaltedRuns(db, emit, actor, t, `du hast ${t.ref} freigegeben`);
		const done = columns(db, t.project_id).find((c) => c.phase === 'done')!;
		applyMove(db, emit, actor, t, done.id);
	});
}

/**
 * „zurückgeben“: sends an accepted or finished ticket with the human's comment back to the work step before the
 * critique. The ticket stops counting as finished for its successors, and the chain runs again from there.
 */
export function returnTicket(
	db: DatabaseSync,
	actor: Actor,
	ticketId: number,
	comment: string,
	shown?: string,
	language: Locale = FALLBACK_LOCALE
): { runId: number; plan: PlannedWorker[] } {
	return tx(db, (emit) => {
		requireHuman(actor, 'Zurückgeben');
		const t = ticket(db, ticketId);
		assertReturnable(actor, t, comment);
		const cols = columns(db, t.project_id);
		const beforeCritique = cols[cols.findIndex((c) => c.step === 'critique') - 1];
		appendComment(db, emit, actor, t, comment);
		writeMove(db, emit, actor, t, beforeCritique);
		return queueRunForHuman(db, emit, actor, t, language, undefined, shown);
	});
}

function assertReturnable(actor: Actor, t: Ticket, comment: string) {
	if (t.column_phase !== 'acceptance' && t.column_phase !== 'done')
		throw new DomainError(
			'not_returnable',
			`${t.ref} liegt in „${stepName(actor, t.column_step)}“; zurückgeben lässt sich nur ein Ticket aus der Freigabe oder aus „${stepName(actor, 'done')}“.`,
			'Ein Ticket in Arbeit braucht kein Zurückgeben: Schreib deinen Hinweis als Kommentar, der nächste Durchlauf liest ihn.'
		);
	if (!comment.trim())
		throw new DomainError(
			'comment_required',
			'Zurückgeben geht nur mit Kommentar.',
			'Schreib, was fehlt oder nicht stimmt; der nächste Durchlauf liest es als Auftrag.'
		);
}

/** A run the human starts goes ahead of background work in the queue. */
function queueRunForHuman(
	db: DatabaseSync,
	emit: Emit,
	actor: Actor,
	t: Ticket,
	language: Locale,
	chosen?: number,
	shown?: string
): { runId: number; plan: PlannedWorker[] } {
	if (t.column_phase !== 'work')
		abandonHaltedRuns(db, emit, actor, t, `du hast ${t.ref} neu gestartet`);
	const staff = projectStaff(db, t.project_id);
	const step = ticket(db, t.id).column_step;
	const usual = staff.worker(step)?.id;
	const profileId = chosen ?? usual;
	const plan = assertShown(staff, step, profileId, shown);
	if (profileId === undefined) throw noProfile(db, t.project_id);
	const { id } = createRun(db, actor, { ticketId: t.id, profileId, oneOff: profileId !== usual });
	prioritizeRun(db, actor, id);
	announce(db, id, plan, language);
	return { runId: id, plan };
}
