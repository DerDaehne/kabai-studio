import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, openDb } from '../db';
import { subscribe, type StudioEvent } from '../events';
import { setSecret } from '../secrets';
import * as board from './board';
import { DomainError, type Actor } from './core';
import { pauseRun } from './halt';
import { profileForStep } from './staffing';
import * as runs from './runs';
import { CLAIM } from './runs';

const user: Actor = { kind: 'user' };
const system: Actor = { kind: 'system' };
const LOCAL = {
	name: 'Lokal',
	executor: 'builtin',
	provider: 'openai-compatible',
	model: 'm'
} as const;
const SECRET_KEY = randomBytes(32); // a key of its own, so the test creates no secret.key in the data directory

const tmp = mkdtempSync(join(tmpdir(), 'studio-runs-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function setup(db = openDb(':memory:')) {
	migrate(db);
	const projectId = board.createProject(db, user, { key: 'STU', name: 'Studio' }).id;
	const implement = board.columns(db, projectId).find((c) => c.step === 'implement')!.id;
	const newTicket = () =>
		board.createTicket(db, user, projectId, { title: 'T', column_id: implement }).id;
	const ticketId = newTicket();
	const profileId = runs.createProfile(db, user, LOCAL).id;
	/** Every call without a ticket queues its run on a ticket of its own: a ticket has at most one active run. */
	const queued = (onTicket: number = newTicket()) =>
		runs.createRun(db, system, { ticketId: onTicket, profileId }).id;
	const running = (onTicket?: number) => {
		const id = queued(onTicket);
		runs.startRun(db, system, id);
		return id;
	};
	const row = (id: number) => db.prepare('SELECT * FROM runs WHERE id = ?').get(id)!;
	return { db, projectId, ticketId, newTicket, profileId, queued, running, row };
}

function caught(fn: () => unknown): DomainError {
	try {
		fn();
	} catch (err) {
		if (err instanceof DomainError) return err;
		throw err;
	}
	throw new Error('DomainError erwartet');
}

const seqs = (db: ReturnType<typeof openDb>, runId: number) =>
	db
		.prepare('SELECT seq FROM run_events WHERE run_id = ? ORDER BY seq')
		.all(runId)
		.map((r) => r.seq);

describe('state transitions', () => {
	it('goes through queued → running → waiting_approval → running → succeeded', () => {
		const { db, ticketId, queued, row } = setup();
		const id = queued();
		const backlog = db
			.prepare('SELECT column_id FROM tickets WHERE id = ?')
			.get(ticketId)?.column_id;
		expect(row(id)).toMatchObject({
			state: 'queued',
			trigger: 'manual',
			column_id: backlog,
			token_hash: null,
			started_at: null
		});
		runs.startRun(db, system, id);
		expect(row(id).started_at).not.toBeNull();
		runs.setRunState(db, system, id, 'waiting_approval');
		runs.setRunState(db, system, id, 'running');
		runs.finishRun(db, system, id, { state: 'succeeded' });
		expect(row(id)).toMatchObject({ state: 'succeeded', token_hash: null });
		expect(row(id).finished_at).not.toBeNull();
	});

	it('rejects invalid transitions and names the current state and the allowed next states', () => {
		const { db, queued, row } = setup();
		const id = queued();
		const early = caught(() => runs.finishRun(db, system, id, { state: 'succeeded' }));
		expect(early.code).toBe('invalid_run_transition');
		expect(early.message).toBe(
			'Durchlauf 1 ist „queued“ und kann mit finishRun nicht nach „succeeded“ wechseln. Erlaubt: running (startRun), cancelled (finishRun).'
		);
		// running is an allowed next state, but only startRun creates the token on the way
		expect(caught(() => runs.setRunState(db, system, id, 'running')).message).toContain(
			'kann mit setRunState nicht nach „running“ wechseln. Erlaubt: running (startRun)'
		);
		expect(row(id).state).toBe('queued');

		runs.startRun(db, system, id);
		expect(caught(() => runs.startRun(db, system, id)).message).toBe(
			'Durchlauf 1 ist „running“ und kann mit startRun nicht nach „running“ wechseln. Erlaubt: waiting_approval (setRunState), paused (finishRun), succeeded (finishRun), failed (finishRun), cancelled (finishRun).'
		);
		runs.setRunState(db, system, id, 'waiting_approval');
		expect(caught(() => runs.finishRun(db, system, id, { state: 'succeeded' })).message).toContain(
			'Erlaubt: running (setRunState), paused (finishRun), failed (finishRun), cancelled (finishRun).'
		);

		runs.finishRun(db, user, id, { state: 'cancelled' });
		const late = caught(() => runs.setRunState(db, system, id, 'running'));
		expect(late.message).toBe(
			'Durchlauf 1 ist bereits beendet („cancelled“) und kann nicht nach „running“ wechseln.'
		);
		expect(late.hint).toContain('createRun');
		expect(row(id).state).toBe('cancelled');

		runs.finishRun(db, user, queued(), { state: 'cancelled' }); // cancelled before the start
		expect(caught(() => runs.startRun(db, system, 99)).code).toBe('not_found');
	});

	it('ends the run on paused and resumes only a paused run of the same ticket', () => {
		const { db, projectId, ticketId, profileId, running, row } = setup();
		const paused = running(ticketId);
		runs.finishRun(db, system, paused, { state: 'paused' });
		expect(caught(() => runs.setRunState(db, system, paused, 'running')).code).toBe(
			'invalid_run_transition'
		);

		const next = runs.createRun(db, system, {
			ticketId,
			profileId,
			trigger: 'on_enter',
			resumedFromRunId: paused
		}).id;
		expect(row(next)).toMatchObject({
			state: 'queued',
			trigger: 'resume',
			resumed_from_run_id: paused
		});

		runs.finishRun(db, system, next, { state: 'cancelled' });
		const done = running(ticketId);
		runs.finishRun(db, system, done, { state: 'succeeded' });
		const err = caught(() =>
			runs.createRun(db, system, { ticketId, profileId, resumedFromRunId: done })
		);
		expect(err.code).toBe('invalid_resume');
		expect(err.message).toBe(
			'Fortsetzen geht nur mit einem angehaltenen Durchlauf von STU-1; Durchlauf 3 ist „succeeded“.'
		);
		const other = board.createTicket(db, user, projectId, {
			title: 'Anderes',
			column_id: board.columns(db, projectId).find((c) => c.step === 'implement')!.id
		}).id;
		expect(
			caught(() =>
				runs.createRun(db, system, { ticketId: other, profileId, resumedFromRunId: paused })
			).message
		).toContain('gehört zu einem anderen Ticket');
	});

	it('checks ticket and profile in createRun', () => {
		const { db, ticketId, profileId } = setup();
		expect(caught(() => runs.createRun(db, system, { ticketId, profileId: 99 })).code).toBe(
			'not_found'
		);
		expect(caught(() => runs.createRun(db, system, { ticketId: 99, profileId })).code).toBe(
			'not_found'
		);
		expect(db.prepare('SELECT count(*) AS n FROM runs').get()?.n).toBe(0);
	});
});

describe('run token', () => {
	it('returns the token once in plain text from startRun and stores only its SHA-256 hash', () => {
		const { db, queued, row } = setup();
		const id = queued();
		const { token } = runs.startRun(db, system, id);
		expect(token).toMatch(/^[\w-]{43}$/);
		expect(row(id).token_hash).toBe(createHash('sha256').update(token).digest('hex'));
		const tables = db
			.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
			.all()
			.map((r) => r.name as string);
		for (const t of tables)
			expect(JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all())).not.toContain(token);
		expect(runs.startRun(db, system, queued()).token).not.toBe(token);
	});

	it('is valid while the run is active and expires with its end', () => {
		const { db, projectId, ticketId, queued, row } = setup();
		const id = queued(ticketId);
		const { token } = runs.startRun(db, system, id);
		expect(runs.runForToken(db, token)).toEqual({ runId: id, ticketId, projectId });
		runs.setRunState(db, system, id, 'waiting_approval');
		expect(runs.runForToken(db, token)?.runId).toBe(id);
		runs.finishRun(db, system, id, { state: 'failed', error: 'Modell nicht erreichbar' });
		expect(runs.runForToken(db, token)).toBeUndefined();
		expect(row(id)).toMatchObject({ token_hash: null, error: 'Modell nicht erreichbar' });
		expect(runs.runForToken(db, 'geraten')).toBeUndefined();
	});
});

