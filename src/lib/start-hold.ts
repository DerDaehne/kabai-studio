import { tick } from 'svelte';
import type { ActionResult } from '$app/forms';

// long enough to read the new names, too short to feel broken
const HOLD_MS = 1000;

let heldUntil = 0;
let keyRepeats = false;
if (typeof window !== 'undefined') {
	addEventListener('keydown', (event) => (keyRepeats = event.repeat), true);
	// the release of a key can get lost, e.g. when the window loses focus, so a pointer ends the repeat too
	for (const end of ['keyup', 'pointerdown'])
		addEventListener(end, () => (keyRepeats = false), true);
}

/** Whether a press that starts work is to be ignored: a key repeat, or one too soon after a changed staffing. */
export const startsHeld = () => keyRepeats || performance.now() < heldUntil;

/** Shows a start's outcome; a changed staffing holds further starts until the new names have been on the page. */
export async function showOutcome(result: ActionResult, show: () => Promise<unknown>) {
	if (result.type !== 'failure' || result.data?.code !== 'staffing_changed')
		return void (await show());
	heldUntil = Infinity;
	try {
		await show();
		await tick();
	} finally {
		heldUntil = performance.now() + HOLD_MS;
	}
}
