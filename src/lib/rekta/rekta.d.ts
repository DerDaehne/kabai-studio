/*!
 * Rekta Design, vendored unchanged. Regenerate with scripts/sync-rekta.ts; never edit by hand.
 * Source: https://github.com/DerDaehne/Rekta-Design
 * Commit: 8de519b95aceb52e2bbbb0555fe53a77d82a09ca
 * Tag: v0.8.0
 * Generator: scripts/build.mjs of Rekta Design
 * Output: dist/rekta.d.ts
 * SHA-256 of everything below this header: 65b4c57227bd47ce1b606fdf1d5f368c7dd2e91bda3e270ea8eb9ea7492a1bcd
 * License: MIT, Copyright (c) 2026 DerDaehne; full text in NOTICE.
 * Notice: some token values derive from the Porsche Design System source code (Apache License 2.0).
 * No Porsche fonts, icons, assets or marks are included.
 */
// Rekta Design: TypeScript declarations for rekta.js. Written by hand next to the script; docs/behaviour.md is the
// prose for every member. --check fails when an export of rekta.js has no declaration here, or this declares one
// that rekta.js does not export.

/** Something that stops listening and gives back what it changed. */
export interface Destroyable { destroy(): void; }

type StatusName = 'info' | 'success' | 'warning' | 'error';
// never[]: every word function, whatever it takes, is assignable to it, and no `any` reaches a product's linter.
type Word = string | ((...args: never[]) => string);
/** The forms of an entry that counts, one per category of Intl.PluralRules for the locale; `other` is the fallback. */
export interface PluralForms { zero?: Word; one: Word; two?: Word; few?: Word; many?: Word; other: Word; }

export declare const version: string;

// Words and numbers ---------------------------------------------------------------------------------------------------

/** Every word rekta.js shows or says. Entries that count (undoWindow, selected, guardText, updatesWaiting,
 * needAttention) take plural forms. */
export declare const strings: Record<string, Word | PluralForms>;
/** Replaces those words; `null` gives back the English ones. */
export declare function setStrings(partial: Record<string, Word | PluralForms> | null): void;
export declare function setLocale(tag: string): void;
/** The locale in use: the one set, else the document's lang, else the browser's. */
export declare function locale(): string;
/** A figure as charts show it: compact from a thousand up, in the locale's separators. */
export declare function number(v: number, options?: { compact?: boolean }): string;

// Tokens, prefs, keys -------------------------------------------------------------------------------------------------

export declare const tokens: {
  value(name: string, el?: Element): string;
  ms(name: string, el?: Element): number;
  number(name: string, el?: Element): number;
  /** A length in px, whatever form it is written in (px, rem, calc()). */
  px(name: string, el?: Element): number;
};

type PrefName = 'theme' | 'ground' | 'density' | 'motion' | 'contrast' | 'transparency' | 'accent';
/** A named accent of tokens/rekta.accents.json, or `product`: the product's own `--rk-accent` (ink when it sets none). */
type AccentName = 'product' | 'ink' | 'teal' | 'steel' | 'violet' | 'mauve' | 'pink' | 'magenta';
export declare const prefs: {
  key: string;
  read(): Partial<Record<PrefName, string>>;
  write(all: Partial<Record<PrefName, string>>): void;
  get(name: 'theme'): 'system' | 'light' | 'dark' | 'dusk';
  get(name: 'ground'): 'normal' | 'black';
  get(name: 'density'): 'auto' | 'comfortable' | 'compact';
  get(name: 'motion'): 'system' | 'on' | 'off';
  get(name: 'contrast'): 'system' | 'more' | 'normal';
  get(name: 'transparency'): 'system' | 'reduce' | 'normal';
  get(name: 'accent'): AccentName | (string & {});
  /** dusk: a theme of its own, made from a picture; its light or its dark variant as the system's setting says. */
  set(name: 'theme', value: 'system' | 'light' | 'dark' | 'dusk', options?: { remember?: boolean }): void;
  /** black: a dark theme (dark, or dusk's dark variant) on a black ground (for OLED screens), its glass the ground; a light one keeps its own. */
  set(name: 'ground', value: 'normal' | 'black', options?: { remember?: boolean }): void;
  set(name: 'density', value: 'auto' | 'comfortable' | 'compact', options?: { remember?: boolean }): void;
  set(name: 'motion', value: 'system' | 'on' | 'off', options?: { remember?: boolean }): void;
  /** more: every text pair at 7:1 and a frame on status tiles; normal: as designed, whatever the system asks. */
  set(name: 'contrast', value: 'system' | 'more' | 'normal', options?: { remember?: boolean }): void;
  /** reduce: glass is the ground and nothing blurs; normal: glass, whatever the system asks. */
  set(name: 'transparency', value: 'system' | 'reduce' | 'normal', options?: { remember?: boolean }): void;
  /** A named accent wins over the product's own; `product` goes back to it. A product's own names work as well when it
      styles `:root[data-accent="NAME"]` itself. */
  set(name: 'accent', value: AccentName | (string & {}), options?: { remember?: boolean }): void;
  restore(): void;
};

