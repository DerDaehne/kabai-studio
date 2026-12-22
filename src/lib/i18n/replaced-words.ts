// The words the interface no longer uses, shared by the catalogue guard and the browser test of the pages.
export type Banned = { word: string; pattern: RegExp };

const asWord = (source: string, flags = 'iu') =>
	new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, flags);
const banned = (word: string, source: string, flags?: string): Banned => ({
	word,
	pattern: asWord(source, flags)
});

export const GERMAN: Banned[] = [
	banned('Takt', 'takts?'),
	banned('Run', 'runs?'),
	banned('Akte', 'akten?'),
	banned('Spur', 'spur(en)?'),
	banned('betrieb', 'betrieb', 'u'),
	banned('Kritik', 'kritik\\p{L}*|kritisier\\p{L}*'),
	banned('Abnahme', 'abnahme\\p{L}*|abnehm\\p{L}*|abnimm\\p{L}*|abgenommen\\p{L}*'),
	banned('Not-Aus', 'not-aus'),
	banned('Queue', 'queue'),
	banned('pausiert', 'pausier\\p{L}*'),
	{ word: 'los', pattern: /^los$|„los“/iu },
	{ word: 'hält', pattern: /^hält$/iu }
];

export const ENGLISH: Banned[] = [
	banned('Takt', 'takts?'),
	banned('run file', 'run (file|record)s?'),
	banned('trace', 'traces?'),
	banned('operations', 'operations'),
	banned('critique', 'critique\\p{L}*|criticis\\p{L}*'),
	banned('accept', 'accept\\p{L}*'),
	banned('emergency stop', 'emergency stop'),
	banned('queue', 'queued?'),
	{ word: 'holds', pattern: /^holds$/iu }
];
