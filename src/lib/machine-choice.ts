/** An agent or workspace a machine offers in its runner.json, named by the two keys studio knows. */
export type MachineChoice = { machine: string; name: string };

export type MachineChoices = {
	paired: boolean;
	connected: boolean;
	/** What connected machines report now, plus the saved choice even if its machine is away. */
	options: MachineChoice[];
	/** Why the saved choice cannot work as it stands: its machine is away or no longer paired, or dropped the key. */
	problem: (MachineChoice & { kind: 'unpaired' | 'away' | 'gone' }) | null;
};

/** The value of a select option; keys may contain any separator, so it is not a joined string. */
export const choiceValue = ({ machine, name }: MachineChoice) => JSON.stringify([machine, name]);
