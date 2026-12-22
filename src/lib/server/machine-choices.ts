import type { DatabaseSync } from 'node:sqlite';
import { choiceValue, type MachineChoice, type MachineChoices } from '#lib/machine-choice.ts';
import { listRunners } from './domain/runners';
import { isMachineKey } from './domain/runs';
import { runnerChannel } from './runner-channel';

export function machineChoices(
	db: DatabaseSync,
	kind: 'agents' | 'workspaces',
	saved: MachineChoice | null = null
): MachineChoices {
	const connected = runnerChannel().connected();
	const options = [...connected]
		.flatMap(([machine, runner]) =>
			runner[kind].filter(isMachineKey).map((name) => ({ machine, name }))
		)
		.sort((a, b) => a.machine.localeCompare(b.machine) || a.name.localeCompare(b.name));
	if (saved && !options.some((option) => choiceValue(option) === choiceValue(saved)))
		options.unshift(saved);
	return {
		paired: listRunners(db).length > 0,
		connected: connected.size > 0,
		options,
		away: saved && !connected.has(saved.machine) ? saved.machine : null
	};
}

/** The offered choice a form sent back; a value that was never offered is none. */
export const chosen = ({ options }: MachineChoices, value: string) =>
	options.find((option) => choiceValue(option) === value);
