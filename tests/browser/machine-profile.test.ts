// A paired machine says hello to the server under test with the keys of its runner.json; the human then picks a coding
// agent and a workspace from them without typing a pool, command or path.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { issuePairingCode, pairRunner } from '../../src/lib/server/domain/runners.ts';
import { createProfile } from '../../src/lib/server/domain/runs.ts';
import { PROTOCOL_VERSION } from '../../src/lib/server/runner-protocol.ts';
import { expect, open, test, waitForTransitionsEnd } from './fixtures.ts';
import { PROJECT } from './global-setup.ts';

const MACHINE = 'browser-suite-agent-box';
const PROJECT_PAGE = `/p/${PROJECT.key}`;
const sockets: WebSocket[] = [];

const pair = (db: DatabaseSync) =>
	pairRunner(db, { code: issuePairingCode().code, name: MACHINE }).credential;

async function connect(baseURL: string, credential: string, keys: string[] = []) {
	const url = `${baseURL.replace('http', 'ws')}/runner`;
	const socket = new WebSocket(url, { headers: { authorization: `Bearer ${credential}` } });
	sockets.push(socket);
	await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
	const welcome = new Promise((resolve) => socket.once('message', resolve));
	socket.send(
		JSON.stringify({
			type: 'hello',
			protocol: PROTOCOL_VERSION,
			version: '1.0.0',
			slots: 1,
			agents: keys.includes('agent') ? ['opencode'] : [],
			workspaces: keys.includes('workspace') ? ['my-app'] : []
		})
	);
	await welcome;
	return socket;
}

const newAgentProfile = async (page: Page) => {
	await open(page, '/settings/profiles/new');
	await page.getByRole('radio', { name: 'Modell' }).focus();
	await page.keyboard.press('ArrowRight');
	await expect(page.getByRole('radio', { name: 'Coding-Agent' })).toBeChecked();
};

async function expectAccessible(page: Page) {
	for (const theme of ['light', 'dark']) {
		for (const width of [375, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
			await waitForTransitionsEnd(page);
			const { violations } = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa'])
				.analyze();
			expect(violations, `${page.url()} ${theme} ${width}`).toEqual([]);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(overflow, `${page.url()} scrolls sideways at ${width}`).toBe(0);
		}
	}
}

test.beforeEach(({ db }) => db.exec('DELETE FROM runners'));
test.afterEach(({ db }) => {
	for (const socket of sockets.splice(0)) socket.terminate();
	db.exec("DELETE FROM agent_profiles WHERE executor = 'acp' OR name = 'Model profile'");
	db.exec('DELETE FROM runners');
	db.exec('UPDATE projects SET machine = NULL, workspace = NULL');
});

test('without a connected machine both pages say what to do next', async ({
	page,
	db,
	baseURL
}) => {
	await newAgentProfile(page);
	await expect(page.getByText('Noch kein Rechner gekoppelt.')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Rechner verbinden' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Speichern' })).toHaveCount(0);
	await open(page, PROJECT_PAGE);
	await expect(page.getByText('Noch kein Rechner gekoppelt.')).toBeVisible();

	const credential = pair(db);
	await open(page, PROJECT_PAGE);
	await expect(page.getByText('Kein Rechner ist verbunden.')).toBeVisible();

	// the open page follows the machine
	await connect(baseURL!, credential);
	await expect(page.getByText('Kein verbundener Rechner bietet einen Workspace an.')).toBeVisible();
	await newAgentProfile(page);
	await expect(page.getByText('Kein verbundener Rechner bietet einen Agent an.')).toBeVisible();
	await expect(page.locator('pre')).toContainText('"unattended": true');
	await expectAccessible(page);
});

test('the price of a workspace is said in English and goes away with the choice', async ({
	browser,
	db,
	baseURL
}) => {
	await connect(baseURL!, pair(db), ['workspace']);
	const context = await browser.newContext({ locale: 'en-US', baseURL });
	const page = await context.newPage();
	const price = page.getByText(
		'Here the agent works with your rights. It runs commands and uses the network without asking for permission.'
	);
	await open(page, PROJECT_PAGE);
	const workspace = page.getByRole('combobox', { name: 'Workspace' });

	await workspace.selectOption({ label: `my-app on ${MACHINE}` });
	await expect(price).toBeVisible();
	await workspace.selectOption({ label: 'none' });

	await expect(price).toHaveCount(0);
	await context.close();
});

test('going back over the history to a coding agent profile shows its own form again', async ({
	page,
	db
}) => {
	pair(db);
	const coder = createProfile(
		db,
		{ kind: 'user' },
		{
			name: 'Coder',
			executor: 'acp',
			agent: 'opencode',
			pool: `runner:${MACHINE}`
		}
	);
	createProfile(
		db,
		{ kind: 'user' },
		{
			name: 'Model profile',
			executor: 'builtin',
			provider: 'anthropic',
			model: 'm',
			pool: 'cloud'
		}
	);
	await open(page, `/settings/profiles/${coder.id}`);
	await page.getByRole('link', { name: 'Agent-Profile' }).first().click();
	await page.getByRole('link', { name: 'Model profile' }).click();
	await expect(page.getByLabel('Provider')).toBeVisible();

	await page.evaluate(() => history.go(-2));
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Profil „Coder“');
	await expect(page.getByRole('combobox', { name: 'Agent' })).toBeVisible();
	await expect(page.getByLabel('Provider')).toHaveCount(0);
});

test('a coding agent profile and a workspace are chosen by keyboard and survive the machine leaving', async ({
	page,
	db,
	baseURL
}) => {
	const socket = await connect(baseURL!, pair(db), ['agent', 'workspace']);

	await newAgentProfile(page);
	const name = page.getByRole('textbox', { name: 'Name' });
	await name.focus();
	await page.keyboard.type('Coder');
	await page.keyboard.press('Tab');
	const agent = page.getByRole('combobox', { name: 'Agent' });
	await expect(agent).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expectAccessible(page);
	await page.getByRole('button', { name: 'Speichern' }).press('Enter');
	await expect(page).toHaveURL('/settings/profiles');
	await expect(page.getByText(`opencode auf ${MACHINE}`)).toBeVisible();

	await open(page, PROJECT_PAGE);
	const workspace = page.getByRole('combobox', { name: 'Workspace' });
	const price = page.getByText(
		'Hier arbeitet der Agent mit deinen Rechten. Er führt Befehle aus und nutzt das Netz, ohne um Erlaubnis zu fragen.'
	);
	await expect(price).toHaveCount(0);
	await workspace.focus();
	await page.keyboard.press('ArrowDown');
	// said before the choice is saved, so before a first run can start
	await expect(price).toBeVisible();
	// read out with the field, not only shown near it
	await expect(workspace).toHaveAccessibleDescription(await price.innerText());
	await page.getByRole('button', { name: 'Workspace speichern' }).press('Enter');
	await expect(page.getByText('Workspace gespeichert.')).toBeVisible();
	await expectAccessible(page);
	await open(page, PROJECT_PAGE);
	await expect(workspace.locator('option:checked')).toHaveText(`my-app auf ${MACHINE}`);

	socket.terminate();
	await expect(page.getByText(`„${MACHINE}“ ist nicht verbunden.`)).toBeVisible();
	await expect(price).toBeVisible();
	await expect(workspace.locator('option:checked')).toHaveText(`my-app auf ${MACHINE}`);
});
