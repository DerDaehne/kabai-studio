<script lang="ts">
	import { enhance } from '$app/forms';
	import { PROVIDERS } from '#lib/agents/profile-defaults.ts';
	import { t } from '#lib/i18n/t.ts';
	import Button from '#lib/ui/Button.svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Crumb from '#lib/ui/Crumb.svelte';
	import EmptyState from '#lib/ui/EmptyState.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let deleting = $state({ id: 0, name: '' });
	let confirmOpen = $state(false);
	const providerLabel = (id: string | null) =>
		PROVIDERS.find((provider) => provider.id === id)?.label ?? id ?? '–';
	const poolLabel = (pool: string) =>
		pool === 'local' || pool === 'cloud' ? t(`profiles.pool.${pool}`) : pool;
</script>

<Crumb href="/settings" label={t('runners.back')} />
<h1>{t('profiles.title')}</h1>
<p class="intro">{t('profiles.intro')}</p>
<a class="rk-btn rk-btn--primary" href="/settings/profiles/new">{t('profiles.new')}</a>

{#if data.profiles.length}
	<ul class="profiles">
		{#each data.profiles as profile (profile.id)}
			<li>
				<a class="name" href="/settings/profiles/{profile.id}">{profile.name}</a>
				<span class="meta">
					{#if profile.onMachine}
						{t('machineChoice.on', {
							name: profile.onMachine.agent,
							machine: profile.onMachine.machine
						})}
					{:else}
						{providerLabel(profile.provider)} · <span class="mono">{profile.model}</span> ·
						{t('profiles.pool', { pool: poolLabel(profile.pool) })}
					{/if}
				</span>
				<Button
					variant="ghost"
					size="sm"
					onclick={() => {
						deleting = profile;
						confirmOpen = true;
					}}
				>
					{t('profiles.delete')}
				</Button>
				{#if form?.id === profile.id}<p class="error" role="alert">{form.message}</p>{/if}
			</li>
		{/each}
	</ul>
{:else}
	<EmptyState title={t('profiles.empty.title')}>{t('profiles.empty.body')}</EmptyState>
{/if}

<Dialog bind:open={confirmOpen} title={t('profiles.delete.title', { name: deleting.name })}>
	<p>{t('profiles.delete.body')}</p>
	{#snippet footer()}
		<!-- autofocus is intended: the first focus of this loss question is its safe answer -->
		<!-- svelte-ignore a11y_autofocus -->
		<Button variant="primary" autofocus onclick={() => (confirmOpen = false)}>
			{t('profiles.cancel')}
		</Button>
		<form
			method="POST"
			action="?/delete"
			use:enhance={() => {
				confirmOpen = false;
			}}
		>
			<input type="hidden" name="id" value={deleting.id} />
			<Button type="submit" variant="danger">{t('profiles.delete')}</Button>
		</form>
	{/snippet}
</Dialog>

<style>
	.intro {
		max-width: 64ch;
		margin-block: var(--space-2) var(--space-4);
		color: var(--text-muted);
	}
	.profiles {
		display: grid;
		gap: var(--space-2);
		max-width: 72ch;
		margin-top: var(--space-4);
		padding: 0;
		list-style: none;
	}
	.profiles li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-3);
		padding: var(--space-2) var(--space-3);
		background: var(--surface);
	}
	.name {
		font-weight: var(--weight-semibold);
	}
	.meta {
		flex: 1;
		min-width: 0;
		color: var(--text-muted);
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}
	.error {
		flex-basis: 100%;
		color: var(--status-failed);
	}
	form {
		display: contents;
	}
</style>