export declare const keys: {
  /** A key layer: `handler` returns true when it used the key (it is then prevented). Returns the remover. */
  on(priority: number, handler: (e: KeyboardEvent) => boolean | void): () => void;
  escapeIsFree(e: KeyboardEvent): boolean;
  isEditable(target: EventTarget | null): boolean;
};

// Start ---------------------------------------------------------------------------------------------------------------

export interface StartOptions {
  root?: Document | Element;
  restore?: boolean;
  locale?: string;
  strings?: Record<string, Word | PluralForms> | null;
  /** Where focus goes when the control it should return to is gone; `null` goes on to the defaults. */
  focusFallback?: (() => HTMLElement | null) | null;
}
export declare function start(options?: StartOptions): Destroyable;
export declare function press(scope?: Document | Element): Destroyable;

// Places --------------------------------------------------------------------------------------------------------------

export declare function arrive(el: Element): void;
export declare const turn: {
  /** `called`: a change to or from a place that is called up (`data-rk-called`) does not turn: the place called up rises in waves and leaves at once, the other one fades where it stands; by default, whether `place` is one. `page`: both are called up, so the change goes sideways. `carry`: a title that does not turn away but stands for the next enter(), which takes it to its own `carry`. */
  leave(place: Element, options?: { pressed?: Element | null; back?: boolean; called?: boolean; page?: boolean; carry?: Element | null }): Promise<void>;
  enter(place: Element, options?: { back?: boolean; focus?: HTMLElement | null; arriving?: boolean; called?: boolean; page?: boolean; carry?: Element | null }): Promise<void>;
  finish(): void;
  readonly running: boolean;
};

export interface PlaceChange { from: string | null; to: string; back: boolean; }
export interface Router extends Destroyable {
  readonly current: string;
  readonly item: string | null;
  readonly below: string | null;
  readonly params: URLSearchParams;
  navigate(nameOrUrl: string, options?: { replace?: boolean; pressed?: Element | null }): Promise<unknown>;
  open(item: string | null, options?: { replace?: boolean }): void;
  setParams(params: string | URLSearchParams | Record<string, string>): void;
  back(name?: string): boolean;
  /** `fn` may hold a change of place: true at once, else false or a promise of the answer. */
  guard(fn: () => boolean | Promise<boolean>): () => void;
  onItem(place: string, fn: (item: string | null, info: { back: boolean; initial: boolean; params: URLSearchParams }) => string | void, options?: { push?: () => boolean }): () => void;
  urlOf(name: string, item?: string | null, params?: string | URLSearchParams): string;
}
export declare function places(options?: { root?: Document | Element; mode?: 'hash' | 'path'; base?: string; home?: string; title?: string; onChange?: (change: PlaceChange) => void }): Router;

