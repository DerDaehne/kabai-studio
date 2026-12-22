import { describe, expect, it, vi } from 'vitest';
import type { LiveRun } from '#lib/live.ts';
import { haltDetail, haltWord } from './halt';

const page = vi.hoisted(() => ({ data: { locale: 'de' } }));
vi.mock('$app/state', () => ({ page }));

const paused = (count: number) =>
	Array.from({ length: count }, () => ({ state: 'paused' }) as LiveRun);

describe('the banner of a pause', () => {
	it.each([
		['de', 1, 'Angehalten · 1 Durchlauf'],
		['de', 2, 'Angehalten · 2 Durchläufe'],
		['en', 1, 'Paused · 1 run'],
		['en', 2, 'Paused · 2 runs']
	])('says each thing once in %s with %i paused runs', (locale, count, words) => {
		page.data.locale = locale;
		expect(`${haltWord('pause')} · ${haltDetail('pause', paused(count))}`).toBe(words);
	});
});
