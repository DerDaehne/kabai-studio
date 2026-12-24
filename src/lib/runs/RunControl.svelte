<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { t } from '#lib/i18n/t.ts';
	import { pauseRun, resumeRun } from '#lib/shell/halt.ts';
	import { bindKeys, readKey } from '#lib/shell/router.svelte.ts';
	import { bindCommands } from '#lib/shell/shell.svelte.ts';
	import { showOutcome, startsHeld } from '#lib/start-hold.ts';
	import { runStateOf } from '#lib/trace/RunTrace.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Kbd from '#lib/ui/Kbd.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import EmptyState from '#lib/ui/EmptyState.svelte';
	import FormField from '#lib/ui/FormField.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { planText, workerText } from '#lib/worker-text.ts';
	import { planFrom, shownKey } from '#lib/worker.ts';
	import {
		durationText,
		haltCommands,
		isPausable,
		isStoppable,
		originText,
		runCommands,
		runViewHref,
		stopTarget,
		usageText,
		type RunStart,
		type RunTab
	} from './run-control';

	type FormError = { action: string; message: string; hint: string } | null | undefined;

	/** `selected`: the run the trace shows; `form`: the page's action result, shown at the form it belongs to. */
	let {
		runs,
		start,
		selected,
		startable,
		form
	}: {
		runs: RunTab[];
		start: RunStart;
		selected?: number;
		/** Whether the ticket waits for a run; decides if starting is the view's main action. */
		startable: boolean;
		form?: FormError;
	} = $props();

	/** The human's pick; live reloads keep it, until the run starts or the profile is gone. */
	let picked = $state<number>();
	const profileId = $derived(
		start.profiles.some((profile) => profile.id === picked) ? picked : start.preselected
	);
	const plan = $derived(
		planFrom(
			start.profiles.find((profile) => profile.id === profileId),
			start.chain
		)
	);
	const planId = $props.id();
	let startForm: HTMLFormElement | undefined = $state();
	let stopForm: HTMLFormElement | undefined = $state();
	let viewLink: HTMLAnchorElement | undefined = $state();
	/** The run the open confirmation would cancel. */
	let stopping = $state<RunTab>();
	/** The run the open confirmation would pause. */
	let pausing = $state<RunTab>();
	const target = $derived(stopTarget(runs, selected));
	const startLeads = $derived(startable && !runs.some((tab) => isStoppable(tab) || tab.resumable));

	async function startWith(id: number) {
		picked = id;
		await tick();
		startForm?.requestSubmit();
	}

	function askToPause(tab: RunTab | undefined) {
		if (tab) pausing = tab;
		else toast(t('runs.nothingToPause'));
	}

	async function confirmPause() {
		const tab = pausing;
		pausing = undefined;
		if (tab) await pauseRun(tab.id);
	}

	$effect(() =>
		bindCommands([
			...runCommands(start.profiles, profileId, startWith, start.openRun),
			...haltCommands(runs, selected, { pause: askToPause, resume: (tab) => resumeRun(tab.id) })
		])
	);
	$effect(() => {
		const viewed = start.openRun;
		return bindKeys({
			stopRun: target ? () => (stopping = target) : undefined,
			view: viewed ? () => void (startsHeld() || goto(runViewHref(viewed))) : undefined
		});
	});

	// The router stays out of open dialogs, so each confirmation takes its y itself — with Alt when single keys are off.
	function confirmWithY(event: KeyboardEvent) {
		if ((!stopping && !pausing) || readKey(event) !== 'y') return;
		event.preventDefault();
		if (stopping) stopForm?.requestSubmit();
		else void confirmPause();
	}

	let now = $state(Date.now());
	$effect(() => {
		if (!runs.some((tab) => tab.startedAt && !tab.finishedAt)) return;
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	const facts = (tab: RunTab) =>
		[tab.profile ?? t('runs.profileDeleted'), durationText(tab, now), usageText(tab)]
			.filter(Boolean)
			.join(' · ');
</script>

<svelte:window onkeydown={confirmWithY} />

{#snippet formError(action: string)}
	{#if form?.action === action}<p role="alert">{form.message} {form.hint}</p>{/if}
{/snippet}

<section class="runs" aria-label={t('runs.region')}>
	{#if start.openRun}
		<div class="rk-actions">
			<a class="rk-btn" bind:this={viewLink} href={runViewHref(start.openRun)}>
				{t('runs.view')}
				<Kbd key="s" />
			</a>
		</div>
	{:else if start.profiles.length}
		<form
			class="start"
			method="POST"
			action="?/start"
			bind:this={startForm}
			use:enhance={({ formData, cancel }) => {
				if (startsHeld()) return cancel();
				// without a pick the server takes the staffed profile, so a refusal names what the reloaded page shows
				if (picked === undefined) formData.delete('profileId');
				return async ({ result, update }) =>
					showOutcome(result, async () => {
						const hadFocus = startForm?.contains(document.activeElement);
						await update();
						// a refusal means the page is out of date
						if (result.type === 'failure') return invalidateAll();
						picked = undefined;
						await tick();
						// the form that held the focus is gone now
						if (hadFocus) viewLink?.focus();
					});
			}}
		>
			<input type="hidden" name="shown" value={shownKey(plan)} />
			<FormField label={t('runs.profile')}>
				{#snippet children(a)}<select
						{...a}
						name="profileId"
						aria-describedby={planId}
						bind:value={() => profileId, (id) => (picked = id)}
					>
						{#each start.profiles as profile (profile.id)}
							<option value={profile.id}>{workerText(profile)}</option>
						{/each}
					</select>{/snippet}
			</FormField>
			<Button
				type="submit"
				variant={startLeads ? 'primary' : 'secondary'}
				size="sm"
				aria-describedby={planId}
			>
				{t('runs.start')}
			</Button>
			<p class="plan" id={planId}>
				{[planText('board.startsWith', plan), t('runs.onlyThisRun')].filter(Boolean).join('. ')}
			</p>
		</form>
		{@render formError('start')}
	{:else}
		<EmptyState title={t('runs.noProfile.title')}>
			{t('runs.noProfile.text')}
			{#snippet action()}<a
					class={['rk-btn', startLeads && 'rk-btn--primary']}
					href="/settings/profiles"
				>
					{t('runs.noProfile.action')}
				</a>{/snippet}
		</EmptyState>
	{/if}

	{#if runs.length}
		<nav aria-label={t('ticket.runs.list')}>
			<ol class="tabs">
				{#each runs as tab (tab.id)}
					{@const state = runStateOf(tab.state, tab.halted)}
					{@const origin = originText(tab)}
					<li class:selected={tab.id === selected}>
						<a
							class="tab"
							href="?run={tab.id}"
							aria-current={tab.id === selected ? 'page' : undefined}
						>
							{t('ticket.runs.open', { id: tab.id })}
							<Badge tone={state.tone}>{t(state.label)}</Badge>
						</a>
						<p class="facts">{facts(tab)}</p>
						{#if origin}
							<p class="facts">
								{origin} ·
								<a href="?run={tab.resumedFrom}">{t('runs.from', { id: tab.resumedFrom ?? '' })}</a>
							</p>
						{/if}
						{#if tab.waitText}<p class="wait" role="status">{tab.waitText}</p>{/if}
						{#if isStoppable(tab) || tab.resumable}
							<div class="actions">
								{#if tab.resumable}
									<Button size="sm" onclick={() => resumeRun(tab.id)}>{t('runs.resume')}</Button>
								{/if}
								{#if isPausable(tab)}
									<Button size="sm" variant="ghost" onclick={() => (pausing = tab)}>
										{t('runs.pause')}
									</Button>
								{/if}
								{#if isStoppable(tab)}
									<Button size="sm" variant="ghost" onclick={() => (stopping = tab)}>
										{t(tab === target ? 'runs.cancelWithKey' : 'runs.cancel')}
									</Button>
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ol>
		</nav>
	{/if}
</section>

<Dialog
	bind:open={() => stopping !== undefined, (open) => !open && (stopping = undefined)}
	title={t('start.stop.title', { id: stopping?.id ?? '' })}
>
	{#if stopping}
		<p>{t('start.stop.body')} {t('runs.stop.pauseHint')}</p>
		<form
			class="confirm"
			method="POST"
			action="?/stop"
			bind:this={stopForm}
			use:enhance={() =>
				async ({ result, update }) => {
					await update();
					if (result.type === 'success') stopping = undefined;
				}}
		>
			<input type="hidden" name="runId" value={stopping.id} />
			{@render formError('stop')}
			<!-- autofocus is intended: the first focus of this loss question is its safe answer -->
			<!-- svelte-ignore a11y_autofocus -->
			<Button type="button" variant="primary" autofocus onclick={() => (stopping = undefined)}>
				{t('start.stop.keep')}
			</Button>
			<Button type="submit" variant="danger">{t('runs.stop.confirm')}</Button>
		</form>
	{/if}
</Dialog>

<Dialog
	bind:open={() => pausing !== undefined, (open) => !open && (pausing = undefined)}
	title={t('runs.pauseDialog.title', { id: pausing?.id ?? '' })}
>
	<p>{t('runs.pauseDialog.text')}</p>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (pausing = undefined)}>{t('start.stop.keep')}</Button>
		<Button variant="primary" onclick={confirmPause}>{t('shell.confirm.pause.action')}</Button>
	{/snippet}
</Dialog>

<style>
	.runs {
		display: grid;
		/* lets the tab row scroll inside instead of widening the page */
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-3);
		margin-top: var(--space-3);
	}
	.start {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--space-2);
	}
	.plan {
		flex-basis: 100%;
		margin: 0;
		color: var(--text-muted);
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}
	.tabs {
		display: flex;
		gap: var(--space-2);
		margin: 0;
		padding: 0 0 var(--space-1);
		overflow-x: auto;
		list-style: none;
	}
	.tabs li {
		display: grid;
		flex: 0 0 auto;
		align-content: start;
		justify-items: start;
		gap: var(--space-1);
		width: min(19rem, 78vw);
		padding: var(--space-2) var(--space-3);
		background: var(--surface);
	}
	.tabs li.selected {
		background: var(--fill-sel);
	}
	.tab {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: inherit;
		font-weight: var(--weight-semibold);
	}
	.facts,
	.wait {
		margin: 0;
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}
	.facts {
		color: var(--text-muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
	}
	.confirm {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-2);
		margin-top: var(--space-3);
	}
	.confirm [role='alert'] {
		flex-basis: 100%;
	}
</style>
