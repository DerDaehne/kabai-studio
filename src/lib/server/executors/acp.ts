// Runs a coding agent on a paired machine over ACP: one session per run, translated by `acp-events`. The machine and
// the agent are not trusted: every way out of a run ends the agent and waits for the machine to say so.
import * as acp from '@agentclientprotocol/sdk';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { assemblePrompt, type AssembledPrompt } from '../agents/prompt';
import * as board from '../domain/board';
import { getWorkspace, RUNNER_POOL_PREFIX, setRunBranch } from '../domain/runs';
import type { ApprovalPolicy } from '../runner';
import { runnerChannel } from '../runner-channel';
import { endedFailure, runFailure } from './acp-failures';
import type { MachineRun, RunHooks } from '../runner-channel-runs';
import type { RunEnd } from '../runner-channel-runs';
import type { SpawnOrder } from '../runner-protocol';
import { acpEvents } from './acp-events';
import type {
	ApprovalDecision,
	ApprovalRequest,
	Executor,
	ExecutorFacts,
	ExecutorIo,
	RunContext
} from './contract';

export type AcpOptions = Record<string, never>;

export function acpExecutor(db: DatabaseSync): Executor {
	return { execute: (run, io) => new AcpRun(db, run, io).work() };
}

// ---- the policy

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

// ---- questions of the agent

/** Which option of the agent answers a decision; never `allow_always`, which would outlive the question. */
const ANSWERS: Record<ApprovalDecision, string[]> = {
	allow_once: ['allow_once'],
	allow_always: ['allow_once'],
	reject: ['reject_once', 'reject_always'],
	cancelled: []
};
const CANCELLED: acp.RequestPermissionResponse = { outcome: { outcome: 'cancelled' } };

function answerWith(decision: ApprovalDecision, options: unknown): acp.RequestPermissionResponse {
	const offered = (Array.isArray(options) ? options : []) as Partial<acp.PermissionOption>[];
	const option = ANSWERS[decision]
		.map((kind) => offered.find((entry) => entry?.kind === kind))
		.find((entry) => typeof entry?.optionId === 'string');
	return option ? { outcome: { outcome: 'selected', optionId: option.optionId! } } : CANCELLED;
}

/** Only the request's own input tells what the machine judged; an older one of the call may name other files. */
const hasOwnInput = (toolCall: acp.ToolCallUpdate) => {
	const input: unknown = toolCall.rawInput;
	return (
		typeof input === 'object' &&
		input !== null &&
		!Array.isArray(input) &&
		Object.keys(input).length > 0
	);
};

type Question = { id: string; input: unknown; title: unknown; kind: unknown; changed: boolean };

const changes = (update: acp.ToolCallUpdate, asked: Question) =>
	update.status === 'completed' ||
	update.status === 'failed' ||
	(update.rawInput != null && !isDeepStrictEqual(update.rawInput, asked.input)) ||
	(update.title != null && update.title !== asked.title) ||
	(update.kind != null && update.kind !== asked.kind);

// ---- the run

type MachineWire = { machine: MachineRun; stream: acp.Stream };

/** The run on its machine as an ACP stream, which closes once the machine reports the end. */
function openWire(
	machine: string,
	spawn: SpawnOrder,
	signal: AbortSignal,
	arrived: RunHooks['onMessage']
): MachineWire {
	let incoming!: ReadableStreamDefaultController<acp.AnyMessage>;
	let closed = false;
	const readable = new ReadableStream<acp.AnyMessage>({
		start: (c) => void (incoming = c),
		// the SDK cancels the stream once it closes its connection
		cancel: () => void (closed = true)
	});
	const run = runnerChannel().openRun(machine, spawn, {
		signal,
		onMessage: (message, inWorktree) => {
			if (closed) return;
			arrived(message, inWorktree);
			incoming.enqueue(message as acp.AnyMessage);
		}
	});
	// after every message that arrived before the end, so an answer is read before the stream closes
	const close = () => {
		if (closed) return;
		closed = true;
		incoming.close();
	};
	run.ended.then(close, close);
	const writable = new WritableStream<acp.AnyMessage>({ write: (message) => run.send(message) });
	return { machine: run, stream: { readable, writable } };
}

const reportedEnd = (end: RunEnd) =>
	end.type === 'refused' ? runFailure(end.code) : endedFailure(end);

const ENDINGS: Partial<Record<acp.StopReason, 'end_turn' | 'turn_limit'>> = {
	end_turn: 'end_turn',
	max_turn_requests: 'turn_limit'
};
// studio did not cancel, so `cancelled` is an error of the agent
const FAILED_STOPS: Partial<Record<acp.StopReason, string>> = {
	refusal: 'agent_refusal',
	max_tokens: 'agent_output_limit'
};

const textBlock = (text: string): acp.ContentBlock => ({ type: 'text', text });

class AcpRun {
	readonly #db: DatabaseSync;
	readonly #run: RunContext;
	readonly #io: ExecutorIo;
	readonly #turn: ReturnType<typeof acpEvents>;
	/** JSON-RPC ids of the permission requests whose files the machine found in the worktree. */
	readonly #inWorktree = new Set<unknown>();
	readonly #questions = new Set<Question>();
	#failure?: unknown;
	#machine!: MachineRun;
	/** How the machine ended the run by itself; unset while the agent is still there. */
	#end?: RunEnd | { lost: unknown };

