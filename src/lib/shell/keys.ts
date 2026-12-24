import type { MessageKey } from '#lib/i18n/index.ts';
import { isTicketPath } from '#lib/links.ts';

/**
 * Alternative key sequences sharing one meaning (`j`/`k`, `gs`), each in `KeyboardEvent.key` names plus `Ctrl+…` for
 * chords; `counted` keys accept a leading count such as `3j`.
 */
export type KeyHint = { keys: string[][]; label: MessageKey; counted?: boolean };

export type KeyGroup = Extract<MessageKey, `keys.group.${string}`>;

type KeyBinding = KeyHint & { group: KeyGroup };

/** Stands for any letter a–z in a sequence, such as the project letter after the leader. */
export const anyLetter = 'a–z';

const leader = ' ';

/**
 * Every key the router knows, in the order the `?` overview lists them. Views bind handlers to these actions; when
 * several bound actions share a key, the one listed first wins (Escape ends a search before it goes back).
 */
const keymapTable = {
	move: { group: 'keys.group.move', keys: [['j'], ['k']], label: 'keys.move', counted: true },
	side: { group: 'keys.group.move', keys: [['h'], ['l']], label: 'keys.side', counted: true },
	edge: { group: 'keys.group.move', keys: [['g', 'g'], ['G']], label: 'keys.edge', counted: true },
	group: {
		group: 'keys.group.move',
		keys: [['{'], ['}']],
		label: 'keys.group',
		counted: true
	},
	open: { group: 'keys.group.open', keys: [['Enter'], ['g', 'd']], label: 'keys.open' },
	endSearch: { group: 'keys.group.open', keys: [['Escape']], label: 'keys.endSearch' },
	back: { group: 'keys.group.open', keys: [['Escape']], label: 'keys.back' },
	jumpBack: { group: 'keys.group.open', keys: [['Ctrl+o']], label: 'keys.jumpBack' },
	goStellwerk: { group: 'keys.group.open', keys: [['g', 's']], label: 'keys.goStellwerk' },
	goTakt: {
		group: 'keys.group.open',
		keys: [
			['g', 'a'],
			['g', 't']
		],
		label: 'keys.goTakt'
	},
	goBoard: { group: 'keys.group.open', keys: [['g', 'b']], label: 'keys.goBoard' },
	goLastRun: { group: 'keys.group.open', keys: [['g', 'r']], label: 'keys.goLastRun' },
	answer: { group: 'keys.group.decide', keys: [['1'], ['2'], ['3']], label: 'keys.answer' },
	answerOwn: { group: 'keys.group.decide', keys: [['i']], label: 'keys.answerOwn' },
	later: { group: 'keys.group.decide', keys: [['s']], label: 'keys.later' },
	start: { group: 'keys.group.decide', keys: [['s']], label: 'keys.start' },
	view: { group: 'keys.group.decide', keys: [['s']], label: 'keys.view' },
	accept: { group: 'keys.group.decide', keys: [['a']], label: 'keys.accept' },
	giveBack: { group: 'keys.group.decide', keys: [['r']], label: 'keys.giveBack' },
	undo: { group: 'keys.group.decide', keys: [['u']], label: 'keys.undo', counted: true },
	redo: { group: 'keys.group.decide', keys: [['Ctrl+r']], label: 'keys.redo', counted: true },
	editText: { group: 'keys.group.edit', keys: [['i']], label: 'keys.editText' },
	comment: { group: 'keys.group.edit', keys: [['a']], label: 'keys.comment' },
	add: { group: 'keys.group.edit', keys: [['o'], ['O']], label: 'keys.add' },
	remove: { group: 'keys.group.edit', keys: [['d', 'd']], label: 'keys.remove' },
	stopRun: { group: 'keys.group.edit', keys: [['x']], label: 'keys.stopRun' },
	confirm: { group: 'keys.group.edit', keys: [['y']], label: 'keys.confirm' },
	shiftColumn: {
		group: 'keys.group.edit',
		keys: [['>'], ['<']],
		label: 'keys.shiftColumn',
		counted: true
	},
	copy: { group: 'keys.group.edit', keys: [['y', 'y']], label: 'keys.copy' },
	search: { group: 'keys.group.search', keys: [['/']], label: 'keys.search' },
	hit: { group: 'keys.group.search', keys: [['n'], ['N']], label: 'keys.hit', counted: true },
	command: { group: 'keys.group.search', keys: [[':']], label: 'keys.command' },
	focusHere: { group: 'keys.group.search', keys: [['*']], label: 'keys.focusHere' },
	diffView: { group: 'keys.group.search', keys: [['v']], label: 'keys.diffView' },
	focusAll: { group: 'keys.group.projects', keys: [[leader, leader]], label: 'keys.focusAll' },
	groupBy: {
		group: 'keys.group.projects',
		keys: [[leader, 'g']],
		label: 'keys.groupBy'
	},
	focusProject: {
		group: 'keys.group.projects',
		keys: [[leader, anyLetter]],
		label: 'keys.focusProject'
	},
	help: { group: 'keys.group.projects', keys: [['?']], label: 'keys.help' }
} satisfies Record<string, KeyBinding>;

