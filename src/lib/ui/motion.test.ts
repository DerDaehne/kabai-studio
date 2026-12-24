import { readFileSync } from 'node:fs';
import type { OnNavigate } from '$app/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	cubicBezier,
	duration,
	easing,
	motionMode,
	pivotGlideTarget,
	reducedCrossfadeMs,
	transitionPage,
	travel
} from './motion';

const system = vi.hoisted(() => ({ prefersReducedMotion: false }));
const rekta = vi.hoisted(() => ({
	leave: vi.fn(() => Promise.resolve()),
	enter: vi.fn(() => Promise.resolve()),
	finish: vi.fn()
}));
vi.mock('#lib/rekta/rekta.js', () => ({ turn: rekta }));
vi.mock('svelte/motion', () => ({
	prefersReducedMotion: {
		get current() {
			return system.prefersReducedMotion;
		}
	}
}));

const node = {} as Element;
const transitions = {
	travel: () => travel(node, { y: 32, delay: 80 })
};
const navigation = (from: string, to: string, extra: object = {}) =>
	({
		type: 'link',
		complete: Promise.resolve(),
		from: { route: { id: from } },
		to: { route: { id: to } },
		...extra
	}) as unknown as OnNavigate;
const dataset: DOMStringMap = {};
let place: { hidden: boolean; style: { opacity: string } };

beforeEach(() => {
	system.prefersReducedMotion = false;
	delete dataset.motion;
	vi.clearAllMocks();
	place = { hidden: false, style: { opacity: '' } };
	vi.stubGlobal('document', { documentElement: { dataset }, getElementById: () => place });
});
afterEach(() => vi.unstubAllGlobals());

describe.each([
	['the system prefers reduced motion', () => (system.prefersReducedMotion = true)],
	['the user chose reduced motion', () => (dataset.motion = 'off')]
])('when %s', (_, reduce) => {
	beforeEach(reduce);

	it('reports reduced motion', () => {
		expect(motionMode()).toBe('reduced');
	});

	it.each(Object.entries(transitions))('%s only crossfades, within 120 ms', (_, transition) => {
		const config = transition();
		expect((config.delay ?? 0) + (config.duration ?? 0)).toBeLessThanOrEqual(reducedCrossfadeMs);
		expect(config.css?.(0.4, 0.6)).toBe('opacity: 0.4');
	});

	it('changes the place at once', () => {
		expect(transitionPage(navigation('/', '/settings'))).toBeUndefined();
		expect(rekta.leave).not.toHaveBeenCalled();
	});
});

describe('with full motion', () => {
	it('travel moves along the offset while fading', () => {
		expect(travel(node, { x: 10, y: 20 }).css?.(0.5, 0.5)).toBe(
			'opacity: 0.5; transform: translate(5px, 10px)'
		);
	});

	it('lets the old place leave and hands SvelteKit what lets the new one come', async () => {
		const arrive = await transitionPage(navigation('/', '/settings'));
		expect(rekta.leave).toHaveBeenCalledWith(place, { back: false });
		expect(place.style.opacity).toBe('0');
		expect(rekta.enter).not.toHaveBeenCalled();

		arrive!();
		expect(rekta.enter).toHaveBeenCalledWith(place, { back: false });
		expect(place.style.opacity).toBe('');
	});

	it.each([
		['back through history', -1, true],
		['forward through history', 1, false]
	])('runs %s the matching way round', async (_, delta, back) => {
		const arrive = await transitionPage(navigation('/', '/settings', { type: 'popstate', delta }));
		arrive!();
		expect(rekta.leave).toHaveBeenCalledWith(place, { back });
		expect(rekta.enter).toHaveBeenCalledWith(place, { back });
	});

	it('never lets SvelteKit render a place that a newer navigation has overtaken', async () => {
		let goneBy = () => {};
		rekta.leave.mockImplementationOnce(() => new Promise<void>((done) => (goneBy = done)));
		const rendered = vi.fn();
		void transitionPage(navigation('/', '/settings'))!.then(rendered);
		await transitionPage(navigation('/', '/board'));

		goneBy();
		await new Promise((resolve) => setTimeout(resolve));
		expect(rendered).not.toHaveBeenCalled();
	});

	it('does not let a place come in once a newer navigation has overtaken it', async () => {
		const arrive = await transitionPage(navigation('/', '/settings'));
		void transitionPage(navigation('/', '/board'));
		arrive!();
		expect(rekta.enter).not.toHaveBeenCalled();
	});

	it('leaves the place to the newer navigation when the overtaken one is aborted', async () => {
		let abort = (_: Error) => {};
		const complete = new Promise((_, reject) => (abort = reject));
		await transitionPage(navigation('/', '/activity', { complete }));
		void transitionPage(navigation('/', '/board'));

		abort(new Error('aborted'));
		await new Promise((resolve) => setTimeout(resolve));
		expect(place.style.opacity).toBe('0');
	});

	it('shows the place again when the navigation is aborted after it left', async () => {
		let abort = (_: Error) => {};
		const complete = new Promise((_, reject) => (abort = reject));
		await transitionPage(navigation('/', '/activity', { complete }));
		expect(place.style.opacity).toBe('0');

		abort(new Error('aborted'));
		await new Promise((resolve) => setTimeout(resolve));
		expect(place.style.opacity).toBe('');
	});

	it('keeps parameter changes within the same route free of a place change, and ends a running one', () => {
		place.style.opacity = '0';
		expect(transitionPage(navigation('/projects/[id]', '/projects/[id]'))).toBeUndefined();
		expect(rekta.leave).not.toHaveBeenCalled();
		expect(rekta.finish).toHaveBeenCalled();
		expect(place.style.opacity).toBe('');
	});
});

