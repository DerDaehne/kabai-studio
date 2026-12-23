import { test as base, expect, type Page, type Response } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { openDb } from '../../src/lib/server/db.ts';
import * as board from '../../src/lib/server/domain/board.ts';
import type { Actor } from '../../src/lib/server/domain/core.ts';
import { requestHuman } from '../../src/lib/server/domain/questions.ts';
import { createProfile, createRun, finishRun, startRun } from '../../src/lib/server/domain/runs.ts';
import type { Variant } from '../../src/lib/server/domain/variants.ts';
import { startFakeModel, type FakeModel } from './fake-model.ts';
import { PROJECT, studioDatabase } from './global-setup.ts';
import { translate } from '../../src/lib/i18n/index.ts';

export { expect };

const HUMAN: Actor = { kind: 'user' };

export type SeededTicket = { id: number; ref: string; path: string };
/** Creates a ticket in the seeded project, in its first column or in a column one move away. */
type SeedTicket = (title: string, column?: string) => SeededTicket;

/**
 * `db` writes into the server's database through the domain layer, so seeded data follows the same rules as data
 * entered in the UI. Its events stay in the test process: seed before opening the page that shows the data.
 */
export const test = base.extend<
	{ seedTicket: SeedTicket; fakeModel: FakeModel },
	{ db: DatabaseSync }
>({
	db: [
		async ({}, use) => {
			const db = openDb(studioDatabase());
			await use(db);
			db.close();
		},
		{ scope: 'worker' }
	],
	// Deleting a seeded ticket afterwards takes its tasks, runs and questions along, so tests stay independent.
	seedTicket: async ({ db }, use) => {
		const seeded: number[] = [];
		await use((title, column) => {
			const ticket = ticketInSeededProject(db, title, column);
			seeded.push(ticket.id);
			return ticket;
		});
		for (const id of seeded) board.deleteTicket(db, HUMAN, id);
	},
	fakeModel: async ({}, use) => {
		const model = await startFakeModel();
		await use(model);
		await model.close();
	}
});

export const isLiveConnection = (url: string) => new URL(url).pathname === '/api/events';

/** Opens a page once it has hydrated: the layout then has its live connection open and the server listens on it. */
export async function open(page: Page, path: string): Promise<void> {
	const connected = (response: Response) => isLiveConnection(response.url());
	await Promise.all([page.waitForResponse(connected), page.goto(path)]);
}

function ticketInSeededProject(db: DatabaseSync, title: string, column?: string): SeededTicket {
	const projectId = Number(process.env.STUDIO_BROWSER_PROJECT_ID);
	const { id, number } = board.createTicket(db, HUMAN, projectId, { title });
	if (column) board.moveTicket(db, HUMAN, id, reachableColumn(db, id, column));
	return { id, ref: `${PROJECT.key}-${number}`, path: `/p/${PROJECT.key}/t/${number}` };
}

function reachableColumn(db: DatabaseSync, ticketId: number, name: string): number {
	const move = board
		.allowedMoves(db, ticketId, HUMAN)
		.find((target) => translate('de', `step.${target.step}`) === name);
	if (!move) throw new Error(`The seeded ticket cannot move to "${name}".`);
	return move.columnId;
}

/**
 * Queues a run of the ticket for a builtin agent on the fake model. The server's runner wakes only on events inside
 * its own process, so releasing the kill switch (a no-op while it is not set) wakes it to claim the run.
 */
export async function queueRun(db: DatabaseSync, page: Page, ticketId: number, model: FakeModel) {
	const profile = createProfile(db, HUMAN, {
		name: `Fake model ${randomUUID()}`,
		executor: 'builtin',
		provider: 'openai-compatible',
		base_url: model.baseUrl,
		model: 'fake'
	});
	intoWorkStep(db, ticketId);
	createRun(db, HUMAN, { ticketId, profileId: profile.id });
	expect((await page.request.delete('/api/halt')).ok()).toBe(true);
}

/** What a user could scroll sideways: the page itself, or a scroll container whose content is wider than its box. */
export function sidewaysScrollers(page: Page): Promise<string[]> {
	return page.evaluate(() => {
		const root = document.documentElement;
		// Title rows and panoramas are sideways scrollers by design; they scroll inside themselves, never the page.
		const scrolls = (element: Element) =>
			element === root ||
			(!element.matches('[data-title-row], [data-panorama]') &&
				/auto|scroll/.test(getComputedStyle(element).overflowX));
		return [root, ...document.body.querySelectorAll('*')]
			.filter((element) => element.scrollWidth > element.clientWidth && scrolls(element))
			.map((element) => [element.tagName.toLowerCase(), ...element.classList].join('.'));
	});
}

