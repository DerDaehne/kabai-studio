import type { Locator, Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import * as board from '../../src/lib/server/domain/board.ts';
import { createRun, startRun } from '../../src/lib/server/domain/runs.ts';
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

const openForms: [string, (page: Page) => Promise<void>, string][] = [
	[
		'a new ticket on the board',
		(page) => page.getByRole('button', { name: /Neues Ticket/ }).click(),
		'Anlegen'
	]
];

for (const [what, start, word] of openForms)
	seeded(`the open form for ${what} takes the fill over`, async ({ page, views: _ }) => {
		await open(page, '/board');
		await start(page);
		await page.mouse.move(0, 0); // a resting pointer tints a button like a fill
		await expectFilled(page, word);
	});

const dialogs: [string, (seeded: Seeded) => string, string, string][] = [
	['deleting a ticket', (s) => `${s.ready.path}?facet=akte`, 'Ticket löschen', 'Abbrechen'],
	['cancelling a run', (s) => s.running.path, 'Abbrechen', 'Weiterlaufen lassen'],
	['connecting a machine', () => '/settings/runners', 'Rechner verbinden', 'Befehl kopieren']
];

for (const [what, pathOf, opener, word] of dialogs)
	seeded(`the dialog for ${what} fills ${word}`, async ({ page, views: data }) => {
		await open(page, pathOf(data));
		await page.getByRole('button', { name: opener }).first().click();
		await page.mouse.move(0, 0);
		await expectFilled(page.getByRole('dialog'), word);
	});

seeded('a ticket up for approval fills no button', async ({ page, db, views: data }) => {
	const { id } = data.ready;
	intoWorkStep(db, id);
	const approval = board
		.columns(db, board.ticket(db, id).project_id)
		.find((column) => column.phase === 'acceptance')!;
	board.moveTicket(db, { kind: 'user' }, id, approval.id);
	await open(page, data.ready.path);
	await expectFilled(page);
});
