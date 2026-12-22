import { describe, expect, it } from 'vitest';
import { STEP_ORDER, VARIANTS, type Variant } from './variants';

describe('variants', () => {
	it.each(Object.keys(VARIANTS) as Variant[])(
		'the board order lists every step of the %s variant in its order',
		(variant) => {
			const own = STEP_ORDER.filter((step) => VARIANTS[variant].includes(step));
			expect(own).toEqual(VARIANTS[variant]);
		}
	);
});
