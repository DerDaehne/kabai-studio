// One git worktree and branch per ticket in the workspace repository of a machine. An agent may write to that
// repository's .git, so nothing it can put there may make the runner execute a command; and nothing here ever deletes,
// resets or force-checks-out. Node builtins only: server.ts loads this file directly, without Vite.
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

export type WorktreeRequest = {
	workspaceKey: string;
	workspacePath: string;
	ref: string;
	/** The folder all ticket worktrees live under, outside every workspace. */
	root: string;
};
/** `base` is the merge base of the ticket branch and the commit the workspace is on right now. */
export type Worktree = { path: string; branch: string; base: string };
export type WorktreeErrorCode =
	| 'invalid_ticket_ref'
	| 'invalid_workspace_key'
	| 'workspace_not_a_repo'
	| 'workspace_without_commit'
	| 'worktree_conflict'
	| 'git_failed';

export class WorktreeError extends Error {
	readonly code: WorktreeErrorCode;

	constructor(code: WorktreeErrorCode, detail: string) {
		super(detail);
		this.name = 'WorktreeError';
		this.code = code;
	}
}

const GIT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const TICKET_REF = /^[A-Z][A-Z0-9]*-[1-9][0-9]*$/;
const FOLDER_NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u;
/** Where the owner keeps their own git configuration; every other GIT_* variable of the runner is dropped. */
const KEPT_GIT_VARIABLES = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM'];
/** Repository settings that make a checkout run a program, or hide further settings until it runs. */
const RUNS_ON_CHECKOUT =
	/^(filter\..*\.(smudge|clean|process)|includeif\..*\.path|lfs\.customtransfer\..*|lfs\.standalonetransferagent)$/s;
const GIT_LFS_FILTER = /^git-lfs (smudge( --skip)? -- %f|clean -- %f|filter-process( --skip)?)$/;

const run = promisify(execFile);

function gitEnvironment(overrides: [string, string][]): NodeJS.ProcessEnv {
	const inherited = Object.entries(process.env).filter(
		([name]) => !name.startsWith('GIT_') || KEPT_GIT_VARIABLES.includes(name)
	);
	const config = overrides.flatMap(([key, value], index) => [
		[`GIT_CONFIG_KEY_${index}`, key],
		[`GIT_CONFIG_VALUE_${index}`, value]
	]);
	return {
		...Object.fromEntries([...inherited, ...config]),
		GIT_CONFIG_COUNT: String(overrides.length),
		// No protocol at all: a partial clone must not fetch, which would run the repository's ssh or upload-pack command.
		GIT_ALLOW_PROTOCOL: '',
		GIT_TERMINAL_PROMPT: '0',
		LC_ALL: 'C'
	};
}

async function execGit(cwd: string, args: string[], overrides: [string, string][] = []) {
	const hardened = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args];
	const { stdout } = await run('git', hardened, {
		cwd,
		env: gitEnvironment(overrides),
		timeout: GIT_TIMEOUT_MS,
		maxBuffer: MAX_OUTPUT_BYTES
	});
	return stdout;
}

type Setting = { scope: string; key: string; value: string };

async function settings(cwd: string, pattern: string): Promise<Setting[]> {
	const output = await execGit(cwd, [
		'config',
		'--show-scope',
		'-z',
		'--get-regexp',
		pattern
	]).catch((error) => {
		if (error.code === 1) return ''; // nothing matches
		throw error;
	});
	const fields = output.split('\0');
	const found: Setting[] = [];
	for (let i = 0; i + 1 < fields.length; i += 2) {
		const [key, ...value] = fields[i + 1].split('\n');
		found.push({ scope: fields[i], key, value: value.join('\n') });
	}
	return found;
}

/** Hooks defined in the configuration ignore core.hooksPath and have to be switched off one by one. */
async function disabledConfigHooks(cwd: string): Promise<[string, string][]> {
	const hooks = await settings(cwd, '^hook\\.');
	const names = hooks.flatMap(({ key }) => /^hook\.(.*)\.(command|event)$/s.exec(key)?.[1] ?? []);
	return [...new Set(names)].map((name) => [`hook.${name}.enabled`, 'false']);
}

