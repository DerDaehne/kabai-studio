import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import * as board from '../../src/lib/server/domain/board.ts';
import type { Actor } from '../../src/lib/server/domain/core.ts';
import {
	createProfile,
	createRun,
	deleteProfile,
	setWorkspace,
	finishRun,
	startRun
} from '../../src/lib/server/domain/runs.ts';
import { requestHuman } from '../../src/lib/server/domain/questions.ts';
import { expect, open, test, waitForTransitionsEnd } from './fixtures.ts';
import { pageOverflowX } from './widths.ts';

const HUMAN: Actor = { kind: 'user' };

/**
 * A software project with a workspace on `box`, two tickets and one profile of each kind, all with unique names; the
 * clean-up takes the tickets and profiles away again, since other tests derive their defaults from what exists.
 */
function staffedProject(db: DatabaseSync) {
	const id = randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
	const project = board.createProject(db, HUMAN, { key: `S${id}`, name: `Besetzt ${id}` });
	setWorkspace(db, HUMAN, project.id, { machine: 'box', workspace: 'app' });
	const model = createProfile(db, HUMAN, {
		name: `Modell ${id}`,
		executor: 'builtin',
		provider: 'openai-compatible',
		base_url: 'http://127.0.0.1:1',
		model: 'none'
	});
	const cloud = createProfile(db, HUMAN, {
		name: `Wolke ${id}`,
		executor: 'builtin',
		provider: 'anthropic',
		model: 'none',
		pool: 'cloud'
	});
	const coder = createProfile(db, HUMAN, {
		name: `Coder ${id}`,
		executor: 'acp',
		agent: 'coder',
		pool: 'runner:box'
	});
	const tickets = ['Planen', 'Bauen'].map((title) =>
		board.createTicket(db, HUMAN, project.id, { title: `${title} ${id}` })
	);
	const implement = board.columns(db, project.id).find((c) => c.step === 'implement')!.id;
	board.moveTicket(db, HUMAN, tickets[1].id, implement);
	const staff = (values: { model?: number; coding?: number }) =>
		db
			.prepare('UPDATE projects SET model_profile_id = ?, coding_profile_id = ? WHERE id = ?')
			.run(values.model ?? null, values.coding ?? null, project.id);
	/** The profile of the ticket's newest run; undefined while it has none. */
	const startedBy = (ticketId: number) =>
		db
			.prepare('SELECT agent_profile_id AS id FROM runs WHERE ticket_id = ? ORDER BY id DESC')
			.get(ticketId)?.id;
	const cleanUp = () => {
		for (const ticket of tickets) board.deleteTicket(db, HUMAN, ticket.id);
		for (const profile of [model, cloud, coder]) deleteProfile(db, HUMAN, profile.id);
		db.prepare('UPDATE projects SET archived = 1 WHERE id = ?').run(project.id);
	};
	return {
		id,
		key: `S${id}`,
		name: `Besetzt ${id}`,
		projectId: project.id,
		model: model.id,
		cloud: cloud.id,
		coder: coder.id,
		tickets: tickets.map((ticket) => ticket.id),
		staff,
		startedBy,
		cleanUp
	};
}

/** From here on the page's time moves only with `page.clock.runFor`, so a press falls inside or after the hold for sure. */
async function freezeTime(page: Page) {
	await page.clock.pauseAt(Date.now() + 60_000);
}

/** The starts and give-backs the page sends from now on; an ignored press sends none. */
function sentStarts(page: Page) {
	const sent: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'POST' && /[?]\/(start|giveBack)$/.test(request.url()))
			sent.push(request.url());
	});
	return sent;
}

async function openFocusedBoard(page: Page, name: string) {
	await open(page, '/board');
	await page.getByRole('button', { name: new RegExp(name) }).click();
}

const selected = (page: Page) => page.locator('[data-ticket][aria-current="true"]:not([inert])');
const row = (page: Page, ticketId: number) =>
	page.locator(`[data-ticket="${ticketId}"]:not([inert])`);

