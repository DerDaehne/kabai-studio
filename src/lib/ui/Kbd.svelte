<script lang="ts" module>
	import type { MessageKey } from '#lib/i18n/index.ts';

	const symbols: Record<string, { glyph: string; name: MessageKey }> = {
		' ': { glyph: '␣', name: 'keys.name.space' },
		Enter: { glyph: '↵', name: 'keys.name.enter' },
		Escape: { glyph: 'esc', name: 'keys.name.escape' },
		Tab: { glyph: '⇥', name: 'keys.name.tab' },
		ArrowUp: { glyph: '↑', name: 'keys.name.up' },
		ArrowDown: { glyph: '↓', name: 'keys.name.down' },
		ArrowLeft: { glyph: '←', name: 'keys.name.left' },
		ArrowRight: { glyph: '→', name: 'keys.name.right' }
	};
</script>

<script lang="ts">
	import { t } from '#lib/i18n/t.ts';

	/** `key` uses KeyboardEvent.key names; `active` marks a key that is currently pressed or armed. */
	let { key, active = false }: { key: string; active?: boolean } = $props();

	function chordSymbol(chord: string) {
		const params = { key: chord.slice('Ctrl+'.length) };
		return { glyph: t('keys.glyph.control', params), name: t('keys.name.control', params) };
	}

	const symbol = $derived.by(() => {
		if (key.startsWith('Ctrl+')) return chordSymbol(key);
		const known = symbols[key];
		return known && { glyph: known.glyph, name: t(known.name) };
	});
</script>

<kbd class:active>
	{#if symbol}<span aria-hidden="true">{symbol.glyph}</span><span class="visually-hidden">
			{symbol.name}
		</span>{:else}{key}{/if}
</kbd>

<style>
	kbd {
		display: inline-grid;
		place-items: center;
		min-width: 20px;
		height: 20px;
		padding: 0 5px;
		border-radius: 6px;
		background: var(--kbd-bg);
		box-shadow:
			0 1.5px 0 var(--kbd-edge),
			0 2px 6px var(--shade-1);
		color: var(--text);
		font: 650 12px / 1 var(--font-mono);
		vertical-align: middle;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out);
	}
	kbd.active {
		background: var(--accent);
		box-shadow:
			0 1.5px 0 var(--accent-hover),
			0 0 16px var(--aura-accent);
		color: var(--on-accent);
	}
</style>
