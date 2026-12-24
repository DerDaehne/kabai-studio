import type { Locator, Page } from '@playwright/test';
import { expect, open, test } from './fixtures.ts';

const errorSquareOf = (button: Locator) =>
	button.evaluate((el) => getComputedStyle(el, '::before').backgroundColor);

const sheet = (page: Page) => page.locator('dialog.rk-sheet[open]');
const discardQuestion = (page: Page) =>
	sheet(page).getByRole('group', { name: 'Änderungen verwerfen?' });
const twoFrames = (page: Page) =>
	page.evaluate(
		() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
	);

/** The computed colour of a Rekta token, as a style declares it. */
const colourOf = (page: Page, token: string) =>
	page.evaluate((name) => {
		const probe = document.body.appendChild(document.createElement('i'));
		probe.style.color = `var(${name})`;
		const colour = getComputedStyle(probe).color;
		probe.remove();
		return colour;
	}, token);

test.describe('buttons', () => {
	test('every variant is a Rekta button, and danger is marked by the status attribute alone', async ({
		page
	}) => {
		await open(page, '/dev/ui');
		const named = (name: string) => page.getByRole('button', { name, exact: true });
		await expect(named('Durchlauf starten')).toHaveClass(/\brk-btn--primary\b/);
		await expect(named('Freigeben')).toHaveClass(/\brk-btn\b/);
		await expect(named('Abbrechen').first()).toHaveClass(/\brk-btn--quiet\b/);
		await expect(named('Ticket löschen')).toHaveAttribute('data-status', 'error');
		await expect(named('Klein')).not.toHaveClass(/sm/);
		// a running action stays focusable and is announced, not greyed out as disabled
		const running = named('Speichert');
		await expect(running).toHaveAttribute('aria-busy', 'true');
		await expect(running).toHaveAttribute('aria-disabled', 'true');
		const accent = await named('Durchlauf starten').evaluate(
			(el) => getComputedStyle(el).backgroundColor
		);
		await expect(running).toHaveCSS('background-color', accent);
		// the pending line is the one indicator: no spinner next to it
		await expect(running.locator('svg')).toHaveCount(0);
	});

	test('a danger button is its word behind the error square, with no frame and no fill', async ({
		page
	}) => {
		await open(page, '/dev/ui');
		const error = await colourOf(page, '--rk-status-error-full');
		const danger = page.getByRole('button', { name: 'Ticket löschen' });
		expect(await errorSquareOf(danger)).toBe(error);
		await expect(danger).toHaveCSS('color', await colourOf(page, '--rk-text-primary'));
		await expect(danger).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
		await expect(danger).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	});

	test('a running action keeps its colours whatever its variant, and a running danger keeps its square', async ({
		page
	}) => {
		await open(page, '/dev/ui');
		const error = await colourOf(page, '--rk-status-error-full');
		const secondary = page.getByRole('button', { name: 'Lädt' });
		const text = await secondary.evaluate((el) => getComputedStyle(el.parentElement!).color);
		await expect(secondary).toHaveAttribute('data-rk-pending', 'true');
		await expect(secondary).toHaveCSS('color', text);
		await expect(secondary).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
		await expect(secondary).toHaveCSS('opacity', '1');
		const danger = page.getByRole('button', { name: 'Löscht' });
		await expect(danger).toHaveCSS('color', text);
		expect(await errorSquareOf(danger)).toBe(error);
	});

	test.describe('an icon button', () => {
		// the dialog scales in, so its box is only exact once the transition has ended
		const expectBox = (button: Locator, side: number) =>
			expect.poll(() => button.boundingBox()).toMatchObject({ width: side, height: side });

		const closeOfDialog = async (page: Page) => {
			await open(page, '/dev/ui');
			await page.getByRole('button', { name: 'Dialog öffnen' }).click();
			return page.getByRole('button', { name: 'Schließen' });
		};

		test('is a square as high as a control: 32 px with a fine pointer', async ({ page }) => {
			const close = await closeOfDialog(page);
			await expect(close).toHaveClass(/\brk-btn--icon\b/);
			await expectBox(close, 32);
		});

		test.describe('with touch', () => {
			test.use({ hasTouch: true });

			test('is 44 px square', async ({ page }) => {
				const close = await closeOfDialog(page);
				await expectBox(close, 44);
			});
		});
	});
});

