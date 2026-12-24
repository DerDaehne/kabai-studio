import type { DatabaseSync } from 'node:sqlite';
import type { StudioEvent } from '../events';
import { appendComment, ticket, type Ticket } from './board';
import { DomainError, tx, type Actor } from './core';
import { createRun, finishRun, isWorkspaceRefusal, prioritizeRun } from './runs';

/**
 * `stopsRun` marks an option that must never start a follow-up run, e.g. "stop, keep it with the human"; `closed` on
 * any option means the question takes no answer in the human's own words.
 */
export type QuestionOption = {
	label: string;
	effect?: string;
	stopsRun?: boolean;
	closed?: boolean;
};
/** `option` counts from 1, as the options are shown to the human. */
export type Answer = { option: number } | { text: string };
export type LatestQuestion = {
	id: number;
	question: string;
	options: QuestionOption[];
	answer: Answer | null;
};

const MAX_OPTIONS = 3;
const HUMAN: Actor = { kind: 'user' };

type Emit = (event: StudioEvent) => void;
type QuestionRow = {
	id: number;
	ticket_id: number;
	run_id: number | null;
	question: string;
	options: string;
	answer: string | null;
	answered_at: string | null;
	collected_at: string | null;
};
type OpenQuestion = QuestionRow & { t: Ticket };
type PausedRun = { id: number; profileId: number };
/**
 * What an answer sets going: a new run continuing the paused one, the follow-up runs already waiting, a deliberate
 * stop (the human's own choice, needs no "way out" comment), or no run for another reason.
 */
type Continuation =
	| { kind: 'resume'; run: PausedRun }
	| { kind: 'waiting' }
	| { kind: 'stopped'; reason: string }
	| { kind: 'none'; reason: string; wayOut?: string };

const QUESTION_COLUMNS =
	'id, ticket_id, run_id, question, options, answer, answered_at, collected_at';

function question(db: DatabaseSync, id: number): QuestionRow {
	const q = db.prepare(`SELECT ${QUESTION_COLUMNS} FROM questions WHERE id = ?`).get(id) as
		QuestionRow | undefined;
	if (!q) throw new DomainError('not_found', `Frage ${id} gibt es nicht.`, 'Prüfe die Frage-ID.');
	return q;
}

function normalizedOptions(options: QuestionOption[]): QuestionOption[] {
	if (options.length > MAX_OPTIONS)
		throw new DomainError(
			'too_many_options',
			`${options.length} Antwortoptionen sind zu viele, erlaubt sind höchstens ${MAX_OPTIONS}.`,
			'Biete die wichtigsten 1–3 Optionen an; eine freie Antwort kann der Mensch immer geben.'
		);
	if (options.some((o) => !o.label?.trim()))
		throw new DomainError(
			'empty_option',
			'Jede Antwortoption braucht ein label.',
			'Gib jeder Option ein kurzes label, z. B. „Variante A übernehmen“.'
		);
	return options.map(({ label, effect, stopsRun, closed }) => ({
		label,
		...(effect?.trim() ? { effect } : {}),
		...(stopsRun ? { stopsRun: true } : {}),
		...(closed ? { closed: true } : {})
	}));
}

const asComment = (text: string, options: QuestionOption[]) =>
	[text, ...options.map((o, i) => `${i + 1}. ${o.label}${o.effect ? ` — ${o.effect}` : ''}`)].join(
		'\n'
	);