export declare function panorama(el: HTMLElement, options?: { pivot?: HTMLElement | null }): Destroyable & {
  goTo(section: Element, options?: { focus?: boolean; instant?: boolean }): void;
  readonly current: Element | null;
};

export declare function pivot(el: HTMLElement, options?: {
  onSelect?: (index: number, item: HTMLElement) => void;
  turn?: typeof turn | null;
  /** When the chosen facet goes: its neighbour is chosen with onSelect ('select', the default) or without ('silent'). */
  gone?: 'select' | 'silent';
}): Destroyable & {
  /** By index, or by name (the tab's id, data-facet or its panel's id); `silent` calls no onSelect. */
  select(indexOrName: number | string, options?: { focus?: boolean; silent?: boolean }): void;
  /** Facets came or went: one tab stop, one chosen tab, panels hidden or revealed (rekta.js does it on its own too). */
  sync(): void;
  /** The chosen facet's data-facet, else its id, else its index. */
  readonly chosen: string | number | null;
  readonly wide: boolean;
  layout(): void;
};

/** Every scrolled box of a place, and the window, as plain data for a router's history entry. */
export interface ScrollState { y: number; at: Record<string, [number, number]>; }
/** A restore that waits for content rendered after the navigation; `pending` until every offset is set or it gives up. */
export interface ScrollRestore { readonly pending: boolean; cancel(): void; }
export declare function scrollState(root: Element): Destroyable & { capture(): ScrollState; restore(state: ScrollState | null | undefined): ScrollRestore };

export declare function strip(el: HTMLElement): Destroyable & { layout(): void };

// Feedback ------------------------------------------------------------------------------------------------------------

export type ToastEnd = 'expired' | 'undone' | 'replaced' | 'acted' | 'opened' | 'dismissed' | 'merged';
export interface ToastOptions {
  key?: string;
  undo?: (() => void) | null;
  from?: HTMLElement | null;
  action?: string;
  act?: { label: string; run: () => void } | null;
  status?: StatusName | '';
  /** The undo window in ms (default: duration-toast). */
  windowMs?: number;
  onEnd?: ((reason: ToastEnd) => void) | null;
  /** A notification's title, in semibold over its text (which is then cut after two lines). */
  title?: string;
  /** The sender's icon at the start: a name from the icon set, or an element drawn in the text colour. */
  icon?: string | Element | null;
  /** The notification's own picture (an avatar, a cover) in place of the icon, cropped square. */
  picture?: string;
  /** The default action: pressing the text runs it and the toast ends `opened`. */
  open?: (() => void) | null;
  /** From another program: it enters whole from the window's edge, and pressing its text closes it when it has no `open`. */
  edge?: boolean;
}
export interface Toast {
  readonly key: string;
  readonly el: HTMLElement;
  readonly action: string;
  undo: (() => void) | null;
  leave(doUndo?: boolean, reason?: ToastEnd): void;
  /** What is left of the window from now; 0 ends the toast, held or not. */
  setRemaining(ms: number): void;
  /** Holding extends nothing any more: the window runs out although pointer or focus rest on the toast. */
  release(): void;
  /** New words, the window left alone; announced once only with `announce`. */
  setText(text: string, options?: { announce?: boolean }): void;
  readonly remaining: number;
  readonly held: boolean;
  readonly released: boolean;
  /** Catches the window up with the clock (rekta.js calls it when the page comes back into view). */
  sync(): void;
  update(text: string, undo: (() => void) | null, options?: { windowMs?: number; onEnd?: ((reason: ToastEnd) => void) | null }): void;
  /** A level indicator's key (`level()`), else null. */
  readonly level: string | null;
  /** A level indicator's new value (0 to 1) and figure: the meter glides, and its time starts again. */
  setLevel(value: number, text: string): void;
  readonly done: boolean;
}
export interface LevelOptions {
  /** An icon from the set, beside the word. */
  icon?: string;
  /** The figure; by default the value in per cent, in the locale's way. */
  text?: string;
  /** Calls with the same key update the one open (default: the word). */
  key?: string;
}
export interface Toaster extends Destroyable {
  show(text: string, options?: ToastOptions): Toast;
  /** A level indicator for a value changed by a key (volume, brightness): word, meter (value 0 to 1) and figure. */
  level(word: string, value: number, options?: LevelOptions): Toast;
  readonly open: Toast | null;
  dismiss(): void;
}
export declare function toaster(region: HTMLElement): Toaster;

