import type { Page } from '@playwright/test';
import { addTasks } from '../../src/lib/server/domain/board.ts';
import type { Actor } from '../../src/lib/server/domain/core.ts';
import { expect, open, test } from './fixtures.ts';
import { pageOverflowX } from './widths.ts';

const HUMAN: Actor = { kind: 'user' };
const PHONE = { width: 375, height: 667 };
const DESKTOP = { width: 1440, height: 900 };
const ULTRAWIDE = { width: 2560, height: 1440 };

const navOf = (page: Page) => page.getByRole('navigation', { name: 'Ansichten' });
const titleOf = (page: Page, name: string) =>
	navOf(page).getByRole('link', { name: new RegExp(`^${name}`, 'i') });
const appBarOf = (page: Page) => page.getByRole('contentinfo', { name: 'App-Leiste' });
const runnerOf = (page: Page) => appBarOf(page).locator('.rk-ab-status');

type Box = {
	left: number;
	right: number;
	top: number;
	bottom: number;
	width: number;
	height: number;
};
type Head = {
	head: Box;
	row: Box;
	scroll: number;
	titles: Record<string, Box>;
};

/** Where the head and each of its titles are drawn right now, scaling included. */
function measureHead(page: Page): Promise<Head> {
	return page.evaluate(() => {
		const nav = document.querySelector('nav[aria-label="Ansichten"]')!;
		const box = (element: Element) => element.getBoundingClientRect().toJSON();
		const titles = [...nav.querySelectorAll('a')].map((link) => [
			link.textContent!.replace(/\d+/g, '').trim().toLowerCase(),
			box(link)
		]);
		return {
			head: box(nav.closest('header')!),
			row: box(nav),
			scroll: nav.scrollLeft,
			titles: Object.fromEntries(titles)
		};
	});
}

const twoFrames = (page: Page) =>
	page.evaluate(
		() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
	);

/** Waits until `active` is current, the title row has stopped gliding and every size transition has ended. */
async function settledHead(page: Page, active: string): Promise<Head> {
	await expect(titleOf(page, active)).toHaveAttribute('aria-current', 'page');
	await expect
		.poll(async () => {
			const before = (await measureHead(page)).scroll;
			await twoFrames(page);
			await twoFrames(page);
			return before === (await measureHead(page)).scroll;
		})
		.toBe(true);
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					document
						.querySelector('nav[aria-label="Ansichten"]')!
						.closest('header')!
						.getAnimations({ subtree: true }).length
			)
		)
		.toBe(0);
	return measureHead(page);
}

function expectWholeTitle(head: Head, title: string) {
	expect(head.titles[title].left, `${title} starts inside the row`).toBeGreaterThanOrEqual(
		head.row.left - 1
	);
	expect(head.titles[title].right, `${title} ends inside the row`).toBeLessThanOrEqual(
		head.row.right + 1
	);
}

test('a head pivot that fits holds still: only the old and the new active title change size', async ({
	page
}) => {
	await page.setViewportSize(DESKTOP);
	await open(page, '/');
	const start = await settledHead(page, 'Übersicht');
	expect(start.row.left, 'the title row reaches the screen edge, nothing clips it earlier').toBe(0);
	expect(start.scroll).toBe(0);

	await titleOf(page, 'aktivität').click();
	await expect(page).toHaveURL('/activity');
	const takt = await settledHead(page, 'aktivität');
	expect(takt.scroll, 'a row that fits does not glide').toBe(0);
	expect(takt.head.height).toBe(start.head.height);
	expect(takt.titles['aktivität'].height).toBeGreaterThan(start.titles['aktivität'].height * 1.5);
	expect(start.titles['übersicht'].height).toBeGreaterThan(takt.titles['übersicht'].height * 1.5);
	for (const other of ['board', 'projekte', 'einstellungen']) {
		expect(takt.titles[other].width, other).toBeCloseTo(start.titles[other].width, 0);
		expect(takt.titles[other].height, other).toBeCloseTo(start.titles[other].height, 0);
	}

	await titleOf(page, 'einstellungen').click();
	await expect(page).toHaveURL('/settings');
	const last = await settledHead(page, 'einstellungen');
	expect(last.scroll).toBe(0);
	expect(last.head.height).toBe(start.head.height);
	expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);
});

