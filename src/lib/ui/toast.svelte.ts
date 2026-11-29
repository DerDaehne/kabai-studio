import { tokenMs } from './motion';

// Toast: toast('Gespeichert', 'success'). Call it in the browser only (module state is process-wide).
export type ToastTone = 'info' | 'success' | 'error';
/** A way out as a button. With `countdown` it takes something back, and its window closes in view. */
export type ToastAction = {
	label: string;
	run: () => void;
	countdown?: boolean;
	/** Runs when the window closes unused, so what the window guarded can be settled after a held toast too. */
	onExpire?: () => void;
};
export type Toast = {
	id: number;
	message: string;
	tone: ToastTone;
	action?: ToastAction;
	/** Milliseconds until it goes. */
	left: number;
	/** The whole window, fixed at creation: what a screen reader announces must not tick. */
	windowMs: number;
};
export type HoldReason = 'pointer' | 'focus';

const STEP_MS = 1000;

/** At most one: a new toast replaces the open one. */
export const toasts: Toast[] = $state([]);
let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
const holds = new Set<HoldReason>();
/** When the open toast runs out on the wall clock; unset while it stands still. Ticks only show it, they never count. */
let endsAt: number | undefined;

/** How long a toast stays: Rekta's `--rk-duration-toast`, which the product sets. */
export const toastMs = () => tokenMs('--rk-duration-toast');

/** Whether the open toast stands still because the pointer or focus is on it. */
export const isHeld = () => !!toasts[0] && holds.size > 0;

function expire(open: Toast) {
	dismiss(open.id);
	open.action?.onExpire?.();
}

/** A tick that comes late (stalled main thread, throttled tab) finds the time up and closes the toast at once. */
function showTimeLeft(open: Toast) {
	open.left = Math.max(0, endsAt! - Date.now());
	if (open.left <= 0) expire(open);
	else schedule();
}

function schedule() {
	clearTimeout(timer);
	timer = undefined;
	const [open] = toasts;
	if (!open || open.left <= 0) return;
	if (holds.size > 0) {
		endsAt = undefined;
		return;
	}
	endsAt ??= Date.now() + open.left;
	timer = setTimeout(() => showTimeLeft(open), (endsAt - Date.now()) % STEP_MS || STEP_MS);
}

/** Holding freezes what is left; letting go ends the window at a new time. */
function freezeTimeLeft(open: Toast) {
	if (endsAt !== undefined) showTimeLeft(open);
	endsAt = undefined;
}

/** Every toast goes after `timeout`, errors too: what has to stay belongs in the banner or at the field. */
export function toast(
	message: string,
	tone: ToastTone = 'info',
	timeout = toastMs(),
	action?: ToastAction
): number {
	const id = nextId++;
	holds.clear();
	endsAt = undefined;
	toasts.splice(0, toasts.length, { id, message, tone, action, left: timeout, windowMs: timeout });
	schedule();
	return id;
}

export function dismiss(id: number): void {
	const i = toasts.findIndex((t) => t.id === id);
	if (i === -1) return;
	if (i === 0) endsAt = undefined;
	toasts.splice(i, 1);
	schedule();
}

/** The window stands still while the pointer rests on the toast or focus is in it; each reason counts on its own. */
export function hold(reason: HoldReason, value: boolean): void {
	const wasHeld = holds.size > 0;
	if (value) holds.add(reason);
	else holds.delete(reason);
	const [open] = toasts;
	if (open && value && !wasHeld) freezeTimeLeft(open);
	schedule();
}

/** The notice has done its job once its action runs. */
export function runAction({ id, action }: Toast): void {
	dismiss(id);
	action?.run();
}
