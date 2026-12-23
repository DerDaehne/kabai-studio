// What a coding agent may do, and how studio answers when it asks.
import type * as acp from '@agentclientprotocol/sdk';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import * as board from '../domain/board';
import type { ApprovalPolicy } from '../runner';
import type { ApprovalDecision, ApprovalRequest, RunContext } from './contract';

// the kind too: the title of a shell command is the command itself, which the agent chooses
const STUDIO_TOOL = /^mcp__studio__\w{1,64}$/;
// `move` is missing: the machine does not check where a file goes to
const CHANGING: ReadonlySet<string> = new Set(['edit', 'delete']);

/**
 * Deny by default: studio's own tools, reading in the worktree and, in the implement step, changing files there.
 * Shell and network are refused. What the policy sees is what the agent says, not what it then does: this is no sandbox.
 */
export function acpApproval(db: DatabaseSync): ApprovalPolicy {
	const implementing = (ticketId: number) => board.ticket(db, ticketId).column_step === 'implement';
	const ruleFor = (run: RunContext, { kind, title, inWorktree }: ApprovalRequest) => {
		if (kind === 'other' && STUDIO_TOOL.test(title)) return 'studio_tool';
		if (!inWorktree) return undefined;
		if (kind === 'read') return 'worktree';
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
	const option = ANSWERS[decision]
		.map((kind) => offered.find((entry) => entry?.kind === kind))
		.find((entry) => typeof entry?.optionId === 'string');
	return option ? { outcome: { outcome: 'selected', optionId: option.optionId! } } : CANCELLED;
}

/** Only the request's own input tells what the machine judged; an older one of the call may name other files. */
export const hasOwnInput = (toolCall: acp.ToolCallUpdate) => {
	const input: unknown = toolCall.rawInput;
	return (
		typeof input === 'object' &&
		input !== null &&
		!Array.isArray(input) &&
		Object.keys(input).length > 0
	);
};

export type Question = {
	id: string;
	input: unknown;
	title: unknown;
	kind: unknown;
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
	changed: false
});

/** Whether the decision would be about something else than what was asked. */
export const changes = (update: acp.ToolCallUpdate, asked: Question) =>
	update.status === 'completed' ||
	update.status === 'failed' ||
	(update.rawInput != null && !isDeepStrictEqual(update.rawInput, asked.input)) ||
	(update.title != null && update.title !== asked.title) ||
	(update.kind != null && update.kind !== asked.kind);
