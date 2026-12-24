// A real `kabai-studio runner start` with the fake coding agent in a real repository: the ticket then shows what the
// agent left on its branch, keeps showing it once the machine is gone, and approving merges nothing.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import * as board from '../../src/lib/server/domain/board.ts';
import {
	disconnectRunner,
	issuePairingCode,
	pairRunner
} from '../../src/lib/server/domain/runners.ts';
import { resultPayload } from '../../src/lib/server/domain/agent-result.ts';
import {
	appendEvent,
	createProfile,
	createRun,
	finishRun,
	setRunBranch,
	setWorkspace,
	startRun
} from '../../src/lib/server/domain/runs.ts';
import { expect, intoWorkStep, open, sidewaysScrollers, test } from './fixtures.ts';

const ROOT = new URL('../..', import.meta.url);
const FAKE_AGENT = fileURLToPath(
	new URL('../../src/lib/server/machine/fake-acp-agent.ts', import.meta.url)
);
const MACHINE = 'browser-suite-result-machine';
const SUBJECT = 'add <b>both</b> **files**';

type Machine = { home: string; repo: string; id: number; runner: ChildProcess };

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, {
		cwd,
		encoding: 'utf8',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
	}).trim();

function repository(home: string): string {
	const repo = join(home, 'workspace');
	mkdirSync(repo);
	git(repo, 'init', '-q', '-b', 'main');
	git(
		repo,
		'-c',
		'user.name=t',
		'-c',
		'user.email=t@example.invalid',
		'commit',
		'-qm',
		'start',
		'--allow-empty'
	);
	return repo;
}

function startMachine(db: DatabaseSync, baseURL: string): Machine {
	const home = mkdtempSync(join(tmpdir(), 'kabai-studio-agent-result-'));
	const configDir = join(home, '.config', 'kabai-studio');
	mkdirSync(configDir, { recursive: true });
	const repo = repository(home);
	const { id, credential } = pairRunner(db, { code: issuePairingCode().code, name: MACHINE });
	writeFileSync(
		join(configDir, 'runner-credential.json'),
		JSON.stringify({ studioOrigin: baseURL, name: MACHINE, credential }),
		{ mode: 0o600 }
	);
	writeFileSync(
		join(configDir, 'runner.json'),
		JSON.stringify({
			studioOrigin: baseURL,
			slots: 2,
			workspaces: { app: { path: repo, unattended: true } },
			agents: { fake: { command: process.execPath, args: [FAKE_AGENT] } }
		}),
		{ mode: 0o600 }
	);
	const runner = spawn(process.execPath, ['server.ts', 'runner', 'start'], {
		cwd: ROOT,
		env: {
			PATH: process.env.PATH,
			HOME: home,
			XDG_CONFIG_HOME: join(home, '.config'),
			XDG_DATA_HOME: join(home, 'data')
		},
		stdio: 'ignore'
	});
	return { home, repo, id, runner };
}

function stopMachine(db: DatabaseSync, machine: Machine) {
	machine.runner.kill('SIGKILL');
	disconnectRunner(db, machine.id);
	rmSync(machine.home, { recursive: true, force: true });
	db.prepare('UPDATE projects SET machine = NULL, workspace = NULL').run();
}

/** A ticket whose description is the fake agent's script, run by it. */
function runScript(db: DatabaseSync, ticketId: number, script: string[]) {
	const human = { kind: 'user' } as const;
	intoWorkStep(db, ticketId);
	board.updateTicket(db, human, ticketId, { description: script.join('\n') });
	setWorkspace(db, human, Number(process.env.STUDIO_BROWSER_PROJECT_ID), {
		machine: MACHINE,
		workspace: 'app'
	});
	const profile = createProfile(db, human, {
		name: `Fake coder ${ticketId} ${performance.now()}`,
		executor: 'acp',
		agent: 'fake',
		pool: `runner:${MACHINE}`
	});
	return createRun(db, human, { ticketId, profileId: profile.id }).id;
}

const stateOf = (db: DatabaseSync, run: number) =>
	db.prepare('SELECT state FROM runs WHERE id = ?').get(run)!.state;