export interface BannerState {
  word?: string;
  status?: StatusName;
  alert?: boolean;
  text: string;
  action?: string | { label: string; href: string };
  /** The word before the time ("since"). */
  since?: string;
  /** Replaces the time line ("until 18:00"). */
  until?: string;
  on?: string;
  off?: string;
  /** The person may hide it with a quiet × until it ends (never an alert; only with `liveWord`). */
  hideable?: boolean;
}
export declare function banner(el: HTMLElement, options: {
  states: Record<string, BannerState>;
  order?: string[];
  appbar?: HTMLElement | null;
  liveWord?: HTMLElement | null;
  toaster?: Toaster | null;
  onAction?: ((name: string) => void) | null;
}): Destroyable & {
  /** `since`: the real start (a Date, or anything new Date() reads), or false when it is unknown. */
  set(name: string, on: boolean, options?: { from?: HTMLElement | null; since?: Date | string | number | false | null; text?: string }): void;
  /** A new sentence for a state that is on: written in place, not announced again, its start kept. */
  update(name: string, text: string): void;
  toggle(name: string, options?: { from?: HTMLElement | null; since?: Date | string | number | false | null }): void;
  is(name: string): boolean;
  /** The person hid this state; it shows again once it ends and starts anew. */
  hidden(name: string): boolean;
  readonly shown: string | null;
};

/** With `dirty`, a close request asks in the sheet before unsaved input goes. Called again for an attached sheet, it
 * updates the options and returns the same handle. */
export declare function sheet(dialog: HTMLDialogElement, options?: { dirty?: (() => boolean) | null }): Destroyable & { readonly asking: boolean };
/** Choosing in place: a control with `data-rk-in="ID"` opens that list in the place of its group; the back row, Escape
 * and ← go back one level. */
export declare function inPlace(scope: HTMLElement): Destroyable & { readonly depth: number; back(): boolean; reset(): void };
export declare function busy<T>(region: HTMLElement, work: Promise<T> | (() => Promise<T>)): Promise<T>;
export declare function pending<T>(button: HTMLElement, work: Promise<T> | (() => Promise<T>), options?: { label?: string }): Promise<T | undefined>;

// Floating surfaces, collections --------------------------------------------------------------------------------------

/** Below the control when it fits, else above, else on the side with more room, inside the window; `align: 'center'`
 * (the default under a control marked `data-rk-align="center"`) centres it on the control. */
export declare function place(el: HTMLElement, anchor: Element, options?: { align?: 'start' | 'center' }): void;

export declare function menu(trigger: HTMLElement, el: HTMLElement, options?: {
  onSelect?: (item: HTMLElement) => void;
  summary?: string | null;
  /** Default: the trigger's `data-rk-align`, else 'start'. */
  align?: 'start' | 'center';
}): Destroyable & {
  open(index?: number): void;
  close(focusTrigger?: boolean): void;
  set(isChecked: (item: HTMLElement) => boolean): void;
};

export interface Selection extends Destroyable {
  selected(): HTMLElement[];
  only(item: HTMLElement, options?: { show?: boolean }): void;
  toggle(item: HTMLElement): void;
  clear(): void;
  selectAll(): void;
  readonly mode: boolean;
  refresh(): void;
}
export declare function select(el: HTMLElement, options?: {
  items?: string;
  onShow?: ((item: HTMLElement) => void) | null;
  onChange?: ((items: HTMLElement[], info: { mode: boolean }) => void) | null;
  appbar?: HTMLElement | null;
}): Selection;

