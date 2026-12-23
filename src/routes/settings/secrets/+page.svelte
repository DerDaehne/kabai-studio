<script lang="ts">
	import SecretField from '#lib/components/SecretField.svelte';
	import Crumb from '#lib/ui/Crumb.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const errorFor = (field: string) =>
		form?.code !== undefined && form.field === field ? form : undefined;

	// An error opens its secret's replace form (also without JS after the reload); replace/cancel override that.
	// A refused new secret names no field and leaves an open replace form alone.
	const failedField = $derived(form?.code !== undefined ? form.field || undefined : undefined);
	let replacing = $derived(failedField);
	const replaceOpen = $derived(data.secrets.some((secret) => secret.name === replacing));
</script>

<Crumb href="/settings" label="Einstellungen" />
<h1>Secrets</h1>
<p>
	API-Keys und Tokens, verschlüsselt gespeichert. Nach dem Speichern zeigt Studio einen Wert nie
	wieder an — nur ersetzen oder löschen. In Agent-Profilen und MCP-Servern verweist <code>
		secret:&lt;name&gt;
	</code> darauf.
</p>
<ul>
	{#each data.secrets as secret (secret.name)}
		<li>
			<SecretField
				name={secret.name}
				updatedAt={secret.updated_at}
				error={errorFor(secret.name)}
				replacing={replacing === secret.name}
				onreplace={(open) => (replacing = open ? secret.name : undefined)}
			/>
		</li>
	{:else}
		<li>Noch keine Secrets gespeichert.</li>
	{/each}
</ul>
<h2>Neues Secret</h2>
<SecretField error={errorFor('')} leads={!replaceOpen} />
