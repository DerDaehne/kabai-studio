// Every repository here is a temporary one with its own HOME and git configuration. Hooks, filters and the other
// planted programs only write a marker file.
import { execFileSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareWorktree, type WorktreeRequest } from './worktree.ts';

let sandbox: string;
let workspace: string;
let root: string;
let marker: string;

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commitFile(cwd: string, name: string, content: string): string {
	writeFileSync(join(cwd, name), content);
	git(cwd, 'add', '--', name);
	git(cwd, 'commit', '-qm', name);
	return git(cwd, 'rev-parse', 'HEAD');
}

function newRepository(path: string): string {
	mkdirSync(path, { recursive: true });
	git(path, 'init', '-q', '-b', 'main');
	commitFile(path, 'readme', 'hello\n');
	return path;
}

function markerScript(path: string): string {
	writeFileSync(path, `#!/bin/sh\necho ran >> '${marker}'\n`);
	chmodSync(path, 0o700);
	return path;
}

const prepare = (overrides: Partial<WorktreeRequest> = {}) =>
	prepareWorktree({
		workspaceKey: 'shop',
		workspacePath: workspace,
		ref: 'KS-12',
		root,
		...overrides
	});

const target = (ref = 'KS-12') => join(root, 'shop', ref);
const branchExists = (branch = 'studio/KS-12') => git(workspace, 'branch', '--list', branch) !== '';

beforeEach(() => {
	sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'studio-worktree-')));
	for (const name of Object.keys(process.env))
		if (name.startsWith('GIT_')) vi.stubEnv(name, undefined);
	vi.stubEnv('HOME', sandbox);
	vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
	vi.stubEnv('GIT_CONFIG_GLOBAL', join(sandbox, 'gitconfig'));
	writeFileSync(
		join(sandbox, 'gitconfig'),
		'[user]\n\tname = Test\n\temail = test@example.invalid\n'
	);
	marker = join(sandbox, 'marker');
	workspace = newRepository(join(sandbox, 'workspace'));
	root = join(sandbox, 'worktrees');
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(sandbox, { recursive: true, force: true });
});

