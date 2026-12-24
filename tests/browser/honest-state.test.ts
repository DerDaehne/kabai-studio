import type { DatabaseSync } from 'node:sqlite';
import type { Locator, Page } from '@playwright/test';
import type { Actor } from '../../src/lib/server/domain/core.ts';
import { requestHuman } from '../../src/lib/server/domain/questions.ts';
import { createProfile, createRun, finishRun, startRun } from '../../src/lib/server/domain/runs.ts';
import { createTicket, deleteTicket } from '../../src/lib/server/domain/board.ts';
import { haltRuns, releaseHalt } from '../../src/lib/server/domain/halt.ts';
import { expect, intoWorkStep, open, secondProject, test } from './fixtures.ts';

const HUMAN: Actor = { kind: 'user' };

function runningRun(db: DatabaseSync, ticketId: number): number {
	intoWorkStep(db, ticketId);
	const profileId = createProfile(db, HUMAN, {
		name: `State agent ${ticketId}-${Date.now()}`,
		executor: 'builtin',
		provider: 'openai-compatible',
		base_url: 'http://127.0.0.1:1',
		model: 'fake'
	}).id;
	const run = createRun(db, HUMAN, { ticketId, profileId }).id;
	startRun(db, HUMAN, run);
	return run;
}

function anyProfile(db: DatabaseSync) {
	createProfile(db, HUMAN, {
		name: `Start agent ${Date.now()}`,
		executor: 'builtin',
		provider: 'openai-compatible',
		base_url: 'http://127.0.0.1:1',
		model: 'fake'
	});
}

/** A started run stays queued in here: without a model it would fail at once and offer the start again. */
async function whileRunsAreHeld(db: DatabaseSync, use: () => Promise<void>): Promise<void> {
	haltRuns(db, HUMAN);
	try {
		await use();
	} finally {
		releaseHalt(db, HUMAN);
	}
}

/** Keys act on the selected row, and other suites leave rows behind. */
async function selectByKeyboard(page: Page, row: Locator): Promise<void> {
	await page.keyboard.press('g');
	await page.keyboard.press('g');
	for (let step = 0; step < 50; step++) {
		if ((await row.getAttribute('aria-current')) === 'true') return;
		await page.keyboard.press('j');
	}
	throw new Error('The row was not reached with j.');
}

function askingRun(db: DatabaseSync, ticketId: number): number {
	const run = runningRun(db, ticketId);
	requestHuman(db, { kind: 'agent', runId: run }, ticketId, { question: 'Ja oder nein?' });
	finishRun(db, HUMAN, run, { state: 'paused' });
	return run;
}

const bar = (page: Page) => page.getByRole('contentinfo', { name: 'App-Leiste' });
const pulse = (page: Page) =>
	bar(page)
		.locator('.rk-pulse')
		.evaluate((el) => {
			const { animationName, backgroundColor } = getComputedStyle(el);
			return { animationName, backgroundColor };
		});
const sentence = (page: Page) => page.locator('main p.says');

test('one working and one asking run are counted the same by the sentence, projects, status and bar', async ({
	page,
	db,
	seedTicket
}) => {
	const other = secondProject(db);
	const otherId = (
		db.prepare('SELECT id FROM projects WHERE key = ?').get(other.key) as { id: number }
	).id;
	const asking = createTicket(db, HUMAN, otherId, { title: 'Asks' }).id;
	try {
		runningRun(db, seedTicket('Works').id);
		askingRun(db, asking);
		await open(page, '/');

		await expect(sentence(page)).toHaveText('1 arbeitet, 1 wartet auf dich');
		const projects = page.getByRole('region', { name: 'projekte' });
		await expect(
			projects.getByRole('link', { name: /Browser-Suite/ }).locator('[data-counts]')
		).toHaveText('1 arbeitet');
		await expect(
			projects.getByRole('link', { name: new RegExp(other.name) }).locator('[data-counts]')
		).toHaveText('1 wartet');
		await expect(page.getByRole('region', { name: 'status' }).locator('.runner')).toHaveText(
			'Runner 1 arbeitet, 1 wartet'
		);
		await expect(bar(page).locator('.rk-ab-status')).toHaveText('1 Frage wartet');
		await expect(bar(page)).toHaveAttribute('data-rk-state', 'paused');
		expect((await pulse(page)).animationName).toBe('none');
	} finally {
		deleteTicket(db, HUMAN, asking);
		other.archive();
	}
});

test('the square pulses only while something works and is gone while nothing does', async ({
	page,
	db,
	seedTicket
}) => {
	await open(page, '/');
	await expect(bar(page).locator('.rk-ab-status')).toHaveText('frei');
	await expect(bar(page).locator('.rk-pulse')).toHaveCount(0);

	runningRun(db, seedTicket('Works alone').id);
	await page.reload();
	await expect(bar(page).locator('.rk-ab-status')).toHaveText('1 arbeitet');
	await expect(bar(page)).not.toHaveAttribute('data-rk-state');
	expect((await pulse(page)).animationName).toBe('rk-pulse');
});