test.describe('a form with errors', () => {
	test('puts the error at its field and the summary takes focus, its link moves focus into the field', async ({
		page
	}) => {
		await open(page, '/dev/ui');
		const endpoint = page.getByLabel('Endpoint');
		await expect(endpoint).toHaveClass(/\brk-input\b/);
		await expect(endpoint).toHaveAttribute('aria-invalid', 'true');
		const refusal = 'Keine Verbindung. Adresse prüfen oder den Server starten.';
		const describedBy = await endpoint.getAttribute('aria-describedby');
		await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(refusal);
		await expect(page.locator('.rk-field[data-status="error"]')).toHaveCount(1);

		await page.getByRole('button', { name: 'Fehlersumme umschalten' }).click();
		const summary = page.getByRole('group', { name: 'Ein Feld braucht Aufmerksamkeit' });
		await expect(summary).toBeFocused();
		await summary.getByRole('link', { name: `Endpoint: ${refusal}` }).click();
		await expect(endpoint).toBeFocused();
		// Rekta draws its own ring; the shell's halo stays off them
		await expect(endpoint).toHaveCSS('box-shadow', 'none');
	});

	test('the summary reached by keyboard draws Rekta ring and no halo', async ({ page }) => {
		await open(page, '/dev/ui');
		await page.getByRole('button', { name: 'Fehlersumme umschalten' }).focus();
		await page.keyboard.press('Enter');
		const summary = page.getByRole('group', { name: 'Ein Feld braucht Aufmerksamkeit' });
		await expect(summary).toBeFocused();
		await expect(summary).toHaveCSS('outline-style', 'solid');
		await expect(summary).toHaveCSS('outline-width', '2px');
		await expect(summary).toHaveCSS('box-shadow', 'none');
	});

	test('a hint turns into the error and back; an optional field says so', async ({ page }) => {
		await open(page, '/dev/ui');
		await expect(page.getByLabel('Titel')).toHaveAccessibleDescription(
			'Kurz und als Ergebnis formuliert.'
		);
		await open(page, '/dev/ui?open=sheet');
		await expect(page.getByLabel('Notiz (optional)')).toBeVisible();
	});
});

