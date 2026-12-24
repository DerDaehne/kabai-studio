import type { DatabaseSync } from 'node:sqlite';
import {
	appendComment,
	blockingPredecessors,
	columns,
	hasLinkedNote,
	ticket,
	assertNotOwnWork,
	writeMove,
	type Column,
	type Ticket
} from './board';
import { DomainError, stepName, tx, type Actor } from './core';
import { translate } from '../../i18n/index.ts';
import { requestHuman, type QuestionOption } from './questions';
import { createRun } from './runs';
import { noProfile, profileForStep } from './staffing';
import type { Step } from './variants';

export type StepResult = 'done' | 'back' | 'blocked';
/** Where the ticket stands after a finished step: `run` = a fresh run works the next step, `human` = it waits for the human. */
export type StepOutcome = { next: Step; then: 'run' | 'human'; question_id?: number };

type Unmet = { missing: string; hint: string };
/** One exit condition: `requires` is the line the prompt shows as "Done when", `unmet` the check finish_step runs. */
type ExitCheck = { requires: string; unmet: (db: DatabaseSync, t: Ticket) => Unmet | undefined };

const ticketText = (db: DatabaseSync, t: Ticket) =>
	db.prepare('SELECT description, size FROM tickets WHERE id = ?').get(t.id) as {
		description: string;
		size: string | null;
	};

const taskCount = (db: DatabaseSync, t: Ticket) =>
	(db.prepare('SELECT count(*) AS n FROM tasks WHERE ticket_id = ?').get(t.id) as { n: number }).n;

const openAgentTaskIds = (db: DatabaseSync, t: Ticket) =>
	db
		.prepare(
			"SELECT id FROM tasks WHERE ticket_id = ? AND owner = 'agent' AND done_at IS NULL ORDER BY position, id"
		)
		.all(t.id)
		.map((r) => r.id as number);

const hasTasks: ExitCheck = {
	requires: 'the ticket has at least one task, one per acceptance criterion',
	unmet: (db, t) =>
		taskCount(db, t) > 0
			? undefined
			: { missing: 'keine Tasks', hint: 'add_tasks mit einem Task je Akzeptanzkriterium' }
};

const hasSize: ExitCheck = {
	requires: 'the ticket has a size (XS, S, M, L or XL)',
	unmet: (db, t) =>
		ticketText(db, t).size
			? undefined
			: { missing: 'keine Größe', hint: 'update_ticket mit size (XS, S, M, L oder XL)' }
};

const hasDescription: ExitCheck = {
	requires: 'the description is not empty',
	unmet: (db, t) =>
		ticketText(db, t).description.trim()
			? undefined
			: { missing: 'keine Beschreibung', hint: 'update_ticket mit description' }
};

const agentTasksDone: ExitCheck = {
	requires: 'all tasks are ticked',
	unmet: (db, t) => {
		const open = openAgentTaskIds(db, t);
		if (!open.length) return undefined;
		return {
			missing: `offene Tasks ${open.join(', ')}`,
			hint: `complete_tasks mit task_ids [${open.join(', ')}]; einen Task, den du nicht erfüllen kannst, meldest du mit finish_step result blocked`
		};
	}
};

const unmetLinkedNote = (db: DatabaseSync, t: Ticket) =>
	hasLinkedNote(db, t.id)
		? undefined
		: { missing: 'keine verknüpfte Note', hint: 'notes_create, dann link_note_to_ticket' };

const linkedNote: ExitCheck = {
	requires: 'a note is linked to the ticket (notes_create, then link_note_to_ticket)',
	unmet: unmetLinkedNote
};

const linkedNoteIfRequired: ExitCheck = {
	requires: 'if the ticket requires documentation, a note is linked to it',
	unmet: (db, t) => (t.docs_required ? unmetLinkedNote(db, t) : undefined)
};

/** The exit conditions of each work step: finish_step with done passes only when none of them is unmet. */
export const EXIT_CHECKS: Partial<Record<Step, ExitCheck[]>> = {
	refine: [hasTasks, hasSize, hasDescription],
	plan: [],
	implement: [agentTasksDone, linkedNoteIfRequired],
	research: [hasTasks],
	draft: [agentTasksDone, linkedNote],
	critique: []
};

/** The "Done when" lines of a step, rendered from the checks finish_step runs. */
export const exitRequirements = (step: Step): string[] =>
	(EXIT_CHECKS[step] ?? []).map((check) => check.requires);

