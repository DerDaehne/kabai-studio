import type { MessageKey, MessageParams } from './i18n/index.ts';

/** A profile as the human reads it: `machine` is set for coding agents, `host` for a model that works online. */
export type Worker = { name: string; machine: string | null; local: boolean; host?: string };

/** Takes its translator, so that code without a page, such as the domain, can name a worker too. */
export function workerLabel(
	{ name, machine, local, host }: Worker,
	say: (key: MessageKey, params?: MessageParams) => string
) {
	const online = host ? say('worker.onlineAt', { host }) : say('start.location.online');
	const model = local ? say('start.location.lokal') : online;
	const place = machine === null ? model : say('worker.onMachine', { machine });
	return `${name} · ${place}`;
}

export type PlannedWorker = Worker & { id: number };

/** Everyone a start can put to work, each once: who starts, then the others of the chain. */
export const planFrom = (first: PlannedWorker | undefined, chain: PlannedWorker[]) =>
	first ? [first, ...chain.filter((worker) => worker.id !== first.id)] : chain;

/** What a page sends along with a start, so that the server can tell whether what it showed still holds. */
export const shownKey = (plan: PlannedWorker[]) => JSON.stringify(plan);