/** Records the question as comment and as question row; the ticket stays in its column and waits for the human there. */
export function requestHuman(
	db: DatabaseSync,
	actor: Actor,
	ticketId: number,
	q: { question: string; options?: QuestionOption[] }
): { id: number } {
	// an agent can ask before its run shows any other sign of life; after the new question the answer counts as unread
	if (actor.kind === 'agent' && actor.runId !== undefined) collectShownAnswer(db, actor.runId);
	return tx(db, (emit) => {
		const t = ticket(db, ticketId);
		if (!q.question.trim())
			throw new DomainError(
				'empty_question',
				'Die Frage ist leer.',
				'Formuliere die Frage so, dass der Mensch sie ohne weiteren Kontext beantworten kann.'
			);
		const options = normalizedOptions(q.options ?? []);
		appendComment(db, emit, actor, t, asComment(q.question, options));
		const { id } = db
			.prepare(
				'INSERT INTO questions (ticket_id, run_id, question, options) VALUES (?, ?, ?, ?) RETURNING id'
			)
			.get(t.id, actor.runId ?? null, q.question, JSON.stringify(options)) as { id: number };
		emit({
			type: 'question.asked',
			projectId: t.project_id,
			ticketId: t.id,
			actor,
			questionId: id
		});
		return { id };
	});
}

/** The ticket's newest question while it still has no answer, for a read-only view — never collects or mutates it. */
export function latestOpenQuestion(db: DatabaseSync, ticketId: number): LatestQuestion | undefined {
	const q = db
		.prepare(
			`SELECT ${QUESTION_COLUMNS} FROM questions WHERE ticket_id = ? AND answer IS NULL ORDER BY id DESC LIMIT 1`
		)
		.get(ticketId) as QuestionRow | undefined;
	if (!q) return undefined;
	return { id: q.id, question: q.question, options: JSON.parse(q.options), answer: null };
}

function humanQuestion(db: DatabaseSync, actor: Actor, questionId: number): OpenQuestion {
	if (actor.kind !== 'user')
		throw new DomainError(
			'requires_human',
			'Fragen beantwortet nur der Mensch.',
			'Warte auf die Antwort; eine eigene Einschätzung gehört als Kommentar ans Ticket.'
		);
	const q = question(db, questionId);
	return { ...q, t: ticket(db, q.ticket_id) };
}

/** The run that took over the answer, if any ran after it. */
function answeringRunId(db: DatabaseSync, q: QuestionRow): number | undefined {
	if (q.run_id === null) return undefined;
	const run = db
		.prepare('SELECT max(id) AS id FROM runs WHERE resumed_from_run_id = ?')
		.get(q.run_id) as { id: number | null };
	return run.id ?? undefined;
}

function answerCollected(q: QuestionRow, runId: number | undefined) {
	return new DomainError(
		'answer_collected',
		`${runId === undefined ? 'Der Agent' : `Durchlauf ${runId}`} hat die Antwort auf Frage ${q.id} schon übernommen, sie gilt jetzt.`,
		'Gib das Ticket mit Kommentar zurück (r), der nächste Durchlauf liest ihn.'
	);
}

/** Only the human answers, and only until the agent has collected the answer. */
function questionOpenForHuman(db: DatabaseSync, actor: Actor, questionId: number): OpenQuestion {
	const q = humanQuestion(db, actor, questionId);
	if (q.collected_at) throw answerCollected(q, answeringRunId(db, q));
	return q;
}

const stopsRun = (q: QuestionRow, option: number): boolean =>
	(JSON.parse(q.options) as QuestionOption[])[option - 1]?.stopsRun === true;

function validAnswer(q: QuestionRow, answer: Answer): Answer {
	if ('text' in answer) {
		if ((JSON.parse(q.options) as QuestionOption[]).some((o) => o.closed))
			throw new DomainError(
				'invalid_answer',
				`Frage ${q.id} nimmt keine eigene Antwort an.`,
				'Wähle eine der Optionen.'
			);
		if (!answer.text.trim())
			throw new DomainError(
				'invalid_answer',
				'Die Antwort ist leer.',
				'Wähle eine Option oder schreib eine Antwort.'
			);
		return { text: answer.text };
	}
	const optionCount = (JSON.parse(q.options) as QuestionOption[]).length;
	if (!Number.isInteger(answer.option) || answer.option < 1 || answer.option > optionCount)
		throw new DomainError(
			'invalid_answer',
			`Frage ${q.id} hat ${optionCount ? `die Optionen 1–${optionCount}` : 'keine Optionen'}, nicht ${answer.option}.`,
			optionCount
				? `Wähle eine Option von 1 bis ${optionCount} oder antworte frei.`
				: 'Antworte frei.'
		);
	return { option: answer.option };
}