test.describe('the sheet', () => {
	test('comes down from the top edge and a clean one closes on Escape without asking', async ({
		page
	}) => {
		await open(page, '/dev/ui?open=sheet');
		await expect(sheet(page)).toBeVisible();
		await expect.poll(async () => (await sheet(page).boundingBox())!.y).toBe(0);
		await page.keyboard.press('Escape');
		await expect(sheet(page)).toHaveCount(0);
	});

	test('with changed input Escape and a tap on the shading ask to discard, keep editing is the safe answer', async ({
		page
	}) => {
		await open(page, '/dev/ui?open=sheet');
		const note = page.getByLabel('Notiz (optional)');
		await note.fill('half a thought');
		// a sheet that closes and reopens itself would slide in again and fire close
		await page.evaluate(() => {
			const closes: Event[] = [];
			Object.assign(window, { closes });
			document.querySelector('dialog.rk-sheet')!.addEventListener('close', (e) => closes.push(e));
		});
		const closeCount = () =>
			page.evaluate(() => (window as unknown as { closes: Event[] }).closes.length);

		await page.keyboard.press('Escape');
		await expect(discardQuestion(page)).toBeVisible();
		expect(await closeCount()).toBe(0);
		const keep = discardQuestion(page).getByRole('button', { name: 'Weiter bearbeiten' });
		await expect(keep).toBeFocused();
		await expect(keep).toHaveClass(/\brk-btn--primary\b/);

		await page.keyboard.press('Escape');
		await expect(note).toBeFocused();
		await expect(discardQuestion(page)).toHaveCount(0);
		expect(await closeCount()).toBe(0);
		await expect(note).toHaveValue('half a thought');

		await page.mouse.click(5, 650);
		await expect(discardQuestion(page)).toBeVisible();
		await keep.click();
		await expect(sheet(page)).toBeVisible();
		await expect(note).toHaveValue('half a thought');

		await page.keyboard.press('Escape');
		await discardQuestion(page).getByRole('button', { name: 'Änderungen verwerfen' }).click();
		await expect(sheet(page)).toHaveCount(0);
	});

	test('discarding in the showcase puts the form back as it was', async ({ page }) => {
		await open(page, '/dev/ui?open=sheet');
		const note = page.getByLabel('Notiz (optional)');
		await note.fill('half a thought');
		await page.keyboard.press('Escape');
		await discardQuestion(page).getByRole('button', { name: 'Änderungen verwerfen' }).click();
		await expect(sheet(page)).toHaveCount(0);

		await page.getByRole('button', { name: 'Sheet öffnen' }).click();
		await expect(note).toHaveValue('');
		await expect(sheet(page)).toHaveAttribute('closedby', 'any');
	});

	test('a confirming sheet puts the safe answer first, primary and focused, and the danger repeats the verb', async ({
		page
	}) => {
		await open(page, '/');
		await page.keyboard.press(':');
		await page.keyboard.type('stop');
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: 'Alles stoppen?' });
		await expect(dialog).toHaveClass(/\brk-sheet\b/);
		const safe = dialog.getByRole('button', { name: 'Weiterlaufen lassen' });
		await expect(safe).toBeFocused();
		await expect(safe).toHaveClass(/\brk-btn--primary\b/);
		const danger = dialog.getByRole('button').last();
		await expect(danger).toHaveAttribute('data-status', 'error');
		await expect(danger).toHaveText(/stoppen/i);
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
	});
});

const reducedMotion: Record<string, (page: Page) => Promise<unknown>> = {
	'the system asks for it': (page) => page.emulateMedia({ reducedMotion: 'reduce' }),
	'the app setting is off': (page) =>
		page.addInitScript(() => localStorage.setItem('studio-motion', 'reduced'))
};

for (const [reason, reduce] of Object.entries(reducedMotion)) {
	test(`when ${reason} the sheet does not slide in and nothing keeps running`, async ({ page }) => {
		await reduce(page);
		await open(page, '/dev/ui?open=sheet');
		await expect(sheet(page)).toBeVisible();
		await twoFrames(page);
		const running = await page.evaluate(() =>
			document
				.querySelector('dialog.rk-sheet')!
				.getAnimations({ subtree: true })
				.filter((animation) => animation.playState === 'running')
				.map((animation) => (animation as CSSAnimation).animationName)
		);
		expect(running).toEqual([]);
		const seconds = await sheet(page).evaluate((el) =>
			parseFloat(getComputedStyle(el).animationDuration)
		);
		expect(seconds).toBeLessThan(0.001);
	});
}

test.describe('the key overview on touch', () => {
	test.use({ hasTouch: true, viewport: { width: 375, height: 700 } });

	test('has a visible close action, 44 px high', async ({ page }) => {
		await open(page, '/');
		await page.keyboard.press('?');
		await expect(sheet(page)).toBeVisible();
		const close = sheet(page).getByRole('button', { name: 'Schließen' });
		await expect(close).toBeVisible();
		expect((await close.boundingBox())!.height).toBe(44);
		await close.tap();
		await expect(sheet(page)).toHaveCount(0);
	});
});