describe('appendEvent', () => {
	it('assigns seq without gaps per run, even in quick succession over two connections and with rejected events in between', () => {
		const file = join(tmp, 'seq.db');
		const { db, running } = setup(openDb(file));
		const other = openDb(file); // a second connection like a second writer
		const [a, b] = [running(), running()];
		const expected = { [a]: 0, [b]: 0 };
		for (let i = 0; i < 300; i++) {
			const conn = i % 2 ? db : other;
			const runId = i % 3 ? a : b;
			if (i % 50 === 7) {
				expect(() => runs.appendEvent(conn, system, runId, { type: 'chat' as never })).toThrow(
					/CHECK/
				); // rejected → no seq used up
				continue;
			}
			const { seq } = runs.appendEvent(conn, system, runId, {
				type: 'message',
				payload: { i },
				key: `k${i}`
			});
			expect(seq).toBe(++expected[runId]);
		}
		const count = (id: number) => expected[id];
		expect(seqs(db, a)).toEqual(Array.from({ length: count(a) }, (_, i) => i + 1));
		expect(seqs(db, b)).toEqual(Array.from({ length: count(b) }, (_, i) => i + 1));
	});

	it('is retry-safe: the same call again creates no duplicate, no bus event and no double usage', () => {
		const { db, running, row } = setup();
		const id = running();
		const events: StudioEvent[] = [];
		const off = subscribe((e) => events.push(e));
		const call = {
			type: 'tool_call',
			payload: { tool: 'complete_task', args: { id: 3 } },
			key: 'call-1',
			usage: { tokensIn: 10 }
		} as const;
		expect(runs.appendEvent(db, system, id, call)).toEqual({ seq: 1, duplicate: false });
		expect(runs.appendEvent(db, system, id, call)).toEqual({ seq: 1, duplicate: true }); // e.g. repeated after a timeout
		expect(
			runs.appendEvent(db, system, id, { type: 'tool_result', payload: { ok: true } })
		).toEqual({ seq: 2, duplicate: false });

		const conflict = caught(() =>
			runs.appendEvent(db, system, id, { ...call, payload: { tool: 'other' } })
		);
		expect(conflict.code).toBe('idempotency_conflict');
		expect(conflict.message).toBe(
			'Durchlauf 1 hat unter dem Schlüssel „call-1“ schon ein anderes Event (seq 1).'
		);

		runs.finishRun(db, system, id, { state: 'succeeded' });
		expect(runs.appendEvent(db, system, id, call)).toEqual({ seq: 1, duplicate: true }); // a retry after the run has ended
		off();
		expect(seqs(db, id)).toEqual([1, 2]);
		expect(events.filter((e) => e.type === 'run.event').map((e) => e.seq)).toEqual([1, 2]);
		expect(row(id).tokens_in).toBe(10);
	});

	it('masks known secret values in the payload before storing and emitting, and stays idempotent', () => {
		const { db, running } = setup();
		const id = running();
		const SECRET = 'sk-test-appendevent-secret-123';
		setSecret(db, 'appendevent-test', SECRET, false, SECRET_KEY);

		const events: StudioEvent[] = [];
		const off = subscribe((e) => events.push(e));
		const { seq } = runs.appendEvent(db, system, id, {
			type: 'tool_result',
			payload: { output: `token=${SECRET}` },
			key: 'evt-1'
		});
		off();

		const stored = db
			.prepare('SELECT payload FROM run_events WHERE run_id = ? AND seq = ?')
			.get(id, seq) as { payload: string };
		expect(stored.payload).not.toContain(SECRET);
		expect(stored.payload).toContain('[secret:appendevent-test]');
		expect(events.find((e) => e.type === 'run.event')).toMatchObject({
			payload: { output: 'token=[secret:appendevent-test]' }
		});

		// A repeated call with the same key stays idempotent, because the comparison runs on the masked payload.
		expect(
			runs.appendEvent(db, system, id, {
				type: 'tool_result',
				payload: { output: `token=${SECRET}` },
				key: 'evt-1'
			})
		).toEqual({ seq, duplicate: true });
	});

	it('accepts events only from active runs', () => {
		const { db, queued, running } = setup();
		const err = caught(() => runs.appendEvent(db, system, queued(), { type: 'log' }));
		expect(err.code).toBe('run_not_active');
		expect(err.hint).toContain('startRun');
		const id = running();
		runs.setRunState(db, system, id, 'waiting_approval');
		runs.appendEvent(db, system, id, { type: 'permission_decision', payload: { allow: true } });
		runs.finishRun(db, system, id, { state: 'cancelled' });
		expect(caught(() => runs.appendEvent(db, system, id, { type: 'log' })).message).toBe(
			'Durchlauf 2 ist „cancelled“ — Events nimmt nur ein laufender Durchlauf an.'
		);
	});
});