test('on a phone the head pivot glides by the place of the active title: whole, with the one before it in reach', async ({
	page
}) => {
	await page.setViewportSize(PHONE);
	await open(page, '/');
	const start = await settledHead(page, 'Übersicht');
	expect(start.scroll, 'the first title shows the start of the strip').toBe(0);

	await titleOf(page, 'board').click();
	await expect(page).toHaveURL('/board');
	const board = await settledHead(page, 'board');
	expect(board.scroll, 'a row that does not fit glides').toBeGreaterThan(0);
	expectWholeTitle(board, 'board');
	expect(board.titles['aktivität'].left, 'the title before is in reach').toBeGreaterThanOrEqual(
		board.row.left - 1
	);
	expect(board.head.height).toBe(start.head.height);

	await titleOf(page, 'einstellungen').click();
	await expect(page).toHaveURL('/settings');
	const last = await settledHead(page, 'einstellungen');
	expect(last.scroll).toBeGreaterThan(board.scroll);
	expectWholeTitle(last, 'einstellungen');
	expect(last.head.height).toBe(start.head.height);
	expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);

	await page.emulateMedia({ reducedMotion: 'reduce' });
	await titleOf(page, 'board').click();
	await expect(titleOf(page, 'board')).toHaveAttribute('aria-current', 'page');
	await twoFrames(page);
	const jumped = await measureHead(page);
	expect(jumped.scroll, 'with reduced motion the row jumps instead of gliding').toBe(board.scroll);
});

test('the focus ring of the active head title is not cut off by its row', async ({ page }) => {
	await page.setViewportSize(DESKTOP);
	await open(page, '/');
	await settledHead(page, 'Übersicht');
	await page.keyboard.press('Tab'); // skip link
	await page.keyboard.press('Tab'); // first title, the active one
	await expect(titleOf(page, 'Übersicht')).toBeFocused();
	const clip = await page.evaluate(() => {
		const nav = document.querySelector('nav[aria-label="Ansichten"]')!;
		const link = nav.querySelector('[aria-current]')!;
		const style = getComputedStyle(link);
		const scale = parseFloat(style.scale) || 1;
		const ring = (parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)) * scale;
		const row = nav.getBoundingClientRect();
		const box = link.getBoundingClientRect();
		return {
			ringTop: box.top - ring,
			rowTop: row.top,
			ringBottom: box.bottom + ring,
			rowBottom: row.bottom
		};
	});
	expect(clip.ringTop, 'ring top inside the row').toBeGreaterThanOrEqual(clip.rowTop);
	expect(clip.ringBottom, 'ring bottom inside the row').toBeLessThanOrEqual(clip.rowBottom);
});