describe('the worktree of a ticket', () => {
	it('is created on studio/<ref> by the first run and taken over with its uncommitted change', async () => {
		const first = await prepare();
		writeFileSync(join(first.path, 'draft'), 'unfinished\n');
		const second = await prepare();

		expect(first).toEqual({
			path: target(),
			branch: 'studio/KS-12',
			base: git(workspace, 'rev-parse', 'HEAD')
		});
		expect(second).toEqual(first);
		expect(git(first.path, 'branch', '--show-current')).toBe('studio/KS-12');
		expect(readFileSync(join(second.path, 'draft'), 'utf8')).toBe('unfinished\n');
	});

	it('lies in folders only the owner can enter', async () => {
		mkdirSync(join(root, 'shop'), { recursive: true, mode: 0o755 });
		const { path } = await prepare();

		for (const folder of [root, join(root, 'shop'), path])
			expect(statSync(folder).mode & 0o777).toBe(0o700);
	});

	it('is set up again for a ticket branch that has no worktree', async () => {
		git(workspace, 'switch', '-qc', 'studio/KS-12');
		const tip = commitFile(workspace, 'earlier', 'run\n');
		git(workspace, 'switch', '-q', 'main');

		const { path } = await prepare();

		expect(git(path, 'rev-parse', 'HEAD')).toBe(tip);
	});

	it('is set up again on its branch after the user deleted the folder', async () => {
		const { path } = await prepare();
		const tip = commitFile(path, 'work', 'ticket\n');
		rmSync(path, { recursive: true });

		expect(git((await prepare()).path, 'rev-parse', 'HEAD')).toBe(tip);
	});

	it('leaves the branch, index and files of the user as they were', async () => {
		writeFileSync(join(workspace, 'staged'), 'staged\n');
		git(workspace, 'add', 'staged');
		writeFileSync(join(workspace, 'readme'), 'edited\n');
		writeFileSync(join(workspace, 'untracked'), 'new\n');
		const state = () => [
			git(workspace, 'branch', '--show-current'),
			git(workspace, 'rev-parse', 'HEAD'),
			git(workspace, 'status', '--porcelain'),
			git(workspace, 'ls-files', '--stage'),
			readFileSync(join(workspace, 'readme'), 'utf8')
		];
		const before = state();

		await prepare();

		expect(state()).toEqual(before);
	});

	it('keeps the fork point as base when the workspace has moved on', async () => {
		const forkPoint = git(workspace, 'rev-parse', 'HEAD');
		const { path } = await prepare();
		commitFile(path, 'work', 'ticket\n');
		commitFile(workspace, 'other', 'user\n');

		expect((await prepare()).base).toBe(forkPoint);
	});

	it('has the branch tip as base once the workspace has merged the branch', async () => {
		const { path } = await prepare();
		const tip = commitFile(path, 'work', 'ticket\n');
		git(workspace, 'merge', '-q', '--no-ff', '-m', 'merge', 'studio/KS-12');

		expect((await prepare()).base).toBe(tip);
	});

	it('still serves the next ticket of a repository after one was refused', async () => {
		mkdirSync(target(), { recursive: true });
		await expect(prepare()).rejects.toMatchObject({ code: 'worktree_conflict' });

		await expect(prepare({ ref: 'KS-13' })).resolves.toMatchObject({ path: target('KS-13') });
	});

	it('is taken over when the workspace and the root are reached through symlinks', async () => {
		mkdirSync(root);
		symlinkSync(workspace, join(sandbox, 'workspace-link'));
		symlinkSync(root, join(sandbox, 'root-link'));
		const linked = {
			workspacePath: join(sandbox, 'workspace-link'),
			root: join(sandbox, 'root-link')
		};
		const first = await prepare(linked);

		expect(await prepare(linked)).toEqual(first);
	});

	it('is taken over when the .git folder of the workspace is a symlink', async () => {
		renameSync(join(workspace, '.git'), join(sandbox, 'git-folder'));
		symlinkSync(join(sandbox, 'git-folder'), join(workspace, '.git'));
		const first = await prepare();

		expect(await prepare()).toEqual(first);
	});

	it('is created once when two runs of a ticket ask at the same time', async () => {
		const [first, second] = await Promise.all([prepare(), prepare()]);

		expect(second).toEqual(first);
	});

	it('is created for each of several tickets asking at the same time', async () => {
		const refs = ['KS-1', 'KS-2', 'KS-3', 'KS-4'];
		const made = await Promise.all(refs.map((ref) => prepare({ ref })));

		expect(made.map((worktree) => worktree.path)).toEqual(refs.map(target));
	});

	it.each(['with space', '\u00fcml\u00e4ut', '-leading-dash'])(
		'works for a workspace and a root in a folder named "%s"',
		async (name) => {
			const workspacePath = newRepository(join(sandbox, name, name));
			const made = await prepare({ workspacePath, root: join(sandbox, name, 'trees') });

			expect(git(made.path, 'branch', '--show-current')).toBe('studio/KS-12');
		}
	);

	it('works for a workspace that is itself a linked worktree', async () => {
		const linked = join(sandbox, 'linked');
		git(workspace, 'worktree', 'add', '-q', '-b', 'side', linked);
		const tip = commitFile(linked, 'side', 'side\n');

		const made = await prepare({ workspacePath: linked });

		expect(made.base).toBe(tip);
		expect((await prepare({ workspacePath: linked })).path).toBe(made.path);
	});

	it('starts from a detached HEAD', async () => {
		git(workspace, 'switch', '-q', '--detach');
		const tip = commitFile(workspace, 'detached', 'commit\n');

		expect((await prepare()).base).toBe(tip);
	});
});

