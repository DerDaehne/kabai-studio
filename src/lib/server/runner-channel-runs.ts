// The runs studio has opened on one connection of a machine, and how each of them settles.
import { DomainError } from './domain/error';
import {
	DEAD_MAN_GRACE_MS,
	DEAD_MAN_MS,
	errorKind,
	guarded,
	type AcpMessage,
	type EndedFrame,
	type RefusedFrame,
	type RunnerAcpFrame,
	type RunnerFrame,
	type ServerFrame,
	type SpawnOrder,
	type SpawnedFrame
} from './runner-protocol';

/** How long a machine has to report the end of a run after `end()` or an abort. */
export const END_GRACE_MS = 10_000;
/** How long a lost run stays open: past the deadline by which the server has failed it with its own reason. */
export const LOSS_GRACE_MS = DEAD_MAN_MS + DEAD_MAN_GRACE_MS + 5_000;

export type RunEnd = EndedFrame | RefusedFrame;

export type RunHooks = {
	onMessage: (message: AcpMessage, inWorktree?: boolean) => void;
	/** The run is over for studio: `ended` then settles within `END_GRACE_MS`, whatever the machine does. */
	signal: AbortSignal;
};

export type MachineRun = {
	/** The end itself when the run ends without having spawned. */
	spawned: Promise<SpawnedFrame | RunEnd>;
	/**
	 * Settles for good: with the machine's `ended` or `refused`, or rejected with `runner_disconnected` (lost connection,
	 * at the latest after `LOSS_GRACE_MS`) or `runner_unresponsive` (no answer within `END_GRACE_MS`).
	 */
	ended: Promise<RunEnd>;
	send: (message: AcpMessage) => void;
	/** Asks the machine to end the agent. */
	end: () => void;
};

export const disconnected = (machine: string) =>
	new DomainError(
		'runner_disconnected',
		`Rechner „${machine}“ ist nicht verbunden.`,
		'Rechner wieder verbinden (dort `kabai-studio runner start`) und den Durchlauf neu starten.'
	);

const unresponsive = (machine: string) =>
	new DomainError(
		'runner_unresponsive',
		`Rechner „${machine}“ hat das Ende des Durchlaufs nicht gemeldet.`,
		'Dort `kabai-studio runner start` neu starten und den Durchlauf neu starten.'
	);

type OpenRun = {
	spawned: PromiseWithResolvers<SpawnedFrame | RunEnd>;
	ended: PromiseWithResolvers<RunEnd>;
	hooks: RunHooks;
	onAbort: () => void;
	hasSpawned: boolean;
	timer?: ReturnType<typeof setTimeout>;
};

export class ConnectionRuns {
	private readonly openRuns = new Map<number, OpenRun>();
	private readonly machine: string;
	private readonly transmit: (frame: ServerFrame) => void;
	private isLost = false;

	constructor(machine: string, transmit: (frame: ServerFrame) => void) {
		this.machine = machine;
		this.transmit = transmit;
	}

	open(order: SpawnOrder, hooks: RunHooks): MachineRun {
		const id = order.run;
		hooks.signal.throwIfAborted();
		if (this.openRuns.has(id)) throw new Error(`run ${id} is already open on this machine`);
		const run = this.track(id, hooks);
		this.transmit({ type: 'spawn', ...order });
		return {
			spawned: run.spawned.promise,
			ended: run.ended.promise,
			send: (message) => this.sendTo(id, { type: 'acp', run: id, message }),
			end: () => this.end(id)
		};
	}

	/** A frame for a run that is unknown here or has ended is dropped. */
	receive(frame: RunnerFrame) {
		const run = this.openRuns.get(frame.run);
		if (!run) return;
		if (frame.type === 'acp') return this.deliver(frame.run, run, frame);
		if (frame.type === 'spawned') {
			run.hasSpawned = true;
			return run.spawned.resolve(frame);
		}
		if (frame.type === 'refused' && run.hasSpawned) return;
		this.forget(frame.run, run);
		run.spawned.resolve(frame);
		run.ended.resolve(frame);
	}

	/** The connection is gone: nothing more arrives, so every run now only waits for someone to say why it ends. */
	lose() {
		this.isLost = true;
		for (const [id, run] of this.openRuns) {
			if (run.hooks.signal.aborted) this.reject(id, disconnected(this.machine));
			else this.expire(id, LOSS_GRACE_MS, disconnected(this.machine));
		}
	}

	/** Rejects what is still open of a lost connection. */
	fail() {
		for (const id of this.openRuns.keys()) this.reject(id, disconnected(this.machine));
	}

	private track(id: number, hooks: RunHooks): OpenRun {
		const run: OpenRun = {
			spawned: Promise.withResolvers(),
			ended: Promise.withResolvers(),
			hooks,
			onAbort: () => this.abandon(id),
			hasSpawned: false
		};
		// a caller may await only one of the two; the other's rejection must not take the server down
		run.spawned.promise.catch(() => {});
		run.ended.promise.catch(() => {});
		hooks.signal.addEventListener('abort', run.onAbort, { once: true });
		this.openRuns.set(id, run);
		return run;
	}

	private deliver(id: number, run: OpenRun, { message, inWorktree }: RunnerAcpFrame) {
		guarded(
			() => run.hooks.onMessage(message, inWorktree),
			(err) => this.drop(id, errorKind(err))
		);
	}

	/** The listener failed on a message, so this run cannot go on; the others and the connection are untouched. */
	private drop(id: number, kind: string) {
		if (!this.openRuns.has(id)) return;
		console.error(`runner channel: run ${id} could not take a message from its machine (${kind})`);
		this.sendTo(id, { type: 'end', run: id });
		this.reject(
			id,
			new DomainError(
				'runner_message_failed',
				`Eine Nachricht von Rechner „${this.machine}“ konnte nicht verarbeitet werden.`,
				'Den Durchlauf neu starten.'
			)
		);
	}

	private end(id: number) {
		if (this.isLost) return this.reject(id, disconnected(this.machine));
		this.sendTo(id, { type: 'end', run: id });
		this.abandon(id);
	}

	/** Studio is done with the run: the machine gets a moment to report the end, then the run is given up. */
	private abandon(id: number) {
		if (this.isLost) return this.reject(id, disconnected(this.machine));
		this.expire(id, END_GRACE_MS, unresponsive(this.machine));
	}

	// the first deadline stands: a later `end()` or loss never lengthens it
	private expire(id: number, ms: number, error: DomainError) {
		const run = this.openRuns.get(id);
		if (!run) return;
		run.timer ??= setTimeout(() => {
			this.sendTo(id, { type: 'end', run: id });
			this.reject(id, error);
		}, ms);
		run.timer.unref();
	}

	private reject(id: number, error: DomainError) {
		const run = this.openRuns.get(id);
		if (!run) return;
		this.forget(id, run);
		run.spawned.reject(error);
		run.ended.reject(error);
	}

	private forget(id: number, run: OpenRun) {
		clearTimeout(run.timer);
		run.hooks.signal.removeEventListener('abort', run.onAbort);
		this.openRuns.delete(id);
	}

	private sendTo(id: number, frame: ServerFrame) {
		if (this.openRuns.has(id)) this.transmit(frame);
	}
}
