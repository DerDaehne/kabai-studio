// Reads what an ended agent left in its worktree. The agent may have written anything there, so git runs no program of
// the repository, and whatever goes wrong or takes too long leaves no result instead of an error.
// Node builtins and relative .ts imports only: server.ts loads this file directly, without Vite.
import {
	MAX_COMMITS,
	MAX_RESULT_TEXT,
	MAX_STAT_LINES,
	type AgentResult
} from '../../agent-result.ts';
import { MAX_FRAME_BYTES } from '../runner-protocol.ts';
import { git, refuseRepoCommands, WorktreeError } from './worktree.ts';

/** One result is one field of one frame, and a frame over the limit closes the channel for every run. */
export const MAX_RESULT_BYTES = MAX_FRAME_BYTES / 16;
/** What one git call may print; more leaves no result. */
const MAX_READ_BYTES = 4 * 1024 * 1024;

export type ResultRequest = { path: string; branch: string; base: string };
type Git = (...args: string[]) => Promise<string>;

export async function readResult(
	{ path, branch, base }: ResultRequest,
	signal: AbortSignal,
	unreadable: (err: unknown) => void = () => {}
): Promise<AgentResult | null> {
	try {
		await refuseRepoCommands(path, { readsFiles: true, signal });
		const run: Git = (...args) => git(path, args, signal, MAX_READ_BYTES);
		const [top, head] = (
			await run(
				'rev-parse',
				'--path-format=absolute',
				'--show-toplevel',
				'--symbolic-full-name',
				'HEAD'
			)
		).split('\n');
		// without its own .git the folder belongs to whatever repository lies around it
		if (top !== path)
			throw new WorktreeError('worktree_conflict', 'The folder belongs to another repository');
		const tip = `refs/heads/${branch}`;
		return {
			branch,
			base,
			...(await commitsOf(run, `${base}..${tip}`)),
			...(await statOf(run, `${base}...${tip}`)),
			uncommitted: await uncommittedIn(run),
			...(head !== tip && { otherBranch: head.replace(/^refs\/heads\//, '') })
		};
	} catch (err) {
		unreadable(err);
		return null;
	}
}

const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** The result as it may leave the machine: every text rewritten and cut, and as a whole small enough for a frame. */
export function sendable(result: AgentResult, rewrite: (text: string) => string): AgentResult {
	const cut: AgentResult = JSON.parse(JSON.stringify(result), (_, value) =>
		typeof value === 'string' ? rewrite(value).slice(0, MAX_RESULT_TEXT) : value
	);
	// the totals stay, so what is dropped here is shown as "more"
	while (jsonBytes(cut) > MAX_RESULT_BYTES && cut.stat.length) cut.stat.pop();
	while (jsonBytes(cut) > MAX_RESULT_BYTES && cut.commits.length) cut.commits.pop();
	return cut;
}

async function commitsOf(run: Git, range: string) {
	const log = await run(
		'log',
		'--no-show-signature',
		'--no-ext-diff',
		'--no-textconv',
		'--encoding=UTF-8',
		'-z',
		// cut by git, so that a huge subject is never read into this process
		`--format=%h%x00%<(${MAX_RESULT_TEXT},trunc)%s`,
		`--max-count=${MAX_COMMITS}`,
		range
	);
	const fields = log.split('\0');
	const commits = [];
	for (let i = 0; i + 1 < fields.length; i += 2)
		commits.push({ hash: fields[i], subject: fields[i + 1].trimEnd() }); // git pads to the width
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
