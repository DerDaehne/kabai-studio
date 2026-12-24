// Runs a coding agent on a paired machine over ACP: one session per run, translated by `acp-events`. The machine and
// the agent are not trusted: every way out of a run ends the agent and waits for the machine to say so.
import * as acp from '@agentclientprotocol/sdk';
import type { DatabaseSync } from 'node:sqlite';
import { assemblePrompt, type AssembledPrompt } from '../agents/prompt';
import { resultPayload } from '../domain/agent-result';
import * as board from '../domain/board';
import { getWorkspace, RUNNER_POOL_PREFIX, setRunBranch } from '../domain/runs';
import { runnerChannel } from '../runner-channel';
import type { MachineRun, RunEnd, RunHooks } from '../runner-channel-runs';
import type { SpawnOrder } from '../runner-protocol';
import { INACTIVITY_LIMIT_MS } from '../../agents/model-catalog';
import {
	answerWith,
	CANCELLED,
	changes,
	namesEveryPath,
	pathsOf,
	questionAbout,
	type Question
} from './acp-approval';
import { acpEvents, type TurnFacts } from './acp-events';
import { endedFailure, runFailure } from './acp-failures';
import type {
	ApprovalDecision,
	ApprovalRequest,
	Executor,
	ExecutorFacts,
	ExecutorIo,
	RunContext
} from './contract';

/** How long an agent gets to stop after `session/cancel` before the machine ends it. */
export const CANCEL_GRACE_MS = 2000;
/** How long a tool may run without a message; one that never ends would keep its slot and hold up parking. */
export const TOOL_SILENCE_LIMIT_MS = 60 * 60_000;

export function acpExecutor(db: DatabaseSync): Executor {
	return { execute: (run, io) => new AcpRun(db, run, io).work() };
}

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

// maps, since the stop reason is whatever the agent sends
const ENDINGS = new Map<string, 'end_turn' | 'turn_limit'>([
	['end_turn', 'end_turn'],
	['max_turn_requests', 'turn_limit']
]);
// studio did not cancel, so `cancelled` is an error of the agent, unless it follows a refusal
const FAILED_STOPS = new Map([
	['refusal', 'agent_refusal'],
	['max_tokens', 'agent_output_limit']
]);

const MAX_REFUSED_ACTION = 200;
/** The agent's own words for what it wanted to do, as one short line. */
const namedAction = ({ title, kind }: ApprovalRequest) =>
	(title.replace(/\s+/g, ' ').trim() || kind).slice(0, MAX_REFUSED_ACTION);

