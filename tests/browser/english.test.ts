import type { Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { de } from '../../src/lib/i18n/de.ts';
import { en } from '../../src/lib/i18n/en.ts';
import type { MessageKey } from '../../src/lib/i18n/index.ts';
import * as board from '../../src/lib/server/domain/board.ts';
import { expect, open, queueRun, sidewaysScrollers, test, type SeededTicket } from './fixtures.ts';

const AREAS = /^(shell|keys|commands|runs|trace|toast|step|board\.step|takt\.open|start\.stop)\./;
/** Command words stay German in both languages; the product name is no translation of anything. */
const COMMAND_WORDS = /:set \p{L}+ \p{L}+|:fokus \p{L}+|:\p{L}+( all)?|About kabai studio/gu;
const UMLAUT = /\p{L}*[äöüß]\p{L}*/giu;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The pieces of the German texts of these areas that English does not share. */
const GERMAN = (Object.keys(de) as MessageKey[])
	.filter((key) => AREAS.test(key))
	.flatMap((key) =>
		de[key]
			.split(/\{\w+\}/)
			.map((piece) => piece.trim())
			.filter((piece) => piece.length >= 4 && !en[key].toLowerCase().includes(piece.toLowerCase()))
			// the product name stands in both languages
			.filter((piece) => piece !== 'kabai studio')
	);

/** Everything a person reads or hears on the page: the rendered text and the names and hints of elements. */
const wordsOn = (page: Page) =>
	page.evaluate(() => {
		const spoken = [...document.body.querySelectorAll('*')].flatMap((element) =>
			['aria-label', 'title', 'placeholder', 'alt'].map((name) => element.getAttribute(name) ?? '')
		);
		return [document.body.innerText, ...spoken].join('\n');
	});

async function expectNoGerman(page: Page, where: string) {
	const words = (await wordsOn(page)).replace(COMMAND_WORDS, '');
	const found = GERMAN.filter((piece) =>
		new RegExp(`(?<!\\p{L})${escaped(piece)}(?!\\p{L})`, 'iu').test(words)
	);
	expect([...found, ...(words.match(UMLAUT) ?? [])], `German words in ${where}`).toEqual([]);
}

async function command(page: Page, typed: string) {
	await page.keyboard.press(':');
	await page.keyboard.type(typed);
	await page.keyboard.press('Enter');
}

const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });
const tabs = (page: Page) =>
	page.getByRole('navigation', { name: 'Runs of this ticket' }).getByRole('listitem');

test.use({ locale: 'en-US' });

// the halt is shared by every test of this server
test.afterEach(async ({ page }) => {
	await page.request.delete('/api/halt');
});

test('head, app bar, key overview and command palette speak English only', async ({
	page,
	seedTicket
}) => {
	const ticket = seedTicket('English words');
	await open(page, ticket.path);
	await expect(page.getByRole('navigation', { name: 'Views' })).toContainText('Overview');
	await expect(page.getByRole('contentinfo', { name: 'App bar' })).toContainText('stop everything');
	await expectNoGerman(page, 'head and app bar');

	await page.keyboard.press('?');
	await expect(dialog(page, 'All keys')).toContainText('Projects and help');
	await expectNoGerman(page, 'the key overview');
	await page.keyboard.press('Escape');

	await page.keyboard.press(':');
	await expect(page.getByRole('listbox', { name: 'Suggestions' })).toContainText(
		'Stop everything: cancel every agent run at once'
	);
	await expectNoGerman(page, 'the command palette');
	await page.keyboard.type('nothing like this');
	await expect(page.getByText('No matches for')).toBeVisible();
	await expectNoGerman(page, 'the empty palette');
});

test('the stop and pause dialogs, their toasts and the standing banner speak English only', async ({
	page,
	seedTicket
}) => {
	const ticket = seedTicket('English halts');
	await open(page, ticket.path.replace(/\/t\/\d+$/, ''));

	await command(page, 'stop');
	await expect(dialog(page, 'Stop everything?')).toContainText('No run is working right now.');
	await expectNoGerman(page, 'the stop dialog');
	await page.keyboard.press('y');
	await expect(page.locator('.rk-banner')).toContainText('Stopped');
	await expectNoGerman(page, 'the stopped studio');
	await command(page, 'fortsetzen all');
	await expect(page.locator('.rk-banner')).not.toContainText('Stopped');

	await page.getByRole('button', { name: 'pause', exact: true }).click();
	await expect(dialog(page, 'Pause all agents?')).toContainText(
		'Runs that are waiting start only after you resume'
	);
	await expectNoGerman(page, 'the pause dialog');
	await page.keyboard.press('y');
	await expect(page.locator('.rk-banner')).toContainText('Paused');
	await expectNoGerman(page, 'the paused studio');
});

