// Guards the vocabulary of everyday words (see "Localization" in CLAUDE.md): the replaced words must not
// come back into either catalogue or into the German texts the server writes itself.
import { globSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { catalogue, type Locale, type MessageKey } from './index.ts';

type Banned = { word: string; pattern: RegExp };

const asWord = (source: string, flags = 'iu') =>
	new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, flags);
const banned = (word: string, source: string, flags?: string): Banned => ({
	word,
	pattern: asWord(source, flags)
});

const GERMAN: Banned[] = [
	banned('Takt', 'takts?'),
	banned('Run', 'runs?'),
	banned('Akte', 'akten?'),
	banned('Spur', 'spur(en)?'),
	banned('betrieb', 'betrieb', 'u'),
	banned('Kritik', 'kritik\\p{L}*|kritisier\\p{L}*'),
	banned('Abnahme', 'abnahme\\p{L}*|abnehm\\p{L}*|abnimm\\p{L}*|abgenommen\\p{L}*'),
	banned('Not-Aus', 'not-aus'),
	banned('Queue', 'queue'),
	{ word: 'los', pattern: /^los$|„los“/iu },
	{ word: 'hält', pattern: /^hält$/iu }
];

const ENGLISH: Banned[] = [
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

/** `key` or server file → the one banned word it may keep, and why. */
const EXCEPTIONS: Record<string, { word: string; reason: string }> = {
	'de login.wrongCredentials': { word: 'Run', reason: 'a shell command: npm run reset-password' },
	'en cli.runner.start.frameNotSupported': {
		word: 'accept',
		reason: 'technical: this version does not accept the frame'
	},
	'de cli.runner.start.deadMan': { word: 'Run', reason: 'renamed with the runner start rework' },
	'de cli.runner.start.runFailed': { word: 'Run', reason: 'renamed with the runner start rework' },
	'src/lib/server/restore.ts': { word: 'Run', reason: 'a shell command: npm run restore' },
	'src/lib/server/mcp.ts': { word: 'Run', reason: 'the run token is a technical term' },
	'src/lib/server/agents/base-prompt.ts': {
		word: 'Run',
		reason: 'tells agents which word the human reads for run'
	},
	'src/lib/server/domain/core.ts': {
		word: 'Run',
		reason: 'the stored author label "agent (Run 3)"'
	}
};

// placeholder names like {run} are identifiers, not words on screen
const withoutPlaceholders = (text: string) => text.replace(/\{\w+\}/g, '…');

const violations = (place: string, text: string, rules: Banned[]) =>
	rules
		.filter(({ pattern }) => pattern.test(withoutPlaceholders(text)))
		.filter(({ word }) => EXCEPTIONS[place]?.word !== word)
		.map(({ word }) => `${place}: ${word} in ${JSON.stringify(text)}`);

const catalogueViolations = (locale: Locale, rules: Banned[]) =>
	Object.entries(catalogue(locale)).flatMap(([key, text]) =>
		violations(`${locale} ${key}`, text, rules)
	);

// Agent texts in the same files are English; only strings that look German are checked.
const LOOKS_GERMAN =
	/[äöüß„“]|\b(der|das|und|ist|nicht|kein\p{L}*|eine?n?|mit|dem|den|im|ihn|du|zum|zur|wird|noch|nur|oder|für|neuen?|starten?|braucht|vor|kritik|abnahme|abnehmen|not-aus)\b/iu;
const isGerman = (text: string) => LOOKS_GERMAN.test(text) || /\bRuns?\b/.test(text);

function textOf(node: ts.Node): string | undefined {
	if (ts.isStringLiteralLike(node)) return node.text;
	if (ts.isTemplateExpression(node)) {
		return node.head.text + node.templateSpans.map((span) => `…${span.literal.text}`).join('');
	}
	return undefined;
}

function stringsIn(file: string): string[] {
	const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
	const found: string[] = [];
	const visit = (node: ts.Node) => {
		const text = textOf(node);
		if (text !== undefined) found.push(text);
		ts.forEachChild(node, visit);
	};
	visit(source);
	return found;
}

const serverFiles = () =>
	globSync('src/lib/server/**/*.ts').filter((file) => !/\.test\.|\/scenario\.ts$/.test(file));

const germanServerViolations = () =>
	serverFiles().flatMap((file) =>
		stringsIn(file)
			.filter(isGerman)
			.flatMap((text) => violations(file, text, GERMAN))
	);

/** Messages that read the same in German and English; a new one is otherwise an untranslated text. */
const SAME_IN_BOTH_LANGUAGES = [
	'auth.name form.optional shell.place.board keys.goBoard keys.context.board keys.context.ticket',
	'keys.name.escape keys.name.tab trace.phase.tokens trace.phase.tokenRate start.location.online',
	'start.section.operations takt.runRecord runners.dialog.code profiles.pool profiles.pool.cloud',
	'profiles.agent.name profiles.agent.choice projects.workspace.heading projects.workspace.label',
	'projects.name projects.key variant.software.name step.backlog board.title board.heading',
	'board.run.profile board.epic ticket.title ticket.facet.file ticket.tasks.heading',
	'ticket.author.agent ticket.author.system'
].flatMap((line) => line.split(' '));

describe('everyday words', () => {
	it('only listed messages read the same in German and English', () => {
		const same = Object.entries(catalogue('en'))
			.filter(([key, text]) => catalogue('de')[key as MessageKey] === text)
			.map(([key]) => key);
		expect(same).toEqual(SAME_IN_BOTH_LANGUAGES);
	});

	it('the German catalogue uses none of the replaced words', () => {
		expect(catalogueViolations('de', GERMAN)).toEqual([]);
	});

	it('the English catalogue uses none of the replaced words', () => {
		expect(catalogueViolations('en', ENGLISH)).toEqual([]);
	});

	it('the German texts of the server use none of the replaced words', () => {
		expect(germanServerViolations()).toEqual([]);
	});

	it('every exception is still needed', () => {
		const unused = Object.keys(EXCEPTIONS).filter((place) => {
			const [locale, key] = place.split(' ');
			const texts = key ? [catalogue(locale as Locale)[key as MessageKey]] : stringsIn(place);
			const rules = locale === 'en' ? ENGLISH : GERMAN;
			const rule = rules.find(({ word }) => word === EXCEPTIONS[place].word);
			return !texts.some((text) => rule?.pattern.test(text));
		});
		expect(unused).toEqual([]);
	});

	it('the permission for a command is never called like the approval of a result', () => {
		expect(catalogue('de')['lage.reason.approval']).not.toMatch(/Freigabe/i);
		expect(catalogue('en')['lage.reason.approval']).not.toMatch(/approv/i);
	});
});
