import type { DatabaseSync } from 'node:sqlite';
import { translate, type Locale } from '../../i18n/index.ts';
import { workerLabel, type PlannedWorker } from '#lib/worker.ts';
import { appendComment, ticket, type Ticket } from './board';
import { tx, type Actor } from './core';
import { collectShownAnswer, requestHuman } from './questions';
import { getProfile, type Profile } from './runs';
import { workerOf } from './staffing';

/** What the run events of a ticket remember about who the human has seen; `asked` counts once answered with yes. */
type Note =
	| { kind: 'announced'; workers: string[]; language: Locale }
	| { kind: 'added' | 'asked'; worker: string };
type Announcement = { workers: Set<string>; language: Locale };
type HeldRun = { id: number; ticketId: number; profileId: number };

// Who it is, where it works and what it runs there; a new name alone changes none of that.
const identityOf = (p: Profile & { id: number }) =>
	JSON.stringify([p.id, p.executor, p.pool, p.provider, p.base_url, p.model, p.agent]);

// ponytail: trusts the pool, which is what studio shows the human as „lokal“, and does not look behind base_url
const isFreeLocal = (p: Profile) =>
	p.executor === 'builtin' && p.pool === 'local' && p.provider === 'openai-compatible';

function record(db: DatabaseSync, runId: number, note: Note) {
	db.prepare(
		`INSERT INTO run_events (run_id, seq, type, payload)
		SELECT ?1, coalesce(max(seq), 0) + 1, 'log', ?2 FROM run_events WHERE run_id = ?1`
	).run(runId, JSON.stringify(note));
}

/** Records on the run the human starts who was named to them, resolved by the server. */
export function announce(db: DatabaseSync, runId: number, plan: PlannedWorker[], language: Locale) {
	const workers = plan.map(({ id }) => identityOf(getProfile(db, id)));
	record(db, runId, { kind: 'announced', workers, language });
}

/** Undefined for a ticket whose runs were started before announcements were recorded. */
function announcementOf(db: DatabaseSync, ticketId: number): Announcement | undefined {
	const rows = db
		.prepare(
			`SELECT e.payload, EXISTS (SELECT 1 FROM questions q
				WHERE q.run_id = e.run_id AND q.answer ->> '$.option' = 1) AS approved
			FROM run_events e JOIN runs r ON r.id = e.run_id
			WHERE r.ticket_id = ? AND e.type = 'log' AND e.payload ->> '$.kind' IN ('announced', 'added', 'asked')
			ORDER BY e.run_id, e.seq`
		)
		.all(ticketId) as { payload: string; approved: 0 | 1 }[];
	let announced: Announcement | undefined;
	for (const { payload, approved } of rows) {
		const note = JSON.parse(payload) as Note;
		if (note.kind === 'announced')
			announced = { workers: new Set(note.workers), language: note.language };
		else if (note.kind === 'added' || approved) announced?.workers.add(note.worker);
	}
	return announced;
}

/**
 * For `claimRun`: whether the queued run has to wait for the human's yes, because its profile is not who they saw. A
 * local model without cost goes on and the ticket names it; anyone else is asked about.
 */
export function holdsUnannounced(db: DatabaseSync, runId: number): boolean {
	return tx(db, (emit) => {
		const run = db
			.prepare(
				'SELECT id, ticket_id AS ticketId, agent_profile_id AS profileId FROM runs WHERE id = ?'
			)
			.get(runId) as HeldRun;
		const announced = announcementOf(db, run.ticketId);
		if (!announced) return false;
		const profile = getProfile(db, run.profileId);
		const worker = identityOf(profile);
		if (announced.workers.has(worker)) return false;
		const { language } = announced;
		const name = workerLabel(workerOf(profile), (key, params) => translate(language, key, params));
		const t = ticket(db, run.ticketId);
		const actor: Actor = { kind: 'system', runId };
		if (isFreeLocal(profile)) {
			record(db, runId, { kind: 'added', worker });
			const body = translate(language, 'announced.local', { worker: name });
			appendComment(db, emit, actor, t, body, true);
			return false;
		}
		record(db, runId, { kind: 'asked', worker });
		ask(db, actor, t, name, language);
		return true;
	});
}

function ask(db: DatabaseSync, actor: Actor, t: Ticket, worker: string, language: Locale) {
	// the question takes the place of an answer no run has read yet, so that one moves into the ticket's history first
	collectShownAnswer(db, actor.runId!);
	requestHuman(db, actor, t.id, {
		question: translate(language, 'announced.question', { worker }),
		options: [
			{ label: translate(language, 'announced.yes') },
			{
				label: translate(language, 'announced.no'),
				effect: translate(language, 'announced.noEffect'),
				stopsRun: true
			}
		]
	});
}
