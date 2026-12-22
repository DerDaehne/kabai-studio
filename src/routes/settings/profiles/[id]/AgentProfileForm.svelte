<!-- Editor for one coding agent profile: an agent of a paired machine, so pool and executor follow from the choice. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import MachineHint from '#lib/components/MachineHint.svelte';
	import { t } from '#lib/i18n/t.ts';
	import { choiceValue } from '#lib/machine-choice.ts';
	import Button from '#lib/ui/Button.svelte';
	import ErrorSummary from '#lib/ui/ErrorSummary.svelte';
	import FormField from '#lib/ui/FormField.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// The form edits its own copy; the page starts a fresh form for each profile.
	const initial = untrack(() => data.agentValues);
	let values = $state({ ...initial });

	const errorFor = (field: string) => (form?.field === field ? form.message : undefined);
	const label = (field: string) =>
		field === 'agent' ? t('profiles.agent.choice') : t('profiles.agent.name');
	const fieldErrors = $derived(
		form?.field && form.message
			? [{ name: form.field, label: label(form.field), message: form.message }]
			: []
	);
</script>

<form
	class="editor"
	method="POST"
	action="?/save"
	use:enhance={() =>
		({ update }) =>
			update({ reset: false })}
>
	<ErrorSummary errors={fieldErrors} message={form?.field === '' ? form.message : undefined} />
	<input type="hidden" name="kind" value="agent" />
	<!-- goes once the server has an executor for coding agents -->
	<p class="rk-empty">{t('profiles.agent.notRunnableYet')}</p>

	<FormField label={t('profiles.agent.name')} error={errorFor('name')}>
		{#snippet children(attrs)}
			<input {...attrs} name="name" required autocomplete="off" bind:value={values.name} />
		{/snippet}
	</FormField>

	{#if data.agentChoices.options.length}
		<FormField label={t('profiles.agent.choice')} error={errorFor('agent')}>
			{#snippet children(attrs)}
				<select {...attrs} name="agent" required bind:value={values.agent}>
					<option value="" disabled>{t('machineChoice.pick')}</option>
					{#each data.agentChoices.options as option (choiceValue(option))}
						<option value={choiceValue(option)}>{t('machineChoice.on', option)}</option>
					{/each}
				</select>
			{/snippet}
		</FormField>
	{/if}
	<MachineHint choices={data.agentChoices} kind="agents" />

	<FormField label={t('profiles.agent.extraPrompt')} hint={t('profiles.agent.extraPrompt.hint')}>
		{#snippet children(attrs)}
			<textarea {...attrs} name="extra_prompt" rows="4" bind:value={values.extra_prompt}></textarea>
		{/snippet}
	</FormField>

	<div class="rk-actions">
		{#if data.agentChoices.options.length}
			<Button type="submit" variant="primary">{t('profiles.save')}</Button>
		{/if}
		<a class="rk-btn" href="/settings/profiles">{t('profiles.cancel')}</a>
	</div>
</form>

<style>
	.editor {
		display: grid;
		gap: var(--space-3);
		max-width: 64ch;
		margin-top: var(--space-4);
	}
	select {
		min-width: 0;
		max-width: 100%;
	}
</style>