	constructor(db: DatabaseSync, run: RunContext, io: ExecutorIo) {
		this.#db = db;
		this.#run = run;
		this.#io = io;
		this.#turn = acpEvents(io);
	}

	async work(): Promise<ExecutorFacts> {
		const prompt = assemblePrompt(this.#db, this.#run);
		const { machine, stream } = this.#open();
		this.#machine = machine;
		machine.ended.then(
			(end) => (this.#end = end),
			(lost) => (this.#end = { lost })
		);
		try {
			await this.#start(machine);
			const session = (agent: acp.ClientContext) => this.#session(agent, prompt);
			const facts = await this.#client().connectWith(stream, session);
			if (this.#failure) throw this.#failure;
			return facts;
		} catch (err) {
			throw this.#failure ?? this.#reasonFor(err);
		} finally {
			machine.end();
			await machine.ended.catch(() => {});
		}
	}

	/** What broke the session: the end of the machine's run if it came first, else what the agent answered. */
	#reasonFor(err: unknown) {
		const end = this.#end;
		if (end) return 'lost' in end ? end.lost : reportedEnd(end);
		return err instanceof acp.RequestError ? runFailure('agent_error') : err;
	}

	/** The run cannot go on: its agent is ended, which closes the stream and rejects what waits for an answer. */
	#fail(err: unknown) {
		this.#failure ??= err;
		this.#machine.end();
	}

	#open(): MachineWire {
		const { id, ticketId, projectId, token, profile } = this.#run;
		const spawn = {
			run: id,
			workspace: getWorkspace(this.#db, projectId)!.workspace,
			ticket: board.ticket(this.#db, ticketId).ref,
			agent: profile.agent!,
			token
		};
		const machine = profile.pool.slice(RUNNER_POOL_PREFIX.length);
		return openWire(machine, spawn, this.#io.signal, (message, inWorktree) => {
			if (inWorktree === true) this.#inWorktree.add(message.id);
			else this.#inWorktree.delete(message.id);
		});
	}

	async #start(machine: MachineRun) {
		const first = await machine.spawned;
		if (first.type !== 'spawned') throw reportedEnd(first);
		setRunBranch(this.#db, this.#run.id, first.branch);
	}

	#client() {
		// raw: the SDK's schema would drop fields such as `truncated`, and nothing here trusts a field anyway
		return acp
			.client()
			.onNotification(
				'session/update',
				(params) => params as acp.SessionNotification,
				({ params }) => this.#update(params?.update)
			)
			.onRequest(
				'session/request_permission',
				(params) => params as acp.RequestPermissionRequest,
				({ params, requestId }) => this.#permission(params, requestId)
			);
	}

	#update(update: acp.SessionUpdate) {
		if (this.#io.signal.aborted) return; // the run has ended: `emit` throws
		try {
			this.#turn.update(update);
			if (update?.sessionUpdate === 'tool_call' || update?.sessionUpdate === 'tool_call_update')
				this.#noteChange(update);
		} catch (err) {
			this.#fail(err);
		}
	}

	#noteChange(update: acp.ToolCallUpdate) {
		for (const question of this.#questions)
			if (question.id === update.toolCallId && changes(update, question)) question.changed = true;
	}

	async #permission(params: acp.RequestPermissionRequest, requestId: unknown) {
		try {
			const toolCall = params?.toolCall;
			const asked = this.#turn.permission(toolCall);
			if (!asked) return CANCELLED;
			this.#noteChange(toolCall);
			const inWorktree = this.#inWorktree.has(requestId) && hasOwnInput(toolCall);
			const decision = await this.#decide(toolCall, { ...asked, inWorktree });
			return answerWith(decision, params.options);
		} catch (err) {
			this.#fail(err);
			return CANCELLED;
		}
	}

	/** `cancelled` when the call changes or ends while the decision is open: it would be about something else. */
	async #decide(toolCall: acp.ToolCallUpdate, request: ApprovalRequest): Promise<ApprovalDecision> {
		const question: Question = {
			id: toolCall.toolCallId,
			input: toolCall.rawInput ?? request.input,
			title: toolCall.title ?? request.title,
			kind: toolCall.kind ?? request.kind,
			changed: false
		};
		this.#questions.add(question);
		try {
			const decision = await this.#io.approval(request);
			return question.changed ? 'cancelled' : decision;
		} finally {
			this.#questions.delete(question);
		}
	}

	async #session(agent: acp.ClientContext, prompt: AssembledPrompt): Promise<ExecutorFacts> {
		await agent.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
		// the machine sets the folder and the MCP server itself
		const session = await agent.request('session/new', { cwd: '.', mcpServers: [] });
		const { sessionId, modes } = session;
		if (modes && modes.currentModeId !== 'default')
			await agent.request('session/set_mode', { sessionId, modeId: 'default' });
		this.#logPrompt(prompt);
		const response = await agent.request('session/prompt', {
			sessionId,
			prompt: [textBlock(prompt.system), textBlock(prompt.user)]
		});
		const report = this.#turn.end(response);
		const ending = ENDINGS[response.stopReason];
		if (ending) return { ending, ...report };
		throw runFailure(FAILED_STOPS[response.stopReason] ?? 'agent_error');
	}

	#logPrompt({ estimate, blocks }: AssembledPrompt) {
		this.#io.emit({ type: 'log', payload: { kind: 'prompt', estimate, blocks } });
	}
}
