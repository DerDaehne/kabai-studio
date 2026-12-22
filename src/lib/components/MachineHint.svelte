<!-- What keeps a machine choice from being complete, each with its way out; follows machines as they come and go. -->
<script lang="ts">
	import { RUNNERS_DEPENDENCY } from '#lib/live.ts';
	import { t } from '#lib/i18n/t.ts';
	import type { MachineChoices } from '#lib/machine-choice.ts';
	import { invalidateLive, onLiveEvent } from '#lib/shell/live.svelte.ts';

	let { choices, kind }: { choices: MachineChoices; kind: 'agents' | 'workspaces' } = $props();

	const EXAMPLE = {
		agents: `"agents": {
  "opencode": { "command": "opencode", "args": ["acp"] }
},
"workspaces": {
  "my-app": { "path": "/path/to/my-app", "unattended": true }
}`,
		workspaces: `"workspaces": {
  "my-app": { "path": "/path/to/my-app", "unattended": true }
}`
	};

	$effect(() =>
		onLiveEvent((event) => {
			if (event.type.startsWith('machine.')) void invalidateLive(RUNNERS_DEPENDENCY);
		})
	);
</script>

{#if !choices.paired}
	<div class="rk-empty">
		<p>{t('machineChoice.unpaired')}</p>
		<p><a href="/settings/runners">{t('runners.connect')}</a></p>
	</div>
{:else if choices.problem}
	<div class="rk-empty">
		<p>{t(`machineChoice.${choices.problem.kind}Saved`, choices.problem)}</p>
		{#if choices.problem.kind === 'unpaired'}
			<p><a href="/settings/runners">{t('runners.connect')}</a></p>
		{:else if choices.problem.kind === 'gone'}
			<p>{t('machineChoice.floorFile')}</p>
		{/if}
	</div>
{:else if !choices.connected}
	<div class="rk-empty">
		<p>{t('machineChoice.offline')}</p>
		<p><a href="/settings/runners">{t('runners.title')}</a></p>
	</div>
{:else if !choices.options.length}
	<div class="rk-empty">
		<p>{t(`machineChoice.none.${kind}`)}</p>
		<pre class="mono">{EXAMPLE[kind]}</pre>
		<p>{t('machineChoice.floorFile')}</p>
		<p>{t('machineChoice.unattended')}</p>
	</div>
{/if}

<style>
	p {
		overflow-wrap: anywhere;
	}
	pre {
		max-width: 100%;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-size: var(--text-sm);
	}
</style>