describe('event bus', () => {
	it('publishes every run step and event on the bus after COMMIT, and rejected ones not at all', () => {
		const { db, projectId, ticketId, profileId } = setup();
		const events: StudioEvent[] = [];
		const inTx: boolean[] = [];
		const off = subscribe((e) => {
			events.push(e);
			inTx.push(db.isTransaction);
		});
		const id = runs.createRun(db, user, { ticketId, profileId }).id;
		runs.startRun(db, system, id);
		for (const text of ['a', 'b', 'c'])
			runs.appendEvent(db, system, id, { type: 'message', payload: { text } });
		expect(() => runs.appendEvent(db, system, id, { type: 'unbekannt' as never })).toThrow();
		runs.setRunState(db, system, id, 'waiting_approval');
		runs.setRunState(db, system, id, 'running');
		runs.finishRun(db, system, id, {
			state: 'succeeded',
			usage: { tokensIn: 5, tokensOut: 2, cost: 0.01 }
		});
		off();

		expect(
			events.map((e) => (e.type === 'run.state_changed' ? `${e.from}→${e.to}` : e.type))
		).toEqual([
			'run.created',
			'queued→running',
			'ticket.updated',
			'run.event',
			'run.event',
			'run.event',
			'running→waiting_approval',
			'waiting_approval→running',
			'running→succeeded'
		]);
		expect(
			events.every(
				(e) => e.projectId === projectId && e.ticketId === ticketId && e.runId === id && e.actor
			)
		).toBe(true);
		expect(inTx.every((t) => t === false)).toBe(true);
		expect(
			events.filter((e) => e.type === 'run.event').map((e) => [e.seq, e.eventType, e.payload])
		).toEqual([
			[1, 'message', { text: 'a' }],
			[2, 'message', { text: 'b' }],
			[3, 'message', { text: 'c' }]
		]);
		expect(events.at(-1)).toMatchObject({ tokensIn: 5, tokensOut: 2, cost: 0.01 });
	});

	it('names the key of a run event on the bus, so a live trace pairs a tool result with its call', () => {
		const { db, running } = setup();
		const id = running();
		const events: StudioEvent[] = [];
		const off = subscribe((e) => events.push(e));
		runs.appendEvent(db, system, id, { type: 'tool_result', key: 'call-1:result', payload: {} });
		runs.appendEvent(db, system, id, { type: 'log', payload: {} });
		off();
		expect(events.map((e) => e.key)).toEqual(['call-1:result', undefined]);
	});
});

