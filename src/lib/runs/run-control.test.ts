import { describe, expect, it, vi } from 'vitest';
import { suggest } from '#lib/shell/commands.ts';
import {
	durationText,
	haltCommands,
	originText,
	runCommands,
	stopTarget,
	usageText,
	type RunTab
} from './run-control';

const page = vi.hoisted(() => ({ data: { locale: 'de' } }));
vi.mock('$app/state', () => ({ page }));

const tab = (overrides: Partial<RunTab> = {}): RunTab => ({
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

describe('originText', () => {
	it('names why a continuation run exists, and nothing for a run the human started', () => {
		expect(originText(tab())).toBeUndefined();
		expect(originText(tab({ resumedFrom: 3 }))).toBe('Fortsetzung nach deiner Antwort');
		expect(originText(tab({ resumedFrom: 3, resumeReason: 'halt' }))).toBe(
			'Fortsetzung nach Anhalten'
		);
		expect(originText(tab({ resumedFrom: 3, resumeReason: 'context_budget' }))).toBe(
			'neuer Durchlauf nach Kontextgrenze'
		);
		expect(originText(tab({ resumedFrom: 3, resumeReason: 'recovery' }))).toBe(
			'neuer Durchlauf nach Stillstand oder Längenlimit'
		);
		expect(originText(tab({ resumedFrom: 3, resumeReason: 'quota' }))).toBe(
			'Fortsetzung nach Kontingent-Pause'
		);
	});
});

describe('durationText', () => {
	const now = Date.parse('2026-10-03T10:02:00Z');

	it('measures a finished run from start to end', () => {
		expect(durationText(tab(), now)).toBe('1:05');
	});

	it('measures a running run up to now', () => {
		expect(durationText(tab({ state: 'running', finishedAt: null }), now)).toBe('2:00');
	});

	it('is empty for a run that never started', () => {
		expect(durationText(tab({ state: 'queued', startedAt: null, finishedAt: null }), now)).toBe('');
	});
});

describe('usageText', () => {
	it('names tokens in and out and the cost in dollars, a local run at zero', () => {
		expect(usageText(tab({ tokensIn: 12300, tokensOut: 800 }))).toBe(
			'Tokens 12.300 ein · 800 aus · 0,00\u00a0$'
		);
	});

	it('keeps a fraction of a cent visible', () => {
		expect(usageText(tab({ cost: 0.0123 }))).toBe('Tokens 0 ein · 0 aus · 0,0123\u00a0$');
	});
});

describe('stopTarget', () => {
	const tabs = [
		tab({ id: 9, state: 'succeeded' }),
		tab({ id: 8, state: 'running' }),
		tab({ id: 7, state: 'queued' })
	];

	it('stops the selected run while it is active', () => {
		expect(stopTarget(tabs, 7)?.id).toBe(7);
	});

	it('falls back to the newest active run when the selected one has ended', () => {
		expect(stopTarget(tabs, 9)?.id).toBe(8);
	});

	it('treats a run waiting for approval as active and an ended one as not', () => {
		expect(stopTarget([tab({ id: 4, state: 'waiting_approval' })], 4)?.id).toBe(4);
		expect(stopTarget([tab({ state: 'paused' }), tab({ state: 'cancelled' })], 1)).toBeUndefined();
	});
});

describe('haltCommands', () => {
	const halted = (id: number) => tab({ id, state: 'paused', halted: true, resumable: true });

	it('pauses the selected running run with :anhalten, else the newest one, and offers :fortsetzen only for a halted run', () => {
		const act = { pause: vi.fn(), resume: vi.fn() };
		const tabs = [tab({ id: 9, state: 'running' }), tab({ id: 8, state: 'waiting_approval' })];

		expect(haltCommands(tabs, 8, act).map((c) => [c.id, c.label, c.detail])).toEqual([
			['pause', ':anhalten', 'Durchlauf 8 anhalten, andere laufen weiter']
		]);
		haltCommands(tabs, 3, act)[0].run?.();
		expect(act.pause).toHaveBeenCalledWith(tabs[0]);
	});

	it('resumes the selected halted run with :fortsetzen, else the newest one, but never one already resumed', () => {
		const act = { pause: vi.fn(), resume: vi.fn() };
		const tabs = [
			tab({ id: 9, state: 'paused', halted: true, resumable: false }),
			halted(8),
			halted(7)
		];

		const [, resume] = haltCommands(tabs, 9, act);
		expect([resume.id, resume.label, resume.detail]).toEqual([
			'resume',
			':fortsetzen',
			'Durchlauf 8 fortsetzen'
		]);
		resume.run?.();
		haltCommands(tabs, 7, act)[1].run?.();
		expect(act.resume.mock.calls).toEqual([[tabs[1]], [tabs[2]]]);
	});

	it('keeps :anhalten in the Run-Akte while no run of the ticket works, so it never halts every run from here', () => {
		const act = { pause: vi.fn(), resume: vi.fn() };
		const [pause] = haltCommands([tab({ state: 'queued' }), tab()], undefined, act);
		expect([pause.id, pause.detail]).toEqual(['pause', 'In diesem Ticket läuft kein Durchlauf']);
		pause.run?.();
		expect(act.pause).toHaveBeenCalledWith(undefined);
	});
});

describe('runCommands', () => {
	const profiles = [
		{ id: 1, name: 'Cloud', machine: null, local: false },
		{ id: 2, name: 'Lokal', machine: null, local: true }
	];

	it('offers :starten with the chosen profile first and one :starten per other profile', () => {
		const startWith = vi.fn();
		const found = runCommands(profiles, 2, startWith);
		expect(found.map((c) => [c.id, c.label, c.detail])).toEqual([
			['run', ':starten', 'Starten mit „Lokal“'],
			['run-1', ':starten Cloud', 'Mit diesem Profil starten']
		]);
		found[0].run?.();
		found[1].run?.();
		expect(startWith.mock.calls).toEqual([[2], [1]]);
	});

	it.each(['starten', 'starten Cloud', 'run', 'run Cloud'])(
		'finds the start command in the English interface by %j',
		(typed) => {
			page.data.locale = 'en';
			const commands = runCommands(profiles, 2, vi.fn());
			const found = suggest(':', typed, { commands, view: [], tickets: [] });
			page.data.locale = 'de';
			expect(found[0]?.label).toBe(typed.endsWith('Cloud') ? ':start Cloud' : ':start');
		}
	);

	it('offers the run in the way instead of a start, found by :starten too', () => {
		const commands = runCommands(profiles, 2, vi.fn(), 7);
		expect(commands).toHaveLength(1);
		for (const typed of ['ansehen', 'starten', 'run'])
			expect(suggest(':', typed, { commands, view: [], tickets: [] })[0]).toMatchObject({
				label: ':ansehen',
				detail: 'Durchlauf 7 ansehen',
				href: '?run=7&facet=spur'
			});
	});

	it('leads to the profile settings while there is no profile', () => {
		expect(runCommands([], undefined, vi.fn())).toEqual([
			{
				id: 'run',
				label: ':starten',
				aliases: [':run', ':starten'],
				detail: 'Erst ein Agent-Profil anlegen',
				href: '/settings/profiles'
			}
		]);
	});
});