/**
 * Sets or replaces the human's answer. If it answers a paused run, a follow-up run continues it at once; until it has
 * collected the answer, the human can change the answer, and `retractAnswer` takes it back while that run is still working.
 */
export function answerQuestion(
	db: DatabaseSync,
	actor: Actor,
	questionId: number,
	answer: Answer
): { resumesRun: boolean } {
	return tx(db, (emit) => {
		const q = questionOpenForHuman(db, actor, questionId);
		const stored = validAnswer(q, answer);
		const continuation = continuationOf(db, q, stored);
		db.prepare('UPDATE questions SET answer = ?, answered_at = CURRENT_TIMESTAMP WHERE id = ?').run(
			JSON.stringify(stored),
			q.id
		);
		emit({
			type: 'question.answered',
			projectId: q.t.project_id,
			ticketId: q.t.id,
			actor,
			questionId: q.id
		});
		const effective = continueAfterAnswer(db, emit, actor, q, continuation);
		return { resumesRun: effective.kind === 'resume' || effective.kind === 'waiting' };
	});
}

/** Throws `answer_in_use` once a run has started that shows the answer: from then on it works with it. */
function continuationOf(db: DatabaseSync, q: OpenQuestion, answer: Answer): Continuation {
	throwIfShownByStartedRun(db, q);
	if ('option' in answer && stopsRun(q, answer.option))
		return { kind: 'stopped', reason: 'die gewählte Option startet keinen Durchlauf' };
	if (q.run_id === null) return { kind: 'none', reason: 'die Frage stammt aus keinem Durchlauf' };
	if (q.t.column_phase !== 'work')
		return { kind: 'none', reason: `${q.t.ref} liegt nicht mehr in einem Arbeitsschritt` };
	const run = db
		.prepare('SELECT id, state, agent_profile_id AS profileId FROM runs WHERE id = ?')
		.get(q.run_id) as { id: number; state: string; profileId: number | null };
	// ponytail: an answer that beats the asking run's own pause continues nothing; queue the follow-up on pause if that race shows up.
	if (run.state !== 'paused')
		return { kind: 'none', reason: `Durchlauf ${run.id} ist „${run.state}“, nicht angehalten` };
	if (run.profileId === null)
		return { kind: 'none', reason: `das Agent-Profil von Durchlauf ${run.id} ist gelöscht` };
	const followUps = db
		.prepare(
			"SELECT id, state FROM runs WHERE resumed_from_run_id = ? AND state IN ('queued', 'running', 'waiting_approval') ORDER BY id"
		)
		.all(run.id) as { id: number; state: string }[];
	const started = followUps.find((f) => f.state !== 'queued');
	if (started) throw answerInUse(q.id, started.id);
	if (followUps.length) return { kind: 'waiting' };
	return { kind: 'resume', run: { id: run.id, profileId: run.profileId } };
}

function isNewestQuestion(db: DatabaseSync, q: QuestionRow): boolean {
	const newest = db
		.prepare('SELECT max(id) AS id FROM questions WHERE ticket_id = ?')
		.get(q.ticket_id) as { id: number };
	return newest.id === q.id;
}

/** Any started run of the ticket other than the asking run began after the answer and shows it, if it is the newest question's and not a stop answer. */
function throwIfShownByStartedRun(db: DatabaseSync, q: OpenQuestion) {
	if (q.answer === null) return;
	const current = JSON.parse(q.answer) as Answer;
	if ('option' in current && stopsRun(q, current.option)) return;
	if (!isNewestQuestion(db, q)) return;
	const started = db
		.prepare(
			"SELECT id FROM runs WHERE ticket_id = ? AND id IS NOT ? AND state IN ('running', 'waiting_approval') ORDER BY id LIMIT 1"
		)
		.get(q.t.id, q.run_id) as { id: number } | undefined;
	if (started) throw answerInUse(q.id, started.id);
}