describe('finishRun', () => {
	it('sums the usage of the events and the finish', () => {
		const { db, running, row } = setup();
		const id = running();
		runs.appendEvent(db, system, id, {
			type: 'message',
			usage: { tokensIn: 100, tokensOut: 20, cost: 0.5 }
		});
		runs.appendEvent(db, system, id, { type: 'tool_call', usage: { tokensIn: 50, tokensOut: 5 } });
		const totals = runs.finishRun(db, system, id, {
			state: 'succeeded',
			usage: { tokensIn: 1, tokensOut: 1, cost: 0.25 }
		});
		expect(totals).toEqual({ tokensIn: 151, tokensOut: 26, cost: 0.75 });
		expect(row(id)).toMatchObject({ tokens_in: 151, tokens_out: 26, cost: 0.75 });
	});

	it('requires an error text for failed (a DomainError instead of a raw CHECK error)', () => {
		const { db, running, row } = setup();
		const id = running();
		for (const end of [{ state: 'failed' }, { state: 'failed', error: '  ' }] as never[]) {
			const err = caught(() => runs.finishRun(db, system, id, end));
			expect(err.code).toBe('error_required');
			expect(err.message).toBe('Durchlauf 1 als „failed“ beenden geht nur mit Fehlertext.');
			expect(err.hint).toContain('error');
		}
		expect(row(id).state).toBe('running');
	});

	it('masks known secret values in the error text before storing it', () => {
		const { db, running, row } = setup();
		const id = running();
		const SECRET = 'sk-test-finishrun-secret-456';
		setSecret(db, 'finishrun-test', SECRET, false, SECRET_KEY);

		runs.finishRun(db, system, id, {
			state: 'failed',
			error: `Provider-Fehler: Key ${SECRET} abgelehnt`
		});

		expect(row(id).error).toBe('Provider-Fehler: Key [secret:finishrun-test] abgelehnt');
		expect(row(id).error).not.toContain(SECRET);
	});
});

