// Drives real domain mutations through the real event bus (not a fake event shape) so the predicate is checked
// against exactly what the Run-Akte's live listener receives.
import { afterEach, expect, it } from 'vitest';
import * as board from './server/domain/board';
import type { Actor } from './server/domain/core';
import { migrate, openDb } from './server/db';
import { subscribe, type StudioEvent } from './server/events';
import * as runs from './server/domain/runs';
import type { Executor } from './server/executors/contract';
import { startRunner } from './server/runner';
import { concernsTicket, reloadsBoard, reloadsTicket } from './ticket-live';

const user: Actor = { kind: 'user' };

function setup() {
	const db = openDb(':memory:');
	migrate(db);
	const projectId = board.createProject(db, user, { key: 'STU', name: 'Studio' }).id;
	const a = board.createTicket(db, user, projectId, {
		title: 'A',
		column_id: board.columns(db, projectId).find((c) => c.step === 'implement')!.id
	}).id;
	const b = board.createTicket(db, user, projectId, { title: 'B' }).id;
	const profileId = runs.createProfile(db, user, {
		name: 'Test',
		executor: 'builtin',
		provider: 'openai-compatible',
		model: 'm'
	}).id;
	const agent: Actor = {
		kind: 'agent',
		runId: runs.createRun(db, user, { ticketId: a, profileId }).id
	};
	const refineId = db
		.prepare("SELECT id FROM columns WHERE project_id = ? AND step = 'refine'")
		.get(projectId)!.id as number;
	return { db, a, b, agent, refineId };
}

it('matches a comment, a task added, a task completed and a move of this ticket, not a comment on another one', () => {
	const { db, a, b, agent, refineId } = setup();
	const events: StudioEvent[] = [];
	const off = subscribe((e) => events.push(e));

	board.addComment(db, agent, a, 'Status: läuft.');
	const taskId = board.addTask(db, user, a, 'Kriterium').id;
	board.completeTask(db, user, taskId);
	board.moveTicket(db, user, a, refineId);
	board.addComment(db, user, b, 'Anderes Ticket');
	off();

	const [commentA, taskAdded, taskCompleted, moved, commentB] = events;
	for (const own of [commentA, taskAdded, taskCompleted, moved])
		expect(concernsTicket(own, a)).toBe(true);
	expect(concernsTicket(commentB, a)).toBe(false);
	expect(concernsTicket(commentA, b)).toBe(false);
});

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

it('reloads the ticket for its run starting and ending, but leaves its run events and phases to the live trace', async () => {
	const { db, a, b } = setup();
	const projectId = board.ticket(db, a).project_id;
	const events: StudioEvent[] = [];
	const off = subscribe((e) => events.push(e));
	const work: Executor['execute'] = async (_run, io) => {
		io.phase({ name: 'thinking', step: 1 });
		io.emit({ type: 'message', payload: { step: 1, text: 'Ich lese das Ticket.' } });
		return { ending: 'end_turn' };
	};
	stops.push(startRunner(db, { builtin: { execute: work } }).stop);
	while (!events.some((e) => e.type === 'run.state_changed' && e.to === 'succeeded'))
		await new Promise((resolve) => setImmediate(resolve));
	off();

	const reloads = events.map((e) => [e.type, reloadsTicket(e, a, projectId)]);
	expect(reloads).toContainEqual(['run.phase', false]);
	expect(reloads).toContainEqual(['run.event', false]);
	expect(reloads.filter(([type]) => type === 'run.state_changed')).toEqual([
		['run.state_changed', true],
		['run.state_changed', true]
	]);
	expect(events.every((e) => !reloadsTicket(e, b, projectId))).toBe(true);
	expect(events.filter((e) => e.type === 'run.phase' || e.type === 'run.event')).toHaveLength(3); // phase, message and the handoff the domain adds
});

it('reloads the board for every change it shows: tickets created, renamed, moved and deleted, tasks, comments and relations', () => {
	const { db, a, b, refineId } = setup();
	const events: StudioEvent[] = [];
	const off = subscribe((e) => events.push(e));

	const projectId = board.ticket(db, a).project_id;
	const c = board.createTicket(db, user, projectId, { title: 'C' }).id;
	board.updateTicket(db, user, c, { title: 'C renamed' });
	board.moveTicket(db, user, c, refineId);
	const taskId = board.addTask(db, user, c, 'Kriterium').id;
	board.completeTask(db, user, taskId);
	board.addComment(db, user, c, 'Kommentar');
	board.linkRelation(db, user, a, b, 'parent_of');
	board.deleteTicket(db, user, c);
	off();

	expect(events.map((e) => [e.type, reloadsBoard(e)])).toEqual([
		['ticket.created', true],
		['ticket.updated', true],
		['ticket.moved', true],
		['task.added', true],
		['task.completed', true],
		['comment.added', true],
		['relation.linked', true],
		['ticket.deleted', true]
	]);
});

it('reloads the board when a run starts and ends, but not for each run event and phase it streams', async () => {
	const { db } = setup();
	const events: StudioEvent[] = [];
	const off = subscribe((e) => events.push(e));
	const work: Executor['execute'] = async (_run, io) => {
		io.phase({ name: 'thinking', step: 1 });
		io.emit({ type: 'message', payload: { step: 1, text: 'Ich lese das Ticket.' } });
		return { ending: 'end_turn' };
	};
	stops.push(startRunner(db, { builtin: { execute: work } }).stop);
	while (!events.some((e) => e.type === 'run.state_changed' && e.to === 'succeeded'))
		await new Promise((resolve) => setImmediate(resolve));
	off();

	const reloads = events.map((e) => [e.type, reloadsBoard(e)]);
	expect(reloads).toContainEqual(['run.phase', false]);
	expect(reloads).toContainEqual(['run.event', false]);
	expect(reloads.filter(([type]) => type === 'run.state_changed')).toEqual([
		['run.state_changed', true],
		['run.state_changed', true]
	]);
});

it('reloads a ticket page when a staffing of its project was saved, which names no ticket', () => {
	expect(reloadsTicket({ type: 'project.staffed', projectId: 1 }, 7, 1)).toBe(true);
	expect(reloadsTicket({ type: 'project.staffed', projectId: 2 }, 7, 1)).toBe(false);
});
