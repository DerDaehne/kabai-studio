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
		color: var(--rk-text-contrast-high);
		font: var(--weight-semibold) var(--type-label) / 1 var(--font-mono);
		vertical-align: middle;
	}
	kbd.active {
		background: var(--accent);
		color: var(--on-accent);
	}
</style>
