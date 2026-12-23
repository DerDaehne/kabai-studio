import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, open, sidewaysScrollers, test, waitForTransitionsEnd } from './fixtures.ts';

const SHOWCASE = '[data-testid="rekta-showcase"]';
const tones = ['neutral', 'info', 'success', 'warning', 'error'];

async function setTheme(page: Page, theme: 'light' | 'dark') {
	await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
}

/** The weight ranges of the Figtree faces the page has actually loaded. */
function loadedFigtreeWeights(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		await document.fonts.ready;
		return [...document.fonts]
			.filter((face) => face.family.replaceAll('"', '') === 'Figtree' && face.status === 'loaded')
			.map((face) => face.weight);
	});
}

test('the start page and /dev/ui render in the bundled Figtree and ask no other origin for anything', async ({
	page,
	baseURL
}) => {
	const requests: string[] = [];
	page.on('request', (request) => requests.push(request.url()));

	for (const path of ['/', '/dev/ui']) {
		await open(page, path);
		const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
		expect(bodyFont, path).toMatch(/^"?Figtree"?,/);
		expect(await loadedFigtreeWeights(page), path).toContain('300 700');
	}

	const web = requests.filter((url) => /^https?:/.test(url));
	expect(web.filter((url) => new URL(url).origin !== new URL(baseURL!).origin)).toEqual([]);
	expect(web.some((url) => url.endsWith('/fonts/figtree/figtree-latin-wght.woff2'))).toBe(true);
});

for (const width of [375, 1440, 2560]) {
	test(`neither the start page nor the tile showcase scrolls sideways at ${width} px`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, '/');
		expect(await sidewaysScrollers(page), '/').toEqual([]);

		await open(page, '/dev/ui');
		const overflow = await page.evaluate((selector) => {
			const showcase = document.querySelector(selector)!;
			const right = document.documentElement.clientWidth;
			return {
				pageScrolls: document.documentElement.scrollWidth > right,
				outside: [...showcase.querySelectorAll('*')]
					.filter((element) => element.getBoundingClientRect().right > right + 0.5)
					.map((element) => element.className)
			};
		}, SHOWCASE);
		expect(overflow).toEqual({ pageScrolls: false, outside: [] });
	});
}

test('every tile tone takes its Rekta fill, in light and in dark', async ({ page }) => {
	await open(page, '/dev/ui');
	for (const theme of ['light', 'dark'] as const) {
		await setTheme(page, theme);
		const mismatches = await page.evaluate(
			({ selector, tones }) => {
				const probe = document.createElement('span');
				document.body.append(probe);
				const resolve = (value: string) => {
					probe.style.color = value;
					return getComputedStyle(probe).color;
				};
				const wrong = tones.filter((tone) => {
					const tile = document.querySelector(`${selector} a.tile[data-tone="${tone}"]`)!;
					return getComputedStyle(tile).backgroundColor !== resolve(`var(--tile-${tone})`);
				});
				probe.remove();
				return wrong;
			},
			{ selector: SHOWCASE, tones }
		);
		expect(mismatches, theme).toEqual([]);
		const infoFill = await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--rk-status-info-tile')
		);
		expect(infoFill, theme).toBe(theme === 'light' ? '#7da1f4' : '#244592');
	}
});

test('the focus ring uses the Rekta focus colour, in light and in dark', async ({ page }) => {
	await open(page, '/');
	await page.keyboard.press('Tab'); // skip link, the first focusable element
	for (const theme of ['light', 'dark'] as const) {
		await setTheme(page, theme);
		const colors = await page.evaluate(() => {
			const probe = document.createElement('span');
			probe.style.color = 'var(--rk-focus)';
			document.body.append(probe);
			const rektaFocus = getComputedStyle(probe).color;
			probe.remove();
			return { rektaFocus, outline: getComputedStyle(document.activeElement!).outlineColor };
		});
		// Comparing against --rk-focus directly, not --focus, so this fails if --focus
		// ever points somewhere else again (e.g. back at the old spring-green accent).
		expect(colors.outline, theme).toBe(colors.rektaFocus);
	}
});