test('every row says who its start puts to work, and the toast repeats it', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.cloud, coding: project.coder });
	const [planning, building] = project.tickets;
	const thinking = `Startet mit Wolke ${project.id} · online (api.anthropic.com). Umsetzen: Coder ${project.id} · auf box`;
	const implementing = `Startet mit Coder ${project.id} · auf box. Danach: Wolke ${project.id} · online (api.anthropic.com)`;
	try {
		await openFocusedBoard(page, project.name);
		await expect(row(page, planning)).toContainText(thinking);
		await expect(row(page, building)).toContainText(implementing);
		await expect(row(page, building)).toHaveAccessibleDescription(implementing);
		await expect(
			row(page, building).getByRole('button', { name: /^Starten/ })
		).toHaveAccessibleDescription(implementing);
		await expect(selected(page)).toHaveAttribute('data-ticket', String(planning));

		await page.keyboard.press('s');

		await expect(
			page.getByText(
				`${project.key}-1 gestartet. Es arbeitet Wolke ${project.id} · online (api.anthropic.com). Umsetzen: Coder ${project.id} · auf box`
			)
		).toBeVisible();
	} finally {
		project.cleanUp();
	}
});

test.describe('on a touch phone', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 800 } });

	test('a row that is not selected shows who starts before its button is tapped', async ({
		page,
		db
	}) => {
		const project = staffedProject(db);
		project.staff({ model: project.cloud, coding: project.coder });
		const [, building] = project.tickets;
		try {
			await openFocusedBoard(page, project.name);
			await expect(row(page, building)).not.toHaveAttribute('aria-current', 'true');
			await expect(row(page, building).getByText(`Coder ${project.id}`)).toBeVisible();
			await expect(
				row(page, building).getByText(`Wolke ${project.id} · online (api.anthropic.com)`)
			).toBeVisible();

			await row(page, building)
				.getByRole('button', { name: /^Starten/ })
				.tap();

			await expect.poll(() => project.startedBy(building)).toBe(project.coder);
		} finally {
			project.cleanUp();
		}
	});
});

test('s on a board that is out of date starts nothing and names who would work now', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [planning] = project.tickets;
	try {
		await openFocusedBoard(page, project.name);
		await expect(row(page, planning)).toContainText(`Startet mit Modell ${project.id} · lokal`);
		// saving the staffing sends no live event, so the open board keeps what it showed
		project.staff({ model: project.cloud });

		await page.keyboard.press('s');

		await expect(row(page, planning).getByRole('alert')).toContainText(
			`Die Besetzung hat sich geändert. Nichts ist gestartet: Schau, wer jetzt arbeiten würde, und drück dann noch einmal. Startet mit Wolke ${project.id} · online (api.anthropic.com)`
		);
		expect(project.startedBy(planning)).toBeUndefined();

		await expect(async () => {
			await page.keyboard.press('s');
			expect(project.startedBy(planning)).toBe(project.cloud);
		}).toPass();
	} finally {
		project.cleanUp();
	}
});

test('giving back names who works in the form and the toast, and refuses a changed staffing', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [, building] = project.tickets;
	const { project_id } = db.prepare('SELECT project_id FROM tickets WHERE id = ?').get(building)!;
	const acceptance = board
		.columns(db, project_id as number)
		.find((c) => c.step === 'acceptance')!.id;
	db.prepare('UPDATE tickets SET column_id = ? WHERE id = ?').run(acceptance, building);
	const implementing = `Startet mit Coder ${project.id} · auf box. Danach: Modell ${project.id} · lokal`;
	try {
		await openFocusedBoard(page, project.name);
		await row(page, building)
			.getByRole('button', { name: /^Zurückgeben/ })
			.click();
		const comment = row(page, building).getByRole('textbox');
		await expect(comment).toHaveAccessibleDescription(implementing);
		project.staff({ model: project.cloud });

		await comment.fill('Spalte fehlt');
		await comment.press('Enter');

		const changed = implementing.replace(
			`Modell ${project.id} · lokal`,
			`Wolke ${project.id} · online (api.anthropic.com)`
		);
		await expect(comment).toHaveAccessibleDescription(changed);
		await expect(row(page, building).getByRole('alert')).toBeVisible();
		expect(project.startedBy(building)).toBeUndefined();

		await expect(async () => {
			if (await comment.isVisible()) await comment.press('Enter', { timeout: 1000 });
			expect(project.startedBy(building)).toBe(project.coder);
		}).toPass();

		await expect(
			page.getByText(
				`${project.key}-2 zurückgegeben, der nächste Durchlauf startet. Es arbeitet Coder ${project.id} · auf box. Danach: Wolke ${project.id} · online (api.anthropic.com)`
			)
		).toBeVisible();
		expect(project.startedBy(building)).toBe(project.coder);
	} finally {
		project.cleanUp();
	}
});

