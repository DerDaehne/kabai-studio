/** An agent or workspace a machine offers in its runner.json, named by the two keys studio knows. */
export type MachineChoice = { machine: string; name: string };

export type MachineChoices = {
	paired: boolean;
	connected: boolean;
	/** What connected machines report now, plus the saved choice even if its machine is away. */
	options: MachineChoice[];
	/** The saved choice's machine, if it is not connected. */
	away: string | null;
};

/** The value of a select option; keys may contain any separator, so it is not a joined string. */
export const choiceValue = ({ machine, name }: MachineChoice) => JSON.stringify([machine, name]);