const failureDetail = (error: unknown) => {
	const { stderr, message } = error as { stderr?: string; message: string };
	return stderr?.trim() || message;
};

/** git without hooks, fsmonitor, network or inherited GIT_* variables. Filters still apply: see `refuseRepoCommands`. */
export async function git(cwd: string, args: string[]): Promise<string> {
	try {
		return await execGit(cwd, args, await disabledConfigHooks(cwd));
	} catch (error) {
		throw new WorktreeError('git_failed', `git ${args[0]} failed: ${failureDetail(error)}`);
	}
}

/** Refuses a repository whose own configuration would run a program on checkout; git LFS stays usable. */
async function refuseRepoCommands(workspacePath: string): Promise<void> {
	const found = await settings(workspacePath, '^(filter|includeif|lfs)\\.');
	const refused = found.find(
		({ scope, key, value }) =>
			(scope === 'local' || scope === 'worktree') &&
			RUNS_ON_CHECKOUT.test(key) &&
			!(key.startsWith('filter.') && GIT_LFS_FILTER.test(value))
	);
	if (refused)
		throw new WorktreeError(
			'git_failed',
			`The repository's own git configuration sets ${refused.key}, which the runner does not execute. ` +
				'Move the setting to the global git configuration if you trust it.'
		);
}

function checkNames(ref: string, workspaceKey: string): void {
	if (!TICKET_REF.test(ref))
		throw new WorktreeError(
			'invalid_ticket_ref',
			`Not a ticket reference like KS-12: ${JSON.stringify(ref)}`
		);
	if (!FOLDER_NAME.test(workspaceKey) || workspaceKey.includes('..'))
		throw new WorktreeError(
			'invalid_workspace_key',
			`Rename the workspace to letters, digits, "_", "-" or ".": ${JSON.stringify(workspaceKey)}`
		);
}

const isDirectory = (path: string) =>
	stat(path).then(
		(entry) => entry.isDirectory(),
		() => false
	);

/** The git directory all worktrees of the workspace share. The workspace has to be the top of its checkout. */
async function repositoryOf(workspacePath: string): Promise<string> {
	const notARepo = new WorktreeError(
		'workspace_not_a_repo',
		`Not the top folder of a git checkout: ${workspacePath}`
	);
	if (!(await isDirectory(workspacePath))) throw notARepo;
	const output = await git(workspacePath, [
		'rev-parse',
		'--path-format=absolute',
		'--show-toplevel',
		'--git-common-dir'
	]).catch((error: WorktreeError) => {
		if (/not a git repository|must be run in a work tree/.test(error.message)) throw notARepo;
		throw error;
	});
	const [topLevel, commonDir] = output.split('\n');
	if ((await realpath(topLevel)) !== (await realpath(workspacePath))) throw notARepo;
	return realpath(commonDir);
}

async function headCommit(workspacePath: string): Promise<string> {
	try {
		const head = await git(workspacePath, ['rev-parse', '--verify', 'HEAD^{commit}']);
		return head.trim();
	} catch {
		throw new WorktreeError(
			'workspace_without_commit',
			`Make a first commit in ${workspacePath}, then start the run again.`
		);
	}
}

type ListedWorktree = { path: string; branch?: string; lockReason?: string; prunable: boolean };

async function listWorktrees(workspacePath: string): Promise<ListedWorktree[]> {
	const output = await git(workspacePath, ['worktree', 'list', '--porcelain', '-z']);
	return output
		.split('\0\0')
		.filter(Boolean)
		.map((record) => {
			const fields = new Map(
				record.split('\0').map((line) => {
					const [name, ...rest] = line.split(' ');
					return [name, rest.join(' ')];
				})
			);
			return {
				path: fields.get('worktree') ?? '',
				branch: fields.get('branch'),
				lockReason: fields.get('locked'),
				prunable: fields.has('prunable')
			};
		});
}

