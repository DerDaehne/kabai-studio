<script lang="ts">
	import Attribution from '#lib/shell/Attribution.svelte';
	import '#lib/styles/tokens.css';
	import '#lib/styles/base.css';
	import { afterNavigate, goto, onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import favicon from '#lib/assets/favicon.svg';
	import { t } from '#lib/i18n/t.ts';
	import AppBar from '#lib/shell/AppBar.svelte';
	import CommandLine from '#lib/shell/CommandLine.svelte';
	import {
		focusCommands,
		globalCommands,
		resumeCommands,
		type Suggestion
	} from '#lib/shell/commands.ts';
	import { projectForLetter } from '#lib/shell/focus.ts';
	import Banner from '#lib/shell/Banner.svelte';
	import { standingBanner } from '#lib/shell/banner.svelte.ts';
	import { resumeRun } from '#lib/shell/halt.ts';
	import HeadPivot from '#lib/shell/HeadPivot.svelte';
	import KeyHints from '#lib/shell/KeyHints.svelte';
	import { keyContextOf, validKeys } from '#lib/shell/keys.ts';
	import KeyOverview from '#lib/shell/KeyOverview.svelte';
	import {
		connectLive,
		gateLiveInvalidation,
		invalidateLive,
		live,
		showLive
	} from '#lib/shell/live.svelte.ts';
	import {
		bindKeys,
		handleKey,
		restoreSingleKeys,
		setSingleKeys
	} from '#lib/shell/router.svelte.ts';
	import { recordNavigation } from '#lib/shell/trail.ts';
	import { bindCommands, boundCommands, shell } from '#lib/shell/shell.svelte.ts';
	import { undoStack, type Undoable } from '#lib/shell/undo.svelte.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { transitionPage } from '#lib/ui/motion.ts';
	import { ringTravels, setStrings } from '#lib/rekta/rekta.js';
	import { rektaWords } from '#lib/ui/rekta-words.ts';
	import ProjectTag from '#lib/ui/ProjectTag.svelte';
	import Toaster from '#lib/ui/Toaster.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';

	let { data, children } = $props();

	const path: string = $derived(page.url.pathname);
	const bare = $derived(path === '/login' || path === '/setup');

	let commandValue = $state('');
	let commandOpen = $state(false);
	const commandLineKeys = validKeys('commandline', '', new Set()).hints;
	const haltedRuns = $derived(live.runs.filter((run) => run.state === 'paused'));
	const sources = $derived({
		commands: [
			...boundCommands(),
			...focusCommands(live.projects),
			...resumeCommands(haltedRuns, commandValue, (id) => void resumeRun(id))
		],
		view: shell.viewItems,
		tickets: shell.tickets
	});

	// The sheet is plain state, not a shallow-routing entry: invalidate() resets page.state, so every live event
	// would close it. The back gesture of a phone still closes a modal dialog natively.
	function openCommandLine(mode: string) {
		commandValue = mode;
		commandOpen = true;
	}

	async function execute(suggestion: Suggestion) {
		commandOpen = false;
		if (suggestion.run) suggestion.run();
		else if (suggestion.href) await goto(suggestion.href);
	}

	let keysOpen = $state(false);

	afterNavigate(recordNavigation);
	// A sheet belongs to the page it was opened on; invalidate() is no navigation, so live events leave it open. It closes
	// in the same task as a link's address change: afterNavigate runs only after the new page has rendered, and a sheet
	// opened in between would close at once. On back/forward the browser changes the address first, so a sheet opened
	// before the new page has loaded still closes with the old page.
	onNavigate(() => {
		commandOpen = false;
		keysOpen = false;
	});

	function announce(verb: 'shell.undone' | 'shell.redone', actions: Undoable[]) {
		if (actions.length)
			toast(t(verb, { actions: actions.map((action) => action.label).join(', ') }));
	}

	$effect(() => setStrings(rektaWords()));

	onMount(restoreSingleKeys);
	// Marks the root after a pointer press, which hides focus rings until a key moves the focus again
	onMount(() => ringTravels().destroy);
	$effect(() => {
		if (bare) return;
		return bindKeys({
			search: () => openCommandLine('/'),
			command: () => openCommandLine(':'),
			help: () => (keysOpen = true),
			goStellwerk: () => goto('/'),
			goTakt: () => goto('/activity'),
			goBoard: () => goto('/board'),
			jumpBack: () => history.back()
		});
	});
	// focusAll only while something is focused, focusProject only while there is a project to focus — otherwise the
	// keys overview would offer a key that does nothing
	$effect(() => {
		if (bare) return;
		return bindKeys({
			focusAll: shell.focus ? () => (shell.focus = null) : undefined,
			focusProject: live.projects.length
				? (_count, key) => {
						const project = projectForLetter(live.projects, key);
						if (project) shell.focus = project;
					}
				: undefined
		});
	});
	// u and Ctrl+r are only valid while there is something to take back or repeat
	$effect(() =>
		bindKeys({
			undo: undoStack.done.length
				? (count) => announce('shell.undone', undoStack.undo(count))
				: undefined,
			redo: undoStack.undone.length
				? (count) => announce('shell.redone', undoStack.redo(count))
				: undefined
		})
	);

	type Preference = { name: 'theme' | 'motion'; value: string };
	const preferences: Record<string, Preference> = {
		'theme-light': { name: 'theme', value: 'light' },
		'theme-dark': { name: 'theme', value: 'dark' },
		'theme-system': { name: 'theme', value: 'system' },
		'motion-reduced': { name: 'motion', value: 'reduced' },
		'motion-system': { name: 'motion', value: 'system' }
	};

	// Appearance preferences are data attributes on <html> (read by the stylesheets and motion.ts) and are kept in
	// localStorage ("reduced" motion is data-motion="off", the value Rekta reads);
	// app.html restores them before the first paint. "system" follows the operating system.
	function storePreference({ name, value }: Preference) {
		const root = document.documentElement;
		if (value === 'system') delete root.dataset[name];
		else root.dataset[name] = name === 'motion' && value === 'reduced' ? 'off' : value;
		try {
			if (value === 'system') localStorage.removeItem(`studio-${name}`);
			else localStorage.setItem(`studio-${name}`, value);
		} catch {
			// without storage (private mode) the choice lasts until the next reload
		}
	}

	// derived, so the details follow a change of the language
	const globalCommandList = $derived(
		globalCommands({
			setPreference: (id) => storePreference(preferences[id]),
			setSingleKeys
		})
	);
	// pre, like showLive: a view's own normal $effect runs before the layout's, so binding here first (not as a normal
	// $effect) is what lets a view's `:run` etc. win over this one — see HaltControl.svelte for stop/pause/resume.
	$effect.pre(() => {
		if (bare) return;
		return bindCommands(globalCommandList);
	});

	gateLiveInvalidation();
	onNavigate(transitionPage);

	const signedIn = $derived(data.live !== undefined);
	// pre: runs before the effects of the page, so a page that shows agents of its own (/dev/ui) is not overwritten
	$effect.pre(() => {
		if (data.live) showLive(data.live);
	});
	$effect(() => {
		if (!signedIn) return;
		const connection = connectLive(() => void invalidateLive());
		return () => connection.close();
	});
</script>

<svelte:head>
	<title>kabai studio</title>
	<link rel="icon" href={favicon} />
</svelte:head>

<svelte:window onkeydown={handleKey} />

<div class="rk">
	{#if bare}
		<div class="bare">
			<div class="brand"><img src={favicon} alt="" width="20" height="20" />kabai studio</div>
			<main id="main">{@render children()}</main>
			<Attribution />
		</div>
	{:else}
		<div class="shell">
			<a class="skip rk-btn" href="#main">{t('shell.skip')}</a>
			<Banner standing={standingBanner()} />
			<HeadPivot />

			<main id="main" tabindex="-1" data-rk-focus-fallback>
				{#if shell.focus}
					<p class="focus">
						{t('shell.focus')}
						<ProjectTag code={shell.focus.code} palette={shell.focus.palette} />
						{shell.focus.name}
						<button
							class="rk-btn rk-btn--icon rk-btn--quiet"
							aria-label={t('shell.focus.clear')}
							onclick={() => (shell.focus = null)}
						>
							<Icon name="x" />
						</button>
					</p>
				{/if}
				{@render children()}
			</main>

			<AppBar {openCommandLine} openKeys={() => (keysOpen = true)} />
		</div>

		<Dialog variant="bar-sheet" bind:open={commandOpen} title={t('shell.commandline')}>
			<CommandLine {sources} autofocus bind:value={commandValue} focused onexecute={execute} />
			<KeyHints hints={commandLineKeys} label={t('shell.commandline.keys')} />
		</Dialog>
		<KeyOverview bind:open={keysOpen} context={keyContextOf(path)} />
	{/if}

	<Toaster />
</div>

<style>
	/* The window scrolls under the sticky head and the fixed app bar: what the page scrolls into view (focus, anchors)
	   keeps clear of both. On the content only — as scroll-padding it would also scroll the page for the head's own
	   links, which sit in that very strip. */
	main :global(*) {
		scroll-margin-block: calc(var(--rk-banner-h, 0px) + var(--head-h))
			calc(var(--appbar-h) + env(safe-area-inset-bottom));
	}
	.shell {
		min-height: 100dvh;
		background: var(--bg);
	}
	main {
		min-width: 0;
		padding: var(--space-6) var(--gutter)
			calc(var(--appbar-h) + env(safe-area-inset-bottom) + var(--space-6));
	}
	main:focus-visible {
		outline: none; /* target of the skip link, not a control */
		box-shadow: none;
	}
	.focus {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		margin-bottom: var(--space-4);
	}
	.focus {
		color: var(--text-muted);
		font-size: var(--type-meta);
	}
	.skip {
		position: fixed;
		top: var(--space-2);
		left: var(--space-2);
		z-index: 30;
		translate: 0 -200%;
	}
	.skip:focus {
		translate: 0 0;
	}

	.bare {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: center;
		justify-items: center;
		gap: var(--space-6);
		min-height: 100dvh;
		padding: var(--space-6) var(--space-4);
	}
	.bare .brand {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		letter-spacing: -0.01em;
	}
	.bare main {
		display: grid;
		gap: var(--space-3);
		width: min(360px, 100%);
		padding: 0;
	}
	/* Login and setup forms: spacing between fields, label above its field, errors stand out */
	.bare main :global(form) {
		display: grid;
		gap: var(--space-3);
	}
	.bare main :global(label) {
		display: grid;
		gap: var(--space-1);
	}
	.bare main :global(form > button) {
		justify-self: start;
	}
	.bare main :global([role='alert']) {
		color: var(--status-failed);
		font-weight: var(--weight-semibold);
	}
	.bare :global(.attribution) {
		color: var(--text-muted);
		font-size: var(--text-sm);
		text-align: center;
	}
</style>
