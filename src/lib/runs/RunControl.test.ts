// Renders server-side: $effect does not run here, so `:run`, `x`/`y`, the ticking duration and live updates are covered
// by a headless-browser check; this file covers what the run control shows for given runs and profiles.
import { render } from 'svelte/server';
import { expect, it, vi } from 'vitest';
import type { RunStart, RunTab } from './run-control';
import RunControl from './RunControl.svelte';

vi.mock('$app/state', () => ({ page: { data: { locale: 'de' } } }));

const tab = (overrides: Partial<RunTab>): RunTab => ({
	id: 1,
	state: 'succeeded',
	profile: 'Lokal',
	startedAt: '2026-10-03T10:00:00Z',
	finishedAt: '2026-10-03T10:01:05Z',
	tokensIn: 0,
	tokensOut: 0,
	cost: 0,
	resumedFrom: null,
	resumeReason: null,
	halted: false,
	resumable: false,
	...overrides
});

const profiles: RunStart = {
	profiles: [
		{ id: 1, name: 'Cloud', machine: null, local: false },
		{ id: 2, name: 'Lokal', machine: null, local: true }
	],
	preselected: 2,
	chain: [{ id: 2, name: 'Lokal', machine: null, local: true }]
};

type Props = { runs?: RunTab[]; start?: RunStart; selected?: number; form?: unknown };
const html = ({ runs = [], start = profiles, selected, form = null }: Props = {}) =>
	render(RunControl, { props: { runs, start, selected, form } as never }).body;
const text = (body: string) =>
	body
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ');

it('offers to start a run with the preselected profile chosen', () => {
	const body = html();
	expect(body).toMatch(/<form[^>]*action="\?\/start"/);
	expect(body).toMatch(/<option value="2"[^>]*selected[^>]*>Lokal · lokal<\/option>/);
	expect(body).not.toMatch(/<option value="1"[^>]*selected/);
	expect(text(body)).toContain('Starten');
});

it('names who a start puts to work and who goes on, outside the closed select', () => {
	const body = html({
		start: {
			...profiles,
			preselected: 1,
			chain: [profiles.profiles[0], { id: 3, name: 'Coder', machine: 'box', local: false }]
		}
	});
	expect(text(body)).toContain(
		'Startet mit Cloud · online. Umsetzen: Coder · auf box. Die Auswahl gilt nur für diesen Durchlauf.'
	);
});

it('starts the sentence below the select with a name or with the hint, never with a full stop', () => {
	const body = html({ start: { profiles: profiles.profiles, chain: [] } });
	expect(text(body)).toContain('Die Auswahl gilt nur für diesen Durchlauf.');
	expect(text(body)).not.toContain('. Die Auswahl');
});

it('leads to creating a profile instead of a start without any profile', () => {
	const body = html({ start: { profiles: [], chain: [] } });
	expect(text(body)).toContain('Noch kein Agent-Profil');
	expect(body).toMatch(/<a[^>]*href="\/settings\/profiles"[^>]*>Agent-Profil anlegen<\/a>/);
	expect(body).not.toContain('?/start');
});

it('shows each run as a tab with state as symbol and text, profile, duration, tokens and cost', () => {
	const runs = [
		tab({ id: 9, state: 'running', profile: 'Cloud', finishedAt: null }),
		tab({ id: 8, tokensIn: 12300, tokensOut: 800, cost: 0.25 }),
		tab({ id: 7, state: 'failed', profile: null })
	];
	const body = html({ runs, selected: 8 });
	const tabs = body.split('<li').slice(1);
	expect(tabs).toHaveLength(3);
	expect(tabs[0]).toMatch(/href="\?run=9"/);
	expect(tabs[0]).toMatch(
		/data-tone="running">(<!--[^>]*-->|\s)*<span class="dot[^>]*><\/span>(<!--[^>]*-->|\s)*läuft/
	);
	expect(text(tabs[0])).toContain('Cloud');
	expect(text(tabs[1])).toContain('Durchlauf 8');
	expect(text(tabs[1])).toContain('fertig');
	expect(text(tabs[1])).toContain('Lokal · 1:05 · Tokens 12.300 ein · 800 aus · 0,25 $');
	expect(text(tabs[2])).toContain('fehlgeschlagen');
	expect(text(tabs[2])).toContain('Profil gelöscht');
	expect(tabs[1]).toMatch(/aria-current="page"/);
	expect(tabs[0]).not.toMatch(/aria-current/);
});

