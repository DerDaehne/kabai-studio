<!-- Where coding agents work on a software project: a workspace of a paired machine, or none. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import MachineHint from '#lib/components/MachineHint.svelte';
	import { t } from '#lib/i18n/t.ts';
	import { choiceValue, type MachineChoices } from '#lib/machine-choice.ts';
	import Button from '#lib/ui/Button.svelte';
	import FormField from '#lib/ui/FormField.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';

	let {
		workspace,
		error
	}: { workspace: { selected: string; choices: MachineChoices }; error?: string } = $props();

	let selected = $state(untrack(() => workspace.selected));
	const priceId = $props.id();
</script>

<section aria-labelledby="workspace">
	<h2 id="workspace">{t('projects.workspace.heading')}</h2>
	<p class="intro">{t('projects.workspace.intro')}</p>
	{#if workspace.choices.options.length}
		<form
			method="POST"
			action="?/setWorkspace"
			use:enhance={() =>
				async ({ result, update }) => {
					await update({ reset: false });
					if (result.type === 'success') toast(t('projects.workspace.saved'), 'success');
				}}
		>
			<!-- not the field's hint: an error would take its place -->
			<FormField label={t('projects.workspace.label')} {error}>
				{#snippet children(attrs)}
					<select
						{...attrs}
						aria-describedby={[attrs['aria-describedby'], selected && priceId]
							.filter(Boolean)
							.join(' ') || undefined}
						name="workspace"
						bind:value={selected}
					>
						<option value="">{t('projects.workspace.none')}</option>
						{#each workspace.choices.options as option (choiceValue(option))}
							<option value={choiceValue(option)}>{t('machineChoice.on', option)}</option>
						{/each}
					</select>
					{#if selected}<p id={priceId} class="price">{t('projects.workspace.unattended')}</p>{/if}
				{/snippet}
			</FormField>
			<Button type="submit">{t('projects.workspace.save')}</Button>
		</form>
	{/if}
	<MachineHint choices={workspace.choices} kind="workspaces" />
</section>

<style>
	section {
		max-width: 72ch;
		margin-bottom: var(--space-6);
	}
	.intro {
		margin-block: var(--space-1) var(--space-2);
		color: var(--text-muted);
	}
	form {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--space-2) var(--space-3);
		margin-bottom: var(--space-2);
	}
	form :global(.field),
	form :global(.rk-field) {
		flex: 1 1 100%;
		min-width: 0;
	}
	.price {
		font-size: var(--rk-font-size-small);
		color: var(--rk-text-contrast-high);
	}
	select {
		min-width: 0;
		max-width: 100%;
	}
</style>
