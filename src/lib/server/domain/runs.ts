import type { WaitCause } from '#lib/lage.ts';
import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { StudioEvent } from '../events';
import { UNPRINTABLE } from '../runner-protocol';
import { mask } from '../secrets';
import { appendComment, ticket, type Ticket } from './board';
import { actorLabel, DomainError, OPEN_QUESTION, stepName, tx, type Actor } from './core';

export type RunState =
	'queued' | 'running' | 'waiting_approval' | 'paused' | 'succeeded' | 'failed' | 'cancelled';
export type EndState = 'paused' | 'succeeded' | 'failed' | 'cancelled';
export type RunEventType =
	| 'message'
	| 'reasoning'
	| 'tool_call'
	| 'tool_result'
	| 'permission_request'
	| 'permission_decision'
	| 'diff'
	| 'log'
	| 'error'
	| 'intervention';
/** Payload of an `intervention` event: a recovery step taken in a run, the `attempt` of at most `max`. */
export type Intervention = {
	kind: 'length_stop' | 'stagnation' | 'context_budget' | 'quota';
	attempt: number;
	max: number;
	reason: string;
	hint: string;
	stepTokens?: number;
};
/**
 * Why a paused run continues in a new run: `quota` is a clean stop before a usage limit, `halt` the human resuming a run
 * they paused, the others are fresh runs after getting stuck.
 */
export type ResumeReason = 'context_budget' | 'recovery' | 'quota' | 'halt';
/** `io.park.reason`: why the run should end cleanly and, as ISO 8601 time, when its follow-up run may start at the earliest. */
export type ParkReason = { reason: Exclude<ResumeReason, 'halt'>; notBefore?: string };
/** Usage adds up: report it per step with the event (visible live, survives crashes) or in total with finishRun. Cost in USD. */
export type Usage = { tokensIn?: number; tokensOut?: number; cost?: number };

export type Profile = {
	name: string;
	executor: 'builtin' | 'acp';
	provider: string | null;
	base_url: string | null;
	model: string | null;
	/** acp: key of an agent on the machine of the pool `runner:<name>`; command and arguments stay in its runner.json. */
	agent: string | null;
	/** A reference `secret:<name>` or `${ENV_NAME}` — never the key itself. */
	api_key_ref: string | null;
	params: Record<string, unknown>;
	extra_prompt: string;
	permission_policy: Record<string, unknown>;
	max_steps: number | null;
	max_tokens: number | null;
	/** Parallelism pool, e.g. local or cloud; the runner limits active runs per pool. */
	pool: string;
};
/** Slots of a pool without an entry in {@link Limits}: 1, because a local GPU is scarce. */
export const DEFAULT_POOL_SLOTS = 1;
/** The pool of a paired machine is `runner:<name>`; its entry in {@link Limits} exists only while the machine is connected. */
export const RUNNER_POOL_PREFIX = 'runner:';
/**
 * Maximum active (running or waiting_approval) runs, overall and per pool. A pool without an entry gets
 * {@link DEFAULT_POOL_SLOTS}, a machine's pool none: its runs never start without the machine (fail-closed).
 */
export type Limits = { global: number; pools: Record<string, number> };
const slotsWithoutEntry = (pool: string) =>
	pool.startsWith(RUNNER_POOL_PREFIX) ? 0 : DEFAULT_POOL_SLOTS;