function answerInUse(questionId: number, runId: number) {
	return new DomainError(
		'answer_in_use',
		`Durchlauf ${runId} arbeitet schon mit der Antwort auf Frage ${questionId}.`,
		`Mit „Antwort ändern (u)“ nimmst du die Antwort zurück und Durchlauf ${runId} bricht ab — oder schreib eine Korrektur als Kommentar ans Ticket, der nächste Durchlauf liest sie.`
	);
}

function continueAfterAnswer(
	db: DatabaseSync,
	emit: Emit,
	actor: Actor,
	q: OpenQuestion,
	planned: Continuation
): Continuation {
	const continuation =
		planned.kind === 'resume' ? resumeOrNone(db, actor, q.t, planned.run) : planned;
	if (continuation.kind !== 'none') return continuation;
	if (q.answer !== null) return continuation; // only a changed answer: the way out is already on the ticket
	const wayOut = `Die Antwort auf Frage ${q.id} setzt keinen Durchlauf fort: ${continuation.reason}.\nAusweg: ${continuation.wayOut ?? 'Starte einen Durchlauf für das Ticket, er liest die Antwort.'}`;
	appendComment(db, emit, actor, q.t, wayOut, true);
	return continuation;
}

/** A run of the ticket that is already pending turns the answer into a plain stored answer with a way out. */
function resumeOrNone(db: DatabaseSync, actor: Actor, t: Ticket, run: PausedRun): Continuation {
	try {
		const { id } = createRun(db, actor, {
			ticketId: t.id,
			profileId: run.profileId,
			resumedFromRunId: run.id
		});
		prioritizeRun(db, actor, id);
		return { kind: 'resume', run };
	} catch (err) {
		if (err instanceof DomainError && (err.code === 'run_pending' || isWorkspaceRefusal(err)))
			return { kind: 'none', reason: err.message.replace(/\.$/, ''), wayOut: err.hint };
		throw err;
	}
}

type FollowUp = { id: number; state: string; stepResult: string | null };

/** The run that continues the question's asking run, if it is still working or waiting. */
function activeFollowUp(db: DatabaseSync, q: QuestionRow): FollowUp | undefined {
	if (q.run_id === null) return undefined;
	return db
		.prepare(
			"SELECT id, state, step_result AS stepResult FROM runs WHERE resumed_from_run_id = ? AND state IN ('queued', 'running', 'waiting_approval')"
		)
		.get(q.run_id) as FollowUp | undefined;
}

/**
 * Takes the answer back and opens the question again. A follow-up run that is still working on it is cancelled; the
 * returned run ids are those the runner has to abort. Once that run has reported its step finished, or has ended after
 * collecting the answer, the answer stands.
 */
export function retractAnswer(db: DatabaseSync, actor: Actor, questionId: number): number[] {
	return tx(db, (emit) => {
		const q = humanQuestion(db, actor, questionId);
		if (q.answer === null)
			throw new DomainError(
				'not_answered',
				`Frage ${q.id} ist noch nicht beantwortet.`,
				'Zurücknehmen lässt sich nur eine gegebene Antwort.'
			);
		const followUp = isNewestQuestion(db, q) ? activeFollowUp(db, q) : undefined;
		if (followUp?.stepResult) throw answerCollected(q, followUp.id);
		if (followUp) return cancelFollowUp(db, emit, actor, q, followUp);
		if (q.collected_at) throw answerCollected(q, answeringRunId(db, q));
		throwIfShownByStartedRun(db, q);
		reopen(db, emit, actor, q);
		return [];
	});
}