test('the ticket page says who starts and who goes on, also for a pick with a long name', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	const long = `Lokal ${project.id} mit einem wirklich sehr langen Namen für das große Sprachmodell`;
	const local = createProfile(db, HUMAN, {
		name: long,
		executor: 'builtin',
		provider: 'openai-compatible',
		base_url: 'http://127.0.0.1:1',
		model: 'none'
	}).id;
	project.staff({ model: project.cloud, coding: project.coder });
	try {
		await page.setViewportSize({ width: 375, height: 800 });
		await open(page, `/p/${project.key}/t/1`);
		await page.getByLabel('Agent-Profil').selectOption(String(local));

		const start = page.getByRole('button', { name: /^Starten/ });
		const plan = `Startet mit ${long} · lokal. Umsetzen: Coder ${project.id} · auf box. Danach: Wolke ${project.id} · online (api.anthropic.com). Die Auswahl gilt nur für diesen Durchlauf.`;
		await expect(page.getByText(plan)).toBeVisible();
		await expect(start).toHaveAccessibleDescription(plan);
		expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);
	} finally {
		project.cleanUp();
		deleteProfile(db, HUMAN, local);
	}
});

test('a ticket page that is out of date starts nothing and then names the new worker', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [planning] = project.tickets;
	try {
		await open(page, `/p/${project.key}/t/1`);
		project.staff({ model: project.cloud });

		await page.getByRole('button', { name: /^Starten/ }).click();

		await expect(page.getByRole('alert').filter({ hasText: 'Besetzung' })).toContainText(
			`Die Besetzung hat sich geändert. Nichts ist gestartet: Schau, wer jetzt arbeiten würde, und drück dann noch einmal. Startet mit Wolke ${project.id} · online (api.anthropic.com)`
		);
		await expect(page.getByLabel('Agent-Profil')).toHaveValue(String(project.cloud));
		await expect(page.getByText(/Die Auswahl gilt nur/)).toContainText(
			`Wolke ${project.id} · online (api.anthropic.com)`
		);
		expect(project.startedBy(planning)).toBeUndefined();
	} finally {
		project.cleanUp();
	}
});

test('a picked profile survives live events, until the run starts or the ticket changes', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.cloud });
	const [planning] = project.tickets;
	const select = page.getByLabel('Agent-Profil');
	const comment = async (body: string) => {
		const other = await page.context().newPage();
		await open(other, `/p/${project.key}/t/1`);
		await other.getByLabel('Kommentar').fill(body);
		await other.getByRole('button', { name: /^Schreiben/ }).click();
		await expect(page.getByText(body)).toBeAttached();
		await other.close();
	};
	try {
		await open(page, `/p/${project.key}/t/1`);
		await select.selectOption(String(project.model));
		await comment('Erster Hinweis');
		await expect(select).toHaveValue(String(project.model));

		// a link inside the app keeps the page's component; another ticket must not inherit the pick
		const follow = (number: number) =>
			page.evaluate((href) => {
				const link = document.body.appendChild(document.createElement('a'));
				link.href = href;
				link.click();
				link.remove();
			}, `/p/${project.key}/t/${number}`);
		await follow(2);
		await expect(page).toHaveURL(new RegExp(`/t/2$`));
		await expect(select).not.toHaveValue(String(project.model));
		await follow(1);
		await expect(page).toHaveURL(new RegExp(`/t/1$`));

		await select.selectOption(String(project.model));
		await page.getByRole('button', { name: /^Starten/ }).click();
		await expect.poll(() => project.startedBy(planning)).toBe(project.model);
		// while the run is there the form is gone; after its end it starts from the staffed profile again
		await expect(select).toHaveCount(0);
		await page.keyboard.press('x');
		await expect(page.getByRole('dialog', { name: /abbrechen/ })).toBeVisible();
		await page.keyboard.press('y');
		await expect(select).toHaveValue(String(project.cloud));
	} finally {
		project.cleanUp();
	}
});