export declare function table(el: HTMLTableElement | HTMLElement, options?: {
  onSort?: (sort: { column: number; dir: 'ascending' | 'descending'; th: HTMLTableCellElement }) => void;
  select?: boolean | null;
  onShow?: ((row: HTMLElement) => void) | null;
  onSelect?: ((rows: HTMLElement[], info: { mode: boolean }) => void) | null;
  appbar?: HTMLElement | null;
  columns?: boolean | { key: string } | null;
  edit?: { onCommit(row: HTMLElement, cell: HTMLElement, value: string, old: string): void | Promise<unknown> } | null;
}): Destroyable & {
  selected(): HTMLElement[];
  only(row: HTMLElement, options?: { show?: boolean }): void;
  clear(): void;
  selectAll(): void;
  readonly mode: boolean;
  sort(column: number, dir?: 'ascending' | 'descending'): void;
  hide(i: number): void;
  show(i: number): void;
  hidden(): number[];
  width(i: number, px?: number | null): number | void;
  edit(cell: HTMLElement): void;
  refresh(): void;
};

export declare function split(el: HTMLElement, options?: { key?: string | null }): Destroyable & {
  show(pane: 'detail' | 'list', options?: { focus?: boolean }): void;
  reveal(dir?: number): void;
  readonly sideways: boolean;
  readonly showing: 'detail' | 'list';
};

export interface PaletteItem { label: string; group?: string; keys?: string; keywords?: string; href?: string; run?: () => void; }
export declare function palette(el: HTMLElement, options?: {
  items?: () => PaletteItem[];
  trigger?: HTMLElement | null;
  router?: Router | null;
  shortcut?: string;
}): Destroyable & { open(): void; close(): void; readonly isOpen: boolean };

export declare function appbar(el: HTMLElement, options?: { more?: HTMLElement | null }): Destroyable & { layout(): void };

// Forms ---------------------------------------------------------------------------------------------------------------

export declare function disable(control: HTMLElement, reason: string | null): void;
export declare function confirm(options: {
  title: string;
  text?: string;
  kicker?: string;
  ok?: string;
  cancel?: string;
  /** The primary answer, with focus. `'cancel'` for an action that cannot be undone: `ok` is then the destructive
   * button (`data-status="error"`). */
  safe?: 'ok' | 'cancel';
  root?: Element;
}): Promise<boolean>;
export declare function form(el: HTMLFormElement, options?: {
  validators?: Record<string, (value: string, control: HTMLElement) => string | void | null | undefined>;
  onSubmit?: ((values: Record<string, string>) => void | Promise<unknown>) | null;
  submit?: HTMLElement | null;
}): Destroyable & {
  check(): boolean;
  setErrors(map: Record<string, string>, message?: string): void;
  clear(): void;
  /** Each control in error, with its message. */
  readonly errors: { c: HTMLElement; m: string }[];
};
export declare function guard(el: HTMLFormElement, options?: { router?: Router | null; what?: string }): Destroyable & {
  readonly dirty: boolean;
  changed(): HTMLElement[];
  clean(): void;
  restore(): void;
};

export interface ComboOption { label: string; value?: string; group?: string; hint?: string; keywords?: string; }
export declare function combobox(input: HTMLInputElement, options?: {
  options?: (string | ComboOption)[] | (() => (string | ComboOption)[]);
  source?: ((query: string) => Promise<(string | ComboOption)[]>) | null;
  onSelect?: ((option: { label: string; value: string } | null) => void) | null;
  free?: boolean;
}): Destroyable & { open(): void; close(): void; readonly value: string | null; set(value: string): void };
export declare function stepper(el: HTMLElement): Destroyable;
export declare function drop(el: HTMLElement, options?: { onFiles?: ((accepted: File[], refused: File[]) => void) | null; accept?: string | null }): Destroyable;

// Desktop -------------------------------------------------------------------------------------------------------------

