<!-- Who works which step of the project; an empty field names what then applies. -->
<script lang="ts">
	import { enhance } from '$app/forms';
	import { t } from '#lib/i18n/t.ts';
	import Button from '#lib/ui/Button.svelte';
	import FormField from '#lib/ui/FormField.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { workerText } from '#lib/worker-text.ts';
	import type { StaffingField } from './+page.server';

	let { fields, error }: { fields: StaffingField[]; error?: string } = $props();
	/** Picked but not saved; it outlives reloads that other forms of the page cause. */
	let edits = $state<Partial<Record<StaffingField['role'], string>>>({});

	function value({ role, selected, options }: StaffingField) {
		const edit = edits[role];
		const offered = edit === '' || options.some((option) => String(option.id) === edit);
		return edit !== undefined && offered ? edit : selected;
	}

	function emptyText({ role, fallback, idle }: StaffingField) {
		if (role === 'coding' && idle) return t('projects.staffing.coding.nobody');
		if (!fallback) return t(`projects.staffing.${role}.none`);
		return t('projects.staffing.automatic', { worker: workerText(fallback) });
	}

	// the closed field can cut a long name before its place, so the hint names both in full
	function hint(field: StaffingField) {
		const { role, needsWorkspace, options, fallback } = field;
		const about = needsWorkspace
			? t('projects.staffing.coding.noWorkspace')
			: t(`projects.staffing.${role}.hint`);
		const works = options.find((option) => String(option.id) === value(field)) ?? fallback;
		if (!works) return about;
		return `${about} ${t('projects.staffing.works', { worker: workerText(works) })}`;
	}
</script>

<section aria-labelledby="staffing">
	<h2 id="staffing">{t('projects.staffing.heading')}</h2>
	<p class="intro">
		{t('projects.staffing.intro')}
		<a href="/settings/profiles">{t('projects.staffing.profiles')}</a>
	</p>
	<form
		method="POST"
		action="?/setStaffing"
		use:enhance={() =>
			async ({ result, update }) => {
				await update({ reset: false });
				if (result.type !== 'success') return;
				edits = {};
				toast(t('projects.staffing.saved'), 'success');
			}}
	>
		{#each fields as field (field.role)}
			<FormField label={t(`projects.staffing.${field.role}.label`)} hint={hint(field)}>
				{#snippet children(attrs)}
					<select
						{...attrs}
						name={field.role}
						bind:value={() => value(field), (picked) => (edits[field.role] = picked)}
					>
						<option value="">{emptyText(field)}</option>
						{#each field.options as option (option.id)}
							<option value={String(option.id)}>{workerText(option)}</option>
						{/each}
					</select>
				{/snippet}
			</FormField>
		{/each}
		{#if error}<p role="alert">{error}</p>{/if}
		<Button type="submit">{t('projects.staffing.save')}</Button>
	</form>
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
		display: grid;
		justify-items: start;
		gap: var(--space-3);
	}
	form :global(.rk-field) {
		justify-self: stretch;
		min-width: 0;
	}
	select {
		min-width: 0;
		max-width: 100%;
	}
	[role='alert'] {
		margin: 0;
	}
</style>
