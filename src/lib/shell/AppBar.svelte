<script lang="ts">
	import { goto } from '$app/navigation';
	import { agentCounts } from '#lib/agent-counts.ts';
	import { t } from '#lib/i18n/t.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Kbd from '#lib/ui/Kbd.svelte';
	import { appbar } from '#lib/rekta/rekta.js';
	import { standingBanner } from './banner.svelte';
	import { connection } from './connection.svelte';
	import HaltControl from './HaltControl.svelte';
	import { splitPending } from './keys';
	import { live, runnerState } from './live.svelte';
	import { keyboard } from './router.svelte';
	import { shell } from './shell.svelte';

	let {
		openCommandLine,
		openKeys
	}: { openCommandLine: (mode: string) => void; openKeys: () => void } = $props();

	const counts = $derived(agentCounts(shell.agents, live.strayQuestions));
	const runner = $derived(runnerState(live.halt, counts, connection.lost));
	const pending = $derived(splitPending(shell.pendingKeys));
	const banner = $derived(standingBanner());
	// Rekta's pulse is green and pulsing without a state, a calm yellow or red square with one
	const barState = $derived.by(() => {
		if (banner?.status === 'error' || runner.tone === 'error') return 'halted';
		return banner || runner.tone === 'warning' ? 'paused' : undefined;
	});

	/** Back where you came from; a page opened directly goes back to the start. */
	function back() {
		if (history.length > 1) history.back();
		else void goto('/');
	}

	let bar: HTMLElement;
	$effect(() => appbar(bar).destroy);
</script>

<footer class="rk-appbar" aria-label={t('shell.bar')} bind:this={bar} data-rk-state={barState}>
	<button type="button" class="rk-ab rk-ab-back" onclick={back}>
		<Icon name="back" size={20} /><span>{t('shell.back')}</span>
	</button>
	<span class="rk-ab-status">
		{#if barState || runner.tone === 'info'}<i class="rk-pulse" aria-hidden="true"></i>{/if}
		<span class="rk-ab-k">{runner.word}</span>
	</span>
	<div class="rk-ab-mid">
		{#if !keyboard.singleKeys}
			<p class="keys">{t('shell.altOnly')} <Kbd key="Alt" /></p>
		{/if}
		{#if shell.pendingKeys}
			<p class="keys">
				{#each [...pending.count, ...pending.prefix] as key, index (index)}<Kbd
						{key}
						active
					/>{/each}
				<Kbd key="Escape" />
				{t('shell.pending.cancel')}
			</p>
		{/if}
	</div>
	<HaltControl openResumePrompt={() => openCommandLine(':fortsetzen ')} />
	<button
		type="button"
		class="rk-ab"
		data-rk-priority="pinned"
		title={t('shell.command.title')}
		onclick={() => openCommandLine('')}
	>
		<Icon name="command" size={20} /><span>{t('shell.command.label')}</span>
	</button>
	<button
		type="button"
		class="rk-ab"
		data-rk-priority="1"
		title={t('shell.keys.title')}
		onclick={openKeys}
	>
		<Icon name="keys" size={20} /><span>{t('shell.keys.label')}</span>
	</button>
	<button type="button" class="rk-ab rk-ab-more" hidden>
		<Icon name="more" size={20} /><span>{t('shell.more')}</span>
	</button>
</footer>

<style>
	.rk-appbar {
		view-transition-name: app-bar;
	}
	.rk-ab-mid {
		margin-left: var(--space-4);
	}
	.keys {
		display: inline-flex;
		margin-right: var(--space-4);
		align-items: center;
		gap: var(--space-1);
		color: var(--text-muted);
		font-size: var(--type-label);
	}
	:global(::view-transition-group(app-bar)) {
		animation: none;
	}
</style>
