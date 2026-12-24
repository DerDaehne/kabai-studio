import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import * as board from '../../src/lib/server/domain/board.ts';
import type { Actor } from '../../src/lib/server/domain/core.ts';
import { createProfile, deleteProfile, setWorkspace } from '../../src/lib/server/domain/runs.ts';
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
		staff,
		cleanUp
	};
}

async function openFocusedBoard(page: Page, name: string) {
	await open(page, '/board');
	await page.getByRole('button', { name: new RegExp(name) }).click();
}

const selected = (page: Page) => page.locator('[data-ticket][aria-current="true"]:not([inert])');

test('the selected ticket says who s will put to work, and the toast adds who implements', async ({
	page,
	db
}) => {
	const project = staffedProject(db);
	project.staff({ model: project.cloud, coding: project.coder });
	try {
		await openFocusedBoard(page, project.name);
		await expect(selected(page)).toContainText(`Startet mit Wolke ${project.id} · online`);
		await expect(page.getByText(/^Startet mit /)).toHaveCount(1);
		await page.keyboard.press('g');
		await page.keyboard.press('g');
		await page.keyboard.press('j');
		await expect(selected(page)).toContainText(`Startet mit Coder ${project.id} · auf box`);
		await expect(page.getByText(/^Startet mit /)).toHaveCount(1);

		await page.keyboard.press('k');
		await page.keyboard.press('s');

		await expect(
			page.getByText(
				`${project.key}-1 gestartet. Es arbeitet Wolke ${project.id} · online. Umsetzen: Coder ${project.id} · auf box`
			)
		).toBeVisible();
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
			`Automatisch: Wolke ${project.id} · online`
		);
		await expect(page.locator('main .rk-btn--primary')).toHaveCount(1);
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