describe('agent profiles', () => {
	it('creates, reads, updates and deletes', () => {
		const { db, profileId } = setup();
		const id = runs.createProfile(db, user, {
			name: 'Claude',
			executor: 'builtin',
			provider: 'anthropic',
			model: 'x',
			api_key_ref: 'secret:anthropic',
			params: { temperature: 0.2 }
		}).id;
		expect(runs.getProfile(db, id)).toMatchObject({
			name: 'Claude',
			agent: null,
			params: { temperature: 0.2 },
			permission_policy: {},
			api_key_ref: 'secret:anthropic'
		});
		runs.updateProfile(db, user, id, { model: 'y', api_key_ref: '${ANTHROPIC_API_KEY}' });
		expect(runs.getProfile(db, id)).toMatchObject({
			model: 'y',
			api_key_ref: '${ANTHROPIC_API_KEY}'
		});
		expect(runs.listProfiles(db).map((p) => p.id)).toEqual([id, profileId]); // by name
		runs.deleteProfile(db, user, id);
		expect(caught(() => runs.getProfile(db, id)).code).toBe('not_found');
		runs.createProfile(db, system, {
			name: 'Agent',
			executor: 'acp',
			agent: 'opencode',
			pool: 'runner:box'
		}); // onboarding creates the defaults as system
	});

	it('rejects a plain-text key without repeating it in the message', () => {
		const { db, profileId } = setup();
		for (const ref of ['sk-geheim-123', 'secret:', 'secret:mit leerzeichen', '${NICHT-ERLAUBT}']) {
			const err = caught(() => runs.updateProfile(db, user, profileId, { api_key_ref: ref }));
			expect(err.code).toBe('invalid_secret_ref');
			expect(err.message + err.hint).not.toContain('geheim');
		}
		expect(runs.getProfile(db, profileId).api_key_ref).toBeNull();
	});

	it('checks required fields per executor, unique names and unknown fields', () => {
		const { db, profileId } = setup();
		expect(
			caught(() => runs.createProfile(db, user, { name: 'X', executor: 'builtin', provider: 'p' }))
				.message
		).toBe('Ein builtin-Profil braucht model.');
		expect(caught(() => runs.updateProfile(db, user, profileId, { executor: 'acp' })).message).toBe(
			'Ein acp-Profil braucht agent.'
		);
		expect(caught(() => runs.createProfile(db, user, LOCAL)).code).toBe('name_taken');
		runs.updateProfile(db, user, profileId, { name: 'Lokal' }); // its own name is no conflict
		expect(
			caught(() => runs.updateProfile(db, user, profileId, { api_key: 'x' } as never)).code
		).toBe('unknown_field');
	});

	it('lets no agent create, update or delete profiles', () => {
		const { db, profileId } = setup();
		const agent: Actor = { kind: 'agent', runId: 1 };
		expect(caught(() => runs.createProfile(db, agent, { ...LOCAL, name: 'Meins' })).code).toBe(
			'requires_human'
		);
		expect(
			caught(() =>
				runs.updateProfile(db, agent, profileId, { permission_policy: { shell: 'allow' } })
			).code
		).toBe('requires_human');
		expect(caught(() => runs.deleteProfile(db, agent, profileId)).code).toBe('requires_human');
		expect(runs.getProfile(db, profileId).permission_policy).toEqual({});
	});

	it('deletes only without active runs (queued, running, waiting_approval), and ended runs keep their history', () => {
		const { db, profileId, queued, running, row } = setup();
		const [waiting, active, approval] = [queued(), running(), running()];
		runs.setRunState(db, system, approval, 'waiting_approval');
		const err = caught(() => runs.deleteProfile(db, user, profileId));
		expect(err.code).toBe('profile_in_use');
		expect(err.message).toBe('Profil „Lokal“ wird von aktiven Durchläufen genutzt: 1, 2, 3.');
		runs.finishRun(db, system, active, { state: 'succeeded' });
		runs.finishRun(db, user, approval, { state: 'cancelled' });
		// a queued run alone blocks it: without a profile the runner could not start it any more
		expect(caught(() => runs.deleteProfile(db, user, profileId)).message).toBe(
			'Profil „Lokal“ wird von aktiven Durchläufen genutzt: 1.'
		);
		runs.finishRun(db, user, waiting, { state: 'cancelled' });
		runs.deleteProfile(db, user, profileId);
		expect(row(active)).toMatchObject({ state: 'succeeded', agent_profile_id: null });
	});

	it('refuses to delete a profile a paused run is still waiting to resume, with a hint to resume first', () => {
		const { db, profileId, running } = setup();
		const halted = running();
		pauseRun(db, user, halted);

		const err = caught(() => runs.deleteProfile(db, user, profileId));

		expect(err.code).toBe('profile_in_use');
		expect(err.message).toBe(
			`Profil „Lokal“ wird von angehaltenen Durchläufen genutzt, die noch auf Fortsetzen warten: ${halted}.`
		);
		expect(err.hint).toBe(
			'Erst fortsetzen (:fortsetzen all oder :fortsetzen <N>), dann erneut löschen.'
		);
	});
});

