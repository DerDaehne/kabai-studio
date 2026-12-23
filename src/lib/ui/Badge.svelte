<script lang="ts" module>
	export type Tone =
		'neutral' | 'accent' | 'running' | 'waiting' | 'failed' | 'succeeded' | 'paused';
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	// A status is always colour plus text; the dot marks runtime states (running pulses).
	let { tone = 'neutral', children }: { tone?: Tone; children: Snippet } = $props();
</script>

<span class="badge" data-tone={tone}>
	{#if tone !== 'neutral' && tone !== 'accent'}<span class="dot" aria-hidden="true"></span>{/if}
	{@render children()}
</span>

<style>
	.badge {
		--fg: var(--status-neutral);
		--square: var(--mark-neutral);
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--fg);
		font-size: var(--type-label);
		font-weight: var(--weight-medium);
		line-height: 1.5;
		white-space: nowrap;
	}
	.badge[data-tone='accent'] {
		--fg: var(--accent-text);
	}
	.badge[data-tone='running'] {
		--fg: var(--status-running);
		--square: var(--mark-info);
	}
	.badge[data-tone='waiting'] {
		--fg: var(--status-waiting);
		--square: var(--mark-warning);
	}
	.badge[data-tone='failed'] {
		--fg: var(--status-failed);
		--square: var(--mark-error);
	}
	.badge[data-tone='succeeded'] {
		--fg: var(--status-succeeded);
		--square: var(--mark-success);
	}
	.badge[data-tone='paused'] {
		--fg: var(--status-paused);
		--square: var(--mark-warning);
	}
	.dot {
		width: 8px;
		height: 8px;
		background: var(--square);
	}
	.badge[data-tone='paused'] .dot {
		background: transparent;
		box-shadow: inset 0 0 0 1.5px var(--square);
	}
	.badge[data-tone='running'] .dot {
		animation: pulse var(--rk-duration-pulse) ease-in-out infinite;
	}
	@keyframes pulse {
		50% {
			opacity: 0.35;
		}
	}
</style>
