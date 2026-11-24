import { flushSync } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type { Suggestion } from './commands';
import { boundActions, bindKeys } from './router.svelte';
import { bindCommands, boundCommands } from './shell.svelte';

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
		bindKeys({ later() {} });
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
		bindCommands(command('second'));
		unbindFirst();
		unbindFirst();
		expect(boundCommands().map((c) => c.id)).toEqual(['second']);
	});
});
