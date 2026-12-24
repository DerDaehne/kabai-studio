import type { Locator, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import * as board from '../../src/lib/server/domain/board.ts';
import { issuePairingCode, pairRunner } from '../../src/lib/server/domain/runners.ts';
import { createRun, finishRun, startRun } from '../../src/lib/server/domain/runs.ts';
import {
	asked,
	expect,
	intoWorkStep,
	open,
	secondProject,
	test,
	type SeededTicket
} from './fixtures.ts';

/** One filled button leads a view, an open form or a dialog; every other button is its word. */

type Seeded = { question: SeededTicket; ready: SeededTicket; running: SeededTicket };

function runningRun(db: DatabaseSync, ticket: SeededTicket) {
	const { profile } = db.prepare('SELECT max(id) AS profile FROM agent_profiles').get() as {
		profile: number;
	};
	intoWorkStep(db, ticket.id);
	const run = createRun(db, { kind: 'user' }, { ticketId: ticket.id, profileId: profile }).id;
	startRun(db, { kind: 'user' }, run);
	return run;
}

/** Halted and not resumed yet: the state the ticket offers to resume. */
function haltedRun(db: DatabaseSync, ticket: SeededTicket) {
	const run = runningRun(db, ticket);
	finishRun(db, { kind: 'system' }, run, { state: 'paused' });
	db.prepare('UPDATE runs SET halted = 1 WHERE id = ?').run(run);
}

function moveIntoApproval(db: DatabaseSync, ticket: SeededTicket) {
	intoWorkStep(db, ticket.id);
	const approval = board
		.columns(db, board.ticket(db, ticket.id).project_id)
		.find((column) => column.phase === 'acceptance')!;
	board.moveTicket(db, { kind: 'user' }, ticket.id, approval.id);
}

const seeded = test.extend<{ views: Seeded }>({
	views: async ({ db, seedTicket }, use) => {
		const second = secondProject(db);
		const question = seedTicket('Answer me');
		asked(db, question, 'Now or later?', ['Now', 'Later', 'Never']);
		const ready = seedTicket('Ready to start');
		const running = seedTicket('At work');
		runningRun(db, running);
		await use({ question, ready, running });
		second.archive();
	}
});

/** The words of the buttons that stand on a fill; a pressed toggle shows a state, not an action. */
const filled = (scope: Page | Locator) =>
	scope
		.locator('.rk-btn:not([aria-pressed]):visible')
		.evaluateAll((buttons: HTMLElement[]) =>
			buttons
				.filter((button) => getComputedStyle(button).backgroundColor !== 'rgba(0, 0, 0, 0)')
				.map((button) => button.textContent!.replace(/\s+/g, ' ').trim())
		);

async function expectFilled(scope: Page | Locator, ...words: string[]) {
	await expect.poll(() => filled(scope)).toEqual(words);
}

const views: [string, (seeded: Seeded) => string, ...string[]][] = [
	['the overview', () => '/'],
	['the activity', () => '/activity'],
	['the board', () => '/board', 'Neues Ticket (o)'],
	['a ticket that waits for a run', (s) => s.ready.path, 'Starten (:starten)'],
	['a ticket with an open question', (s) => s.question.path, 'Unter Aktivität beantworten (g a)'],
	['a ticket with a running run', (s) => s.running.path],
	['the projects', () => '/projects', 'Projekt anlegen'],
	['a project', () => '/p/WEB', 'Ticket anlegen'],
	['the settings', () => '/settings'],
	['the profiles', () => '/settings/profiles', 'Neues Profil'],
	['a new profile', () => '/settings/profiles/new', 'Speichern'],
	['the runners', () => '/settings/runners', 'Rechner verbinden'],
	['the secrets', () => '/settings/secrets', 'Speichern']
];

for (const [what, pathOf, ...words] of views)
	seeded(`${what} fills ${words.join() || 'no button'}`, async ({ page, views: data }) => {
		await open(page, pathOf(data));
		await expect(page.getByRole('heading', { level: 1 })).toBeAttached();
		await expectFilled(page, ...words);
	});

/** A resting pointer tints a button like a fill. */
const click = async (page: Page, target: Locator) => {
	await target.click();
	await page.mouse.move(0, 0);
};

const newTicket = (page: Page) => click(page, page.getByRole('button', { name: /Neues Ticket/ }));
const rename = (page: Page) => page.keyboard.press('i');
const giveBack = (page: Page) =>
	click(page, page.getByRole('button', { name: /Zurückgeben/ }).first());

const openForms: [string, ((page: Page) => Promise<void>)[], string][] = [
	['a new ticket', [newTicket], 'Anlegen'],
	['renaming', [rename], 'Speichern'],
	['giving back', [giveBack], 'Zurückgeben'],
	['a new ticket beside renaming', [rename, newTicket], 'Anlegen'],
	['a new ticket beside giving back', [giveBack, newTicket], 'Anlegen'],
	['giving back beside renaming', [rename, giveBack], 'Zurückgeben']
];

for (const [what, steps, word] of openForms)
	seeded(`on the board, ${what} fills ${word} alone`, async ({ page, db, views: data }) => {
		moveIntoApproval(db, data.ready);
		await open(page, '/board');
		await page.locator(`[data-ticket="${data.ready.id}"]`).focus();
		for (const step of steps) await step(page);
		await expectFilled(page, word);
	});

seeded('a rename filtered off the board gives the fill back', async ({ page, views: data }) => {
	await open(page, '/board');
	await page.locator(`[data-ticket="${data.ready.id}"]`).focus();
	await rename(page);
	await expectFilled(page, 'Speichern');
	await click(page, page.getByRole('button', { name: /Zweitprojekt/ }));
	await expectFilled(page, 'Neues Ticket (o)');
});

test('an empty board fills only its own button', async ({ page, db }) => {
	const archived = db
		.prepare('UPDATE projects SET archived = 1 WHERE archived = 0 RETURNING id')
		.all()
		.map((row) => row.id as number);
	let empty: { id: number } | undefined;
	try {
		const key = `E${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
		empty = board.createProject(db, { kind: 'user' }, { key, name: key });
		await open(page, '/board');
		await expectFilled(page, 'Ticket anlegen');
	} finally {
		if (empty) db.prepare('UPDATE projects SET archived = 1 WHERE id = ?').run(empty.id);
		const restore = db.prepare('UPDATE projects SET archived = 0 WHERE id = ?');
		for (const id of archived) restore.run(id);
	}
});

test('storing a key inside a profile leaves the fill with the profile', async ({ page }) => {
	await open(page, '/settings/profiles/new');
	await page.getByText('Neuen Key verschlüsselt speichern').click();
	await expect(page.getByRole('button', { name: 'Speichern' })).toHaveCount(2);
	await expectFilled(page, 'Speichern');
	await expectFilled(page.locator('details'));
});

test('a refused new secret keeps what was typed into an open replace form', async ({
	page,
	db
}) => {
	db.exec('DELETE FROM secrets');
	await open(page, '/settings/secrets');
	const store = async () => {
		await page.getByLabel('Name').fill('taken-key');
		await page.getByLabel('Wert', { exact: true }).fill('placeholder');
		await page.getByRole('button', { name: 'Speichern' }).last().click();
	};
	await store();
	await page.getByRole('button', { name: 'Ersetzen' }).click();
	const replacement = page.getByLabel('Neuer Wert für taken-key');
	await replacement.fill('typed');
	await store();
	await expect(page.getByRole('alert').filter({ hasText: 'taken-key' })).toBeVisible();
	await expect(replacement).toHaveValue('typed');
	db.exec('DELETE FROM secrets');
});

test('replacing a secret moves the fill into the one open row', async ({ page, db }) => {
	db.exec('DELETE FROM secrets');
	await open(page, '/settings/secrets');
	for (const name of ['first-key', 'second-key']) {
		await page.getByLabel('Name').fill(name);
		await page.getByLabel('Wert', { exact: true }).fill('placeholder');
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByText(name, { exact: true })).toBeVisible();
	}
	const rows = page.getByRole('listitem');
	const newSecret = page.locator('form', { has: page.getByLabel('Name') });
	const replaceFirstListed = () =>
		click(page, page.getByRole('button', { name: 'Ersetzen' }).first());

	await replaceFirstListed();
	await expectFilled(rows, 'Speichern');
	await expectFilled(page, 'Speichern');
	await click(page, page.getByRole('button', { name: 'Abbrechen' }));
	await expectFilled(newSecret, 'Speichern');
	await expectFilled(page, 'Speichern');

	await replaceFirstListed();
	await replaceFirstListed();
	await expect(page.getByLabel('Neuer Wert für second-key')).toBeVisible();
	await expect(page.getByLabel('Neuer Wert für first-key')).toHaveCount(0);
	await expectFilled(rows, 'Speichern');
	await expectFilled(page, 'Speichern');
	db.exec('DELETE FROM secrets');
});

seeded('a ticket with a halted run fills no button', async ({ page, db, views: data }) => {
	haltedRun(db, data.ready);
	await open(page, data.ready.path);
	await expect(page.getByRole('button', { name: /^Starten/ })).toBeVisible();
	await expectFilled(page);
});

seeded(
	'without a profile, a ticket that waits for a run fills creating one',
	async ({ page, db, seedTicket }) => {
		db.exec('DELETE FROM agent_profiles');
		await open(page, seedTicket('No profile yet').path);
		await expectFilled(page, 'Agent-Profil anlegen');
	}
);

seeded(
	'without a profile, a ticket up for approval fills no button',
	async ({ page, db, views: data }) => {
		moveIntoApproval(db, data.ready);
		db.exec('DELETE FROM agent_profiles');
		await open(page, data.ready.path);
		await expect(page.getByRole('link', { name: 'Agent-Profil anlegen' })).toBeVisible();
		await expectFilled(page);
	}
);

test('a project with a workspace to choose keeps one filled button', async ({ page, db }) => {
	pairRunner(db, { code: issuePairingCode().code, name: 'main-action-box' });
	db.exec("UPDATE projects SET machine = 'main-action-box', workspace = 'site' WHERE key = 'WEB'");
	try {
		await open(page, '/p/WEB');
		await expect(page.getByRole('button', { name: 'Workspace speichern' })).toBeVisible();
		await expectFilled(page, 'Ticket anlegen');
	} finally {
		db.exec('UPDATE projects SET machine = NULL, workspace = NULL');
		db.exec("DELETE FROM runners WHERE name = 'main-action-box'");
	}
});

/** A dialog that can lose something starts on its filled safe answer. */
const lossDialogs: [string, (seeded: Seeded) => string, (page: Page) => Locator, string][] = [
	[
		'deleting a ticket',
		(s) => `${s.ready.path}?facet=akte`,
		(page) => page.getByRole('button', { name: 'Ticket löschen' }),
		'Abbrechen'
	],
	[
		'deleting a task',
		(s) => `${s.ready.path}?facet=akte`,
		(page) => page.getByRole('button', { name: 'Löschen', exact: true }),
		'Abbrechen'
	],
	[
		'deleting a profile',
		() => '/settings/profiles',
		(page) => page.getByRole('button', { name: 'Löschen' }).first(),
		'Abbrechen'
	],
	[
		'cancelling a run',
		(s) => s.running.path,
		(page) => page.getByRole('button', { name: 'Abbrechen' }).first(),
		'Weiterlaufen lassen'
	]
];

for (const [what, pathOf, opener, word] of lossDialogs)
	seeded(`the dialog for ${what} fills and focuses ${word}`, async ({ page, db, views: data }) => {
		board.addTask(db, { kind: 'user' }, data.ready.id, 'A task');
		await open(page, pathOf(data));
		await click(page, opener(page));
		const dialog = page.getByRole('dialog');
		await expectFilled(dialog, word);
		await expect(dialog.getByRole('button', { name: word })).toBeFocused();
	});

seeded('the dialog for connecting a machine fills copying the command', async ({ page }) => {
	await open(page, '/settings/runners');
	await click(page, page.getByRole('button', { name: 'Rechner verbinden' }));
	await expectFilled(page.getByRole('dialog'), 'Befehl kopieren');
});

seeded('a ticket up for approval fills no button', async ({ page, db, views: data }) => {
	moveIntoApproval(db, data.ready);
	await open(page, data.ready.path);
	await expectFilled(page);
});
