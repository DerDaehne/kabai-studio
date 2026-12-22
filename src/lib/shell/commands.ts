import { t } from '#lib/i18n/t.ts';
import { shell, type ProjectRef } from './shell.svelte';

/** `:` runs a command, `/` searches the current view and all tickets. */
export type CommandMode = ':' | '/';

export type Suggestion = {
	id: string;
	label: string;
	/** Other spellings that find this suggestion without being listed. */
	aliases?: string[];
	detail?: string;
	href?: string;
	/** What executing this suggestion does; see `bindCommands` in shell.svelte.ts. */
	run?: () => void;
};

export type SuggestionSources = {
	commands: Suggestion[];
	view: Suggestion[];
	tickets: Suggestion[];
};

export type GlobalCommandHandlers = {
	/** Writes a `:set …` choice (theme or motion), by the id of the suggestion that chose it. */
	setPreference: (id: string) => void;
	setSingleKeys: (on: boolean) => void;
};

/** The `:set farbschema …`/`:set bewegung …` commands, replacing the old sidebar's selects. */
function preferenceCommands(setPreference: (id: string) => void): Suggestion[] {
	const preference = (id: string) => () => setPreference(id);
	return [
		{
			id: 'theme-light',
			label: ':set farbschema hell',
			detail: t('commands.theme.light'),
			run: preference('theme-light')
		},
		{
			id: 'theme-dark',
			label: ':set farbschema dunkel',
			detail: t('commands.theme.dark'),
			run: preference('theme-dark')
		},
		{
			id: 'theme-system',
			label: ':set farbschema system',
			detail: t('commands.theme.system'),
			run: preference('theme-system')
		},
		{
			id: 'motion-reduced',
			label: ':set bewegung reduziert',
			detail: t('commands.motion.reduced'),
			run: preference('motion-reduced')
		},
		{
			id: 'motion-system',
			label: ':set bewegung system',
			detail: t('commands.motion.system'),
			run: preference('motion-system')
		}
	];
}

/** The `:set einzeltasten …` commands (WCAG 2.1.4 single-key toggle). */
function singleKeysCommands(setSingleKeys: (on: boolean) => void): Suggestion[] {
	return [
		{
			id: 'single-keys-off',
			label: ':set einzeltasten aus',
			detail: t('commands.singleKeys.off'),
			run: () => setSingleKeys(false)
		},
		{
			id: 'single-keys-on',
			label: ':set einzeltasten an',
			detail: t('commands.singleKeys.on'),
			run: () => setSingleKeys(true)
		}
	];
}

/** The commands that work everywhere, not just in one view; `+layout.svelte` binds the result via `bindCommands`. */
export function globalCommands(handlers: GlobalCommandHandlers): Suggestion[] {
	return [
		{
			id: 'projects',
			label: ':projekte',
			detail: t('commands.projects'),
			href: '/projects'
		},
		{
			id: 'fokus-aus',
			label: ':fokus aus',
			detail: t('shell.focus.clear'),
			run: () => (shell.focus = null)
		},
		...preferenceCommands(handlers.setPreference),
		...singleKeysCommands(handlers.setSingleKeys),
		{ id: 'settings', label: ':einstellungen', detail: t('commands.settings'), href: '/settings' },
		{
			id: 'about',
			label: ':info',
			detail: t('commands.about'),
			href: '/settings#about'
		},
		{ id: 'q', label: ':q', detail: t('commands.quit') }
	];
}

export type GlobalHaltHandlers = {
	confirmStop: () => void;
	confirmPause: () => void;
	/** Outside the Run-Akte, `:fortsetzen` alone does not say which run. */
	askWhichRun: () => void;
	resumeAll: () => void;
};

/**
 * The global stop/pause/resume commands; `HaltControl.svelte` binds the result via `bindCommands` and owns the
 * confirmation that `confirmStop`/`confirmPause` open.
 */
export function globalHaltCommands(handlers: GlobalHaltHandlers): Suggestion[] {
	return [
		{
			id: 'stop',
			label: ':stop',
			detail: t('commands.stop'),
			run: handlers.confirmStop
		},
		{
			id: 'pause',
			label: ':anhalten',
			detail: t('commands.pause'),
			run: handlers.confirmPause
		},
		// only `:fortsetzen all` may match the query "fortsetzen all", or ↵ on it would run another command first
		{
			id: 'resume',
			label: ':fortsetzen',
			detail: t('commands.resume'),
			run: handlers.askWhichRun
		},
		{
			id: 'resume-all',
			label: ':fortsetzen all',
			detail: t('commands.resumeAll'),
			run: handlers.resumeAll
		}
	];
}

const focusCommandId = (projectId: number) => `fokus-${projectId}`;

/** One `:fokus <code>` suggestion per project, for `sources.commands` alongside the global {@link globalCommands}. */
export function focusCommands(projects: ProjectRef[]): Suggestion[] {
	return projects.map((project) => ({
		id: focusCommandId(project.id),
		label: `:fokus ${project.code.toLowerCase()}`,
		detail: t('shell.focus.on', { name: project.name }),
		run: () => (shell.focus = project)
	}));
}

const resumeCommandId = (runId: number) => `resume-${runId}`;
const TYPED_RESUME = /^:\s*fortsetzen\s+(\d+)$/;

/**
 * One `:fortsetzen N` per halted run, and one for a number typed in `value` that is none of them, so the server can say why
 * it cannot resume that run; `resume` is the Run's resolution (`resumeRun` from halt.ts in production).
 */
export function resumeCommands(
	halted: { id: number; ticket: string }[],
	value: string,
	resume: (runId: number) => void
): Suggestion[] {
	const listed = halted.map((run) => ({
		id: resumeCommandId(run.id),
		label: `:fortsetzen ${run.id}`,
		detail: t('commands.resumeTicketRun', { id: run.id, ticket: run.ticket }),
		run: () => resume(run.id)
	}));
	const typed = TYPED_RESUME.exec(value.trim())?.[1];
	if (typed === undefined || halted.some((run) => String(run.id) === typed)) return listed;
	return [
		...listed,
		{
			id: resumeCommandId(Number(typed)),
			label: `:fortsetzen ${typed}`,
			detail: t('commands.resumeRun', { id: typed }),
			run: () => resume(Number(typed))
		}
	];
}

export function parseInput(value: string): { mode: CommandMode | null; query: string } {
	const first = value.charAt(0);
	if (first === ':' || first === '/') return { mode: first, query: value.slice(1) };
	return { mode: null, query: value };
}

const wordsOf = (text: string) =>
	text
		.toLocaleLowerCase('de')
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);

export function matchesWordStart(text: string, query: string): boolean {
	const words = wordsOf(text);
	return wordsOf(query).every((needle) => words.some((word) => word.startsWith(needle)));
}

export function suggest(
	mode: CommandMode,
	query: string,
	sources: SuggestionSources
): Suggestion[] {
	const candidates = mode === ':' ? sources.commands : [...sources.view, ...sources.tickets];
	return candidates.filter((candidate) =>
		matchesWordStart(
			[candidate.label, candidate.detail, ...(candidate.aliases ?? [])].join(' '),
			query
		)
	);
}

/** An empty line lists every command, so they can be discovered without knowing `:` (mobile has no key bar). */
export function suggestionsFor(value: string, sources: SuggestionSources): Suggestion[] {
	if (value === '') return sources.commands;
	const { mode, query } = parseInput(value);
	return mode ? suggest(mode, query, sources) : [];
}
