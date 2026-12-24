import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { ENGLISH, GERMAN, type Banned } from '../../src/lib/i18n/replaced-words.ts';
import * as board from '../../src/lib/server/domain/board.ts';
import type { Actor } from '../../src/lib/server/domain/core.ts';
import { pauseRuns } from '../../src/lib/server/domain/halt.ts';
import { requestHuman } from '../../src/lib/server/domain/questions.ts';
import {
	createProfile,
	createRun,
	setRunState,
	startRun
} from '../../src/lib/server/domain/runs.ts';
import {
	expect,
	intoWorkStep,
	open,
	sidewaysScrollers,
	test,
	type SeededTicket
} from './fixtures.ts';
import { pageOverflowX } from './widths.ts';

const HUMAN: Actor = { kind: 'user' };

function newProfile(db: DatabaseSync, name = `Coder ${randomUUID().slice(0, 8)}`) {
	return createProfile(db, HUMAN, {
		name,
		executor: 'builtin',
		provider: 'openai-compatible',
		base_url: 'http://127.0.0.1:1',
		model: 'fake',
		pool: `words-${randomUUID().slice(0, 8)}`
	}).id;
}

/** A run that asked a question and paused, as the runner leaves it after request_human. */
function askingRun(db: DatabaseSync, ticket: SeededTicket) {
	intoWorkStep(db, ticket.id);
	const run = createRun(db, HUMAN, { ticketId: ticket.id, profileId: newProfile(db) }).id;
	startRun(db, HUMAN, run);
	const { id } = requestHuman(db, { kind: 'agent', runId: run }, ticket.id, {
		question: 'Which colour?',
		options: [{ label: 'Blue' }, { label: 'Green' }]
	});
	return id;
}

function runAwaitingPermission(db: DatabaseSync, ticket: SeededTicket) {
	intoWorkStep(db, ticket.id);
	const run = createRun(db, HUMAN, { ticketId: ticket.id, profileId: newProfile(db) }).id;
	startRun(db, HUMAN, run);
	setRunState(db, { kind: 'system' }, run, 'waiting_approval');
}

/** A queued run that the pause keeps from being claimed. */
function queuedRun(db: DatabaseSync, ticket: SeededTicket) {
	pauseRuns(db, HUMAN);
	intoWorkStep(db, ticket.id);
	createRun(db, HUMAN, { ticketId: ticket.id, profileId: newProfile(db) });
}

/** Everything a person reads or hears on the page: the rendered text and the names and hints of elements. */
const wordsOn = (page: Page) =>
	page.evaluate(() => {
		const spoken = [...document.body.querySelectorAll('*')].flatMap((element) =>
			['aria-label', 'title', 'placeholder', 'alt'].map((name) => element.getAttribute(name) ?? '')
		);
		return [document.title, document.body.innerText, ...spoken].join('\n');
	});

async function expectEverydayWords(page: Page, rules: Banned[], where: string) {
	const lines = (await wordsOn(page)).split('\n').map((line) => line.trim());
	const found = lines.flatMap((line) =>
		rules.filter(({ pattern }) => pattern.test(line)).map(({ word }) => `${word} in "${line}"`)
	);
	expect(found, `replaced words in ${where}`).toEqual([]);
}

async function command(page: Page, typed: string) {
	await page.keyboard.press(':');
	await page.keyboard.type(typed);
}

test.afterEach(async ({ page }) => {
	await page.request.delete('/api/halt');
});

const LANGUAGES = [
	{ locale: 'de-DE', rules: GERMAN, flow: 'Ablauf zeigen', stopTitle: 'Alles stoppen?' },
	{ locale: 'en-US', rules: ENGLISH, flow: 'Show flow', stopTitle: 'Stop everything?' }
];

for (const language of LANGUAGES) {
	test.describe(`in ${language.locale}`, () => {
		test.use({ locale: language.locale });

		test('head, places, ticket, dialogs, key overview and palette use none of the replaced words', async ({
			page,
			db,
			seedTicket
		}) => {
			const asking = seedTicket('Pick a colour');
			askingRun(db, asking);
			const queued = seedTicket('Sort the list');
			queuedRun(db, queued);
			const read = (where: string) => expectEverydayWords(page, language.rules, where);

			for (const path of ['/', '/activity', '/projects', asking.path, queued.path]) {
				await open(page, path);
				await read(path);
			}
			await open(page, '/board');
			await page.getByRole('button', { name: language.flow }).click();
			await read('the board with its flow');

			await page.keyboard.press('?');
			await expect(page.getByRole('dialog')).toBeVisible();
			await read('the key overview');
			await page.keyboard.press('Escape');

			await page.keyboard.press(':');
			await expect(page.getByRole('listbox')).toBeVisible();
			await read('the command palette');
			await page.keyboard.press('Escape');

			await command(page, 'stop');
			await page.keyboard.press('Enter');
			await expect(page.getByRole('dialog', { name: language.stopTitle })).toBeVisible();
			await read('the stop dialog');
		});
	});
}