test('a ticket with a run offers to view it on the board, by s, and on its page', async ({
	page,
	db,
	seedTicket
}) => {
	const ticket = seedTicket('Look, do not start');
	const run = runningRun(db, ticket.id);
	const target = `${ticket.path}?run=${run}&facet=spur`;

	await open(page, '/board');
	const row = page.locator('[data-ticket]:not([inert])', { hasText: 'Look, do not start' });
	await expect(row.getByRole('button', { name: /^ansehen/ })).toBeVisible();
	await expect(row.getByRole('button', { name: /^Starten/ })).toHaveCount(0);
	await row.focus();
	await page.keyboard.press('s');
	await expect(page).toHaveURL(target);

	await open(page, ticket.path);
	const region = page.getByRole('region', { name: 'Durchläufe', exact: true });
	await expect(region.getByRole('button', { name: /Starten/ })).toHaveCount(0);
	await expect(region.getByRole('link', { name: /^ansehen/ })).toHaveAttribute(
		'href',
		`?run=${run}&facet=spur`
	);
	await page.keyboard.press('s');
	await expect(page).toHaveURL(target);

	await open(page, ticket.path);
	await page.keyboard.press(':');
	await page.keyboard.type('starten');
	await expect(page.getByRole('listbox').getByRole('option').first()).toContainText(':ansehen');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(target);
});

for (const [ending, state] of [
	['a failed run', 'failed'],
	['a run that ended without finishing its step', 'succeeded']
] as const)
	test(`after ${ending} the overview does not claim that nothing waits for you`, async ({
		page,
		db,
		seedTicket
	}) => {
		const ticket = seedTicket(`Left over after ${state}`);
		finishRun(db, HUMAN, runningRun(db, ticket.id), { state, error: 'broke' });
		await open(page, '/board');
		await expect(page.getByRole('main')).toContainText('Wartet auf dich');

		await open(page, '/');

		await expect(sentence(page)).toHaveText('ruhig, keine Frage offen');
		await expect(page.getByRole('main')).not.toContainText(/nichts wartet|wartet nichts/i);
		if (state === 'succeeded')
			await expect(page.getByRole('main')).toContainText('Gerade ist nichts los.');
	});

test('the queue is headed as what is up next, not with the word for waiting on you', async ({
	page
}) => {
	await open(page, '/');

	const status = page.getByRole('region', { name: 'status', exact: true });
	await expect(status.getByRole('heading', { name: 'als nächstes', exact: true })).toBeVisible();
	await expect(status).toContainText('Kein Durchlauf steht an.');
});

test('starting by keyboard on the ticket page leaves the focus on what replaced the button', async ({
	page,
	db,
	seedTicket
}) => {
	await whileRunsAreHeld(db, async () => {
		anyProfile(db);
		await open(page, seedTicket('Start and stay').path);
		const region = page.getByRole('region', { name: 'Durchläufe', exact: true });
		await region.getByRole('button', { name: /^Starten/ }).focus();

		await page.keyboard.press('Enter');

		await expect(region.getByRole('link', { name: /^ansehen/ })).toBeFocused();
	});
});

test('holding s on the board starts once and stays on the board', async ({
	page,
	db,
	seedTicket
}) => {
	await whileRunsAreHeld(db, async () => {
		anyProfile(db);
		const ticket = seedTicket('Hold the key');
		await open(page, '/board');
		const row = page.locator('[data-ticket]:not([inert])', { hasText: 'Hold the key' });
		await selectByKeyboard(page, row);
		await page.keyboard.down('s');
		await expect(row.getByRole('button', { name: /^ansehen/ })).toBeVisible();

		// a second down without an up in between is what the held key sends
		await page.keyboard.down('s');
		await page.waitForTimeout(500);
		await page.keyboard.up('s');

		await expect(page).toHaveURL('/board');
		const { runs } = db
			.prepare('SELECT count(*) AS runs FROM runs WHERE ticket_id = ?')
			.get(ticket.id) as { runs: number };
		expect(runs).toBe(1);
	});
});

test('a repeated s on the ticket page does not jump to the run', async ({
	page,
	db,
	seedTicket
}) => {
	const ticket = seedTicket('Repeat on the page');
	const run = runningRun(db, ticket.id);
	await open(page, ticket.path);

	await page.locator('body').dispatchEvent('keydown', { key: 's', repeat: true });
	await page.waitForTimeout(500);

	await expect(page).toHaveURL(ticket.path);
	await page.keyboard.press('s');
	await expect(page).toHaveURL(`${ticket.path}?run=${run}&facet=spur`);
});