// what fits on the bar, and what moved into "mehr" with its words
for (const [viewport, commands, moved] of [
	[PHONE, ['zurück', 'befehl', 'mehr'], ['anhalten', 'alles stoppen', 'tasten']],
	[DESKTOP, ['anhalten', 'alles stoppen', 'befehl', 'tasten'], []],
	[ULTRAWIDE, ['anhalten', 'alles stoppen', 'befehl', 'tasten'], []]
] as const) {
	test(`at ${viewport.width} px the app bar sits on the bottom edge with the runner state as a word and labelled commands that open the keys and the command line`, async ({
		page
	}) => {
		await page.setViewportSize(viewport);
		await open(page, '/');
		const bar = appBarOf(page);

		await expect(runnerOf(page)).toHaveText('frei');
		await expect(bar.getByRole('button')).toHaveText([...commands]);
		await expect(bar.locator('[data-rk-overflow]')).toHaveCount(moved.length);
		const barBox = (await bar.boundingBox())!;
		expect(Math.round(barBox.y + barBox.height)).toBe(viewport.height);
		for (const button of await bar.getByRole('button').all()) {
			const box = (await button.boundingBox())!;
			const name = await button.innerText();
			expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
			// a fixed bar never widens the page, so a command cut off at the edge has to be caught here
			expect(box.x + box.width, `${name} lies within the screen`).toBeLessThanOrEqual(
				viewport.width
			);
		}
		expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);

		if (moved.length) {
			await bar.getByRole('button', { name: 'mehr' }).click();
			await expect(page.getByRole('menuitem')).toHaveText([...moved]);
			await page.getByRole('menuitem', { name: 'tasten' }).click();
		} else await bar.getByRole('button', { name: 'tasten' }).click();
		await expect(page.getByRole('dialog', { name: 'Alle Tasten' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog', { name: 'Alle Tasten' })).toBeHidden();

		await bar.getByRole('button', { name: 'befehl' }).click();
		await expect(page.getByRole('combobox', { name: 'Befehlszeile' })).toBeFocused();
		const sheet = page.getByRole('dialog', { name: 'Befehlszeile' });
		await expect(sheet).toHaveJSProperty('open', true);
		await expect // the sheet rises into place, so it is measured once it stands still
			.poll(() => sheet.evaluate((dialog) => dialog.getAnimations().length))
			.toBe(0);
		const sheetBox = (await sheet.boundingBox())!;
		expect(sheetBox.y + sheetBox.height, 'the command sheet rests on the bar').toBeCloseTo(
			barBox.y,
			0
		);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog', { name: 'Befehlszeile' })).toBeHidden();
	});
}

test('the command sheet closes when the browser goes back to another page', async ({ page }) => {
	await open(page, '/');
	await titleOf(page, 'aktivität').click();
	await expect(page).toHaveURL('/activity');
	await page.keyboard.press(':');
	const sheet = page.getByRole('dialog', { name: 'Befehlszeile' });
	await expect(sheet).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL('/');
	await expect(sheet).toBeHidden();
});

test('the keys sheet closes when the browser goes back to another page', async ({ page }) => {
	await open(page, '/');
	await titleOf(page, 'aktivität').click();
	await expect(page).toHaveURL('/activity');
	await page.keyboard.press('?');
	const sheet = page.getByRole('dialog', { name: 'Alle Tasten' });
	await expect(sheet).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL('/');
	await expect(sheet).toBeHidden();
});

/** Runs `act` as its own task right after the next history entry is pushed: input that arrives once a link changed the address. */
function actRightAfterAddressChange(page: Page, act: 'keys' | 'command' | 'halt') {
	return page.evaluate((what) => {
		const push = history.pushState;
		history.pushState = function (...args: Parameters<History['pushState']>) {
			push.apply(this, args);
			history.pushState = push;
			setTimeout(() => {
				if (what === 'halt')
					document
						.querySelector<HTMLButtonElement>('button[title^="Alle Durchläufe anhalten"]')!
						.click();
				else
					document.body.dispatchEvent(
						new KeyboardEvent('keydown', {
							key: what === 'keys' ? '?' : ':',
							bubbles: true,
							cancelable: true
						})
					);
			});
		};
	}, act);
}

for (const [act, name] of [
	['keys', 'Alle Tasten'],
	['command', 'Befehlszeile'],
	['halt', 'Alle Durchläufe anhalten?']
] as const) {
	test(`the ${act} sheet opened right after a link changed the address stays open on the new page`, async ({
		page
	}) => {
		await open(page, '/');
		await actRightAfterAddressChange(page, act);
		await titleOf(page, 'aktivität').click();
		await expect(titleOf(page, 'aktivität')).toHaveAttribute('aria-current', 'page');
		await twoFrames(page); // the navigation ends (afterNavigate) after the new page has rendered
		// open, not visible: a closing sheet stays visible while it slides away
		await expect(page.getByRole('dialog', { name })).toHaveJSProperty('open', true);
	});
}

test('the halt confirmation sheet closes when the browser goes back to another page', async ({
	page
}) => {
	await open(page, '/');
	await titleOf(page, 'aktivität').click();
	await expect(page).toHaveURL('/activity');
	await appBarOf(page).getByRole('button', { name: 'anhalten' }).click();
	const sheet = page.getByRole('dialog', { name: 'Alle Durchläufe anhalten?' });
	await expect(sheet).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL('/');
	await expect(sheet).toBeHidden();
});

test('on a phone zurück is the first command and goes back to where you came from', async ({
	page
}) => {
	await page.setViewportSize(PHONE);
	await open(page, '/');
	await titleOf(page, 'aktivität').click();
	await expect(page).toHaveURL('/activity');
	await appBarOf(page).getByRole('button', { name: 'zurück' }).click();
	await expect(page).toHaveURL('/');
});

test.describe('halting from the app bar', () => {
	test.afterEach(async ({ page }) => {
		expect((await page.request.delete('/api/halt')).ok()).toBe(true);
	});

	test('anhalten and alles stoppen halt every run with one click and a confirmation; the banner names the halt in a word and its Fortsetzen resumes', async ({
		page
	}) => {
		await page.setViewportSize(DESKTOP);
		await open(page, '/');
		const bar = appBarOf(page);
		const banner = page.locator('.rk-banner');
		const words = banner.locator('.rk-banner-live');

		await bar.getByRole('button', { name: 'anhalten' }).click();
		await page.getByRole('button', { name: 'Anhalten (y)' }).click();
		await expect(words).toHaveText('Angehalten 0 Durchläufe');
		await expect(banner).toHaveAttribute('data-status', 'warning');
		await expect(runnerOf(page)).toHaveText('angehalten');
		await banner.getByRole('button', { name: 'Fortsetzen' }).click();
		await expect(banner).toBeHidden();
		await expect(runnerOf(page)).toHaveText('frei');

		await bar.getByRole('button', { name: 'alles stoppen' }).click();
		await page.getByRole('button', { name: 'Stoppen (y)' }).click();
		await expect(words).toHaveText('Gestoppt 0 wartend');
		await expect(banner).toHaveAttribute('data-status', 'error');
		await expect(runnerOf(page)).toHaveText('gestoppt');

		await page.keyboard.press(':');
		await page.keyboard.type('fortsetzen all');
		await page.keyboard.press('Enter');
		await expect(banner).toBeHidden();
		await expect(runnerOf(page)).toHaveText('frei');
	});
});

/** Records every part Rekta sends away or lets come, with the way it goes, in `window.turns`. */
function recordTurns() {
	const seen: { kind: string; way: number; text: string }[] = [];
	(window as unknown as { turns: typeof seen }).turns = seen;
	new MutationObserver((changes) => {
		for (const { target } of changes) {
			const part = target as HTMLElement;
			const kind = part.getAttribute('data-rk-turn');
			const way = parseFloat(part.style.getPropertyValue('--_rk-turn-way'));
			if (kind) seen.push({ kind, way, text: part.textContent!.trim() });
		}
	}).observe(document, { subtree: true, attributeFilter: ['data-rk-turn'] });
}

/** The directions recorded per kind since the last call: -1 towards the leading edge, 1 from the trailing one. */
const takeTurns = (page: Page) =>
	page.evaluate(() => {
		const seen = (window as unknown as { turns: { kind: string; way: number }[] }).turns;
		const ways = seen.splice(0).map(({ kind, way }) => `${kind} ${Math.sign(way)}`);
		return [...new Set(ways)].sort();
	});

/** Nothing of a change is left on the place: it shows, and no part is on its way. */
async function atRest(page: Page) {
	await expect(page.locator('[data-rk-turn]')).toHaveCount(0);
	await expect(page.locator('#main')).toBeVisible();
	await expect(page.locator('#main')).toHaveCSS('opacity', '1');
}

/** Follows a link client-side the way a click on one in the page would, without one having to be on screen. */
function followLink(page: Page, path: string) {
	return page.evaluate((href) => {
		const link = Object.assign(document.createElement('a'), { href });
		document.body.append(link);
		link.click();
		link.remove();
	}, path);
}

test('a change of place slides sideways and back the other way; the same route and reduced motion do not', async ({
	page,
	seedTicket
}) => {
	const first = seedTicket('First of two neighbours');
	const second = seedTicket('Second of two neighbours');
	await page.addInitScript(recordTurns);
	await open(page, '/');

	await titleOf(page, 'aktivität').click();
	await expect(page).toHaveURL('/activity');
	await atRest(page);
	expect(await takeTurns(page)).toEqual(['leave -1', 'rise 1']);

	await page.goBack();
	await expect(page).toHaveURL('/');
	await atRest(page);
	expect(await takeTurns(page)).toEqual(['leave 1', 'rise -1']);

	await followLink(page, first.path);
	await expect(page).toHaveURL(first.path);
	await atRest(page);
	await takeTurns(page);
	await followLink(page, second.path);
	await expect(page.getByRole('heading', { name: 'Second of two neighbours' })).toBeVisible();
	await atRest(page);
	expect(await takeTurns(page), 'the same route').toEqual([]);

	await page.emulateMedia({ reducedMotion: 'reduce' });
	await titleOf(page, 'board').click();
	await expect(page).toHaveURL('/board');
	await atRest(page);
	expect(await takeTurns(page), 'reduced motion').toEqual([]);
});

// while the old place leaves (150 ms) and while the new one comes (up to 825 ms)
for (const delayMs of [0, 100, 250, 500]) {
	test(`a second navigation ${delayMs} ms into a change of place ends on its own target, without an error`, async ({
		page
	}) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
		page.on('console', (message) => {
			if (message.type() === 'error') errors.push(message.text());
		});
		await open(page, '/');

		await titleOf(page, 'aktivität').click();
		await page.waitForTimeout(delayMs);
		await titleOf(page, 'projekte').click();
		await expect(page).toHaveURL('/projects');
		await atRest(page);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(/projekte/i);

		await page.keyboard.press('g');
		await page.keyboard.press('t');
		await expect(page).toHaveURL('/activity');
		await page.goBack(); // while that place is still coming
		await expect(page).toHaveURL('/projects');
		await atRest(page);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(/projekte/i);
		expect(errors).toEqual([]);
	});
}

test('a new place starts at the top, back restores the scroll position, also from the back/forward cache, with the head stuck to the top and the app bar to the bottom', async ({
	page,
	db,
	seedTicket
}) => {
	const ticket = seedTicket('A long ticket to scroll through');
	addTasks(
		db,
		HUMAN,
		ticket.id,
		Array.from({ length: 40 }, (_, index) => `Step ${index + 1}`)
	);
	await page.addInitScript(() =>
		addEventListener('pageshow', (event) => {
			document.documentElement.dataset.restoredFromCache = String(event.persisted);
		})
	);
	await page.setViewportSize({ width: 1440, height: 600 });
	await open(page, ticket.path);
	const scrollY = () => page.evaluate(() => scrollY);

	await page.evaluate(() => scrollTo(0, 500));
	await expect.poll(scrollY).toBe(500);
	expect((await page.getByRole('banner').boundingBox())!.y, 'the head sticks to the top').toBe(0);
	const bar = (await appBarOf(page).boundingBox())!;
	expect(Math.round(bar.y + bar.height), 'the app bar stays on the bottom edge').toBe(600);

	await titleOf(page, 'aktivität').click();
	await expect(page).toHaveURL('/activity');
	await expect.poll(scrollY).toBe(0);
	await page.goBack();
	await expect(page).toHaveURL(ticket.path);
	await expect.poll(scrollY).toBe(500);

	await open(page, '/board');
	await page.goBack({ waitUntil: 'commit' }); // a page from the cache fires no load event
	await expect(page).toHaveURL(ticket.path);
	await expect(page.locator('html')).toHaveAttribute('data-restored-from-cache', 'true');
	await expect.poll(scrollY).toBe(500);
});

test('every page has the skip link as its first tab stop, and the attribution sits in Settings', async ({
	page,
	seedTicket
}) => {
	const ticket = seedTicket('Skip link everywhere');
	for (const path of ['/', '/activity', '/board', '/projects', '/settings', ticket.path]) {
		await open(page, path);
		await page.keyboard.press('Tab');
		await expect(page.getByRole('link', { name: 'Zum Inhalt springen' }), path).toBeFocused();
		if (path !== '/settings')
			await expect(page.getByRole('link', { name: 'kabai-studio' })).toHaveCount(0);
	}
	await open(page, '/settings');
	const about = page.getByRole('region', { name: 'Über kabai studio' });
	for (const link of ['kabai-studio', 'Lizenztext (AGPL-3.0)']) {
		await about.getByRole('link', { name: link }).focus();
		await expect(about.getByRole('link', { name: link })).toBeFocused();
	}
});

test('the window does not scroll vertically on the start page and the board', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	for (const path of ['/', '/board']) {
		await open(page, path);
		const [scrollHeight, innerHeight] = await page.evaluate(() => [
			document.documentElement.scrollHeight,
			window.innerHeight
		]);
		expect(scrollHeight, path).toBeLessThanOrEqual(innerHeight);
	}
});

