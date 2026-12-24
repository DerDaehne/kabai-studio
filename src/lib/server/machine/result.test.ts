// Every repository here is a temporary one with its own HOME and git configuration. Planted programs only write a
// marker file.
import { execFileSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentResult } from '../../agent-result.ts';
import { MAX_RESULT_BYTES, readResult, sendable } from './result.ts';
import { prepareWorktree, type Worktree } from './worktree.ts';

let sandbox: string;
let workspace: string;
let marker: string;
let worktree: Worktree;

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commitFile(
	name: string,
	content = `${name}\n`,
	subject = `add ${name}`,
	cwd = worktree.path
) {
	writeFileSync(join(cwd, name), content);
	git(cwd, 'add', '--', name);
	git(cwd, 'commit', '-qm', subject);
}

function markerScript(name: string): string {
	const path = join(sandbox, name);
	writeFileSync(path, `#!/bin/sh\necho ${name} >> '${marker}'\ncat "$@" 2>/dev/null\n`);
	chmodSync(path, 0o700);
	return path;
}

const read = (timeoutMs = 10_000) => readResult(worktree, AbortSignal.timeout(timeoutMs));
const config = (key: string, value: string) => git(workspace, 'config', key, value);

beforeEach(async () => {
	sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'studio-result-')));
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
	workspace = join(sandbox, 'workspace');
	git(sandbox, 'init', '-q', '-b', 'main', 'workspace');
	commitFile('readme', 'hello\n', 'start', workspace);
	worktree = await prepareWorktree({
		workspaceKey: 'shop',
		workspacePath: workspace,
		ref: 'KS-12',
		root: join(sandbox, 'worktrees')
	});
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(sandbox, { recursive: true, force: true });
});

describe('the result on the ticket branch', () => {
	it('lists the commits newest first, the changed files and what is not committed', async () => {
		commitFile('one.txt');
		commitFile('two.txt', 'a\nb\n', 'add two.txt');
		writeFileSync(join(worktree.path, 'draft'), 'x');
		writeFileSync(join(worktree.path, 'one.txt'), 'changed');

		const result = await read();

		expect(result).toMatchObject({
			branch: 'studio/KS-12',
			base: worktree.base,
			commitTotal: 2,
			commits: [{ subject: 'add two.txt' }, { subject: 'add one.txt' }],
			fileTotal: 2,
			statSummary: '2 files changed, 3 insertions(+)',
			uncommitted: 2
		});
		expect(result!.commits[0].hash).toMatch(/^[0-9a-f]{7,}$/);
		expect(result!.stat.map((line) => line.split('|')[0].trim())).toEqual(['one.txt', 'two.txt']);
		expect(result).not.toHaveProperty('otherBranch');
	});

	it('is empty without a commit of the agent', async () => {
		expect(await read()).toMatchObject({
			commits: [],
			commitTotal: 0,
			stat: [],
			fileTotal: 0,
			statSummary: '',
			uncommitted: 0
		});
	});

	it('keeps 20 commits and 50 file lines and counts all of them', async () => {
		for (let i = 0; i < 52; i++) writeFileSync(join(worktree.path, `file-${i}`), 'x\n');
		git(worktree.path, 'add', '-A');
		git(worktree.path, 'commit', '-qm', 'many files');
		for (let i = 0; i < 21; i++) git(worktree.path, 'commit', '-qm', `empty ${i}`, '--allow-empty');

		const result = (await read())!;

		expect([result.commits.length, result.commitTotal]).toEqual([20, 22]);
		expect([result.stat.length, result.fileTotal]).toEqual([50, 52]);
	});

	it('takes a tag named like the branch for neither the branch nor another one', async () => {
		git(worktree.path, 'tag', 'studio/KS-12');
		commitFile('one.txt');

		const result = await read();

		expect(result).toMatchObject({ commitTotal: 1 });
		expect(result).not.toHaveProperty('otherBranch');
	});

	it('cuts a long subject to the longest text of a result', async () => {
		git(worktree.path, 'commit', '-qm', 'x'.repeat(5000), '--allow-empty');

		const [{ subject }] = (await read())!.commits;

		expect(subject).toMatch(/^x{1900,}\.\.$/);
		expect(subject.length).toBeLessThanOrEqual(2000);
	});

	it('shows file names and subjects in UTF-8, whatever the repository asks for', async () => {
		config('i18n.logOutputEncoding', 'latin1');
		commitFile('übersicht.txt', 'a\n', 'add Übersicht');

		const result = (await read())!;

		expect(result.commits[0].subject).toBe('add Übersicht');
		expect(result.stat[0]).toContain('übersicht.txt');
	});

	it('compares the changes with where the branch left the base', async () => {
		commitFile('base-only.txt', 'a\n', 'moved on', workspace);
		commitFile('one.txt');

		const result = await readResult(
			{ ...worktree, base: git(workspace, 'rev-parse', 'HEAD') },
			AbortSignal.timeout(10_000)
		);

		expect(result).toMatchObject({ fileTotal: 1, commitTotal: 1 });
	});

	it('names the branch the worktree was left on', async () => {
		git(worktree.path, 'switch', '-qc', 'elsewhere');

		expect(await read()).toMatchObject({ otherBranch: 'elsewhere', commitTotal: 0 });
	});

	it('counts a changed file as uncommitted, not what happens inside a submodule', async () => {
		const library = join(sandbox, 'library');
		git(sandbox, 'init', '-q', '-b', 'main', 'library');
		commitFile('lib', 'lib\n', 'lib', library);
		git(
			worktree.path,
			'-c',
			'protocol.file.allow=always',
			'submodule',
			'add',
			'-q',
			library,
			'sub'
		);
		git(worktree.path, 'commit', '-qm', 'add submodule');
		const sub = join(worktree.path, 'sub');
		git(sub, 'config', 'filter.x.clean', markerScript('submodule-clean'));
		writeFileSync(
			join(git(sub, 'rev-parse', '--absolute-git-dir'), 'info', 'attributes'),
			'* filter=x\n'
		);
		writeFileSync(join(sub, 'lib'), 'dirty\n');

		expect(await read()).toMatchObject({ uncommitted: 0 });
		expect(existsSync(marker)).toBe(false);
	});
});

