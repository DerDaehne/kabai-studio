import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Suggestion } from './commands';
import { boundActions, bindKeys } from './router.svelte';
import { currentAgentChips, showLive } from './live.svelte';
import { bindCommands, boundCommands, shell } from './shell.svelte';

// live.svelte imports SvelteKit's browser-only navigation modules
vi.mock('$app/navigation', () => ({}));
vi.mock('$app/state', () => ({}));

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

/**
 * One flush in which `late` binds for the first time while `rebinding` unbinds and binds again,
 * as a view effect and a layout effect do when live data arrives.
 */
function bindLateWhileOtherRebinds(bind: (which: 'late' | 'rebinding') => () => void) {
	let showLate = $state(false);
	let tick = $state(0);
	stops.push(
		$effect.root(() => {
			$effect(() => {
				if (showLate) return bind('late');
			});
			$effect(() => {
				void tick;
				return bind('rebinding');
			});
		})
	);
	flushSync();
	showLate = true;
	tick++;
	flushSync();
}

describe('bindKeys in effects', () => {
	it('keeps a layer bound in the same flush in which another layer unbinds and binds again', () => {
		bindLateWhileOtherRebinds((which) =>
			bindKeys(which === 'late' ? { answer() {} } : { later() {} })
		);
		expect([...boundActions()].sort()).toEqual(['answer', 'later']);
	});

	it('unbinds idempotently, so a second call removes no other layer', () => {
		const unbindFirst = bindKeys({ answer() {} });
		stops.push(bindKeys({ later() {} }));
		unbindFirst();
		unbindFirst();
		expect([...boundActions()]).toEqual(['later']);
	});
});

describe('bindCommands in effects', () => {
	const command = (id: string): Suggestion[] => [{ id, label: `:${id}` }];

	it('keeps a layer bound in the same flush in which another layer unbinds and binds again', () => {
		bindLateWhileOtherRebinds((which) => bindCommands(command(which)));
		expect(
			boundCommands()
				.map((c) => c.id)
				.sort()
		).toEqual(['late', 'rebinding']);
	});

	it('unbinds idempotently, so a second call removes no other layer', () => {
		const unbindFirst = bindCommands(command('first'));
		stops.push(bindCommands(command('second')));
		unbindFirst();
		unbindFirst();
		expect(boundCommands().map((c) => c.id)).toEqual(['second']);
	});
});

describe('agent chips restored by an effect teardown', () => {
	const run = {
		id: 7,
		profile: 'coder',
		location: 'lokal',
		project: { id: 1, code: 'STU', palette: 1, name: 'studio' },
		ticket: 'STU-1',
		state: 'running'
	} as const;

	it('shows the chips of live data that arrives in the same flush as the teardown', () => {
		let runs = $state.raw<(typeof run)[]>([]);
		let onPage = $state(true);
		stops.push(
			$effect.root(() => {
				$effect.pre(() =>
					showLive({
						projects: [],
						runs,
						openQuestions: 0,
						strayQuestions: [],
						halt: null,
						activeRuns: 0
					})
				);
				$effect(() => {
					if (!onPage) return;
					return () => (shell.agents = currentAgentChips());
				});
			})
		);
		flushSync();
		runs = [run];
		onPage = false;
		flushSync();
		expect(shell.agents.map((agent) => agent.id)).toEqual([7]);
	});
});
