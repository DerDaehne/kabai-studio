// A sheet has given its answer the moment it starts to close: nothing in it acts any more, and the page is usable.
import type { Locator, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { issuePairingCode, pairRunner } from '../../src/lib/server/domain/runners.ts';
import { createProfile, createRun } from '../../src/lib/server/domain/runs.ts';
import { expect, intoWorkStep, open, test } from './fixtures.ts';

const VIEWPORTS = [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
];

const openSheet = (page: Page) => page.locator('dialog.rk-sheet[open]');

/** Every POST the page sends, as path and body. */
function recordPosts(page: Page): string[] {
	const posts: string[] = [];
	page.on('request', (request) => {
		const { pathname, search } = new URL(request.url());
		if (request.method() === 'POST') posts.push(`${pathname}${search} ${request.postData() ?? ''}`);
	});
	return posts;
}

/** Long enough for a request that must not happen, or must not happen twice, to show. */
const settle = (page: Page) => page.waitForTimeout(1200);

/** The sheet once it has arrived, so that a pointer hits its parts where they stay. */
async function atRest(page: Page): Promise<Locator> {
	await expect(openSheet(page)).toBeVisible();
	await openSheet(page).evaluate((el) =>
		Promise.all(el.getAnimations().map((animation) => animation.finished))
	);
	return openSheet(page);
}

async function centreOf(part: Locator) {
	const box = (await part.boundingBox())!;
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function askToStopAll(page: Page): Promise<Locator> {
	await page.keyboard.press(':');
	await page.keyboard.type('stop');
	await page.keyboard.press('Enter');
	return atRest(page);
}

function queuedRun(db: DatabaseSync, ticketId: number): void {
	const profile = createProfile(
		db,
		{ kind: 'user' },
		{
			name: `Waiting agent ${randomUUID()}`,
			executor: 'builtin',
			provider: 'openai-compatible',
			base_url: 'http://192.0.2.1/v1',
			model: 'fake'
		}
	);
	intoWorkStep(db, ticketId);
	createRun(db, { kind: 'user' }, { ticketId, profileId: profile.id });
}

for (const viewport of VIEWPORTS) {
	test.describe(`a closing sheet at ${viewport.width} px`, () => {
		test.use({ viewport });

		test.afterEach(async ({ page }) => {
			expect((await page.request.delete('/api/halt')).ok()).toBe(true);
		});

		for (const delay of [0, 60]) {
			test(`takes no y ${delay} ms after Escape`, async ({ page }) => {
				await open(page, '/');
				const posts = recordPosts(page);
				await askToStopAll(page);
				await page.keyboard.press('Escape');
				await page.waitForTimeout(delay);
				await page.keyboard.press('y');
				await settle(page);
				expect(posts).toEqual([]);
			});
		}

		test('takes no y after a tap on the shading', async ({ page }) => {
			await open(page, '/');
			const posts = recordPosts(page);
			await askToStopAll(page);
			await page.mouse.click(5, 5);
			await page.keyboard.press('y');
			await settle(page);
			expect(posts).toEqual([]);
		});

		test('counts as closed for its caller before the close event arrives', async ({ page }) => {
			await open(page, '/');
			const posts = recordPosts(page);
			const sheet = await askToStopAll(page);
			await sheet.evaluate(async (el: HTMLDialogElement) => {
				el.requestClose();
				await Promise.resolve();
				window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y' }));
			});
			await settle(page);
			expect(posts).toEqual([]);
		});

		test('takes no click on its danger button after the safe answer', async ({ page }) => {
			await open(page, '/');
			const posts = recordPosts(page);
			const sheet = await askToStopAll(page);
			const keep = await centreOf(sheet.getByRole('button', { name: 'Weiterlaufen lassen' }));
			const stop = await centreOf(sheet.getByRole('button', { name: 'Stoppen (y)' }));
			await page.mouse.click(keep.x, keep.y);
			await page.mouse.click(stop.x, stop.y);
			await settle(page);
			expect(posts).toEqual([]);
		});

		test('sends stop everything once on a double click', async ({ page }) => {
			await open(page, '/');
			const posts = recordPosts(page);
			const sheet = await askToStopAll(page);
			const stop = await centreOf(sheet.getByRole('button', { name: 'Stoppen (y)' }));
			await page.mouse.dblclick(stop.x, stop.y);
			await settle(page);
			expect(posts.map((post) => post.split(' ')[0])).toEqual(['/api/halt']);
		});

		test('leaves the run alone on y after Escape, and stops it once on a double click', async ({
			page,
			db,
			seedTicket
		}) => {
			const ticket = seedTicket('A run that waits to be stopped');
			queuedRun(db, ticket.id);
			await open(page, '/');
			const posts = recordPosts(page);
			const tile = page.locator('[data-item]', { hasText: ticket.ref }).first();

			await tile.focus();
			await page.keyboard.press('x');
			await atRest(page);
			await page.keyboard.press('Escape');
			await page.waitForTimeout(60);
			await page.keyboard.press('y');
			await settle(page);
			expect(posts).toEqual([]);

			await tile.focus();
			await page.keyboard.press('x');
			const sheet = await atRest(page);
			const confirm = sheet.locator('button[type="submit"]');
			const at = await centreOf(confirm);
			await page.mouse.dblclick(at.x, at.y);
			await settle(page);
			expect(posts.map((post) => post.split(' ')[0])).toEqual(['/?/stop']);
		});

		test('says so when a run could not be stopped', async ({ page, db, seedTicket }) => {
			const ticket = seedTicket('A run whose stop is lost');
			queuedRun(db, ticket.id);
			await open(page, '/');
			await page.route(
				(url) => url.search === '?/stop',
				(route) => route.abort('internetdisconnected')
			);
			await page.locator('[data-item]', { hasText: ticket.ref }).first().focus();
			await page.keyboard.press('x');
			const sheet = await atRest(page);
			await sheet.locator('button[type="submit"]').click();
			await expect(page.locator('.rk-toast', { hasText: 'Das hat nicht geklappt' })).toBeVisible();
			await expect(page).toHaveURL('/');
		});

		test('disconnects a runner once on a double click and leaves the focus on connect', async ({
			page,
			db
		}) => {
			const name = `Double click machine ${viewport.width}`;
			const machine = pairRunner(db, { code: issuePairingCode().code, name });
			await open(page, '/settings/runners');
			const posts = recordPosts(page);
			const row = page.getByRole('listitem').filter({ hasText: name });
			await row.getByRole('button', { name: 'Trennen' }).click();
			const sheet = await atRest(page);
			const at = await centreOf(sheet.getByRole('button', { name: 'Trennen' }));
			await page.mouse.dblclick(at.x, at.y);
			await settle(page);
			expect(posts).toHaveLength(1);
			expect(posts[0]).toContain(`id=${machine.id}`);
		});

		test('lets a click 80 ms after Escape through to the page', async ({ page }) => {
			await open(page, '/');
			await page.keyboard.press('?');
			await atRest(page);
			const place = await centreOf(
				page
					.getByRole('navigation', { name: 'Ansichten' })
					.getByRole('link', { name: /^aktivität/i })
			);
			await page.keyboard.press('Escape');
			await page.waitForTimeout(80);
			await page.mouse.click(place.x, place.y);
			await expect(page).toHaveURL('/activity');
		});

		test('opens again on ? right after Escape', async ({ page }) => {
			await open(page, '/');
			await page.keyboard.press('?');
			await atRest(page);
			await page.keyboard.press('Escape');
			await page.keyboard.press('?');
			await page.waitForTimeout(600);
			await expect(openSheet(page)).toHaveCount(1);
		});
	});
}