/** Whether the agent goes on with something else, so that a refusal no longer explains how it ends. */
const movesOn = (update: acp.SessionUpdate, refusedCall: string) =>
	update?.sessionUpdate === 'agent_message_chunk' ||
	update?.sessionUpdate === 'agent_thought_chunk' ||
	(update?.sessionUpdate === 'tool_call' && update.toolCallId !== refusedCall);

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

	/** Tool calls the agent has not finished: silence is normal while one runs. */
	readonly #openCalls = new Set<string>();
	#session?: { agent: acp.ClientContext; sessionId: string };
	/** Calls studio did not allow: they do not run, whatever the agent still says about them. */
	readonly #refused = new Set<string>();
	/** The last refusal, as long as the agent has not gone on after it. */
	#lastRefusal?: { toolCallId: string; action: string };
	#parking = false;
	/** The run is over: nothing starts a timer anymore. */
	#over = false;
	/** What the answered turn reported. */
	#report?: TurnFacts;
	#silence?: ReturnType<typeof setTimeout>;
	#grace?: ReturnType<typeof setTimeout>;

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
		const unwatch = this.#watch(machine);
		try {
			await this.#start(machine);
			const session = (agent: acp.ClientContext) => this.#converse(agent, prompt);
			const facts = await this.#client().connectWith(stream, session);
			if (this.#failure) throw this.#failure;
			return facts;
		} catch (err) {
			// an agent that does not answer the cancel is ended, and the run is parked all the same
			if (this.#parking && !this.#failure)
				return { ending: 'parked', ...(this.#report ?? this.#turn.end()) };
			this.#keepFailedTurn();
			throw this.#failure ?? this.#reasonFor(err);
		} finally {
			unwatch();
			machine.end();
			await this.#keepResult(machine);
		}
	}

	/** Waits for the machine to report the end and stores what the agent left; an aborted or lost run has nothing. */
	async #keepResult(machine: MachineRun) {
		const end = await machine.ended.catch(() => undefined);
		if (this.#io.signal.aborted || end?.type !== 'ended' || end.result === undefined) return;
		const payload = resultPayload(this.#machineName(), end.result);
		this.#io.emit({ type: 'log', key: 'result', payload });
	}

	#machineName() {
		return this.#run.profile.pool.slice(RUNNER_POOL_PREFIX.length);
	}

	/** Follows what can end the run from outside; the returned function stops it. */
	#watch(machine: MachineRun) {
		machine.ended.then(
			(end) => (this.#end = end),
			(lost) => (this.#end = { lost })
		);
		const abort = () => this.#abort();
		const park = () => this.#cancelForPark();
		this.#io.signal.addEventListener('abort', abort, { once: true });
		this.#io.park.addEventListener('abort', park, { once: true });
		this.#awaitSignOfLife();
		return () => {
			this.#over = true;
			this.#io.signal.removeEventListener('abort', abort);
			this.#io.park.removeEventListener('abort', park);
			clearTimeout(this.#silence);
			clearTimeout(this.#grace);
		};
	}

	#abort() {
		if (this.#session) this.#cancelSession();
		else this.#machine.end();
	}

	/** Parks between tool calls: a tool that runs is finished first. */
	#cancelForPark() {
		if (!this.#io.park.aborted || this.#parking) return;
		if (!this.#session || this.#openCalls.size) return;
		this.#parking = true;
		this.#cancelSession();
	}

	#cancelSession() {
		if (this.#over) return;
		const { agent, sessionId } = this.#session!;
		// the machine may be gone already; `end` follows either way
		void agent.notify('session/cancel', { sessionId }).catch(() => {});
		this.#grace ??= setTimeout(() => this.#machine.end(), CANCEL_GRACE_MS);
	}

	#awaitSignOfLife() {
		clearTimeout(this.#silence);
		if (this.#over || this.#questions.size) return;
		const [code, limit] = this.#openCalls.size
			? ['agent_tool_inactive', TOOL_SILENCE_LIMIT_MS]
			: ['agent_inactive', INACTIVITY_LIMIT_MS];
		const fail = () => this.#fail(runFailure(code, { minutes: limit / 60_000 }));
		this.#silence = setTimeout(fail, limit);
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
		return openWire(this.#machineName(), spawn, this.#io.signal, (message, inWorktree) => {
			this.#awaitSignOfLife();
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
			if (this.#lastRefusal && movesOn(update, this.#lastRefusal.toolCallId))
				this.#lastRefusal = undefined;
			if (update?.sessionUpdate === 'tool_call' || update?.sessionUpdate === 'tool_call_update') {
				this.#noteChange(update);
				this.#followCall(update);
			}
		} catch (err) {
			this.#fail(err);
		}
	}

	#followCall(update: Extract<acp.SessionUpdate, { toolCallId: string }>) {
		const { toolCallId, status, sessionUpdate } = update;
		if (status === 'completed' || status === 'failed') this.#openCalls.delete(toolCallId);
		else if ((status || sessionUpdate === 'tool_call') && !this.#refused.has(toolCallId))
			this.#openCalls.add(toolCallId);
		this.#awaitSignOfLife();
		this.#cancelForPark();
	}

	#noteChange(update: acp.ToolCallUpdate) {
		for (const question of this.#questions)
			if (question.id === update.toolCallId && changes(update, question)) question.changed = true;
	}

	async #permission(params: acp.RequestPermissionRequest, requestId: unknown) {
		if (this.#io.signal.aborted) return CANCELLED;
		try {
			const toolCall = params?.toolCall;
			const confirmed = this.#inWorktree.has(requestId) ? pathsOf(toolCall) : [];
			const asked = this.#turn.permission(toolCall, confirmed);
			if (!asked) return CANCELLED;
			this.#noteChange(toolCall);
			const inWorktree = this.#inWorktree.has(requestId) && namesEveryPath(toolCall);
			const decision = await this.#decide(toolCall, { ...asked, inWorktree });
			const answer = answerWith(decision, params.options);
			const runs = decision.startsWith('allow') && answer !== CANCELLED;
			const { toolCallId } = toolCall;
			this.#lastRefusal = runs ? undefined : { toolCallId, action: namedAction(asked) };
			this.#noteAnswer(toolCallId, runs);
			return answer;
		} catch (err) {
			this.#fail(err);
			return CANCELLED;
		}
	}

	/** A call that does not run keeps neither the silence limit nor parking waiting. */
	#noteAnswer(toolCallId: string, runs: boolean) {
		// an allowed call counts as open already, unless it was refused before
		if (runs && !this.#refused.delete(toolCallId)) return;
		if (runs) this.#openCalls.add(toolCallId);
		else {
			this.#refused.add(toolCallId);
			this.#openCalls.delete(toolCallId);
		}
		this.#awaitSignOfLife();
		this.#cancelForPark();
	}

	/** `cancelled` when the call changes or ends while the decision is open: it would be about something else. */
	async #decide(toolCall: acp.ToolCallUpdate, request: ApprovalRequest): Promise<ApprovalDecision> {
		const question = questionAbout(toolCall, request);
		this.#questions.add(question);
		this.#awaitSignOfLife();
		try {
			const decision = await this.#io.approval(request);
			return question.changed ? 'cancelled' : decision;
		} finally {
			this.#questions.delete(question);
			this.#awaitSignOfLife();
		}
	}

	async #converse(agent: acp.ClientContext, prompt: AssembledPrompt): Promise<ExecutorFacts> {
		await agent.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
		// the machine sets the folder and the MCP server itself
		const session = await agent.request('session/new', { cwd: '.', mcpServers: [] });
		const { sessionId, modes } = session;
		this.#session = { agent, sessionId };
		if (modes && modes.currentModeId !== 'default')
			await agent.request('session/set_mode', { sessionId, modeId: 'default' });
		if (this.#io.park.aborted) return { ending: 'parked' };
		this.#logPrompt(prompt);
		const response = await agent.request('session/prompt', {
			sessionId,
			prompt: [textBlock(prompt.system), textBlock(prompt.user)]
		});
		return this.#facts(response);
	}

	#facts(response: acp.PromptResponse): ExecutorFacts {
		const report = (this.#report = this.#turn.end(response));
		if (response.stopReason === 'cancelled' && this.#parking)
			return { ending: 'parked', ...report };
		const ending = ENDINGS.get(response.stopReason);
		if (ending) return { ending, ...report };
		// some agents end their turn as cancelled when studio refuses them
		if (response.stopReason === 'cancelled' && this.#lastRefusal)
			throw runFailure('action_refused', { action: this.#lastRefusal.action });
		throw runFailure(FAILED_STOPS.get(response.stopReason) ?? 'agent_error');
	}

	/** A failed turn still shows what the agent said last and what it used. */
	#keepFailedTurn() {
		if (this.#io.signal.aborted) return; // the run has ended: `emit` throws
		const { usage } = this.#report ?? this.#turn.end();
		if (usage) this.#io.emit({ type: 'log', payload: { kind: 'usage' }, usage });
	}

	#logPrompt({ estimate, blocks }: AssembledPrompt) {
		this.#io.emit({ type: 'log', payload: { kind: 'prompt', estimate, blocks } });
	}
}
