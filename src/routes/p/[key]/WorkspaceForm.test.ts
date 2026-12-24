import { render } from 'svelte/server';
import { expect, it, vi } from 'vitest';
import { t } from '#lib/i18n/t.ts';

vi.mock('$app/state', () => ({ page: { data: { locale: 'en' } } }));
const { default: WorkspaceForm } = await import('./WorkspaceForm.svelte');

it('keeps the price of a workspace next to a field error, both describing the field', () => {
	const option = { machine: 'box', name: 'my-app' };
	const choices = { paired: true, connected: true, options: [option], problem: null };
	const workspace = { selected: JSON.stringify(['box', 'my-app']), choices };
	const error = 'Choose an offered one.';

	const out = render(WorkspaceForm, { props: { workspace, error } }).body.replace(
		/<!--[\s\S]*?-->/g,
		''
	);

	const ids = out.match(/<select[^>]* aria-describedby="([^"]+)"/)?.[1].split(' ') ?? [];
	const texts = ids.map((id) => out.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1]);
	expect(texts.sort()).toEqual([error, t('projects.workspace.unattended')].sort());
});