test('the ticket shows what a coding agent committed, also once its machine is gone, and approving merges nothing', async ({
	page,
	context,
	db,
	baseURL,
	seedTicket
}) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	const machine = startMachine(db, baseURL!);
	try {
		const title = `Result of a coding agent ${Date.now()}`;
		const ticket = seedTicket(title);
		const run = runScript(db, ticket.id, [
			'write first.txt one',
			'write second.txt two',
			`commit ${SUBJECT}`
		]);
		const before = git(machine.repo, 'rev-parse', 'main');
		await open(page, `${ticket.path}?facet=akte`);

		const section = page.getByRole('region', { name: 'Ergebnis' });
		await expect(section).toContainText(`Branch studio/${ticket.ref} auf „${MACHINE}“`);
		await expect(section).toContainText('1 Commit');
		await expect(section).toContainText(SUBJECT);
		await expect(section.locator('b')).toHaveCount(0);
		await expect(section).toContainText('first.txt');
		await expect(section).toContainText('second.txt');
		await expect(section).toContainText('2 files changed');
		await expect(section).toContainText('Freigeben führt nichts zusammen');
		await expect(section).not.toContainText('nicht committet');

		await section.getByRole('button', { name: 'Befehl kopieren' }).click();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
			`git merge heads/studio/${ticket.ref}`
		);

		await expect.poll(() => stateOf(db, run)).toBe('succeeded');
		machine.runner.kill('SIGKILL');
		await page.reload();
		await expect(section).toContainText(SUBJECT);

		const acceptance = board
			.columns(db, Number(process.env.STUDIO_BROWSER_PROJECT_ID))
			.find((column) => column.step === 'acceptance')!;
		board.moveTicket(db, { kind: 'user' }, ticket.id, acceptance.id);
		await open(page, '/board');
		const row = page.locator('[data-ticket]:not([inert])', { hasText: title });
		await row.getByRole('button', { name: /^Freigeben/ }).click();
		await expect.poll(() => board.ticket(db, ticket.id).column_step).toBe('done');
		expect(git(machine.repo, 'rev-parse', 'main')).toBe(before);

		await page.setViewportSize({ width: 390, height: 900 });
		expect(await sidewaysScrollers(page)).toEqual([]);
	} finally {
		stopMachine(db, machine);
	}
});

test('the ticket says what is not committed and that there is nothing to merge', async ({
	page,
	db,
	baseURL,
	seedTicket
}) => {
	const machine = startMachine(db, baseURL!);
	try {
		const ticket = seedTicket('Uncommitted result');
		const run = runScript(db, ticket.id, ['write draft.txt unfinished']);
		await open(page, `${ticket.path}?facet=akte`);

		const section = page.getByRole('region', { name: 'Ergebnis' });
		await expect(section).toContainText('1 Änderung ist nicht committet');
		await expect(section).toContainText('ein neuer Durchlauf setzt dort an');
		await expect(section).toContainText('keine Commits');
		await expect(section.getByRole('button', { name: 'Befehl kopieren' })).toHaveCount(0);
	} finally {
		stopMachine(db, machine);
	}
});

test('after a cancelled run the ticket says there is no result and where the work is', async ({
	page,
	db,
	baseURL,
	seedTicket
}) => {
	const machine = startMachine(db, baseURL!);
	try {
		const ticket = seedTicket('Cancelled run');
		const run = runScript(db, ticket.id, ['write draft.txt unfinished', 'hang']);
		await expect
			.poll(() => db.prepare('SELECT branch FROM runs WHERE id = ?').get(run)!.branch)
			.not.toBeNull();

		const cancel = await page.request.post(`${ticket.path}?/stop`, {
			headers: { origin: baseURL! },
			form: { runId: String(run) }
		});
		expect(cancel.ok()).toBe(true);
		await open(page, `${ticket.path}?facet=akte`);

		const section = page.getByRole('region', { name: 'Ergebnis' });
		await expect(section).toContainText(`Durchlauf ${run} endete ohne Ergebnis`);
		await expect(section).toContainText('Der Stand liegt im Worktree auf dem Rechner');
		await expect(section).not.toContainText('git merge');
	} finally {
		stopMachine(db, machine);
	}
});