export type KeyAction = keyof typeof keymapTable;
export const keymap: Record<KeyAction, KeyBinding> = keymapTable;

export type KeyContext = 'stellwerk' | 'takt' | 'board' | 'ticket' | 'page' | 'commandline';

export const contextLabels: Record<KeyContext, MessageKey> = {
	stellwerk: 'keys.context.stellwerk',
	takt: 'keys.context.takt',
	board: 'keys.context.board',
	ticket: 'keys.context.ticket',
	page: 'keys.context.page',
	commandline: 'keys.context.commandline'
};

/** The command line handles these keys itself; the router stays out of text fields. */
const commandLineKeys: KeyHint[] = [
	{ keys: [['ArrowUp'], ['ArrowDown']], label: 'keys.select' },
	{ keys: [['Enter']], label: 'keys.run' },
	{ keys: [['Escape']], label: 'keys.close' }
];

/** Splits what the key router has buffered so far into a count (`3`) and a prefix (`g`); `5g` has both. */
export function splitPending(pending: string): { count: string; prefix: string } {
	const [, count = '', prefix = ''] = /^(\d*)(.*)$/.exec(pending) ?? [];
	return { count, prefix };
}

/** The hint reduced to the sequences that continue `prefix`; empty when none does. */
export function continuing(hint: KeyHint, prefix: string): KeyHint[] {
	const keys = hint.keys.filter(
		(sequence) =>
			sequence.length > prefix.length && sequence.slice(0, prefix.length).join('') === prefix
	);
	return keys.length ? [{ ...hint, keys }] : [];
}

/**
 * The keys that are valid right now: those of the bound actions, narrowed to what can continue the buffered count or
 * prefix (`pending`).
 */
export function validKeys(
	context: KeyContext,
	pending: string,
	bound: ReadonlySet<KeyAction>
): { count: string; prefix: string; hints: KeyHint[] } {
	const { count, prefix } = splitPending(pending);
	if (context === 'commandline') return { count, prefix, hints: commandLineKeys };
	let hints: KeyHint[] = Object.entries(keymap)
		.filter(([action]) => bound.has(action as KeyAction))
		.map(([, binding]) => binding);
	if (count) hints = hints.filter((hint) => hint.counted);
	if (prefix) hints = hints.flatMap((hint) => continuing(hint, prefix));
	return { count, prefix, hints };
}

/** The key context of a page: one of the views, the Run-Akte, or any other page. */
export function keyContextOf(path: string): KeyContext {
	if (path === '/') return 'stellwerk';
	if (path.startsWith('/activity')) return 'takt';
	if (path.startsWith('/board')) return 'board';
	return isTicketPath(path) ? 'ticket' : 'page';
}