describe('motion values', () => {
	const rekta = readFileSync(new URL('../styles/rekta.tokens.css', import.meta.url), 'utf8');
	const token = (name: string) => rekta.match(new RegExp(`${name}: ([^;]+);`))![1];

	it("are Rekta's durations", () => {
		for (const [name, ms] of Object.entries(duration))
			expect(token(`--rk-duration-${name}`)).toBe(`${ms}ms`);
	});

	it.each(Object.entries(easing))("easing.%s is Rekta's curve of that name", (name, ease) => {
		const [x1, y1, x2, y2] = token(`--rk-ease-${name}`)
			.replace(/cubic-bezier\((.*)\)/, '$1')
			.split(',')
			.map(Number);
		const curve = cubicBezier(x1, y1, x2, y2);
		for (const progress of [0, 0.25, 0.5, 0.75, 1])
			expect(ease(progress)).toBeCloseTo(curve(progress), 6);
	});
});

describe('pivotGlideTarget', () => {
	const gap = 10;
	// five titles, the active one drawn 100 wide, the others 50; the titles may fill 200
	const strip = (active: number) => [50, 50, 50, 50, 50].map((w, i) => (i === active ? 100 : w));
	const lefts = (widths: number[]) =>
		widths.map((_, i) => widths.slice(0, i).reduce((x, w) => x + w + gap, 0));

	it('holds a strip that fits still, whichever title is active', () => {
		for (let active = 0; active < 3; active++)
			expect(pivotGlideTarget([40, 40, 40], active, gap, 200)).toBe(0);
	});

	it('shows the start for the first title and the end for the last', () => {
		const first = strip(0);
		const last = strip(4);
		expect(pivotGlideTarget(first, 0, gap, 200)).toBe(0);
		const total = lefts(last)[4] + last[4];
		expect(pivotGlideTarget(last, 4, gap, 200)).toBe(total - 200);
	});

	it('keeps the active title whole and the one before it inside the edge, for every title', () => {
		for (let active = 0; active < 5; active++) {
			const widths = strip(active);
			const x = lefts(widths);
			const to = pivotGlideTarget(widths, active, gap, 200);
			expect(x[active] + widths[active] - to, `title ${active} whole`).toBeLessThanOrEqual(200);
			expect(x[active] - to, `title ${active} not cut at the left`).toBeGreaterThanOrEqual(0);
			if (active > 0)
				expect(x[active - 1] - to, `predecessor of ${active}`).toBeGreaterThanOrEqual(0);
		}
	});

	it('moves on with the place in the order, never back', () => {
		const targets = [0, 1, 2, 3, 4].map((i) => pivotGlideTarget(strip(i), i, gap, 200));
		expect(targets).toEqual([...targets].sort((a, b) => a - b));
		expect(new Set(targets).size).toBeGreaterThan(2);
	});
});
