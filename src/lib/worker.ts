import { t } from '#lib/i18n/t.ts';

/** A profile as the human reads it: its name and where it works; `machine` is set for coding agents. */
export type Worker = { name: string; machine: string | null; local: boolean };

const placeText = ({ machine, local }: Worker) => {
	if (machine !== null) return t('worker.onMachine', { machine });
	return t(local ? 'start.location.lokal' : 'start.location.online');
};

export const workerText = (worker: Worker) => `${worker.name} · ${placeText(worker)}`;