/** Where back leads from steps other than critique, which always returns to the step before it. */
const BACK_TO: Partial<Record<Step, Step>> = {
	plan: 'refine',
	implement: 'refine',
	draft: 'research'
};

/** The step finish_step with back returns to, or undefined if the step in this list of steps has none. */
export function backStep(step: Step, steps: readonly Step[]): Step | undefined {
	const target = step === 'critique' ? steps[steps.indexOf(step) - 1] : BACK_TO[step];
	return target !== undefined && steps.includes(target) ? target : undefined;
}

/**
 * Ends the step of the calling run in one transaction: checks the exit conditions (done), writes the summary as the
 * run's handoff, moves the ticket on or back, and in critique approves (done) or returns the findings (back). blocked
 * turns the summary into a question and leaves the ticket where it is. A repeat after the step has ended writes nothing
 * and reports where the ticket stands.
 */
export function finishStep(
	db: DatabaseSync,
	actor: Actor,
	ticketId: number,
	input: { result: StepResult; summary: string }
): StepOutcome {
	return tx(db, (emit) => {
		const t = ticket(db, ticketId);
		const runColumn = runColumnOf(db, actor);
		if (runColumn === null) throw stepNotCurrent(actor, t);
		if (t.column_id !== runColumn) return outcomeOf(t.column_step, t.column_phase);
		assertFinishable(actor, t, input.summary);
		if (input.result === 'blocked') return block(db, actor, t, { question: input.summary });
		if (input.result === 'back' && roundsUsedUp(db, t))
			return block(db, actor, t, disputeQuestion(db, t, input.summary));
		const cols = columns(db, t.project_id);
		const to =
			input.result === 'done' ? nextColumn(db, actor, t, cols) : backColumn(actor, t, cols);
		if (input.result === 'done' && t.column_step === 'critique') assertNotOwnWork(db, actor, t);
		appendComment(db, emit, actor, t, input.summary + sameProfileNote(db, actor, t));
		writeMove(db, emit, actor, t, to);
		recordStepResult(db, actor, input.result);
		return outcomeOf(to.step, to.phase);
	});
}

/** A review by the profile that did the work is weaker than a second opinion, so the handoff says so. */
function sameProfileNote(db: DatabaseSync, actor: Actor, t: Ticket): string {
	if (t.column_step !== 'critique') return '';
	const shared = db
		.prepare(
			`SELECT p.name FROM runs r JOIN agent_profiles p ON p.id = r.agent_profile_id
			WHERE r.id = ?1 AND r.agent_profile_id = (
				SELECT a.agent_profile_id FROM runs a JOIN columns c ON c.id = a.column_id
				WHERE a.ticket_id = ?2 AND a.step_result = 'done' AND c.step IN ('implement', 'draft')
				ORDER BY a.id DESC LIMIT 1)`
		)
		.get(actor.runId!, t.id) as { name: string } | undefined;
	if (!shared) return '';
	return `\n\nHinweis: Geprüft hat dasselbe Profil („${shared.name}“), das auch die Arbeit gemacht hat. Ein Prüf-Profil auf der Projektseite gibt einen zweiten Blick.`;
}

const recordStepResult = (db: DatabaseSync, actor: Actor, result: StepResult) =>
	db.prepare('UPDATE runs SET step_result = ? WHERE id = ?').run(result, actor.runId!);

/**
 * The chain: after a run finished its step with done or back, queues the run for the work step the ticket is in now,
 * with the staffed profile of that step and a fresh context. Nothing is queued once the ticket left the work phase, while it has an
 * open question, while another run of it is active or waiting, or while an open `blocks` predecessor stands before it.
 */
export function queueNextStep(db: DatabaseSync, runId: number): { id: number } | undefined {
	return tx(db, (emit) => {
		const run = db.prepare('SELECT ticket_id, step_result FROM runs WHERE id = ?').get(runId) as
			FinishedRun | undefined;
		if (!run) return undefined;
		if (run.step_result !== 'done' && run.step_result !== 'back') return undefined;
		const t = ticket(db, run.ticket_id);
		if (t.column_phase !== 'work' || blockingPredecessors(db, t.id).length > 0) return undefined;
		const actor: Actor = { kind: 'system', runId };
		try {
			const profileId = profileForStep(db, t.project_id, t.column_step);
			if (profileId === undefined) throw noProfile(db, t.project_id);
			return createRun(db, actor, { ticketId: t.id, profileId, trigger: 'on_enter' });
		} catch (err) {
			if (
				err instanceof DomainError &&
				(err.code === 'run_pending' || err.code === 'open_question')
			)
				return undefined;
			if (!(err instanceof DomainError && err.code === 'no_profile')) throw err;
			// the move that unblocked this chain must not fail for it, but it must not stop in silence either
			appendComment(db, emit, actor, t, `${err.message}\nAusweg: ${err.hint}`, true);
			return undefined;
		}
	});
}