test('the ticket stays readable when a machine reports one commit hash twice', async ({
	page,
	db,
	seedTicket
}) => {
	const ticket = seedTicket('Twice the same hash');
	const human = { kind: 'user' } as const;
	const system = { kind: 'system' } as const;
	intoWorkStep(db, ticket.id);
	const machine = pairRunner(db, { code: issuePairingCode().code, name: MACHINE });
	setWorkspace(db, human, Number(process.env.STUDIO_BROWSER_PROJECT_ID), {
		machine: MACHINE,
		workspace: 'app'
	});
	const profile = createProfile(db, human, {
		name: `Doubling coder ${performance.now()}`,
		executor: 'acp',
		agent: 'fake',
		pool: `runner:${MACHINE}`
	});
	const run = createRun(db, human, { ticketId: ticket.id, profileId: profile.id }).id;
	startRun(db, system, run);
	setRunBranch(db, run, `studio/${ticket.ref}`);
	const commit = (subject: string) => ({ hash: 'abc1234', subject });
	appendEvent(db, system, run, {
		type: 'log',
		key: 'result',
		payload: resultPayload(MACHINE, {
			branch: `studio/${ticket.ref}`,
			base: 'abc',
			commits: [commit('the first of two'), commit('the second of two')],
			commitTotal: 2,
			stat: [],
			fileTotal: 0,
			statSummary: '',
			uncommitted: 0
		})
	});
	finishRun(db, system, run, { state: 'succeeded' });
	disconnectRunner(db, machine.id);
	db.prepare('UPDATE projects SET machine = NULL, workspace = NULL').run();

	await open(page, `${ticket.path}?facet=akte`);

	const section = page.getByRole('region', { name: 'Ergebnis' });
	await expect(section).toContainText('the first of two');
	await expect(section).toContainText('the second of two');
});

/** A run without commits and one uncommitted change, then a newer one that ended without a result. */
function olderResult(db: DatabaseSync, ticket: { id: number; ref: string }) {
	const human = { kind: 'user' } as const;
	const system = { kind: 'system' } as const;
	intoWorkStep(db, ticket.id);
	const machine = pairRunner(db, { code: issuePairingCode().code, name: MACHINE });
	setWorkspace(db, human, Number(process.env.STUDIO_BROWSER_PROJECT_ID), {
		machine: MACHINE,
		workspace: 'app'
	});
	const profile = createProfile(db, human, {
		name: `Older coder ${performance.now()}`,
		executor: 'acp',
		agent: 'fake',
		pool: `runner:${MACHINE}`
	});
	const run = (result?: Parameters<typeof resultPayload>[1]) => {
		const { id } = createRun(db, human, { ticketId: ticket.id, profileId: profile.id });
		startRun(db, system, id);
		setRunBranch(db, id, `studio/${ticket.ref}`);
		if (result)
			appendEvent(db, system, id, {
				type: 'log',
				key: 'result',
				payload: resultPayload(MACHINE, result)
			});
		finishRun(db, system, id, { state: 'succeeded' });
		return id;
	};
	const older = run({
		branch: `studio/${ticket.ref}`,
		base: 'abc',
		commits: [],
		commitTotal: 0,
		stat: [],
		fileTotal: 0,
		statSummary: '',
		uncommitted: 1
	});
	run();
	disconnectRunner(db, machine.id);
	db.prepare('UPDATE projects SET machine = NULL, workspace = NULL').run();
	return older;
}

for (const { locale, name, older, noCommits, uncommitted, today } of [
	{
		locale: 'de-DE',
		name: 'Ergebnis',
		older: (run: number) => `Stand nach Durchlauf ${run}, nicht den heutigen`,
		noCommits: 'Damals hatte der Branch keine Commits',
		uncommitted: 'Damals war 1 Änderung nicht committet',
		today: 'Der Branch hat keine Commits'
	},
	{
		locale: 'en-US',
		name: 'Result',
		older: (run: number) => `state after run ${run}, not the current one`,
		noCommits: 'At that time the branch had no commits',
		uncommitted: 'At that time 1 change was not committed',
		today: 'No commits on the branch'
	}
]) {
	test.describe(`an older result in ${locale}`, () => {
		test.use({ locale });

		test('is shown as older and claims nothing about the branch today', async ({
			page,
			db,
			seedTicket
		}) => {
			const ticket = seedTicket(`Older result ${locale}`);
			const run = olderResult(db, ticket);

			await open(page, `${ticket.path}?facet=akte`);

			const section = page.getByRole('region', { name });
			await expect(section).toContainText(older(run));
			await expect(section).toContainText(noCommits);
			await expect(section).toContainText(uncommitted);
			await expect(section).not.toContainText(today);
		});
	});
}
