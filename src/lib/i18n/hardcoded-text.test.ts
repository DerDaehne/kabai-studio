// Guards against human-facing text written directly into component markup instead of going through `t()`.
// ponytail: checks markup text, user-facing attributes and strings an expression renders directly; strings in
// <script> (e.g. a label constant) slip through. Extend the walk there once the migration is done.
import { globSync, readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** Components that still contain hard-coded text. Migrating one removes it here; never add an entry. */
const NOT_YET_MIGRATED = new Set([
	'src/lib/components/NoProject.svelte',
	'src/lib/components/SecretField.svelte',
	'src/routes/+error.svelte',
	'src/routes/+layout.svelte',
	'src/routes/dev/ui/+page.svelte',
	'src/routes/dev/ui/PivotShowcase.svelte',
	'src/routes/dev/ui/RektaShowcase.svelte',
	'src/routes/settings/+page.svelte',
	'src/routes/settings/profiles/[id]/ProfileForm.svelte',
	'src/routes/settings/secrets/+page.svelte'
]);

const USER_FACING_ATTRIBUTES = new Set([
	'alt',
	'aria-description',
	'aria-label',
	'aria-placeholder',
	'aria-roledescription',
	'aria-valuetext',
	'label',
	'placeholder',
	'title'
]);
const LETTER = /\p{L}/u;

type Node = { type?: string; data?: string; name?: string; value?: unknown; expression?: unknown };
type Expression = {
	type?: string;
	value?: unknown;
	quasis?: { value: { cooked?: string } }[];
	consequent?: Expression;
	alternate?: Expression;
	left?: Expression;
	right?: Expression;
};

/** Strings an expression shows as they are: `{'Hallo'}`, `{x ? 'Ja' : 'Nein'}`, `{name || 'Gast'}`, template literals. */
function renderedStrings(expression: Expression | undefined): string[] {
	switch (expression?.type) {
		case 'Literal':
			return typeof expression.value === 'string' ? [expression.value] : [];
		case 'TemplateLiteral':
			return [(expression.quasis ?? []).map((quasi) => quasi.value.cooked ?? '').join('')];
		case 'ConditionalExpression':
			return [...renderedStrings(expression.consequent), ...renderedStrings(expression.alternate)];
		case 'LogicalExpression':
			return [...renderedStrings(expression.left), ...renderedStrings(expression.right)];
		default:
			return [];
	}
}

const hasLetter = (text: string | undefined): text is string => LETTER.test(text ?? '');

/** The visible strings a leaf node writes itself, or `undefined` when the node is not a leaf. */
function leafTexts(node: Node): string[] | undefined {
	if (node.type === 'Text') return hasLetter(node.data) ? [node.data.trim()] : [];
	if (node.type !== 'ExpressionTag') return undefined;
	return renderedStrings(node.expression as Expression)
		.filter(hasLetter)
		.map((text) => text.trim());
}

function collectTexts(node: unknown, found: string[]): void {
	if (Array.isArray(node)) return node.forEach((child) => collectTexts(child, found));
	if (typeof node !== 'object' || node === null) return;
	const { type, name, value } = node as Node;
	const leaf = leafTexts(node as Node);
	if (leaf) return void found.push(...leaf);
	if (type === 'Attribute' && USER_FACING_ATTRIBUTES.has(name ?? ''))
		return collectTexts(value, found);
	if (type === 'Attribute' || type?.endsWith('Directive')) return;
	for (const child of Object.values(node)) collectTexts(child, found);
}

function hardcodedTexts(source: string): string[] {
	const found: string[] = [];
	collectTexts(parse(source, { modern: true }).fragment, found);
	return found;
}

const components = globSync('src/**/*.svelte').sort();
const textsIn = (file: string) => hardcodedTexts(readFileSync(file, 'utf8'));

describe('hard-coded text in components', () => {
	it('finds markup text and user-facing attributes, but not translated text or technical attributes', () => {
		expect(
			hardcodedTexts(
				'<script>let x = "skipped";</script><h1>Hallo</h1><button aria-label="Schließen" class="close">×</button>'
			)
		).toEqual(['Hallo', 'Schließen']);
		expect(
			hardcodedTexts(
				'<h1>{t("login.title")}</h1><input name="name" type="text" style:width="{n}px" />'
			)
		).toEqual([]);
	});

	it('finds strings an expression renders directly, but not strings it only compares or passes to t()', () => {
		expect(
			hardcodedTexts(
				"<p>{'Hallo'}</p><p>{`Moin ${n}`}</p><p>{ok ? 'Ja' : 'Nein'}</p><p>{name || 'Gast'}</p><b title={x ? 'Offen' : t('k')}>.</b>"
			)
		).toEqual(['Hallo', 'Moin', 'Ja', 'Nein', 'Gast', 'Offen']);
		expect(
			hardcodedTexts(
				"<p>{state === 'running' ? t('a') : t('b')}</p>{#if mode === 'dark'}<i>{t('c')}</i>{/if}"
			)
		).toEqual([]);
	});

	it('the list of unmigrated components only shrinks', () => {
		// Raising this number needs a visible edit here, not just one more entry in the list above.
		expect(NOT_YET_MIGRATED.size).toBeLessThanOrEqual(10);
	});

	it.each(components.filter((file) => !NOT_YET_MIGRATED.has(file)))(
		'%s takes its human-facing text from the catalogue',
		(file) => {
			expect(textsIn(file)).toEqual([]);
		}
	);

	it.each([...NOT_YET_MIGRATED])(
		'%s still exists and still has hard-coded text, otherwise it leaves the list',
		(file) => {
			expect(components).toContain(file);
			expect(textsIn(file)).not.toEqual([]);
		}
	);
});

/** Modules that word what a person reads; their texts are catalogue keys. */
const TEXT_MODULES = [
	'src/lib/runs/run-control.ts',
	'src/lib/shell/banner.svelte.ts',
	'src/lib/shell/commands.ts',
	'src/lib/shell/halt.ts',
	'src/lib/shell/keys.ts',
	'src/lib/shell/live.svelte.ts',
	'src/lib/trace/step-series.ts',
	'src/lib/trace/trace.ts'
];

const COMMAND_WORD = /^:/;
const KEY_NAME = /^(Enter|Escape|Arrow\w+|Ctrl\+\w)$/;
const NON_ASCII_LETTER = /[^\x00-\x7f]/;

const isWording = (text: string) =>
	!COMMAND_WORD.test(text) &&
	!KEY_NAME.test(text) &&
	(/\p{L} \p{L}|^\p{Lu}\p{Ll}/u.test(text) ||
		[...text].some((char) => NON_ASCII_LETTER.test(char) && LETTER.test(char)));

function wordingsIn(source: string): string[] {
	const found: string[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
			if (isWording(node.text.trim())) found.push(node.text.trim());
		}
		ts.forEachChild(node, visit);
	};
	visit(ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest));
	return found;
}

describe('hard-coded text in the modules that word the shell, run control and trace', () => {
	it('finds sentences, words and templates, but not keys, key names or command words', () => {
		expect(
			wordingsIn(
				"const a = ['Gestoppt', 'hält', 'in der Queue', `Run ${n} fortsetzen an alle`];\n" +
					"const b = ['shell.halt.stopped', 'Escape', 'Ctrl+o', ':set farbschema hell', 'a–z', `${n}`];"
			)
		).toEqual(['Gestoppt', 'hält', 'in der Queue', 'Run', 'fortsetzen an alle']);
	});

	it.each(TEXT_MODULES)('%s takes its texts from the catalogue', (file) => {
		expect(wordingsIn(readFileSync(file, 'utf8'))).toEqual([]);
	});
});