/**
 * The chain across a predecessor: when a ticket moved, every `blocks` successor whose chain stopped at
 * it gets the run the chain skipped: its newest run finished the step that put the ticket where it stands. A successor
 * that never ran, whose newest run failed, was cancelled or stalled, or that a human moved since, stays as it is.
 */
export function queueUnblockedSuccessors(db: DatabaseSync, ticketId: number): { id: number }[] {
	const stoppedAtPredecessor = db
		.prepare(
			`SELECT n.id FROM ticket_relations r
			JOIN tickets s ON s.id = r.to_ticket_id
			JOIN runs n ON n.id = (SELECT max(id) FROM runs WHERE ticket_id = s.id)
			WHERE r.from_ticket_id = ? AND r.type = 'blocks'
				AND n.state = 'succeeded' AND s.moved_by ->> '$.runId' = n.id`
		)
		.all(ticketId) as { id: number }[];
	return stoppedAtPredecessor.flatMap(({ id }) => {
		const queued = queueNextStep(db, id);
		return queued ? [queued] : [];
	});
}

type FinishedRun = {
	ticket_id: number;
	step_result: StepResult | null;
};

const outcomeOf = (step: Step, phase: Column['phase']): StepOutcome => ({
	next: step,
	then: phase === 'work' ? 'run' : 'human'
});

/** The column the run was started for: its step ends with finish_step, so a later one is a repeat. */
function runColumnOf(db: DatabaseSync, actor: Actor): number | null {
	if (actor.runId === undefined)
		throw new DomainError(
			'requires_run',
			'Einen Schritt beendet nur der Durchlauf, der ihn bearbeitet.',
			'Der Mensch verschiebt das Ticket mit moveTicket.'
		);
	const run = db.prepare('SELECT column_id FROM runs WHERE id = ?').get(actor.runId) as
		{ column_id: number | null } | undefined;
	return run?.column_id ?? null;
}

/** A run whose column is gone has no step to finish; the summary is not saved, so the error says so. */
const stepNotCurrent = (actor: Actor, t: Ticket) =>
	new DomainError(
		'step_not_current',
		`Der Schritt dieses Durchlaufs existiert nicht mehr; ${t.ref} liegt jetzt in „${stepName(actor, t.column_step)}“. Deine summary wurde nicht gespeichert.`,
		`Beende deinen Zug; das Ticket liegt im Schritt „${stepName(actor, t.column_step)}“.`
	);

function assertFinishable(actor: Actor, t: Ticket, summary: string) {
	if (t.column_phase !== 'work')
		throw new DomainError(
			'not_in_work',
			`${t.ref} liegt in „${stepName(actor, t.column_step)}“; dort gibt es keinen Schritt für Agents.`,
			'Do not call finish_step again; answer without a tool call. The human continues from here.'
		);
	if (!summary.trim())
		throw new DomainError(
			'empty_summary',
			'Die summary ist leer.',
			'Schreib in summary, was du getan hast und was offen ist; sie wird zum Handoff im Ticket.'
		);
}

/** The run's own open question stands for a blocked step already reported, so a repeat asks nothing twice. */
function block(
	db: DatabaseSync,
	actor: Actor,
	t: Ticket,
	question: { question: string; options?: QuestionOption[] }
): StepOutcome {
	const asked = db
		.prepare(
			'SELECT id FROM questions WHERE run_id = ? AND answer IS NULL ORDER BY id DESC LIMIT 1'
		)
		.get(actor.runId!) as { id: number } | undefined;
	const questionId = asked?.id ?? requestHuman(db, actor, t.id, question).id;
	recordStepResult(db, actor, 'blocked');
	return { next: t.column_step, then: 'human', question_id: questionId };
}

/** How often a ticket may go back a step, from any step, before the next back becomes a question to the human. */
export const BACK_ROUNDS = 2;

