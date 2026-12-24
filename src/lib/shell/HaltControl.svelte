<script lang="ts">
	import { onNavigate } from '$app/navigation';
	import { t } from '#lib/i18n/t.ts';
	import type { MessageKey } from '#lib/i18n/index.ts';
	import { globalHaltCommands } from './commands';
	import { pauseAll, pauseQuestion, resumeAll, stopAll, stopQuestion } from './halt';
	import { live } from './live.svelte';
	import { readKey } from './router.svelte';
	import { bindCommands } from './shell.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';

	/** Focuses the command line on `:fortsetzen `, so it offers the halted runs to pick from; owned by the layout. */
	let { openResumePrompt }: { openResumePrompt: () => void } = $props();

	const haltedRuns = $derived(live.runs.filter((run) => run.state === 'paused'));

	function askWhichRun() {
		toast(t(haltedRuns.length ? 'shell.resume.which' : 'shell.resume.none'));
		openResumePrompt();
	}

	type Confirmation = {
		title: MessageKey;
		question: (activeRuns: number) => string;
		action: MessageKey;
		run: () => Promise<void>;
	};
	const CONFIRMATIONS: Record<'stop' | 'pause', Confirmation> = {
		stop: {
			title: 'shell.confirm.stop.title',
			question: stopQuestion,
			action: 'shell.confirm.stop.action',
			run: stopAll
		},
		pause: {
			title: 'shell.confirm.pause.title',
			question: pauseQuestion,
			action: 'shell.confirm.pause.action',
			run: pauseAll
		}
	};
	/** The global `:stop` or `:anhalten` waiting for its confirmation. */
	let confirming = $state<keyof typeof CONFIRMATIONS>();
	const confirmation = $derived(confirming && CONFIRMATIONS[confirming]);

	onNavigate(() => {
		confirming = undefined;
	});

	async function confirm() {
		const run = confirmation?.run;
		confirming = undefined;
		await run?.();
	}

	// The router stays out of open dialogs, so the confirmation takes its y itself — with Alt when single keys are off.
	function confirmWithY(event: KeyboardEvent) {
		if (confirming && readKey(event) === 'y') {
			event.preventDefault();
			void confirm();
		}
	}

	// pre: a view's own normal $effect must see this bound already, so its own `:anhalten`/`:fortsetzen` can win
	// (see the note on the layout's own bindCommands effect)
	$effect.pre(() =>
		bindCommands(
			globalHaltCommands({
				confirmStop: () => (confirming = 'stop'),
				confirmPause: () => (confirming = 'pause'),
				askWhichRun,
				resumeAll: () => void resumeAll()
			})
		)
	);
</script>

<svelte:window onkeydown={confirmWithY} />

<button
	type="button"
	class="rk-ab"
	data-rk-priority="2"
	title={t('shell.pauseAll.title')}
	onclick={() => (confirming = 'pause')}
>
	<Icon name="pause" size={20} /><span>{t('shell.pauseAll.label')}</span>
</button>
<button
	type="button"
	class="rk-ab"
	data-rk-priority="3"
	title={t('shell.stopAll.title')}
	onclick={() => (confirming = 'stop')}
>
	<Icon name="stop" size={20} /><span>{t('shell.stopAll.label')}</span>
</button>

<Dialog
	variant="sheet"
	bind:open={() => confirming !== undefined, (open) => !open && (confirming = undefined)}
	title={confirmation ? t(confirmation.title) : ''}
>
	<p>{confirmation?.question(live.activeRuns)}</p>
	{#snippet footer()}
		<!-- svelte-ignore a11y_autofocus -->
		<Button variant="primary" autofocus onclick={() => (confirming = undefined)}>
			{t('start.stop.keep')}
		</Button>
		<Button variant="danger" onclick={confirm}>{confirmation && t(confirmation.action)}</Button>
	{/snippet}
</Dialog>