test('right after a refusal, s and the start button start nothing until the new names have been read', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [planning] = project.tickets;
	const start = row(page, planning).getByRole('button', { name: /^Starten/ });
	try {
		await page.clock.install();
		await openFocusedBoard(page, project.name);
		await freezeTime(page);
		project.staff({ model: project.cloud });
		const sent = sentStarts(page);
		await page.keyboard.press('s');
		const refusal = row(page, planning).getByRole('alert');
		await expect(refusal).toContainText(`Wolke ${project.id} · online (api.anthropic.com)`);
		await expect(row(page, planning)).toBeFocused();

		for (const gap of [150, 150, 600]) {
			await page.clock.runFor(gap);
			await page.keyboard.press('s');
			await start.click();
		}

		await expect(start).toBeEnabled();
		await expect(refusal).toBeVisible();
		await page.clock.runFor(200);
		await start.click();
		await expect.poll(() => project.startedBy(planning)).toBe(project.cloud);
		expect(sent).toHaveLength(2);
	} finally {
		project.cleanUp();
	}
});

test('the hold after a refusal counts from the moment the new names are on the page', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [planning] = project.tickets;
	try {
		await page.clock.install();
		await openFocusedBoard(page, project.name);
		await freezeTime(page);
		let release = () => {};
		const released = new Promise<void>((resolve) => (release = resolve));
		let asked = false;
		await page.route('**/__data.json*', async (route) => {
			asked = true;
			await released;
			await route.continue();
		});
		project.staff({ model: project.cloud });
		const sent = sentStarts(page);
		await page.keyboard.press('s');
		await expect.poll(() => asked).toBe(true);
		await page.clock.runFor(5000);
		release();
		await expect(row(page, planning).getByRole('alert')).toBeVisible();

		await page.keyboard.press('s');

		await page.clock.runFor(1100);
		await page.keyboard.press('s');
		await expect.poll(() => project.startedBy(planning)).toBe(project.cloud);
		expect(sent).toHaveLength(2);
	} finally {
		project.cleanUp();
	}
});

test('right after a refusal, Enter and the button give nothing back', async ({ page, db }) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [, building] = project.tickets;
	const acceptance = board.columns(db, project.projectId).find((c) => c.step === 'acceptance')!.id;
	db.prepare('UPDATE tickets SET column_id = ? WHERE id = ?').run(acceptance, building);
	try {
		await page.clock.install();
		await openFocusedBoard(page, project.name);
		await freezeTime(page);
		await row(page, building)
			.getByRole('button', { name: /^Zurückgeben/ })
			.click();
		const comment = row(page, building).getByRole('textbox');
		await comment.fill('Spalte fehlt');
		project.staff({ model: project.cloud });
		const sent = sentStarts(page);
		await comment.press('Enter');
		await expect(row(page, building).getByRole('alert')).toBeVisible();
		await expect(comment).toBeFocused();

		for (const gap of [150, 150, 600]) {
			await page.clock.runFor(gap);
			await comment.press('Enter');
			await row(page, building)
				.getByRole('button', { name: /^Zurückgeben/ })
				.last()
				.click();
		}

		await page.clock.runFor(200);
		await comment.press('Enter');
		await expect.poll(() => project.startedBy(building)).toBe(project.coder);
		expect(sent).toHaveLength(2);
	} finally {
		project.cleanUp();
	}
});

