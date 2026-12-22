import type { DatabaseSync } from 'node:sqlite';
import { choiceValue, type MachineChoice, type MachineChoices } from '#lib/machine-choice.ts';
import { listRunners } from './domain/runners';
import { runnerChannel } from './runner-channel';

export function machineChoices(
	db: DatabaseSync,
	kind: 'agents' | 'workspaces',
	saved: MachineChoice | null = null
): MachineChoices {
	const connected = runnerChannel().connected();
	const paired = listRunners(db).map((runner) => runner.name);
	const options = [...connected]
		.flatMap(([machine, runner]) =>
			runner[kind].map((name) => ({ machine, name }))
		)
		.sort((a, b) => a.machine.localeCompare(b.machine) || a.name.localeCompare(b.name));
	if (saved && !options.some((option) => choiceValue(option) === choiceValue(saved)))
		options.unshift(saved);
	return {
		paired: paired.length > 0,
		connected: connected.size > 0,
		options,
		problem: saved && problemWith(saved, paired, connected.get(saved.machine)?.[kind])
	};
}

/** `offered` are the keys of the saved choice's machine, undefined while it is not connected. */
function problemWith(
	saved: MachineChoice,
	paired: string[],
	offered: string[] | undefined
): MachineChoices['problem'] {
	if (!paired.includes(saved.machine)) return { ...saved, kind: 'unpaired' };
	if (!offered) return { ...saved, kind: 'away' };
	return offered.includes(saved.name) ? null : { ...saved, kind: 'gone' };
}

/** The offered choice a form sent back; a value that was never offered is none. */
export const chosen = ({ options }: MachineChoices, value: string) =>
	options.find((option) => choiceValue(option) === value);