// The human starting a run or answering a question ends the dispute so far; resumes after a park or a halt do not.
const STARTED_BY_HUMAN = `(trigger = 'manual' OR (trigger = 'resume' AND resume_reason IS NULL))`;

/**
 * The findings of the runs that sent the ticket back since the human last acted on it, newest first. The run the human
 * started counts as well, so the limit holds whoever started the run that goes back.
 */
function findingsSinceHuman(db: DatabaseSync, t: Ticket): string[] {
	return db
		.prepare(
			`SELECT (SELECT body FROM comments WHERE run_id = r.id ORDER BY id DESC LIMIT 1) AS body
			FROM runs r
			WHERE r.ticket_id = ?1 AND r.step_result = 'back'
				AND r.id >= coalesce((SELECT max(id) FROM runs WHERE ticket_id = ?1 AND ${STARTED_BY_HUMAN}), 0)
			ORDER BY r.id DESC`
		)
		.all(t.id)
		.map((r) => String(r.body ?? ''));
}

const roundsUsedUp = (db: DatabaseSync, t: Ticket) =>
	findingsSinceHuman(db, t).length >= BACK_ROUNDS;

// Fixed wording like the runner's escalation; the answer resumes the run that wanted to go back, which follows the chosen option.
export const DISPUTE_OPTIONS: QuestionOption[] = [
	{ label: 'Zurückgehen: noch eine Runde, mit meinem Hinweis' },
	{ label: 'Weitergehen: der Schritt schließt mit done ab' },
	{ label: 'Aufhören: Ticket bleibt beim Menschen', stopsRun: true }
];

function disputeQuestion(db: DatabaseSync, t: Ticket, findings: string) {
	const [previous] = findingsSinceHuman(db, t);
	const who = t.column_step === 'critique' ? 'Autor und Prüfung sind' : 'Die Schritte sind';
	const question =
		`${who} sich nach ${BACK_ROUNDS} Runden nicht einig. Wie soll es weitergehen?\n\n` +
		`„${translate('de', `step.${t.column_step}`)}“ schickt ${t.ref} zum ${BACK_ROUNDS + 1}. Mal zurück.\n\n` +
		`Befunde der Runde davor:\n${previous}\n\nBefunde jetzt:\n${findings}`;
	return { question, options: DISPUTE_OPTIONS };
}

function nextColumn(db: DatabaseSync, actor: Actor, t: Ticket, cols: Column[]): Column {
	assertExitConditions(db, actor, t);
	const next = cols[cols.findIndex((c) => c.id === t.column_id) + 1];
	if (next.phase === 'work') assertNoBlockingPredecessor(db, t);
	return next;
}

function assertNoBlockingPredecessor(db: DatabaseSync, t: Ticket) {
	const open = blockingPredecessors(db, t.id);
	if (!open.length) return;
	const refs = open.map((p) => p.ref).join(', ');
	throw new DomainError(
		'blocked_by_predecessor',
		`${t.ref} wartet auf ${refs} (blocks); es darf nicht in den nächsten Arbeitsschritt.`,
		`Beende den Schritt mit finish_step result blocked und nenne ${refs} in summary; der Mensch entscheidet.`
	);
}

function assertExitConditions(db: DatabaseSync, actor: Actor, t: Ticket) {
	const unmet = (EXIT_CHECKS[t.column_step] ?? [])
		.map((check) => check.unmet(db, t))
		.filter((u) => u !== undefined);
	if (!unmet.length) return;
	throw new DomainError(
		'step_incomplete',
		`${t.ref} ist im Schritt „${stepName(actor, t.column_step)}“ noch nicht fertig: ${unmet.map((u) => u.missing).join('; ')}.`,
		`${unmet.map((u) => u.hint).join('; ')}. Danach finish_step mit done.`
	);
}

function backColumn(actor: Actor, t: Ticket, cols: Column[]): Column {
	const step = backStep(
		t.column_step,
		cols.map((c) => c.step)
	);
	const target = cols.find((c) => c.step === step);
	if (target) return target;
	throw new DomainError(
		'back_not_possible',
		`Aus „${stepName(actor, t.column_step)}“ führt kein Schritt zurück.`,
		'Brauchst du etwas, das dieser Schritt nicht liefern kann, dann finish_step mit result blocked und deiner Frage in summary.'
	);
}
