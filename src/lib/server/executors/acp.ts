// Runs a coding agent on a paired machine over ACP: one session per run, translated by `acp-events`. The machine and
// the agent are not trusted: every way out of a run ends the agent and waits for the machine to say so.
import * as acp from '@agentclientprotocol/sdk';
import type { DatabaseSync } from 'node:sqlite';
import { assemblePrompt, type AssembledPrompt } from '../agents/prompt';
import * as board from '../domain/board';
import { getWorkspace, RUNNER_POOL_PREFIX, setRunBranch } from '../domain/runs';
import { runnerChannel } from '../runner-channel';
import type { MachineRun } from '../runner-channel-runs';
import type { SpawnOrder } from '../runner-protocol';
import { acpEvents } from './acp-events';
import type { Executor, ExecutorFacts, ExecutorIo, RunContext } from './contract';

export type AcpOptions = Record<string, never>;

export function acpExecutor(db: DatabaseSync): Executor {
	return { execute: (run, io) => new AcpRun(db, run, io).work() };
}

type MachineWire = { machine: MachineRun; stream: acp.Stream };

/** The run on its machine as an ACP stream, which closes once the machine reports the end. */
function openWire(machine: string, spawn: SpawnOrder, signal: AbortSignal): MachineWire {
	let incoming!: ReadableStreamDefaultController<acp.AnyMessage>;
	let closed = false;
	const readable = new ReadableStream<acp.AnyMessage>({
		start: (c) => void (incoming = c),
		// the SDK cancels the stream once it closes its connection
		cancel: () => void (closed = true)
	});
	const run = runnerChannel().openRun(machine, spawn, {
		signal,
		onMessage: (message) => {
			if (!closed) incoming.enqueue(message as acp.AnyMessage);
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

const textBlock = (text: string): acp.ContentBlock => ({ type: 'text', text });

class AcpRun {
	readonly #db: DatabaseSync;
	readonly #run: RunContext;
	readonly #io: ExecutorIo;
	readonly #turn: ReturnType<typeof acpEvents>;

	constructor(db: DatabaseSync, run: RunContext, io: ExecutorIo) {
		this.#db = db;
		this.#run = run;
		this.#io = io;
		this.#turn = acpEvents(io);
	}

	async work(): Promise<ExecutorFacts> {
		const prompt = assemblePrompt(this.#db, this.#run);
		const { machine, stream } = this.#open();
		try {
			await this.#start(machine);
			return await this.#client().connectWith(stream, (agent) => this.#session(agent, prompt));
		} finally {
			machine.end();
			await machine.ended.catch(() => {});
		}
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
		return openWire(profile.pool.slice(RUNNER_POOL_PREFIX.length), spawn, this.#io.signal);
	}

	async #start(machine: MachineRun) {
		const first = await machine.spawned;
		if (first.type !== 'spawned')
			throw new Error(`the machine did not start the run: ${first.type}`);
		setRunBranch(this.#db, this.#run.id, first.branch);
	}

	#client() {
		return acp.client().onNotification(
			'session/update',
			// raw: the SDK's schema would drop `truncated`, and the translation trusts no field anyway
			(params) => params as acp.SessionNotification,
			({ params }) => this.#turn.update(params.update)
		);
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
		return { ending: 'end_turn', ...this.#turn.end(response) };
	}

	#logPrompt({ estimate, blocks }: AssembledPrompt) {
		this.#io.emit({ type: 'log', payload: { kind: 'prompt', estimate, blocks } });
	}
}