it('names where a continuation run comes from and links its predecessor', () => {
	const runs = [
		tab({ id: 5, resumedFrom: 4, resumeReason: 'recovery' }),
		tab({ id: 4, resumedFrom: 3 }),
		tab({ id: 3 })
	];
	const tabs = html({ runs }).split('<li').slice(1);
	expect(text(tabs[0])).toContain(
		'neuer Durchlauf nach Stillstand oder Längenlimit · aus Durchlauf 4'
	);
	expect(tabs[0]).toMatch(/<a href="\?run=4"[^>]*>aus Durchlauf 4<\/a>/);
	expect(text(tabs[1])).toContain('Fortsetzung nach deiner Antwort · aus Durchlauf 3');
	expect(text(html({ runs: [tab({ id: 6, resumedFrom: 5, resumeReason: 'halt' })] }))).toContain(
		'Fortsetzung nach Anhalten · aus Durchlauf 5'
	);
	expect(text(tabs[2])).not.toContain('aus Durchlauf');
});

it('says why a queued run waits', () => {
	const runs = [
		tab({
			id: 2,
			state: 'queued',
			startedAt: null,
			finishedAt: null,
			waitText: 'Pool „local“ ist voll (1 von 1 aktiv).'
		})
	];
	const body = html({ runs });
	expect(text(body)).toContain('Pool „local“ ist voll (1 von 1 aktiv).');
	expect(text(body).match(/wartet/gi)).toHaveLength(1);
});

it('cancels only after a confirmation: an active run offers „Abbrechen“, but no cancel form outside the dialog', () => {
	const runs = [
		tab({ id: 3, state: 'running', finishedAt: null }),
		tab({ id: 2, state: 'waiting_approval', finishedAt: null }),
		tab({ id: 1 })
	];
	const body = html({ runs, selected: 3 });
	const tabs = body.split('<li').slice(1);
	expect(text(tabs[0])).toContain('Abbrechen (x)');
	expect(text(tabs[1])).toContain('Abbrechen');
	expect(text(tabs[1])).not.toContain('(x)');
	expect(text(tabs[2])).not.toContain('Abbrechen');
	expect(body).not.toContain('?/stop');
});

it('offers „Anhalten“ for a working run and „Fortsetzen“ for a halted one until it is resumed, which reads „angehalten“', () => {
	const runs = [
		tab({ id: 5, state: 'running', finishedAt: null }),
		tab({ id: 4, state: 'queued', startedAt: null, finishedAt: null }),
		tab({ id: 3, state: 'paused', halted: true, resumable: true }),
		tab({ id: 2, state: 'paused', halted: true, resumable: false }),
		tab({ id: 1, state: 'paused' })
	];
	const tabs = html({ runs }).split('<li').slice(1).map(text);
	expect(tabs[0]).toContain('Anhalten');
	expect(tabs[1]).not.toContain('Anhalten');
	expect(tabs[2]).toContain('Durchlauf 3 angehalten');
	expect(tabs[2]).toContain('Fortsetzen');
	expect(tabs[3]).toContain('Durchlauf 2 angehalten');
	expect(tabs[3]).not.toContain('Fortsetzen');
	expect(tabs[4]).toContain('Durchlauf 1 angehalten');
	for (const shown of [tabs[0], tabs[1], tabs[4]]) expect(shown).not.toContain('Fortsetzen');
});

it('shows message and hint of a refused start at the start form', () => {
	const form = {
		action: 'start',
		code: 'not_found',
		message: 'Die Nachricht.',
		hint: 'Der Ausweg.'
	};
	expect(text(html({ form }))).toContain('Die Nachricht. Der Ausweg.');
	expect(text(html({ form: { ...form, action: 'move' } }))).not.toContain('Die Nachricht.');
});

it('offers to view the run in the way instead of starting a second one', () => {
	const body = html({ start: { ...profiles, openRun: 7 } });
	expect(body).not.toContain('?/start');
	expect(body).toMatch(/<a[^>]*href="\?run=7&amp;facet=spur"[^>]*>ansehen/);
});
