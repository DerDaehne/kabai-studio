/** What a coding agent left on its ticket branch, as read on the machine after it ended. */
export type AgentResult = {
	branch: string;
	/** The commit the branch is compared with. */
	base: string;
	/** Newest first, at most `MAX_COMMITS` of `commitTotal`. */
	commits: { hash: string; subject: string }[];
	commitTotal: number;
	/** The file lines of `git diff --stat`, at most `MAX_STAT_LINES` of the `fileTotal` changed files. */
	stat: string[];
	fileTotal: number;
	/** git's closing line, such as `2 files changed, 3 insertions(+)`. */
	statSummary: string;
	uncommitted: number;
	/** Set when the worktree stands on another branch than the ticket's. */
	otherBranch?: string;
};

export const MAX_COMMITS = 20;
export const MAX_STAT_LINES = 50;
/** Per text of a result, generous: the server masks secrets first and cuts for good afterwards. */
export const MAX_RESULT_TEXT = 2000;
