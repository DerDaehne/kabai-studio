import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db.ts';
import * as board from '#lib/server/domain/board.ts';
import type { Actor } from '#lib/server/domain/core.ts';
import { createProfile, createRun, finishRun } from '#lib/server/domain/runs.ts';
import { findTicketId, type TicketDetail } from '#lib/server/ticket-view.ts';
import { LIVE_DEPENDENCY } from '#lib/live.ts';
import type { RunTrace } from '#lib/trace/trace.ts';
import { actions, load } from './+page.server';
import { translate } from '#lib/i18n/index.ts';

// A real (file-backed) STUDIO_DATA_DIR, like the secrets route test: db() is a process-wide singleton.
const dir = mkdtempSync(join(tmpdir(), 'studio-ticket-route-'));
process.env.STUDIO_DATA_DIR = dir;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const user: Actor = { kind: 'user' };
const projectId = board.createProject(db(), user, { key: 'STU', name: 'Studio' }).id;
const params = (number: number) => ({ key: 'STU', number: String(number) });
const noop = () => {};
const cookies = { get: (): string | undefined => undefined };

function thrown(fn: () => unknown): unknown {
	try {
		fn();
	} catch (err) {
		return err;
	}
	throw new Error('expected a throw');
}

async function post(
	action: keyof typeof actions,
	ticketNumber: number,
	fields: Record<string, string>
) {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	const request = new Request('http://localhost/p/STU/t/1', { method: 'POST', body });
	return actions[action]({ request, params: params(ticketNumber) } as never);
}

// `load`'s declared return type is the generic page-data shape $types.d.ts infers; this names the real one back.
async function loadTicket(
	number: number,
	search = '',
	depends: (...deps: string[]) => void = noop
): Promise<{ ticket: TicketDetail; trace?: RunTrace }> {
	const url = new URL(`http://localhost/p/STU/t/${number}${search}`);
	return load({ params: params(number), url, depends, cookies } as never) as never;
}

describe('load', () => {
	it('404s with a message naming the missing ticket, so +error.svelte has something to show', () => {
		const err = thrown(() => load({ params: params(999), depends: noop, cookies } as never));
		expect(err).toMatchObject({
			status: 404,
			body: { message: expect.stringContaining('STU-999') }
		});
	});

	it('loads ref, title and column for an existing ticket', async () => {
		const { number } = board.createTicket(db(), user, projectId, { title: 'Erstes Ticket' });
		const data = await loadTicket(number);
		expect(data.ticket.ref).toBe(`STU-${number}`);
		expect(data.ticket.title).toBe('Erstes Ticket');
		expect(translate('de', `step.${data.ticket.column.step}`)).toBe('Backlog');
	});

	it('loads the newest run of the ticket as its trace, and none before the first run', async () => {
		const { number, id } = board.createTicket(db(), user, projectId, {
			title: 'Mit Durchläufe',
			column_id: board.columns(db(), projectId).find((c) => c.step === 'implement')!.id
		});
		expect((await loadTicket(number)).trace).toBeUndefined();
		const profileId = createProfile(db(), user, {
			name: `P${number}`,
			executor: 'builtin',
			provider: 'openai-compatible',
			model: 'm'
		}).id;
		const older = createRun(db(), user, { ticketId: id, profileId }).id;
		finishRun(db(), user, older, { state: 'cancelled' });
		const newer = createRun(db(), user, { ticketId: id, profileId }).id;
		expect((await loadTicket(number)).trace?.id).toBe(newer);
		expect((await loadTicket(number, `?run=${older}`)).trace?.id).toBe(older);
	});

	it('404s with a message for a selected run that does not belong to the ticket', async () => {
		const { number } = board.createTicket(db(), user, projectId, { title: 'Ohne Durchläufe' });
		const err = await loadTicket(number, '?run=4711').catch((e: unknown) => e);
		expect(err).toMatchObject({
			status: 404,
			body: { message: 'Durchlauf 4711 gehört nicht zu diesem Ticket.' }
		});
		expect(await loadTicket(number, '?run=abc').catch((e: unknown) => e)).toMatchObject({
			status: 404
		});
	});

	it('reloads with the live state, so a reconnect brings back the run events it missed', async () => {
		const { number } = board.createTicket(db(), user, projectId, { title: 'Live' });
		const deps: string[] = [];
		await loadTicket(number, '', (...d) => deps.push(...d));
		expect(deps).toContain(LIVE_DEPENDENCY);
	});
});

