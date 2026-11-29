import type { Page } from '@playwright/test';
import { expect, open, test } from './fixtures.ts';

const notice = (page: Page) => page.locator('.rk-toast');
const count = (page: Page) => notice(page).locator('.rk-toast-count');
const showUndoNotice = (page: Page) =>
	page.getByRole('button', { name: 'Rückgängig-Meldung' }).click();

const blockMainThread = (page: Page, ms: number) =>
	page.evaluate((ms) => {
		const until = performance.now() + ms;
		while (performance.now() < until);
	}, ms);

test.describe('the countdown of a toast follows the wall clock', () => {
	test('a main thread blocked for 2.5 s costs the toast 2.5 s of its window, not one step', async ({
		page
	}) => {
		await open(page, '/dev/ui');
		await showUndoNotice(page);
		await expect(count(page)).toHaveText('10');

		await blockMainThread(page, 2500);

		await page.waitForTimeout(300); // the late timer has run; the next step is a second away
		expect(await count(page).textContent()).toMatch(/^[78]$/); // 7.5 s are left; counting steps would show 9
	});

	test('timers that fire late after a long throttle close the toast at once, with no undo left', async ({
		page
	}) => {
		await page.clock.install();
		await open(page, '/dev/ui');
		await page.clock.pauseAt(new Date(Date.now() + 1000));
		await showUndoNotice(page);
		await expect(notice(page).getByRole('button', { name: /Rückgängig/ })).toBeVisible();

		await page.clock.fastForward(12_000); // fires each due timer once, as a throttled tab does

		await expect(notice(page)).toBeHidden();
	});
});
