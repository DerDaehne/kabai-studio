// The runs studio has opened on one connection of a machine, and what becomes of them when it is lost.
import { DomainError } from './domain/error';
import type {
	AcpMessage,
	EndedFrame,
	RefusedFrame,
	RunnerFrame,
	ServerFrame,
	SpawnOrder,
	SpawnedFrame
} from './runner-protocol';

export type RunEnd = EndedFrame | RefusedFrame;

export type MachineRun = {
	/** The end itself when the run ends without having spawned. */
	spawned: Promise<SpawnedFrame | RunEnd>;
	/**
	 * Both promises reject with `runner_disconnected` once the connection is lost and either the machine is back or `end()`
	 * is called; until then whoever watches the machine decides how the run ends.
	 */
	ended: Promise<RunEnd>;
	send: (message: AcpMessage) => void;
	onMessage: (listener: (message: AcpMessage, inWorktree?: boolean) => void) => void;
	/** Asks the machine to end the agent; `ended` settles when it has. */
	end: () => void;
};

export const disconnected = (machine: string) =>
	new DomainError(
		'runner_disconnected',
		`Rechner „${machine}“ ist nicht verbunden.`,
		'Rechner wieder verbinden (dort `kabai-studio runner start`) und den Run neu starten.'
	);

type OpenRun = {
	spawned: PromiseWithResolvers<SpawnedFrame | RunEnd>;
	ended: PromiseWithResolvers<RunEnd>;
	listener?: (message: AcpMessage, inWorktree?: boolean) => void;
	hasSpawned: boolean;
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

	open(order: SpawnOrder): MachineRun {
		const run: OpenRun = {
			spawned: Promise.withResolvers(),
			ended: Promise.withResolvers(),
			hasSpawned: false
		};
		// a caller may await only one of the two; the other's rejection must not take the server down
		run.spawned.promise.catch(() => {});
		run.ended.promise.catch(() => {});
		this.openRuns.set(order.run, run);
		this.transmit({ type: 'spawn', ...order });
		const id = order.run;
		return {
			spawned: run.spawned.promise,
			ended: run.ended.promise,
			send: (message) => this.sendTo(id, { type: 'acp', run: id, message }),
			onMessage: (listener) => (run.listener = listener),
			end: () => (this.isLost ? this.fail() : this.sendTo(id, { type: 'end', run: id }))
		};
	}

	/** A frame for a run that is unknown here or has ended is dropped. */
	receive(frame: RunnerFrame) {
		const run = this.openRuns.get(frame.run);
		if (!run) return;
		if (frame.type === 'acp') return run.listener?.(frame.message, frame.inWorktree);
		if (frame.type === 'spawned') {
			run.hasSpawned = true;
			return run.spawned.resolve(frame);
		}
		if (frame.type === 'refused' && run.hasSpawned) return;
		this.openRuns.delete(frame.run);
		run.spawned.resolve(frame);
		run.ended.resolve(frame);
	}

	lose() {
		this.isLost = true;
	}

	fail() {
		for (const run of this.openRuns.values()) {
			run.spawned.reject(disconnected(this.machine));
			run.ended.reject(disconnected(this.machine));
		}
		this.openRuns.clear();
	}

	private sendTo(id: number, frame: ServerFrame) {
		if (!this.isLost && this.openRuns.has(id)) this.transmit(frame);
	}
}
