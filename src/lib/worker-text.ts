import { t } from '#lib/i18n/t.ts';
import type { PlannedWorker, Worker } from '#lib/worker.ts';

/** The server passes its own translator, as it knows the language of the request. */
type Say = typeof t;

const placeText = ({ machine, local }: Worker, say: Say) => {
	if (machine !== null) return say('worker.onMachine', { machine });
	return say(local ? 'start.location.lokal' : 'start.location.online');
};

export const workerText = (worker: Worker, say: Say = t) =>
	`${worker.name} · ${placeText(worker, say)}`;

/** Who starts, who implements and who else goes on, as far as a plan names them. */
export function planText(
	lead: 'board.startsWith' | 'board.worksWith',
	[first, ...later]: PlannedWorker[],
	say: Say = t
): string {
	if (!first) return '';
	const names = (workers: Worker[]) => workers.map((worker) => workerText(worker, say)).join(', ');
	const coders = later.filter((worker) => worker.machine !== null);
	const others = later.filter((worker) => worker.machine === null);
	const sentences = [
		say(lead, { worker: workerText(first, say) }),
		coders.length && say('board.implementsWith', { worker: names(coders) }),
		others.length && say('board.thenWith', { workers: names(others) })
	];
	return sentences.filter(Boolean).join('. ');
}
