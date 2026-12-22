<script lang="ts">
	import { untrack } from 'svelte';
	import { t } from '#lib/i18n/t.ts';
	import Crumb from '#lib/ui/Crumb.svelte';
	import AgentProfileForm from './AgentProfileForm.svelte';
	import ProfileForm from './ProfileForm.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const KINDS = ['model', 'agent'] as const;
	const id = $derived(data.id);
	// Chosen anew per profile, not on every live reload. Without JavaScript a refused save comes back with its kind.
	let kind = $derived.by(() => {
		void id;
		return untrack(() => (form && 'kind' in form ? form.kind : data.kind));
	});
</script>

<Crumb href="/settings/profiles" label={t('profiles.title')} />
<h1>
	{data.id === 'new'
		? t('profiles.new.heading')
		: t('profiles.edit.heading', { name: data.values.name || data.agentValues.name })}
</h1>
{#if data.id === 'new'}
	<fieldset class="rk-segments">
		<legend class="rk-sr">{t('profiles.kind')}</legend>
		{#each KINDS as option (option)}
			<label>
				<input type="radio" name="profile-kind" value={option} bind:group={kind} />
				{t(`profiles.kind.${option}`)}
			</label>
		{/each}
	</fieldset>
{/if}
<!-- the same page serves another profile after a navigation, so the form starts fresh for each one -->
{#key data.id}
	{#if kind === 'agent'}
		<AgentProfileForm {data} {form} />
	{:else}
		<ProfileForm {data} {form} />
	{/if}
{/key}

<style>
	fieldset {
		margin-top: var(--space-2);
	}
</style>