test('a project created before the rename shows the new step names in board, flow and ticket', async ({
	page,
	db,
	seedTicket
}) => {
	const ticket = seedTicket('Old column names', 'Umsetzen');
	const projectId = board.ticket(db, ticket.id).project_id;
	for (const [step, name] of [
		['critique', 'Kritik'],
		['acceptance', 'Abnahme']
	]) {
		db.prepare('UPDATE columns SET name = ? WHERE project_id = ? AND step = ?').run(
			name,
			projectId,
			step
		);
	}
	for (const step of ['critique', 'acceptance']) {
		const column = board.columns(db, projectId).find((c) => c.step === step)!;
		board.moveTicket(db, HUMAN, ticket.id, column.id);
	}

	await open(page, '/board');
	await page.getByRole('button', { name: 'Ablauf zeigen' }).click();
	for (const name of ['Prüfen', 'Freigabe']) {
		await expect(page.getByRole('heading', { name: new RegExp(`^${name}`) })).toBeVisible();
	}
	await expectEverydayWords(page, GERMAN, 'the board of an old project');

	await open(page, ticket.path);
	await expect(page.locator('main')).toContainText('bereit für deine Freigabe');
	await expectEverydayWords(page, GERMAN, 'the ticket of an old project');
});

test('/takt redirects permanently to /activity with its query, and back does not loop', async ({
	page
}) => {
	for (const [from, to] of [
		['/takt', '/activity'],
		['/takt?x=1', '/activity?x=1']
	]) {
		const response = await page.request.get(from, { maxRedirects: 0 });
		expect([response.status(), response.headers().location], from).toEqual([308, to]);
	}

	await open(page, '/');
	await open(page, '/takt');
	await expect(page).toHaveURL('/activity');
	// a page restored from the back/forward cache fires no load event
	await page.goBack({ waitUntil: 'commit' });
	await expect(page).toHaveURL('/');
});

test('an answer sent from a tab opened before the rename still arrives', async ({
	page,
	db,
	seedTicket
}) => {
	const question = askingRun(db, seedTicket('Old tab'));
	await open(page, '/');

	const answered = await page.evaluate(async (id) => {
		const body = new FormData();
		body.set('question', String(id));
		body.set('option', '2');
		const headers = { 'x-sveltekit-action': 'true' };
		const response = await fetch('/takt?/answer', { method: 'POST', body, headers });
		return { path: new URL(response.url).pathname, result: (await response.json()).type };
	}, question);

	expect(answered).toEqual({ path: '/activity', result: 'success' });
	const stored = db.prepare('SELECT answer FROM questions WHERE id = ?').get(question);
	expect(stored).toEqual({ answer: JSON.stringify({ option: 2 }) });
});

test('g a and g t open the activity, and the key overview shows both', async ({ page }) => {
	for (const second of ['a', 't']) {
		await open(page, '/');
		await page.keyboard.press('g');
		await page.keyboard.press(second);
		await expect(page).toHaveURL('/activity');
	}
	await page.keyboard.press('?');
	const hint = page.getByRole('dialog').getByRole('listitem').filter({ hasText: 'Aktivität' });
	await expect(hint).toContainText([/g\s*a[\s\S]*\/[\s\S]*g\s*t/]);
});

const STARTS = [
	{ typed: 'starten', listed: ':starten' },
	{ typed: 'run', listed: ':starten' },
	{ typed: 'run Zweiter', listed: ':starten Zweiter' }
];