test('the start view is called kabai studio everywhere, and g s still leads there', async ({
	page
}) => {
	await open(page, '/activity');
	await page.keyboard.press('g');
	await page.keyboard.press('s');
	await expect(page).toHaveURL('/');
	await expect(titleOf(page, 'Übersicht')).toHaveAttribute('aria-current', 'page');

	await page.goto('/no-such-page'); // not a `live`-signed-in page, so checked without the ? overview
	await expect(page.getByText(/Stellwerk/)).toHaveCount(0);
	await expect(page.locator('[aria-label*="Stellwerk"]')).toHaveCount(0);
});

test('no page of the shell shows Stellwerk or names it in an aria-label, the Run-Akte crumb and the key overview included', async ({
	page,
	seedTicket
}) => {
	const ticket = seedTicket('A ticket whose crumb leads home');
	for (const path of [
		'/',
		'/activity',
		'/board',
		'/projects',
		'/p/WEB',
		'/settings',
		'/settings/profiles',
		ticket.path
	]) {
		await open(page, path);
		await page.keyboard.press('?');
		await expect(page.getByRole('dialog', { name: 'Alle Tasten' })).toBeVisible();
		await expect(page.getByText(/Stellwerk/), path).toHaveCount(0);
		await expect(page.locator('[aria-label*="Stellwerk"]'), path).toHaveCount(0);
		await page.keyboard.press('Escape');
	}
});
