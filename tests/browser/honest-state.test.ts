import type { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import type { Actor } from '../../src/lib/server/domain/core.ts';
import { requestHuman } from '../../src/lib/server/domain/questions.ts';
import { createProfile, createRun, finishRun, startRun } from '../../src/lib/server/domain/runs.ts';
import { createTicket, deleteTicket } from '../../src/lib/server/domain/board.ts';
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
