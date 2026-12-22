// Guards the vocabulary of everyday words (see "Localization" in CLAUDE.md): the replaced words must not
// come back into either catalogue or into the German texts the server writes itself.
import { globSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { catalogue, type Locale, type MessageKey } from './index.ts';
import { ENGLISH, GERMAN, type Banned } from './replaced-words.ts';

type Exception = { word: string; phrase: string; reason: string };

/** `key` or server file → the one banned word it may keep, only inside this phrase, and why. */
const EXCEPTIONS: Record<string, Exception> = {
	'de login.wrongCredentials': {
		word: 'Run',
		phrase: 'npm run reset-password',
		reason: 'a shell command'
	},
	'en cli.runner.start.frameNotSupported': {
		word: 'accept',
		phrase: 'does not accept',
		reason: 'technical: this version does not accept the frame'
	},
	'de cli.runner.start.deadMan': {
		word: 'Run',
		phrase: 'Runs',
		reason: 'renamed with the runner start rework'
	},
	'de cli.runner.start.runFailed': {
		word: 'Run',
		phrase: '] Run ',
		reason: 'renamed with the runner start rework'
	},
	'src/lib/server/restore.ts': {
		word: 'Run',
		phrase: 'npm run restore',
		reason: 'a shell command'
	},
	'src/lib/server/mcp.ts': {
		word: 'Run',
		phrase: 'Run-Token',
		reason: 'the run token is a technical term'
	},
	'src/lib/server/agents/base-prompt.ts': {
		word: 'Run',
		phrase: 'run = run',
		reason: 'tells agents which word the human reads for run'
	},
	'src/lib/server/domain/core.ts': {
		word: 'Run',
		phrase: '(Run …)',
		reason: 'the stored author label "agent (Run 3)"'
	}
};

// placeholder names like {run} are identifiers, not words on screen
const withoutPlaceholders = (text: string) => text.replace(/\{\w+\}/g, '…');

const withoutException = (place: string, text: string) =>
	EXCEPTIONS[place] ? text.replaceAll(EXCEPTIONS[place].phrase, '…') : text;

const violations = (place: string, text: string, rules: Banned[]) => {
	const checked = withoutPlaceholders(withoutException(place, text));
	return rules
		.filter(({ pattern }) => pattern.test(checked))
		.map(({ word }) => `${place}: ${word} in ${JSON.stringify(text)}`);
};

const catalogueViolations = (locale: Locale, rules: Banned[]) =>
	Object.entries(catalogue(locale)).flatMap(([key, text]) =>
		violations(`${locale} ${key}`, text, rules)
	);

// Agent texts in the same files are English and say "run" and "queue" too; those two words count only in
// strings that look German, every other replaced word counts in any string.
const ALSO_ENGLISH = ['Run', 'Queue'];
const LOOKS_GERMAN =
	/[äöüß„“]|\b(der|das|und|ist|nicht|kein\p{L}*|eine?n?|mit|dem|den|im|ihn|du|zum|zur|wird|noch|nur|oder|für|neuen?|starten?|braucht|vor)\b/iu;
const isGerman = (text: string) => LOOKS_GERMAN.test(text) || /\bRuns?\b/.test(text);

const serverTextViolations = (file: string, text: string) =>
	violations(
		file,
		text,
		isGerman(text) ? GERMAN : GERMAN.filter(({ word }) => !ALSO_ENGLISH.includes(word))
	);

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
		stringsIn(file).flatMap((text) => serverTextViolations(file, text))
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

	it.each([
		['src/lib/server/mcp.ts', 'Warte, ein anderer Run arbeitet daran.', 'Run'],
		['src/lib/server/mcp.ts', 'Der Run-Token gilt, solange sein Run läuft.', 'Run'],
		['src/lib/server/domain/board.ts', 'Spur laden', 'Spur'],
		['src/lib/server/domain/board.ts', 'Akte fehlt', 'Akte'],
		['src/lib/server/domain/board.ts', 'Takt wechseln', 'Takt']
	])('in %s the text %j is caught', (file, text, word) => {
		expect(serverTextViolations(file, text)).toEqual([
			`${file}: ${word} in ${JSON.stringify(text)}`
		]);
	});

	it('every exception is still needed', () => {
		const unused = Object.entries(EXCEPTIONS).filter(([place, { word, phrase }]) => {
			const [locale, key] = place.split(' ');
			const texts = key ? [catalogue(locale as Locale)[key as MessageKey]] : stringsIn(place);
			const rules = locale === 'en' ? ENGLISH : GERMAN;
			const rule = rules.find((banned) => banned.word === word);
			return !rule?.pattern.test(phrase) || !texts.some((text) => text.includes(phrase));
		});
		expect(unused).toEqual([]);
	});

	it('the permission for a command is never called like the approval of a result', () => {
		expect(catalogue('de')['lage.reason.approval']).not.toMatch(/Freigabe/i);
		expect(catalogue('en')['lage.reason.approval']).not.toMatch(/approv/i);
	});
});