export declare function contextMenu(scope: Element, el: HTMLElement, options?: {
  target?: string;
  onOpen?: ((target: HTMLElement, event: Event) => boolean | void) | null;
  onSelect?: ((item: HTMLElement, target: HTMLElement) => void) | null;
}): Destroyable & { open(target: HTMLElement): void; close(): void; readonly target: HTMLElement | null };

/** A grid of tiles that open: one tab stop, ← → ↑ ↓ to the nearest tile that way (across a panorama's grids), Home
 * End, letters jump. start() attaches it to every .rk-tiles holding a tile that opens. */
export declare function grid(el: HTMLElement): Destroyable & { refresh(): void };
export declare function tree(el: HTMLElement, options?: {
  onShow?: ((li: HTMLElement) => void) | null;
  onToggle?: ((li: HTMLElement, open: boolean) => void) | null;
}): Destroyable & {
  expand(li: HTMLElement, open: boolean): void;
  expandAll(open?: boolean): void;
  select(li: HTMLElement, show?: boolean): void;
  selected(): HTMLElement | null;
  refresh(): void;
};

export declare function sortable(list: HTMLElement, options?: {
  items?: string;
  handle?: string;
  onMove?: ((from: number, to: number, item: HTMLElement) => void) | null;
}): Destroyable & { move(item: HTMLElement, to: number): boolean; refresh(): void };

/** Rows and headings that open what they hold right below them (`button.rk-fold` with `aria-controls`): a press, Enter,
 * Space, → and ←. `start()` attaches it to the page. */
export declare function folds(scope?: ParentNode & EventTarget): Destroyable & { set(head: HTMLElement, open: boolean): void };

/** The words of a flow's steps in one row (`.rk-steps` around an `ol`): done, at hand (`at`, from 0; the number of steps:
 * all done) and to come; two lines where the row does not fit. */
export declare function steps(el: HTMLElement, options?: { at?: number }): Destroyable & { readonly at: number; go(to: number): void };

/** A statement block of values to copy: one focus stop, Ctrl/Cmd+C copies it whole as lines (`text`, else the lines it
 * shows) and the toaster says "copied"; a refusal is said in the block's hint. A block of code (`.rk-code`) keeps its
 * lines, scrolls sideways and gets a button that copies it. */
export declare function copyable(el: HTMLElement, options?: {
  toaster?: Toaster | null;
  text?: string | (() => string) | null;
}): Destroyable;

/** Entries a person may remove: a `data-rk-remove` button, Delete, or a drag towards the trailing edge. `left`: the
 * entry has already gone from sight (a drag), so remove it at once. When no entry is left, focus goes to the control
 * before the list, else to the place's focus fallback; `focusBefore()` does that for a control that empties the list. */
export declare function removable(list: HTMLElement, options?: {
  items?: string;
  onRemove?: (item: HTMLElement, how: { left: boolean }) => void;
}): Destroyable & { remove(item: HTMLElement): void; focusBefore(): void };

export declare function virtual(el: HTMLElement, options: {
  count?: number;
  render: (i: number, row: HTMLElement) => void;
  /** An item's words, for the letter jump; without it, the text render() writes. */
  text?: ((i: number) => string) | null;
  onShow?: ((i: number) => void) | null;
  onChange?: ((indices: number[], info: { mode: boolean }) => void) | null;
  appbar?: HTMLElement | null;
  label?: string;
}): Destroyable & {
  refresh(count?: number): void;
  scrollTo(i: number): void;
  selected(): number[];
  only(i: number): void;
  clear(): void;
  readonly mode: boolean;
  readonly count: number;
};

/** by: the name of the program that took the step; the person's own steps leave it out. */
export interface UndoAction { label: string; run: () => unknown; undo: () => unknown; redo?: () => unknown; by?: string; }
export declare function undoStack(options?: { toaster?: Toaster | null; limit?: number }): Destroyable & {
  do(action: UndoAction): Promise<void>;
  /** Resolves false when there was nothing to undo. */
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  entries(): { label: string; by: string; at: number; done: boolean }[];
  clear(): void;
};