test('right after a refusal, the ticket page starts nothing by click, Enter or command', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [planning] = project.tickets;
	const start = page.getByRole('button', { name: /^Starten/ });
	try {
		await page.clock.install();
		await open(page, `/p/${project.key}/t/1`);
		await freezeTime(page);
		project.staff({ model: project.cloud });
		const sent = sentStarts(page);
		await start.focus();
		await page.keyboard.press('Enter');
		const refusal = page.getByRole('alert').filter({ hasText: 'Besetzung' });
		await expect(refusal).toBeVisible();
		await expect(start).toBeFocused();

		for (const gap of [150, 150, 600]) {
			await page.clock.runFor(gap);
			await page.keyboard.press('Enter');
			await start.click();
			await page.keyboard.press(':');
			await page.keyboard.type('starten');
			await page.keyboard.press('Enter');
		}

		await expect(start).toBeEnabled();
		await expect(refusal).toBeVisible();
		await page.clock.runFor(200);
		await start.click();
		await expect.poll(() => project.startedBy(planning)).toBe(project.cloud);
		expect(sent).toHaveLength(2);
	} finally {
		project.cleanUp();
	}
});

test('a refusal for another reason does not hold the next start', async ({ page, db }) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [, building] = project.tickets;
	// the question of a cancelled run stays open, so a start is refused while the button is still there
	const asked = createRun(db, HUMAN, { ticketId: building, profileId: project.model }).id;
	startRun(db, HUMAN, asked);
	requestHuman(db, { kind: 'agent', runId: asked }, building, { question: 'Ja?' });
	finishRun(db, HUMAN, asked, { state: 'cancelled' });
	try {
		await page.clock.install();
		await open(page, `/p/${project.key}/t/2`);
		await freezeTime(page);
		const sent = sentStarts(page);
		const start = page.getByRole('button', { name: /^Starten/ });

		await start.click();
		await expect(page.getByRole('alert').filter({ hasText: 'offene Frage' })).toBeVisible();
		await start.click();

		await expect.poll(() => sent.length).toBe(2);
	} finally {
		project.cleanUp();
	}
});

test('a held key starts once on the board, and a released one does not block the next start', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [planning, building] = project.tickets;
	try {
		await openFocusedBoard(page, project.name);
		const sent = sentStarts(page);

		await page.keyboard.down('s');
		await page.keyboard.down('s');
		await page.keyboard.up('s');
		await expect.poll(() => project.startedBy(planning)).toBe(project.model);
		expect(sent).toHaveLength(1);

		await row(page, building)
			.getByRole('button', { name: /^Starten/ })
			.dispatchEvent('click');
		await expect.poll(() => project.startedBy(building)).toBe(project.coder);
	} finally {
		project.cleanUp();
	}
});

test('a pointer ends a key repeat whose release got lost', async ({ page, db }) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [, building] = project.tickets;
	try {
		await openFocusedBoard(page, project.name);
		await page.keyboard.down('x');
		await page.keyboard.down('x');

		await row(page, building)
			.getByRole('button', { name: /^Starten/ })
			.click();

		await expect.poll(() => project.startedBy(building)).toBe(project.coder);
	} finally {
		project.cleanUp();
	}
});

test('a held Enter gives nothing back and starts once on the ticket page', async ({ page, db }) => {
	const project = staffedProject(db);
	project.staff({ model: project.model });
	const [planning, building] = project.tickets;
	const acceptance = board.columns(db, project.projectId).find((c) => c.step === 'acceptance')!.id;
	db.prepare('UPDATE tickets SET column_id = ? WHERE id = ?').run(acceptance, building);
	try {
		await openFocusedBoard(page, project.name);
		const sent = sentStarts(page);
		await row(page, building)
			.getByRole('button', { name: /^Zurückgeben/ })
			.focus();
		await page.keyboard.down('Enter');
		await expect(row(page, building).getByRole('textbox')).toBeFocused();
		await page.keyboard.down('Enter');
		await page.keyboard.up('Enter');
		expect(sent).toHaveLength(0);

		await open(page, `/p/${project.key}/t/1`);
		await page.getByRole('button', { name: /^Starten/ }).focus();
		await page.keyboard.down('Enter');
		await page.keyboard.down('Enter');
		await page.keyboard.up('Enter');
		await expect.poll(() => project.startedBy(planning)).toBe(project.model);
		expect(sent).toHaveLength(1);
	} finally {
		project.cleanUp();
	}
});

