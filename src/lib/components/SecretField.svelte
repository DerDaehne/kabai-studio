<!--
	Secret field: shows only "set" · replace · delete, never the value. Without `name` it creates a new secret.
	The page must provide the actions `setSecret` and `deleteSecret` (see routes/settings/secrets).
	Plain markup without styling of its own — the design system takes care of the look.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';

	type Props = {
		/** Name of a stored secret; without it the field creates a new one. */
		name?: string;
		/** Last change (UTC), for stored secrets only. */
		updatedAt?: string;
		/** Error of the last action, if it concerned this field. */
		error?: { code: string; message: string; hint: string };
		/** Whether the replace form of a stored secret is open; the page allows one at a time. */
		replacing?: boolean;
		onreplace?: (open: boolean) => void;
		/** Whether this form's button is the view's main action. */
		leads?: boolean;
	};
	// a stored secret with an error shows its input even where no page says which one is open
	let { name, updatedAt, error, replacing = !!error, onreplace, leads = true }: Props = $props();

	const id = $props.id();
	const nameInvalid = $derived(
		['secret_name_invalid', 'secret_name_is_value', 'secret_exists'].includes(error?.code ?? '')
	);
	let replaceButton: HTMLButtonElement | undefined = $state();

	/** Closes the replace form; focus would be lost with it, so it returns to the replace button. */
	async function closeReplace() {
		onreplace?.(false);
		await tick();
		replaceButton?.focus();
	}
	const focusIf = (when: () => boolean) => (el: HTMLElement) => {
		if (when()) el.focus();
	};
</script>

{#if name && !replacing}
	<p>
		<strong>{name}</strong> — gesetzt, geändert {updatedAt} UTC
		<button
			class="rk-btn"
			type="button"
			onclick={() => onreplace?.(true)}
			bind:this={replaceButton}
		>
			Ersetzen
		</button>
	</p>
	<form
		method="POST"
		action="?/deleteSecret"
		use:enhance={({ cancel }) => {
			if (
				!confirm(
					`Secret „${name}“ löschen? Der Wert ist danach unwiederbringlich weg; Verweise secret:${name} schlagen fehl.`
				)
			)
				cancel();
		}}
	>
		<input type="hidden" name="field" value={name} />
		<button class="rk-btn">Löschen</button>
	</form>
{:else}
	<form
		method="POST"
		action="?/setSecret"
		use:enhance={({ cancel }) => {
			if (
				name &&
				!confirm(`Secret „${name}“ ersetzen? Der bisherige Wert ist danach unwiederbringlich weg.`)
			)
				return cancel();
			return async ({ result, update }) => {
				await update(); // on success this resets the focus to the page, so close only afterwards
				if (result.type === 'success' && name) closeReplace();
			};
		}}
	>
		<input type="hidden" name="field" value={name ?? ''} />
		{#if name}
			<input type="hidden" name="name" value={name} />
			<input type="hidden" name="replace" value="1" />
		{:else}
			<label>
				Name
				<input
					name="name"
					required
					autocomplete="off"
					aria-invalid={nameInvalid}
					aria-describedby={nameInvalid ? `${id}-error` : undefined}
					{@attach focusIf(() => nameInvalid)}
				/>
			</label>
		{/if}
		<label>
			{name ? `Neuer Wert für ${name}` : 'Wert'}
			<!-- focus moves to the value when replace opens and on an error -->
			<input
				type="password"
				name="value"
				required
				autocomplete="new-password"
				aria-invalid={!!error && !nameInvalid}
				aria-describedby={error && !nameInvalid ? `${id}-error` : undefined}
				{@attach focusIf(() => (!!name || !!error) && !nameInvalid)}
			/>
		</label>
		<button class={['rk-btn', leads && 'rk-btn--primary']}>Speichern</button>
		{#if name}<button class="rk-btn" type="button" onclick={closeReplace}>Abbrechen</button>{/if}
		{#if error}<p id="{id}-error" role="alert">{error.message} {error.hint}</p>{/if}
	</form>
{/if}