for (const { typed, listed } of STARTS) {
	test(`:${typed} starts a run, and the list shows ${listed}`, async ({ page, db, seedTicket }) => {
		pauseRuns(db, HUMAN);
		const suffix = randomUUID().slice(0, 8);
		newProfile(db, `Erster ${suffix}`);
		newProfile(db, `Zweiter ${suffix}`);
		const ticket = seedTicket(`Start by :${typed}`);
		intoWorkStep(db, ticket.id);
		await open(page, ticket.path);

		await command(page, typed);
		const chosen = page.getByRole('listbox').getByRole('option', { selected: true });
		await expect(chosen).toContainText(listed);
		await expect(page.getByRole('listbox')).not.toContainText(/:run\b/);
		await page.keyboard.press('Enter');

		await expect
			.poll(() => db.prepare('SELECT count(*) AS n FROM runs WHERE ticket_id = ?').get(ticket.id))
			.toEqual({ n: 1 });
	});
}

test.describe('in an English browser', () => {
	test.use({ locale: 'en-US' });

	test('the German start command the server’s hints name is found too', async ({
		page,
		db,
		seedTicket
	}) => {
		newProfile(db, `Only ${randomUUID().slice(0, 8)}`);
		const ticket = seedTicket('Start by the German word');
		intoWorkStep(db, ticket.id);
		await open(page, ticket.path);

		await command(page, 'starten');

		const chosen = page.getByRole('listbox').getByRole('option', { selected: true });
		await expect(chosen).toContainText(':start');
	});
});

test('the button to answer on a ticket names the key g a', async ({ page, db, seedTicket }) => {
	const ticket = seedTicket('Ask me here');
	askingRun(db, ticket);
	await open(page, ticket.path);

	const answer = page.getByRole('link', { name: 'Unter Aktivität beantworten' });

	await expect(answer).toContainText(/g\s*a/);
});

const DOUBLED_WORD = /(?<!\p{L})(\p{L}{4,})[ \t·]+\1(?!\p{L})/iu;

test('a queued run waits with its reason, a question waits for you, and no word stands twice', async ({
	page,
	db,
	seedTicket
}) => {
	askingRun(db, seedTicket('Ask me'));
	const queued = seedTicket('Stand in line');
	queuedRun(db, queued);
	runAwaitingPermission(db, seedTicket('Allow me'));

	await open(page, '/board');
	await page.getByRole('button', { name: 'Ablauf zeigen' }).click();
	const row = page.locator('[data-ticket]:not([inert])', { hasText: 'Stand in line' });
	await expect(row).toContainText('wartet ·');
	await expect(row).toContainText('Alle Durchläufe angehalten');
	await open(page, '/');
	await expect(page.locator('main')).toContainText('wartet auf dich');
	const status = page.getByRole('region', { name: 'status', exact: true });
	const line = status.getByRole('listitem').filter({ hasText: queued.ref });
	await expect(status.getByRole('heading', { name: 'als nächstes', exact: true })).toBeVisible();
	await expect(line).toContainText('Alle Durchläufe angehalten');
	await expect(line).not.toContainText(/wartet/i);
	await open(page, queued.path);
	const run = page
		.getByRole('navigation', { name: 'Durchläufe dieses Tickets' })
		.getByRole('listitem');
	await expect(run).toContainText('Alle Durchläufe angehalten');
	expect((await run.innerText()).match(/wartet/gi)).toHaveLength(1);

	for (const path of ['/', '/activity', '/board', queued.path]) {
		await open(page, path);
		const lines = (await page.locator('body').innerText()).split('\n');
		expect(
			lines.filter((line) => DOUBLED_WORD.test(line)),
			path
		).toEqual([]);
	}
});

const PHONE_LANGUAGES = [
	{ locale: 'de-DE', more: 'mehr', stopAll: 'alles stoppen' },
	{ locale: 'en-US', more: 'more', stopAll: 'stop everything' }
];

for (const language of PHONE_LANGUAGES) {
	test.describe(`at 375 px in ${language.locale}`, () => {
		test.use({ locale: language.locale, viewport: { width: 375, height: 667 } });

		test('every place fits, its title is whole and stop everything is within reach', async ({
			page
		}) => {
			for (const path of ['/', '/activity', '/board', '/projects', '/settings']) {
				await open(page, path);
				const title = page.locator('[data-title-row] [aria-current]');
				await expect
					.poll(async () => {
						const box = (await title.boundingBox())!;
						return box.x >= 0 && box.x + box.width <= 375;
					}, path)
					.toBe(true);
				expect(await pageOverflowX(page), path).toBeLessThanOrEqual(0);
				expect(await sidewaysScrollers(page), path).toEqual([]);
			}
			await page.getByRole('button', { name: language.more }).click();
			await expect(page.getByRole('menuitem', { name: language.stopAll })).toBeVisible();
		});
	});
}