describe('a repository that wants to run programs while it is read', () => {
	const attributes = (line: string) =>
		writeFileSync(join(workspace, '.git', 'info', 'attributes'), `${line}\n`);

	it('runs neither diff.external nor textconv, and asks git for neither', async () => {
		config('diff.external', markerScript('external'));
		config('diff.x.textconv', markerScript('textconv'));
		attributes('* diff=x');
		commitFile('one.txt');
		const bin = join(sandbox, 'bin');
		const calls = join(sandbox, 'calls');
		const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
		mkdirSync(bin);
		writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$*" >> '${calls}'\nexec '${real}' "$@"\n`);
		chmodSync(join(bin, 'git'), 0o700);
		vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`);

		expect(await read()).toMatchObject({ commitTotal: 1 });

		expect(existsSync(marker)).toBe(false);
		const reading = readFileSync(calls, 'utf8')
			.split('\n')
			.filter((call) => / (log|diff) /.test(call));
		expect(reading).toHaveLength(2);
		for (const call of reading) expect(call).toMatch(/--no-ext-diff --no-textconv/);
	});

	it('does not run gpg for a signed commit although log.showSignature asks for it', async () => {
		config('log.showSignature', 'true');
		config('gpg.program', markerScript('gpg'));
		const tree = git(worktree.path, 'rev-parse', 'HEAD^{tree}');
		const who = 'Test <test@example.invalid> 0 +0000';
		const signature = 'gpgsig -----BEGIN PGP SIGNATURE-----\n x\n -----END PGP SIGNATURE-----';
		const commit = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], {
			cwd: worktree.path,
			encoding: 'utf8',
			input: `tree ${tree}\nparent ${worktree.base}\nauthor ${who}\ncommitter ${who}\n${signature}\n\nsigned\n`
		}).trim();
		git(worktree.path, 'reset', '-q', '--soft', commit);

		expect(await read()).toMatchObject({ commits: [{ subject: 'signed' }] });
		expect(existsSync(marker)).toBe(false);
	});

	it.each(['clean', 'smudge', 'process'])('gives no result for a local %s filter', async (kind) => {
		config(`filter.x.${kind}`, markerScript('filter'));
		attributes('* filter=x');
		writeFileSync(join(worktree.path, 'readme'), 'changed\n');

		expect(await read()).toBeNull();
		expect(existsSync(marker)).toBe(false);
	});

	it('looks for filters in the worktree, where an include can read differently', async () => {
		config('include.path', '/proc/self/cwd/extra.cfg');
		writeFileSync(
			join(worktree.path, 'extra.cfg'),
			`[filter "x"]\n\tclean = ${markerScript('included')}\n`
		);
		attributes('* filter=x');
		writeFileSync(join(worktree.path, 'readme'), 'changed\n');

		expect(await read()).toBeNull();
		expect(existsSync(marker)).toBe(false);
	});

	it('reads despite an include of the worktree settings, which only a checkout would carry elsewhere', async () => {
		config('extensions.worktreeConfig', 'true');
		writeFileSync(join(sandbox, 'harmless.cfg'), '[core]\n\tabbrev = 9\n');
		git(worktree.path, 'config', '--worktree', 'include.path', join(sandbox, 'harmless.cfg'));

		expect(await read()).not.toBeNull();
	});

	it('still reads a repository with the standard git-lfs lines', async () => {
		config('filter.lfs.clean', 'git-lfs clean -- %f');
		config('filter.lfs.smudge', 'git-lfs smudge -- %f');
		config('filter.lfs.process', 'git-lfs filter-process');

		expect(await read()).not.toBeNull();
	});
});

describe('a worktree that cannot be read', () => {
	it('gives no result when the branch is gone', async () => {
		git(worktree.path, 'switch', '-q', '--detach');
		git(workspace, 'branch', '-qD', 'studio/KS-12');

		expect(await read()).toBeNull();
	});

	it('gives no result once the folder belongs to a repository around it', async () => {
		rmSync(join(worktree.path, '.git'));
		git(sandbox, 'init', '-q', '-b', 'main');
		git(sandbox, 'commit', '-qm', 'outer', '--allow-empty');
		git(sandbox, 'branch', 'studio/KS-12');
		worktree = { ...worktree, base: git(sandbox, 'rev-parse', 'HEAD') };

		expect(await read()).toBeNull();
	});

	it('gives up after its time limit', async () => {
		const pipe = join(sandbox, 'pipe');
		execFileSync('mkfifo', [pipe]);
		config('core.excludesFile', pipe);
		const begin = Date.now();

		expect(await read(500)).toBeNull();
		expect(Date.now() - begin).toBeLessThan(5_000);
	});
});

describe('a result on its way out of the machine', () => {
	const huge = (text: string): AgentResult => ({
		branch: text,
		base: text,
		commits: Array.from({ length: 20 }, () => ({ hash: 'abc1234', subject: text })),
		commitTotal: 30,
		stat: Array.from({ length: 50 }, () => text),
		fileTotal: 60,
		statSummary: text,
		uncommitted: 0,
		otherBranch: text
	});

	it('has every text rewritten first and cut afterwards', () => {
		const sent = sendable(huge(`secret${'x'.repeat(5000)}`), (text) =>
			text.replace('secret', '[gone]')
		);

		const texts = [sent.branch, sent.base, sent.statSummary, sent.otherBranch!, sent.stat[0]];
		for (const text of [...texts, sent.commits[0].subject]) {
			expect(text).toHaveLength(2000);
			expect(text.startsWith('[gone]')).toBe(true);
		}
	});

	it('loses file lines, then commits, until it fits, and keeps the totals', () => {
		const wide = sendable(huge('€'.repeat(2000)), (text) => text);
		// control characters take six bytes each in the frame
		const widest = sendable(huge('\u0001'.repeat(2000)), (text) => text);

		for (const sent of [wide, widest]) {
			expect(Buffer.byteLength(JSON.stringify(sent))).toBeLessThanOrEqual(MAX_RESULT_BYTES);
			expect(sent).toMatchObject({ commitTotal: 30, fileTotal: 60 });
		}
		expect([wide.commits.length, wide.stat.length]).toEqual([20, expect.any(Number)]);
		expect(wide.stat.length).toBeGreaterThan(0);
		expect(wide.stat.length).toBeLessThan(50);
		expect(widest.stat).toEqual([]);
		expect(widest.commits.length).toBeLessThan(20);
		expect(widest.commits.length).toBeGreaterThan(0);
	});
});
