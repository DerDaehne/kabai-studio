<script lang="ts" module>
	import type { MessageKey } from '#lib/i18n/index.ts';
	import type { Tone } from '#lib/ui/Badge.svelte';
	import type { RunTraceState } from './trace';

	/** How a run state reads wherever a run is shown: the badge tone (its symbol) and the text. */
	export const RUN_STATES: Record<RunTraceState, { tone: Tone; label: MessageKey }> = {
		queued: { tone: 'neutral', label: 'trace.state.queued' },
		running: { tone: 'running', label: 'trace.state.running' },
		waiting_approval: { tone: 'waiting', label: 'trace.state.waiting_approval' },
		paused: { tone: 'paused', label: 'trace.state.paused' },
		succeeded: { tone: 'succeeded', label: 'trace.state.succeeded' },
		failed: { tone: 'failed', label: 'trace.state.failed' },
		cancelled: { tone: 'neutral', label: 'trace.state.cancelled' }
	};

	const HALTED: { tone: Tone; label: MessageKey } = { tone: 'paused', label: 'trace.state.halted' };

	/** A run the human paused (`:anhalten`) reads „angehalten“; any other run reads as its state in {@link RUN_STATES}. */
	export const runStateOf = (state: RunTraceState, halted: boolean) =>
		halted ? HALTED : RUN_STATES[state];
</script>

<script lang="ts">
	import { t } from '#lib/i18n/t.ts';
	import { onLiveEvent, reloadWhenBehind } from '#lib/shell/live.svelte.ts';
	import AgentText from '#lib/ui/AgentText.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import { travel } from '#lib/ui/motion.ts';
	import TraceStep from './TraceStep.svelte';
	import {
		buildTrace,
		interventionLabel,
		liveTraceEvent,
		tickerText,
		withLiveEvent,
		type Phase,
		type RunTrace,
		type TraceEvent
	} from './trace';

	/** `trace`: the selected run as loaded; `reload` loads it again once live events were missed. */
	let { trace, reload }: { trace: RunTrace; reload: () => void } = $props();

	let events = $derived(trace.events);
	let phase = $state<Phase>();
	const view = $derived(buildTrace(events));
	const runState = $derived(runStateOf(trace.state, trace.halted));

	$effect(() =>
		onLiveEvent((event) => {
			if (event.runId !== trace.id) return;
			if (event.type === 'run.phase') phase = event as unknown as Phase;
			if (event.type === 'run.event') receive(liveTraceEvent(event));
		})
	);

	reloadWhenBehind(
		() => [trace],
		() => reload()
	);

	function receive(event: TraceEvent) {
		const next = withLiveEvent(events, event);
		if (next) events = next;
		else reload();
	}
</script>

<div class="head">
	<h3>{t('ticket.runs.open', { id: trace.id })}</h3>
	<Badge tone={runState.tone}>{t(runState.label)}</Badge>
</div>
<!-- phases are transient: until the first one arrives (also after a reload) the badge alone says „läuft“ -->
{#if trace.state === 'running' && phase}
	<p class="ticker">{tickerText(phase, view.loadingHint)}</p>
{/if}

{#if view.items.length}
	<ol class="items">
		{#each view.items as item (item.seq)}
			<li in:travel>
				{#if item.kind === 'step'}
					<TraceStep step={item.step} />
				{:else if item.kind === 'intervention'}
					<div class="notice">
						<p>
							<Badge tone="waiting">
								{t('trace.intervention', { kind: interventionLabel(item.intervention.kind) })}
							</Badge>
							{t('trace.intervention.resumed', {
								attempt: item.intervention.attempt,
								max: item.intervention.max
							})}
						</p>
						<p>{item.intervention.reason}</p>
						<p class="muted">{t('trace.intervention.hint', { hint: item.intervention.hint })}</p>
					</div>
				{:else}
					<p class="notice">{item.text} <span class="muted">{item.hint}</span></p>
				{/if}
			</li>
		{/each}
	</ol>
{:else}
	<p class="muted">{t('trace.empty')}</p>
{/if}

{#if trace.failure}
	<div class="failure">
		<p><code class="mono">{trace.failure.code}</code> {trace.failure.message}</p>
		{#if trace.failure.wayOut}<p>{t('trace.wayOut', { wayOut: trace.failure.wayOut })}</p>{/if}
	</div>
{/if}
{#if view.report}
	<section class="report" aria-labelledby="report-{trace.id}">
		<h4 id="report-{trace.id}">
			{t(trace.state === 'succeeded' ? 'trace.report.final' : 'trace.report.handoff')}
			{#if view.report.generated}<Badge>{t('trace.report.generated')}</Badge>{/if}
		</h4>
		<AgentText text={view.report.text} />
	</section>
{/if}
{#if trace.state === 'paused' && trace.continuedBy}
	<p><a href="?run={trace.continuedBy}">{t('trace.continuedIn', { id: trace.continuedBy })}</a></p>
{:else if trace.state === 'paused' && trace.waitsForAnswer}
	<p><a href="/activity">{t('trace.waitsForAnswer')}</a></p>
{:else if trace.state === 'paused' && trace.halted}
	<p>{t('trace.halted')}</p>
{/if}

<style>
	.head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-wrap: wrap;
	}
	h3,
	h4,
	p {
		margin: 0;
	}
	.ticker {
		margin-top: var(--space-1);
		color: var(--status-running);
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}
	.items {
		display: grid;
		gap: var(--space-3);
		margin: var(--space-3) 0 0;
		padding: 0;
		list-style: none;
	}
	.notice {
		display: grid;
		gap: var(--space-1);
		overflow-wrap: anywhere;
	}
	.muted {
		color: var(--text-muted);
	}
	.failure,
	.report {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-1);
		margin-top: var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius);
		overflow-wrap: anywhere;
	}
	.failure {
		padding-inline: 0;
		color: var(--status-failed);
	}
	.failure p:first-child::before {
		content: '';
		display: inline-block;
		width: 8px;
		height: 8px;
		margin-right: var(--space-2);
		background: var(--mark-error);
	}
	.report {
		background: var(--accent-tint);
	}
	.report h4 {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--accent-text);
	}
</style>
