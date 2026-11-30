<script lang="ts">
	import { t } from '#lib/i18n/t.ts';

	const PROJECT = 'kabai-studio'; // a name, not a translation
</script>

<!-- Required by the LICENSE (additional term §7b): the original project, its author and the source link stay visible -->
<p class="attribution">
	<a href="https://github.com/DerDaehne/kabai-studio">{PROJECT}</a>
	{t('layout.attribution', { author: 'DerDaehne', licence: 'AGPL-3.0' })}
</p>

<style>
	a {
		color: inherit;
		font-weight: 600;
	}
</style>