describe('refusing names', () => {
	it.each([
		['ref', ''],
		['ref', 'ks-12'],
		['ref', 'KS-0'],
		['ref', 'KS-12/..'],
		['ref', '..'],
		['ref', '-KS-12'],
		['ref', 'KS 12'],
		['ref', 'KS-12\n'],
		['workspaceKey', ''],
		['workspaceKey', '..'],
		['workspaceKey', 'a..b'],
		['workspaceKey', 'a/b'],
		['workspaceKey', '-shop'],
		['workspaceKey', 'my shop'],
		['workspaceKey', 'shop\n']
	])('rejects the %s %j before git runs', async (field, value) => {
		const bin = join(sandbox, 'bin');
		mkdirSync(bin);
		markerScript(join(bin, 'git'));
		vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`);
		const code = field === 'ref' ? 'invalid_ticket_ref' : 'invalid_workspace_key';

		await expect(prepare({ [field]: value })).rejects.toMatchObject({ code });
		expect(existsSync(marker)).toBe(false);
	});
});

describe('refusing a workspace', () => {
	it.each([
		['a plain folder', () => join(sandbox, 'plain')],
		['a folder that is missing', () => join(sandbox, 'missing')],
		['a subfolder of a checkout', () => join(workspace, 'sub')],
		['a bare repository', () => join(sandbox, 'bare.git')]
	])('reports %s as workspace_not_a_repo', async (_, path) => {
		mkdirSync(join(sandbox, 'plain'));
		mkdirSync(join(workspace, 'sub'));
		git(sandbox, 'init', '-q', '--bare', 'bare.git');

		await expect(prepare({ workspacePath: path() })).rejects.toMatchObject({
			code: 'workspace_not_a_repo'
		});
	});

	it('reports a plain folder as workspace_not_a_repo on a runner with a German locale', async () => {
		mkdirSync(join(sandbox, 'plain'));
		vi.stubEnv('LANG', 'de_DE.UTF-8');
		vi.stubEnv('LANGUAGE', 'de');

		await expect(prepare({ workspacePath: join(sandbox, 'plain') })).rejects.toMatchObject({
			code: 'workspace_not_a_repo'
		});
	});

	it('reports a repository without a commit as workspace_without_commit', async () => {
		git(sandbox, 'init', '-q', 'empty');

		await expect(prepare({ workspacePath: join(sandbox, 'empty') })).rejects.toMatchObject({
			code: 'workspace_without_commit'
		});
	});
});

const conflictsWith = async (request: Partial<WorktreeRequest> = {}) =>
	expect(prepare(request)).rejects.toMatchObject({ code: 'worktree_conflict' });

describe('worktree_conflict', () => {
	const adminFile = (name: string) => join(workspace, '.git', 'worktrees', 'KS-12', name);

	it.each([
		['a folder with files', () => writeFileSync(join(target(), 'mine'), 'keep\n')],
		['an empty folder', () => undefined],
		['another repository', () => newRepository(target())]
	])('is reported for %s at the target, which stays as it is', async (_, fill) => {
		mkdirSync(target(), { recursive: true });
		fill();
		const listing = () => execFileSync('ls', ['-AlR', target()], { encoding: 'utf8' });
		const before = listing();

		await conflictsWith();

		expect(listing()).toBe(before);
		expect(branchExists()).toBe(false);
	});

	it.each([
		['is still being initialized', () => writeFileSync(adminFile('locked'), 'initializing')],
		['has an empty gitdir file', () => writeFileSync(adminFile('gitdir'), '')],
		['has no gitdir file', () => rmSync(adminFile('gitdir'))],
		['has lost its .git file', () => rmSync(join(target(), '.git'))],
		['was switched to another branch', () => git(target(), 'switch', '-qc', 'elsewhere')]
	])('is reported when the worktree %s', async (_, damage) => {
		await prepare();
		damage();

		await conflictsWith();
	});

	it('takes over a worktree the user has locked', async () => {
		await prepare();
		git(workspace, 'worktree', 'lock', '--reason', 'keep', target());

		await expect(prepare()).resolves.toMatchObject({ path: target() });
	});

	it('is reported when the .git file of the worktree points to the one of another ticket', async () => {
		await prepare();
		await prepare({ ref: 'KS-13' });
		writeFileSync(join(target(), '.git'), readFileSync(join(target('KS-13'), '.git')));

		await conflictsWith();
	});

	it.each([
		['is locked', () => git(workspace, 'worktree', 'lock', target()), () => undefined],
		[
			'was left on a detached HEAD',
			() => git(target(), 'switch', '-q', '--detach'),
			() => undefined
		],
		[
			'has its branch checked out elsewhere',
			() => undefined,
			() => git(workspace, 'switch', '-q', '--ignore-other-worktrees', 'studio/KS-12')
		]
	])(
		'is reported for a deleted folder whose worktree %s, and the registration stays',
		async (_, before, after) => {
			await prepare();
			before();
			rmSync(target(), { recursive: true });
			after();
			const listing = () => git(workspace, 'worktree', 'list', '--porcelain');
			const registered = listing();

			await conflictsWith();

			expect(listing()).toBe(registered);
			expect(existsSync(target())).toBe(false);
		}
	);

	it('is reported for a symlink at the target, even one that leads to the worktree', async () => {
		await prepare();
		renameSync(target(), join(sandbox, 'moved'));
		symlinkSync(join(sandbox, 'moved'), target());

		await conflictsWith();
	});

	it('is reported when the worktree folder now belongs to another repository on the same branch', async () => {
		await prepare();
		const other = newRepository(join(sandbox, 'other'));
		git(other, 'worktree', 'add', '-q', '-b', 'studio/KS-12', join(sandbox, 'theirs'));
		writeFileSync(join(target(), '.git'), readFileSync(join(sandbox, 'theirs', '.git')));

		await conflictsWith();
	});

	it('is reported while the user has the ticket branch checked out', async () => {
		git(workspace, 'switch', '-qc', 'studio/KS-12');

		await conflictsWith();

		expect(git(workspace, 'branch', '--show-current')).toBe('studio/KS-12');
		expect(existsSync(target())).toBe(false);
	});

	it('is reported when the folder for the workspace is a file', async () => {
		mkdirSync(root);
		writeFileSync(join(root, 'shop'), 'file\n');

		await conflictsWith();
	});
});

describe('code an agent plants in the repository', () => {
	const config = (key: string, value: string) => git(workspace, 'config', key, value);
	const plantedScript = () => markerScript(join(sandbox, 'planted'));
	const attribute = (filter: string) =>
		commitFile(workspace, '.gitattributes', `* filter=${filter}\n`);

	it.each(['post-checkout', 'reference-transaction', 'post-index-change'])(
		'does not run the %s hook',
		async (hook) => {
			markerScript(join(workspace, '.git', 'hooks', hook));

			await prepare();

			expect(existsSync(marker)).toBe(false);
		}
	);

	it('does not run core.fsmonitor', async () => {
		config('core.fsmonitor', plantedScript());

		await prepare();
		await prepare();

		expect(existsSync(marker)).toBe(false);
	});

	it.each(['planted', 'with=equals and space'])(
		'does not run the hook "%s" defined in the configuration',
		async (name) => {
			const script = plantedScript();
			config(`hook.${name}.command`, script);
			for (const event of ['post-checkout', 'reference-transaction', 'post-index-change'])
				git(workspace, 'config', '--add', `hook.${name}.event`, event);

			await prepare();

			expect(existsSync(marker)).toBe(false);
		}
	);

	const refuses = async () => {
		await expect(prepare()).rejects.toMatchObject({ code: 'repository_runs_programs' });
		expect(existsSync(marker)).toBe(false);
		expect(existsSync(target())).toBe(false);
		expect(branchExists()).toBe(false);
	};

	it.each(['filter.x.smudge', 'filter.x.process'])(
		'refuses a repository setting %s',
		async (key) => {
			attribute('x');
			config(key, plantedScript());

			await refuses();
		}
	);

	it('refuses a filter in the per-worktree configuration', async () => {
		attribute('x');
		config('extensions.worktreeConfig', 'true');
		git(workspace, 'config', '--worktree', 'filter.x.smudge', plantedScript());

		await refuses();
	});

	it.each([
		['filter', (script: string) => `[filter "x"]\n\tsmudge = ${script}\n`],
		[
			'hook',
			(script: string) => `[hook "x"]\n\tcommand = ${script}\n\tevent = reference-transaction\n`
		]
	])(
		'refuses a per-worktree include whose %s only resolves inside the new worktree',
		async (_, planted) => {
			attribute('x');
			config('extensions.worktreeConfig', 'true');
			git(workspace, 'config', '--worktree', 'include.path', '../planted-config');
			mkdirSync(join(workspace, '.git', 'worktrees'), { recursive: true });
			writeFileSync(
				join(workspace, '.git', 'worktrees', 'planted-config'),
				planted(plantedScript())
			);

			await refuses();
		}
	);

	it.each(['post-checkout', 'post-index-change', 'reference-transaction'])(
		'does not run a %s hook that only the new worktree’s configuration defines',
		async (event) => {
			const included = join(sandbox, 'included');
			git(sandbox, 'config', '--file', included, 'hook.x.command', plantedScript());
			git(sandbox, 'config', '--file', included, 'hook.x.event', event);
			git(sandbox, 'config', '--global', 'includeIf.onbranch:studio/**.path', included);

			await prepare();

			expect(existsSync(marker)).toBe(false);
		}
	);

	it('keeps an include in the repository configuration that only sets ordinary values', async () => {
		const included = join(sandbox, 'included');
		git(sandbox, 'config', '--file', included, 'user.name', 'Other');
		config('include.path', included);

		await expect(prepare()).resolves.toMatchObject({ path: target() });
	});

	it.each(['filter.x.clean', 'filter.x.smudge', 'filter.x.process'])(
		'accepts %s when it cannot run anything on checkout',
		async (key) => {
			attribute('x');
			config(key, key.endsWith('clean') ? plantedScript() : '');

			await prepare();

			expect(existsSync(marker)).toBe(false);
		}
	);

	it('refuses a git-lfs command with something in front of it', async () => {
		attribute('lfs');
		config('filter.lfs.smudge', `${plantedScript()}; git-lfs smudge -- %f`);

		await refuses();
	});

	it('refuses a git-lfs command with something appended', async () => {
		attribute('lfs');
		config('filter.lfs.smudge', `git-lfs smudge -- %f; ${plantedScript()}`);

		await refuses();
	});

	it('refuses a filter in a file the repository configuration includes', async () => {
		attribute('x');
		const included = join(sandbox, 'included');
		git(sandbox, 'config', '--file', included, 'filter.x.smudge', plantedScript());
		config('include.path', included);

		await refuses();
	});

	it('refuses a conditional include, which only shows its filter inside the new worktree', async () => {
		attribute('x');
		const included = join(sandbox, 'included');
		git(sandbox, 'config', '--file', included, 'filter.x.smudge', plantedScript());
		config('includeIf.onbranch:studio/**.path', included);

		await refuses();
	});

	it.each(['lfs.customtransfer.x.path', 'lfs.standalonetransferagent', 'lfs.extension.x.smudge'])(
		'refuses a repository setting %s',
		async (key) => {
			config(key, plantedScript());

			await refuses();
		}
	);

	it('keeps the git LFS filter a repository installed for itself', async () => {
		const bin = join(sandbox, 'bin');
		mkdirSync(bin);
		markerScript(join(bin, 'git-lfs'));
		vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`);
		attribute('lfs');
		config('filter.lfs.smudge', 'git-lfs smudge -- %f');

		await prepare();

		expect(existsSync(marker)).toBe(true);
	});

	it('keeps the filters of the owner’s global configuration', async () => {
		attribute('x');
		git(sandbox, 'config', '--global', 'filter.x.smudge', plantedScript());

		await prepare();

		expect(existsSync(marker)).toBe(true);
	});

	it('does not contact a remote for objects a partial clone lacks', async () => {
		config('uploadpack.allowFilter', 'true');
		commitFile(workspace, 'readme', 'second\n');
		git(sandbox, 'clone', '-q', '--filter=blob:none', `file://${workspace}`, 'partial');
		const partial = join(sandbox, 'partial');
		git(partial, 'branch', 'studio/KS-12', 'HEAD~1');
		git(partial, 'config', 'remote.origin.uploadpack', plantedScript());

		await expect(prepare({ workspacePath: partial })).rejects.toMatchObject({ code: 'git_failed' });
		expect(existsSync(marker)).toBe(false);
	});

	it('ignores GIT_* variables the runner inherited', async () => {
		const other = newRepository(join(sandbox, 'other'));
		attribute('x');
		vi.stubEnv('GIT_DIR', join(other, '.git'));
		vi.stubEnv('GIT_CONFIG_PARAMETERS', `'filter.x.smudge'='${plantedScript()}'`);

		const { path } = await prepare();

		expect(existsSync(marker)).toBe(false);
		expect(readFileSync(join(path, 'readme'), 'utf8')).toBe('hello\n');
		vi.stubEnv('GIT_DIR', undefined);
		expect(git(other, 'branch', '--list', 'studio/KS-12')).toBe('');
	});
});
