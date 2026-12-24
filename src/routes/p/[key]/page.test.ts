import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from 'svelte/server';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db.ts';
import * as board from '#lib/server/domain/board.ts';
import { createProfile, deleteProfile } from '#lib/server/domain/runs.ts';
import { setStaffing } from '#lib/server/domain/staffing.ts';
import { ROLES, VARIANTS } from '#lib/server/domain/variants.ts';
import { actions, load, type ProjectPage } from './+page.server';
import Page from './+page.svelte';
import { translate } from '#lib/i18n/index.ts';

const state = vi.hoisted(() => ({ page: { data: { locale: 'de' } } }));
vi.mock('$app/state', () => state);
const machines = vi.hoisted(() => new Map<string, { agents: string[]; workspaces: string[] }>());
vi.mock('#lib/server/runner-channel.ts', () => ({
	runnerChannel: () => ({ connected: () => machines })
}));

const dir = mkdtempSync(join(tmpdir(), 'studio-project-route-'));
process.env.STUDIO_DATA_DIR = dir;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

board.createProject(db(), { kind: 'user' }, { key: 'STU', name: 'Studio' });
board.createProject(db(), { kind: 'user' }, { key: 'WIS', name: 'Wissen' }, 'knowledge');

const loaded = (key: string) =>
	load({ params: { key }, depends: () => {} } as never) as ProjectPage;

async function createTicket(title: string) {
	const body = new FormData();
	body.set('title', title);
	const request = new Request('http://localhost/p/STU', { method: 'POST', body });
	try {
		return await actions.createTicket({ request, params: { key: 'STU' } } as never);
	} catch (thrown) {
		return thrown; // a redirect
	}
}

const html = (data: ProjectPage, form: unknown = null) =>
	render(Page as never, { props: { data, form } as never }).body.replace(/<!--[\s\S]*?-->/g, '');
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the project page', () => {
	it('loads name, key, variant and the steps of that variant in board order', () => {
		expect(loaded('STU')).toMatchObject({
			project: { code: 'STU', name: 'Studio' },
			variant: 'software',
			steps: VARIANTS.software
		});
		expect(loaded('WIS')).toMatchObject({ variant: 'knowledge', steps: VARIANTS.knowledge });
	});

	it('404s with a message for a key no project has', () => {
		expect(() => loaded('NOPE')).toThrow(
			expect.objectContaining({
				status: 404,
				body: { status: 404, message: 'Ein Projekt NOPE gibt es nicht.' }
			})
		);
	});

	it('shows name, key, the variant with its steps in order and a way to the first ticket', () => {
		const markup = html(loaded('STU'));
		expect(markup).toMatch(/<h1[^>]*>.*Studio<\/h1>/s);
		expect(text(markup)).toContain('STU');
		expect(text(markup)).toContain('Variante Software');
		expect(text(markup)).toContain('Backlog Präzisieren Planen Umsetzen Prüfen Freigabe Fertig');
		expect(markup).toMatch(/<label [^>]*>Titel<\/label>/);
		expect(markup).toMatch(/<button [^>]*type="submit"[^>]*>\s*Ticket anlegen<\/button>/);
		expect(markup).toMatch(/<a [^>]*href="\/projects"/);
	});

	it('names the variant and its steps in the language of the request', () => {
		state.page.data.locale = 'en';
		const shown = text(html(loaded('STU')));
		state.page.data.locale = 'de';
		expect(shown).toContain('The Software variant');
		expect(shown).toContain('Backlog Refine Plan Implement Review Approval Done');
	});

	it('shows the steps of the other variants and no role text of any step', () => {
		const knowledge = text(html(loaded('WIS')));
		expect(knowledge).toContain('Variante Wissen');
		expect(knowledge).toContain('Backlog Recherchieren Entwerfen Prüfen Freigabe Fertig');
		for (const role of Object.values(ROLES)) expect(knowledge).not.toContain(role.slice(0, 40));
		expect(knowledge).not.toContain('Do: ');
	});
});