function cancelFollowUp(
	db: DatabaseSync,
	emit: Emit,
	actor: Actor,
	q: OpenQuestion,
	followUp: FollowUp
): number[] {
	finishRun(db, actor, followUp.id, { state: 'cancelled' });
	reopen(db, emit, actor, q);
	if (followUp.state !== 'queued') {
		const options = JSON.parse(q.options) as QuestionOption[];
		const retracted = answerText(options, JSON.parse(q.answer!) as Answer);
		appendComment(
			db,
			emit,
			actor,
			q.t,
			`Antwort „${retracted}“ auf Frage ${q.id} zurückgenommen, Durchlauf ${followUp.id} abgebrochen. Was Durchlauf ${followUp.id} getan hat, steht in seinem Verlauf.`,
			true
		);
	}
	return [followUp.id];
}

function reopen(db: DatabaseSync, emit: Emit, actor: Actor, q: OpenQuestion) {
	db.prepare(
		'UPDATE questions SET answer = NULL, answered_at = NULL, collected_at = NULL WHERE id = ?'
	).run(q.id);
	emit({
		type: 'question.retracted',
		projectId: q.t.project_id,
		ticketId: q.t.id,
		actor,
		questionId: q.id
	});
}

const answerText = (options: QuestionOption[], answer: Answer) =>
	'option' in answer ? `${answer.option}. ${options[answer.option - 1].label}` : answer.text;

/**
 * The newest question of a ticket, so an answer to an older question never passes for the answer to an open one.
 * If it is answered, collecting enters it into the ticket's history; the human can still retract it while the follow-up run
 * works, and it becomes final once that run has reported its step or ended.
 */
export function collectAnswer(
	db: DatabaseSync,
	actor: Actor,
	ticketId: number
): LatestQuestion | undefined {
	return tx(db, (emit) => {
		const t = ticket(db, ticketId);
		const q = db
			.prepare(
				`SELECT ${QUESTION_COLUMNS} FROM questions WHERE ticket_id = ? ORDER BY id DESC LIMIT 1`
			)
			.get(t.id) as QuestionRow | undefined;
		if (!q) return undefined;
		const latest: LatestQuestion = {
			id: q.id,
			question: q.question,
			options: JSON.parse(q.options),
			answer: q.answer === null ? null : JSON.parse(q.answer)
		};
		if (latest.answer === null || q.collected_at) return latest;
		db.prepare('UPDATE questions SET collected_at = CURRENT_TIMESTAMP WHERE id = ?').run(q.id);
		appendComment(db, emit, HUMAN, t, `Antwort: ${answerText(latest.options, latest.answer)}`);
		emit({
			type: 'question.collected',
			projectId: t.project_id,
			ticketId: t.id,
			actor,
			questionId: q.id
		});
		return latest;
	});
}

/** The answer a run's prompt shows and its first sign of life collects: that of the ticket's newest question, if answered and not yet collected. */
export function uncollectedAnswer(db: DatabaseSync, ticketId: number) {
	// a stop answer has had its effect: handing it to a later run would make that run do the opposite of starting it
	const q = db
		.prepare(
			`SELECT question, options, answer, collected_at FROM questions WHERE ticket_id = ? ORDER BY id DESC LIMIT 1`
		)
		.get(ticketId) as
		| { question: string; options: string; answer: string | null; collected_at: string | null }
		| undefined;
	if (!q || q.answer === null || q.collected_at) return undefined;
	const options = JSON.parse(q.options) as QuestionOption[];
	const answer = JSON.parse(q.answer) as Answer;
	if ('option' in answer && options[answer.option - 1]?.stopsRun) return undefined;
	return { question: q.question, options, answer };
}

/**
 * Collects the answer the run's prompt showed (`uncollectedAnswer`), once the run has shown a first sign of life or ended:
 * a run that fails before that leaves it to the next one. Collecting twice changes nothing.
 */
export function collectShownAnswer(db: DatabaseSync, runId: number) {
	const run = db.prepare('SELECT ticket_id FROM runs WHERE id = ?').get(runId) as {
		ticket_id: number;
	};
	if (uncollectedAnswer(db, run.ticket_id))
		collectAnswer(db, { kind: 'agent', runId }, run.ticket_id);
}
