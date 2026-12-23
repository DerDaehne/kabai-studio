import type { Locator, Page } from '@playwright/test';
import { asked, expect, open, secondProject, test } from './fixtures.ts';

/** Rekta's rules for a button without a frame, on the buttons the app lays out itself. */

const TOUCH_TARGET = 44;
const NO_FRAME = 'rgba(0, 0, 0, 0)';

const signOut = (page: Page) => page.getByRole('button', { name: 'Abmelden' });
const chips = (page: Page) => page.locator('.chips button');
const options = (page: Page) => page.locator('button.option');

const places: [string, string, (page: Page) => Locator][] = [
	['the project filter', '/board', chips],
	['the answers on a tile', '/', options],
	['the answers of a question', '/activity', options],
	['a button without a variant', '/settings', signOut]
];

/** Two projects, so the board shows its filter, and a question with two answers. */
const seeded = test.extend<{ seededViews: void }>({
	seededViews: [
		async ({ db, seedTicket }, use) => {
			const second = secondProject(db);
			asked(db, seedTicket('Answer me'), 'Now or later?', ['Now', 'Later']);
			await use();
			second.archive();
		},
		{ auto: true }
	]
});

const heightsOf = (buttons: Locator) =>
	buttons.evaluateAll((found) => found.map((button) => button.getBoundingClientRect().height));

seeded.describe('under a finger', () => {
	seeded.use({ hasTouch: true, viewport: { width: 1180, height: 800 } });

	for (const [what, path, buttonsOf] of places)
		seeded(`${what} is a target of at least 44 px with a hand pointer`, async ({ page }) => {
			await open(page, path);
			const buttons = buttonsOf(page);
			await expect(buttons.first()).toBeVisible();
			for (const height of await heightsOf(buttons))
				expect(height).toBeGreaterThanOrEqual(TOUCH_TARGET);
			for (const button of await buttons.all()) await expect(button).toHaveCSS('cursor', 'pointer');
		});
});

for (const [mode, media] of [
	['more contrast', { contrast: 'more' }],
	['forced colours', { forcedColors: 'active' }]
] as const)
	for (const [what, path, buttonsOf] of places)
		seeded(`under ${mode} ${what} has a frame`, async ({ page }) => {
			await page.emulateMedia(media);
			await open(page, path);
			const buttons = buttonsOf(page);
			await expect(buttons.first()).toBeVisible();
			for (const button of await buttons.all()) {
				await expect(button).toHaveCSS('border-top-width', '2px');
				await expect(button).toHaveCSS('border-top-style', 'solid');
				await expect(button).not.toHaveCSS('border-top-color', NO_FRAME);
			}
		});

/** Holds the button down to read its pressed look, then lets go beside it, so nothing is done. */
async function whilePressed(page: Page, button: Locator, look: () => Promise<void>) {
	await button.hover();
	await expect(button).not.toHaveCSS('background-color', NO_FRAME);
	await page.mouse.down();
	await look();
	await page.mouse.move(0, 0);
	await page.mouse.up();
}

// the filter is a toggle: it answers by changing, so Rekta lets it not sink
for (const [what, path, buttonsOf] of places.slice(1))
	seeded(`${what} is tinted under the pointer and sinks when pressed`, async ({ page }) => {
		await open(page, path);
		const button = buttonsOf(page).first();
		await whilePressed(page, button, () =>
			expect(button).toHaveCSS('transform', 'matrix(0.99, 0, 0, 0.99, 0, 0)')
		);
	});

seeded('the chosen project filter is filled with ink, the others are not', async ({ page }) => {
	await open(page, '/board');
	const [all, ...others] = await chips(page).all();
	await expect(all).toHaveAttribute('aria-pressed', 'true');
	await expect(all).not.toHaveCSS('background-color', NO_FRAME);
	for (const chip of others) await expect(chip).toHaveCSS('background-color', NO_FRAME);
});

test('a checked box stands in ink', async ({ page }) => {
	await open(page, '/projects');
	const radio = page.getByRole('radio', { checked: true });
	const ink = await radio.evaluate((el) => {
		const probe = el.parentElement!.appendChild(document.createElement('i'));
		probe.style.color = 'var(--rk-text-primary)';
		const colour = getComputedStyle(probe).color;
		probe.remove();
		return colour;
	});
	await expect(radio).toHaveCSS('accent-color', ink);
});