/** One answer while it grows: `write` appends words (a line break starts a paragraph), `end` finishes it, with a note
 * where something is missing. Once it has ended, both do nothing. */
export interface Answer { readonly post: HTMLElement; write(text: string): void; end(note?: string): void }
/** A conversation as rows. `onSend` gets the text the person sent, already added as their post; `onStop` tells the
 * product that the person has stopped the answer. `me` names the person where "you" is not enough. */
export declare function chat(el: HTMLElement, options?: {
  onSend?: ((text: string) => void) | null;
  onStop?: (() => void) | null;
  me?: string;
}): Destroyable & {
  add(post: { by: string; text: string; time?: string }): HTMLElement;
  begin(post: { by: string }): Answer;
  readonly following: boolean;
};

export declare function live(region: HTMLElement, options?: { stale?: number; age?: HTMLElement | null; hold?: boolean }): Destroyable & {
  update(apply: () => void, key?: string): void;
  flush(): void;
  beat(): void;
  offline(on?: boolean): void;
  readonly state: 'fresh' | 'stale' | 'offline';
  readonly held: boolean;
  readonly waiting: number;
};

// Data ----------------------------------------------------------------------------------------------------------------

export interface ChartSeries { label: string; values: (number | null)[]; code?: number; }
export interface ChartOptions {
  type?: 'line' | 'bars';
  labels: string[];
  series: ChartSeries[];
  unit?: string;
  min?: number;
  max?: number;
  height?: number;
  summary?: string;
  table?: boolean;
}
export declare function chart(el: HTMLElement, options: ChartOptions): Destroyable & {
  update(options: Partial<ChartOptions>): void;
  readonly active: number;
};

// Shell ---------------------------------------------------------------------------------------------------------------

export declare function icon(name: string, options?: { label?: string; src?: string }): SVGSVGElement;
export declare function titlebar(el: HTMLElement, options?: { router?: Router | null }): Destroyable;
export interface PwaState { supported: boolean; installed: boolean; canInstall: boolean; offlineReady: boolean; updateReady: boolean; }
export declare function pwa(options?: { sw?: string; toaster?: Toaster | null; onChange?: ((state: PwaState) => void) | null }): Destroyable & {
  readonly state: PwaState;
  /** Resolves true when the user accepted. */
  install(): Promise<boolean>;
  update(): void;
  check(): Promise<void>;
};

// Motion --------------------------------------------------------------------------------------------------------------

export declare function reflow<T>(scope: Element, change: () => T, options?: { items?: Element[] | null; size?: boolean }): Promise<T>;
export declare function enter(el: Element): Promise<void>;
export declare function leave(el: Element): Promise<Animation | null>;
export declare function presence(scope: Element, options: { items?: (() => Element[]) | Iterable<Element>; show: (item: Element) => boolean }): Promise<void>;
export declare function tileUpdate(tile: HTMLElement, change: () => void, options?: { kind?: 'peek' | 'flip' }): Promise<void>;
/** A short indicator stands in place of an app-bar control and turns back `timing.level` after the last call. */
export declare function indicate(control: HTMLElement, content: Element): void;
/** A clock's or countdown's figures change: only the characters that changed roll. */
export declare function roll(el: Element, text: string): Promise<void>;
/** The gaps behind the hand stretch while someone scrolls fast, what it pushes stays close, and the content gives at the end. start() calls it. */
export declare function elastic(root?: ParentNode): { destroy(): void };
/** The keyboard's focus ring travels from one control of a group to the next. start() calls it. */
export declare function ringTravels(root?: ParentNode): { destroy(): void };
/** A part that answers a gesture nobody can see hints at it when tapped: the gesture's way and back. */
export declare function nudge(el: Element, direction: 'left' | 'right' | 'up' | 'down'): Promise<void>;
/** `points` as in the polyline's attribute ("0,4 10,2 20,6"). */
export declare function sparkTo(line: SVGPolylineElement, points: string): void;
export declare function crossfade(change: () => void): Promise<void>;
