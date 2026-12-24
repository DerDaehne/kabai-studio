import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { holdsUnannounced } from '../../src/lib/server/domain/announced.ts';
import * as board from '../../src/lib/server/domain/board.ts';
import { tx, type Actor } from '../../src/lib/server/domain/core.ts';
import { startTicket } from '../../src/lib/server/domain/intents.ts';
import {
	claimRun,
	createProfile,
	deleteProfile,
	updateProfile
} from '../../src/lib/server/domain/runs.ts';
import { expect, open, test } from './fixtures.ts';
import { pageOverflowX } from './widths.ts';

const HUMAN: Actor = { kind: 'user' };

/** A project of its own with one ticket in the backlog and two model profiles, all with unique names. */
function chainProject(db: DatabaseSync) {
	const id = randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
	const project = board.createProject(db, HUMAN, { key: `C${id}`, name: `Kette ${id}` });
	const profile = (name: string, pool: 'local' | 'cloud') =>
		createProfile(db, HUMAN, {
			name: `${name} ${id}`,
			executor: 'builtin',
			provider: pool === 'local' ? 'openai-compatible' : 'anthropic',
			base_url: pool === 'local' ? 'http://127.0.0.1:1' : null,
			model: 'none',
			pool
		}).id;
	const model = profile('Modell', 'local');
	const cloud = profile('Wolke', 'cloud');
	db.prepare('UPDATE projects SET model_profile_id = ? WHERE id = ?').run(model, project.id);
	const ticket = board.createTicket(db, HUMAN, project.id, { title: `Export ${id}` });
	const cleanUp = () => {
		board.deleteTicket(db, HUMAN, ticket.id);
		for (const profileId of [model, cloud]) deleteProfile(db, HUMAN, profileId);
		db.prepare('UPDATE projects SET archived = 1 WHERE id = ?').run(project.id);
	};
	return {
		id,
		key: `C${id}`,
		model,
		cloud,
		ticket: ticket.id,
		path: `/p/C${id}/t/${ticket.number}`,
		cleanUp
	};
}

/** Starts the ticket, moves its profile online before the run starts and claims, as the runner does. */
function heldTicket(db: DatabaseSync, project: ReturnType<typeof chainProject>) {
	tx(db, () => {
		startTicket(db, HUMAN, project.ticket, undefined, undefined, 'de');
		updateProfile(db, HUMAN, project.model, { provider: 'anthropic', pool: 'cloud' });
		const limits = { global: 99, pools: { local: 0, cloud: 99 } };
		claimRun(db, { kind: 'system' }, limits, new Date(), holdsUnannounced);
	});
}

async function saveStaffing(page: Page, key: string, profileId: number) {
	await open(page, `/p/${key}`);
	await page.getByLabel('Modell-Profil').selectOption(String(profileId));
	await page.getByRole('button', { name: 'Besetzung speichern' }).click();
}

test('a saved staffing shows on an open board and ticket page without a reload', async ({
	context,
	page,
	db
}) => {
	const project = chainProject(db);
	try {
		const boardPage = await context.newPage();
		await open(boardPage, '/board');
		await open(page, project.path);
		const row = boardPage.locator(`[data-ticket="${project.ticket}"]:not([inert])`);
		await expect(row).toContainText(`Modell ${project.id} · lokal`);
		await expect(page.getByRole('main')).toContainText(`Modell ${project.id} · lokal`);

		await saveStaffing(await context.newPage(), project.key, project.cloud);

		await expect(row).toContainText(`Wolke ${project.id} · online (api.anthropic.com)`);
		await expect(page.getByRole('main')).toContainText(
			`Wolke ${project.id} · online (api.anthropic.com)`
		);
	} finally {
		project.cleanUp();
	}
});

const questionFor = (project: ReturnType<typeof chainProject>) =>
	`Jetzt wäre Modell ${project.id} · online (api.anthropic.com) dran.`;

async function shoot(page: Page, name: string) {
	expect(await pageOverflowX(page)).toBe(0);
	const shots = process.env.STUDIO_SHOTS;
	if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
}

test('the question names who would work now and where, in two projects', async ({ page, db }) => {
	const projects = [chainProject(db), chainProject(db)];
	try {
		for (const project of projects) heldTicket(db, project);
		for (const width of [1440, 390]) {
			await page.setViewportSize({ width, height: 900 });
			await open(page, projects[0].path);
			await expect(page.getByRole('main')).toContainText(questionFor(projects[0]));
			await shoot(page, `ticket-${width}`);

			await open(page, '/activity');
			for (const project of projects)
				await expect(page.getByRole('main')).toContainText(questionFor(project));
			// the queue offers the answers of the question in focus
			await expect(
				page.getByRole('button', { name: /Ja, damit weitermachen/ }).first()
			).toBeVisible();
			await expect(page.getByRole('button', { name: /Nein, anhalten/ }).first()).toBeVisible();
			await shoot(page, `activity-${width}`);
		}
	} finally {
		for (const project of projects) project.cleanUp();
	}
});
