<script lang="ts">
	import { t } from '#lib/i18n/t.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Kbd from '#lib/ui/Kbd.svelte';
	import { focusKeys } from './focus';
	import KeyHints from './KeyHints.svelte';
	import type { MessageKey } from '#lib/i18n/index.ts';
	import { anyLetter, contextLabels, keymap, validKeys, type KeyContext } from './keys';
	import { live } from './live.svelte';
	import { boundActions, keyboard, setSingleKeys } from './router.svelte';

	/** `context`: the view the overview was opened in; its bound keys come first. */
	let { open = $bindable(false), context }: { open?: boolean; context: KeyContext } = $props();

	const groups = Object.entries(Object.groupBy(Object.values(keymap), (binding) => binding.group));
	const valid = $derived(validKeys(context, '', boundActions()).hints);
</script>

<Dialog bind:open variant="sheet" title={t('keys.overview.title')}>
	<section aria-label={t('keys.overview.valid')}>
		<h3>{t('keys.overview.validIn', { context: t(contextLabels[context]) })}</h3>
		<KeyHints hints={valid} label={t('keys.overview.validList')} />
	</section>
	<label class="single-keys">
		<input
			type="checkbox"
			checked={keyboard.singleKeys}
			onchange={(event) => setSingleKeys(event.currentTarget.checked)}
		/>
		<span>
			{t('keys.overview.singleKeys')}
			<span class="muted">
				{t('keys.overview.singleKeys.off')}
				<Kbd key="Alt" />
				<Kbd key="j" />. {t('keys.overview.singleKeys.help')}
			</span>
		</span>
	</label>
	{#each groups as [title, bindings = []] (title)}
		<section aria-label={t(title as MessageKey)}>
			<h3>{t(title as MessageKey)}</h3>
			<dl>
				{#each bindings as binding (binding.label)}
					{#if binding.keys[0]?.includes(anyLetter)}
						{#each focusKeys(live.projects) as { letter, project } (project.id)}
							<div>
								<dt>
									{#each binding.keys[0] as key, position (position)}
										<Kbd key={key === anyLetter ? letter : key} />
									{/each}
								</dt>
								<dd>{t('shell.focus.on', { name: project.name })}</dd>
							</div>
						{/each}
					{:else}
						<div>
							<dt>
								{#each binding.keys as sequence, index (index)}
									{#if index > 0}<span class="or">/</span>{/if}
									{#each sequence as key, position (position)}<Kbd {key} />{/each}
								{/each}
							</dt>
							<dd>{t(binding.label)}</dd>
						</div>
					{/if}
				{/each}
			</dl>
		</section>
	{/each}
	<p class="muted">
		{t('keys.overview.count')}
		<Kbd key="3" />
		<Kbd key="j" />. {t('keys.overview.decision')}
		<Kbd key="1" />–<Kbd key="3" />
		{t('keys.overview.countRests')}
		<Kbd key="Escape" />
		{t('keys.overview.escape')}
		<Kbd key="f" />
		{t('keys.overview.free')}
	</p>
</Dialog>

<style>
	.single-keys {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		margin-bottom: var(--space-4);
	}
	.single-keys .muted {
		display: block;
		font-size: var(--text-sm);
	}
	h3 {
		margin: var(--space-4) 0 var(--space-2);
		font-size: var(--text-sm);
		color: var(--text-muted);
	}
	dl {
		display: grid;
		grid-template-columns: 7rem 1fr;
		gap: var(--space-1) var(--space-4);
		margin: 0;
	}
	dl div {
		display: contents;
	}
	dt {
		display: flex;
		align-items: center;
		gap: 3px;
	}
	dd {
		margin: 0;
	}
	.or {
		color: var(--text-muted);
	}
	p {
		margin-top: var(--space-4);
		font-size: var(--text-sm);
	}
</style>