describe('comments', () => {
	it('gives an agent comment the run id and a human comment none', () => {
		const { db, ticketId, running } = setup();
		const id = running();
		board.addComment(db, { kind: 'agent', runId: id }, ticketId, 'erledigt');
		board.addComment(db, user, ticketId, 'danke');
		expect(db.prepare('SELECT author, run_id FROM comments ORDER BY id').all()).toEqual([
			{ author: 'agent (Run 1)', run_id: id },
			{ author: 'user', run_id: null }
		]);
	});
});

describe('assignee', () => {
	it('makes a starting run the assignee of its ticket, whether started directly or claimed by the runner', () => {
		const { db, ticketId, queued, profileId } = setup();
		const assignee = () =>
			db.prepare('SELECT assignee FROM tickets WHERE id = ?').get(ticketId)?.assignee;
		const first = queued(ticketId);
		expect(assignee()).toBeNull();
		runs.startRun(db, system, first);
		expect(assignee()).toBe(`agent (Run ${first})`);
		runs.finishRun(db, system, first, { state: 'succeeded' });

		const second = runs.createRun(db, system, { ticketId, profileId }).id;
		expect(runs.claimRun(db, system, { global: 4, pools: { local: 2 } })?.id).toBe(second);
		expect(assignee()).toBe(`agent (Run ${second})`);
	});
});

describe('query plan: claimRun must not scan runs fully', () => {
	const claimParams = [5, '{}', '2026-01-01T00:00:00.000Z'];
	const planLines = (db: ReturnType<typeof openDb>) =>
		(db.prepare(`EXPLAIN QUERY PLAN ${CLAIM}`).all(...claimParams) as { detail: string }[]).map(
			(r) => r.detail
		);

	it('scans runs fully before migration 015', () => {
		const bundled = import.meta.glob<string>('/migrations/*.sql', {
			query: '?raw',
			import: 'default',
			eager: true
		});
		const db = openDb(':memory:');
		migrate(
			db,
			Object.fromEntries(Object.entries(bundled).filter(([path]) => path < '/migrations/015'))
		);
		expect(planLines(db)).toContain('SCAN r');
	});

	it('searches runs by index instead of scanning after migration 015', () => {
		const db = openDb(':memory:');
		migrate(db);
		const lines = planLines(db);
		expect(lines).not.toContain('SCAN r');
		expect(lines).toContain('SEARCH r USING INDEX runs_by_state (state=?)');
	});
});

