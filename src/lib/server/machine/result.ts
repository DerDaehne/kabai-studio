// Reads what an ended agent left in its worktree. The agent may have written anything there, so git runs no program of
// the repository, and whatever goes wrong or takes too long leaves no result instead of an error.
// Node builtins and relative .ts imports only: server.ts loads this file directly, without Vite.
import { MAX_COMMITS, MAX_STAT_LINES, type AgentResult } from '../../agent-result.ts';
import { git, refuseRepoCommands } from './worktree.ts';

export type ResultRequest = { path: string; branch: string; base: string };
type Git = (...args: string[]) => Promise<string>;

export async function readResult(
	{ path, branch, base }: ResultRequest,
	signal: AbortSignal
): Promise<AgentResult | null> {
	try {
		await refuseRepoCommands(path, { readsFiles: true, signal });
		const run: Git = (...args) => git(path, args, signal);
		const [top, head] = (
			await run('rev-parse', '--path-format=absolute', '--show-toplevel', '--abbrev-ref', 'HEAD')
		).split('\n');
		// without its own .git the folder belongs to whatever repository lies around it
		if (top !== path) return null;
		const tip = `refs/heads/${branch}`;
		return {
			branch,
			base,
			...(await commitsOf(run, `${base}..${tip}`)),
			...(await statOf(run, `${base}...${tip}`)),
			uncommitted: await uncommittedIn(run),
			...(head !== branch && { otherBranch: head })
		};
	} catch {
		return null;
	}
}

async function commitsOf(run: Git, range: string) {
	const log = await run(
		'log',
		'--no-show-signature',
		'--no-ext-diff',
		'--no-textconv',
		'--encoding=UTF-8',
		'-z',
		'--format=%h%x00%s',
		`--max-count=${MAX_COMMITS}`,
		range
	);
	const fields = log.split('\0');
	const commits = [];
	for (let i = 0; i + 1 < fields.length; i += 2)
		commits.push({ hash: fields[i], subject: fields[i + 1] });
	return { commits, commitTotal: Number(await run('rev-list', '--count', range)) };
}

async function statOf(run: Git, range: string) {
	const output = await run(
		'-c',
		'core.quotePath=false',
		'diff',
		'--no-ext-diff',
		'--no-textconv',
		'--no-color',
		'--ignore-submodules=none',
		'--submodule=short',
		'--stat=100,70',
		`--stat-count=${MAX_STAT_LINES}`,
		range
	);
	const lines = output.split('\n').filter(Boolean);
	const statSummary = lines.pop()?.trim() ?? '';
	return {
		stat: lines.filter((line) => line.includes('|')),
		fileTotal: Number(/^(\d+) files? changed/.exec(statSummary)?.[1] ?? 0),
		statSummary
	};
}

/** `dirty` keeps git out of the submodules, whose configuration nothing here has checked. */
async function uncommittedIn(run: Git) {
	const status = await run(
		'--no-optional-locks',
		'status',
		'--porcelain=v1',
		'-z',
		'--no-renames',
		'--untracked-files=normal',
		'--ignore-submodules=dirty'
	);
	return status.split('\0').filter(Boolean).length;
}
