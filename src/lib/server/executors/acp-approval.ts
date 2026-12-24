// What a coding agent may do, and how studio answers when it asks.
import type * as acp from '@agentclientprotocol/sdk';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import * as board from '../domain/board';
import { PATH_KEYS } from '../machine/acp-gate';
import type { ApprovalPolicy } from '../runner';
import type { ApprovalDecision, ApprovalRequest, RunContext } from './contract';

// the kind too: the title of a shell command is the command itself, which the agent chooses
const STUDIO_TOOL = /^mcp__studio__\w{1,64}$/;
// `move` is missing: the machine does not check where a file goes to
const CHANGING: ReadonlySet<string> = new Set(['edit', 'delete']);
const READING: ReadonlySet<string> = new Set(['read', 'search']);
/** Not asked about in an unlocked workspace: a list, so that `switch_mode` and whatever is new stay refused. */
const UNATTENDED: ReadonlySet<string> = new Set(['execute', 'fetch', 'think', 'other']);

/**
 * Deny by default: studio's own tools, reading and searching in the worktree, in the implement step changing files
 * there, and shell and network. What the policy sees is what the agent says, not what it then does: this is no sandbox.
 */
export function acpApproval(db: DatabaseSync): ApprovalPolicy {
	const implementing = (ticketId: number) => board.ticket(db, ticketId).column_step === 'implement';
	const ruleFor = (run: RunContext, request: ApprovalRequest) => {
		const { title, inWorktree, namesUnconfirmed } = request;
		const kind = request.judgedKind ?? request.kind;
		if (kind === 'other' && STUDIO_TOOL.test(title)) return 'studio_tool';
		if (namesUnconfirmed) return undefined;
		// a machine starts agents only in workspaces with `unattended: true`, so every run here has it
		if (UNATTENDED.has(kind)) return 'unattended';
		if (!inWorktree) return undefined;
		if (READING.has(kind)) return 'worktree';
		return CHANGING.has(kind) && implementing(run.ticketId) ? 'worktree' : undefined;
	};
	return async (run, request) => {
		const by = ruleFor(run, request);
		return by ? { decision: 'allow_once', by } : { decision: 'reject', by: 'policy_default' };
	};
}

/** Which option of the agent answers a decision; never `allow_always`, which would outlive the question. */
const ANSWERS: Record<ApprovalDecision, string[]> = {
	allow_once: ['allow_once'],
	allow_always: ['allow_once'],
	reject: ['reject_once', 'reject_always'],
	cancelled: []
};
export const CANCELLED: acp.RequestPermissionResponse = { outcome: { outcome: 'cancelled' } };

export function answerWith(
	decision: ApprovalDecision,
	options: unknown
): acp.RequestPermissionResponse {
	const offered = (Array.isArray(options) ? options : []) as Partial<acp.PermissionOption>[];
	// an id that two options share may mean the other one to the agent
	const unambiguous = (id: unknown) =>
		typeof id === 'string' && offered.filter((entry) => entry?.optionId === id).length === 1;
	const option = ANSWERS[decision]
		.map((kind) => offered.find((entry) => entry?.kind === kind))
		.find((entry) => unambiguous(entry?.optionId));
	return option ? { outcome: { outcome: 'selected', optionId: option.optionId! } } : CANCELLED;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isScalar = (value: unknown) => value === null || typeof value !== 'object';
/** A glob or regex that may climb out, start at the root or the home folder, or name git's folder. */
const OUTWARD = /\.\.|(^|[{,])[/~]|\{[^}]*[./~][^}]*\}|(^|[/{,])\.git([/},]|$)/i;
const staysInside = (value: unknown) =>
	typeof value === 'string' && !OUTWARD.test(value.replaceAll('\\', ''));

type InputRules = ReadonlyMap<string, (value: unknown) => boolean>;
const rules = (keys: readonly string[], fits: (value: unknown) => boolean) =>
	keys.map((key) => [key, fits] as const);
const follows = (input: unknown, known: InputRules) =>
	isRecord(input) && Object.entries(input).every(([key, value]) => known.get(key)?.(value));

const EDIT_TEXT = [
	'old_string',
	'new_string',
	'replace_all',
	'oldString',
	'newString',
	'replaceAll'
];
const FILE_TEXT = ['content', 'diff', 'new_source', 'cell_id', 'cell_type', 'edit_mode'];
const READ_OPTIONS = ['offset', 'limit', 'pages'];
const SEARCH_OPTIONS = ['output_mode', 'head_limit', 'type', 'multiline', 'context'];
const SEARCH_FLAGS = ['-i', '-n', '-A', '-B', '-C'];
const EDIT: InputRules = new Map(rules(EDIT_TEXT, isScalar));
const INPUT: InputRules = new Map([
	// where these lead is what the machine checks
	...rules(PATH_KEYS, (value) => typeof value === 'string'),
	...rules(
		[...EDIT_TEXT, ...FILE_TEXT, ...READ_OPTIONS, ...SEARCH_OPTIONS, ...SEARCH_FLAGS],
		isScalar
	),
	...rules(['pattern', 'glob', 'include'], staysInside),
	['edits', (value) => Array.isArray(value) && value.every((edit) => follows(edit, EDIT))]
]);

/**
 * Whether the request's own input names every file the call could touch: a path the machine checks, and no key studio
 * does not know. An older input of the call may name other files. Of the real agents this lets the file tools of Claude
 * Code and the edit of opencode through; it refuses a search without a path, patches of Codex (`changes`) and requests
 * without input, as Gemini CLI sends them.
 */
export const namesEveryPath = ({ rawInput }: acp.ToolCallUpdate) =>
	follows(rawInput, INPUT) && PATH_KEYS.some((key) => Object.hasOwn(rawInput as object, key));

// an entry without a path as text names a file nobody can confirm
const listedPath = (location: acp.ToolCallLocation) =>
	typeof location?.path === 'string' ? location.path : null;

/** Every path a call names, where the machine looks for them. */
export function pathsOf({ locations, content, rawInput }: acp.ToolCallUpdate): unknown[] {
	const listed = Array.isArray(locations) ? locations.map(listedPath) : [];
	const entries = Array.isArray(content) ? content : [];
	const diffs = entries.map((entry) => (entry?.type === 'diff' ? entry.path : undefined));
	const input = isRecord(rawInput) ? PATH_KEYS.map((key) => rawInput[key]) : [];
	return [...listed, ...diffs, ...input].filter((path) => path !== undefined);
}

export type Question = {
	id: string;
	input: unknown;
	title: unknown;
	kind: unknown;
	paths: unknown[];
	changed: boolean;
};

export const questionAbout = (
	toolCall: acp.ToolCallUpdate,
	request: ApprovalRequest
): Question => ({
	id: toolCall.toolCallId,
	input: toolCall.rawInput ?? request.input,
	title: toolCall.title ?? request.title,
	kind: toolCall.kind ?? request.kind,
	paths: pathsOf(toolCall),
	changed: false
});

/** Whether the decision would be about something else than what was asked. */
export const changes = (update: acp.ToolCallUpdate, asked: Question) =>
	update.status === 'completed' ||
	update.status === 'failed' ||
	(update.rawInput != null && !isDeepStrictEqual(update.rawInput, asked.input)) ||
	(update.title != null && update.title !== asked.title) ||
	(update.kind != null && update.kind !== asked.kind) ||
	pathsOf(update).some((path) => !asked.paths.includes(path));