describe('coding agent profiles and workspaces', () => {
	const AGENT = { name: 'Coder', executor: 'acp', agent: 'opencode', pool: 'runner:box' } as const;
	const HOME = { machine: 'box', workspace: 'app' };
	const agentActor: Actor = { kind: 'agent', runId: 1 };

	function withAgent() {
		const s = setup();
		const agentProfile = runs.createProfile(s.db, user, AGENT).id;
		const agentRun = (ticketId = s.newTicket()) =>
			runs.createRun(s.db, system, { ticketId, profileId: agentProfile }).id;
		const workspace = (next: runs.Workspace | null) =>
			runs.setWorkspace(s.db, user, s.projectId, next);
		return { ...s, agentProfile, agentRun, workspace };
	}

	it('keeps a coding agent in a machine pool and the built-in agent out of it', () => {
		const { db, profileId } = setup();
		for (const bad of [{ pool: 'local' }, { pool: undefined }, { pool: 'runner:' }]) {
			expect(() => runs.createProfile(db, user, { ...AGENT, ...bad })).toThrow(DomainError);
		}
		expect(caught(() => runs.createProfile(db, user, { ...AGENT, pool: 'gpu-server' })).code).toBe(
			'invalid_pool'
		);
		expect(caught(() => runs.updateProfile(db, user, profileId, { pool: 'runner:box' })).code).toBe(
			'invalid_pool'
		);
		expect(caught(() => runs.createProfile(db, user, { ...AGENT, agent: '' })).code).toBe(
			'missing_field'
		);
	});

	it.each([
		['too long', 'a'.repeat(129)],
		['with a control character', 'a\nb'],
		['with a bidi override', 'a\u202Eb']
	])('refuses a machine key %s', (_, bad) => {
		const { db, workspace } = withAgent();
		const create = (patch: Partial<runs.Profile>) =>
			caught(() => runs.createProfile(db, user, { ...AGENT, name: 'x', ...patch })).code;
		expect(create({ agent: bad })).toBe('invalid_key');
		expect(create({ pool: `runner:${bad}` })).toBe('invalid_key');
		expect(caught(() => workspace({ machine: 'box', workspace: bad })).code).toBe('invalid_key');
		expect(caught(() => workspace({ machine: bad, workspace: 'app' })).code).toBe('invalid_key');
	});

	it('accepts a machine key of exactly 128 characters', () => {
		const { db, projectId, workspace } = withAgent();
		const longest = 'a'.repeat(128);
		runs.createProfile(db, user, {
			...AGENT,
			name: 'x',
			agent: longest,
			pool: `runner:${longest}`
		});
		workspace({ machine: longest, workspace: longest });
		expect(runs.getWorkspace(db, projectId)).toEqual({ machine: longest, workspace: longest });
	});

	it('refuses a coding agent run without a workspace and names the way out', () => {
		const { db, ticketId, agentRun } = withAgent();
		const err = caught(() => agentRun(ticketId));
		expect(err.code).toBe('no_workspace');
		expect(err.hint).toContain('/p/STU');
		expect(err.hint).toContain('„box“');
		expect(db.prepare('SELECT count(*) AS n FROM runs').get()).toEqual({ n: 0 });
	});

	it('refuses a coding agent run when the workspace is on another machine', () => {
		const { ticketId, agentRun, workspace } = withAgent();
		workspace({ machine: 'laptop', workspace: 'app' });
		const err = caught(() => agentRun(ticketId));
		expect(err.code).toBe('workspace_on_other_machine');
		expect(err.message).toContain('„laptop“');
		expect(err.hint).toContain('„box“');
	});

	it('admits a coding agent run whose machine holds the workspace, and a model run without any', () => {
		const { agentRun, workspace, queued } = withAgent();
		queued();
		workspace(HOME);
		expect(agentRun()).toBeGreaterThan(0);
	});

	it('lets only the human choose the workspace of a software project', () => {
		const { db, projectId, workspace } = withAgent();
		for (const actor of [agentActor, system]) {
			expect(caught(() => runs.setWorkspace(db, actor, projectId, HOME)).code).toBe(
				'requires_human'
			);
		}
		for (const variant of ['knowledge', 'direct'] as const) {
			const key = variant.toUpperCase();
			const other = board.createProject(db, user, { key, name: key }, variant).id;
			expect(caught(() => runs.setWorkspace(db, user, other, HOME)).code).toBe(
				'workspace_not_supported'
			);
		}
		expect(caught(() => runs.setWorkspace(db, user, 99, HOME)).code).toBe('not_found');
		workspace(HOME);
		expect(runs.getWorkspace(db, projectId)).toEqual(HOME);
		workspace(null);
		expect(runs.getWorkspace(db, projectId)).toBeNull();
	});

	it.each(['queued', 'running', 'waiting_approval', 'halted', 'asking'])(
		'keeps the workspace while a coding agent run is %s',
		(state) => {
			const { db, projectId, ticketId, agentRun, workspace } = withAgent();
			workspace(HOME);
			const id = agentRun(ticketId);
			if (state !== 'queued') runs.startRun(db, system, id);
			if (state === 'waiting_approval') runs.setRunState(db, system, id, 'waiting_approval');
			if (state === 'halted') pauseRun(db, user, id);
			if (state === 'asking') {
				runs.finishRun(db, system, id, { state: 'paused' });
				db.prepare("INSERT INTO questions (ticket_id, run_id, question) VALUES (?, ?, 'A?')").run(
					ticketId,
					id
				);
			}
			const err = caught(() => workspace(null));
			expect(err.code).toBe('workspace_in_use');
			expect(err.message).toContain(`${id}.`);
			expect(caught(() => workspace({ machine: 'box', workspace: 'other' })).code).toBe(
				'workspace_in_use'
			);
			workspace(HOME); // saving the same value again changes nothing and is no conflict
			expect(runs.getWorkspace(db, projectId)).toEqual(HOME);
		}
	);

	it.each(['queued', 'running', 'waiting_approval', 'halted', 'asking'])(
		'keeps the place of a coding agent profile while its run is %s',
		(state) => {
			const { db, ticketId, agentProfile, agentRun, workspace } = withAgent();
			workspace(HOME);
			const id = agentRun(ticketId);
			if (state !== 'queued') runs.startRun(db, system, id);
			if (state === 'waiting_approval') runs.setRunState(db, system, id, 'waiting_approval');
			if (state === 'halted') pauseRun(db, user, id);
			if (state === 'asking') {
				runs.finishRun(db, system, id, { state: 'paused' });
				db.prepare("INSERT INTO questions (ticket_id, run_id, question) VALUES (?, ?, 'A?')").run(
					ticketId,
					id
				);
			}
			const err = caught(() =>
				runs.updateProfile(db, user, agentProfile, { pool: 'runner:laptop' })
			);
			expect(err.code).toBe('profile_in_use');
			expect(err.message).toContain(`${id}.`);
			expect(err.hint).toContain('neues Profil');
			expect(runs.getProfile(db, agentProfile).pool).toBe('runner:box');
		}
	);

	it('keeps a model profile from becoming a coding agent while its run works, but lets it change pools', () => {
		const { db, profileId, queued } = setup();
		const id = queued();
		runs.startRun(db, system, id);
		const toAgent = { executor: 'acp', agent: 'opencode', pool: 'runner:box' } as const;
		expect(caught(() => runs.updateProfile(db, user, profileId, toAgent)).code).toBe(
			'profile_in_use'
		);
		runs.updateProfile(db, user, profileId, { pool: 'cloud' }); // no machine involved
		runs.finishRun(db, system, id, { state: 'succeeded' });
		runs.updateProfile(db, user, profileId, toAgent);
	});

	it('moves a profile while only a run of another profile is open', () => {
		const { db, agentRun, workspace } = withAgent();
		workspace(HOME);
		agentRun();
		const idle = runs.createProfile(db, user, { ...AGENT, name: 'idle' }).id;
		runs.updateProfile(db, user, idle, { pool: 'runner:laptop' });
		expect(runs.getProfile(db, idle).pool).toBe('runner:laptop');
	});

	it('keeps no workspace for a run whose question was answered', () => {
		const { db, ticketId, agentRun, workspace } = withAgent();
		workspace(HOME);
		const id = agentRun(ticketId);
		runs.startRun(db, system, id);
		runs.finishRun(db, system, id, { state: 'paused' });
		db.prepare(
			"INSERT INTO questions (ticket_id, run_id, question, answer, answered_at) VALUES (?, ?, 'A?', '{}', CURRENT_TIMESTAMP)"
		).run(ticketId, id);
		workspace(null);
	});

	it('is not held by coding agent runs of another project', () => {
		const { db, agentProfile, workspace } = withAgent();
		const other = board.createProject(db, user, { key: 'OTH', name: 'Other' }).id;
		const column = board.columns(db, other).find((c) => c.step === 'implement')!.id;
		const ticketId = board.createTicket(db, user, other, { title: 'T', column_id: column }).id;
		runs.setWorkspace(db, user, other, HOME);
		runs.createRun(db, system, { ticketId, profileId: agentProfile });
		workspace(HOME);
		workspace(null);
	});

	it('frees the workspace once the run ended, and model runs never hold it', () => {
		const { db, ticketId, agentRun, workspace, running } = withAgent();
		workspace(HOME);
		running();
		const id = agentRun(ticketId);
		runs.startRun(db, system, id);
		runs.finishRun(db, system, id, { state: 'succeeded' });
		workspace(null);
		expect(runs.getWorkspace(db, 1)).toBeNull();
	});
});

describe('profile of a project without any choice', () => {
	it('prefers a model profile over a coding agent, which needs a workspace first', () => {
		const { db, projectId, profileId } = setup();
		runs.createProfile(db, user, {
			name: 'Agent first by name',
			executor: 'acp',
			agent: 'coder',
			pool: 'runner:box'
		});
		expect(profileForStep(db, projectId, 'refine')).toBe(profileId);
	});
});