test('run control and run trace speak English only, through a finished, a working and a cancelled run', async ({
	page,
	db,
	seedTicket,
	fakeModel
}) => {
	const ticket = seedTicket('English run');
	fakeModel.reply({ call: { name: 'get_ticket', args: {} } }, { text: 'Looked at it.' }, 'hang');
	await open(page, ticket.path);
	await queueRun(db, page, ticket.id, fakeModel);
	await expect(tabs(page).first()).toContainText(/Run \d+\s*done/);
	await page.getByRole('tab', { name: /^history/ }).click();
	await page
		.locator('details')
		.evaluateAll((all) => all.forEach((d) => d.setAttribute('open', '')));
	await expect(page.getByText('Arguments').first()).toBeVisible();
	await expectNoGerman(page, 'a finished run and its trace');

	await queueRun(db, page, ticket.id, fakeModel);
	await expect(tabs(page).first()).toContainText(/Run \d+\s*working/);
	await expectNoGerman(page, 'a working run');
	await command(page, 'anhalten');
	await expect(dialog(page, /^Pause run \d+\?$/)).toBeVisible();
	await expectNoGerman(page, 'the run pause dialog');
	await page.keyboard.press('Escape');
	await page.keyboard.press('x');
	await expect(dialog(page, /^Cancel run \d+\?$/)).toBeVisible();
	await expectNoGerman(page, 'the run cancel dialog');
	await page.keyboard.press('y');
	await expect(tabs(page).first()).toContainText('cancelled');
	await expectNoGerman(page, 'a cancelled run');
});

test('the longer English words fit a 375 px wide screen', async ({ page, seedTicket }) => {
	await page.setViewportSize({ width: 375, height: 667 });
	const ticket = seedTicket('English on a phone');
	await open(page, ticket.path);

	const bar = page.getByRole('contentinfo', { name: 'App bar' });
	for (const name of ['back', 'command', 'more']) {
		const box = (await bar.getByRole('button', { name }).boundingBox())!;
		expect(box.x + box.width, name).toBeLessThanOrEqual(375);
	}
	expect(await sidewaysScrollers(page)).toEqual([]);
});

/** The stored column names are made useless: only the catalogue may name a step. */
function spoilColumnNames(db: DatabaseSync, ticket: SeededTicket) {
	const projectId = board.ticket(db, ticket.id).project_id;
	db.prepare("UPDATE columns SET name = 'stale-name-' || id WHERE project_id = ?").run(projectId);
}

const STEPS = [
	{ locale: 'de-DE', backlog: 'Backlog', refine: 'Präzisieren', show: 'Ablauf zeigen', to: 'nach' },
	{ locale: 'en-US', backlog: 'Backlog', refine: 'Refine', show: 'Show flow', to: 'to' }
];

for (const language of STEPS) {
	test.describe(`with column names nobody may read, in ${language.locale}`, () => {
		test.use({ locale: language.locale });

		test('board, move message, ticket and relations name the steps from the catalogue', async ({
			page,
			db,
			seedTicket
		}) => {
			// the board selects its first row, so the ticket to move comes first
			const ticket = seedTicket('Stale names');
			const blocker = seedTicket('Stale blocker');
			board.linkRelation(db, { kind: 'user' }, blocker.id, ticket.id, 'blocks');
			spoilColumnNames(db, ticket);

			await open(page, '/board');
			await page.getByRole('button', { name: language.show }).click();
			await expect(
				page.getByRole('heading', { name: new RegExp(`^${language.refine}`) }).first()
			).toBeVisible();
			await page.getByRole('link', { name: 'Stale names' }).focus();
			await page.keyboard.press('>');
			await expect(page.locator('.rk-toasts')).toContainText(
				`${ticket.ref} ${language.to} ${language.refine}`
			);
			expect(await wordsOn(page)).not.toContain('stale-name');

			await open(page, ticket.path);
			await expect(page.locator('main')).toContainText(language.refine);
			await expect(page.locator('.relations')).toContainText(language.backlog);
			expect(await wordsOn(page)).not.toContain('stale-name');
		});
	});
}