describe('creating a ticket from the project page', () => {
	it('creates it in the first column and opens its Run-Akte', async () => {
		expect(await createTicket('Erstes Ticket')).toMatchObject({
			status: 303,
			location: '/p/STU/t/1'
		});
		const id = db().prepare("SELECT id FROM tickets WHERE title = 'Erstes Ticket'").get()!
			.id as number;
		expect(translate('de', `step.${board.ticket(db(), id).column_step}`)).toBe('Backlog');
	});

	it('refuses a blank title with the message and way out of the domain', async () => {
		expect(await createTicket('  ')).toMatchObject({
			status: 400,
			data: { message: expect.stringContaining('Ausweg: Gib einen Titel an') }
		});
	});
});

describe('the workspace of a project', () => {
	async function choose(workspace: string) {
		const body = new FormData();
		body.set('workspace', workspace);
		const request = new Request('http://localhost/p/STU', { method: 'POST', body });
		const event = { request, params: { key: 'STU' }, locals: { locale: 'de' } };
		return await actions.setWorkspace(event as never);
	}

	afterEach(() => {
		machines.clear();
		db().prepare('DELETE FROM runners').run();
	});

	it('exists for software projects only', () => {
		expect(loaded('WIS').workspace).toBeNull();
		expect(text(html(loaded('WIS')))).not.toContain('Workspace');
		expect(text(html(loaded('STU')))).toContain('Noch kein Rechner gekoppelt.');
	});

	it('takes an offered workspace or none, and keeps it while its machine is away', async () => {
		db()
			.prepare("INSERT INTO runners (name, credential_hash) VALUES ('box', ?)")
			.run('0'.repeat(64));
		machines.set('box', { agents: [], workspaces: ['app'] });
		expect(await choose('["box","app"]')).toBeUndefined();
		expect(loaded('STU').workspace!.selected).toBe('["box","app"]');

		machines.clear();
		const away = html(loaded('STU'));
		expect(text(away)).toContain('app auf box');
		expect(text(away)).toContain('„box“ ist nicht verbunden');

		expect(await choose('["box","other"]')).toMatchObject({
			status: 400,
			data: { workspaceError: 'Wähle einen der angebotenen Workspaces.' }
		});
		expect(await choose('')).toBeUndefined();
		expect(loaded('STU').workspace!.selected).toBe('');
	});
});

describe('the staffing of a project', () => {
	const field = (role: string) => loaded('STU').staffing.find((f) => f.role === role)!;
	const model = (name: string) =>
		createProfile(
			db(),
			{ kind: 'user' },
			{
				name,
				executor: 'builtin',
				provider: 'openai-compatible',
				model: 'm'
			}
		).id;
	const studio = () => loaded('STU').project;

	it('says that nobody can implement while there is no profile', () => {
		expect(field('coding')).toMatchObject({ idle: true, fallback: null, needsWorkspace: true });
		expect(text(html(loaded('STU')))).toContain(
			'Niemand: Leg ein Modell-Profil oder einen Coding-Agent an'
		);
	});

	it('lets the model implement and asks for a workspace before a coding agent', () => {
		const alpha = model('Alpha');
		try {
			expect(field('coding')).toMatchObject({ idle: false, fallback: null, needsWorkspace: true });
			expect(text(html(loaded('STU')))).toContain('Keiner: Das Modell-Profil setzt als Text um');
			expect(text(html(loaded('STU')))).toContain('braucht einen Workspace');
		} finally {
			deleteProfile(db(), { kind: 'user' }, alpha);
		}
	});

	it('names on the empty field the derived profile, not the chosen one', () => {
		const [alpha, zeta] = [model('Alpha'), model('Zeta')];
		try {
			const { id } = db().prepare('SELECT id FROM projects WHERE key = ?').get(studio().code) as {
				id: number;
			};
			setStaffing(db(), { kind: 'user' }, id, { model: zeta, coding: null, critique: null });

			expect(field('model')).toMatchObject({ selected: String(zeta), fallback: { name: 'Alpha' } });
		} finally {
			for (const profile of [alpha, zeta]) deleteProfile(db(), { kind: 'user' }, profile);
		}
	});
});