const conflict = (path: string, reason: string) =>
	new WorktreeError(
		'worktree_conflict',
		`${reason}: ${path}. Nothing was changed; move the folder or run "git worktree prune" in the workspace.`
	);

/** mkdir only sets the mode of folders it creates, so an existing one is tightened too. */
async function ownerOnlyFolder(path: string): Promise<string> {
	try {
		await mkdir(path, { recursive: true, mode: 0o700 });
		await chmod(path, 0o700);
		return await realpath(path);
	} catch (error) {
		throw conflict(path, `The folder cannot be used (${(error as Error).message})`);
	}
}

/** Both sides have to agree: the repository lists the folder, and the folder leads back to this repository. */
async function assertReusable(
	path: string,
	listed: ListedWorktree | undefined,
	branchRef: string,
	commonDir: string
): Promise<void> {
	const complete = listed && !listed.prunable && listed.lockReason !== 'initializing';
	if (!complete || listed.branch !== branchRef || !(await lstat(path)).isDirectory())
		throw conflict(path, `Not a complete worktree of this repository on ${branchRef}`);
	const output = await git(path, [
		'rev-parse',
		'--path-format=absolute',
		'--show-toplevel',
		'--git-common-dir',
		'--symbolic-full-name',
		'HEAD'
	]);
	const [topLevel, ownCommonDir, head] = output.split('\n');
	if (topLevel !== path || ownCommonDir !== commonDir || head !== branchRef)
		throw conflict(path, 'The folder points to another repository or branch');
}

async function createWorktree(
	workspacePath: string,
	path: string,
	branch: string,
	head: string
): Promise<void> {
	await refuseRepoCommands(workspacePath);
	const branchRef = `refs/heads/${branch}`;
	const refs = await git(workspacePath, ['for-each-ref', '--format=%(refname)', branchRef]);
	const target = refs.split('\n').includes(branchRef)
		? ['--', path, branch]
		: ['-b', branch, '--', path, head];
	await git(workspacePath, ['worktree', 'add', ...target]);
	await chmod(path, 0o700);
}

const exists = (path: string) =>
	lstat(path).then(
		() => true,
		() => false
	);

async function reuseOrCreate(request: WorktreeRequest, commonDir: string): Promise<Worktree> {
	const { workspaceKey, workspacePath, ref, root } = request;
	const head = await headCommit(workspacePath);
	const branch = `studio/${ref}`;
	const branchRef = `refs/heads/${branch}`;
	await ownerOnlyFolder(resolve(root));
	const path = join(await ownerOnlyFolder(join(resolve(root), workspaceKey)), ref);
	const worktrees = await listWorktrees(workspacePath);
	const listed = worktrees.find((worktree) => worktree.path === path);

	if (await exists(path)) await assertReusable(path, listed, branchRef, commonDir);
	else if (listed) throw conflict(path, 'The repository still lists a worktree that is gone');
	else if (worktrees.some((worktree) => worktree.branch === branchRef))
		throw conflict(path, `${branch} is checked out elsewhere, switch that checkout first`);
	else await createWorktree(workspacePath, path, branch, head);

	const base = await git(workspacePath, ['merge-base', branchRef, head]);
	return { path, branch, base: base.trim() };
}

const turns = new Map<string, Promise<unknown>>();

/** git does not guard `worktree add` against a second one in the same repository, so they take turns. */
function oneAtATime<T>(repository: string, job: () => Promise<T>): Promise<T> {
	const turn = (turns.get(repository) ?? Promise.resolve()).then(job);
	turns.set(
		repository,
		turn.catch(() => undefined)
	);
	return turn;
}

/** The worktree of a ticket on branch `studio/<ref>`: created by the first run, taken over unchanged by later ones. */
export async function prepareWorktree(request: WorktreeRequest): Promise<Worktree> {
	checkNames(request.ref, request.workspaceKey);
	const commonDir = await repositoryOf(request.workspacePath);
	return oneAtATime(commonDir, () => reuseOrCreate(request, commonDir));
}