test.describe('in English', () => {
	test.use({ locale: 'en-US' });

	test('the board and the toast name the worker and its place', async ({ page, db }) => {
		const project = staffedProject(db);
		project.staff({ model: project.model, coding: project.coder });
		try {
			await openFocusedBoard(page, project.name);
			await expect(selected(page)).toContainText(`Starts with Modell ${project.id} · local`);

			await page.keyboard.press('s');

			await expect(
				page.getByText(
					`${project.key}-1 started. Working: Modell ${project.id} · local. Implementing: Coder ${project.id} · on box`
				)
			).toBeVisible();
		} finally {
			project.cleanUp();
		}
	});
});

test('who works is chosen on the project page with the keyboard and stays after a reload', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({});
	try {
		await open(page, `/p/${project.key}`);
		const model = page.getByLabel('Modell-Profil');
		await expect(model.locator('option:checked')).toHaveText(/^Automatisch: /);
		await model.focus();
		await page.keyboard.type(`Wolke ${project.id}`);
		await page.getByLabel('Coding-Agent').focus();
		await page.keyboard.type(`Coder ${project.id}`);
		await page.getByRole('button', { name: 'Besetzung speichern' }).focus();
		await page.keyboard.press('Enter');
		await expect(page.getByText('Besetzung gespeichert.')).toBeVisible();

		await page.reload();

		await expect(model).toHaveValue(String(project.cloud));
		await expect(page.getByLabel('Coding-Agent')).toHaveValue(String(project.coder));
		await expect(page.getByLabel('Prüf-Profil')).toHaveValue('');
		await expect(page.getByLabel('Prüf-Profil').locator('option:checked')).toHaveText(
			`Automatisch: Wolke ${project.id} · online (api.anthropic.com)`
		);
		await expect(page.locator('main .rk-btn--primary')).toHaveCount(1);
	} finally {
		project.cleanUp();
	}
});

test('an unsaved staffing choice survives saving the workspace and ends with saving it', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({});
	try {
		await open(page, `/p/${project.key}`);
		const model = page.getByLabel('Modell-Profil');
		await model.selectOption(String(project.cloud));
		await expect(model).toHaveAccessibleDescription(
			new RegExp(`Arbeitet: Wolke ${project.id} · online \\(api\\.anthropic\\.com\\)$`)
		);

		const saved = page.waitForResponse((response) => response.url().includes('setWorkspace'));
		await page.getByRole('button', { name: 'Workspace speichern' }).click();
		await saved;
		await expect(model).toHaveValue(String(project.cloud));

		await page.getByRole('button', { name: 'Besetzung speichern' }).click();
		await expect(page.getByText('Besetzung gespeichert.')).toBeVisible();
		project.staff({ model: project.model });
		await page.getByRole('button', { name: 'Workspace speichern' }).click();
		await expect(model).toHaveValue(String(project.model));
	} finally {
		project.cleanUp();
	}
});

test('the project page is accessible and fits at a phone and a desktop width, light and dark', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	try {
		await open(page, `/p/${project.key}`);
		for (const viewport of [
			{ width: 375, height: 800 },
			{ width: 1440, height: 900 }
		]) {
			await page.setViewportSize(viewport);
			for (const theme of ['light', 'dark']) {
				await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
				await waitForTransitionsEnd(page);
				const { violations } = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa'])
					.analyze();
				expect(violations, `${theme}, ${viewport.width}`).toEqual([]);
				expect(await pageOverflowX(page)).toBeLessThanOrEqual(0);
			}
		}
	} finally {
		project.cleanUp();
	}
});