/** Runs exist only in the work steps, so a seeded backlog ticket moves into one before it gets a run. */
export function intoWorkStep(db: DatabaseSync, ticketId: number): void {
	const t = board.ticket(db, ticketId);
	const step = board.columns(db, t.project_id).find((c) => c.step === 'implement')!;
	if (t.column_id !== step.id) board.moveTicket(db, HUMAN, ticketId, step.id);
}

/** Waits until no colour transition is running; axe has to judge the colours a theme switch settles on, not one in between. */
export async function waitForTransitionsEnd(page: Page): Promise<void> {
	await page.waitForFunction(() =>
		document.getAnimations().every((animation) => !(animation instanceof CSSTransition))
	);
}

/**
 * Holds the next view transition's update until release, like a browser that is slow to capture the old page: the new
 * address is there, the new page is not. finished resolves once that held navigation is over, rendered or dropped.
 */
export async function holdNextViewTransition(page: Page) {
	await page.evaluate(() => {
		const start = document.startViewTransition.bind(document);
		const held = Promise.withResolvers<void>();
		const over = Promise.withResolvers<void>();
		document.startViewTransition = (update) => {
			document.startViewTransition = start;
			const transition = start(async () => {
				await held.promise;
				await (update as ViewTransitionUpdateCallback)();
			});
			void transition.finished.catch(() => {}).then(over.resolve);
			return transition;
		};
		Object.assign(window, { heldTransition: { release: held.resolve, finished: over.promise } });
	});
}

export const releaseViewTransition = (page: Page) =>
	page.evaluate(() => {
		const { heldTransition } = window as unknown as {
			heldTransition: { release: () => void; finished: Promise<void> };
		};
		heldTransition.release();
		return heldTransition.finished;
	});

const isDataReload = (url: string) => new URL(url).pathname.endsWith('/__data.json');

/**
 * Reads every data reload from now on at once and holds its answer back until `deliver`, like a reload that the
 * live stream overtakes. `taken` resolves with the first one read, `deliver` once it has reached the page.
 */
export async function holdReloads(page: Page) {
	const taken = Promise.withResolvers<void>();
	const held = Promise.withResolvers<void>();
	const dataReloads = (url: URL) => isDataReload(url.href);
	await page.route(dataReloads, async (route) => {
		const response = await route.fetch();
		taken.resolve();
		await held.promise;
		// a newer reload may have made the page drop this one already
		await route.fulfill({ response }).catch(() => {});
	});
	const deliver = async () => {
		const landed = page.waitForEvent('requestfinished', (request) => isDataReload(request.url()));
		held.resolve();
		await landed;
		await page.unroute(dataReloads);
	};
	return { taken: taken.promise, deliver };
}

/** Counts the data reloads the page asks for from now on. */
export function countReloads(page: Page) {
	const reloads = { count: 0 };
	page.on('request', (request) => {
		if (isDataReload(request.url())) reloads.count++;
	});
	return reloads;
}

/** A run that asked a question and paused, as the runner leaves it after request_human. */
export function asked(
	db: DatabaseSync,
	ticket: SeededTicket,
	question: string,
	optionLabels: string[],
	profileName = `Asker ${randomUUID()}`
) {
	const profile = createProfile(db, HUMAN, {
		name: profileName,
		executor: 'builtin',
		provider: 'openai-compatible',
		base_url: 'http://127.0.0.1:1',
		model: 'fake'
	}).id;
	intoWorkStep(db, ticket.id);
	const run = createRun(db, HUMAN, { ticketId: ticket.id, profileId: profile }).id;
	startRun(db, HUMAN, run);
	requestHuman(db, { kind: 'agent', runId: run }, ticket.id, {
		question,
		options: optionLabels.map((label) => ({ label }))
	});
	finishRun(db, { kind: 'system' }, run, { state: 'paused' });
	return run;
}

/** A second project with one ticket; projects cannot be deleted, so the clean-up archives it. */
export function secondProject(db: DatabaseSync, variant: Variant = 'software') {
	// 10 hex characters (hyphens stripped first) keep collisions astronomically unlikely (16^10 possibilities).
	const suffix = randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase();
	const project = board.createProject(
		db,
		HUMAN,
		{ key: `B${suffix}`, name: `Zweitprojekt ${suffix}` },
		variant
	);
	board.createTicket(db, HUMAN, project.id, { title: `Ticket im Zweitprojekt ${suffix}` });
	return {
		key: `B${suffix}`,
		name: `Zweitprojekt ${suffix}`,
		title: `Ticket im Zweitprojekt ${suffix}`,
		archive: () => db.prepare('UPDATE projects SET archived = 1 WHERE id = ?').run(project.id)
	};
}