/** Claim order of queued runs, most urgent first; equal priorities are claimed oldest first. Running runs are never preempted. */
export const PRIORITIES = ['human', 'blocker', 'review', 'normal'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const rank = (column: string) =>
	`CASE ${column} ${PRIORITIES.map((p, i) => `WHEN '${p}' THEN ${i}`).join(' ')} END`;

type Emit = (event: StudioEvent) => void;
type Run = { id: number; ticket_id: number; project_id: number; state: RunState };

/** The run state machine. paused ends the run; it continues in a new run (resumedFromRunId). */
const NEXT: Record<RunState, RunState[]> = {
	queued: ['running', 'cancelled'],
	running: ['waiting_approval', 'paused', 'succeeded', 'failed', 'cancelled'],
	waiting_approval: ['running', 'paused', 'failed', 'cancelled'],
	paused: [],
	succeeded: [],
	failed: [],
	cancelled: []
};
/** Which function performs a transition: startRun creates the token, finishRun revokes it. */
const via = (from: RunState, to: RunState) =>
	NEXT[to].length === 0 ? 'finishRun' : from === 'queued' ? 'startRun' : 'setRunState';

/**
 * SQL condition: the run `alias` was paused by the human and nothing continues it yet. Lives here rather than in
 * domain/halt.ts because `deleteProfile` needs it without importing halt.ts back (halt.ts already imports from
 * here, so the reverse import would cycle).
 */
export const awaitsResume = (alias: string) =>
	`${alias}.state = 'paused' AND ${alias}.halted = 1 AND NOT EXISTS (SELECT 1 FROM runs c WHERE c.resumed_from_run_id = ${alias}.id)`;

const PROFILE_FIELDS = [
	'name',
	'executor',
	'provider',
	'base_url',
	'model',
	'agent',
	'api_key_ref',
	'params',
	'extra_prompt',
	'permission_policy',
	'max_steps',
	'max_tokens',
	'pool'
] as const;
const JSON_FIELDS = ['params', 'permission_policy'];

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const usage = (u: Usage = {}) => [u.tokensIn ?? 0, u.tokensOut ?? 0, u.cost ?? 0];
const ADD_USAGE = 'tokens_in = tokens_in + ?, tokens_out = tokens_out + ?, cost = cost + ?';

function run(db: DatabaseSync, id: number): Run {
	const r = db
		.prepare(
			'SELECT r.id, r.ticket_id, t.project_id, r.state FROM runs r JOIN tickets t ON t.id = r.ticket_id WHERE r.id = ?'
		)
		.get(id) as Run | undefined;
	if (!r)
		throw new DomainError(
			'not_found',
			`Durchlauf ${id} gibt es nicht.`,
			'Prüfe die Nummer des Durchlaufs.'
		);
	return r;
}

/** Checks the transition against NEXT and the responsible function, then writes it; `set` adds more columns. */
function transition(
	db: DatabaseSync,
	emit: Emit,
	actor: Actor,
	runId: number,
	to: RunState,
	fn: string,
	set = '',
	...params: SQLInputValue[]
) {
	const r = run(db, runId);
	const next = NEXT[r.state];
	if (!next.includes(to) || via(r.state, to) !== fn)
		throw new DomainError(
			'invalid_run_transition',
			next.length
				? `Durchlauf ${r.id} ist „${r.state}“ und kann mit ${fn} nicht nach „${to}“ wechseln. Erlaubt: ${next.map((s) => `${s} (${via(r.state, s)})`).join(', ')}.`
				: `Durchlauf ${r.id} ist bereits beendet („${r.state}“) und kann nicht nach „${to}“ wechseln.`,
			next.length
				? 'Rufe für den gewünschten Folgezustand die Funktion in Klammern auf.'
				: 'Weitere Arbeit braucht einen neuen Durchlauf: createRun, nach „paused“ mit resumedFromRunId.'
		);
	const totals = db
		.prepare(
			`UPDATE runs SET state = ?${set} WHERE id = ? RETURNING tokens_in AS tokensIn, tokens_out AS tokensOut, cost`
		)
		.get(to, ...params, r.id) as { tokensIn: number; tokensOut: number; cost: number };
	emit({
		type: 'run.state_changed',
		projectId: r.project_id,
		ticketId: r.ticket_id,
		actor,
		runId: r.id,
		from: r.state,
		to,
		...totals
	});
	return totals;
}

/**
 * Creates a `queued` run that records the ticket's column as its role. The one place that admits a run: the ticket must
 * stand in a work step (`not_in_work`), have no other pending run (`run_pending`) and no open question (`open_question`).
 * With `resumedFromRunId` it continues a paused run, which does not stand in its own way.
 */
export function createRun(db: DatabaseSync, actor: Actor, r: NewRun): { id: number } {
	return tx(db, (emit) => {
		const t = ticket(db, r.ticketId);
		if (t.column_phase !== 'work') throw notInWork(actor, t);
		const profile = getProfile(db, r.profileId);
		if (r.resumedFromRunId !== undefined) assertResumable(db, t, r.resumedFromRunId);
		assertAdmitted(db, t, profile, r.resumedFromRunId);
		const trigger = r.resumedFromRunId === undefined ? (r.trigger ?? 'manual') : 'resume';
		const priority = derivePriority(db, t.id, t.column_id, trigger);
		const id = insertRun(db, t, r, trigger, priority);
		emit({ type: 'run.created', projectId: t.project_id, ticketId: t.id, actor, runId: id });
		return { id };
	});
}

type NewRun = {
	ticketId: number;
	profileId: number;
	trigger?: 'manual' | 'on_enter';
	resumedFromRunId?: number;
	resumeReason?: ResumeReason;
	notBefore?: string;
	/** The human picked this profile for this one run; a continuation inherits it. */
	oneOff?: boolean;
};

function insertRun(
	db: DatabaseSync,
	t: Ticket,
	r: NewRun,
	trigger: 'manual' | 'on_enter' | 'resume',
	priority: Priority
): number {
	const notBefore = r.notBefore === undefined ? null : canonicalTime(r.notBefore);
	const { id } = db
		.prepare(
			`INSERT INTO runs (ticket_id, column_id, agent_profile_id, trigger, priority,
				resumed_from_run_id, resume_reason, not_before, one_off_profile)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
				coalesce(?9, (SELECT one_off_profile FROM runs WHERE id = ?6), 0)) RETURNING id`
		)
		.get(
			t.id,
			t.column_id,
			r.profileId,
			trigger,
			priority,
			r.resumedFromRunId ?? null,
			r.resumeReason ?? null,
			notBefore,
			r.oneOff === undefined ? null : Number(r.oneOff)
		) as { id: number };
	return id;
}

/** Backlog waits for the human's start; acceptance and done are the human's to decide. */
export function notInWork(actor: Actor, t: Ticket): DomainError {
	return new DomainError(
		'not_in_work',
		`${t.ref} liegt in „${stepName(actor, t.column_step)}“; Durchläufe gibt es nur in den Arbeitsschritten.`,
		t.column_phase === 'open'
			? 'Starte das Ticket mit „Starten“ (startTicket): es rückt in den ersten Arbeitsschritt, und sein Durchlauf startet.'
			: 'Hier entscheidet der Mensch: freigeben (acceptTicket) oder mit Kommentar zurückgeben (returnTicket).'
	);
}

/**
 * A run of the ticket is active, waits in the queue, or was paused by the human and waits to be resumed; a second one
 * would work the same step twice. `except` is the run being resumed, which does not stand in its own way.
 */
function pendingRun(db: DatabaseSync, ticketId: number, except?: number) {
	return db
		.prepare(
			`SELECT id, state FROM runs r WHERE ticket_id = ? AND id IS NOT ?
				AND (state IN ('queued', 'running', 'waiting_approval') OR (${awaitsResume('r')}))
			ORDER BY id LIMIT 1`
		)
		.get(ticketId, except ?? null) as { id: number; state: RunState } | undefined;
}

/** One run per ticket: refuses a second one, with the way out that fits the run already there. */
function assertNoPendingRun(db: DatabaseSync, t: Ticket, except?: number) {
	const pending = pendingRun(db, t.id, except);
	if (!pending) return;
	throw new DomainError(
		'run_pending',
		`${t.ref} hat schon Durchlauf ${pending.id} („${pending.state}“).`,
		pending.state === 'paused'
			? `Setz ihn fort (:fortsetzen ${pending.id}) statt einen zweiten zu starten.`
			: 'Warte, bis er endet, oder brich ihn im Ticket ab (x); danach erneut „Starten“.'
	);
}

const hasOpenQuestion = (db: DatabaseSync, ticketId: number) =>
	db
		.prepare(`SELECT 1 FROM questions q WHERE q.ticket_id = ? AND ${OPEN_QUESTION}`)
		.get(ticketId) !== undefined;

function assertAdmitted(db: DatabaseSync, t: Ticket, profile: Profile, resumedFromRunId?: number) {
	assertNoPendingRun(db, t, resumedFromRunId);
	assertNoOpenQuestion(db, t);
	if (profile.executor === 'acp') assertWorkspaceFits(db, t, profile);
}

function assertNoOpenQuestion(db: DatabaseSync, t: Ticket) {
	if (!hasOpenQuestion(db, t.id)) return;
	throw new DomainError(
		'open_question',
		`${t.ref} wartet auf deine Antwort auf eine offene Frage.`,
		'Beantworte zuerst die Frage; die Antwort setzt die Arbeit fort.'
	);
}

/**
 * The human restarts or accepts a ticket from outside the work phase. A run paused earlier would block the new run
 * and can no longer be resumed; it is left behind, and the ticket says so.
 */
export function abandonHaltedRuns(
	db: DatabaseSync,
	emit: Emit,
	actor: Actor,
	t: Ticket,
	because: string
) {
	const dropped = db
		.prepare(`SELECT id FROM runs WHERE ticket_id = ? AND ${awaitsResume('runs')} ORDER BY id`)
		.all(t.id) as { id: number }[];
	for (const { id } of dropped) {
		db.prepare('UPDATE runs SET halted = 0 WHERE id = ?').run(id);
		appendComment(
			db,
			emit,
			{ ...actor, runId: id },
			t,
			`Durchlauf ${id} (angehalten) wird nicht fortgesetzt: ${because}.\nAusweg: Braucht es die Arbeit noch, gib das Ticket zurück oder starte es mit „Starten“.`,
			true
		);
	}
}

function assertResumable(db: DatabaseSync, t: Ticket, previousRunId: number) {
	const prev = run(db, previousRunId);
	if (prev.ticket_id === t.id && prev.state === 'paused') return;
	throw new DomainError(
		'invalid_resume',
		`Fortsetzen geht nur mit einem angehaltenen Durchlauf von ${t.ref}; Durchlauf ${prev.id} ist „${prev.state}“${prev.ticket_id === t.id ? '' : ' und gehört zu einem anderen Ticket'}.`,
		'Lege den Durchlauf ohne resumedFromRunId an oder nenne den angehaltenen Durchlauf dieses Tickets.'
	);
}

/** The form runs.not_before stores, so that claimRun can compare it as text. */
function canonicalTime(time: string) {
	const date = new Date(time);
	if (Number.isNaN(date.getTime()))
		throw new DomainError(
			'invalid_not_before',
			`„${time}“ ist kein Zeitpunkt.`,
			'Gib notBefore als ISO-8601-Zeitpunkt an, z. B. 2026-10-02T15:00:00Z.'
		);
	return date.toISOString();
}

/**
 * Fresh runs (resumed for context_budget or recovery) in the chain of resumes that ends with this run. The chain starts at the
 * nearest run without a resume reason, so a run the human starts or resumes begins a new one.
 */
export function freshRunsInChain(db: DatabaseSync, runId: number): number {
	const { fresh } = db
		.prepare(
			`WITH RECURSIVE chain (id, resumed_from, reason) AS (
				SELECT id, resumed_from_run_id, resume_reason FROM runs WHERE id = ?
				UNION ALL
				SELECT r.id, r.resumed_from_run_id, r.resume_reason FROM runs r JOIN chain c ON r.id = c.resumed_from WHERE c.reason IS NOT NULL)
			SELECT count(*) AS fresh FROM chain WHERE reason IN ('context_budget', 'recovery')`
		)
		.get(runId) as { fresh: number };
	return fresh;
}

// ponytail: derived once at creation; recompute at claim time if successors finishing first turns out to matter in practice.
function derivePriority(
	db: DatabaseSync,
	ticketId: number,
	columnId: number,
	trigger: 'manual' | 'on_enter' | 'resume'
): Priority {
	const hasWaitingSuccessor = db
		.prepare(
			`SELECT 1 FROM ticket_relations r JOIN tickets s ON s.id = r.to_ticket_id JOIN columns c ON c.id = s.column_id
			WHERE r.from_ticket_id = ? AND r.type = 'blocks' AND c.phase <> 'done'`
		)
		.get(ticketId);
	if (hasWaitingSuccessor) return 'blocker';
	const inCritique =
		db.prepare('SELECT step FROM columns WHERE id = ?').get(columnId)?.step === 'critique';
	if (inCritique && trigger !== 'manual') return 'review';
	return 'normal';
}

/** Moves a queued run ahead of all agent-triggered work in its pool. Only the human may: it outranks everything agents queue. */
export function prioritizeRun(db: DatabaseSync, actor: Actor, runId: number) {
	tx(db, (emit) => {
		if (actor.kind !== 'user')
			throw new DomainError(
				'requires_human',
				'Durchläufe priorisiert nur der Mensch.',
				'Ist etwas dringend: frag den Menschen (requestHuman); das Ticket wartet dann auf ihn.'
			);
		const r = run(db, runId);
		if (r.state !== 'queued')
			throw new DomainError(
				'run_not_queued',
				`Durchlauf ${r.id} ist „${r.state}“ — priorisieren lässt sich nur ein wartender Durchlauf.`,
				'Ein gestarteter Durchlauf wird nicht verdrängt; priorisiere einen wartenden Durchlauf.'
			);
		db.prepare("UPDATE runs SET priority = 'human' WHERE id = ?").run(r.id);
		emit({
			type: 'run.prioritized',
			projectId: r.project_id,
			ticketId: r.ticket_id,
			actor,
			runId: r.id
		});
	});
}

export type WaitReason = {
	pool: string;
	priority: Priority;
	activeInPool: number;
	poolLimit: number;
	active: number;
	globalLimit: number;
	/** Queued runs of the same pool that will be claimed first. */
	ahead: number;
	/** Why it waits, as codes with parameters for the UI to translate. */
	causes: WaitCause[];
	text: string;
};
type WaitRow = Omit<WaitReason, 'poolLimit' | 'globalLimit' | 'text' | 'causes'> & {
	halt: 'stop' | 'pause' | null;
	/** Whether the machine of a `runner:` pool is paired, and when it was last connected. */
	paired: 0 | 1;
	lastSeen: string | null;
};
type Machine = { name: string; paired: boolean; lastSeen: string | null };

const WAIT_ROWS = `SELECT r.id AS runId, r.priority, p.pool, (SELECT kind FROM runner_halt) AS halt,
		EXISTS (SELECT 1 FROM runners m WHERE ?2 || m.name = p.pool) AS paired,
		(SELECT m.last_seen_at FROM runners m WHERE ?2 || m.name = p.pool) AS lastSeen,
		(SELECT count(*) FROM runs a WHERE a.state IN ('running', 'waiting_approval')) AS active,
		(SELECT count(*) FROM runs a JOIN agent_profiles ap ON ap.id = a.agent_profile_id
			WHERE a.state IN ('running', 'waiting_approval') AND ap.pool = p.pool) AS activeInPool,
		(SELECT count(*) FROM runs q JOIN agent_profiles qp ON qp.id = q.agent_profile_id
			WHERE q.state = 'queued' AND qp.pool = p.pool AND (${rank('q.priority')}, q.id) < (${rank('r.priority')}, r.id)) AS ahead
	FROM runs r JOIN agent_profiles p ON p.id = r.agent_profile_id WHERE r.state = 'queued'`;

/** Why each queued run does not run yet, in one query; `runId` narrows it to one run. */
export function waitReasons(
	db: DatabaseSync,
	limits: Limits,
	runId?: number
): Map<number, WaitReason> {
	const rows = db
		.prepare(`${WAIT_ROWS} AND (?1 IS NULL OR r.id = ?1)`)
		.all(runId ?? null, RUNNER_POOL_PREFIX) as (WaitRow & { runId: number })[];
	return new Map(
		rows.map(({ runId: id, halt, paired, lastSeen, ...counts }) => {
			const reason = {
				...counts,
				poolLimit: limits.pools[counts.pool] ?? slotsWithoutEntry(counts.pool),
				globalLimit: limits.global
			};
			const offline =
				counts.pool.startsWith(RUNNER_POOL_PREFIX) && !(counts.pool in limits.pools)
					? { name: counts.pool.slice(RUNNER_POOL_PREFIX.length), paired: !!paired, lastSeen }
					: undefined;
			const causes: WaitCause[] = halt ? [{ code: `halt_${halt}` }] : waitCauses(reason, offline);
			return [id, { ...reason, causes, text: causesText(causes) }];
		})
	);
}

/** Why a queued run does not run yet; undefined unless the run is queued. */
export const waitReason = (db: DatabaseSync, runId: number, limits: Limits) =>
	waitReasons(db, limits, runId).get(runId);

/** `offline` is the machine of a `runner:` pool that is not connected: that, not a full pool of 0, is why the run waits. */
function waitCauses(r: Omit<WaitReason, 'text' | 'causes'>, offline?: Machine): WaitCause[] {
	const causes: WaitCause[] = [];
	if (offline) causes.push(machineCause(offline));
	else if (r.activeInPool >= r.poolLimit)
		causes.push({ code: 'pool_full', pool: r.pool, active: r.activeInPool, limit: r.poolLimit });
	if (r.active >= r.globalLimit)
		causes.push({ code: 'global_full', active: r.active, limit: r.globalLimit });
	if (r.ahead > 0) causes.push({ code: 'ahead', count: r.ahead });
	return causes.length ? causes : [{ code: 'claim' }];
}

function machineCause({ name, paired, lastSeen }: Machine): WaitCause {
	if (!paired) return { code: 'machine_unpaired', machine: name };
	if (!lastSeen) return { code: 'machine_never_connected', machine: name };
	return { code: 'machine_offline', machine: name, since: `${lastSeen.slice(0, 16)} UTC` };
}

const MACHINE_CAUSES = new Set(['machine_offline', 'machine_never_connected', 'machine_unpaired']);
const MACHINE_WAY_OUT =
	'Ausweg: Dort `kabai-studio runner start` ausführen (bzw. unter Einstellungen → Rechner koppeln) oder den Durchlauf abbrechen und mit einem anderen Profil starten.';

function causeText(c: WaitCause): string {
	switch (c.code) {
		case 'machine_offline':
			return `Rechner „${c.machine}“ ist nicht verbunden seit ${c.since}`;
		case 'machine_never_connected':
			return `Rechner „${c.machine}“ wurde noch nie verbunden`;
		case 'machine_unpaired':
			return `Rechner „${c.machine}“ ist nicht gekoppelt`;
		case 'halt_stop':
			return 'alles gestoppt — weiter mit :fortsetzen all';
		case 'halt_pause':
			return 'alle Durchläufe angehalten — weiter mit :fortsetzen all';
		case 'claim':
			return 'startet gleich';
		case 'pool_full':
			return `Pool „${c.pool}“ ist voll (${c.active} von ${c.limit} aktiv)`;
		case 'global_full':
			return `das globale Limit ist erreicht (${c.active} von ${c.limit} aktiv)`;
		case 'ahead':
			return `vor ihm in der Warteschlange: ${c.count}`;
	}
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The German reason shown on the overview and the ticket, where „wartet“ already stands beside it;
 * the board translates the codes instead.
 */
function causesText(causes: WaitCause[]) {
	const [first, ...rest] = causes;
	if (!MACHINE_CAUSES.has(first.code)) return `${capitalized(causes.map(causeText).join(', '))}.`;
	const also = rest.length ? ` Außerdem: ${rest.map(causeText).join(', ')}.` : '';
	return `${causeText(first)}.${also} ${MACHINE_WAY_OUT}`;
}

/**
 * queued → running. Creates the run token and returns it in plain text exactly once, here; only its hash is stored.
 * (Not in createRun already: queued runs outlive a restart, and the plain text would then be lost.)
 */
export function startRun(db: DatabaseSync, actor: Actor, runId: number): { token: string } {
	return tx(db, (emit) => start(db, emit, actor, runId));
}

function start(db: DatabaseSync, emit: Emit, actor: Actor, runId: number) {
	const token = randomBytes(32).toString('base64url');
	transition(
		db,
		emit,
		actor,
		runId,
		'running',
		'startRun',
		', started_at = CURRENT_TIMESTAMP, token_hash = ?',
		hash(token)
	);
	assignTicketToRun(db, emit, actor, run(db, runId));
	return { token };
}

/** The board shows who works a ticket from the moment its run starts, also for runs that only read or fail early. */
function assignTicketToRun(db: DatabaseSync, emit: Emit, actor: Actor, r: Run) {
	db.prepare('UPDATE tickets SET assignee = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
		actorLabel({ kind: 'agent', runId: r.id }),
		r.ticket_id
	);
	emit({
		type: 'ticket.updated',
		projectId: r.project_id,
		ticketId: r.ticket_id,
		actor,
		runId: r.id,
		fields: ['assignee']
	});
}

// An active run without a profile counts towards the global limit only.
export const CLAIM = `WITH active AS (
	SELECT p.pool FROM runs r LEFT JOIN agent_profiles p ON p.id = r.agent_profile_id WHERE r.state IN ('running', 'waiting_approval'))
SELECT r.id, r.ticket_id AS ticketId, t.project_id AS projectId, r.agent_profile_id AS profileId
FROM runs r JOIN agent_profiles p ON p.id = r.agent_profile_id JOIN tickets t ON t.id = r.ticket_id
WHERE r.state = 'queued'
	AND NOT EXISTS (SELECT 1 FROM runner_halt)
	AND (r.not_before IS NULL OR r.not_before <= ?3)
	AND (SELECT count(*) FROM active) < ?1
	AND (SELECT count(*) FROM active a WHERE a.pool = p.pool) < coalesce((SELECT value FROM json_each(?2) WHERE key = p.pool),
		iif(substr(p.pool, 1, length(?5)) = ?5, 0, ?4))
ORDER BY ${rank('r.priority')}, r.id LIMIT 1`;

/**
 * Starts the most urgent queued run (oldest among equal priorities) whose pool and the global limit have room and whose not_before
 * has passed, or returns undefined — always while the kill switch is set. Selection and start share one write transaction, so concurrent runners never claim the same run or exceed a limit.
 */
/** `holds` may keep a queued run back before it starts: it ends as paused, waiting for the question `holds` asked. */
export function claimRun(
	db: DatabaseSync,
	actor: Actor,
	limits: Limits,
	now = new Date(),
	holds: (db: DatabaseSync, runId: number) => boolean = () => false
) {
	return tx(db, (emit) => {
		let next = nextQueued(db, limits, now);
		while (next && holds(db, next.id)) {
			endHeld(db, emit, actor, next.id);
			next = nextQueued(db, limits, now);
		}
		if (!next) return undefined;
		const { profileId, ...claimed } = next;
		return {
			...claimed,
			profile: getProfile(db, profileId),
			...start(db, emit, actor, claimed.id)
		};
	});
}

type Queued = { id: number; ticketId: number; projectId: number; profileId: number };

const nextQueued = (db: DatabaseSync, limits: Limits, now: Date) =>
	db
		.prepare(CLAIM)
		.get(
			limits.global,
			JSON.stringify(limits.pools),
			now.toISOString(),
			DEFAULT_POOL_SLOTS,
			RUNNER_POOL_PREFIX
		) as Queued | undefined;

// not a step of the state machine: the run never started, and only paused lets an answer continue it
function endHeld(db: DatabaseSync, emit: Emit, actor: Actor, runId: number) {
	const { ticket_id: ticketId, project_id: projectId } = run(db, runId);
	db.prepare("UPDATE runs SET state = 'paused', finished_at = CURRENT_TIMESTAMP WHERE id = ?").run(
		runId
	);
	emit({
		type: 'run.state_changed',
		projectId,
		ticketId,
		actor,
		runId,
		from: 'queued',
		to: 'paused'
	});
}

/** running ↔ waiting_approval (approval requested or decided). */
export function setRunState(
	db: DatabaseSync,
	actor: Actor,
	runId: number,
	to: 'running' | 'waiting_approval'
) {
	tx(db, (emit) => transition(db, emit, actor, runId, to, 'setRunState'));
}

/** The end of a run; `failed` requires an error text, in the type and at runtime. */
export type RunEnd = (
	{ state: 'failed'; error: string } | { state: Exclude<EndState, 'failed'>; error?: string }
) & { usage?: Usage };

/** Ends the run: revokes the token, adds the last usage and returns the totals. */
export function finishRun(db: DatabaseSync, actor: Actor, runId: number, end: RunEnd) {
	return tx(db, (emit) => {
		if (end.state === 'failed' && !end.error?.trim())
			throw new DomainError(
				'error_required',
				`Durchlauf ${runId} als „failed“ beenden geht nur mit Fehlertext.`,
				'Gib `error` an: in einem Satz, was schiefging — der Mensch sieht ihn am Durchlauf.'
			);
		// The error text comes from the agent or provider and may contain a secret, so it is masked before writing.
		return transition(
			db,
			emit,
			actor,
			runId,
			end.state,
			'finishRun',
			`, finished_at = CURRENT_TIMESTAMP, token_hash = NULL, error = ?, ${ADD_USAGE}`,
			end.error ? mask(end.error) : null,
			...usage(end.usage)
		);
	});
}

/**
 * Appends an event: `seq` has no gaps per run (MAX+1 in the same write transaction). Retry-safe through `key`:
 * the same request again returns the existing seq with `duplicate: true` — no second event, no bus event, no double usage.
 */
export function appendEvent(
	db: DatabaseSync,
	actor: Actor,
	runId: number,
	e: { type: RunEventType; payload?: unknown; key?: string; usage?: Usage }
): { seq: number; duplicate: boolean } {
	return tx(db, (emit) => {
		const r = run(db, runId);
		const payload = JSON.stringify(mask(e.payload ?? {}));
		const repeatedSeq =
			e.key === undefined ? undefined : repeatedEventSeq(db, r.id, e.key, e.type, payload);
		if (repeatedSeq !== undefined) return { seq: repeatedSeq, duplicate: true };
		assertAcceptsEvents(r);
		const { seq } = db
			.prepare(
				`INSERT INTO run_events (run_id, seq, type, payload, idempotency_key)
				SELECT ?1, coalesce(max(seq), 0) + 1, ?2, ?3, ?4 FROM run_events WHERE run_id = ?1 RETURNING seq`
			)
			.get(r.id, e.type, payload, e.key ?? null) as { seq: number };
		if (e.usage)
			db.prepare(`UPDATE runs SET ${ADD_USAGE} WHERE id = ?`).run(...usage(e.usage), r.id);
		emit({
			type: 'run.event',
			projectId: r.project_id,
			ticketId: r.ticket_id,
			actor,
			runId: r.id,
			seq,
			eventType: e.type,
			key: e.key,
			payload: JSON.parse(payload)
		});
		return { seq, duplicate: false };
	});
}

/** The seq of an identical event already stored under `key`; throws if the key holds a different event. */
function repeatedEventSeq(
	db: DatabaseSync,
	runId: number,
	key: string,
	type: RunEventType,
	payload: string
): number | undefined {
	const old = db
		.prepare('SELECT seq, type, payload FROM run_events WHERE run_id = ? AND idempotency_key = ?')
		.get(runId, key);
	if (!old) return undefined;
	if (old.type === type && old.payload === payload) return old.seq as number;
	throw new DomainError(
		'idempotency_conflict',
		`Durchlauf ${runId} hat unter dem Schlüssel „${key}“ schon ein anderes Event (seq ${old.seq}).`,
		'Eine Wiederholung sendet Typ und Payload unverändert; ein neues Event braucht einen neuen Schlüssel.'
	);
}

function assertAcceptsEvents(r: Run) {
	if (r.state === 'running' || r.state === 'waiting_approval') return;
	throw new DomainError(
		'run_not_active',
		`Durchlauf ${r.id} ist „${r.state}“ — Events nimmt nur ein laufender Durchlauf an.`,
		r.state === 'queued'
			? 'Starte den Durchlauf zuerst (startRun).'
			: 'Events vor finishRun schreiben; weitere Arbeit braucht einen neuen Durchlauf.'
	);
}

/** The branch a coding agent's machine works on for the run; the name is the machine's. */
export function setRunBranch(db: DatabaseSync, runId: number, branch: string) {
	db.prepare('UPDATE runs SET branch = ? WHERE id = ?').run(mask(branch), runId);
}

/** The running run of a run token (studio MCP); undefined if the token is unknown or the run has ended. */
export function runForToken(db: DatabaseSync, token: string) {
	return db
		.prepare(
			'SELECT r.id AS runId, r.ticket_id AS ticketId, t.project_id AS projectId FROM runs r JOIN tickets t ON t.id = r.ticket_id WHERE r.token_hash = ?'
		)
		.get(hash(token)) as { runId: number; ticketId: number; projectId: number } | undefined;
}

// ponytail: profile changes emit no bus event (StudioEvent requires a projectId); add one when the profile UI needs live updates.

/** Profiles decide the model, permissions and approvals of runs — an agent must not change them, or it could grant itself permissions. */
function requireNotAgent(actor: Actor) {
	if (actor.kind === 'agent')
		throw new DomainError(
			'requires_human',
			'Agent-Profile ändert nur der Mensch.',
			'Brauchst du ein anderes Profil oder mehr Rechte: frag den Menschen (requestHuman).'
		);
}

function profileFields(input: object): [string, SQLInputValue][] {
	return Object.entries(input)
		.filter(([, v]) => v !== undefined)
		.map(([k, v]) => {
			if (!(PROFILE_FIELDS as readonly string[]).includes(k))
				throw new DomainError(
					'unknown_field',
					`Das Profilfeld „${k}“ gibt es nicht.`,
					`Felder: ${PROFILE_FIELDS.join(', ')}.`
				);
			return [k, JSON_FIELDS.includes(k) ? JSON.stringify(v) : v];
		});
}

/** Accepts only a reference to a key. The message never repeats the value — it could be a key pasted by mistake. */
export function checkKeyRef(ref: string) {
	if (!/^(secret:\S+|\$\{\w+\})$/.test(ref))
		throw new DomainError(
			'invalid_secret_ref',
			'api_key_ref ist kein Verweis. Erlaubt sind secret:<name> (verschlüsselt gespeichertes Secret) und ${NAME} (Umgebungsvariable); der Key selbst wird hier nie gespeichert.',
			'Speichere den Key als Secret und trage secret:<name> ein.'
		);
}

export const MACHINE_KEY_MAX = 128;
export type Workspace = { machine: string; workspace: string };

export const isMachineKey = (value: string | null | undefined) =>
	!!value && value.length <= MACHINE_KEY_MAX && !UNPRINTABLE.test(value);

function checkMachineKey(value: string | null | undefined, label: string) {
	if (isMachineKey(value)) return;
	throw new DomainError(
		'invalid_key',
		`${label} braucht 1 bis ${MACHINE_KEY_MAX} druckbare Zeichen.`,
		'Wähle einen der angebotenen Einträge; ändere sonst den Schlüssel in der runner.json des Rechners.'
	);
}

export function getWorkspace(db: DatabaseSync, projectId: number): Workspace | null {
	const row = db.prepare('SELECT machine, workspace FROM projects WHERE id = ?').get(projectId) as
		{ machine: string | null; workspace: string | null } | undefined;
	return row?.machine && row.workspace ? { machine: row.machine, workspace: row.workspace } : null;
}

/** A run that may still use its place again: active or queued, paused by the human, or paused on an open question. */
const stillOpen = (alias: string) =>
	`(${alias}.state IN ('queued', 'running', 'waiting_approval') OR (${awaitsResume(alias)})
		OR (${alias}.state = 'paused' AND EXISTS (SELECT 1 FROM questions q WHERE q.run_id = ${alias}.id AND ${OPEN_QUESTION})))`;

/**
 * The newest run a „Starten“ would be refused for, as a column of a query over tickets `t` and their columns `c`.
 * A start from the backlog drops halted runs, so those are not in its way there.
 */
export const RUN_IN_THE_WAY = `(SELECT r.id FROM runs r WHERE r.ticket_id = t.id AND ${stillOpen('r')}
	AND NOT (r.state = 'paused' AND r.halted = 1 AND c.phase = 'open') ORDER BY r.id DESC LIMIT 1)`;

export function openRunsOfProfile(db: DatabaseSync, profileId: number): number[] {
	return db
		.prepare(
			`SELECT r.id FROM runs r WHERE r.agent_profile_id = ? AND ${stillOpen('r')} ORDER BY r.id`
		)
		.all(profileId)
		.map((row) => row.id as number);
}

/** Coding agent runs of the project that may still come back to their worktree. */
function openAgentRuns(db: DatabaseSync, projectId: number): number[] {
	return db
		.prepare(
			`SELECT r.id FROM runs r
			JOIN tickets t ON t.id = r.ticket_id JOIN agent_profiles p ON p.id = r.agent_profile_id
			WHERE t.project_id = ? AND p.executor = 'acp' AND ${stillOpen('r')}
			ORDER BY r.id`
		)
		.all(projectId)
		.map((row) => row.id as number);
}

function softwareProject(db: DatabaseSync, projectId: number) {
	const project = db.prepare('SELECT key, variant FROM projects WHERE id = ?').get(projectId) as
		{ key: string; variant: string } | undefined;
	if (!project)
		throw new DomainError('not_found', `Projekt ${projectId} gibt es nicht.`, 'Prüfe die ID.');
	if (project.variant !== 'software')
		throw new DomainError(
			'workspace_not_supported',
			`${project.key} ist kein Software-Projekt und hat keinen Workspace.`,
			'Nutze hier ein Modell-Profil.'
		);
	return project;
}

/** Where coding agents work in a software project; null removes it. Only the human: it decides which code agents touch. */
export function setWorkspace(
	db: DatabaseSync,
	actor: Actor,
	projectId: number,
	next: Workspace | null
) {
	tx(db, () => {
		if (actor.kind !== 'user')
			throw new DomainError(
				'requires_human',
				'Den Workspace eines Projekts wählt nur der Mensch.',
				'Brauchst du einen anderen Workspace: frag den Menschen (requestHuman).'
			);
		const { key } = softwareProject(db, projectId);
		if (next) {
			checkMachineKey(next.machine, 'Der Rechnername');
			checkMachineKey(next.workspace, 'Der Workspace');
		}
		const current = getWorkspace(db, projectId);
		if (current?.machine === next?.machine && current?.workspace === next?.workspace) return;
		const busy = openAgentRuns(db, projectId);
		if (busy.length)
			throw new DomainError(
				'workspace_in_use',
				`Der Workspace von ${key} wird noch gebraucht: Durchläufe von Coding-Agents ${busy.join(', ')}.`,
				'Warte, bis sie enden, brich sie ab, setze sie fort oder beantworte ihre Frage, dann erneut speichern.'
			);
		db.prepare('UPDATE projects SET machine = ?, workspace = ? WHERE id = ?').run(
			next?.machine ?? null,
			next?.workspace ?? null,
			projectId
		);
	});
}

export const isWorkspaceRefusal = (err: DomainError) =>
	err.code === 'no_workspace' || err.code === 'workspace_on_other_machine';

/** A coding agent works in the project's workspace, which must be on the machine its profile names. */
function assertWorkspaceFits(db: DatabaseSync, t: Ticket, profile: Profile) {
	const machine = profile.pool.slice(RUNNER_POOL_PREFIX.length);
	const current = getWorkspace(db, t.project_id);
	if (current?.machine === machine) return;
	const where = `auf der Projektseite /p/${t.ref.split('-')[0]} unter „Workspace“ einen Workspace auf „${machine}“`;
	if (!current)
		throw new DomainError(
			'no_workspace',
			`${t.ref}: Das Projekt hat keinen Workspace, in dem „${profile.name}“ arbeiten kann.`,
			`Wähle ${where} — oder starte mit einem Modell-Profil.`
		);
	throw new DomainError(
		'workspace_on_other_machine',
		`${t.ref}: Der Workspace liegt auf „${current.machine}“, „${profile.name}“ läuft auf „${machine}“.`,
		`Wähle ${where} oder ein Profil für „${current.machine}“.`
	);
}

/** A coding agent runs on a paired machine, the built-in agent in the server: the pool follows from that. */
function checkPlace(p: Partial<Profile>) {
	const pool = p.pool ?? 'local';
	const onMachine = pool.startsWith(RUNNER_POOL_PREFIX);
	if (p.executor === 'acp') {
		if (!onMachine)
			throw new DomainError(
				'invalid_pool',
				'Ein acp-Profil läuft auf einem gekoppelten Rechner.',
				`Setze pool auf ${RUNNER_POOL_PREFIX}<Rechnername>.`
			);
		checkMachineKey(pool.slice(RUNNER_POOL_PREFIX.length), 'Der Rechnername');
		checkMachineKey(p.agent, 'Der Agent');
	} else if (onMachine)
		throw new DomainError(
			'invalid_pool',
			'Ein builtin-Profil läuft im Server und belegt keinen Rechner.',
			'Setze pool auf local oder cloud.'
		);
}

function checkProfile(db: DatabaseSync, p: Partial<Profile>, id: number | null) {
	if (p.api_key_ref != null) checkKeyRef(p.api_key_ref);
	const required = p.executor === 'acp' ? (['agent'] as const) : (['provider', 'model'] as const);
	const missing = required.filter((k) => !p[k]);
	if (missing.length)
		throw new DomainError(
			'missing_field',
			`Ein ${p.executor}-Profil braucht ${missing.join(' und ')}.`,
			`Setze ${missing.join(', ')}.`
		);
	checkPlace(p);
	if (
		db
			.prepare('SELECT 1 FROM agent_profiles WHERE name = ? AND id IS NOT ?')
			.get(p.name ?? null, id)
	)
		throw new DomainError(
			'name_taken',
			`Ein Profil „${p.name}“ gibt es schon.`,
			'Wähle einen anderen Namen oder bearbeite das vorhandene Profil (updateProfile).'
		);
}

function parseProfile(row: Record<string, unknown>) {
	for (const k of JSON_FIELDS) row[k] = JSON.parse(row[k] as string);
	return row as Profile & { id: number };
}

export function getProfile(db: DatabaseSync, id: number) {
	const row = db
		.prepare(`SELECT id, ${PROFILE_FIELDS.join(', ')} FROM agent_profiles WHERE id = ?`)
		.get(id);
	if (!row)
		throw new DomainError(
			'not_found',
			`Agent-Profil ${id} gibt es nicht.`,
			'listProfiles zeigt die vorhandenen Profile.'
		);
	return parseProfile(row);
}

export function listProfiles(db: DatabaseSync) {
	return db
		.prepare(`SELECT id, ${PROFILE_FIELDS.join(', ')} FROM agent_profiles ORDER BY name`)
		.all()
		.map(parseProfile);
}

export function createProfile(
	db: DatabaseSync,
	actor: Actor,
	p: Partial<Profile> & Pick<Profile, 'name' | 'executor'>
): { id: number } {
	return tx(db, () => {
		requireNotAgent(actor);
		const f = profileFields(p);
		checkProfile(db, p, null);
		return db
			.prepare(
				`INSERT INTO agent_profiles (${f.map(([k]) => k).join(', ')}) VALUES (${f.map(() => '?').join(', ')}) RETURNING id`
			)
			.get(...f.map(([, v]) => v)) as { id: number };
	});
}

const PLACE_FIELDS = ['executor', 'pool', 'agent'] as const;

/**
 * An open run of a coding agent is tied to its machine: the loss of the machine finds the run through the profile's pool,
 * and its worktree and slot are there.
 */
function assertPlaceKept(db: DatabaseSync, stored: Profile & { id: number }, next: Profile) {
	if (stored.executor !== 'acp' && next.executor !== 'acp') return;
	if (PLACE_FIELDS.every((field) => next[field] === stored[field])) return;
	const open = openRunsOfProfile(db, stored.id);
	if (!open.length) return;
	throw new DomainError(
		'profile_in_use',
		`Die Durchläufe dieses Profils sind noch offen: ${open.join(', ')}. Art, Rechner und Agent bleiben bis zu ihrem Ende.`,
		'Warte, bis sie enden, brich sie ab, setze sie fort oder beantworte ihre Frage, dann erneut speichern — oder lege ein neues Profil an.'
	);
}

export function updateProfile(db: DatabaseSync, actor: Actor, id: number, patch: Partial<Profile>) {
	tx(db, () => {
		requireNotAgent(actor);
		const f = profileFields(patch);
		const stored = getProfile(db, id);
		const next = { ...stored, ...patch };
		checkProfile(db, next, id);
		assertPlaceKept(db, stored, next);
		if (f.length)
			db.prepare(
				`UPDATE agent_profiles SET ${f.map(([k]) => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
			).run(...f.map(([, v]) => v), id);
	});
}

/**
 * Deletes a profile while no active run uses it and none is still paused and awaiting resume; ended runs keep
 * their history (agent_profile_id becomes NULL).
 */
export function deleteProfile(db: DatabaseSync, actor: Actor, id: number) {
	tx(db, () => {
		requireNotAgent(actor);
		const { name } = getProfile(db, id);
		const active = db
			.prepare(
				`SELECT id FROM runs WHERE agent_profile_id = ? AND state IN ('queued', 'running', 'waiting_approval') ORDER BY id`
			)
			.all(id);
		if (active.length)
			throw new DomainError(
				'profile_in_use',
				`Profil „${name}“ wird von aktiven Durchläufen genutzt: ${active.map((r) => r.id).join(', ')}.`,
				'Warte, bis die Durchläufe enden, oder brich sie ab, dann erneut löschen.'
			);
		const paused = db
			.prepare(
				`SELECT id FROM runs WHERE agent_profile_id = ? AND (${awaitsResume('runs')}) ORDER BY id`
			)
			.all(id) as { id: number }[];
		if (paused.length)
			throw new DomainError(
				'profile_in_use',
				`Profil „${name}“ wird von angehaltenen Durchläufen genutzt, die noch auf Fortsetzen warten: ${paused.map((r) => r.id).join(', ')}.`,
				'Erst fortsetzen (:fortsetzen all oder :fortsetzen <N>), dann erneut löschen.'
			);
		db.prepare('DELETE FROM agent_profiles WHERE id = ?').run(id);
	});
}