test('ground, surface and hover stay three distinct colours, in light and in dark', async ({
	page
}) => {
	await open(page, '/');
	for (const theme of ['light', 'dark'] as const) {
		await setTheme(page, theme);
		const surfaces = await page.evaluate(() =>
			['--bg', '--surface', '--surface-hover'].map((token) => {
				const probe = document.createElement('span');
				probe.style.backgroundColor = `var(${token})`;
				document.body.append(probe);
				const color = getComputedStyle(probe).backgroundColor;
				probe.remove();
				return color;
			})
		);
		expect(new Set(surfaces).size, `${theme}: ${surfaces.join(' | ')}`).toBe(3);
	}
});

test('the in-app reduced motion setting stops the Rekta durations as well', async ({ page }) => {
	await open(page, '/dev/ui');
	// The minified CSS writes durations either way, "250ms" or ".25s"
	const shortSeconds = async () => {
		const value = await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--motion-short')
		);
		return value.endsWith('ms') ? parseFloat(value) / 1000 : parseFloat(value);
	};
	expect(await shortSeconds()).toBe(0.25);
	await page.evaluate(() => (document.documentElement.dataset.motion = 'off'));
	expect(await shortSeconds()).toBe(0);
});

test('a motion choice stored before data-motion="off" still stops all animation after a reload', async ({
	page
}) => {
	await open(page, '/dev/ui');
	await page.evaluate(() => localStorage.setItem('studio-motion', 'reduced'));
	await open(page, '/dev/ui');
	try {
		const state = await page.evaluate(() => ({
			motion: document.documentElement.dataset.motion,
			short: getComputedStyle(document.documentElement).getPropertyValue('--rk-duration-short'),
			// A running animation longer than the 0.01 ms the stylesheet leaves; the spinner keeps turning on purpose
			longRunning: document
				.getAnimations()
				.filter((animation) => animation.playState === 'running')
				.filter((animation) => Number(animation.effect?.getComputedTiming().duration) > 1)
				.map((animation) => (animation.effect as KeyframeEffect).target?.className)
				.filter((className) => !String(className).includes('spinner'))
		}));
		expect(state.motion).toBe('off');
		expect(parseFloat(state.short)).toBe(0);
		expect(state.longRunning).toEqual([]);
	} finally {
		await page.evaluate(() => localStorage.removeItem('studio-motion'));
	}
});

test('the tile showcase passes axe WCAG 2.1 A/AA in light and dark, on a phone and on a desktop', async ({
	page
}) => {
	await open(page, '/dev/ui');
	for (const width of [375, 1440]) {
		await page.setViewportSize({ width, height: 900 });
		for (const theme of ['light', 'dark'] as const) {
			await setTheme(page, theme);
			await waitForTransitionsEnd(page);
			const { violations } = await new AxeBuilder({ page })
				.include(SHOWCASE)
				.withTags(['wcag2a', 'wcag2aa'])
				.analyze();
			const found = violations.flatMap((violation) =>
				violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`)
			);
			expect(found, `${theme}, ${width} px`).toEqual([]);
		}
	}
});

test('the focus ring shows for the keyboard and goes with a pointer press', async ({ page }) => {
	await open(page, '/projects');
	const ring = () =>
		page.evaluate(() => {
			const { outlineStyle, boxShadow } = getComputedStyle(document.activeElement!);
			return { outlineStyle, boxShadow };
		});
	const radio = page.getByRole('radio', { checked: true });
	await radio.click();
	// the radio itself has to have had the keyboard's ring, or the press would have nothing to take away
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Tab');
	await expect(radio).toBeFocused();
	expect((await ring()).outlineStyle).toBe('solid');
	await radio.click();
	await expect(page.locator('html')).toHaveAttribute('data-rk-pointer', '');
	expect(await ring()).toEqual({ outlineStyle: 'none', boxShadow: 'none' });
	await page.keyboard.press('Tab');
	await expect(page.locator('html')).not.toHaveAttribute('data-rk-pointer');
	expect((await ring()).outlineStyle).toBe('solid');
});