describe('actions', () => {
	it('update sets title and description, and refuses a blank title with message and hint', async () => {
		const { number, id } = board.createTicket(db(), user, projectId, { title: 'T' });
		expect(
			await post('update', number, { title: 'Neuer Titel', description: 'Text' })
		).toBeUndefined();
		expect(board.ticket(db(), id)).toMatchObject({ id });
		const after = await loadTicket(number);
		expect(after.ticket.title).toBe('Neuer Titel');
		expect(after.ticket.description).toBe('Text');

		const fail = await post('update', number, { title: '  ', description: 'Text' });
		expect(fail).toMatchObject({
			status: 400,
			data: {
				code: 'empty_title',
				hint: 'Gib einen Titel an, der sagt, worum es im Ticket geht.'
			}
		});
	});

	it('addTask creates an open task, a blank title fails', async () => {
		const { number } = board.createTicket(db(), user, projectId, { title: 'T' });
		await post('addTask', number, { title: 'Erstes Kriterium' });
		const after = await loadTicket(number);
		expect(after.ticket.tasks).toEqual([
			{ id: expect.any(Number), title: 'Erstes Kriterium', done: false }
		]);

		expect(await post('addTask', number, { title: '' })).toMatchObject({
			status: 400,
			data: {
				code: 'empty_title',
				hint: expect.stringContaining('Titel')
			}
		});
	});

	it('completeTask and reopenTask flip the done flag', async () => {
		const { number, id } = board.createTicket(db(), user, projectId, { title: 'T' });
		const taskId = board.addTask(db(), user, id, 'A').id;
		await post('completeTask', number, { taskId: String(taskId) });
		expect((await loadTicket(number)).ticket.tasks[0].done).toBe(true);
		await post('reopenTask', number, { taskId: String(taskId) });
		expect((await loadTicket(number)).ticket.tasks[0].done).toBe(false);
	});

	it('renameTask and deleteTask require a reason, which lands as a system comment', async () => {
		const { number, id } = board.createTicket(db(), user, projectId, { title: 'T' });
		const taskId = board.addTask(db(), user, id, 'Alt').id;

		const reasonHint = 'Gib `reason` an — sie landet als System-Kommentar am Ticket.';
		expect(
			await post('renameTask', number, { taskId: String(taskId), title: 'Neu' })
		).toMatchObject({
			status: 400,
			data: { code: 'reason_required', hint: reasonHint }
		});
		await post('renameTask', number, {
			taskId: String(taskId),
			title: 'Neu',
			reason: 'Tippfehler'
		});
		let after = await loadTicket(number);
		expect(after.ticket.tasks[0].title).toBe('Neu');
		expect(after.ticket.comments.at(-1)).toMatchObject({ authorKind: 'system' });

		expect(await post('deleteTask', number, { taskId: String(taskId) })).toMatchObject({
			status: 400,
			data: { code: 'reason_required', hint: reasonHint }
		});
		await post('deleteTask', number, { taskId: String(taskId), reason: 'überholt' });
		after = await loadTicket(number);
		expect(after.ticket.tasks).toEqual([]);
	});

	it('addComment appends a comment to the history', async () => {
		const { number } = board.createTicket(db(), user, projectId, { title: 'T' });
		await post('addComment', number, { body: 'Status: läuft.' });
		const after = await loadTicket(number);
		expect(after.ticket.comments.at(-1)).toMatchObject({
			authorKind: 'user',
			body: 'Status: läuft.'
		});
	});

	it('move takes the human into any column, with the blocker reported on a refused move', async () => {
		const { number, id } = board.createTicket(db(), user, projectId, { title: 'T' });
		const abnahme = findColumn(id, 'Freigabe'); // three steps on from Backlog: the human may skip steps
		await post('move', number, { columnId: String(abnahme) });
		expect(translate('de', `step.${(await loadTicket(number)).ticket.column.step}`)).toBe(
			'Freigabe'
		);

		board.addTask(db(), user, id, 'offen');
		const fertig = findColumn(id, 'Fertig');
		const fail = await post('move', number, { columnId: String(fertig) });
		expect(fail).toMatchObject({ status: 400, data: { code: 'open_tasks' } });
	});

	it('delete removes the ticket and redirects to the board', async () => {
		const { number, id } = board.createTicket(db(), user, projectId, { title: 'Weg damit' });
		await expect(actions.delete({ params: params(number) } as never)).rejects.toMatchObject({
			status: 303,
			location: '/board'
		});
		expect(() => board.ticket(db(), id)).toThrow('gibt es nicht');
	});
});

function findColumn(ticketId: number, name: string): number {
	const t = board.ticket(db(), ticketId);
	return board.columns(db(), t.project_id).find((c) => translate('de', `step.${c.step}`) === name)!
		.id;
}

describe('load for the file frame', () => {
	const flowCookie = { get: (name: string) => (name === 'studio-board-view' ? 'flow' : undefined) };
	const flowOf = (number: number, jar: { get: (name: string) => string | undefined }) =>
		(
			load({
				params: params(number),
				url: new URL(`http://localhost/p/STU/t/${number}`),
				depends: noop,
				cookies: jar
			} as never) as unknown as { flow: boolean }
		).flow;

	it('carries the expert view of the board, so the column name shows only when the human asked for it', () => {
		const { number } = board.createTicket(db(), user, projectId, { title: 'Flow' });
		expect(flowOf(number, flowCookie)).toBe(true);
		expect(flowOf(number, cookies)).toBe(false);
	});

	it('reads the Lage and the phase of the ticket, so the facts line names where it stands', async () => {
		const { number } = board.createTicket(db(), user, projectId, { title: 'Lage' });
		const { ticket } = await loadTicket(number);
		expect(ticket.lage).toMatchObject({ lage: 'open', reason: { kind: 'not_prioritized' } });
		expect(ticket.column.phase).toBe('open');
	});
});