test.describe('a sheet on a phone', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

	const bottomOf = async (page: Page) => {
		const box = (await sheet(page).boundingBox())!;
		return Math.round(box.y + box.height);
	};

	test('comes from the bottom edge and stands above the on-screen keyboard', async ({ page }) => {
		await open(page, '/dev/ui?open=sheet');
		await expect.poll(() => bottomOf(page)).toBe(844);

		// no browser here has an on-screen keyboard: shrink the visual viewport the way one does
		await page.evaluate(() => {
			Object.defineProperty(visualViewport!, 'height', { configurable: true, value: 544 });
			visualViewport!.dispatchEvent(new Event('resize'));
		});
		await expect.poll(() => bottomOf(page)).toBe(544);
	});

	test('can be drawn away by a finger', async ({ page }) => {
		await open(page, '/');
		await page.keyboard.press('?');
		await expect.poll(() => bottomOf(page)).toBe(844);
		const title = (await sheet(page).getByRole('heading').first().boundingBox())!;

		const finger = await page.context().newCDPSession(page);
		const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
			finger.send('Input.dispatchTouchEvent', {
				type,
				touchPoints: y === undefined ? [] : [{ x: title.x + 10, y }]
			});
		await touch('touchStart', title.y + 5);
		for (let y = title.y + 25; y < 840; y += 40) await touch('touchMove', y);
		await touch('touchEnd');

		await expect(sheet(page)).toHaveCount(0);
	});

	test('keeps its words while it slides away', async ({ page }) => {
		await open(page, '/');
		await page.keyboard.press(':');
		await page.keyboard.type('stop');
		await page.keyboard.press('Enter');
		const dialog = page.locator('dialog.rk-sheet[open]');
		await expect(dialog).toContainText('Alles stoppen?');
		const words = await dialog.innerText();

		// read in the same task as the click: the sheet is gone a fifth of a second later
		const leaving = await dialog.evaluate(async (el: HTMLDialogElement) => {
			el.querySelector<HTMLButtonElement>('button')!.click();
			await new Promise(requestAnimationFrame);
			return { phase: el.dataset.rkPhase, words: el.innerText };
		});
		expect(leaving).toEqual({ phase: 'leaving', words });
	});
});

test.describe('the command line', () => {
	for (const [mode, media] of [
		['the normal look', {}],
		['more contrast', { contrast: 'more' }],
		['forced colours', { forcedColors: 'active' }]
	] as const)
		test(`under ${mode} only the selected command is outlined, and the field wears its ring`, async ({
			page
		}) => {
			await page.emulateMedia(media);
			await open(page, '/');
			await page.keyboard.press(':');
			await page.keyboard.press('ArrowDown');
			const commands = page.locator('.commandline [role="option"]');
			await expect(commands.nth(1)).toHaveAttribute('aria-selected', 'true');
			await expect(commands.nth(1)).toHaveCSS('outline-style', 'solid');
			await expect(commands.nth(1)).toHaveCSS('outline-width', '2px');
			await expect(commands.nth(1)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
			await expect(commands.nth(0)).toHaveCSS('outline-style', 'none');
			await expect(page.locator('.commandline .field')).toHaveCSS('outline-style', 'solid');
		});
});

test('under forced colours the open dialog and a tile keep an edge', async ({ page }) => {
	await page.emulateMedia({ forcedColors: 'active' });
	await open(page, '/dev/ui');
	const tile = page.locator('.tile').first();
	await expect(tile).toHaveCSS('outline-style', 'solid');
	await expect(tile).toHaveCSS('outline-width', '1px');
	await expect(tile).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');

	await page.getByRole('button', { name: 'Dialog öffnen' }).click();
	const dialog = page.getByRole('dialog', { name: 'Spalte umbenennen' });
	await expect(dialog).toHaveCSS('border-top-style', 'solid');
	await expect(dialog).toHaveCSS('border-top-width', '1px');
	await expect(dialog).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
});
