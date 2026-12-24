/*!
 * Rekta Design, vendored unchanged. Regenerate with scripts/sync-rekta.ts; never edit by hand.
 * Source: https://github.com/DerDaehne/Rekta-Design
 * Commit: 8de519b95aceb52e2bbbb0555fe53a77d82a09ca
 * Tag: v0.8.0
 * Generator: scripts/build.mjs of Rekta Design
 * Output: dist/rekta.js
 * SHA-256 of everything below this header: 385ea4b49c74584baff41e83a082816daa4cb2b6d0376792810feae53859d8d3
 * License: MIT, Copyright (c) 2026 DerDaehne; full text in NOTICE.
 * Notice: some token values derive from the Porsche Design System source code (Apache License 2.0).
 * No Porsche fonts, icons, assets or marks are included.
 */
/* Rekta Design behaviour. A framework-free ES module with no dependencies.

   Every timing and angle comes from the --rk- tokens, so reduced motion (every motion duration 0s) makes each step
   instant, never skipped. State the script writes lives in data-rk-* attributes and --_rk-* properties, never in
   classes, so a framework that owns className keeps working. Each controller returns { destroy() }.

   The parts:
     prefs      theme, ground, density, motion, contrast, transparency and accent switches on the root element,
                remembered per user
     keys       one layered keyboard dispatcher: the innermost thing that owns a key gets it (Escape, Ctrl/Cmd+Z)
     press      tiles nudge back where they are pressed; dragging or selecting text never activates them
     turn       the place change as two primitives, leave() and enter(), any router can call
     places     a small router for places mounted in the page: URLs, history, back, titles, focus
     panorama   sideways sections: one wheel gesture latches to one scroller, keyboard jumps, the pivot follows
     pivot      facets of a place: fixed order, glide, keyboard
     toaster    one toast at a time, with an undo window that holds while hovered or focused
     banner     one lasting system state at a time, the most severe first
     sheet      a short question from the top edge, compact from the bottom edge, where a finger draws it away
     busy       a data region loads: the line after busy-delay, never a flash
     pending    a button's action runs: it says what it is doing, at the same width
     menu       a menu button with a floating list, placed next to its control
     select     selection by a press: a click selects and shows, Ctrl/Cmd+click starts the selection mode
     table      sorting, selection, labels for the stacked layout
     split      a list and its current item: a draggable divider sideways, one pane at a time compact
     palette    go to a place or run a command, from a list that rises from the app bar (Ctrl/Cmd+K)
     appbar     controls that do not fit move into a "more" menu
     form       late checks, early corrections, a summary of what needs attention, server answers at the field
     guard      unsaved input asks before it is left behind
     confirm    a short question in a sheet, the safe answer first
     disable    a control that cannot act now says why
     tips       a short ink label for a control, after a rest of the pointer or on keyboard focus
     contextMenu a menu where the pointer is: a right click, a long press, Shift+F10
     grid       a grid of tiles that open is one tab stop; the arrows move to the nearest tile that way
     tree       a hierarchy that opens and closes, one tab stop
     sortable   items reordered by their grip, with the pointer or the keyboard
     virtual    a list of any length: only the rows in view exist
     undoStack  actions that can be taken back and done again (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z)
     live       a live region says how fresh it is, goes stale, and holds still while you look
     chat       a conversation as rows: an answer grows and holds still for whoever reads further up; send becomes stop
     chart      a line or bar chart in ink and grey: one axis, a tooltip at every point, a table of the numbers
     icon       an icon from the sprite, decoration or an image with a name
     titlebar   the title bar of an installed app: the drag area, back, the place's name
     pwa        installable and offline: the service worker, the update toast, install()
     reflow     FLIP: what a change moves or resizes glides there (a tile resized, a grid re-flowed)
     enter, leave, presence   things arrive in and leave a list or a grid; the rest close the gap
     tileUpdate a live tile has news: the new number peeks up, a new status peeks with all the tile says
     nudge      a part whose gesture nobody can see (a swipe) hints at it when it is only tapped
     sparkTo    a live line moves to its new points
     crossfade  a change of the whole look fades instead of flipping
     combobox   a field with a list of choices that filters as you type
     stepper    a number field between − and +, repeating while held
     drop       a zone that takes dropped or chosen files
     strings    every word the script shows or says, English unless a product sets its own; locale() and number()
     start      the defaults for a page: prefs, press, sheets, steppers, sliders, switches, arrival build-in, words
     tokens     token values as they apply right now (theme, density, reduced motion) */

export const version = '0.8.0';

// Tokens -------------------------------------------------------------------------------------------------------------
// The document's root, looked up when used: importing the module touches no DOM, so it loads during server rendering.
const docEl = () => document.documentElement;
function css(name, el = docEl()) { return getComputedStyle(el).getPropertyValue(name).trim(); }
function ms(name, el) { const v = css(name, el); return (parseFloat(v) || 0) * (/ms$/.test(v) ? 1 : 1000); }
function num(name, el) { return parseFloat(css(name, el)) || 0; }
// A length token in px, whatever unit it is written in (rem follows the root's font size).
// A length token in px, whatever it is written as: px and rem directly, anything else (calc(), a var() of a calc(), em)
// through an element sized by it, so a product's override in any length form reads right.
function px(name, el) {
  const v = css(name, el);
  if (/^-?[\d.]+(px)?$/.test(v)) return parseFloat(v);
  if (/^-?[\d.]+rem$/.test(v)) return parseFloat(v) * (parseFloat(getComputedStyle(docEl()).fontSize) || 16);
  if (!v) return 0;
  const host = el && el.isConnected ? el : document.body, probe = document.createElement('span');
  probe.dataset.rkProbe = '';
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;width:var(${name});height:0;padding:0;border:0`;
  host.appendChild(probe);
  const w = probe.getBoundingClientRect().width;
  probe.remove();
  return w || 0;
}

// Words and numbers -------------------------------------------------------------------------------------------------
// Every word rekta.js shows or says comes from strings, English by default. start({ locale, strings }) or
// setStrings({ ... }) replaces any of them: a value is a string, or a function of the same arguments returning one.
// An entry that counts (COUNT_ARG names the argument) is a set of plural forms, { one, few, many, other, ... }, picked
// with Intl.PluralRules for the locale; each form is a string or a function of the same arguments.
// Numbers and times follow the locale (start's, else the document's lang, else the browser's).
// rk-strings-begin
export const strings = {
  undo: 'undo', redo: 'redo', ok: 'ok', cancel: 'cancel', live: 'live', since: 'since', any: 'any', field: 'field',
  noValue: 'no value', reload: 'reload',
  undoWindow: { one: (seconds, again) => `, 1 second to${again ? ' undo' : ''}`, other: (seconds, again) => `, ${seconds} seconds to${again ? ' undo' : ''}` },
  bannerStill: (event, word) => `${event}. The banner keeps showing “${word}” until that ends.`,
  hide: 'hide',
  bannerHidden: (word) => `${word} hidden. The app bar keeps showing it until it ends.`,
  chosen: (summary, chosen) => `${summary}: ${chosen}`,
  selected: { one: (n) => `${n} selected`, other: (n) => `${n} selected` },
  columnWidth: (column) => `width of ${column}`,
  cellRefused: 'That value was not taken.',
  paletteEmpty: (query) => `Nothing to go to or run matches “${query}”.`,
  saveFailed: 'Could not save. Try again.',
  guardWhat: 'This form',
  guardKicker: 'unsaved',
  guardTitle: 'Leave without saving?',
  guardText: { one: (what) => `${what} has 1 unsaved change.`, other: (what, n) => `${what} has ${n} unsaved changes.` },
  guardDiscard: 'discard changes',
  guardKeep: 'keep editing',
  discardTitle: 'Discard what you entered?',
  move: (item) => `move ${item}`,
  inBack: (name) => `back · ${name}`,
  nothingToUndo: 'Nothing to undo.',
  undone: (what) => `Undone: ${what}`,
  justNow: 'just now',
  secondsAgo: (s) => `${s} s ago`,
  minutesAgo: (m) => `${m} min ago`,
  at: (time) => `at ${time}`,
  updated: (ago) => `updated ${ago}`,
  heldUpdated: (ago) => `held while you look · updated ${ago}`,
  staleFor: (s, m, time) => `stale · no update for ${s < 60 ? `${s} s` : m < 60 ? `${m} min` : `since ${time}`}`,
  offlineSince: (ago) => `offline · last update ${ago}`,
  updatesWaiting: { one: '1 update waiting · show', other: (n) => `${n} updates waiting · show` },
  chartName: (type, series, from, to) => `${type === 'bars' ? 'Bar' : 'Line'} chart of ${series.join(' and ')}, ${from} to ${to}. Use the arrow keys to read each value; a table follows.`,
  chartNumbers: 'show the numbers',
  installed: 'Installed. It opens in a window of its own.',
  newVersion: 'A new version is ready.',
  noMatch: (query) => `Nothing matches “${query}”.`,
  nothingYet: 'Nothing to choose yet.',
  needAttention: { one: '1 field needs attention', other: (n) => `${n} fields need attention` },
  pickedUp: (item, at, of) => `${item} picked up, position ${at} of ${of}. ↑ ↓ to move, Space to put down, Escape to put back.`,
  putDown: (item, at, of) => `${item} put down at position ${at} of ${of}.`,
  putBack: (item) => `${item} put back.`,
  position: (item, at, of) => (item ? `${item}: position ${at} of ${of}.` : `position ${at} of ${of}`),
  loadFailed: 'Could not load the choices. Type to try again.',
  keyMeta: (os) => (os === 'windows' ? 'Win' : 'Super'),
  cannotAct: (label, reason) => `${label} (${reason})`,
  back: 'back',
  copy: 'copy',
  copied: 'copied',
  notCopied: 'not copied',
  copyHint: (keys) => `${keys} copies`,
  you: 'you',
  send: 'send',
  stop: 'stop',
  writing: 'writing …',
  isWriting: (name) => `${name} is writing`,
  stopped: 'stopped · the rest is missing',
  newBelow: 'new · show',
  stepOf: (at, of) => `step ${at} of ${of}`,
  stepNext: (word) => `next: ${word}`,
  stepLast: 'the last step',
  stepDone: 'done',
};
// rk-strings-end
const COUNT_ARG = { undoWindow: 0, selected: 0, guardText: 1, updatesWaiting: 0, needAttention: 0 };
const DEFAULT_STRINGS = { ...strings };
let localeSet = '';
// setStrings(partial): replaces those words; setStrings(null) gives back the English ones.
export function setStrings(partial) { if (partial === null) Object.assign(strings, DEFAULT_STRINGS); else Object.assign(strings, partial); }
export function setLocale(tag) { localeSet = tag || ''; }
export function locale() { return localeSet || (typeof document !== 'undefined' && document.documentElement.lang) || (typeof navigator !== 'undefined' && navigator.language) || 'en'; }
function plural(n) { try { return new Intl.PluralRules(locale()).select(n); } catch { return n === 1 ? 'one' : 'other'; } }
function tx(key, ...args) {
  let v = strings[key];
  if (v && typeof v === 'object') { const n = Number(args[COUNT_ARG[key] || 0]); v = v[plural(n)] ?? v.other; }
  return typeof v === 'function' ? v(...args) : v === undefined ? key : String(v);
}
// number(v): a figure for a chart, a tooltip or a table: compact from a thousand up (1.2K, 1200 in German), in the
// locale's digits and separators.
export function number(v, { compact = true } = {}) {
  if (!Number.isFinite(v)) return String(v);
  const big = compact && Math.abs(v) >= 1e3;
  try { return new Intl.NumberFormat(locale(), big ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 2 }).format(v); }
  catch { return String(+v.toFixed(2)); }
}
function clock(date) { try { return new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(date); } catch { return date.toTimeString().slice(0, 5); } }
function bezier(name) {
  const m = /cubic-bezier\(([^)]+)\)/.exec(css(name));
  const [x1, y1, x2, y2] = m ? m[1].split(',').map(Number) : [0.25, 0.1, 0.25, 1];
  // Solve x(t) = x for t by Newton-Raphson, then return y(t), like a browser's own timing function.
  const a = (u, v) => 1 - 3 * v + 3 * u, b = (u, v) => 3 * v - 6 * u, c = (u) => 3 * u;
  const sx = (t) => ((a(x1, x2) * t + b(x1, x2)) * t + c(x1)) * t, sy = (t) => ((a(y1, y2) * t + b(y1, y2)) * t + c(y1)) * t;
  const dx = (t) => 3 * a(x1, x2) * t * t + 2 * b(x1, x2) * t + c(x1);
  return (x) => { let t = x; for (let i = 0; i < 8; i += 1) { const e = sx(t) - x; if (Math.abs(e) < 1e-4) break; const d = dx(t); if (Math.abs(d) < 1e-6) break; t -= e / d; } return sy(Math.min(1, Math.max(0, t))); };
}
// Read a token where it applies: tokens.value('--rk-accent'), tokens.ms('--rk-duration-short') (0 under reduced
// motion), tokens.number('--rk-space-m').
export const tokens = { value: css, ms, number: num, px };
const openLayer = (sel) => { try { return !!document.querySelector(sel); } catch { return false; } };
const later = (fn, wait) => (wait > 0 ? setTimeout(fn, wait) : (queueMicrotask(fn), 0));
const isEditable = (t) => !!t && (t.isContentEditable || (t.matches && t.matches('textarea, select, input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=button], [type=submit], [type=reset], [type=image])')));
// Type-ahead (docs/navigation.md): in a collection whose entries take focus, a letter or digit goes to the next entry
// whose text starts with it. Letters typed less than timing.type-ahead apart form a prefix ("mar" after "may"); the
// same letter again moves on to the next entry with it. Never in a text field: where there is a field, typing filters.
// typeAhead() keeps one collection's typing and returns find(e, entries, current, textOf): the entry to go to, or null
// when the key is not one it takes or nothing starts so. Entries may be elements or anything textOf reads (an index).
function typeAhead() {
  let typed = '', at = 0;
  return (e, entries, current, textOf = (x) => x.textContent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target) || !/^[\p{L}\p{N}]$/u.test(e.key)) return null;
    const now = Date.now();
    typed = now - at < (ms('--rk-duration-type-ahead') || 1000) ? typed + e.key.toLowerCase() : e.key.toLowerCase();
    at = now;
    const again = [...typed].every((c) => c === typed[0]), want = again ? typed[0] : typed, i = entries.indexOf(current);
    // A first letter, or the same one again, looks past the current entry; a longer prefix may still be the current one.
    const from = again ? i + 1 : Math.max(0, i), order = [...entries.slice(from), ...entries.slice(0, from)];
    return order.find((x) => String(textOf(x)).replace(/\s+/g, ' ').trim().toLowerCase().startsWith(want)) ?? null;
  };
}
// A box's glide ends where it is. _rkRaf says whether one runs, so it is cleared here and nowhere cancelled alone.
const haltScroll = (el) => { cancelAnimationFrame(el._rkRaf); el._rkRaf = 0; };
function animateScroll(el, to, duration, ease, side = 'left') {
  haltScroll(el);
  const from = side === 'left' ? el.scrollLeft : el.scrollTop;
  if (!duration || Math.abs(from - to) < 1) { el.scrollTo({ [side]: to, behavior: 'instant' }); return; }
  const t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / duration);
    el.scrollTo({ [side]: from + (to - from) * ease(t), behavior: 'instant' });
    el._rkRaf = t < 1 ? requestAnimationFrame(step) : 0;
  };
  el._rkRaf = requestAnimationFrame(step);
}
// Where focus goes when the element it should return to is gone: start({ focusFallback }), then a shown
// [data-rk-focus-fallback], the shown place's title, the page's h1, main.
let fallbackFocus = null;
function fallbackTarget() {
  const shownFirst = (sel) => [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length && !e.closest('[hidden], [inert]')) || null;
  return (fallbackFocus && fallbackFocus()) || shownFirst('[data-rk-focus-fallback]') || shownFirst('.rk-place:not([hidden]) .rk-title')
    || shownFirst('main h1') || shownFirst('h1') || document.querySelector('main');
}
function returnFocus(from) {
  const t = from && from.isConnected && !from.closest('[hidden]') ? from : fallbackTarget();
  if (!t) return;
  if (!t.hasAttribute('tabindex') && !t.matches('a[href], button, input, select, textarea, summary')) t.setAttribute('tabindex', '-1');
  t.focus();
}
// Where focus goes when the last of a list's entries goes: the tab stop Shift+Tab would reach from the list (inside the
// modal sheet it is in), else the sheet's title or the focus fallback. focus() itself tells whether a stop can take it.
function focusStopBefore(el) {
  const scope = el.closest('dialog:modal') || document;
  const radioStop = (c) => c.type !== 'radio' || c.checked || !c.name || !(c.form || scope).querySelector(`input[type=radio][name="${CSS.escape(c.name)}"]:checked`);
  const stops = [...scope.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')]
    .filter((c) => c.tabIndex >= 0 && !el.contains(c) && el.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_PRECEDING && radioStop(c));
  for (const c of stops.reverse()) { c.focus(); if (document.activeElement === c) return; }
  if (scope === document) returnFocus(null); else if (!focusHeading(scope)) scope.focus();
}
function focusHeading(scope) {
  const h = scope && scope.querySelector('.rk-title, .rk-group, h1, h2, h3');
  if (!h) return null;
  if (!h.hasAttribute('tabindex') && !h.matches('a, button, input, select, textarea')) h.setAttribute('tabindex', '-1');
  h.focus({ preventScroll: true });
  return h;
}

// Prefs --------------------------------------------------------------------------------------------------------------
// theme: system | light | dark | dusk (dusk: a theme of its own, its light or its dark variant as the system's setting
// says); ground: normal | black (black: a dark theme on a black ground, for OLED screens; a light one keeps its own);
// density: auto | comfortable | compact; motion: system | on | off; contrast: system |
// more | normal (more: every text pair at 7:1, a frame on status tiles); transparency: system | reduce | normal
// (reduce: glass is the ground, nothing blurs); accent: product | a named accent (ink, teal, steel, violet, mauve,
// pink, magenta: tokens/rekta.accents.json, which rekta.tokens.css carries as [data-accent]). The default removes the
// attribute, so the system setting (or the pointer, for density; the product's own --rk-accent, for the accent)
// decides. Set them before first paint.
const PREF_DEFAULT = { theme: 'system', ground: 'normal', density: 'auto', motion: 'system', contrast: 'system', transparency: 'system', accent: 'product' };
export const prefs = {
  key: 'rekta-prefs',
  read() { try { return JSON.parse(localStorage.getItem(this.key) || '{}'); } catch { return {}; } },
  write(all) { try { localStorage.setItem(this.key, JSON.stringify(all)); } catch { /* private mode: this visit only */ } },
  get(name) { return docEl().dataset[name] || PREF_DEFAULT[name]; },
  set(name, value, { remember = true } = {}) {
    if (!(name in PREF_DEFAULT)) throw new Error(`unknown pref ${name}`);
    const commit = () => {
      if (!value || value === PREF_DEFAULT[name]) delete docEl().dataset[name]; else docEl().dataset[name] = value;
      if (remember) { const all = this.read(); all[name] = this.get(name); this.write(all); }
      document.dispatchEvent(new CustomEvent('rk:prefs', { detail: { name, value: this.get(name) } }));
    };
    // A theme, ground, contrast or accent chosen by the user cross-fades (view transitions); a restored one applies before
    // the first paint.
    if ((name === 'theme' || name === 'ground' || name === 'contrast' || name === 'accent') && remember && this.get(name) !== (value || PREF_DEFAULT[name])) crossfade(commit);
    else commit();
  },
  restore() { const all = this.read(); for (const name of Object.keys(PREF_DEFAULT)) if (all[name]) this.set(name, all[name], { remember: false }); },
};

// Keys ---------------------------------------------------------------------------------------------------------------
// The innermost layer that wants a key gets it. Higher priority first: floating surfaces 40, a focused toast 30,
// a selection 20, the place (back) 10. A handler returns true when it used the key; it is then prevented.
const layers = [];
let keysBound = false;
function onKey(e) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  for (const layer of layers) {
    if (layer.fn(e)) { e.preventDefault(); return; }
  }
}
export const keys = {
  on(priority, fn) {
    const layer = { priority, fn };
    layers.push(layer); layers.sort((a, b) => b.priority - a.priority);
    if (!keysBound) { document.addEventListener('keydown', onKey); keysBound = true; }
    return () => { const i = layers.indexOf(layer); if (i >= 0) layers.splice(i, 1); };
  },
  // Escape may go back to the previous place only when nothing nearer wants it.
  escapeIsFree(e) {
    const t = e.target;
    if (isEditable(t)) return false;
    if (t.closest && t.closest('[role=combobox], [role=listbox], [role=menu], [aria-expanded=true]:not(.rk-fold)')) return false;
    if (openLayer(':modal') || openLayer(':popover-open')) return false;
    return true;
  },
  isEditable,
};

// Press --------------------------------------------------------------------------------------------------------------
// A tile nudges back where it is pressed. On touch it presses only after tap-delay without movement, so the start of a
// scroll never sinks it. Movement past 4px (8px on touch) releases it, and a click that follows a drag or a text
// selection inside the tile is cancelled: dragging never activates. A quick tap still shows the whole sink.
// Tiles that open something, and anything marked data-rk-press (a selectable row or entry, which tilts less).
const TILE = 'a.rk-tile, button.rk-tile, [data-rk-press]';
const CONTROL = 'button, input, select, textarea, label, summary';
// What a finger works itself, so it draws no surface from there: those, links, players, grips and controls by role.
const ACTS = `${CONTROL}, a, audio, video, .rk-grip, [data-rk-press], [role^='menuitem'], ${['button', 'link', 'checkbox', 'switch', 'radio', 'tab', 'option', 'slider', 'separator', 'spinbutton', 'scrollbar', 'textbox', 'searchbox', 'combobox', 'treeitem'].map((r) => `[role='${r}']`).join(', ')}`;
const pressState = { pressed: null, last: null, since: 0, letGo: 0, lettingGo: null };
function setPressed(tile, x, y) {
  releasePress(true);
  tile.style.setProperty('--_rk-px', x.toFixed(3));
  tile.style.setProperty('--_rk-py', y.toFixed(3));
  tile.setAttribute('data-rk-pressed', '');
  Object.assign(pressState, { pressed: tile, last: tile, since: performance.now() });
}
function dropPress() {
  clearTimeout(pressState.letGo);
  if (pressState.lettingGo) pressState.lettingGo.removeAttribute('data-rk-pressed');
  pressState.lettingGo = null;
}
function releasePress(now) {
  if (now) dropPress();
  const tile = pressState.pressed;
  if (!tile) return;
  const wait = now ? 0 : Math.max(0, ms('--rk-duration-press') - (performance.now() - pressState.since));
  pressState.pressed = null;
  dropPress();
  if (!wait) { tile.removeAttribute('data-rk-pressed'); return; }
  pressState.lettingGo = tile;
  pressState.letGo = setTimeout(dropPress, wait);
}
export function press(scope = document) {
  let start = null, pending = 0;
  const clamp = (v) => Math.max(-1, Math.min(1, v));
  const down = (e) => {
    if (e.button > 0) return;
    const tile = e.target.closest && e.target.closest(TILE);
    // A control inside a row acts on its own; the row does not sink under it.
    const inner = tile && tile.matches('[data-rk-press]') && e.target.closest(CONTROL);
    if (!tile || turn.running || (inner && tile.contains(inner))) { start = null; return; }
    const r = tile.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) / r.width * 2 - 1), y = clamp((e.clientY - r.top) / r.height * 2 - 1);
    start = { x: e.clientX, y: e.clientY, tile, touch: e.pointerType === 'touch', moved: false, px: x, py: y };
    clearTimeout(pending);
    if (start.touch) pending = setTimeout(() => { pending = 0; if (start && !start.moved) setPressed(tile, x, y); }, ms('--rk-duration-tap-delay'));
    else setPressed(tile, x, y);
  };
  const move = (e) => {
    if (!start || start.moved) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > (start.touch ? 8 : 4)) {
      start.moved = true; clearTimeout(pending); pending = 0;
      if (pressState.pressed === start.tile) releasePress(true);
    }
  };
  const up = () => {
    if (pending && start && !start.moved) { clearTimeout(pending); pending = 0; setPressed(start.tile, start.px, start.py); }
    releasePress(false);
  };
  const cancel = () => { clearTimeout(pending); pending = 0; if (start) start.moved = true; releasePress(true); };
  const click = (e) => {
    if (e.detail === 0) return;                                           // keyboard and assistive activation
    const control = e.target.closest && e.target.closest(`${TILE}, .rk-rows a, .rk-rows button`);
    if (!control) return;
    const sel = getSelection();
    const selecting = sel && !sel.isCollapsed && control.contains(sel.anchorNode);
    if ((start && start.moved && control.contains(start.tile)) || selecting) { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  const keydown = (e) => {
    if (e.repeat || turn.running || !e.target.matches || !e.target.matches(TILE)) return;
    if (e.key === 'Enter' || (e.key === ' ' && (e.target.tagName === 'BUTTON' || e.target.matches('[data-rk-press]')))) setPressed(e.target, 0, 0);
  };
  const keyup = (e) => { if (e.key === ' ' || e.key === 'Enter') releasePress(false); };
  const blur = () => releasePress(true);
  const dragstart = (e) => { if (e.target.closest && e.target.closest(TILE)) e.preventDefault(); };
  scope.addEventListener('pointerdown', down);
  scope.addEventListener('pointermove', move, { passive: true });
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', cancel);
  scope.addEventListener('click', click, true);
  scope.addEventListener('keydown', keydown);
  document.addEventListener('keyup', keyup);
  scope.addEventListener('dragstart', dragstart);
  window.addEventListener('blur', blur);
  return {
    destroy() {
      scope.removeEventListener('pointerdown', down); scope.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', cancel);
      scope.removeEventListener('click', click, true); scope.removeEventListener('keydown', keydown);
      document.removeEventListener('keyup', keyup); scope.removeEventListener('dragstart', dragstart);
      window.removeEventListener('blur', blur);
    },
  };
}

// Go to a place -------------------------------------------------------------------------------------------------------
// The place change as two primitives (motion.md, "Go"). leave(place) sends the parts in view away all at once, the
// pressed one last, then hides the place. enter(place) shows it and brings its parts in, in waves from the front to the
// back. A router (this one, or any other) calls leave, swaps what it renders, then calls enter. finish() ends a running
// change in its end state: a navigation is never refused. The parts are what a place shows: a plain layout box lets its
// children go one by one.
let turning = null;
const TURN_PROPS = ['--_rk-turn-delay', '--_rk-turn-duration', '--_rk-turn-fade', '--_rk-turn-way', '--_rk-turn-from', '--_rk-turn-opacity', '--_rk-tint'];
const TURN_WHOLE = '.rk-pivot, a, button, input, select, textarea, label, li, tr, p, h1, h2, h3, h4, h5, h6, table, figure, img, svg, canvas, video, pre, blockquote, hr, [role]:not([role=list], [role=group], [role=region], [role=tabpanel], [role=presentation], [role=none])';
const clear = (c) => c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c);
// a fill, a border or a shadow of its own
const paints = (el) => {
  const s = getComputedStyle(el);
  return !clear(s.backgroundColor) || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || ['Top', 'Right', 'Bottom', 'Left'].some((e) => parseFloat(s[`border${e}Width`]));
};
// A part goes as one when it is a tile, a strip, a control, a line of text or anything that shows something of its
// own (a fill, a border, a shadow); a plain layout box does not, nor a scroller.
function goesWhole(el) {
  if (el.classList.contains('rk-tile') || !el.children.length || el.matches(TURN_WHOLE)) return true;
  const s = getComputedStyle(el);
  if (!/^(block|flex|grid|flow-root)$/.test(s.display)) return true;
  if (paints(el)) return true;
  for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return true;
  return false;
}
function partsIn(place) {
  const list = [], vh = innerHeight, vw = innerWidth;
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw; };
  (function walk(el) {
    for (const c of el.children) {
      if (c.hidden || !shown(c)) continue;
      if (goesWhole(c)) list.push(c); else walk(c);
    }
  })(place);
  return list;
}
// Parts on their way past the place's side make nothing to scroll to: the place clips them, and a box around them that
// scrolls only downwards takes no sideways scrolling meanwhile. Returns what ends it.
function clipSides(place, parts) {
  const boxes = new Set([place]), held = [];
  for (const part of parts) for (let el = part.parentElement; el && el !== place; el = el.parentElement) boxes.add(el);
  const hold = (el, value) => { held.push([el, el.style.overflowX]); el.style.overflowX = value; };
  if (getComputedStyle(place).overflowX === 'visible') hold(place, 'clip');
  // All are read before the first is written.
  const downOnly = [...boxes].filter((el) => getComputedStyle(el).overflowX === 'auto' && el.scrollWidth <= el.clientWidth);
  downOnly.forEach((el) => hold(el, 'hidden'));
  return () => held.forEach(([el, was]) => { el.style.overflowX = was; });
}
// A place that is called up and left again many times an hour (a launcher, a start surface; data-rk-called) comes from
// below and goes downwards, and the place on the other side of the change stays where it stands.
const calledUp = (p) => !!(p && p.hasAttribute && p.hasAttribute('data-rk-called'));
// What a change from one place to another is: called, when either is called up; page, when both are (two pages of it).
const changeOf = (from, to) => ({ called: calledUp(from) || calledUp(to), page: calledUp(from) && calledUp(to) });
// arrive(el): a place (or the root) builds in: tiles rise and sparklines draw while data-rk-arriving is on, for the arrival
// window: the last tile (three duration-greet steps, then its duration-long rise), a sparkline's duration-long after
// it, and a frame to spare. A framework router calls it for a place it opened by client navigation.
export function arrive(el) {
  el.setAttribute('data-rk-arriving', '');
  const wait = 3 * ms('--rk-duration-greet') + 2 * ms('--rk-duration-long') + 50;
  clearTimeout(el._rkArrive);
  el._rkArrive = setTimeout(() => el.removeAttribute('data-rk-arriving'), wait);
}
// The title a part carries into the place it opens (motion.md): it does not go with its part. Leaving, a copy stands
// where it was (the title itself turns transparent, keeping its room, and can still take focus) while the rest of the
// place goes. Arriving, it travels over duration-moderate on ease-pivot-glide to where the new place rests its title: a
// copy of that title travels from the old one's place and size to its own, under the old copy, which fades over the
// first half, so the same words never change and other words cross over. The new place's waves start from the middle of
// the travel on. Sent back on its way, it stands where it is seen and travels on from there.
// The copies stand in the body, fixed (a place is a container, which would hold a fixed box), with the look
// they had where they stood. Back runs it the other way.
let lifted = null;
const COPIED = ['font-family', 'font-size', 'font-weight', 'font-style', 'font-variant-numeric', 'font-feature-settings', 'line-height', 'letter-spacing', 'text-transform', 'text-align', 'white-space', 'overflow-wrap', 'color', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left'];
function copyOf(el, r) {
  const s = getComputedStyle(el), c = el.cloneNode(true);
  for (const x of [c, ...c.querySelectorAll('[id]')]) x.removeAttribute('id');
  c.removeAttribute('data-rk-carry'); c.removeAttribute('class'); c.setAttribute('aria-hidden', 'true');
  // An inline title keeps its one line: a block as wide as its box would round it onto two.
  const w = s.display === 'inline' ? Math.ceil(r.width) + 1 : r.width;
  c.style.cssText = `${COPIED.map((k) => `${k}:${s.getPropertyValue(k)}`).join(';')};position:fixed;left:${r.left}px;top:${r.top}px;width:${w}px;height:${r.height}px;margin:0;border:0;box-sizing:border-box;display:block;overflow:visible;visibility:visible;pointer-events:none;transform-origin:0 0;z-index:var(--rk-layer-sticky)`;
  return c;
}
// seen: where a copy of it was on its way, or null when it rests.
function liftTitle(el, seen) {
  const r = el.getBoundingClientRect(), copy = copyOf(el, r), { left, top, scale } = seen || { left: r.left, top: r.top, scale: 1 };
  copy.style.left = `${left}px`; copy.style.top = `${top}px`; copy.style.scale = scale;
  document.body.appendChild(copy);
  lifted = { el, copy, left, top, scale, size: scale * (parseFloat(getComputedStyle(el).fontSize) || 1), was: el.style.opacity };
  el.style.opacity = '0';
}
function dropTitle() {
  if (!lifted) return;
  lifted.copy.remove(); lifted.el.style.opacity = lifted.was;
  lifted = null;
}
function flyTitle(to, d) {
  const from = lifted, r = to.getBoundingClientRect(), copy = copyOf(to, r);
  lifted = null;
  from.el.style.opacity = from.was;                       /* its place has gone, or it is the title it goes back to */
  const was = to.style.opacity;
  from.copy.before(copy);
  to.style.opacity = '0';
  const k = from.size / (parseFloat(getComputedStyle(to).fontSize) || from.size), dx = from.left - r.left, dy = from.top - r.top, ease = css('--rk-ease-pivot-glide');
  const anims = [
    copy.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${k})` }, { transform: 'none' }], { duration: d, easing: ease, fill: 'forwards' }),
    from.copy.animate([{ transform: 'none' }, { transform: `translate(${-dx / from.scale}px, ${-dy / from.scale}px) scale(${1 / k})` }], { duration: d, easing: ease, fill: 'forwards' }),
    from.copy.animate([{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], { duration: d, fill: 'forwards' }),
  ];
  let over = false;
  const f = {
    d, host: null, flown: false, held: false,
    seen() { const at = copy.getBoundingClientRect(); return { el: to, left: at.left, top: at.top, scale: new DOMMatrix(getComputedStyle(copy).transform).a }; },
    // The title shows itself when it has arrived and the part that holds it has come to rest, in the same frame.
    end() {
      if (over) return;
      over = true;
      anims.forEach((a) => a.cancel()); copy.remove(); from.copy.remove();
      to.style.opacity = was;
    },
    landed() { f.held = false; if (f.flown) f.end(); },
  };
  f.finished = finished(anims).then(() => { f.flown = true; if (!f.held) f.end(); });
  return f;
}
function letGo(el) {
  TURN_PROPS.forEach((p) => el.style.removeProperty(p));
  el.removeAttribute('data-rk-turn');
}
// A leaving part takes no pointer, so its hover would end: it keeps its tint.
function keepTint(el) { if (el.matches(':hover')) el.style.setProperty('--_rk-tint', 'var(--rk-hover)'); }
// Where the parts of a place, and a title on its way, stood when a change was broken off, for the next one to go on
// from (motion.md, "Turning round"): only what the change itself did, as `translate` is what elastic() gives a scrolled
// row. It holds until the frame is drawn: the change that broke it off follows at once.
let stood = null;
function remember({ place, parts, flight }) {
  const mine = stood = { place, title: flight && flight.seen(), at: new Map(parts.map((el) => {
    const s = getComputedStyle(el), m = new DOMMatrix(s.transform);
    return [el, { x: m.m41, y: m.m42, opacity: +s.opacity }];
  })) };
  setTimeout(() => { if (stood === mine) stood = null; }, 0);
}
function stoodIn(place) {
  const was = stood && stood.place === place ? stood : null;
  stood = null;
  return was;
}
// The way a place goes, sideways: 1 to the right, -1 to the left. Forward, towards the leading edge.
const sideWay = (place, back) => (back ? 1 : -1) * (getComputedStyle(place).direction === 'rtl' ? -1 : 1);
// A place leaves (motion.md): every part at once, over duration-quick on ease-out, fading out and going arrive-distance
// to its side; a place called up nudge-distance down, and the place it was called from gives way where it stands, by
// the fade alone. The pressed part sinks first and goes a beat after the rest. A carried title is lifted as its part
// goes, at once when it is a part of its own or on its way. Returns when all have gone.
function leaveParts(place, list, { held, hold, back, sideways, from, title, timers }) {
  const [dx, dy] = sideways ? [sideWay(place, back) * num('--rk-arrive-distance'), 0] : [0, calledUp(place) ? num('--rk-nudge-distance') : 0];
  const d = timeFor(ms('--rk-duration-quick'), from ? Math.max(0, ...[...from.at.values()].map((s) => s.opacity)) : 1);
  const seen = from && from.title && from.title.el === title ? from.title : null;
  if (title && (seen || list.includes(title))) { liftTitle(title, seen); if (list.includes(title)) list.splice(list.indexOf(title), 1); }
  let end = 0;
  for (const el of list) {
    const at = el === held ? Math.max(hold, ms('--rk-duration-greet')) : 0, s = (from && from.at.get(el)) || { x: 0, y: 0, opacity: 1 };
    if (title && !lifted && el.contains(title)) timers.push(later(() => liftTitle(title), at));
    if (el === held) keepTint(el);
    el.style.setProperty('--_rk-turn-from', `${s.x}px, ${s.y}px`);
    el.style.setProperty('--_rk-turn-opacity', s.opacity);
    el.style.setProperty('--_rk-turn-way', `${s.x + dx}px, ${s.y + dy}px`);
    el.style.setProperty('--_rk-turn-duration', `${Math.round(d)}ms`);
    el.style.setProperty('--_rk-turn-delay', `${at}ms`);
    el.setAttribute('data-rk-turn', 'leave');
    end = Math.max(end, at + d);
  }
  return end;
}
// The wave each part of a place comes with: the title with the first section, then section by section, the
// fourth with all that follow; a search field and a strip of the sections outside them with the third, but in a stacked
// place, where the field stands above the content, the field with the title. A section is a <section>, or what follows
// a heading (.rk-group, h2); content before the first one (tiles, rows, a table, a form, value pairs, folds, a block of
// code) is a section of its own.
function wavesOf(place, list) {
  const mark = place.querySelector('.rk-title') || place.querySelector('.rk-pivot');
  const starts = [...place.querySelectorAll('section, .rk-group, h2')].filter((el) => {
    const outer = el.parentElement.closest('section');
    return !el.matches('.rk-title') && !(outer && outer !== place && place.contains(outer)) && !list.some((u) => u !== el && u.contains(el));
  });
  const head = list.map((el) => !!mark && (el === mark || el.contains(mark)));
  const after = list.map((el, i) => (head[i] ? 0 : starts.filter((s) => s === el || s.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).length));
  const holds = (el, sel) => el.matches(sel) || !!el.querySelector(sel);
  const loose = (sel) => list.map((el, i) => !after[i] && !head[i] && (!!el.closest('.rk-search, [role="search"]') || holds(el, sel)));
  const field = loose('.rk-search, [role="search"], [type="search"]'), tool = loose('.rk-search, [role="search"], [type="search"], .rk-pivot');
  const stacked = place.clientWidth < num('--rk-bp-sideways-scroll-min') || innerHeight <= num('--rk-bp-short-height');
  const early = list.some((el, i) => !after[i] && !tool[i] && el.closest('.rk-tiles, .rk-rows, table, form, .rk-pairs, .rk-folds, .rk-code'));
  const order = [...new Set(after)].filter((n) => n).sort((a, b) => a - b);
  return list.map((el, i) => (tool[i] ? (stacked && field[i] ? 0 : 2) : after[i] ? Math.min(order.indexOf(after[i]) + (early ? 1 : 0), 3) : 0));
}
// A place comes (motion.md): each part travels arrive-distance over duration-long on ease-landing, from the other side,
// a place called up from below, and is whole after duration-short, in waves duration-greet apart; with a title on its
// way, from the middle of that travel on, but the part that holds the title at once. The place a called one was called
// from comes back where it stood, by the fade alone. Broken off on its way out, all turn round at once, each from where
// it stands.
function enterPlan(place, list, { back, sideways, from, flight }) {
  const d = ms('--rk-duration-long'), fade = ms('--rk-duration-short'), reach = num('--rk-arrive-distance');
  if (from) {
    const still = { x: 0, y: 0, opacity: 0 };
    return list.map((el) => { const s = from.at.get(el) || still, left = 1 - s.opacity; return { at: 0, d: timeFor(d, left), fade: timeFor(fade, left), way: `${s.x}px, ${s.y}px`, opacity: s.opacity }; });
  }
  if (!sideways && !calledUp(place)) return list.map(() => ({ at: 0, d: fade, fade, way: '0px, 0px', opacity: 0 }));
  const waves = wavesOf(place, list), step = ms('--rk-duration-greet'), way = sideways ? `${-sideWay(place, back) * reach}px, 0px` : `0px, ${reach}px`;
  return list.map((el, i) => ({ at: flight && el === flight.host ? 0 : waves[i] * step + (flight ? flight.d / 2 : 0), d, fade, way, opacity: 0 }));
}
export const turn = {
  get running() { return !!turning; },
  finish() {
    if (!turning) return;
    remember(turning);
    turning.finish();
  },
  leave(place, { pressed = null, back = false, called = calledUp(place), page = false, carry = null } = {}) {
    turn.finish();
    const from = stoodIn(place);
    dropTitle();
    // A place still building in leaves from its end state: the change wins over the arrival.
    for (const el of [place, docEl()]) { clearTimeout(el._rkArrive); el.removeAttribute('data-rk-arriving'); }
    return new Promise((resolve) => {
      const timers = [];
      // The pressed tile keeps its press until it leaves; one activated without a press sinks now, in its centre.
      const held = back ? null : pressed;
      let hold = 0;
      if (held) {
        const sinking = held === pressState.pressed || held === pressState.lettingGo;
        if (held !== pressState.last) { held.style.setProperty('--_rk-px', 0); held.style.setProperty('--_rk-py', 0); }
        hold = Math.max(0, ms('--rk-duration-press') - (sinking ? performance.now() - pressState.since : 0));
        if (pressState.pressed === held) pressState.pressed = null;
      }
      releasePress(true);
      if (held) held.setAttribute('data-rk-pressed', '');
      const list = partsIn(place), unclip = clipSides(place, list), title = !called && carry && ms('--rk-duration-moderate') && carry.getClientRects().length ? carry : null;
      const end = leaveParts(place, list, { held, hold, back, sideways: page || !called, from, title, timers });
      const done = () => {
        timers.forEach(clearTimeout);
        place.hidden = true;
        if (held) held.removeAttribute('data-rk-pressed');
        list.forEach(letGo);
        unclip();
        turning = null;
        resolve();
      };
      turning = { finish: done, place, parts: list };
      timers.push(later(done, end));
    });
  },
  enter(place, { back = false, focus = null, arriving = !back, called = calledUp(place), page = false, carry = null } = {}) {
    turn.finish();
    const from = stoodIn(place);
    return new Promise((resolve) => {
      place.hidden = false;
      // A place you return to comes back as you left it: no second build-in, no redraw, and no tile still easing out of
      // the way it left, from which its title would be measured.
      if (arriving) arrive(place);
      else place.getAnimations({ subtree: true }).forEach((a) => { if (a.transitionProperty === 'transform' || ['rk-build-in', 'rk-build-in-fade', 'rk-draw', 'rk-wipe'].includes(a.animationName)) a.finish(); });
      const d0 = ms('--rk-duration-moderate'), list = partsIn(place), unclip = clipSides(place, list);
      // The carried title travels in; the part that holds it comes with it, the others from the middle of its way on.
      const flight = !called && lifted && carry && d0 && carry.getClientRects().length ? flyTitle(carry, d0) : null;
      if (!flight) dropTitle();
      else if (list.includes(carry)) list.splice(list.indexOf(carry), 1);
      else if ((flight.host = list.find((el) => el.contains(carry)) || null)) flight.held = true;
      let end = flight ? d0 : 0;
      const plan = enterPlan(place, list, { back, sideways: page || !called, from, flight });
      list.forEach((el, i) => {
        const { at, d, fade, way, opacity } = plan[i];
        el.style.setProperty('--_rk-turn-delay', `${at}ms`);
        el.style.setProperty('--_rk-turn-duration', `${Math.round(d)}ms`);
        el.style.setProperty('--_rk-turn-fade', `${Math.round(fade)}ms`);
        el.style.setProperty('--_rk-turn-way', way);
        el.style.setProperty('--_rk-turn-opacity', opacity);
        el.setAttribute('data-rk-turn', 'rise');
        end = Math.max(end, at + d);
      });
      // Its parts came in: that is the build-in, so its tiles do not rise again when the change lets go of them.
      if (arriving && list.length) place.setAttribute('data-rk-arriving', 'turned');
      if (focus) focus.focus({ preventScroll: true });
      // Each part is let go when its own motion has really ended, not when a timer or the heaviest part thinks so:
      // one let go a frame early would jump, one held after it stopped would keep its layer and sharpen a moment
      // later. The parts fill backwards only, so motion, animation and layer all end in the same frame.
      let over = false;
      const release = (el) => { letGo(el); if (flight && el === flight.host) flight.landed(); };
      const done = () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        list.forEach(release);
        unclip();
        if (flight) flight.end();
        turning = null;
        resolve();
      };
      turning = { finish: done, place, parts: list, flight };
      Promise.all([...list.map((el) => {
        const own = el.getAnimations().filter((a) => /^rk-rise(-fade)?$/.test(a.animationName));
        return Promise.all(own.map((a) => a.finished)).then(() => { if (!over) release(el); }, () => {});
      }), flight && flight.finished]).then(done);
      const timer = later(done, end + 250);                      // a part that never animates (hidden meanwhile)
    });
  },
};

// Places -------------------------------------------------------------------------------------------------------------
// A small router for places mounted in the page as <main class="rk-place" data-rk-place="name" data-rk-parent="…">.
// Every place has an address (#name in hash mode, base/name in path mode). Only a place change pushes a history
// entry: facets and section jumps replace nothing and push nothing. Back (the app bar's back, Escape, the browser's
// or the system's back) is history.back() and runs the change backwards. A crumb links up to the parent place: it is
// back when the parent is the place below, otherwise a step forward to the parent. A cold entry (a deep link, a
// reload) puts the parent place underneath, so back stays in the app. Plain primary clicks on links to places go
// there; Ctrl/Cmd/Shift/Alt and middle clicks are the browser's. A navigation is never refused: one that comes
// while a change runs finishes that change first.
// A place can show one item at a time (the run a split shows): #name/item. onItem(place, fn, { push }) hears it.
// Choosing an item replaces the address, unless push() says it should be a step of its own (a split in the compact
// class, where the item replaces the list); then back returns to the list. Search and filters are parameters of the
// address (#name?status=failed): setParams() replaces them, never pushing; the watcher hears them on arrival and back.
export function places({ root = document, mode = 'hash', base = '', home, title = document.title, onChange } = {}) {
  const all = () => [...root.querySelectorAll('[data-rk-place]')];
  const byName = (name) => (name ? root.querySelector(`[data-rk-place="${CSS.escape(name)}"]`) : null);
  home = home || (all()[0] && all()[0].dataset.rkPlace);
  const enc = encodeURIComponent;
  const urlOf = (name, item = null, params = '') => {
    const q = params ? `?${params}` : '';
    return mode === 'hash'
      ? (name === home && !item && !q ? location.pathname + location.search : `#${enc(name)}${item ? `/${enc(item)}` : ''}${q}`)
      : `${base}/${name === home && !item ? '' : enc(name)}${item ? `/${enc(item)}` : ''}${q}`;
  };
  // An address's place and item, or null when it names no place here.
  const parse = (href) => {
    const u = new URL(href, location.href);
    if (u.origin !== location.origin) return null;
    if (mode === 'hash' && (u.pathname !== location.pathname || u.search !== location.search)) return null;
    if (mode === 'path' && !(u.pathname === base || u.pathname.startsWith(`${base}/`))) return null;
    let raw = mode === 'hash' ? u.hash.slice(1) : u.pathname.slice(base.length).replace(/^\/|\/$/g, '');
    let params = mode === 'hash' ? '' : u.search.slice(1);
    if (mode === 'hash' && raw.includes('?')) { params = raw.slice(raw.indexOf('?') + 1); raw = raw.slice(0, raw.indexOf('?')); }
    const [first, ...rest] = raw.split('/');
    const name = decodeURIComponent(first || '') || home, item = rest.length ? decodeURIComponent(rest.join('/')) : null;
    return byName(name) ? { name, item, params } : null;
  };
  const nameOf = (href) => { const p = parse(href); return p && p.name; };
  const parentOf = (name) => { const p = byName(name) && byName(name).dataset.rkParent; return byName(p) ? p : home; };
  const titleOf = (name) => { const h = byName(name).querySelector('.rk-title'); const t = h && h.textContent.trim(); return name === home || !t ? title : `${t} · ${title}`; };
  // Everything that scrolls in a place keeps its offset while the place is away.
  let current = home, item = null, params = '', index = 0, below = null, pushedItem = false, busy = Promise.resolve();
  const watchers = new Map();
  const backButtons = () => document.querySelectorAll('.rk-ab-back[data-rk-back], .rk-titlebar [data-rk-back]');
  // Links to places, in the app bar (.rk-ab-places) or a place strip of links (.rk-pivot--nav): the one you are in is
  // marked; on a place below it, the one you came from stays marked.
  const placeLinks = (box) => [...box.querySelectorAll(':scope > a[href]')].filter((a) => nameOf(a.href));
  const showBack = () => {
    backButtons().forEach((b) => { b.hidden = current === home && index === 0; });
    for (const box of document.querySelectorAll('.rk-ab-places, .rk-pivot--nav')) {
      const links = placeLinks(box), here = links.find((a) => nameOf(a.href) === current);
      if (here) links.forEach((a) => { if (a === here) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    }
  };
  navTurn = turn;                                         /* a pivot that picks the place goes there */
  const strips = [...document.querySelectorAll('.rk-pivot--nav:not([role=tablist])')].filter((n) => placeLinks(n).length).map((n) => strip(n));
  const rk = () => (history.state && history.state.rk) || {};
  function snapshot(opener) {
    const el = byName(current), prev = rk();
    return { ...(history.state || {}), rk: { ...prev, place: current, index, below, item, params, pushedItem, scrollY, scroll: scrollState(el).capture(), opener: opener || prev.opener || null } };
  }
  function restore(el, state) {
    scrollState(el).restore(state && state.scroll && !Array.isArray(state.scroll) ? state.scroll : { y: 0, at: {} });
    scrollTo({ left: 0, top: (state && state.scrollY) || 0, behavior: 'instant' });
  }
  function focusTarget(to, state, back) {
    if (back && state && state.opener) {
      const o = [...to.querySelectorAll('a[href]')].find((a) => a.getAttribute('href') === state.opener);
      if (o && o.getClientRects().length) return o;
    }
    const t = to.querySelector('.rk-title') || to;
    if (!t.hasAttribute('tabindex') && !t.matches('a, button, input, select, textarea')) t.setAttribute('tabindex', '-1');
    return t;
  }
  // The place's item or parameters changed: tell its watcher, which may name the item for the title.
  function setItem(next, opts = {}) {
    item = next || null;
    const w = watchers.get(current), named = w ? w.fn(item, { ...opts, params: new URLSearchParams(params) }) : null;
    document.title = typeof named === 'string' && named ? `${named} · ${titleOf(current)}` : titleOf(current);
  }
  // The title that travels (motion.md): forward, the opened part's [data-rk-carry] to the new place's title; back, the
  // place's title to the [data-rk-carry] of the part that opened it.
  const carried = (el) => (el ? (el.matches('[data-rk-carry]') ? el : el.querySelector('[data-rk-carry]')) : null);
  function carryOf(from, to, state, back, pressed) {
    const opener = back && state && state.opener ? [...to.querySelectorAll('a[href]')].find((a) => a.getAttribute('href') === state.opener) : null;
    const pair = back ? [from.querySelector('.rk-title'), carried(opener)] : [carried(pressed), to.querySelector('.rk-title')];
    return pair[0] && pair[1] ? pair : [null, null];
  }
  function show(name, state, { instant = false, back = false, pressed = null } = {}) {
    const prev = current, from = byName(prev), to = byName(name);
    current = name;
    below = state ? state.below || null : null;
    pushedItem = !!(state && state.pushedItem);
    params = (state && state.params) || '';
    showBack();
    const run = async () => {
      const [lifts, lands] = from && from !== to && !instant ? carryOf(from, to, state, back, pressed) : [null, null];
      // Called back while it still leaves, a place turns round where it stands: the one that was to come never shows.
      const change = changeOf(from, to), turnsRound = !!stood && stood.place === to;
      if (from && from !== to) {
        if (instant || turnsRound) { turn.finish(); from.hidden = true; } else await turn.leave(from, { back, pressed, ...change, carry: lifts });
        if (current === prev) instant = true;
      }
      to.hidden = false;
      setItem(state && state.item, { back, place: true });
      restore(to, state);
      const f = focusTarget(to, state, back);
      if (instant) { turn.finish(); if (!back) arrive(to); f.focus({ preventScroll: true }); } else await turn.enter(to, { back, focus: f, ...change, carry: lands });
      if (onChange) onChange({ from: prev, to: name, back });
      document.dispatchEvent(new CustomEvent('rk:placechange', { detail: { from: prev, to: name, back } }));
    };
    busy = busy.then(run, run);
    return busy;
  }
  // Guards (unsaved input) may hold a place change: each returns true at once when it has nothing to ask, or false,
  // or a promise of the answer. verdict() is true when every guard lets go at once, else a promise.
  const guards = new Set();
  let bypass = false, ignoreNext = null;
  function verdict() {
    const answers = [...guards].map((g) => { try { return g(); } catch { return false; } });
    if (answers.every((a) => a === true)) return true;
    return Promise.all(answers.map((a) => Promise.resolve(a).catch(() => false))).then((all) => all.every(Boolean));
  }
  function navigate(target, { replace = false, pressed = null, force = false } = {}) {
    const p = byName(target) ? { name: target, item: null } : parse(target);
    if (!p) return Promise.resolve();
    if (p.name === current) { if (p.item !== item) open(p.item); return Promise.resolve(); }
    if (!force) { const v = verdict(); if (v !== true) return Promise.resolve(v).then((ok) => (ok ? navigate(target, { replace, pressed, force: true }) : undefined)); }
    turn.finish();
    history.replaceState(snapshot(pressed && pressed.getAttribute('href')), '');
    const entry = { rk: { place: p.name, index: replace ? index : index + 1, below: replace ? below : current, item: p.item, params: p.params || '', pushedItem: false } };
    if (replace) history.replaceState(entry, '', urlOf(p.name, p.item, entry.rk.params)); else history.pushState(entry, '', urlOf(p.name, p.item, entry.rk.params));
    index = entry.rk.index;
    return show(p.name, entry.rk, { pressed });
  }
  // open(item): show an item of the current place (null: none). It replaces the address unless the watcher's push()
  // says it is a step of its own.
  function open(next, { replace } = {}) {
    next = next || null;
    if (next === item) return;
    const w = watchers.get(current);
    const push = replace === undefined ? !!(next && !pushedItem && w && w.push && w.push()) : !replace;
    if (push) {
      history.replaceState(snapshot(), '');
      index += 1; pushedItem = true;
      history.pushState({ rk: { place: current, index, below, item: next, params, pushedItem: true } }, '', urlOf(current, next, params));
    } else {
      const s = snapshot();
      history.replaceState({ ...s, rk: { ...s.rk, item: next } }, '', urlOf(current, next, params));
    }
    setItem(next, { back: false });
  }
  // back(): one step back in history; at the bottom of the app's history, up to the parent place instead.
  // back(name): up to that place, by history when it is the place below (or, for an item, the list beneath it).
  function back(target) {
    if (target && target === current) {
      if (item && pushedItem && index > 0) { turn.finish(); history.back(); } else open(null, { replace: true });
      return true;
    }
    if (target && target !== below) { navigate(target); return true; }
    if (index > 0) {
      history.replaceState(snapshot(), '');              /* pop() ends a change that still runs */
      if (target && pushedItem && index > 1) history.go(-2); else history.back();
      return true;
    }
    if (current === home) return false;
    const up = target || parentOf(current);
    const go = () => { history.replaceState({ rk: { place: up, index: 0, below: null } }, '', urlOf(up)); show(up, null, { back: true }); };
    const v = verdict();
    if (v === true) go(); else Promise.resolve(v).then((ok) => { if (ok) go(); });
    return true;
  }
  const pop = (e) => {
    if (ignoreNext) { const done = ignoreNext; ignoreNext = null; done(); return; }
    const state = e.state && e.state.rk;
    const p = state && byName(state.place) ? { name: state.place, item: state.item || null, params: state.params || '' } : parse(location.href);
    if (!p) return;
    const to = state ? state.index : 0, backward = to < index, jump = Math.abs(to - index);
    // The browser has already moved; a guard that holds the change takes the step back, asks, and replays it.
    const v = p.name !== current && !bypass && to !== index ? verdict() : true;
    if (v !== true) {
      const delta = to - index;
      const reverted = new Promise((r) => { ignoreNext = r; });
      history.go(-delta);
      Promise.all([v, reverted]).then(([ok]) => { if (ok) { bypass = true; history.go(delta); } });
      return;
    }
    bypass = false;
    turn.finish();
    index = to;
    if (p.name === current) {
      below = state ? state.below || null : null;
      pushedItem = !!(state && state.pushedItem);
      const paramsChanged = (p.params || '') !== params;
      params = p.params || '';
      if (p.item !== item || paramsChanged) setItem(p.item, { back: backward });
      restore(byName(current), state);
      showBack();
      return;
    }
    show(p.name, state || { item: p.item, params: p.params }, { back: backward, instant: jump > 1 || e.hasUAVisualTransition });
  };
  const click = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const backer = e.target.closest && e.target.closest('[data-rk-back]');
    if (backer) {
      e.preventDefault();
      back(backer.matches('a[href]') ? nameOf(backer.href) : undefined);
      return;
    }
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    const p = parse(a.href);
    if (!p) return;
    e.preventDefault();
    if (p.name === current) open(p.item);
    else navigate(a.href, { pressed: a.matches('.rk-tile') ? a : null });
  };
  const offKeys = keys.on(10, (e) => {
    if (e.key !== 'Escape' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (current === home && index === 0 && !item) || !keys.escapeIsFree(e)) return false;
    if (index === 0 && item) { open(null, { replace: true }); return true; }
    return back();
  });
  // Start on the place and item the address names. A cold entry puts the parent place underneath, and the place's
  // list beneath an item, so back stays in the app.
  const start = parse(location.href) || { name: home, item: null, params: '' };
  const st = rk();
  if (st.place === start.name && (st.item || null) === start.item) {
    index = st.index || 0; below = st.below || null; pushedItem = !!st.pushedItem;
  } else {
    const chain = [];
    if (start.name !== home) chain.push({ place: parentOf(start.name), item: null, below: null });
    const placeBelow = start.name !== home ? parentOf(start.name) : null;
    if (start.item) chain.push({ place: start.name, item: null, below: placeBelow });
    chain.push({ place: start.name, item: start.item, below: placeBelow, pushedItem: !!start.item, params: start.params });
    chain.forEach((c, i) => {
      const entry = { rk: { place: c.place, index: i, below: c.below, item: c.item, params: c.params || '', pushedItem: !!c.pushedItem } };
      if (i === 0) history.replaceState({ ...(history.state || {}), ...entry }, '', urlOf(c.place, c.item, entry.rk.params));
      else history.pushState(entry, '', urlOf(c.place, c.item, entry.rk.params));
    });
    index = chain.length - 1; below = placeBelow; pushedItem = !!start.item;
  }
  for (const el of all()) el.hidden = el.dataset.rkPlace !== start.name;
  current = start.name;
  item = start.item;
  params = start.params || '';
  document.title = titleOf(current);
  showBack();
  if (st.place === start.name) requestAnimationFrame(() => restore(byName(current), st));
  addEventListener('popstate', pop);
  document.addEventListener('click', click);
  return {
    get current() { return current; },
    get item() { return item; },
    get below() { return below; },
    get params() { return new URLSearchParams(params); },
    // setParams(p): the current place's search and filters, in the address; replaces, never pushes.
    setParams(p) {
      const next = new URLSearchParams(p).toString();
      if (next === params) return;
      params = next;
      const s = snapshot();
      history.replaceState({ ...s, rk: { ...s.rk, params } }, '', urlOf(current, item, params));
    },
    navigate, back, open, urlOf,
    // guard(fn): fn() may hold any change of place, from a link, back, Escape or the browser. It returns true at once
    // when it has nothing to ask (then nothing waits), else false or a promise of the answer. Returns a remover.
    guard(fn) { guards.add(fn); return () => guards.delete(fn); },
    // onItem(place, fn, { push }): fn(item | null, { back, initial }) whenever that place's item changes; it may
    // return a name for the window title. push() decides whether choosing an item is a history step of its own.
    onItem(place, fn, { push } = {}) {
      watchers.set(place, { fn, push });
      if (place === current) setItem(item, { initial: true });
      return () => watchers.delete(place);
    },
    destroy() { removeEventListener('popstate', pop); document.removeEventListener('click', click); offKeys(); strips.forEach((x) => x.destroy()); },
  };
}

// A section of panorama(), or a wide facet of pivot(), that scrolls grows by its scrollbar's gutter, the width the
// platform's bar takes (none for an overlay bar), so its content keeps the width it has without the bar and its tile
// columns stay. With the gutter the content is as wide as without the bar, so the gutter itself never decides whether
// the section overflows. Growing can add the panorama's (or the facet row's) own horizontal bar, which makes the
// sections a little lower: for content that overflows only by that much, both states stand (grown and overflowing, or
// neither), whichever came first; neither one flips to the other.
const GUTTER = '--_rk-sec-gutter';
function writeGutter(s, g) {
  const v = g ? `${g}px` : '';
  if (s.style.getPropertyValue(GUTTER) === v) return;
  if (v) s.style.setProperty(GUTTER, v); else s.style.removeProperty(GUTTER);
}
// The bar's width from an observer entry: border box less padding, border and content box, all unrounded and none of
// them depending on the gutter written. Layout keeps lengths in 1/64 px and a bar of a fractional width reads one step
// either side of itself, whatever the gutter written; so a fraction is taken one step up (never narrower than the
// bar), and a gutter within one step of the one written is the same gutter (see keepGutter).
function barOf(entry) {
  const c = getComputedStyle(entry.target);
  const edge = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((n, k) => n + (parseFloat(c[k]) || 0), 0);
  const bar = entry.borderBoxSize[0].inlineSize - edge - entry.contentBoxSize[0].inlineSize;
  const step = Math.round(bar * 64) / 64;
  if (step < 0.01) return 0;
  return Number.isInteger(step) ? step : step + 1 / 64;
}

// A measured gutter within one step of the one written is that one, so a measurement that lands one step either side
// of itself writes nothing; a bar that comes or goes (the gutter, or none) always differs.
function keepGutter(s, g) {
  const now = parseFloat(s.style.getPropertyValue(GUTTER)) || 0;
  return g && now && Math.abs(g - now) <= 1 / 64 + 1e-9 ? now : g;
}

// Panorama -----------------------------------------------------------------------------------------------------------
// Sideways (the place is wide and the viewport tall enough) a panorama moves sideways; compact it stacks. One wheel
// gesture (events closer than duration-wheel-latch) latches to one scroller: to a section that can still scroll in
// its direction, which keeps the rest of it at its end instead of turning sideways; otherwise to the panorama, and
// stays sideways while the pointer crosses sections. Horizontal input and Shift+wheel stay native; at either end the
// wheel falls through. Keys on the focused panorama: ← → PageUp PageDown jump a section, Home End to the ends.
// A pivot of section links follows the scroll; choosing a link aligns that section flush left (or as far as the
// panorama scrolls) and moves focus to its heading. When everything fits, nothing scrolls (data-rk-fit).
export function panorama(el, { pivot = null } = {}) {
  const sections = () => [...el.querySelectorAll(':scope > .rk-sec')];
  const sideways = () => getComputedStyle(el).display === 'flex' && getComputedStyle(el).overflowX !== 'visible';
  let current = sections()[0] || null, gesture = null, clicked = false, wasSideways = sideways();
  const glideEase = bezier('--rk-ease-pivot-glide');
  const links = () => (pivot ? [...pivot.querySelectorAll('a[href^="#"]')] : []);
  const linkFor = (sec) => links().find((a) => a.hash === `#${sec.id}`);

  // A section's margin edge, where it stands in the row: its box starts a ring's reach before its content.
  const marginEdge = (sec) => sec.getBoundingClientRect().left - (parseFloat(getComputedStyle(sec).marginLeft) || 0);
  function startOf(sec) {
    const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    return Math.min(el.scrollLeft + marginEdge(sec) - el.getBoundingClientRect().left - pad, el.scrollWidth - el.clientWidth);
  }
  function mark(sec) {
    if (!sec) return;
    current = sec;
    for (const a of links()) { if (a.hash === `#${sec.id}`) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current'); }
    if (pivot) pivotGlide(pivot, linkFor(sec));
  }
  function goTo(sec, { focus = true, instant = false } = {}) {
    if (typeof sec === 'string') sec = el.querySelector(`#${CSS.escape(sec)}`);
    if (!sec) return;
    clicked = true;
    mark(sec);
    if (sideways()) animateScroll(el, startOf(sec), instant ? 0 : ms('--rk-duration-moderate'), glideEase);
    else sec.scrollIntoView({ behavior: instant || !ms('--rk-duration-short') ? 'instant' : 'smooth', block: 'start' });
    if (focus) focusHeading(sec);
  }
  function follow() {
    if (clicked) return;
    const list = sections();
    if (!list.length) return;
    let active = list[0];
    if (sideways()) {
      const edge = el.getBoundingClientRect().left, reach = el.clientWidth / 3;
      for (const s of list) if (marginEdge(s) - edge <= reach) active = s;
      // At either end the end's section is the one, however narrow the sections are (several edges may lie in the
      // first third of the width).
      if (Math.abs(el.scrollLeft) <= 1) active = list[0];
      else if (Math.abs(el.scrollLeft) >= el.scrollWidth - el.clientWidth - 1) active = list[list.length - 1];
    } else {
      const edge = num('--rk-banner-h') + num('--rk-pivot-h'), reach = innerHeight / 3;
      for (const s of list) if (s.getBoundingClientRect().top - edge <= reach) active = s;
    }
    if (active !== current) mark(active);
  }
  let queued = false;
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; follow(); }); } };
  // A scroll of the user's own ends a jump's hold on the mark; a key the panorama took for a jump (key(), which runs
  // first and prevents its default) is the jump itself, so its target stays marked for the whole glide.
  const userScroll = (e) => { if (e.type === 'keydown' && e.defaultPrevented) return; clicked = false; };

  // One gesture, one scroller. The rest of a gesture that began in a section stays there without being cancelled: the
  // section holds its scroll chain while the gesture lasts, so it moves neither the panorama nor the page, and the
  // platform still answers at its end as it does anywhere (a bounce, a glow, or nothing).
  let held = null, heldWas = '', letGo = 0;
  function hold(n, latch) {
    if (held !== n) {
      release();
      if (getComputedStyle(n).overscrollBehaviorY !== 'auto') return;                // a product's own value stays
      held = n; heldWas = n.style.overscrollBehaviorY; n.style.overscrollBehaviorY = 'contain';
    }
    clearTimeout(letGo); letGo = setTimeout(release, latch);
  }
  function release() { if (held) held.style.overscrollBehaviorY = heldWas; held = null; }
  function wheel(e) {
    if (e.ctrlKey || !sideways()) return;                                            // pinch zoom; compact
    const now = e.timeStamp, latch = ms('--rk-duration-wheel-latch') || 200;
    const horizontal = e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY);
    const down = e.deltaY > 0;
    if (!gesture || now - gesture.last > latch) {
      clicked = false;
      release();
      gesture = { target: 'pan', inner: null };
      if (horizontal) gesture.target = 'native';
      else {
        for (let n = e.target; n && n !== el; n = n.parentElement) {
          const can = n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY);
          if (can && (down ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0)) { gesture = { target: 'inner', inner: n }; break; }
        }
      }
    }
    gesture.last = now;
    if (gesture.target === 'native' || horizontal) return;
    if (gesture.target === 'inner') { hold(gesture.inner, latch); return; }
    const max = el.scrollWidth - el.clientWidth;
    if (down ? el.scrollLeft >= max - 1 : el.scrollLeft <= 0) return;                // falls through at the ends
    e.preventDefault();
    el.scrollBy({ left: e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1), behavior: 'instant' });
  }
  function key(e) {
    if (e.target !== el || !sideways() || e.altKey || e.ctrlKey || e.metaKey) return;
    const list = sections(), i = Math.max(0, list.indexOf(current));
    const to = { ArrowRight: i + 1, PageDown: i + 1, ArrowLeft: i - 1, PageUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    goTo(list[Math.max(0, Math.min(list.length - 1, to))], { focus: false });
  }
  function pivotClick(e) {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const sec = el.querySelector(a.hash);
    if (!sec) return;
    e.preventDefault();
    goTo(sec);
  }
  // A panorama that reaches past its window never ends flush on a section edge, so something always says there is more
  // (layout.md): the window's edge falls inside a section, at least space-xl from either of its ends. The sections keep
  // their size; the gap between them (space-xl) changes by as little as that takes, never below space-m; a last section
  // cut by less than space-xl fits instead, when a smaller gap lets it. The edge is where it lies with the first section
  // at the start, and with any section aligned there, when they are all as wide. Says whether everything fits; then
  // nothing scrolls.
  function spread(list) {
    const xl = num('--rk-space-xl'), least = num('--rk-space-m'), sizes = list.map((s) => { const c = getComputedStyle(s); return (parseFloat(c.width) || 0) + (parseFloat(c.marginLeft) || 0); });
    const edge = el.clientWidth - (parseFloat(getComputedStyle(el).paddingLeft) || 0), n = sizes.length;
    const before = (j) => sizes.slice(0, j).reduce((a, w) => a + w, 0);
    const fitsWith = (g) => before(n) + (n - 1) * g <= edge + 1;
    const inside = (g) => sizes.some((w, i) => before(i) + i * g + xl <= edge + 0.5 && edge - 0.5 <= before(i) + i * g + w - xl);
    let gap = xl;
    if (sideways() && !fitsWith(xl) && !inside(xl)) {
      const ways = n > 1 ? [Math.floor((edge - before(n)) / (n - 1))] : [];      // everything fits
      for (let j = 1; j <= n; j += 1) {
        if (j < n) ways.push(Math.floor((edge - xl - before(j)) / j));            // section j shows space-xl
        if (j > 1) ways.push(Math.ceil((edge + xl - before(j)) / (j - 1)));      // section j - 1 reaches space-xl past it
      }
      const best = ways.filter((g) => g >= least && (inside(g) || fitsWith(g))).sort((a, b) => Math.abs(a - xl) - Math.abs(b - xl))[0];
      if (best !== undefined) gap = best;
    }
    if (gap === xl) el.style.removeProperty('--_rk-sec-gap'); else el.style.setProperty('--_rk-sec-gap', `${gap}px`);
    return fitsWith(gap);
  }
  function grow(list) {
    const widths = list.map((s) => keepGutter(s, bars.has(s) ? barOf(bars.get(s)) : parseFloat(s.style.getPropertyValue(GUTTER)) || 0));
    list.forEach((s, i) => writeGutter(s, widths[i]));
    const last = widths.length ? widths[widths.length - 1] : 0;
    if (last) el.style.setProperty('--_rk-end-gutter', `${last}px`); else el.style.removeProperty('--_rk-end-gutter');
  }
  // Whether no section reaches out of the window: sideways past its edge, stacked below it. Measured from the
  // top of the page, with what stands above the panorama but without the strip's own room, so neither scrolling nor the
  // strip's coming and going turns the answer.
  function allInView() {
    if (sideways()) return el.hasAttribute('data-rk-fit');
    let bottom = el.getBoundingClientRect().bottom;
    for (let n = el.parentElement; n; n = n.parentElement) bottom += n.scrollTop;
    if (pivot && pivot.getClientRects().length) { const c = getComputedStyle(pivot); bottom -= pivot.offsetHeight + parseFloat(c.marginTop) + parseFloat(c.marginBottom); }
    return bottom + px('--rk-appbar-height') <= innerHeight;
  }
  function fit() {
    const list = sections();
    // A panorama in a place that is away keeps everything as it was; it is measured again when it shows.
    if (!list.length || !el.getClientRects().length) { stickyStrip(); return; }
    grow(list.filter((s) => s.getClientRects().length));
    const was = el.style.getPropertyValue('--_rk-sec-gap');
    el.toggleAttribute('data-rk-fit', sideways() && spread(list.filter((s) => s.getClientRects().length)));
    if (pivot) { pivot.toggleAttribute('data-rk-whole', allInView()); pivotScale(pivot); pivotFit(pivot); }
    stickyStrip();
    // A change of window-size class keeps the reading position: the current section is state, not an offset. So does
    // a new gap between the sections.
    const now = sideways();
    if (now !== wasSideways || (now && el.scrollLeft > 0 && el.style.getPropertyValue('--_rk-sec-gap') !== was)) {
      wasSideways = now; if (current) goTo(current, { focus: false, instant: true }); clicked = false;
    }
  }
  // A section strip that sticks (compact, a direct child of the place) publishes its height, so focus and section
  // jumps land below it.
  let wrote = false;
  function stickyStrip() {
    if (!pivot) return;
    const sticky = pivot.getClientRects().length && pivot.parentElement.classList.contains('rk-place') && getComputedStyle(pivot).position === 'sticky';
    if (sticky) { docEl().style.setProperty('--rk-pivot-h', `${pivot.offsetHeight}px`); wrote = true; }
    else if (wrote) { docEl().style.removeProperty('--rk-pivot-h'); wrote = false; }
  }
  // The last observer entry of each section: its box changes when its bar comes or goes, and it says the bar's width
  // whatever gutter is written. A section not reported yet keeps its gutter until it is.
  const bars = new WeakMap();
  const ro = new ResizeObserver((entries) => { entries.forEach((e) => bars.set(e.target, e)); fit(); });
  ro.observe(el);
  if (el.parentElement) ro.observe(el.parentElement);      // what stands above the panorama moves it
  if (pivot) ro.observe(pivot);
  // The section's content box changes when its bar comes or goes, so a section's own observation is enough.
  const mo = new MutationObserver(() => { watch(); fit(); });
  function watch() {
    mo.observe(el, { childList: true });
    for (const s of sections()) ro.observe(s);
  }
  watch();
  addEventListener('resize', fit);      // its height says whether the sections show whole
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('keydown', key);
  el.addEventListener('scroll', queue, { passive: true });
  addEventListener('scroll', queue, { passive: true });
  for (const ev of ['wheel', 'touchstart', 'keydown']) el.addEventListener(ev, userScroll, { passive: true });
  if (pivot) { pivot.addEventListener('click', pivotClick); pivot.addEventListener('wheel', stripWheel, { passive: false }); pivotScale(pivot); }
  if (document.fonts) document.fonts.ready.then(fit);
  if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.tabIndex = 0;
  // Focusable, it is a landmark the keys act on: a region, and a region needs a name to be announced as one.
  if (!el.hasAttribute('role')) el.setAttribute('role', 'region');
  if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) console.warn('Rekta.panorama(): give the panorama an aria-label or aria-labelledby; it takes focus, and a region without a name is announced as nothing', el);
  requestAnimationFrame(() => { fit(); mark(current); });
  return {
    goTo,
    get current() { return current; },
    destroy() {
      ro.disconnect(); mo.disconnect(); removeEventListener('resize', fit); clearTimeout(letGo); release();
      el.removeEventListener('wheel', wheel); el.removeEventListener('keydown', key); el.removeEventListener('scroll', queue);
      removeEventListener('scroll', queue);
      if (pivot) { pivot.removeEventListener('click', pivotClick); pivot.removeEventListener('wheel', stripWheel); }
    },
  };
}
// A strip of titles moves sideways under a vertical wheel, inside its own box only.
function stripWheel(e) {
  const strip = e.currentTarget;
  if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  const max = strip.scrollWidth - strip.clientWidth, down = e.deltaY > 0;
  if (max <= 0 || (down ? strip.scrollLeft >= max - 1 : strip.scrollLeft <= 0)) return;
  e.preventDefault();
  strip.scrollBy({ left: e.deltaY * (e.deltaMode === 1 ? 16 : 1), behavior: 'instant' });
}

// Pivot --------------------------------------------------------------------------------------------------------------
// Inactive titles scale down from the active title's line box by the pivot scale (the token --rk-pivot-scale). They
// scale about the baseline, so every title stands on the active one's: the distance from the baseline to the line
// box's bottom (the face's descent and half the leading) is measured in the page, in --_rk-base, the transform's origin.
function pivotScale(strip) {
  if (!strip.getClientRects().length) return;
  // Measuring is not a change to show: from the stylesheet's measure-free sizes (font-size) to the scale the first time,
  // and a new width after a resize or a font load, apply at once.
  const titles = [...strip.querySelectorAll(':scope > a, :scope > button')];
  for (const el of titles) el.style.transition = 'none';
  strip.setAttribute('data-rk-measured', '');
  const item = strip.querySelector('a, button');
  if (item) {
    // A line in the title's font with an empty inline block on its baseline: the block's foot is the baseline.
    const line = document.createElement('span'), mark = document.createElement('span');
    line.dataset.rkProbe = '';
    line.style.cssText = 'position:absolute;visibility:hidden;display:block;white-space:nowrap';
    const look = getComputedStyle(item);
    for (const k of ['font-family', 'font-size', 'font-weight', 'font-style', 'font-feature-settings', 'font-variant-numeric', 'line-height']) line.style.setProperty(k, look.getPropertyValue(k));   // a computed `font` is empty once font-feature-settings is set
    line.textContent = 'x';
    mark.style.cssText = 'display:inline-block;width:0;height:0';
    line.appendChild(mark);
    strip.appendChild(line);
    const base = line.getBoundingClientRect().bottom - mark.getBoundingClientRect().bottom;
    line.remove();
    if (base >= 0) strip.style.setProperty('--_rk-base', `${base.toFixed(2)}px`);
  }
  for (const el of titles) if (el.offsetWidth) el.style.setProperty('--_rk-w', `${el.offsetWidth}px`);
  void strip.offsetWidth;
  for (const el of titles) el.style.transition = '';
}
// Measured in layout, not on screen: a place on its way in is moved, and its titles' boxes on screen with it.
function pivotFit(strip) {
  if (!strip.querySelector(':scope > a, :scope > button')) return;
  strip.toggleAttribute('data-rk-fit', strip.scrollWidth <= strip.clientWidth + 1);
}
// A strip that does not fit glides by the active title's place in the order, not to it: the first title at the start,
// the last at the end, those between in proportion, so the titles before the active one stay in reach. The active
// title is always whole on screen, and the one before it too where both fit. One that fits holds still. The titles are
// still changing size while it glides, so the target is where they end up, not where they are now.
function pivotGlide(strip, item) {
  if (!item || strip.hasAttribute('data-rk-fit') || getComputedStyle(strip).flexDirection === 'column') return;
  const titles = [...strip.querySelectorAll(':scope > a, :scope > button')], i = titles.indexOf(item);
  if (i < 0) return;
  const style = getComputedStyle(strip), s = parseFloat(style.getPropertyValue('--rk-pivot-scale')) || 1;
  const gap = parseFloat(style.columnGap) || 0, padL = parseFloat(style.paddingLeft) || 0, padR = parseFloat(style.paddingRight) || 0;
  let x = 0, left = 0, width = 0, prev = 0;
  for (const t of titles) {
    const w = t === item ? t.offsetWidth : t.offsetWidth * s;
    if (t === item) { left = x; width = w; }
    if (t === titles[i - 1]) prev = x;
    x += w + gap;
  }
  const room = strip.clientWidth - padL - padR, max = Math.max(0, x - gap - room);
  const by = max * (titles.length > 1 ? i / (titles.length - 1) : 0);
  const to = Math.min(max, Math.max(0, left + width - room, Math.min(by, i ? prev : left)));
  animateScroll(strip, to, ms('--rk-duration-moderate'), bezier('--rk-ease-pivot-glide'));
}
// A pivot that picks the place (rk-pivot--nav) goes there: the panel in sight leaves, then the next comes, the way back
// when its title is earlier in the order. Any other pivot picks a facet: the panel slides in from its side. Down the
// side (rk-pivot--side) Up and Down pick a title; along the top Left and Right. The place change a pivot that picks the
// place (rk-pivot--nav) uses: places() registers it, or pivot(el, { turn }) takes it. A facet pivot never references
// it, so a bundle that only uses facets leaves it out.
let navTurn = null;
export function pivot(el, { onSelect, turn: placeTurn = null, gone = 'select' } = {}) {
  const tabs = () => [...el.querySelectorAll('[role=tab]')];
  const panel = (t) => document.getElementById(t.getAttribute('aria-controls'));
  const nav = el.classList.contains('rk-pivot--nav');
  let gen = 0, wide = false, host = null, following = 0;
  const chosen = () => tabs().findIndex((t) => t.getAttribute('aria-selected') === 'true');
  // Wide: from size.pivot-wide up (the width of the panels' common parent), every facet shows, side by side as
  // panorama sections; the strip is a jump list that follows the scroll. A pivot that picks the place never goes wide.
  const panels = () => tabs().map(panel);
  const startOf = (p) => Math.min(host.scrollLeft + p.getBoundingClientRect().left - host.getBoundingClientRect().left - (parseFloat(getComputedStyle(host).paddingLeft) || 0), host.scrollWidth - host.clientWidth);
  let last = 0;                                          // the facet chosen last, to find its neighbour when it goes
  function mark(i) {
    last = i;
    const list = tabs();
    list.forEach((t, k) => { t.setAttribute('aria-selected', String(k === i)); t.tabIndex = k === i ? 0 : -1; });
    pivotGlide(el, list[i]);
  }
  // Who owns hidden on the panels: pivot() sets it one facet at a time (from the start, too); wide, it leaves hidden as
  // it is and shows every panel with data-rk-reveal, so a framework that binds hidden to the chosen facet stays right.
  function narrow() { const i = Math.max(0, chosen()); panels().forEach((p, k) => { if (p) { p.removeAttribute('data-rk-reveal'); p.hidden = k !== i; } }); }
  // The width that decides: the panels' common parent's, or with .rk-facets around it, that container's content
  // width, the one rekta.css's first paint queries, so the two never disagree.
  const widthOf = (parent) => {
    const box = parent.parentElement && parent.parentElement.classList.contains('rk-facets') ? parent.parentElement : null;
    if (!box) return parent.clientWidth;
    const s = getComputedStyle(box);
    return box.clientWidth - (parseFloat(s.paddingLeft) || 0) - (parseFloat(s.paddingRight) || 0);
  };
  function layout() {
    const ps = panels(), parent = ps.length && ps.every((p) => p && p.parentElement === ps[0].parentElement) ? ps[0].parentElement : null;
    const min = px('--rk-pivot-wide', el), now = !nav && !!parent && min > 0 && widthOf(parent) >= min;
    if (parent && !nav) parent.toggleAttribute('data-rk-narrow', !now);    /* decided: the first paint's rules step back */
    if (now === wide) return;
    wide = now; host = now ? parent : null;
    el.toggleAttribute('data-rk-wide', now);
    if (parent) parent.toggleAttribute('data-rk-wide', now);
    const i = Math.max(0, chosen());
    if (now) ps.forEach((p) => { if (p) p.setAttribute('data-rk-reveal', ''); }); else narrow();
    if (now && ps[i]) host.scrollLeft = startOf(ps[i]);
  }
  function follow() {                                    /* wide: the facet at the leading edge is the one chosen */
    if (!wide || host._rkRaf || Date.now() < following) return;      /* a glide that a stalled page draws late is still one */
    const box = host.getBoundingClientRect(), edge = box.left + (parseFloat(getComputedStyle(host).paddingLeft) || 0) + 1;
    const ps = panels(), mine = ps[chosen()];
    if (mine) { const r = mine.getBoundingClientRect(); if (r.left >= box.left - 1 && r.right <= box.right + 1) return; }   /* still whole in sight: it stays */
    let i = ps.findIndex((p) => p && p.getBoundingClientRect().right > edge + p.getBoundingClientRect().width / 2);
    if (host.scrollLeft + host.clientWidth >= host.scrollWidth - 1) i = ps.length - 1;   /* at the end: the last */
    if (i >= 0 && i !== chosen()) { mark(i); if (onSelect) onSelect(i, tabs()[i]); }
  }
  // A facet by its index, or by name: the tab's id, its data-facet or its panel's id (an app that holds the facet by
  // name need not map it to an index that shifts when a facet comes or goes).
  const indexOf = (key) => (typeof key === 'number' ? key : tabs().findIndex((t) => t.id === key || t.dataset.facet === key || t.getAttribute('aria-controls') === key));
  // select(i, { focus, silent }): silent, as when the app sets the facet from its own state, calls no onSelect.
  function select(key, { focus = false, silent = false } = {}) {
    const i = indexOf(key), list = tabs(), prev = chosen(), told = (k) => { if (!silent && onSelect) onSelect(k, list[k]); };
    if (!list[i]) return;
    last = i;
    if (wide) {
      const p = panel(list[i]), d = ms('--rk-duration-moderate');
      following = Date.now() + d + 50;                  /* the glide is not a scroll to follow */
      mark(i);
      if (p) animateScroll(host, startOf(p), d, bezier('--rk-ease-pivot-glide'));
      if (focus) list[i].focus();
      if (i !== prev) told(i);
      return;
    }
    if (i === prev) return;
    const turn = placeTurn || navTurn;
    if (nav && turn) {
      turn.finish();
      const from = list.map(panel).find((p) => p && !p.hidden), to = panel(list[i]), back = i < prev, change = changeOf(from || panel(list[prev]), to), mine = ++gen;
      list.forEach((t, k) => { t.setAttribute('aria-selected', String(k === i)); t.tabIndex = k === i ? 0 : -1; const p = panel(t); if (p && p !== from) p.hidden = true; });
      pivotGlide(el, list[i]);
      if (focus) list[i].focus();
      (from ? turn.leave(from, { back, ...change }) : Promise.resolve()).then(() => { if (mine === gen && to) turn.enter(to, { back, ...change }); });
      told(i);
      return;
    }
    list.forEach((t, k) => { t.setAttribute('aria-selected', String(k === i)); t.tabIndex = k === i ? 0 : -1; const p = panel(t); if (p) p.hidden = k !== i; });
    pivotGlide(el, list[i]);
    const d = ms('--rk-duration-moderate') * 0.75, p = panel(list[i]);
    if (d && p) p.animate([{ transform: `translateX(${(i > prev ? 1 : -1) * num('--rk-slide-distance')}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: d, easing: css('--rk-ease-out') });
    if (focus) list[i].focus();
    told(i);
  }
  // Facets that come and go (an open question, errors, a draft): one tab stays the tab stop and chosen, and every
  // panel is hidden or revealed as the mode says. When the chosen facet has gone, its neighbour is chosen (the one now
  // in its place, else the last), with onSelect unless gone: 'silent'.
  function sync({ quiet = false } = {}) {
    const list = tabs();
    if (!list.length) return;
    let i = chosen();
    if (i < 0) {
      i = Math.min(last, list.length - 1);
      mark(i);
      if (!quiet && gone !== 'silent' && onSelect) onSelect(i, list[i]);
    } else {
      last = i;
      list.forEach((t, k) => { if (k !== i) t.setAttribute('aria-selected', 'false'); t.tabIndex = k === i ? 0 : -1; });
    }
    if (wide) panels().forEach((p) => { if (p) p.setAttribute('data-rk-reveal', ''); }); else narrow();
  }
  const click = (e) => { const t = e.target.closest('[role=tab]'); if (t) select(tabs().indexOf(t)); };
  const key = (e) => {
    const list = tabs(), i = list.indexOf(e.target);
    if (i < 0) return;
    if (wide && e.key === 'Tab' && !e.shiftKey) {        /* wide: from the strip into the facet chosen, not the first */
      const p = panel(list[i]);
      if (p) { e.preventDefault(); if (!p.hasAttribute('tabindex')) { p.tabIndex = -1; p._rkTab = true; } p.focus({ preventScroll: true }); }
      return;
    }
    const down = getComputedStyle(el).flexDirection === 'column';
    const to = { [down ? 'ArrowDown' : 'ArrowRight']: i + 1, [down ? 'ArrowUp' : 'ArrowLeft']: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select((to + list.length) % list.length, { focus: true });
  };
  // Every facet shows whole: the strip steps aside, and the row takes its place for the keys, ← → Home End from facet to
  // facet. Focus that stood on the strip goes to the row.
  let row = null, own = {};
  const rowKey = (e) => {
    if (e.target !== row && !panels().includes(e.target)) return;
    const n = panels().length, to = { ArrowRight: chosen() + 1, ArrowLeft: chosen() - 1, Home: 0, End: n - 1 }[e.key];
    if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const i = Math.max(0, Math.min(n - 1, to)), p = panels()[i];
    select(i);
    if (p) { if (!p.hasAttribute('tabindex')) p.tabIndex = -1; p.focus({ preventScroll: true }); }
  };
  function stripAside(aside) {
    if (aside === !!row) return;
    const focused = el.contains(document.activeElement);
    if (row) { row.removeEventListener('keydown', rowKey); for (const [a, v] of Object.entries(own)) { if (v === null) row.removeAttribute(a); else row.setAttribute(a, v); } }
    row = aside ? host : null;
    if (row) {
      // What the page said of the row stands; it lends its tab stop and gets it back.
      own = Object.fromEntries(['tabindex', 'role', 'aria-label'].map((a) => [a, row.getAttribute(a)]));
      row.addEventListener('keydown', rowKey); row.tabIndex = 0;
      if (!own.role) row.setAttribute('role', 'group');
      if (!own['aria-label'] && !row.hasAttribute('aria-labelledby')) row.setAttribute('aria-label', el.getAttribute('aria-label') || '');
    }
    el.toggleAttribute('data-rk-whole', aside);
    if (row && focused) row.focus({ preventScroll: true });
  }
  let watched = null;
  const scrolled = () => follow();
  // Wide, below a title block: while the row is not yet whole in view, a vertical wheel over it scrolls the window,
  // and stops where the row meets the sticky chrome (--rk-stage-top); then the facets scroll within themselves.
  const stage = (e) => {
    if (!wide || e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || e.deltaY <= 0) return;
    const top = host.getBoundingClientRect().top - (px('--rk-stage-top', host) || px('--rk-banner-h'));
    const room = document.documentElement.scrollHeight - innerHeight - scrollY;
    if (top <= 1 || room <= 0) return;
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    scrollBy({ top: Math.min(dy, top, room), behavior: 'instant' });
  };
  const resize = () => {
    layout();
    if (watched !== host) {
      if (watched) { watched.removeEventListener('scroll', scrolled); watched.removeEventListener('wheel', stage); }
      watched = host;
      if (host) { host.addEventListener('scroll', scrolled, { passive: true }); host.addEventListener('wheel', stage, { passive: false }); }
    }
    growFacets();
    stripAside(wide && !!host.getClientRects().length && host.scrollWidth <= host.clientWidth + 1);
    pivotScale(el); pivotFit(el);
  };
  // A wide facet grows by its scrollbar's gutter like a panorama section; its box changes when the bar comes or goes,
  // and observing it again measures it once more (an observer reports every new observation).
  const gro = new ResizeObserver((entries) => entries.forEach((e) => {
    writeGutter(e.target, keepGutter(e.target, barOf(e)));
  }));
  function growFacets() {
    for (const p of panels()) {
      if (!p) continue;
      gro.unobserve(p);
      if (wide) gro.observe(p); else writeGutter(p, 0);
    }
  }
  const ro = new ResizeObserver(resize);
  // A title's words change (a count: "questions 2" → "questions 12"): measure again, once per frame.
  let frame = 0;
  const mo = new MutationObserver((records) => {
    if (!realChange(records)) return;
    if (records.some((r) => r.type === 'childList')) sync();          /* a facet came or went */
    cancelAnimationFrame(frame); frame = requestAnimationFrame(resize);
  });
  el.addEventListener('click', click); el.addEventListener('keydown', key); el.addEventListener('wheel', stripWheel, { passive: false });
  ro.observe(el);
  mo.observe(el, { childList: true, characterData: true, subtree: true });
  const first = tabs().map(panel).find(Boolean);
  if (first && first.parentElement) ro.observe(first.parentElement);
  if (first && first.parentElement && first.parentElement.parentElement && first.parentElement.parentElement.classList.contains('rk-facets')) ro.observe(first.parentElement.parentElement);
  last = Math.max(0, chosen());
  sync({ quiet: true });
  resize();
  if (document.fonts) document.fonts.ready.then(resize);
  return {
    select,
    sync: () => sync(),
    get wide() { return wide; },
    get chosen() { const t = tabs()[chosen()]; return t ? (t.dataset.facet || t.id || chosen()) : null; },
    layout: resize,
    destroy() {
      el.removeEventListener('click', click); el.removeEventListener('keydown', key); el.removeEventListener('wheel', stripWheel); ro.disconnect(); gro.disconnect(); mo.disconnect();
      cancelAnimationFrame(frame); stripAside(false);
      if (watched) { watched.removeEventListener('scroll', scrolled); watched.removeEventListener('wheel', stage); }
    },
  };
}

// scrollState(root): every scrolled box of a place (the place, a panorama and its sections, a wide facet row and its
// facets, a split's panes, anything marked data-rk-scroll) and the window, as plain data a router can keep with its
// history entry (history.state, SvelteKit's snapshot), and put back on back. Boxes are known by their id or
// data-rk-scroll value, else by their order.
// restore(state) sets every offset it can at once. One it cannot set yet (its box is not there, or still too short or
// narrow for it: data that renders after the navigation, a fetch on mount, a stream) waits, and is set as the boxes
// appear and grow (a MutationObserver and a ResizeObserver on root). It gives up when the user scrolls (the wheel, a
// touch, a press, a scrolling key, or a scroll it did not cause), after duration-restore, or on cancel() or destroy().
const SCROLLERS = '.rk-panorama, .rk-sec, .rk-split-list, .rk-split-detail, [data-rk-wide]:not(.rk-pivot), [data-rk-wide]:not(.rk-pivot) > [role=tabpanel], [data-rk-scroll]';
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
export function scrollState(root) {
  const boxes = () => [root, ...root.querySelectorAll(SCROLLERS)];
  const keyOf = (b, i) => (b === root ? 'root' : b.id ? `#${b.id}` : b.dataset.rkScroll ? `@${b.dataset.rkScroll}` : String(i));
  const runs = new Set();
  function restore(state) {
    if (!state || !state.at) return { pending: false, cancel() {} };
    const page = document.scrollingElement || docEl(), WINDOW = {};
    const want = new Map(Object.entries(state.at)), set = new Map();
    if (typeof state.y === 'number') want.set(WINDOW, [scrollX, state.y]);
    const at = (b, [l, t]) => Math.abs(b.scrollLeft - l) <= 1 && Math.abs(b.scrollTop - t) <= 1;
    // A box scrolls as far as it can towards its offset; it is done once there. What it reached is remembered, so its
    // own scroll event is known for one.
    const put = (key, b, o) => {
      if (!at(b, o)) b.scrollTo({ left: o[0], top: o[1], behavior: 'instant' });
      set.set(b, [b.scrollLeft, b.scrollTop]);
      if (at(b, o)) want.delete(key);
    };
    boxes().forEach((b, i) => { if (!want.has(keyOf(b, i)) && (b.scrollLeft || b.scrollTop)) { b.scrollTo({ left: 0, top: 0, behavior: 'instant' }); set.set(b, [0, 0]); } });
    const pass = () => {
      frame = 0;
      boxes().forEach((b, i) => { const k = keyOf(b, i), o = want.get(k); if (o) put(k, b, o); });
      if (want.has(WINDOW)) put(WINDOW, page, want.get(WINDOW));
      if (!want.size) stop(); else if (live) watch();
    };
    let live = true, frame = 0, timer = 0;
    const later = () => { if (!frame) frame = requestAnimationFrame(pass); };
    const mo = new MutationObserver(later), ro = new ResizeObserver(later);
    const watch = () => { for (const b of [root, page, ...root.querySelectorAll(SCROLLERS)]) { ro.observe(b); for (const k of b.children) ro.observe(k); } };
    // The user's own scroll ends it. A box that only lost content (scrolled back to its new end) is not the user's.
    const scrolled = (e) => {
      const b = e.target === document ? page : e.target, s = set.get(b);
      if (!s || (Math.abs(b.scrollLeft - s[0]) <= 1 && Math.abs(b.scrollTop - s[1]) <= 1)) return;
      const clamped = (b.scrollTop < s[1] && b.scrollTop >= b.scrollHeight - b.clientHeight - 1) || (b.scrollLeft < s[0] && b.scrollLeft >= b.scrollWidth - b.clientWidth - 1);
      if (clamped) set.set(b, [b.scrollLeft, b.scrollTop]); else stop();
    };
    const keyed = (e) => { if (SCROLL_KEYS.has(e.key)) stop(); };
    const INPUT = [['wheel', stop], ['touchstart', stop], ['pointerdown', stop], ['keydown', keyed], ['scroll', scrolled]];
    function stop() {
      if (!live) return;
      live = false; runs.delete(run);
      mo.disconnect(); ro.disconnect(); cancelAnimationFrame(frame); clearTimeout(timer);
      for (const [type, fn] of INPUT) removeEventListener(type, fn, { capture: true });
    }
    const run = { get pending() { return live; }, cancel: stop };
    pass();
    if (!live) return run;
    runs.add(run);
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    for (const [type, fn] of INPUT) addEventListener(type, fn, { capture: true, passive: true });
    timer = setTimeout(stop, ms('--rk-duration-restore'));
    return run;
  }
  return {
    capture() {
      const at = {};
      boxes().forEach((b, i) => { if (b.scrollLeft || b.scrollTop) at[keyOf(b, i)] = [Math.round(b.scrollLeft), Math.round(b.scrollTop)]; });
      return { y: Math.round(scrollY), at };
    },
    restore,
    destroy() { for (const r of [...runs]) r.cancel(); },
  };
}

// A change in the page, not one of rekta.js's own measuring probes coming and going.
const realChange = (records) => records.some((r) => r.type === 'characterData'
  || (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].some((n) => !(n.dataset && 'rkProbe' in n.dataset))));

// strip(el): a strip of links whose current one a router marks (aria-current), as a framework router's place strip:
// measured as a pivot is (the inactive titles' scale, even gaps), the size change played when the mark moves, and the
// glide when the strip does not fit. It routes nothing. Returns { layout, destroy }.
export function strip(el) {
  let frame = 0, last = el.querySelector(':scope > [aria-current]');
  const layout = () => { pivotScale(el); pivotFit(el); };
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(layout); };
  const mo = new MutationObserver((records) => {
    if (realChange(records)) later();
    const now = el.querySelector(':scope > [aria-current]');
    if (now && now !== last) { last = now; pivotGlide(el, now); }
  });
  const ro = new ResizeObserver(layout);
  mo.observe(el, { attributes: true, attributeFilter: ['aria-current'], childList: true, characterData: true, subtree: true });
  ro.observe(el);
  el.addEventListener('wheel', stripWheel, { passive: false });
  layout();
  if (document.fonts) document.fonts.ready.then(layout);
  return { layout, destroy() { mo.disconnect(); ro.disconnect(); cancelAnimationFrame(frame); el.removeEventListener('wheel', stripWheel); } };
}

// Toaster ------------------------------------------------------------------------------------------------------------
// One toast at a time in a region that stays mounted (role=status, aria-atomic=false). A toast replacing one still
// leaving is inserted once that one has gone, so only what shows is announced. The same key with undo updates the
// open toast and restarts its window. Hover, a touch or focus holds the window. Escape inside a toast dismisses it;
// Ctrl/Cmd+Z undoes while the window is open, except in a text field. Undo is a shortcut, never the only way back.
// A change inside a live region that is not news: the element is a live region of its own, off, while the change is
// read into the accessibility tree, then it follows its region again.
function quietly(el, change) {
  const live = el.getAttribute('aria-live');
  el.setAttribute('aria-live', 'off');
  change();
  setTimeout(() => { if (live === null) el.removeAttribute('aria-live'); else el.setAttribute('aria-live', live); }, 250);
}
export function toaster(region) {
  let open = null;
  const tokenWindow = () => (Math.round(ms('--rk-duration-toast') / 1000) || 5) * 1000;
  function say(msg, text, undoable, again, secs) {
    msg.textContent = text;
    if (!undoable) return;
    const sr = document.createElement('span');
    sr.className = 'rk-toast-sr';
    sr.textContent = tx('undoWindow', secs, again);
    msg.appendChild(sr);
  }
  function show(text, { key = text, undo = null, from = null, action = 'undo', act = null, status = '', windowMs = 0, onEnd = null, title = '', icon: pic = null, picture = '', open: run = null, edge = false } = {}, gauge = null) {
    if (open && open.key === key && open.undo && undo) { open.update(text, undo, { windowMs, onEnd }); return open; }
    if (open) open.leave(false, 'replaced');
    // The window runs against a deadline in wall-clock time, so a late or throttled timer (a busy page, a background
    // tab) never stretches it: each tick reads the clock. remaining is what is left while it stands still (held, or not
    // yet in); an undo toast steps its figure on whole seconds, a plain one goes when it runs out.
    let total = undo ? windowMs || tokenWindow() : ms(gauge ? '--rk-duration-level' : '--rk-duration-toast'), remaining = total;
    let timer = 0, deadline = 0, running = false, hover = false, focus = false, held = false, released = false, done = false, waiting = 0;
    const el = document.createElement('div');
    el.className = 'rk-toast';
    if (status) { el.dataset.status = status; if (status === 'error') el.setAttribute('role', 'alert'); }
    // A notification from another program enters whole from the window's edge: it came from outside (motion.md).
    if (edge) el.setAttribute('data-rk-from', 'edge');
    // A level indicator (toaster.level()): the value's icon, its word, a meter and the figure, no action.
    let bar = null, figure = null;
    if (gauge) {
      el.className = 'rk-toast rk-toast--level';
      if (gauge.icon) el.appendChild(icon(gauge.icon));
    }
    // Its text is pressable when it has a default action ("open what this is about"); a notification without one
    // closes when its text is pressed. It may bring a title, and the sender's icon or its own picture at the start.
    const pressable = !gauge && (!!run || edge);
    const msg = el.appendChild(document.createElement(pressable ? 'button' : 'p'));
    msg.className = 'rk-toast-msg';
    let words = msg;
    if (pressable) {
      msg.type = 'button';
      msg.addEventListener('click', () => { if (run) { leave(false, 'opened'); run(); } else leave(false); });
    }
    if (gauge) {
      bar = el.appendChild(document.createElement('span'));
      bar.className = 'rk-meter'; bar.setAttribute('aria-hidden', 'true');
      figure = el.appendChild(document.createElement('span'));
      figure.className = 'rk-toast-level';
    }
    if (title || pic || picture) {
      if (pic || picture) {
        const field = msg.appendChild(document.createElement('span'));
        field.className = 'rk-toast-pic'; field.setAttribute('aria-hidden', 'true');
        if (picture) { const img = field.appendChild(document.createElement('img')); img.src = picture; img.alt = ''; } else field.appendChild(typeof pic === 'string' ? icon(pic) : pic);
      }
      const body = msg.appendChild(document.createElement('span'));
      body.className = 'rk-toast-body';
      if (title) { const b = body.appendChild(document.createElement('b')); b.className = 'rk-toast-title'; b.textContent = title; }
      words = body.appendChild(document.createElement('span'));
      words.className = 'rk-toast-text';
    }
    let count = null;
    if (undo) {
      const btn = el.appendChild(document.createElement('button'));
      btn.type = 'button'; btn.className = 'rk-toast-act'; btn.setAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
      btn.append(`${action === 'undo' || action === 'redo' ? tx(action) : action} `);
      count = btn.appendChild(document.createElement('span'));
      count.className = 'rk-toast-count'; count.setAttribute('aria-hidden', 'true');
      const line = el.appendChild(document.createElement('span'));
      line.className = 'rk-toast-line'; line.setAttribute('aria-hidden', 'true');
      btn.addEventListener('click', () => leave(true));
    } else if (act) {
      // A plain action ("reload"): no countdown; the toast stays its usual time and holds like any other.
      const btn = el.appendChild(document.createElement('button'));
      btn.type = 'button'; btn.className = 'rk-toast-act'; btn.textContent = act.label;
      btn.addEventListener('click', () => { leave(false, 'acted'); act.run(); });
    }
    const left = () => (running ? Math.max(0, deadline - Date.now()) : remaining);
    const secs = () => Math.max(0, Math.ceil(left() / 1000));
    say(words, text, !!undo, false, secs());
    const paint = () => { if (count) { roll(count, String(secs())); el.style.setProperty('--rk-toast-left', total ? left() / total : 0); } };
    function schedule() {
      clearTimeout(timer);
      const l = deadline - Date.now();
      timer = setTimeout(tick, Math.max(0, undo ? l % 1000 || 1000 : l));
    }
    function tick() {
      timer = 0;
      if (!running) return;
      if (deadline - Date.now() <= 0) { running = false; remaining = 0; paint(); leave(false, 'expired'); return; }
      paint(); schedule();
    }
    function go() { if (running || done || waiting) return; running = true; deadline = Date.now() + remaining; schedule(); }
    function stop() { if (!running) return; remaining = Math.max(0, deadline - Date.now()); running = false; clearTimeout(timer); timer = 0; }
    function hold() {
      if (done || waiting) return;
      const was = held;
      held = (hover || focus) && !released;
      if (held) stop(); else go();
      if (held !== was) {
        el.toggleAttribute('data-rk-held', held);
        el.dispatchEvent(new CustomEvent('rk:toasthold', { bubbles: true, detail: { held, remaining: left() } }));
      }
    }
    function leave(doUndo, reason = doUndo ? 'undone' : 'dismissed') {
      if (done) return;
      done = true; running = false; clearTimeout(timer);
      const end = () => { if (doUndo && undo) undo(); if (onEnd) onEnd(doUndo && undo ? 'undone' : reason); };
      if (waiting) { clearTimeout(waiting); waiting = 0; if (open === api) open = null; end(); return; }
      const hadFocus = el.contains(document.activeElement);
      const d = ms('--rk-duration-quick'), coming = el.getAnimations().find((a) => /^rk-toast-/.test(a.animationName) && a.playState === 'running');
      const share = coming ? bezier('--rk-ease-landing')(coming.currentTime / coming.effect.getTiming().duration) : 1;
      standsAt(el, d, share);
      el.setAttribute('data-rk-phase', 'leaving');
      setTimeout(() => el.remove(), timeFor(d, share));
      if (open === api) open = null;
      end();
      if (hadFocus) returnFocus(from);
    }
    // A time the server reports: the window shows what is left of it from now, and 0 ends it, held or not.
    function setRemaining(t) {
      if (done) return;
      const was = running;
      stop();
      remaining = Math.max(0, t); total = Math.max(total, remaining);
      if (!remaining) { paint(); leave(false, 'expired'); return; }
      paint();
      if (was || !held) go();
    }
    const api = {
      key, el, action,
      level: gauge ? gauge.key : null,
      // A level indicator's new value: the meter glides to it, the figure changes, and its time starts again.
      setLevel(v, t) { if (done || !bar) return; bar.style.setProperty('--rk-v', v); figure.textContent = t; setRemaining(ms('--rk-duration-level')); },
      get done() { return done; },
      leave,
      setRemaining,
      // The server no longer extends: the window runs out from here although the pointer or focus rests on it.
      release() { if (done || released) return; released = true; hold(); },
      // A new text, the window left alone; announced once (without the window sentence) only when asked.
      setText(t, { announce = false } = {}) {
        if (done) return;
        const node = words.firstChild && words.firstChild.nodeType === 3 ? words.firstChild : words.insertBefore(document.createTextNode(''), words.firstChild);
        if (announce) node.nodeValue = t; else quietly(el, () => { node.nodeValue = t; });
      },
      get remaining() { return left(); },
      get held() { return held; },
      get released() { return released; },
      undo: undo ? () => leave(true) : null,
      // The same key: a second action joins this toast. Its undo, window and onEnd are the new ones; a previous onEnd
      // replaced by a new one hears 'merged' (its action now rides on the new one), else it stays for the whole toast.
      update(t, u, { windowMs: w = 0, onEnd: e = null } = {}) {
        undo = u;
        if (e) { const before = onEnd; onEnd = e; if (before && before !== e) before('merged'); }
        stop(); released = false;
        total = remaining = w || (undo ? windowMs || tokenWindow() : total);
        say(words, t, !!u, true, secs()); paint(); hold(); if (!held) go();
      },
      sync() { if (running) { clearTimeout(timer); tick(); } },
    };
    el.addEventListener('pointerenter', () => { hover = true; hold(); });
    el.addEventListener('pointerleave', () => { hover = false; hold(); });
    el.addEventListener('focusin', () => { focus = true; hold(); });
    el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget)) { focus = false; hold(); } });
    paint();
    if (gauge) { bar.style.setProperty('--rk-v', gauge.value); figure.textContent = gauge.text; }
    open = api;
    const insert = () => { waiting = 0; region.appendChild(el); hold(); if (!held) go(); };
    if (region.querySelector('.rk-toast[data-rk-phase="leaving"]')) waiting = setTimeout(insert, ms('--rk-duration-quick')); else insert();
    return api;
  }
  // Back in view (a tab that was in the background), the window catches up with the clock at once.
  const visible = () => { if (open && document.visibilityState === 'visible') open.sync(); };
  document.addEventListener('visibilitychange', visible);
  const offEsc = keys.on(30, (e) => {
    if (e.key !== 'Escape' || !open || !open.el.contains(e.target)) return false;
    open.leave(false); return true;
  });
  const offUndo = keys.on(25, (e) => {
    if (!open || !open.undo || open.action !== 'undo' || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || isEditable(e.target)) return false;
    open.undo(); return true;
  });
  // level(word, value, { icon, text, key }): a level indicator for a value the user changed by a key (volume,
  // brightness, zoom): a toast without an action, an icon, the word, a meter at value (0 to 1) and the figure (text,
  // else the share in per cent). It takes the toast's place like any toast; again while it shows (the same key, the
  // word by default) it stays where it is and only its value glides. It goes timing.level after the last change.
  function level(word, value, { icon: name = '', text = '', key = word } = {}) {
    const v = Math.max(0, Math.min(1, Number(value) || 0));
    let t = text;
    if (!t) { try { t = new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(v); } catch { t = `${Math.round(v * 100)}%`; } }
    if (open && open.level === key && !open.done) { open.setLevel(v, t); return open; }
    return show(word, { key: `level:${key}` }, { key, value: v, text: t, icon: name });
  }
  return {
    show,
    level,
    get open() { return open; },
    dismiss() { if (open) open.leave(false); },
    destroy() { offEsc(); offUndo(); document.removeEventListener('visibilitychange', visible); },
  };
}

// Banner -------------------------------------------------------------------------------------------------------------
// One lasting system state at a time, the most severe first (order). states: { name: { word, status, alert, text,
// action: label | { label, href }, since: the word before the time, until, on, off, hideable } }. set(name, true, { since })
// gives the real start (a Date, or false when it is unknown: no time line); without it the start is now. A new state fades in once and holds still; a change of kind
// glides to its new height; an ending state is an event, so the toaster says so once the banner has gone. Both live
// regions stay mounted. The app bar follows with data-rk-state (halted for error, paused for warning). A hideable state
// the person already knows folds into the app bar's word on a quiet × until it ends: the banner shows the most severe
// state that is on and not hidden, the app bar the most severe that is on, and only that one may be hidden.
export function banner(el, { states, order = Object.keys(states), appbar = null, liveWord = null, toaster: toasts = null, onAction = null } = {}) {
  states = { ...states };                                               // the banner's own copy: update() writes to it
  const alertRegion = el.querySelector('[role=alert]'), statusRegion = el.querySelector('[role=status]');
  const remedy = el.querySelector('.rk-actions .rk-btn');
  let remedyLink = null;                                                // the remedy of a state whose action navigates
  const on = Object.fromEntries(order.map((n) => [n, false])), started = {}, hidden = {};
  let shown = null, clearing = 0, setBy = null;
  if (!el.hasAttribute('data-rk-phase') && !el.querySelector('.rk-banner-word')) el.setAttribute('data-rk-phase', 'clear');
  // Only where the app bar's word keeps saying it, and never an alert (a halt).
  const canHide = (n) => !!liveWord && !!states[n].hideable && !states[n].alert;
  const topOn = () => order.find((n) => on[n]) || null;
  const labelOf = (s) => (s.action && typeof s.action === 'object' ? s.action.label : s.action);
  let hider = null, madeRow = null;
  if (order.some(canHide)) {
    const row = el.querySelector('.rk-actions') || (madeRow = el.appendChild(Object.assign(document.createElement('p'), { className: 'rk-actions' })));
    hider = row.appendChild(document.createElement('button'));
    hider.type = 'button'; hider.className = 'rk-btn rk-btn--icon rk-btn--quiet rk-banner-hide'; hider.hidden = true;
    hider.append(icon('close'));
  }
  // The banner's height on the root, written once the banner has settled: scroll-padding keeps focus clear of it,
  // and toasts hang below it where anchor positioning is missing.
  let settle = 0;
  const ro = new ResizeObserver(() => {
    clearTimeout(settle);
    settle = setTimeout(() => docEl().style.setProperty('--rk-banner-h', `${Math.ceil(el.getBoundingClientRect().height)}px`), 60);
  });
  ro.observe(el, { box: 'border-box' });
  // A start on another day names the day too.
  const when = (d) => {
    if (new Date().toDateString() === d.toDateString()) return clock(d);
    try { return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d); } catch { return d.toLocaleString(); }
  };
  function write(name) {
    const s = states[name], start = started[name];
    const head = document.createElement('span'); head.className = 'rk-banner-head';
    const word = head.appendChild(document.createElement('span')); word.className = 'rk-banner-word'; word.textContent = s.word || name;
    if (s.until || start) {
      const time = head.appendChild(document.createElement('time')); time.className = 'rk-banner-time';
      if (s.until) { time.dateTime = s.until; time.textContent = `${s.since || strings.since} ${s.until}`; }
      else { time.dateTime = start.toISOString(); time.textContent = `${s.since || strings.since} ${when(start)}`; }
    }
    const msg = document.createElement('span'); msg.className = 'rk-banner-msg'; msg.textContent = s.text;
    alertRegion.replaceChildren(); statusRegion.replaceChildren();
    (s.alert ? alertRegion : statusRegion).replaceChildren(head, msg);
  }
  function show(name) {
    const s = states[name];
    clearTimeout(clearing);
    const standing = el.getAttribute('data-rk-phase') !== 'clear', h0 = el.getBoundingClientRect().height;
    if (el.getAttribute('data-rk-phase') === 'leaving') standsAt(el, ms('--rk-duration-moderate'), 1 - getComputedStyle(el).opacity); else standsAnew(el);
    el.removeAttribute('data-rk-phase');
    if (s.status) el.dataset.status = s.status; else delete el.dataset.status;
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    write(name);
    const label = labelOf(s), href = s.action && s.action.href;
    if (remedy) {
      if (href && !remedyLink) { remedyLink = document.createElement('a'); remedyLink.className = remedy.className; remedy.after(remedyLink); }
      if (remedyLink) { remedyLink.hidden = !href; if (href) { remedyLink.href = href; remedyLink.textContent = label; } }
      remedy.hidden = !!href; remedy.textContent = href ? '' : label || '';
      remedy.parentElement.hidden = !label; remedy.removeAttribute('aria-disabled');
    }
    offer();
    // A change of kind, or a state that returns while the banner leaves, glides to its new height.
    const h1 = el.getBoundingClientRect().height, d = ms('--rk-duration-moderate');
    if (standing && d && Math.abs(h1 - h0) >= 1) el.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: d, easing: css('--rk-ease-base') });
  }
  function clear(then) {
    if (el.contains(document.activeElement)) returnFocus(setBy);
    standsAt(el, ms('--rk-duration-quick'));
    el.setAttribute('data-rk-phase', 'leaving');
    clearing = setTimeout(() => {
      standsAnew(el);
      el.setAttribute('data-rk-phase', 'clear');
      delete el.dataset.status;
      alertRegion.replaceChildren(); statusRegion.replaceChildren();
      if (then) then();
    }, ms('--rk-duration-moderate'));
  }
  // The × only on the state whose word the app bar says: hidden, it stays said there.
  function offer() {
    if (!hider || !shown) return;
    hider.hidden = shown !== topOn() || !canHide(shown);
    hider.setAttribute('aria-label', tx('hide')); hider.setAttribute('data-rk-tip', tx('hide'));
    hider.parentElement.hidden = !labelOf(states[shown]) && hider.hidden;
  }
  // A control of the standing banner that goes from under the focus (the × once another state takes the banner) sends
  // focus back as the banner's going does.
  function sync(changed, from) {
    const focused = el.contains(document.activeElement) ? document.activeElement : null;
    paint(changed, from); offer();
    if (focused && shown && !focused.getClientRects().length) returnFocus(setBy);
  }
  function paint(changed, from) {
    const top = topOn(), name = order.find((n) => on[n] && !hidden[n]) || null;
    if (appbar) {
      const status = top && states[top].status;
      if (status === 'error') appbar.setAttribute('data-rk-state', 'halted');
      else if (status === 'warning') appbar.setAttribute('data-rk-state', 'paused');
      else appbar.removeAttribute('data-rk-state');
    }
    if (liveWord) liveWord.textContent = top ? (states[top].word || top) : tx('live');
    if (name === shown) {
      if (!changed) return;
      if (!shown && el.getAttribute('data-rk-phase') === 'clear') statusRegion.replaceChildren();   // a hidden state ended: its "hidden" line goes
      if (toasts) toasts.show(shown ? tx('bannerStill', on[changed] ? states[changed].on : states[changed].off.split('.')[0], states[name].word || name) : states[changed].off, { key: 'state' });
      return;
    }
    const before = shown;
    shown = name;
    if (from) setBy = from;
    if (name) { show(name); if (before && changed && !on[changed] && toasts) toasts.show(states[changed].off, { key: 'state' }); }
    else {
      clear(() => {
        if (on[before] && hidden[before]) statusRegion.textContent = tx('bannerHidden', states[before].word || before);
        else if (changed && toasts) toasts.show(states[changed].off, { key: 'state' });
      });
    }
    el.dispatchEvent(new CustomEvent('rk:bannerchange', { bubbles: true, detail: { state: name } }));
  }
  const act = () => { if (shown && remedy.getAttribute('aria-disabled') !== 'true') (onAction ? onAction(shown) : set(shown, false)); };
  if (remedy) remedy.addEventListener('click', act);
  const hide = () => { if (shown && shown === topOn() && canHide(shown)) { hidden[shown] = true; sync(null, null); } };
  if (hider) hider.addEventListener('click', hide);
  // A state that is on gets a new sentence (a figure that changes): it is written in place, not announced again, and
  // its start stays.
  function update(name, text) {
    if (!(name in on)) throw new Error(`unknown banner state ${name}`);
    states[name] = { ...states[name], text };
    const m = shown === name && el.querySelector('.rk-banner-msg');
    if (m && m.textContent !== text) quietly(m, () => { m.textContent = text; });
  }
  function set(name, value, { from = null, since, text } = {}) {
    if (!(name in on)) throw new Error(`unknown banner state ${name}`);
    if (on[name] === !!value) { if (value && text !== undefined) update(name, text); return; }
    if (text !== undefined) states[name] = { ...states[name], text };
    on[name] = !!value; hidden[name] = false;                            // a new start shows the banner again
    if (value) { const d = since === false || since === null ? null : since === undefined ? new Date() : new Date(since); started[name] = d && !isNaN(d) ? d : null; }
    sync(name, from);
  }
  sync(null, null);
  return {
    set,
    update,
    toggle(name, opts) { set(name, !on[name], opts); },
    is(name) { return on[name]; },
    hidden(name) { return !!hidden[name]; },
    get shown() { return shown; },
    destroy() { ro.disconnect(); if (remedy) remedy.removeEventListener('click', act); if (remedyLink) remedyLink.remove(); if (hider) (madeRow || hider).remove(); },
  };
}

// Sheet --------------------------------------------------------------------------------------------------------------
// <dialog class="rk-sheet"> opened with showModal(). A tap on the shading cancels where closedby is not supported.
// It leaves the way it came: back up to the top edge over duration-quick, compact down over the bottom edge over
// duration-short, where a finger can draw it away too. Its answer counts once it has gone.
// sheet(dialog, { dirty }): while dirty() is true, a close request (Escape, the shading, a cancel button) asks first,
// in the sheet itself (one modal at a time): "keep editing" is the answer that is chosen and focused. Calling it again
// for a dialog start() already attached updates its options.
const sheets = new WeakMap();
// The next thing in the same place steps in from its side (docs/motion.md, "Step sideways"): 1 on, -1 back.
function stepIn(el, dir) {
  const d = ms('--rk-duration-moderate') * 0.75;
  if (d) el.animate([{ transform: `translateX(${dir * num('--rk-slide-distance')}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: d, easing: css('--rk-ease-out') });
}
// The parts of a side panel in reading order: its children, those of its one form in the form's place, and those of the
// content its levels lie over (.rk-levels) in that one's.
function partsOf(panel) {
  const within = (el) => [...el.children].filter((c) => c.getClientRects().length);
  return within(panel).flatMap((c) => (c.localName === 'form' ? within(c) : [c])).flatMap((c) => (c.matches('.rk-levels') ? within(c).flatMap(within) : [c]));
}
// Parts rise as the parts of a place called up do, one by one in four waves at most, the title first (with the kicker above it and
// the way out beside it).
function rise(parts) {
  const d = ms('--rk-duration-long'), easing = css('--rk-ease-landing');
  if (!d) return;
  const rest = parts.filter((el) => !el.matches('.rk-sheet-close'));
  const head = Math.max(0, rest.findIndex((el) => el.matches('.rk-title, .rk-group, .rk-pivot')));
  parts.forEach((el) => {
    const wave = Math.min(Math.max(0, rest.indexOf(el) - head), 3), delay = wave * ms('--rk-duration-greet');
    el.animate([{ transform: `translateY(${px('--rk-arrive-distance')}px)` }, { transform: 'none' }], { duration: d, delay, easing, fill: 'backwards', id: 'rk-rise' });
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms('--rk-duration-short'), delay, easing, fill: 'backwards' });
  });
}
export function sheet(dialog, opts = {}) {
  const had = sheets.get(dialog);
  if (had) { Object.assign(had.opts, opts); return had.api; }
  const o = { dirty: null, ...opts };
  const close = HTMLDialogElement.prototype.close;
  let leaving = null, ask = null, before = null, drag = null;
  // How it comes and goes, and how much of its way it has left behind (gone, 0 to 1): a side panel whole from its side,
  // a sheet in a compact window whole from the bottom edge (the stylesheet says so), any other a little from above.
  function way(now) {
    const side = dialog.classList.contains('rk-sheet--side'), foot = !side && now.getPropertyValue('--_rk-foot').trim() === '1', at = new DOMMatrix(now.transform);
    if (side) return { foot, whole: true, arrive: '--rk-duration-long', leave: '--rk-duration-short', gone: Math.abs(at.m41) / (dialog.offsetWidth || 1), away: { transform: `translateX(${now.direction === 'rtl' ? '-100%' : '100%'})` } };
    if (foot) return { foot, whole: true, arrive: '--rk-duration-moderate', leave: '--rk-duration-short', gone: Math.max(0, at.m42) / (dialog.offsetHeight || 1), away: { transform: 'translateY(100%)' } };
    return { foot, whole: false, arrive: '--rk-duration-moderate', leave: '--rk-duration-quick', gone: 1 - now.opacity, away: { opacity: 0, transform: 'translateY(-16px)' } };
  }
  // The answer is given as the sheet starts to leave. A further close request while it leaves (a tap on the shading,
  // Escape, another button) changes no answer and asks nothing: it only ends the leaving at once.
  function leaveThen(value) {
    if (!dialog.open) return;
    if (leaving) { leaving.end(); return; }
    if (ask) unask(false);
    // Closed while it still comes, or drawn away by a finger, it goes on from where it stands.
    const now = getComputedStyle(dialog), w = way(now), d = ms(w.leave), shade = getComputedStyle(dialog, '::backdrop').opacity;
    if (!d) { close.call(dialog, value); return; }
    const time = timeFor(d, 1 - w.gone);
    dialog.setAttribute('data-rk-phase', 'leaving');
    // The sheet and its shading leave together, as they came, easing out: duration-quick, and duration-short for the long
    // way of what leaves whole.
    const ease = css('--rk-ease-out'), at = w.whole ? { transform: now.transform } : { opacity: now.opacity, transform: now.transform };
    const anims = [dialog.animate([at, w.away], { duration: time, easing: ease, fill: 'forwards' })];
    try { anims.push(dialog.animate([{ opacity: shade }, { opacity: 0 }], { duration: time, easing: ease, fill: 'forwards', pseudoElement: '::backdrop' })); } catch { /* no pseudo-element animation */ }
    dropDrag();
    const run = leaving = {
      value, anims,
      end() {
        if (leaving !== run) return;
        leaving = null; dialog.removeAttribute('data-rk-phase'); close.call(dialog, value); anims.forEach((a) => a.cancel());
      },
    };
    finished(anims).then(run.end);
  }
  // Called back while it leaves, it turns round where it stands and stays; its answer is taken back.
  function comeBack() {
    const { anims } = leaving;
    leaving = null; dialog.removeAttribute('data-rk-phase'); turnBack(anims);
  }
  const endArrival = () => dialog.getAnimations({ subtree: true }).filter((a) => a.animationName && a.effect.target === dialog).forEach((a) => a.finish());
  // Back to its place from where these animations hold it, in the share of its arrival's time that the way takes.
  function turnBack(anims) {
    const now = getComputedStyle(dialog), at = { opacity: now.opacity, transform: now.transform }, shade = getComputedStyle(dialog, '::backdrop').opacity, w = way(now);
    const t = { duration: timeFor(ms(w.arrive), w.gone), easing: css('--rk-ease-landing') };
    anims.forEach((a) => a.cancel());
    endArrival();     // an arrival it was sent away from
    if (!t.duration) return;
    dialog.animate([at, { opacity: 1, transform: 'none' }], t);
    try { dialog.animate([{ opacity: shade }, { opacity: 1 }], { ...t, pseudoElement: '::backdrop' }); } catch { /* no pseudo-element animation */ }
  }
  // A finger draws a sheet that came from the bottom edge back down over it (docs/motion.md, "A finger on a surface"): one
  // to one, its shading going with it. Touch events, not pointer events: a page can take a finger over from the
  // browser's scrolling only on its first touchmove, and only once it goes down where nothing is left to scroll.
  const dropDrag = () => { if (drag && drag.anims) drag.anims.forEach((a) => a.cancel()); drag = null; };
  const letBack = () => { if (drag && drag.anims) turnBack(drag.anims); drag = null; };
  const grab = (e) => {
    if (drag || e.touches.length !== 1) { letBack(); return; }
    const t = e.touches[0], onShading = t.clientY < dialog.getBoundingClientRect().top;
    if (leaving || onShading || dialog.getAttribute('closedby') === 'none' || !way(getComputedStyle(dialog)).foot || e.target.isContentEditable || e.target.closest(ACTS)) return;
    for (let n = e.target; n && n !== dialog.parentElement; n = n.parentElement) if (n.scrollTop > 0) return;
    // A row a list takes away under the finger still hears it lift, but no longer passes that on to the sheet.
    e.target.addEventListener('touchend', orphaned); e.target.addEventListener('touchcancel', orphaned);
    drag = { id: t.identifier, x: t.clientX, y: t.clientY, from: 0, share: 0, trail: [], anims: null };
  };
  const draw = (e) => {
    if (!drag) return;
    const t = e.touches[0], dx = t.clientX - drag.x, dy = t.clientY - drag.y;
    if (!drag.anims) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (!e.cancelable || dy < Math.abs(dx)) { drag = null; return; }      // a scroll, or sideways
      drag.from = way(getComputedStyle(dialog)).gone;
      endArrival();
      // Held at the finger's share of the way: the duration is only their scale.
      const held = { duration: 1000, fill: 'both' };
      drag.anims = [dialog.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], held)];
      try { drag.anims.push(dialog.animate([{ opacity: 1 }, { opacity: 0 }], { ...held, pseudoElement: '::backdrop' })); } catch { /* no pseudo-element animation */ }
      drag.anims.forEach((a) => a.pause());
    }
    if (e.cancelable) e.preventDefault();
    drag.share = Math.min(1, Math.max(0, drag.from + dy / (dialog.offsetHeight || 1)));
    drag.trail = trailOf(drag.trail, e.timeStamp, t.clientY);
    drag.anims.forEach((a) => { a.currentTime = drag.share * 1000; });
  };
  const letGo = (e) => {
    if (!drag || ![...e.changedTouches].some((t) => t.identifier === drag.id)) return;
    if (!drag.anims) { drag = null; return; }
    const speed = speedOf(drag.trail, e.timeStamp, e.changedTouches[0].clientY);
    const away = e.type === 'touchend' && (Math.abs(speed) >= num('--rk-flick-speed') ? speed > 0 : drag.share > 0.5);
    if (away && !ask && !isDirty()) { leaveThen('cancel'); return; }
    letBack();
    if (away) request('cancel');
  };
  const orphaned = (e) => { if (!dialog.contains(e.target)) letGo(e); };
  // The on-screen keyboard covers the bottom edge without the page growing smaller: the sheet stands above it, lower than
  // before where it was tall, so what has focus is brought back into view.
  const vv = window.visualViewport;
  let covered = 0;
  const overKeyboard = () => {
    const kb = dialog.open && vv.scale < 1.01 ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0;
    if (kb === covered) return;
    covered = kb;
    if (kb) dialog.style.setProperty('--_rk-keyboard', `${kb}px`); else dialog.style.removeProperty('--_rk-keyboard');
    const focus = kb && dialog.querySelector(':focus');
    if (focus) focus.scrollIntoView({ block: 'nearest' });
  };
  const isDirty = () => { try { return !!(o.dirty && o.dirty()); } catch { return false; } };
  function askFirst(value) {
    if (ask) return;
    before = document.activeElement;
    const id = uid('rk-ask');
    ask = document.createElement('div');
    ask.className = 'rk-sheet-ask'; ask.setAttribute('role', 'group'); ask.setAttribute('aria-labelledby', id);
    const kicker = ask.appendChild(document.createElement('p')); kicker.className = 'rk-kicker'; kicker.textContent = tx('guardKicker');
    const title = ask.appendChild(document.createElement('h2')); title.className = 'rk-group'; title.id = id; title.textContent = tx('discardTitle');
    const row = ask.appendChild(document.createElement('p')); row.className = 'rk-actions';
    const keep = row.appendChild(document.createElement('button')); keep.type = 'button'; keep.className = 'rk-btn rk-btn--primary'; keep.textContent = tx('guardKeep');
    const drop = row.appendChild(document.createElement('button')); drop.type = 'button'; drop.className = 'rk-btn'; drop.dataset.status = 'error'; drop.textContent = tx('guardDiscard');
    keep.addEventListener('click', () => unask(true));
    drop.addEventListener('click', () => leaveThen(value));
    dialog.setAttribute('data-rk-asking', '');
    dialog.appendChild(ask);
    stepIn(ask, 1);
    keep.focus();
  }
  function unask(refocus) {
    if (!ask) return;
    ask.remove(); ask = null; dialog.removeAttribute('data-rk-asking');
    if (refocus) for (const c of dialog.children) stepIn(c, -1);
    if (refocus && before && before.isConnected) before.focus();
  }
  // A close request: ask when there is something to lose; while asking, it means "keep editing".
  function request(value) {
    if (leaving) { leaving.end(); return; }
    if (ask) { unask(true); return; }
    if (isDirty()) askFirst(value); else leaveThen(value);
  }
  const click = (e) => {
    if ('closedBy' in HTMLDialogElement.prototype || e.target !== dialog || dialog.getAttribute('closedby') === 'closerequest') return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) request('cancel');
  };
  const submit = (e) => {
    if (e.target.getAttribute('method') !== 'dialog' || e.defaultPrevented) return;
    e.preventDefault();
    const value = e.submitter ? e.submitter.value : '';
    if (value === 'cancel') request(value); else leaveThen(value);
  };
  const cancel = (e) => {
    // While it leaves, the browser's own close (one it does not let a page stop) keeps the answer too.
    if (leaving && !e.cancelable) { if (leaving.value !== undefined) dialog.returnValue = leaving.value; return; }
    if (!e.cancelable) { unask(false); return; }
    e.preventDefault(); request('cancel');
  };
  // Escape is taken on its keydown while there is something to lose: there it can always be stopped, where the
  // browser lets a page stop only one cancel event per user activation (a third Escape would close the sheet).
  const key = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !(ask || isDirty())) return;
    e.preventDefault(); request('cancel');
  };
  const closed = () => { unask(false); dropDrag(); if (vv) overKeyboard(); };
  if (!dialog.hasAttribute('closedby')) dialog.setAttribute('closedby', 'any');
  dialog.close = (value) => leaveThen(value);
  // The page behind stops scrolling while the sheet is open; the root keeps its scrollbar's room as padding
  // (--rk-scrollbar, measured here), so nothing shifts and the sheet still spans the viewport.
  const showModal = HTMLDialogElement.prototype.showModal;
  dialog.showModal = () => { if (leaving) { comeBack(); return; } docEl().style.setProperty('--rk-scrollbar', `${Math.max(0, innerWidth - docEl().clientWidth)}px`); showModal.call(dialog); if (vv) overKeyboard(); if (dialog.classList.contains('rk-sheet--side')) rise(partsOf(dialog)); };
  dialog.addEventListener('keydown', key);
  dialog.addEventListener('click', click);
  dialog.addEventListener('submit', submit);
  dialog.addEventListener('cancel', cancel);
  dialog.addEventListener('close', closed);
  dialog.addEventListener('touchstart', grab, { passive: true }); dialog.addEventListener('touchmove', draw, { passive: false });
  dialog.addEventListener('touchend', letGo); dialog.addEventListener('touchcancel', letGo);
  if (vv) { vv.addEventListener('resize', overKeyboard); vv.addEventListener('scroll', overKeyboard); }
  const api = {
    get asking() { return !!ask; },
    destroy() {
      unask(false); sheets.delete(dialog);
      dialog.removeEventListener('click', click); dialog.removeEventListener('submit', submit); dialog.removeEventListener('cancel', cancel); dialog.removeEventListener('close', closed);
      dialog.removeEventListener('keydown', key);
      dropDrag();
      dialog.removeEventListener('touchstart', grab); dialog.removeEventListener('touchmove', draw); dialog.removeEventListener('touchend', letGo); dialog.removeEventListener('touchcancel', letGo);
      if (vv) { vv.removeEventListener('resize', overKeyboard); vv.removeEventListener('scroll', overKeyboard); dialog.style.removeProperty('--_rk-keyboard'); }
      delete dialog.close; delete dialog.showModal;
    },
  };
  sheets.set(dialog, { opts: o, api });
  return api;
}

// inPlace(scope): choosing in place (docs/states.md). A control with data-rk-in="ID" opens the element with that id (a
// list, hidden until then) in the place of the group that holds the control (its closest [data-rk-group], else its
// parent): the group hides and the list shows, under a row "back · name" (.rk-in-back, made when the list has none;
// name is the control's data-rk-in-name, else the list's aria-label), and focus goes to the list's first control.
// That row, Escape and ← (outside a text field) go back one level: the list hides, the group shows, focus returns to
// the control that opened it. Levels may nest. Each step slides in like the next item of a place, back from the other
// side. Escape here goes back before it would close the sheet or panel around it.
// A tile that opens a level (an opener tile, docs/states.md) grows into it instead: its group stays where it is, inert,
// under the level (they share one place, .rk-levels), and the level starts on the tile's box; back, the tile starts on
// the level's box. The level's box is the height all the panel's tile levels share (the tallest one's, at most the
// place) with its top edge at the tile's, moved up only as far as the place's foot needs. A press in the place outside
// the level goes back, and the second press of a double click on the tile acts on nothing.
export function inPlace(scope) {
  const open = [];                                     // { control, group, list, tile }, innermost last
  let armed = false;                                   // a level was just opened by a press: its second press is held back
  // Resize and re-flow from one box to another (docs/motion.md, "Growing into a level"): el scales from the box `from`
  // to its own and its fill from `fill` to its own, above what it passes over; its content fades in over the last 45%.
  // Turned round, also for the third time, it takes the time of what is left of the whole way: a run counts by the part
  // of the way it had before it. Another tile's level has its whole way before it. The run before goes, or el would be
  // measured where that run has it.
  const growths = new WeakMap();                       // control → its last growth: { runs, left }, left the share of the way before it
  const wayLeft = ({ runs: [run], left }) => (run.playState === 'running' ? 1 - left * (1 - run.effect.getComputedTiming().progress) : 1);
  const grow = (control, el, from, fill) => {
    const last = growths.get(control), left = last ? wayLeft(last) : 1;
    if (last) last.runs.forEach((a) => a.cancel());
    const d = timeFor(ms('--rk-duration-moderate'), left), b = el.getBoundingClientRect();
    if (!d || !b.width || !b.height || !from.width) return;
    const own = getComputedStyle(el).backgroundColor, ease = css('--rk-ease-base');
    const run = el.animate([
      { transformOrigin: '0 0', transform: `translate(${from.left - b.left}px, ${from.top - b.top}px) scale(${from.width / b.width}, ${from.height / b.height})`, backgroundColor: fill, zIndex: 2 },
      { transformOrigin: '0 0', transform: 'none', backgroundColor: own, zIndex: 2 },
    ], { duration: d, easing: ease });
    const contents = [...el.children].map((c) => c.animate([{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1 }], { duration: d, easing: 'linear' }));
    growths.set(control, { runs: [run, ...contents], left });
  };
  const box = (el) => [el.getBoundingClientRect(), getComputedStyle(el).backgroundColor];
  const focusIn = (el) => { const f = el.querySelector('[aria-selected="true"], [aria-checked="true"], :checked, a[href], button:not(.rk-in-back), input, select, [tabindex]:not([tabindex="-1"])') || el.querySelector('.rk-in-back'); if (f) f.focus(); };
  // The list a control opens, with its back row made.
  function levelOf(control) {
    const list = document.getElementById(control.dataset.rkIn);
    if (!list || list.querySelector(':scope > .rk-in-back')) return list;
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'rk-in-back';
    back.append(icon('chevron-left'), tx('inBack', control.dataset.rkInName || list.getAttribute('aria-label') || control.textContent.replace(/\s+/g, ' ').trim()));
    list.prepend(back);
    return list;
  }
  // A level's height as its content makes it, measured unseen.
  const natural = (list) => {
    const was = [list.hidden, list.style.height];
    list.hidden = false; list.style.height = 'auto'; list.style.visibility = 'hidden';
    const h = list.offsetHeight;
    list.hidden = was[0]; list.style.height = was[1]; list.style.visibility = '';
    return h;
  };
  // The part of the place that shows: a panel that scrolls shows less than the place holds.
  function visibleRoom(place) {
    const own = place.getBoundingClientRect();
    let view = { top: 0, bottom: innerHeight };
    for (let p = place.parentElement; p; p = p.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
      view = p.getBoundingClientRect();
      break;
    }
    return { own: own.top, top: Math.max(own.top, view.top), bottom: Math.min(own.bottom, view.bottom) };
  }
  // A tile's level: the tallest level's height of the panel among its tiles that show, at most the room that shows; its
  // top edge at the tile's, moved up only as far as it needs to end at the room's foot.
  function placeLevel(list, tile) {
    const room = visibleRoom(list.parentElement), at = tile.getBoundingClientRect();
    const tiles = [...scope.querySelectorAll('.rk-tile[data-rk-in]')].filter((t) => t.getClientRects().length);
    const levels = tiles.map(levelOf).filter((l) => l && l.parentElement === list.parentElement);
    const height = Math.min(room.bottom - room.top, Math.max(...levels.map(natural)));
    const top = Math.max(room.top, Math.min(at.top, room.bottom - height));
    list.style.setProperty('--_rk-level-h', `${height}px`);
    list.style.setProperty('--_rk-level-top', `${top - room.own}px`);
  }
  function go(control) {
    const list = levelOf(control);
    if (!list) return;
    const group = control.closest('[data-rk-group]') || control.parentElement;
    const tile = control.matches('.rk-tile'), from = tile && box(control);
    if (tile) placeLevel(list, control);
    open.push({ control, group, list, tile });
    armed = tile;
    if (tile) group.inert = true; else group.hidden = true;
    list.hidden = false;
    if (tile) grow(control, list, ...from); else stepIn(list, 1);
    focusIn(list);
  }
  function out() {
    const top = open.pop();
    if (!top) return false;
    const from = top.tile && box(top.list);
    top.list.hidden = true;
    if (top.tile) { top.group.inert = false; grow(top.control, top.control, ...from); } else { top.group.hidden = false; stepIn(top.group, -1); }
    if (top.control.isConnected) top.control.focus();
    return true;
  }
  // Capturing, before the controls of a level hear it: a press in the place outside a tile's level (which the level does
  // not cover and inert content does not take) goes back, and nothing acts on the second press of a double click.
  const guard = (e) => {
    if (e.detail < 2) armed = false;
    const top = open[open.length - 1];
    if (!top || !top.tile) return;
    const outside = e.type === 'click' && top.list.parentElement.contains(e.target) && !top.list.contains(e.target);
    if (!armed && !outside) return;
    e.preventDefault(); e.stopPropagation();
    if (outside) out();
  };
  const click = (e) => {
    const t = e.target.closest && e.target.closest('[data-rk-in], .rk-in-back');
    if (!t || !scope.contains(t)) return;
    if (t.matches('.rk-in-back')) { if (open.length && open[open.length - 1].list.contains(t)) out(); return; }
    e.preventDefault(); go(t);
  };
  const key = (e) => {
    if (!open.length || e.defaultPrevented || e.isComposing || isEditable(e.target)) return;
    const top = open[open.length - 1];
    if (!top.list.contains(e.target)) return;
    if (e.key === 'Escape' || (e.key === 'ArrowLeft' && !e.target.closest('[role=slider], input[type=range], [role=tree], [role=tablist], .rk-fold[aria-expanded=true], .rk-code > pre'))) { e.preventDefault(); e.stopPropagation(); out(); }
  };
  scope.addEventListener('click', click);
  scope.addEventListener('keydown', key);
  const guarded = ['mousedown', 'click'];
  for (const type of guarded) scope.addEventListener(type, guard, true);
  return {
    get depth() { return open.length; },
    back: out,
    reset() { while (open.length) out(); },
    destroy() {
      scope.removeEventListener('click', click); scope.removeEventListener('keydown', key);
      for (const type of guarded) scope.removeEventListener(type, guard, true);
    },
  };
}

// Data states ------------------------------------------------------------------------------------------------------
// busy(region, work): the region is aria-busy while work (a promise or a function returning one) runs. The line shows
// only after busy-delay (CSS), and once shown stays at least busy-min, so an answer never makes it flash. Resolves or
// rejects with the work.
export async function busy(region, work) {
  const t0 = performance.now();
  region.setAttribute('aria-busy', 'true');
  try {
    return await (typeof work === 'function' ? work() : work);
  } finally {
    const shows = lineShows(region, '::before'), shown = Math.max(0, performance.now() - t0 - ms('--rk-duration-busy-delay'));
    if (shows) await new Promise((r) => setTimeout(r, Math.max(0, ms('--rk-duration-busy-min') - shown)));
    region.removeAttribute('aria-busy');
    if (shows) lineGoes(region);
  }
}
// Whether the busy line is drawn, read from the picture: a frame can show it a moment before the clock passes busy-delay.
function lineShows(el, part) {
  const line = getComputedStyle(el, part);
  return el.getClientRects().length > 0 && line.content !== 'none' && line.visibility === 'visible';
}
// The busy line fades out as it faded in: it stays drawn for duration-short after the work.
function lineGoes(el) {
  const d = ms('--rk-duration-short');
  if (!d) return;
  el.setAttribute('data-rk-phase', 'done');
  setTimeout(() => { if (el.getAttribute('data-rk-phase') === 'done') el.removeAttribute('data-rk-phase'); }, d);
}
// pending(button, work, { label }): the button says what it is doing ("saving…") at the same width, refuses further
// clicks, and runs the line under it after busy-delay. Label: the option, data-rk-pending-label, or its text plus "…".
// The line starts to go with the label, and no busy-min holds it: the label coming back says the end.
export async function pending(button, work, { label } = {}) {
  if (button.hasAttribute('data-rk-pending')) return undefined;
  const nodes = [...button.childNodes], width = button.offsetWidth;
  const block = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  button.style.minWidth = `${width}px`;
  button.textContent = label || button.dataset.rkPendingLabel || `${button.textContent.trim()}…`;
  button.setAttribute('aria-disabled', 'true');
  button.setAttribute('data-rk-pending', '');
  button.addEventListener('click', block, true);
  try {
    return await (typeof work === 'function' ? work() : work);
  } finally {
    const shows = lineShows(button, '::after');
    button.removeEventListener('click', block, true);
    button.replaceChildren(...nodes);
    button.removeAttribute('data-rk-pending');
    if (shows) lineGoes(button);
    button.removeAttribute('aria-disabled');
    button.style.minWidth = '';
  }
}

// Floating surfaces -------------------------------------------------------------------------------------------------
// place(el, anchor, { align }): puts a fixed floating surface next to its control, by one rule (docs/states.md, the same
// in rekta-core): space-xs from the control, space-m from the window's edges (the stylesheet's width limit). Below when
// it fits there; else above when it fits there; else on the side with more room, kept inside the window, where it may
// cover the control and its content scrolls. Aligned to the control's leading edge, or with align 'center' (the
// default for a control marked data-rk-align="center") to its centre; either way inside the window. data-rk-side says
// which side it took.
export function place(el, anchor, { align = anchor.getAttribute('data-rk-align') === 'center' ? 'center' : 'start' } = {}) {
  const a = anchor.getBoundingClientRect(), gap = px('--rk-space-xs'), edge = px('--rk-space-m');
  el.style.left = '0px'; el.style.top = '0px'; el.style.right = 'auto'; el.style.bottom = 'auto';   /* over a stylesheet's own placement */
  el.style.maxHeight = '';
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  if (el.offsetHeight > vh - 2 * edge) el.style.maxHeight = `${Math.max(0, vh - 2 * edge)}px`;
  const w = el.offsetWidth, h = el.offsetHeight;
  const below = vh - a.bottom - gap - edge, above = a.top - gap - edge;
  const side = h <= below ? 'below' : h <= above ? 'above' : below >= above ? 'below' : 'above';
  const top = side === 'below' ? a.bottom + gap : a.top - gap - h;
  // From the control's leading edge; one too near the trailing edge for that opens from its trailing edge instead.
  const left = align === 'center' ? a.left + a.width / 2 - w / 2 : a.left + w <= vw - edge ? a.left : Math.min(a.right, vw - edge) - w;
  el.style.left = `${Math.round(Math.max(edge, Math.min(left, vw - edge - w)))}px`;
  el.style.top = `${Math.round(Math.max(edge, Math.min(top, vh - edge - h)))}px`;
  el.dataset.rkSide = side;
}
const canPopover = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;
function openFloat(el) { if (canPopover) { if (!el.matches(':popover-open')) el.showPopover(); } else { el.hidden = false; el.setAttribute('data-rk-open', ''); } }
function closeFloat(el) { if (canPopover) { if (el.matches(':popover-open')) el.hidePopover(); } else { el.hidden = true; el.removeAttribute('data-rk-open'); } }
const isOpen = (el) => (canPopover ? el.matches(':popover-open') : !el.hidden);

// menu(trigger, el, { onSelect }): a menu button. el is a .rk-float of .rk-menu-item buttons (role menuitem,
// menuitemcheckbox or menuitemradio), opened by a click, Enter, Space or ↓ (↑ from the end). In the menu: ↑ ↓ wrap,
// Home End, letters jump (typeAhead); Enter or Space chooses; Escape, Tab or a click outside
// closes and focus returns to the trigger after a choice or Escape. A checkbox item toggles and leaves the menu open,
// so several can be ticked in a row. With summary ("status"), the trigger says what is ticked: "status: failed, done",
// or "status: any" when nothing is (a filter button). align goes to place(): by default the trigger's data-rk-align.
// A second level stands in place of the list (docs/states.md): an item with aria-haspopup="menu" and aria-controls
// names a .rk-menu-level (role menu, hidden) inside the menu; → Enter or Space opens it under a "back" row with its
// name, the surface keeping its width and place; ← or Escape goes back one level, focus to the item that opened it.
export function menu(trigger, el, { onSelect, summary = null, align } = {}) {
  el.id = el.id || `rk-menu-${Math.random().toString(36).slice(2, 8)}`;
  el.setAttribute('role', 'menu');
  if (canPopover) el.setAttribute('popover', 'auto'); else el.hidden = true;
  el.classList.add('rk-float');
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-controls', el.id);
  trigger.setAttribute('aria-expanded', 'false');
  const items = () => [...el.querySelectorAll('.rk-menu-item')].filter((i) => i.getClientRects().length);
  const focusItem = (i) => { const list = items(); if (list.length) list[(i + list.length) % list.length].focus(); };
  const find = typeAhead();
  function summarize() {
    if (!summary) return;
    const on = [...el.querySelectorAll('[aria-checked="true"]')].map((i) => i.textContent.trim());
    trigger.textContent = tx('chosen', summary, on.length ? on.join(', ') : tx('any'));
  }
  summarize();
  // With popovers the trigger is the menu's invoker: the browser toggles it on click and a click on the trigger
  // never counts as a click outside. Placement and focus follow the toggle.
  let first = 0;
  if (canPopover && 'popoverTargetElement' in trigger) trigger.popoverTargetElement = el;
  const levelOf = (item) => { const id = item && item.getAttribute('aria-haspopup') === 'menu' && item.getAttribute('aria-controls'); const l = id && document.getElementById(id); return l && el.contains(l) ? l : null; };
  const openLevels = () => [...el.querySelectorAll('.rk-menu-level:not([hidden])')];
  // The level in sight: its rows stand in place of the list, under a back row with the level's name. The surface
  // keeps its width and place (moved back inside the window only when the level does not fit there); the rows step in sideways.
  function enter(item) {
    const level = levelOf(item);
    if (!level || item.getAttribute('aria-disabled') === 'true') return false;
    let back = level.querySelector(':scope > .rk-menu-back');
    if (!back) {
      back = level.insertBefore(document.createElement('button'), level.firstChild);
      back.type = 'button'; back.className = 'rk-menu-item rk-menu-back'; back.setAttribute('role', 'menuitem');
      back.textContent = level.getAttribute('aria-label') || item.textContent.trim();
      back.setAttribute('aria-label', `${tx('back')}: ${back.textContent}`);
    }
    el.style.minWidth = `${el.offsetWidth}px`;
    level.hidden = false;
    item.setAttribute('aria-expanded', 'true');
    reflow();
    stepIn(level, 1);
    const rows = items();
    (rows[rows.indexOf(back) + 1] || back).focus();
    return true;
  }
  function out() {
    const level = openLevels().pop();
    if (!level) return false;
    const item = el.querySelector(`[aria-controls="${CSS.escape(level.id)}"]`);
    level.hidden = true;
    if (item) { item.setAttribute('aria-expanded', 'false'); item.focus(); }
    if (!openLevels().length) el.style.minWidth = '';
    reflow();
    for (const row of (openLevels().pop() || el).children) stepIn(row, -1);
    return true;
  }
  const reset = () => { openLevels().forEach((l) => { l.hidden = true; }); el.querySelectorAll('[aria-haspopup="menu"][aria-expanded]').forEach((i) => i.setAttribute('aria-expanded', 'false')); el.style.minWidth = ''; };
  const shown = () => { place(el, trigger, { align }); trigger.setAttribute('aria-expanded', 'true'); focusItem(first); first = 0; };
  function open(at = 0) {
    if (isOpen(el)) { focusItem(at); return; }
    first = at;
    openFloat(el);
    if (!canPopover) shown();
  }
  function close(refocus = true) {
    if (!isOpen(el)) return;
    closeFloat(el);
    reset();
    trigger.setAttribute('aria-expanded', 'false');
    if (refocus) trigger.focus();
  }
  const toggle = (e) => { if (e.newState === 'open') shown(); else { trigger.setAttribute('aria-expanded', 'false'); reset(); } };
  const click = (e) => {
    if (canPopover && trigger.popoverTargetElement === el) return;                    // the browser toggles
    e.preventDefault(); if (isOpen(el)) close(); else open(0);
  };
  const triggerKey = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(e.key === 'ArrowUp' ? -1 : 0); }
  };
  const key = (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); focusItem(i + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusItem(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); focusItem(0); }
    else if (e.key === 'End') { e.preventDefault(); focusItem(-1); }
    else if (e.key === 'ArrowRight' && levelOf(list[i])) { e.preventDefault(); enter(list[i]); }
    else if (e.key === 'ArrowLeft' && openLevels().length) { e.preventDefault(); out(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (!out()) close(); }
    else if (e.key === 'Tab') close(false);
    else { const hit = find(e, list, list[i]); if (hit) { e.preventDefault(); hit.focus(); } }
  };
  const choose = (e) => {
    const item = e.target.closest('.rk-menu-item');
    if (!item || item.getAttribute('aria-disabled') === 'true') { if (item) e.preventDefault(); return; }
    if (item.classList.contains('rk-menu-back')) { out(); return; }
    if (enter(item)) return;
    const checkbox = item.getAttribute('role') === 'menuitemcheckbox';
    if (checkbox) item.setAttribute('aria-checked', String(item.getAttribute('aria-checked') !== 'true'));
    if (item.getAttribute('role') === 'menuitemradio') el.querySelectorAll('[role=menuitemradio]').forEach((r) => r.setAttribute('aria-checked', String(r === item)));
    summarize();
    if (!checkbox) close(); else if (!canPopover || el.matches(':popover-open')) place(el, trigger, { align });
    if (onSelect) onSelect(item);
  };
  const outside = (e) => { if (!canPopover && isOpen(el) && !el.contains(e.target) && !trigger.contains(e.target)) close(false); };
  function reflow() { if (isOpen(el)) place(el, trigger, { align }); }
  trigger.addEventListener('click', click);
  trigger.addEventListener('keydown', triggerKey);
  el.addEventListener('keydown', key);
  el.addEventListener('click', choose);
  el.addEventListener('toggle', toggle);
  document.addEventListener('pointerdown', outside, true);
  addEventListener('resize', reflow);
  addEventListener('scroll', reflow, true);
  return {
    open, close,
    // Set the checkbox items from outside (a filter restored from the address); the trigger follows.
    set(checked) { el.querySelectorAll('[role=menuitemcheckbox]').forEach((i) => i.setAttribute('aria-checked', String(checked(i)))); summarize(); },
    destroy() {
      trigger.removeEventListener('click', click); trigger.removeEventListener('keydown', triggerKey);
      el.removeEventListener('keydown', key); el.removeEventListener('click', choose); el.removeEventListener('toggle', toggle);
      document.removeEventListener('pointerdown', outside, true); removeEventListener('resize', reflow); removeEventListener('scroll', reflow, true);
    },
  };
}

// Selection ----------------------------------------------------------------------------------------------------------
// select(el, { items, onShow, onChange, appbar }): selection by a press over the items of a list (li) or a table
// body (tr).
// A click selects an item and shows it (onShow), the way a file list does. Ctrl/Cmd+click adds or removes an item and
// starts the selection mode: then every click adds or removes, until the selection is empty or Escape ends it.
// Shift+click selects the range from the last item. Keys: ↑ ↓ (← → in a grid) Home End move the focus, and letters
// jump (typeAhead: an item's aria-label, a row's th, else its text); Space and Enter act as a click, Ctrl/Cmd+Space as
// a Ctrl+click; Ctrl/Cmd+A selects all. A selected item takes the accent fill
// and a checkmark; it nudges where it is pressed (data-rk-press). Items a filter hides drop out. With an appbar, the
// bar carries the selection in the mode (data-rk-selecting, .rk-ab-count, [data-rk-clear]).
const selecting = new WeakMap();                                       // app bar → the selections in their mode
function selectionMode(appbar, owner, mode, n) {
  const modes = selecting.get(appbar) || new Set();
  selecting.set(appbar, modes);
  if (mode) modes.add(owner); else modes.delete(owner);
  const was = appbar.hasAttribute('data-rk-selecting');
  appbar.toggleAttribute('data-rk-selecting', modes.size > 0);
  if (was && !modes.size) { appbar.setAttribute('data-rk-unselecting', ''); setTimeout(() => appbar.removeAttribute('data-rk-unselecting'), ms('--rk-duration-moderate') + 20); }
  const c = appbar.querySelector('.rk-ab-count');
  if (c && (mode || !modes.size)) c.textContent = tx('selected', n);
  return modes.size > 0;
}
export function select(el, { items = ':scope > li, :scope > tr', onShow = null, onChange = null, appbar = null } = {}) {
  const list = () => [...el.querySelectorAll(items)];
  const visible = () => list().filter((i) => !i.hidden);
  const chosen = () => list().filter((i) => i.getAttribute('aria-selected') === 'true');
  const isTable = el.tagName === 'TBODY';
  const host = isTable ? el.closest('table') : el;
  let mode = false, anchor = null;
  const find = typeAhead(), nameOf = (i) => i.getAttribute('aria-label') || (i.querySelector(':scope > th') || i).textContent;
  host.setAttribute('role', isTable ? 'grid' : 'listbox');
  host.setAttribute('aria-multiselectable', 'true');
  el.setAttribute('data-rk-select', '');
  function prepare() {
    const all = list();
    for (const i of all) {
      if (!isTable) i.setAttribute('role', 'option');
      if (!i.hasAttribute('aria-selected')) i.setAttribute('aria-selected', 'false');
      i.setAttribute('data-rk-press', '');
      if (i.hidden && i.getAttribute('aria-selected') === 'true') i.setAttribute('aria-selected', 'false');
    }
    const focusable = all.filter((i) => !i.hidden);
    if (!focusable.some((i) => i.tabIndex === 0)) { const first = chosen().find((i) => !i.hidden) || focusable[0]; if (first) first.tabIndex = 0; }
    for (const i of all) if (i.tabIndex !== 0 || i.hidden) i.tabIndex = -1;
  }
  function roving(item) { for (const i of list()) i.tabIndex = i === item ? 0 : -1; }
  function sync() {
    const n = chosen().length;
    if (!n) mode = false;
    el.toggleAttribute('data-rk-selecting', mode);
    if (appbar) {
      selectionMode(appbar, el, mode, n);
      if (!mode && appbar.contains(document.activeElement)) { const t = chosen()[0] || visible()[0]; if (t) t.focus(); }
    }
    if (onChange) onChange(chosen(), { mode });
    el.dispatchEvent(new CustomEvent('rk:selectionchange', { bubbles: true, detail: { count: n, mode, items: chosen() } }));
  }
  const set = (i, on) => i.setAttribute('aria-selected', String(on));
  // only(item): a plain choice. The item alone is selected and shown.
  function only(item, { show = true } = {}) {
    mode = false;
    for (const i of list()) set(i, i === item);
    if (item) { anchor = item; roving(item); }
    sync();
    if (show && item && onShow) onShow(item);
  }
  function toggle(item) {
    if (!mode) { mode = true; }
    set(item, item.getAttribute('aria-selected') !== 'true');
    anchor = item; roving(item);
    sync();
  }
  function range(item, add) {
    const vis = visible(), a = anchor && vis.includes(anchor) ? anchor : vis[0];
    const [x, y] = [vis.indexOf(a), vis.indexOf(item)].sort((m, n) => m - n);
    if (!add) for (const i of list()) set(i, false);
    vis.slice(x, y + 1).forEach((i) => set(i, true));
    mode = chosen().length > 1;
    roving(item);
    sync();
  }
  function act(item, { add = false, extend = false } = {}) {
    if (extend) range(item, add);
    else if (add || mode) toggle(item);
    else only(item);
  }
  const click = (e) => {
    const item = e.target.closest(items.replace(/:scope > /g, ''));
    if (!item || item.parentElement !== el || e.button !== 0) return;
    const inner = e.target.closest(CONTROL);
    if (inner && item.contains(inner)) return;                        // a control inside the item acts on its own
    if (e.target.closest('a[href]')) e.preventDefault();               // the item's title link: the click selects
    e.stopPropagation();
    act(item, { add: e.ctrlKey || e.metaKey, extend: e.shiftKey });
    item.focus({ preventScroll: true });
  };
  const key = (e) => {
    const item = e.target.closest && e.target.closest(items.replace(/:scope > /g, ''));
    if (!item || item.parentElement !== el || e.altKey) return;
    if (isEditable(e.target) || (e.target !== item && e.target.closest(CONTROL))) return;
    const vis = visible(), i = vis.indexOf(item);
    const cols = !isTable && getComputedStyle(el).display === 'grid' ? getComputedStyle(el).gridTemplateColumns.split(' ').length : 1;
    const to = { ArrowDown: i + cols, ArrowUp: i - cols, ArrowRight: cols > 1 ? i + 1 : undefined, ArrowLeft: cols > 1 ? i - 1 : undefined, Home: 0, End: vis.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      const next = vis[Math.max(0, Math.min(vis.length - 1, to))];
      if (e.shiftKey) range(next, mode); else roving(next);
      next.focus();
      return;
    }
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); act(item, { add: e.ctrlKey || e.metaKey, extend: e.shiftKey }); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); mode = true; for (const v of vis) set(v, true); sync(); return; }
    if (e.target !== item) return;
    const hit = find(e, vis, item, nameOf);
    if (hit) { e.preventDefault(); roving(hit); hit.focus(); }
  };
  const offEsc = keys.on(20, (e) => {
    if (e.key !== 'Escape' || !mode || isEditable(e.target)) return false;
    if (!el.contains(e.target) && !(appbar && appbar.contains(e.target))) return false;
    clear(); return true;
  });
  function clear() { for (const i of list()) set(i, false); mode = false; sync(); }
  const clearClick = (e) => { if (e.target.closest('[data-rk-clear]')) clear(); };
  el.addEventListener('click', click);
  el.addEventListener('keydown', key);
  if (appbar) appbar.addEventListener('click', clearClick);
  prepare();
  sync();
  return {
    selected: chosen, only, toggle, clear,
    selectAll() { mode = true; for (const v of visible()) set(v, true); sync(); },
    get mode() { return mode; },
    refresh() { prepare(); sync(); },
    destroy() {
      el.removeEventListener('click', click); el.removeEventListener('keydown', key); offEsc();
      if (appbar) { appbar.removeEventListener('click', clearClick); selectionMode(appbar, el, false, 0); }
    },
  };
}

// Table ------------------------------------------------------------------------------------------------------------
// table(el, { onSort, select, onShow, onSelect, appbar }): a .rk-table. A sort button in a head cell sorts by its
// column, ascending then descending, with the rows moving to their new places (FLIP); onSort takes over for data
// sorted elsewhere. With select (or a .rk-check cell in its rows), rows are selected as in select(). Cells
// get data-label from their head for the stacked layout of a narrow place.
export function table(el, { onSort, select: selectable = null, onShow = null, onSelect = null, appbar = null, columns = null, edit = null } = {}) {
  const head = () => (el.tHead ? [...el.tHead.rows[0].cells] : []);
  const rows = () => (el.tBodies[0] ? [...el.tBodies[0].rows] : []);
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  function label() {
    const names = head().map((th) => th.textContent.trim());
    for (const r of rows()) [...r.cells].forEach((c, i) => { if (!c.hasAttribute('data-label') && !c.classList.contains('rk-check') && names[i]) c.dataset.label = names[i]; });
  }
  const value = (cell) => (cell ? (cell.dataset.sort !== undefined ? cell.dataset.sort : cell.textContent.trim()) : '');
  function sortRows(column, dir) {
    const list = rows(), body = el.tBodies[0];
    const before = list.length <= 200 ? new Map(list.map((r) => [r, r.getBoundingClientRect().top])) : null;
    const sign = dir === 'descending' ? -1 : 1;
    list.sort((a, b) => {
      const x = value(a.cells[column]), y = value(b.cells[column]), nx = Number(x), ny = Number(y);
      return sign * (x !== '' && y !== '' && Number.isFinite(nx) && Number.isFinite(ny) ? nx - ny : collator.compare(x, y));
    }).forEach((r) => body.appendChild(r));
    const d = ms('--rk-duration-moderate');
    if (before && d) for (const r of list) {
      const dy = before.get(r) - r.getBoundingClientRect().top;
      if (dy) r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: d, easing: css('--rk-ease-base') });
    }
  }
  function sort(th, dir) {
    for (const h of head()) if (h !== th && h.hasAttribute('aria-sort')) h.setAttribute('aria-sort', 'none');
    th.setAttribute('aria-sort', dir);
    if (onSort) onSort({ column: th.cellIndex, dir, th }); else sortRows(th.cellIndex, dir);
  }
  const click = (e) => {
    const sorter = e.target.closest('.rk-sort');
    if (sorter) { const th = sorter.closest('th'); sort(th, th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending'); }
  };
  el.addEventListener('click', click);
  label();
  const wantSelect = selectable !== null ? selectable : !!el.querySelector('tbody .rk-check');
  const sel = wantSelect && el.tBodies[0] ? select(el.tBodies[0], { items: ':scope > tr', onShow, onChange: onSelect, appbar }) : null;

  // Columns: a handle on each head cell's trailing edge drags its width (← → by space-m, Shift: four times; a double
  // click resets); hide(i) and show(i) take a column out and back. Both are remembered under columns.key.
  const cols = columns ? (columns === true ? {} : columns) : null;
  const saved = { w: {}, hidden: [] };
  const store = { get() { try { return cols && cols.key ? JSON.parse(localStorage.getItem(cols.key) || 'null') : null; } catch { return null; } }, set() { try { if (cols && cols.key) localStorage.setItem(cols.key, JSON.stringify(saved)); } catch { /* this visit only */ } } };
  const cells = (i) => [head()[i], ...rows().map((r) => r.cells[i])].filter(Boolean);
  function fix() {
    if (el.style.tableLayout === 'fixed') return;
    head().forEach((th) => { if (!th.hidden && !th.style.width) th.style.width = `${th.offsetWidth}px`; });
    el.style.tableLayout = 'fixed';
  }
  function setWidth(i, w, remember = true) {
    const th = head()[i];
    fix();
    th.style.width = `${Math.round(Math.max(48, w))}px`;
    const h = th.querySelector('.rk-col-handle');
    if (h) h.setAttribute('aria-valuenow', String(Math.round(th.offsetWidth)));
    if (remember) { saved.w[i] = th.offsetWidth; store.set(); }
  }
  function resetWidth(i) {
    const before = head().map((th) => th.offsetWidth);
    delete saved.w[i]; store.set();
    if (!Object.keys(saved.w).length) { el.style.tableLayout = ''; head().forEach((th) => { th.style.width = ''; }); } else head()[i].style.width = '';
    const d = ms('--rk-duration-short');
    if (d) head().forEach((th, k) => { const w = th.offsetWidth; if (Math.abs(w - before[k]) > 1) th.animate([{ width: `${before[k]}px` }, { width: `${w}px` }], { duration: d, easing: css('--rk-ease-base') }); });
  }
  function hideCol(i, hidden = true) {
    cells(i).forEach((c) => { c.hidden = hidden; });
    saved.hidden = hidden ? [...new Set([...saved.hidden, i])] : saved.hidden.filter((x) => x !== i);
    store.set();
  }
  let resizing = null;
  const colDown = (e) => {
    const h = e.target.closest('.rk-col-handle');
    if (!h || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const th = h.closest('th');
    resizing = { i: th.cellIndex, x: e.clientX, w: th.offsetWidth, h };
    h.setPointerCapture(e.pointerId); h.setAttribute('data-rk-dragging', '');
  };
  const colMove = (e) => { if (resizing) setWidth(resizing.i, resizing.w + (e.clientX - resizing.x) * (getComputedStyle(el).direction === 'rtl' ? -1 : 1), false); };
  const colUp = () => { if (!resizing) return; saved.w[resizing.i] = head()[resizing.i].offsetWidth; store.set(); resizing.h.removeAttribute('data-rk-dragging'); resizing = null; };
  const colKey = (e) => {
    const h = e.target.closest('.rk-col-handle');
    if (!h) return;
    const i = h.closest('th').cellIndex, step = (num('--rk-space-m') || 16) * (e.shiftKey ? 4 : 1), w = head()[i].offsetWidth;
    if (e.key === 'ArrowRight') setWidth(i, w + step); else if (e.key === 'ArrowLeft') setWidth(i, w - step);
    else if (e.key === 'Home') setWidth(i, 48); else return;
    e.preventDefault();
  };
  const colDbl = (e) => { const h = e.target.closest('.rk-col-handle'); if (h) resetWidth(h.closest('th').cellIndex); };
  if (cols) {
    head().forEach((th) => {
      if (th.classList.contains('rk-check') || th.querySelector('.rk-col-handle')) return;
      const h = document.createElement('span');
      h.className = 'rk-col-handle'; h.tabIndex = 0;
      h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', 'vertical');
      h.setAttribute('aria-label', tx('columnWidth', th.textContent.trim()));
      th.appendChild(h);
    });
    const was = store.get();
    if (was) { Object.entries(was.w || {}).forEach(([i, w]) => setWidth(+i, w)); (was.hidden || []).forEach((i) => hideCol(+i)); }
    el.addEventListener('pointerdown', colDown); el.addEventListener('pointermove', colMove);
    el.addEventListener('pointerup', colUp); el.addEventListener('pointercancel', colUp);
    el.addEventListener('keydown', colKey); el.addEventListener('dblclick', colDbl);
  }

  // Editing: a cell with data-rk-edit edits in place on a double click, or F2 on its row (the row's first such cell).
  // Enter or Tab keeps the value (Tab goes on to the next editable cell, Shift+Tab back), Escape puts the old one
  // back. edit.onCommit(row, cell, value, old) may return a promise: the cell waits, and a refusal says why below it
  // and keeps the field open.
  let editing = null;
  function startEdit(td) {
    if (!edit || !td || editing) return;
    const old = td.dataset.value !== undefined ? td.dataset.value : td.textContent.trim();
    const input = document.createElement('input');
    input.className = 'rk-input rk-cell-input'; input.value = old;
    input.setAttribute('aria-label', `${td.dataset.label || head()[td.cellIndex].textContent.trim()}, ${td.parentElement.querySelector('th') ? td.parentElement.querySelector('th').textContent.trim() : ''}`);
    editing = { td, old, input };
    td.setAttribute('data-rk-editing', '');
    td.replaceChildren(input);
    input.focus(); input.select();
    const onKey = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(old, true); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        const list = [...td.parentElement.querySelectorAll('td[data-rk-edit]')], next = list[list.indexOf(td) + (e.shiftKey ? -1 : 1)];
        commit().then((ok) => { if (ok && next) startEdit(next); });
      }
    };
    input.addEventListener('keydown', onKey);
    input.addEventListener('blur', () => { if (editing && editing.input === input && !td.hasAttribute('aria-busy')) commit(); });
  }
  async function commit() {
    if (!editing) return false;
    const { td, old, input } = editing, value = input.value.trim();
    if (value === old) { finish(old); return true; }
    td.setAttribute('aria-busy', 'true'); input.readOnly = true;
    const said = td.querySelector('.rk-cell-error'); if (said) said.remove();
    try {
      await (edit.onCommit ? edit.onCommit(td.parentElement, td, value, old) : null);
      finish(value);
      return true;
    } catch (err) {
      td.removeAttribute('aria-busy'); input.readOnly = false;
      td.dataset.status = 'error'; input.setAttribute('aria-invalid', 'true');
      const msg = document.createElement('span');
      msg.className = 'rk-cell-error'; msg.id = uid('rk-cell-error'); msg.textContent = (err && err.message) || tx('cellRefused');
      td.appendChild(msg); input.setAttribute('aria-describedby', msg.id);
      input.focus();
      return false;
    }
  }
  function finish(value, cancelled = false) {
    if (!editing) return;
    const { td } = editing;
    editing = null;
    td.removeAttribute('data-rk-editing'); td.removeAttribute('aria-busy'); delete td.dataset.status;
    td.textContent = value; if (td.dataset.value !== undefined) td.dataset.value = value;
    const row = td.parentElement;
    if (row.tabIndex >= 0 || row.hasAttribute('tabindex')) row.focus({ preventScroll: true });
    if (!cancelled) el.dispatchEvent(new CustomEvent('rk:edit', { bubbles: true, detail: { row, cell: td, value } }));
  }
  const editDbl = (e) => { const td = e.target.closest('td[data-rk-edit]'); if (td && el.contains(td) && !e.target.closest('input')) startEdit(td); };
  const editKey = (e) => { if (e.key === 'F2' && e.target.matches('tr')) { e.preventDefault(); startEdit(e.target.querySelector('td[data-rk-edit]')); } };
  if (edit) { el.addEventListener('dblclick', editDbl); el.addEventListener('keydown', editKey); }

  return {
    selected: () => (sel ? sel.selected() : []),
    only: (row, o) => sel && sel.only(row, o),
    clear: () => sel && sel.clear(),
    selectAll: () => sel && sel.selectAll(),
    get mode() { return sel ? sel.mode : false; },
    sort: (column, dir = 'ascending') => sort(head()[column], dir),
    hide: (i) => hideCol(i, true), show: (i) => hideCol(i, false),
    hidden: () => [...saved.hidden],
    width: (i, w) => (w === undefined ? resetWidth(i) : setWidth(i, w)),
    edit: (cell) => startEdit(cell),
    refresh() { label(); saved.hidden.forEach((i) => cells(i).forEach((c) => { c.hidden = true; })); if (sel) sel.refresh(); },
    destroy() {
      el.removeEventListener('click', click); if (sel) sel.destroy();
      el.removeEventListener('pointerdown', colDown); el.removeEventListener('pointermove', colMove); el.removeEventListener('pointerup', colUp);
      el.removeEventListener('pointercancel', colUp); el.removeEventListener('keydown', colKey); el.removeEventListener('dblclick', colDbl);
      el.removeEventListener('dblclick', editDbl); el.removeEventListener('keydown', editKey);
    },
  };
}

// Split ------------------------------------------------------------------------------------------------------------
// split(el, { key }): a .rk-split of .rk-split-list, .rk-split-handle and .rk-split-detail. Sideways both panes show;
// the handle drags the list's width (--rk-split-w), ← → move it by space-m (Shift: four times), Home End to the
// limits, a double click resets it; the width is remembered under key. Compact, one pane shows at a time:
// show('detail') goes to the detail, show('list') back to the list, as between places. sideways says which.
export function split(el, { key = null } = {}) {
  const list = el.querySelector(':scope > .rk-split-list'), detail = el.querySelector(':scope > .rk-split-detail');
  const handle = el.querySelector(':scope > .rk-split-handle');
  const isSideways = () => getComputedStyle(el).display === 'grid';
  let showing = 'list', was = null;
  const store = { get() { try { return key && parseFloat(localStorage.getItem(key)); } catch { return NaN; } }, set(v) { try { if (key) localStorage.setItem(key, String(v)); } catch { /* this visit only */ } } };
  function limits() { const min = px('--rk-pane-min') || 240; return [min, Math.max(min, el.clientWidth - min - 1)]; }
  function setWidth(px, remember = true) {
    const [min, max] = limits(), w = Math.round(Math.min(max, Math.max(min, px)));
    el.style.setProperty('--rk-split-w', `${w}px`);
    if (handle) { handle.setAttribute('aria-valuenow', String(w)); handle.setAttribute('aria-valuemin', String(Math.round(min))); handle.setAttribute('aria-valuemax', String(Math.round(max))); }
    if (remember) store.set(w);
  }
  function sync() {
    const now = isSideways();
    if (now === was) return;
    was = now;
    turn.finish();
    if (now) { list.hidden = false; detail.hidden = false; }
    else { list.hidden = showing !== 'list'; detail.hidden = showing !== 'detail'; }
  }
  // show(which, { focus }): compact, goes to that pane as to a place, and back to the list; sideways, nothing moves.
  let gen = 0;
  async function show(which, { focus = null, animate = true } = {}) {
    if (which === showing) return;
    showing = which;
    if (isSideways()) return;
    const from = which === 'detail' ? list : detail, to = which === 'detail' ? detail : list, back = which === 'list';
    const mine = ++gen;
    turn.finish();                                          /* a pane still leaving is hidden now, and called back from where it stood */
    if (!animate) { from.hidden = true; to.hidden = false; if (focus) focus.focus({ preventScroll: true }); return; }
    if (!from.hidden) await turn.leave(from, { back });
    if (mine === gen) await turn.enter(to, { back, focus, arriving: false });
  }
  // reveal(dir): sideways, the detail's new item slides in from its side, as a facet does.
  function reveal(dir = 1) {
    const d = ms('--rk-duration-moderate') * 0.75;
    if (d && isSideways()) detail.animate([{ transform: `translateX(${dir * num('--rk-slide-distance')}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: d, easing: css('--rk-ease-out') });
  }
  let drag = null;
  const down = (e) => { if (e.button > 0) return; drag = { x: e.clientX, w: list.getBoundingClientRect().width }; handle.setPointerCapture(e.pointerId); handle.setAttribute('data-rk-dragging', ''); e.preventDefault(); };
  const move = (e) => { if (drag) setWidth(drag.w + (e.clientX - drag.x), false); };
  const up = () => { if (!drag) return; drag = null; handle.removeAttribute('data-rk-dragging'); setWidth(list.getBoundingClientRect().width); };
  const keydown = (e) => {
    const [min, max] = limits(), w = list.getBoundingClientRect().width, step = num('--rk-space-m') * (e.shiftKey ? 4 : 1);
    const to = { ArrowLeft: w - step, ArrowRight: w + step, Home: min, End: max }[e.key];
    if (to === undefined) return;
    e.preventDefault(); setWidth(to);
  };
  const reset = () => { el.style.removeProperty('--rk-split-w'); if (key) try { localStorage.removeItem(key); } catch { /* ignore */ } setWidth(list.getBoundingClientRect().width, false); };
  if (handle) {
    handle.setAttribute('role', 'separator'); handle.setAttribute('aria-orientation', 'vertical');
    if (!handle.hasAttribute('tabindex')) handle.tabIndex = 0;
    if (list.id) handle.setAttribute('aria-controls', list.id);
    handle.addEventListener('pointerdown', down); handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
    handle.addEventListener('keydown', keydown); handle.addEventListener('dblclick', reset);
  }
  const ro = new ResizeObserver(() => { sync(); if (isSideways() && handle) setWidth(list.getBoundingClientRect().width, false); });
  ro.observe(el);
  const saved = store.get();
  if (saved) el.style.setProperty('--rk-split-w', `${saved}px`);
  sync();
  return {
    show, reveal,
    get sideways() { return isSideways(); },
    get showing() { return showing; },
    destroy() {
      ro.disconnect();
      if (handle) { handle.removeEventListener('pointerdown', down); handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); handle.removeEventListener('keydown', keydown); handle.removeEventListener('dblclick', reset); }
    },
  };
}

// How well a label matches what was typed: every typed word must start a word of the label or its keywords (3 when the
// label starts with the text, 2 otherwise), or the label must contain the text (1); 0 is no match.
const words = (t) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function matchScore(label, keywords, q) {
  if (!q) return 1;
  const hay = words(`${label} ${keywords || ''}`), l = label.toLowerCase();
  if (!words(q).every((w) => hay.some((h) => h.startsWith(w)))) return l.includes(q.toLowerCase()) ? 1 : 0;
  return l.startsWith(q.toLowerCase()) ? 3 : 2;
}

// Palette ----------------------------------------------------------------------------------------------------------
// palette(el, { items, trigger, router, shortcut }): go to a place or run a command, from a list that rises from the
// app bar at every width. el is a .rk-palette holding an input and a list; items() returns { label, group, keys,
// keywords, href | run }. Typing filters (every word must start a word of the label or its keywords); ↑ ↓ move,
// Enter runs, Escape clears the text, then closes. Ctrl/Cmd+K (shortcut) opens it from anywhere.
export function palette(el, { items = () => [], trigger = null, router = null, shortcut = 'k' } = {}) {
  const input = el.querySelector('input'), list = el.querySelector('ul, ol');
  el.id = el.id || `rk-palette-${Math.random().toString(36).slice(2, 8)}`;
  list.id = list.id || `${el.id}-list`;
  if (canPopover) el.setAttribute('popover', 'auto'); else el.hidden = true;
  el.classList.add('rk-float');
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-controls', list.id); input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('autocomplete', 'off'); input.spellcheck = false;
  list.setAttribute('role', 'listbox');
  if (trigger) { trigger.setAttribute('aria-haspopup', 'dialog'); trigger.setAttribute('aria-controls', el.id); trigger.setAttribute('aria-expanded', 'false'); }
  let shown = [], active = 0, opener = null;
  const match = (it, q) => matchScore(it.label, it.keywords, q);
  function render() {
    const q = input.value.trim(), all = (typeof items === 'function' ? items() : items) || [];
    const groups = [];
    for (const it of all) if (!groups.includes(it.group || '')) groups.push(it.group || '');
    shown = [];
    all.forEach((it, i) => { const score = match(it, q); if (score) shown.push({ it, score, i }); });
    shown.sort((a, b) => groups.indexOf(a.it.group || '') - groups.indexOf(b.it.group || '') || (q ? b.score - a.score : 0) || a.i - b.i);
    active = 0;
    list.replaceChildren();
    let group = null;
    shown.forEach(({ it }, k) => {
      if ((it.group || '') !== group) {
        group = it.group || '';
        if (group) { const h = document.createElement('li'); h.className = 'rk-menu-label'; h.setAttribute('role', 'presentation'); h.textContent = group; list.appendChild(h); }
      }
      const li = document.createElement('li');
      li.className = 'rk-menu-item'; li.id = `${el.id}-o${k}`; li.setAttribute('role', 'option');
      li.append(it.label);
      if (it.keys) { const kk = document.createElement('span'); kk.className = 'rk-menu-key'; kk.textContent = it.keys; li.appendChild(kk); }
      li.addEventListener('pointermove', () => mark(k));
      li.addEventListener('click', () => run(k));
      list.appendChild(li);
    });
    if (!shown.length) {
      const li = document.createElement('li'); li.className = 'rk-empty rk-palette-empty'; li.setAttribute('role', 'presentation');
      li.textContent = tx('paletteEmpty', q); list.appendChild(li);
    }
    mark(0);
  }
  function mark(k) {
    if (!shown.length) { input.removeAttribute('aria-activedescendant'); return; }
    active = (k + shown.length) % shown.length;
    list.querySelectorAll('[role=option]').forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
    const o = list.querySelector(`#${CSS.escape(`${el.id}-o${active}`)}`);
    input.setAttribute('aria-activedescendant', o.id);
    o.scrollIntoView({ block: 'nearest' });
  }
  function open() {
    if (isOpen(el)) { input.focus(); return; }
    opener = document.activeElement;
    input.value = '';
    openFloat(el);
    render();
    input.setAttribute('aria-expanded', 'true');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    input.focus();
  }
  function close(refocus = true) {
    if (!isOpen(el)) return;
    closeFloat(el);
    input.setAttribute('aria-expanded', 'false');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (refocus && opener && opener.isConnected) opener.focus();
  }
  function run(k) {
    const pick = shown[k];
    if (!pick) return;
    close(!pick.it.href);
    if (pick.it.href) { if (router) router.navigate(pick.it.href); else location.href = pick.it.href; }
    else if (pick.it.run) pick.it.run();
  }
  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); mark(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(active - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); run(active); }
    else if (e.key === 'Escape') { e.preventDefault(); if (input.value) { input.value = ''; render(); } else close(); }
    else if (e.key === 'Tab') e.preventDefault();
  };
  const toggle = (e) => { if (e.newState === 'closed') { input.setAttribute('aria-expanded', 'false'); if (trigger) trigger.setAttribute('aria-expanded', 'false'); } };
  // A pointer press on the trigger would light-dismiss the open palette first; the click then reopens it. Remember.
  let wasOpen = false;
  const down = () => { wasOpen = isOpen(el); };
  const triggerClick = (e) => { e.preventDefault(); if (wasOpen) { wasOpen = false; return; } open(); };
  const offKey = keys.on(5, (e) => {
    if (!shortcut || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== shortcut) return false;
    if (isOpen(el)) close(); else open();
    return true;
  });
  const outside = (e) => { if (!canPopover && isOpen(el) && !el.contains(e.target) && !(trigger && trigger.contains(e.target))) close(false); };
  input.addEventListener('input', render);
  input.addEventListener('keydown', key);
  el.addEventListener('toggle', toggle);
  document.addEventListener('pointerdown', outside, true);
  if (trigger) { trigger.addEventListener('pointerdown', down); trigger.addEventListener('click', triggerClick); }
  return {
    open, close,
    get isOpen() { return isOpen(el); },
    destroy() {
      input.removeEventListener('input', render); input.removeEventListener('keydown', key); el.removeEventListener('toggle', toggle);
      document.removeEventListener('pointerdown', outside, true); offKey();
      if (trigger) { trigger.removeEventListener('pointerdown', down); trigger.removeEventListener('click', triggerClick); }
    },
  };
}

// App bar ----------------------------------------------------------------------------------------------------------
// appbar(el, { more }): controls that do not fit move into a "more" menu, the least important first (data-rk-priority,
// higher stays longer, none is 0; then from the end). more is a .rk-ab button shown only while something has moved;
// its menu repeats each moved control's words (its key hint apart, as the palette shows it), and choosing one clicks
// the control; a control that cannot act (disable()) is a disabled item whose label names the reason. Back, the live
// state, a selection's controls and data-rk-priority="pinned" never move (pinned ones do
// while the bar holds the places, which come first). While the bar holds the places, data-rk-places is on the bar and the root, and rekta.css leaves the places' top strip out.
const placesBars = new Set();                                         // bars holding the places: the root says so while any does
const markPlaces = (bar, on) => { if (on) placesBars.add(bar); else placesBars.delete(bar); bar.toggleAttribute('data-rk-places', on); docEl().toggleAttribute('data-rk-places', placesBars.size > 0); };
export function appbar(el, { more = el.querySelector('.rk-ab-more') } = {}) {
  if (!more) return { layout() {}, destroy() {} };
  const pop = document.createElement('div');
  pop.className = 'rk-float rk-ab-menu';
  el.appendChild(pop);
  const words = (c) => {
    if (c.hasAttribute('aria-label')) return c.getAttribute('aria-label').trim();
    const copy = c.cloneNode(true);
    copy.querySelectorAll('[aria-hidden="true"], .rk-key').forEach((x) => x.remove());
    return copy.textContent.replace(/\s+/g, ' ').trim();
  };
  const keyHint = (c) => shortcutText(c) || ((c.querySelector('.rk-key') || {}).textContent || '').trim();
  // Running things (.rk-ab-run) give way before any command, the latest started first and the one in front last.
  const runRank = (c) => (!c.classList.contains('rk-ab-run') ? 2 : /^(true|page)$/.test(c.getAttribute('aria-current') || '') ? 1 : 0);
  const candidates = (pinned = false) => [...el.querySelectorAll(':scope > .rk-ab')].filter((c) => c !== more && !c.classList.contains('rk-ab-back') && c.dataset.rkAlign !== 'center' && (pinned || c.dataset.rkPriority !== 'pinned'))
    .map((c, i) => ({ c, i, r: runRank(c), p: Number(c.dataset.rkPriority || 0) }))
    .sort((a, b) => a.r - b.r || a.p - b.p || b.i - a.i).map((x) => x.c);
  function build() {
    pop.replaceChildren(...[...el.querySelectorAll(':scope > .rk-ab[data-rk-overflow]')].map((c) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'rk-menu-item'; b.setAttribute('role', 'menuitem'); b.textContent = words(c);
      if (c.getAttribute('aria-disabled') === 'true' || c.disabled) {
        const why = document.getElementById(c.dataset.rkWhy || '');
        b.setAttribute('aria-disabled', 'true');
        if (why && why.textContent.trim()) b.textContent = tx('cannotAct', words(c), why.textContent.trim());
      }
      const k = keyHint(c);
      if (k) {
        const kk = b.appendChild(document.createElement('span')); kk.className = 'rk-menu-key'; kk.setAttribute('aria-hidden', 'true'); kk.textContent = k;
        if (c.hasAttribute('aria-keyshortcuts')) b.setAttribute('aria-keyshortcuts', c.getAttribute('aria-keyshortcuts'));
      }
      b._rkFor = c;
      return b;
    }));
  }
  const fits = () => el.scrollWidth <= el.clientWidth + 1;
  const placesShown = () => { const p = el.querySelector(':scope > .rk-ab-places'); return !!p && getComputedStyle(p).display !== 'none'; };
  // Two sides around a unit in the middle: the running things and the control in the middle (a clock,
  // data-rk-align="center"; docs/navigation.md) stand against each other, and that unit stands at the bar's centre.
  // Each side has half the bar less half the unit. A side that does not fit gives its own controls away, least
  // important first, the running things before the leading side's commands; they also go when the unit leaves the
  // trailing side less room than "more". "more" ends the trailing side. The middle line cuts before the unit,
  // pinned (up to half the bar) or not, and is gone only while the leading side has given controls away
  // (data-rk-full="start"). The unit's parts are moved by --_rk-shift. Marked data-rk-give="aside", the centred
  // control lends the leading side the room the trailing side leaves free ("more" counted), a pinned middle line
  // included, and the unit leaves the centre towards the trailing side by as much as the leading side then needs.
  function twoSides(c) {
    const cs = getComputedStyle(el), gap = parseFloat(cs.columnGap) || 0, rtl = cs.direction === 'rtl';
    const padL = parseFloat(cs.paddingLeft), padR = parseFloat(cs.paddingRight);
    const inner = el.clientWidth - padL - padR;
    const mid = el.querySelector(':scope > .rk-ab-mid');
    const kidsOf = (lead) => [...el.children].filter((k) => k !== pop && k !== c && k !== mid && !!(k.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) === lead);
    const width = (list) => { const v = list.filter(shown); return v.reduce((sum, k) => sum + k.getBoundingClientRect().width, 0) + Math.max(0, v.length - 1) * gap; };
    // A full bar shrinks the middle line, and its last part hides what no longer fits: measure it unshrunk.
    const ownWidth = (x) => { x.style.flexShrink = '0'; const w = x.scrollWidth; x.style.removeProperty('flex-shrink'); return w; };
    const ahead = kidsOf(true), runs = ahead.filter((k) => k.classList.contains('rk-ab-run')), lead = ahead.filter((k) => !runs.includes(k));
    const trail = kidsOf(false), full = [];
    const unit = () => (runs.some(shown) ? width(runs) + gap : 0);
    const room = () => (inner - c.offsetWidth - unit()) / 2 - gap;
    el.style.removeProperty('--_rk-mid-max');
    const pinned = mid && mid.dataset.rkPriority === 'pinned';
    const midNeed = pinned ? Math.min(ownWidth(mid), inner / 2) + gap : 0, give = c.dataset.rkGive === 'aside';
    const lent = () => {
      if (!give) return 0;
      const hidden = more.hidden;
      more.hidden = false;
      const free = Math.max(0, room() - width(trail));
      more.hidden = hidden;
      return free;
    };
    const leadFits = () => width(lead) + midNeed <= room() + lent();
    // The trailing side can always shrink to "more"; a unit that leaves less room than that gives running things away.
    const floor = () => {
      if (!trail.some((k) => k !== more && k.matches('.rk-ab'))) return 0;
      const hidden = more.hidden;
      more.hidden = false;
      const w = more.getBoundingClientRect().width;
      more.hidden = hidden;
      return w;
    };
    const giveAway = (x, side) => { x.setAttribute('data-rk-overflow', ''); more.hidden = false; full.push(side); };
    for (const x of candidates().filter((k) => runs.includes(k))) { if (leadFits() && floor() <= room()) break; giveAway(x, 'start'); }
    for (const x of candidates().filter((k) => lead.includes(k))) { if (leadFits()) break; giveAway(x, 'start'); }
    if (mid) el.style.setProperty('--_rk-mid-max', `${Math.max(0, Math.floor(room() + (pinned ? lent() : 0) - width(lead) - (lead.some(shown) ? gap : 0)))}px`);
    if (width(trail) > room()) more.hidden = false;
    for (const x of candidates().filter((k) => trail.includes(k))) { if (width(trail) <= room()) break; giveAway(x, 'end'); }
    if (full.length) el.setAttribute('data-rk-full', [...new Set(full)].join(' ')); else el.removeAttribute('data-rk-full');
    // The unit's centre stands at the bar's, whatever the running things before the clock; in the bar's own box, so a
    // glide still under way does not count.
    let centre = el.clientWidth / 2 + (rtl ? -1 : 1) * unit() / 2;
    if (give) {
      const need = width(mid ? [...lead, mid, ...runs] : [...lead, ...runs]) + gap + c.offsetWidth / 2;
      centre = rtl ? Math.min(centre, el.clientWidth - padR - need) : Math.max(centre, padL + need);
    }
    el.style.setProperty('--_rk-shift', `${Math.round(centre - (c.offsetLeft + c.offsetWidth / 2))}px`);
  }
  // The leading side of a bar with a centred control stands in one order whatever the markup writes: state words,
  // middle line, running things. Parts already in order are not touched; a moved part keeps the keyboard focus.
  const leadRank = (k) => (k.classList.contains('rk-ab-status') ? 0 : k.classList.contains('rk-ab-mid') ? 1 : k.classList.contains('rk-ab-run') ? 2 : -1);
  function orderLeading(c) {
    const lead = [...el.children].filter((k) => leadRank(k) >= 0 && !!(k.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING));
    const sorted = [...lead].sort((a, b) => leadRank(a) - leadRank(b));
    if (sorted.every((k, i) => k === lead[i])) return;
    const kids = [...el.children], ref = kids.slice(kids.indexOf(lead[0])).find((k) => !lead.includes(k)) || null;
    const focused = document.activeElement;
    // moveBefore keeps focus and running animations; without it the part is inserted and focused again.
    for (const k of sorted) { if (el.moveBefore) el.moveBefore(k, ref); else el.insertBefore(k, ref); }
    if (focused && focused !== document.activeElement && focused.isConnected) focused.focus({ preventScroll: true });
  }
  // Where the unit's parts stand (in the bar's own box, a glide under way not counted), so a change of the unit's
  // width moves them from where they were seen: the unit glides like anything that re-flows (docs/motion.md). Only
  // the bar's own observers glide it; a page that moves things inside reflow() calls layout() there, and reflow()
  // already glides every control of the bar.
  let placed = new Map(), placedShift = 0, placedWidth = 0;
  const translateX = (k) => parseFloat(getComputedStyle(k).translate) || 0;
  function standing() {
    const seen = new Map();
    for (const [k, x] of placed) {
      if (!k.isConnected) continue;
      seen.set(k, x + translateX(k) - placedShift);
      k.getAnimations().filter((a) => a.id === 'rk-unit').forEach((a) => a.cancel());
    }
    return seen;
  }
  function settle(c, seen, glide) {
    const shift = parseFloat(el.style.getPropertyValue('--_rk-shift')) || 0;
    const parts = c ? [...el.querySelectorAll(':scope > .rk-ab-run'), c].filter(shown) : [];
    const now = new Map(parts.map((k) => [k, k.offsetLeft + shift]));
    const d = ms('--rk-duration-moderate');
    if (glide && d && el.clientWidth === placedWidth) {
      for (const [k, x] of now) {
        const dx = (seen.has(k) ? seen.get(k) : x) - x;
        if (Math.abs(dx) < 1.5) continue;
        k.animate([{ translate: `${shift + dx}px 0` }, { translate: `${shift}px 0` }], { duration: d, easing: css('--rk-ease-base'), id: 'rk-unit' });
      }
    }
    placed = now; placedShift = shift; placedWidth = el.clientWidth;
  }
  function layout(glide = false) {
    if (el.hasAttribute('data-rk-selecting')) return;
    const seen = standing();
    el.querySelectorAll(':scope > [data-rk-overflow]').forEach((c) => c.removeAttribute('data-rk-overflow'));
    el.removeAttribute('data-rk-full');
    more.hidden = true;
    const withPlaces = placesShown(), centred = el.querySelector(':scope > .rk-ab[data-rk-align="center"]');
    if (centred) orderLeading(centred);
    markPlaces(el, withPlaces);
    if (withPlaces) {                                 /* the places hold the bar: every command is in "more", pinned too */
      const all = candidates(true);
      if (all.length) { more.hidden = false; all.forEach((c) => c.setAttribute('data-rk-overflow', '')); }
    } else if (centred && centred.getClientRects().length) twoSides(centred);
    else if (!fits()) {
      more.hidden = false;
      for (const c of candidates()) { if (fits()) break; c.setAttribute('data-rk-overflow', ''); }
    }
    build();
    settle(centred && !withPlaces && shown(centred) ? centred : null, seen, glide);
  }
  const m = menu(more, pop, { onSelect: (item) => { if (item._rkFor) item._rkFor.click(); } });
  const rebuild = () => build();
  more.addEventListener('pointerdown', rebuild); more.addEventListener('keydown', rebuild);
  // It lays out again when the bar's width changes, when its children change, and when a child grows or shrinks by
  // itself (the live word a banner writes, a pinned middle, a web font arriving). Sizes its own layout causes are
  // remembered, so they do not set it off again.
  const sizes = new WeakMap();
  const kids = () => [...el.children].filter((c) => c !== pop);
  const remember = () => { for (const c of kids()) sizes.set(c, Math.round(c.getBoundingClientRect().width)); };
  let frame = 0;
  const relayout = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { layout(true); remember(); }); };
  // The observers lay out at once: they run after the frame's layout and before it is painted, so the unit's glide
  // starts in the frame that shows the change, not one frame later.
  const relayoutNow = () => { cancelAnimationFrame(frame); layout(true); remember(); };
  const ro = new ResizeObserver(relayoutNow);
  ro.observe(el);
  const kro = new ResizeObserver((entries) => {
    if (entries.some((e) => sizes.get(e.target) !== Math.round(e.target.getBoundingClientRect().width))) relayoutNow();
  });
  const watch = () => kids().forEach((c) => kro.observe(c));
  const mo = new MutationObserver(() => { watch(); relayout(); });   // places or commands a framework renders later
  mo.observe(el, { childList: true });
  watch();
  layout(); remember();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(relayout);
  return {
    layout() { layout(); remember(); },
    destroy() {
      cancelAnimationFrame(frame); ro.disconnect(); kro.disconnect(); mo.disconnect(); m.destroy();
      more.removeEventListener('pointerdown', rebuild); more.removeEventListener('keydown', rebuild); pop.remove();
      markPlaces(el, false);
    },
  };
}

// Forms ------------------------------------------------------------------------------------------------------------
const uid = (p) => `${p}-${Math.random().toString(36).slice(2, 8)}`;
const controlsOf = (form) => [...form.querySelectorAll('input, select, textarea')].filter((c) => !/^(button|submit|reset|image|hidden)$/.test(c.type));
const labelOf = (c) => { const l = c.id && document.querySelector(`label[for="${CSS.escape(c.id)}"]`); return ((l && l.textContent) || c.getAttribute('aria-label') || c.name || tx('field')).replace(/\s+/g, ' ').trim(); };

// disable(control, reason): a control that cannot act now, and says why next to it (a .rk-hint linked by
// aria-describedby). It stays focusable (aria-disabled), so the reason is read with it; clicks do nothing.
// An app-bar control (.rk-ab) has no room beside it: its reason is its tooltip (data-rk-tip, shown on a resting
// pointer, keyboard focus or a tap), read from a hidden element linked the same way; in "more" its item says it.
// disable(control, null) enables it again.
export function disable(control, reason) {
  const id = control.dataset.rkWhy || uid('rk-why');
  control.dataset.rkWhy = id;
  let hint = document.getElementById(id);
  const ids = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && x !== id);
  const bar = control.matches('.rk-ab');
  if (!control._rkBlock) control._rkBlock = (e) => { if (control.getAttribute('aria-disabled') === 'true') { e.preventDefault(); e.stopImmediatePropagation(); } };
  if (reason) {
    control.disabled = false;
    control.setAttribute('aria-disabled', 'true');
    if (!hint) {
      hint = document.createElement('span'); hint.className = bar ? 'rk-why' : 'rk-hint rk-why'; hint.id = id; hint.hidden = bar;
      control.after(hint);
    }
    hint.textContent = reason;
    if (bar) {
      if (!('_rkTipWas' in control)) control._rkTipWas = control.getAttribute('data-rk-tip');
      control.setAttribute('data-rk-tip', reason);
    }
    control.setAttribute('aria-describedby', [...ids, id].join(' '));
    control.addEventListener('click', control._rkBlock, true);
  } else {
    control.removeAttribute('aria-disabled');
    if (hint) hint.remove();
    if ('_rkTipWas' in control) {
      if (control._rkTipWas === null) control.removeAttribute('data-rk-tip'); else control.setAttribute('data-rk-tip', control._rkTipWas);
      delete control._rkTipWas;
      if (tip.for === control) hideTip(false);
    }
    if (ids.length) control.setAttribute('aria-describedby', ids.join(' ')); else control.removeAttribute('aria-describedby');
    control.removeEventListener('click', control._rkBlock, true);
  }
}

// confirm({ title, text, kicker, ok, cancel, safe }): a short question in a sheet; resolves true when ok is chosen.
// The safe answer is the primary button and takes focus: for an action that cannot be undone, safe: 'cancel', and ok
// is then the destructive button (data-status="error", forms.md). Escape and a tap on the shading answer cancel.
export function confirm({ title, text = '', kicker = '', ok = tx('ok'), cancel = tx('cancel'), safe = 'ok', root = document.querySelector('.rk') || document.body } = {}) {
  const d = document.createElement('dialog');
  d.className = 'rk-sheet';
  const tid = uid('rk-confirm');
  d.setAttribute('aria-labelledby', tid);
  const f = d.appendChild(document.createElement('form'));
  f.method = 'dialog';
  if (kicker) { const k = f.appendChild(document.createElement('p')); k.className = 'rk-kicker'; k.textContent = kicker; }
  const h = f.appendChild(document.createElement('h2')); h.className = 'rk-group'; h.id = tid; h.textContent = title;
  if (text) { const t = f.appendChild(document.createElement('p')); t.textContent = text; }
  const row = f.appendChild(document.createElement('p')); row.className = 'rk-actions';
  const b = (label, value) => { const x = row.appendChild(document.createElement('button')); x.className = `rk-btn${safe === value ? ' rk-btn--primary' : ''}`; x.value = value; x.textContent = label; if (safe === value) x.autofocus = true; return x; };
  const opener = document.activeElement;
  b(cancel, 'cancel');
  const yes = b(ok, 'ok');
  if (safe === 'cancel') yes.dataset.status = 'error';
  root.appendChild(d);
  const sh = sheet(d);
  return new Promise((resolve) => {
    d.addEventListener('close', () => {
      sh.destroy();
      resolve(d.returnValue === 'ok');
      setTimeout(() => d.remove(), ms('--rk-duration-short'));
      if (opener && opener.isConnected && !opener.closest('[hidden]')) opener.focus({ preventScroll: true });
    }, { once: true });
    d.showModal();
  });
}

// form(el, { validators, onSubmit, submit }): checks a form late and corrects it early. validators maps a control's
// id to fn(value, control) → a cause-and-remedy sentence, or nothing. A field is checked when it is left after an
// edit, and again on every keystroke while it shows an error. On submit with errors, a summary at the top of the form
// (.rk-errors: "2 fields need attention", a link to each) takes focus. Without errors, onSubmit(values) runs while
// the submit button is pending; it may reject with { fields: { id: message } } (the server said no to a field) or
// { message } (to the whole form), which show the same way. Returns { check, setErrors, clear, destroy }.
export function form(el, { validators = {}, onSubmit = null, submit = el.querySelector('[type=submit]') } = {}) {
  el.noValidate = true;
  const edited = new Set();
  const fieldOf = (c) => c.closest('.rk-field') || c.parentElement;
  function hintOf(c) {
    const f = fieldOf(c);
    let h = f.querySelector('.rk-hint:not(.rk-why)');
    if (!h) { h = document.createElement('span'); h.className = 'rk-hint'; f.appendChild(h); }
    if (!h.id) h.id = uid('rk-hint');
    const ids = (c.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    if (!ids.includes(h.id)) c.setAttribute('aria-describedby', [...ids, h.id].join(' '));
    if (h.dataset.rkHint === undefined) h.dataset.rkHint = h.textContent;
    return h;
  }
  function setError(c, msg) {
    const f = fieldOf(c), h = hintOf(c);
    if (msg) { const already = f.dataset.status === 'error'; f.dataset.status = 'error'; c.setAttribute('aria-invalid', 'true'); h.textContent = msg; if (!already) messageIn(h); }
    else { if (f.dataset.status === 'error') delete f.dataset.status; c.removeAttribute('aria-invalid'); h.textContent = h.dataset.rkHint; }
  }
  const run = (c) => { const v = validators[c.id]; return v ? v(c.type === 'checkbox' ? c.checked : c.value, c) || null : null; };
  const check1 = (c) => { const m = run(c); setError(c, m); return m; };
  function errors() { return controlsOf(el).map((c) => ({ c, m: el.querySelector(`#${CSS.escape(c.id)}[aria-invalid="true"]`) ? hintOf(c).textContent : null })).filter((x) => x.m); }
  let box = null;
  function summarize(list, message = null) {
    if (!list.length && !message) { if (box) { box.remove(); box = null; } return; }
    if (!box) {
      box = document.createElement('div'); box.className = 'rk-errors'; box.tabIndex = -1; box.setAttribute('role', 'group');
      el.prepend(box);
    }
    const hid = uid('rk-errors');
    box.setAttribute('aria-labelledby', hid);
    const head = document.createElement('p'); head.id = hid;
    head.textContent = message || tx('needAttention', list.length);
    const ul = document.createElement('ul');
    for (const { c, m } of list) {
      const a = document.createElement('a'); a.href = `#${c.id}`; a.textContent = `${labelOf(c)}: ${m}`;
      a.addEventListener('click', (e) => { e.preventDefault(); c.focus(); });
      ul.appendChild(document.createElement('li')).appendChild(a);
    }
    box.replaceChildren(head, ...(list.length ? [ul] : []));
    box.focus();
  }
  function check() { const list = []; for (const c of controlsOf(el)) { const m = check1(c); if (m) list.push({ c, m }); } return list; }
  function setErrors(map = {}, message = null) {
    const list = [];
    for (const [id, m] of Object.entries(map)) { const c = el.querySelector(`#${CSS.escape(id)}`); if (c) { setError(c, m); list.push({ c, m }); } }
    summarize(list, message && !list.length ? message : null);
    wave(list);
  }
  // The fields a send was refused for wave once (docs/motion.md#refusal).
  const wave = (list) => list.forEach(({ c }) => refuse(c));
  const values = () => Object.fromEntries(controlsOf(el).filter((c) => c.id || c.name).map((c) => [c.id || c.name, c.type === 'checkbox' ? c.checked : c.value]));
  const input = (e) => { edited.add(e.target); if (e.target.getAttribute('aria-invalid') === 'true') check1(e.target); };
  const blur = (e) => { if (edited.has(e.target)) check1(e.target); };
  const onsubmit = async (e) => {
    e.preventDefault();
    const list = check();
    if (list.length) { summarize(list); wave(list); return; }
    summarize([]);
    if (!onSubmit) return;
    try { await (submit ? pending(submit, () => onSubmit(values())) : onSubmit(values())); }
    catch (err) { if (err && err.fields) setErrors(err.fields, err.message); else summarize([], (err && err.message) || tx('saveFailed')); }
  };
  el.addEventListener('input', input);
  el.addEventListener('focusout', blur);
  el.addEventListener('submit', onsubmit);
  return {
    check, setErrors,
    clear() { edited.clear(); controlsOf(el).forEach((c) => setError(c, null)); summarize([]); },
    get errors() { return errors(); },
    destroy() { el.removeEventListener('input', input); el.removeEventListener('focusout', blur); el.removeEventListener('submit', onsubmit); },
  };
}

// A sentence that comes under its field: 8px from above with a fade.
function messageIn(el) {
  const d = ms('--rk-duration-moderate');
  if (d && el.getClientRects().length) el.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: d, easing: css('--rk-ease-landing') });
}
// A refused field goes nudge-distance towards its trailing edge over duration-press and back over duration-short, once.
function refuse(el) {
  const out = ms('--rk-duration-press'), back = ms('--rk-duration-short');
  if (!out || !el.getClientRects().length) return;
  const way = px('--rk-nudge-distance') * (getComputedStyle(el).direction === 'rtl' ? -1 : 1);
  el.animate([{ transform: 'none', easing: css('--rk-ease-base') }, { transform: `translateX(${way}px)`, offset: out / (out + back), easing: css('--rk-ease-landing') }, { transform: 'none' }], { duration: out + back, composite: 'add', id: 'rk-refuse' });
}

// guard(el, { router, what }): unsaved input is not lost by accident. While the form differs from how it was
// loaded (or last saved: clean()), leaving its place asks "Leave without saving?" (keep editing is the safe answer)
// and closing the window asks the browser's question. Discarding puts the form back as it was.
export function guard(el, { router = null, what = tx('guardWhat') } = {}) {
  const state = (c) => (c.type === 'checkbox' || c.type === 'radio' ? c.checked : c.value);
  let saved = new Map();
  const clean = () => { saved = new Map(controlsOf(el).map((c) => [c, state(c)])); };
  const changed = () => controlsOf(el).filter((c) => saved.has(c) && saved.get(c) !== state(c));
  const restore = () => { for (const [c, v] of saved) { if (c.type === 'checkbox' || c.type === 'radio') c.checked = v; else c.value = v; } el.dispatchEvent(new Event('rk:restored', { bubbles: true })); };
  clean();
  const unload = (e) => { if (changed().length) { e.preventDefault(); e.returnValue = ''; } };
  addEventListener('beforeunload', unload);
  const place = el.closest('[data-rk-place]');
  const off = router ? router.guard(() => {
    const n = changed().length;
    if (!n || (place && place.dataset.rkPlace !== router.current)) return true;
    return confirm({ kicker: tx('guardKicker'), title: tx('guardTitle'), text: tx('guardText', what, n), ok: tx('guardDiscard'), cancel: tx('guardKeep'), safe: 'cancel' })
      .then((leave) => { if (leave) restore(); return leave; });
  }) : () => {};
  return { get dirty() { return changed().length > 0; }, changed, clean, restore, destroy() { removeEventListener('beforeunload', unload); off(); } };
}

// Tooltip ----------------------------------------------------------------------------------------------------------
// tips(): a short ink label for a control that has one (data-rk-tip="text"; the control's aria-keyshortcuts adds
// its keys), or for text its box cuts off (data-rk-tip="overflow": the element's own text, only while it is cut). It
// shows after tip-delay under a mouse or pen, at once after another tip or on keyboard focus; on touch only a tap on
// a disabled control (aria-disabled) shows its tip, the reason it cannot act (disable() in the app bar).
// Escape, a press, scrolling or leaving hide it. It repeats or completes what the control says: never the only way to
// learn what it does. start() turns it on.
const tip = { el: null, for: null, timer: 0, hid: 0, described: null, on: false };
// A combination is written one way (navigation.md, "Writing a key"): the modifiers in the order Ctrl, Alt, Shift, Meta,
// then the key, joined by "+" ("Ctrl+Shift+Z"); on Apple, the symbols with no separator ("⇧⌘Z"). Meta outside Apple
// is the catalogue's keyMeta: "Win" on Windows, "Super" elsewhere.
const KEY_NAMES = { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' };
const APPLE_KEYS = { Control: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' };
const MODIFIERS = ['Control', 'Alt', 'Shift', 'Meta'];
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const isWindows = typeof navigator !== 'undefined' && /Win/.test(navigator.platform || navigator.userAgent);
function keyName(k) {
  if (isMac && APPLE_KEYS[k]) return APPLE_KEYS[k];
  if (k === 'Meta') return tx('keyMeta', isWindows ? 'windows' : 'other');
  return KEY_NAMES[k] || (k.length === 1 ? k.toUpperCase() : k);
}
function shortcutText(el) { return keysText(el.getAttribute('aria-keyshortcuts')); }
// keysText('Control+C Meta+C'): the platform's one of these combinations ("Ctrl+C", ⌘C on Apple), written that way.
function keysText(spec) {
  const all = (spec || '').split(/\s+/).filter(Boolean);
  const pick = all.find((k) => (isMac ? /Meta/.test(k) : !/Meta/.test(k))) || all[0];
  if (!pick) return '';
  const rank = (k) => { const i = MODIFIERS.indexOf(k); return i < 0 ? MODIFIERS.length : i; };
  return pick.split('+').sort((a, b) => rank(a) - rank(b)).map(keyName).join(isMac ? '' : '+');
}
function tipText(el) {
  const t = el.getAttribute('data-rk-tip');
  if (t === 'overflow') return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 ? el.textContent.trim() : '';
  return t || '';
}
function placeTip(t, anchor) {
  const a = anchor.getBoundingClientRect(), gap = px('--rk-tip-gap'), edge = px('--rk-space-m');
  t.style.left = '0px'; t.style.top = '0px';
  const w = t.offsetWidth, h = t.offsetHeight, vw = document.documentElement.clientWidth;
  const above = a.top - gap - h >= edge;
  t.style.left = `${Math.round(Math.min(Math.max(edge, a.left + a.width / 2 - w / 2), vw - w - edge))}px`;
  t.style.top = `${Math.round(above ? a.top - gap - h : a.bottom + gap)}px`;
  t.dataset.rkSide = above ? 'above' : 'below';
}
function showTip(el, given = null) {
  clearTimeout(tip.timer); tip.timer = 0;
  const text = given || tipText(el), keysText = given ? '' : shortcutText(el);
  if (!text || !el.isConnected) return;
  if (tip.for && tip.for !== el) hideTip(false);
  if (!tip.el) {
    tip.el = document.createElement('div');
    tip.el.className = 'rk-tip'; tip.el.id = 'rk-tip'; tip.el.setAttribute('role', 'tooltip');
    if (canPopover) tip.el.setAttribute('popover', 'manual'); else tip.el.hidden = true;
    (document.querySelector('.rk') || document.body).appendChild(tip.el);
  }
  tip.el.replaceChildren(text);
  if (keysText) { const k = document.createElement('span'); k.className = 'rk-key'; k.textContent = keysText; tip.el.append(' ', k); }
  openFloat(tip.el); placeTip(tip.el, el);
  // It describes its control while it shows, unless it repeats the control's name or a description it already has
  // (a disabled app-bar control's reason).
  const name = (el.getAttribute('aria-label') || el.textContent || '').trim();
  const said = (el.getAttribute('aria-describedby') || '').split(/\s+/).some((d) => { const x = d && document.getElementById(d); return x && x.textContent.trim() === text; });
  if (text !== name && !said) { tip.described = el.getAttribute('aria-describedby'); el.setAttribute('aria-describedby', `${tip.described ? `${tip.described} ` : ''}rk-tip`); }
  else tip.described = undefined;
  tip.for = el;
}
function hideTip(remember = true) {
  clearTimeout(tip.timer); tip.timer = 0;
  if (!tip.for) return;
  const el = tip.for;
  if (tip.described !== undefined) { if (tip.described) el.setAttribute('aria-describedby', tip.described); else el.removeAttribute('aria-describedby'); }
  closeFloat(tip.el); tip.for = null;
  if (remember) tip.hid = Date.now();
}
function tips() {
  if (tip.on) return { destroy() {} };
  tip.on = true;
  const over = (e) => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest && e.target.closest('[data-rk-tip]');
    if (!el || el === tip.for) return;
    clearTimeout(tip.timer);
    const wait = ms('--rk-duration-tip-delay');
    if (tip.for || Date.now() - tip.hid < wait) showTip(el); else tip.timer = setTimeout(() => showTip(el), wait);
  };
  const out = (e) => {
    if (e.pointerType === 'touch') return;                           // a lifted finger leaves: a tapped tip stays
    const el = e.target.closest && e.target.closest('[data-rk-tip]');
    if (!el || (e.relatedTarget && el.contains(e.relatedTarget))) return;
    if (tip.for === el || tip.timer) hideTip();
  };
  const focus = (e) => { const el = e.target.closest && e.target.closest('[data-rk-tip]'); if (el && e.target.matches(':focus-visible')) showTip(el); };
  const blur = (e) => { if (tip.for && tip.for.contains(e.target)) hideTip(); };
  const away = () => hideTip();
  // A tap cannot rest: on a control that cannot act anyway it shows the reason, until the next press or a scroll.
  const tap = (e) => {
    const el = e.pointerType === 'touch' && e.target.closest && e.target.closest('[aria-disabled="true"][data-rk-tip]');
    if (el) showTip(el);
  };
  const offEsc = keys.on(45, (e) => { if (e.key !== 'Escape' || !tip.for) return false; hideTip(); return true; });
  document.addEventListener('pointerup', tap);
  document.addEventListener('pointerover', over); document.addEventListener('pointerout', out);
  document.addEventListener('focusin', focus); document.addEventListener('focusout', blur);
  document.addEventListener('pointerdown', away, true); addEventListener('scroll', away, true); addEventListener('blur', away);
  return {
    destroy() {
      tip.on = false; hideTip(); offEsc();
      document.removeEventListener('pointerup', tap);
      document.removeEventListener('pointerover', over); document.removeEventListener('pointerout', out);
      document.removeEventListener('focusin', focus); document.removeEventListener('focusout', blur);
      document.removeEventListener('pointerdown', away, true); removeEventListener('scroll', away, true); removeEventListener('blur', away);
    },
  };
}

// Context menu ------------------------------------------------------------------------------------------------------
// placeAt(el, x, y): a floating surface at a point (a context menu at the pointer), turned to stay in the viewport.
function placeAt(el, x, y) {
  const edge = px('--rk-space-m');
  el.style.left = '0px'; el.style.top = '0px';
  const w = el.offsetWidth, h = el.offsetHeight, vw = document.documentElement.clientWidth, vh = innerHeight;
  const left = x + w > vw - edge ? Math.max(edge, x - w) : x, top = y + h > vh - edge ? Math.max(edge, y - h) : y;
  el.style.left = `${Math.round(left)}px`; el.style.top = `${Math.round(top)}px`;
  el.dataset.rkSide = top < y ? 'above' : 'below';
}
// The keys of an open menu: ↑ ↓ wrap, Home End, letters jump (find, a typeAhead()); Escape and Tab close.
function menuKeys(e, list, close, find) {
  const i = list.indexOf(document.activeElement), go = (k) => { if (list.length) list[(k + list.length) % list.length].focus(); };
  if (e.key === 'ArrowDown') { e.preventDefault(); go(i + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); go(i < 0 ? -1 : i - 1); }
  else if (e.key === 'Home') { e.preventDefault(); go(0); } else if (e.key === 'End') { e.preventDefault(); go(-1); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); } else if (e.key === 'Tab') { e.preventDefault(); close(true); }
  else { const hit = find(e, list, list[i]); if (hit) { e.preventDefault(); hit.focus(); } }
}
// contextMenu(scope, el, { target, onOpen, onSelect }): a menu opened where the pointer is: a right click, a long
// press on touch (long-press), or Shift+F10 or the context-menu key on a focused target, then below it. target picks
// what has a menu inside scope; onOpen(target, event) prepares the menu for it (return false to leave the browser's
// own); onSelect(item, target) acts. Keys as in a menu; Escape or a choice returns focus to the target. A press
// outside, a resize, or a scroll that moves the target closes it; a scroll elsewhere (a strip gliding) does not.
export function contextMenu(scope, el, { target = '[tabindex], a, button', onOpen = null, onSelect = null } = {}) {
  el.id = el.id || uid('rk-context');
  el.setAttribute('role', 'menu');
  // Manual: the press that opens it has already happened, so the browser's light dismiss would close it at once.
  if (canPopover) el.setAttribute('popover', 'manual'); else el.hidden = true;
  el.classList.add('rk-float');
  let current = null, hold = 0, start = null, swallow = false, at = null;
  const items = () => [...el.querySelectorAll('.rk-menu-item')].filter((i) => i.getClientRects().length);
  function openAt(t, x, y, e) {
    if (onOpen && onOpen(t, e) === false) return false;
    current = t;
    openFloat(el); placeAt(el, x, y);
    at = t.getBoundingClientRect();
    const first = items().find((i) => i.getAttribute('aria-disabled') !== 'true') || items()[0];
    if (first) first.focus();
    return true;
  }
  function close(refocus = true) {
    if (!isOpen(el)) return;
    closeFloat(el);
    if (refocus && current && current.isConnected) { const f = current.matches('[tabindex], a, button, input') ? current : current.querySelector('[tabindex], a, button'); if (f) f.focus({ preventScroll: true }); }
  }
  const find = (n) => { const t = n && n.closest && n.closest(target); return t && scope.contains(t) ? t : null; };
  const atElement = (t) => { const r = t.getBoundingClientRect(); return [r.left + Math.min(24, r.width / 2), r.top + Math.min(r.height, 32)]; };
  const ctx = (e) => {
    const t = find(e.target);
    if (!t || (isOpen(el) && current === t && hold === -1)) { if (t) e.preventDefault(); return; }
    const r = t.getBoundingClientRect(), inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    const [x, y] = inside ? [e.clientX, e.clientY] : atElement(t);
    if (openAt(t, x, y, e)) e.preventDefault();
  };
  const keydown = (e) => {
    if (!(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
    const t = find(document.activeElement);
    if (!t) return;
    e.preventDefault();
    const [x, y] = atElement(t);
    openAt(t, x, y, e);
  };
  const down = (e) => {
    if (e.pointerType !== 'touch') return;
    const t = find(e.target);
    if (!t) return;
    start = { x: e.clientX, y: e.clientY, t };
    clearTimeout(hold);
    hold = setTimeout(() => { hold = -1; swallow = true; openAt(t, start.x, start.y, e); }, ms('--rk-duration-long-press') || 500);
  };
  const move = (e) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) { clearTimeout(hold); hold = 0; start = null; } };
  const up = () => { if (hold > 0) clearTimeout(hold); hold = 0; start = null; };
  const click = (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } };
  const jump = typeAhead(), key = (e) => menuKeys(e, items(), close, jump);
  const choose = (e) => {
    const item = e.target.closest('.rk-menu-item');
    if (!item || item.getAttribute('aria-disabled') === 'true') { if (item) e.preventDefault(); return; }
    const t = current;
    close(true);
    if (onSelect) onSelect(item, t);
  };
  const outside = (e) => { if (isOpen(el) && !el.contains(e.target)) close(false); };
  el.addEventListener('focusout', (e) => { if (isOpen(el) && e.relatedTarget && !el.contains(e.relatedTarget)) close(false); });
  const away = (e) => { if (isOpen(el) && !(e.target instanceof Node && el.contains(e.target))) close(false); };
  // A scroll closes it only when what it was opened on moves: a strip gliding to its title elsewhere leaves it open.
  const scrolled = (e) => {
    if (!isOpen(el) || (e.target instanceof Node && el.contains(e.target))) return;
    const r = current && current.isConnected ? current.getBoundingClientRect() : null;
    if (!r || !at || Math.abs(r.left - at.left) > 2 || Math.abs(r.top - at.top) > 2) close(false);
  };
  scope.addEventListener('contextmenu', ctx);
  scope.addEventListener('keydown', keydown);
  scope.addEventListener('pointerdown', down);
  scope.addEventListener('pointermove', move);
  for (const ev of ['pointerup', 'pointercancel']) scope.addEventListener(ev, up);
  scope.addEventListener('click', click, true);
  el.addEventListener('keydown', key);
  el.addEventListener('click', choose);
  document.addEventListener('pointerdown', outside, true);
  addEventListener('scroll', scrolled, true); addEventListener('resize', away); addEventListener('blur', away);
  return {
    open(t) { const [x, y] = atElement(t); return openAt(t, x, y, null); },
    close,
    get target() { return current; },
    destroy() {
      scope.removeEventListener('contextmenu', ctx); scope.removeEventListener('keydown', keydown); scope.removeEventListener('pointerdown', down);
      scope.removeEventListener('pointermove', move); scope.removeEventListener('click', click, true);
      for (const ev of ['pointerup', 'pointercancel']) scope.removeEventListener(ev, up);
      el.removeEventListener('keydown', key); el.removeEventListener('click', choose);
      document.removeEventListener('pointerdown', outside, true); removeEventListener('scroll', scrolled, true); removeEventListener('resize', away); removeEventListener('blur', away);
    },
  };
}

// Tile grid --------------------------------------------------------------------------------------------------------
// grid(el): a grid of tiles that open (a.rk-tile, button.rk-tile in a .rk-tiles) is one tab stop, and the arrows move
// through it the way the eye does: ← → ↑ ↓ go to the nearest tile that way, one sharing the row or column first (on a
// tie the better-aligned one), and on into the grids of the panorama's other sections; at the edge focus stays. Home
// End go to the grid's first and last tile, letters jump (typeAhead: a tile's aria-label, else its words without its
// status word), Tab leaves. The tile last focused is the grid's tab stop. start() attaches it to every .rk-tiles that
// holds a tile that opens; a grid a framework renders later calls it itself. Returns { refresh, destroy }.
const OPENS = 'a.rk-tile, button.rk-tile';
const ARROWS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
const grids = new WeakMap();
const tileName = (t) => t.getAttribute('aria-label') || [...t.childNodes].filter((n) => !(n.nodeType === 1 && n.matches('.rk-tile-word, [aria-hidden="true"]'))).map((n) => n.textContent).join(' ');
export function grid(el) {
  if (grids.has(el)) return grids.get(el);
  el.setAttribute('data-rk-grid', '');
  const shown = (t) => t.getClientRects().length > 0 && !t.closest('[hidden], [inert]');
  const own = () => [...el.querySelectorAll(OPENS)].filter((t) => t.closest('[data-rk-grid]') === el);
  // Every tile the arrows may reach: in this grid and, in a panorama, in its other sections' grids.
  const reach = () => [...(el.closest('.rk-panorama') || el).querySelectorAll(OPENS)].filter((t) => t.closest('[data-rk-grid]') && shown(t));
  let stop = null;
  function prepare() {
    const list = own();
    if (!list.includes(stop) || !shown(stop)) stop = list.find(shown) || list[0] || null;
    for (const t of list) t.tabIndex = t === stop ? 0 : -1;
  }
  // The nearest tile from `from` in the direction [dx, dy]: wholly that way, sharing the row (or column) before not,
  // then by the gap to it, then by how much of its row (column) it shares. One that shares none counts only while it
  // lies more that way than across (within 45°), so → reaches the next section's grid and ↓ at a grid's foot stays.
  function nearest(from, [dx, dy]) {
    const a = from.getBoundingClientRect();
    let best = null, bk = null;
    for (const t of reach()) {
      if (t === from) continue;
      const b = t.getBoundingClientRect();
      const gap = dx > 0 ? b.left - a.right : dx < 0 ? a.left - b.right : dy > 0 ? b.top - a.bottom : a.top - b.bottom;
      if (gap < -1) continue;
      const shared = dx ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) : Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const mx = (b.left + b.right - a.left - a.right) / 2, my = (b.top + b.bottom - a.top - a.bottom) / 2;
      if (shared <= 0 && Math.abs(dx ? my : mx) > Math.abs(dx ? mx : my)) continue;
      const k = shared > 0 ? [0, gap, -shared] : [1, gap - 2 * shared, 0];
      if (!bk || k[0] < bk[0] || (k[0] === bk[0] && (k[1] < bk[1] - 1 || (Math.abs(k[1] - bk[1]) <= 1 && k[2] < bk[2])))) { best = t; bk = k; }
    }
    return best;
  }
  const find = typeAhead();
  const key = (e) => {
    const t = e.target;
    if (!t.matches || !t.matches(OPENS) || t.closest('[data-rk-grid]') !== el || e.ctrlKey || e.metaKey || e.altKey) return;
    let to;
    if (ARROWS[e.key]) to = nearest(t, ARROWS[e.key]);                       // none at the edge: focus stays
    else if (e.key === 'Home' || e.key === 'End') { const list = own().filter(shown); to = list[e.key === 'Home' ? 0 : list.length - 1]; }
    else if (!(to = find(e, reach(), t, tileName))) return;
    e.preventDefault();
    if (to && to !== t) to.focus();
  };
  const focusin = (e) => { const t = e.target; if (t.matches && t.matches(OPENS) && t.closest('[data-rk-grid]') === el) { stop = t; prepare(); } };
  let queued = 0;
  const mo = new MutationObserver(() => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; prepare(); }); });
  mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  el.addEventListener('keydown', key);
  el.addEventListener('focusin', focusin);
  prepare();
  const ctl = {
    refresh: prepare,
    destroy() {
      mo.disconnect(); cancelAnimationFrame(queued); grids.delete(el);
      el.removeEventListener('keydown', key); el.removeEventListener('focusin', focusin);
      el.removeAttribute('data-rk-grid');
      for (const t of own()) t.removeAttribute('tabindex');
    },
  };
  grids.set(el, ctl);
  return ctl;
}

// Opening in place ---------------------------------------------------------------------------------------------------
// unfold(head, part, open): head says it is open (aria-expanded), and part gives its height free or takes it back
// (docs/motion.md, "Opening in place"); turned round halfway, it goes on from where it stands.
function unfold(head, part, open) {
  head.setAttribute('aria-expanded', String(open));
  const d = ms('--rk-duration-moderate'), from = part.hidden ? { h: 0, o: 0 } : { h: part.getBoundingClientRect().height, o: +getComputedStyle(part).opacity };
  part.getAnimations().forEach((a) => a.cancel());
  if (!d) { part.hidden = !open; return; }
  part.hidden = false;
  const to = open ? { h: part.offsetHeight, o: 1 } : { h: 0, o: 0 };
  const run = part.animate([from, to].map(({ h, o }) => ({ height: `${h}px`, opacity: o, overflow: 'hidden' })),
    { duration: timeFor(open ? d : ms('--rk-duration-quick'), Math.abs(to.o - from.o)), easing: css(open ? '--rk-ease-landing' : '--rk-ease-out') });
  if (!open) run.finished.then(() => { if (head.getAttribute('aria-expanded') === 'false') part.hidden = true; }, () => {});
}
// folds(scope): every row or heading in scope that opens what it holds right below it (docs/collections.md, "Opening
// in place"): a button.rk-fold whose aria-controls names that part. A press, Enter or Space opens and closes it, →
// opens, ← closes. One listener for the scope, so a row rendered later needs nothing; start() attaches it to the page.
export function folds(scope = document) {
  const partOf = (head) => document.getElementById(head.getAttribute('aria-controls')), isOpen = (head) => head.getAttribute('aria-expanded') === 'true';
  function set(head, open) {
    const part = partOf(head);
    if (!part || isOpen(head) === open) return;
    if (!open && part.contains(document.activeElement)) head.focus({ preventScroll: true });
    unfold(head, part, open);
  }
  // What answers a press or a key marks it as handled, so a scope inside another that listens too, as the page does after
  // start(), does not undo it. A row disabled with its reason (aria-disabled) answers neither.
  const headOf = (e) => (e.defaultPrevented || !e.target.closest ? null : e.target.closest('.rk-fold:not([aria-disabled="true"])'));
  const click = (e) => { const head = headOf(e); if (head) { e.preventDefault(); set(head, !isOpen(head)); } };
  const key = (e) => {
    const head = headOf(e), open = { ArrowRight: true, ArrowLeft: false }[e.key];
    if (!head || open === undefined || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isOpen(head) === open) return;
    e.preventDefault(); set(head, open);
  };
  scope.addEventListener('click', click); scope.addEventListener('keydown', key);
  return { set, destroy() { scope.removeEventListener('click', click); scope.removeEventListener('keydown', key); } };
}

// Tree -------------------------------------------------------------------------------------------------------------
// tree(el, { onShow, onToggle }): a hierarchy (ul.rk-tree of li, each its row first, then a ul of children). A click
// selects an item and shows it; the chevron or a double click opens and closes it. Keys: ↑ ↓, → opens or goes in,
// ← closes or goes up, Home End, Enter or Space shows, * opens the siblings, letters jump (typeAhead). One tab stop.
export function tree(el, { onShow = null, onToggle = null } = {}) {
  el.setAttribute('role', 'tree');
  function prepare(ul, level) {
    for (const li of ul.children) {
      if (li.tagName !== 'LI') continue;
      li.setAttribute('role', 'treeitem'); li.setAttribute('aria-level', String(level));
      li.style.setProperty('--_rk-level', String(level - 1));
      let row = li.firstElementChild;
      if (!row || row.tagName === 'UL') { row = document.createElement('span'); li.prepend(row); }
      row.classList.add('rk-tree-row');
      const sub = li.querySelector(':scope > ul');
      if (!row.querySelector(':scope > .rk-tree-twisty')) { const tw = document.createElement('span'); tw.className = 'rk-tree-twisty'; tw.setAttribute('aria-hidden', 'true'); row.prepend(tw); }
      if (sub) {
        sub.setAttribute('role', 'group');
        if (!li.hasAttribute('aria-expanded')) li.setAttribute('aria-expanded', 'false');
        sub.hidden = li.getAttribute('aria-expanded') !== 'true';
        prepare(sub, level + 1);
      } else li.removeAttribute('aria-expanded');
      if (!li.hasAttribute('aria-selected')) li.setAttribute('aria-selected', 'false');
      if (li.tabIndex !== 0) li.tabIndex = -1;
    }
  }
  prepare(el, 1);
  const all = () => [...el.querySelectorAll('[role=treeitem]')];
  const shownItems = () => all().filter((li) => !li.parentElement.closest('[role=group][hidden]'));
  const roving = (li) => { for (const x of all()) x.tabIndex = x === li ? 0 : -1; };
  roving(all().find((li) => li.getAttribute('aria-selected') === 'true') || all()[0]);
  const rowOf = (li) => li.querySelector(':scope > .rk-tree-row');
  const find = typeAhead();
  function expand(li, open) {
    const sub = li.querySelector(':scope > ul');
    if (!sub || (li.getAttribute('aria-expanded') === 'true') === open) return;
    unfold(li, sub, open);
    if (onToggle) onToggle(li, open);
  }
  function choose(li, show = true) {
    for (const x of all()) x.setAttribute('aria-selected', String(x === li));
    roving(li);
    if (show && onShow) onShow(li);
  }
  const click = (e) => {
    const row = e.target.closest('.rk-tree-row'), li = row && row.parentElement;
    if (!li || !el.contains(li)) return;
    if (e.target.closest('a[href]')) e.preventDefault();
    if (e.target.closest('.rk-tree-twisty') && li.hasAttribute('aria-expanded')) { expand(li, li.getAttribute('aria-expanded') !== 'true'); roving(li); li.focus({ preventScroll: true }); return; }
    choose(li); li.focus({ preventScroll: true });
  };
  const dbl = (e) => { const row = e.target.closest('.rk-tree-row'), li = row && row.parentElement; if (li && li.hasAttribute('aria-expanded') && !e.target.closest('.rk-tree-twisty')) expand(li, li.getAttribute('aria-expanded') !== 'true'); };
  const key = (e) => {
    const li = e.target.closest('[role=treeitem]');
    if (!li || e.target !== li || e.altKey || e.ctrlKey || e.metaKey) return;
    const list = shownItems(), i = list.indexOf(li), go = (x) => { if (x) { roving(x); x.focus(); } };
    const open = li.getAttribute('aria-expanded');
    if (e.key === 'ArrowDown') go(list[i + 1]);
    else if (e.key === 'ArrowUp') go(list[i - 1]);
    else if (e.key === 'Home') go(list[0]);
    else if (e.key === 'End') go(list[list.length - 1]);
    else if (e.key === 'ArrowRight') { if (open === 'false') expand(li, true); else if (open === 'true') go(li.querySelector(':scope > ul > li')); else return; }
    else if (e.key === 'ArrowLeft') { if (open === 'true') expand(li, false); else go(li.parentElement.closest('[role=treeitem]')); }
    else if (e.key === 'Enter' || e.key === ' ') choose(li);
    else if (e.key === '*') [...li.parentElement.children].forEach((x) => expand(x, true));
    else { const hit = find(e, list, li, (x) => rowOf(x).textContent); if (!hit) return; go(hit); }
    e.preventDefault();
  };
  el.addEventListener('click', click); el.addEventListener('dblclick', dbl); el.addEventListener('keydown', key);
  return {
    expand, select: choose,
    expandAll(open = true) { all().forEach((li) => expand(li, open)); },
    selected: () => all().find((li) => li.getAttribute('aria-selected') === 'true') || null,
    refresh() { prepare(el, 1); },
    destroy() { el.removeEventListener('click', click); el.removeEventListener('dblclick', dbl); el.removeEventListener('keydown', key); },
  };
}

// A live region says the same words again only once it has been empty: emptied, then written a moment later.
function speak(live, t) { live.textContent = ''; setTimeout(() => { live.textContent = t; }, 30); }

// Sortable ---------------------------------------------------------------------------------------------------------
// sortable(list, { items, handle, onMove }): items reordered by dragging their grip (.rk-grip, a button): the item
// lifts as a floating surface, the others make room, and on release everything settles (FLIP). Keys on the grip:
// Space or Enter picks the item up, ↑ ↓ move it, Space or Enter puts it down, Escape puts it back; Alt+↑ ↓ moves it
// at once. Each move is said in a live region. onMove(from, to, item) after a move.
export function sortable(list, { items = ':scope > li', handle = '.rk-grip', onMove = null } = {}) {
  const all = () => [...list.querySelectorAll(items)];
  const itemOf = (n) => all().find((it) => it.contains(n)) || null;
  const live = document.createElement('span');
  live.className = 'rk-sr'; live.setAttribute('role', 'status');
  list.after(live);
  const say = (t) => speak(live, t);
  const name = (it) => (it.querySelector('b, a, span:not(.rk-grip)') || it).textContent.trim();
  let drag = null, grabbed = null, moving = false;
  function flip(change) {
    const els = all(), before = new Map(els.map((x) => [x, x.getBoundingClientRect().top]));
    change();
    const d = ms('--rk-duration-moderate');
    if (!d) return;
    for (const x of els) { const dy = before.get(x) - x.getBoundingClientRect().top; if (dy) x.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: d, easing: css('--rk-ease-base') }); }
  }
  function moveTo(item, to) {
    const els = all(), from = els.indexOf(item);
    if (to === from || to < 0 || to >= els.length) return false;
    const grip = item.querySelector(handle), had = grip && document.activeElement === grip;
    moving = true;                                                     // moving the node blurs it for a moment
    flip(() => { const rest = els.filter((x) => x !== item); if (to >= rest.length) rest[rest.length - 1].after(item); else rest[to].before(item); });
    if (had) grip.focus({ preventScroll: true });
    moving = false;
    if (onMove) onMove(from, to, item);
    return true;
  }
  const down = (e) => {
    const grip = e.target.closest(handle), item = grip && itemOf(grip);
    if (!item || e.button !== 0 || grabbed) return;
    e.preventDefault();
    const els = all();
    drag = { item, grip, id: e.pointerId, y: e.clientY, from: els.indexOf(item), to: els.indexOf(item), rects: els.map((x) => x.getBoundingClientRect()), els, moved: false };
    grip.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved) { if (Math.abs(dy) < 4) return; drag.moved = true; drag.item.setAttribute('data-rk-dragging', ''); list.setAttribute('data-rk-sorting', ''); }
    drag.item.style.transform = `translateY(${dy}px)`;
    const r = drag.rects[drag.from], mid = r.top + r.height / 2 + dy, h = r.height + (drag.rects[1] ? Math.max(0, drag.rects[1].top - drag.rects[0].bottom) : 0);
    let to = drag.from;
    drag.rects.forEach((x, i) => { const m = x.top + x.height / 2; if (i > drag.from && mid > m) to = i; if (i < drag.from && mid < m && to === drag.from) to = i; });
    if (to < drag.from) { const first = drag.rects.findIndex((x, i) => i < drag.from && mid < x.top + x.height / 2); to = first; }
    drag.to = to;
    drag.els.forEach((x, i) => { if (x === drag.item) return; const shift = drag.from < to && i > drag.from && i <= to ? -h : drag.from > to && i >= to && i < drag.from ? h : 0; x.style.transform = shift ? `translateY(${shift}px)` : ''; });
  };
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { item, from, to, moved, els } = drag, cancel = e.type === 'pointercancel';
    drag = null;
    if (!moved) return;
    const before = new Map(els.map((x) => [x, x.getBoundingClientRect().top]));
    els.forEach((x) => { x.style.transform = ''; });
    item.removeAttribute('data-rk-dragging'); list.removeAttribute('data-rk-sorting');
    if (!cancel && to !== from) { const rest = els.filter((x) => x !== item); if (to >= rest.length) rest[rest.length - 1].after(item); else rest[to].before(item); }
    const d = ms('--rk-duration-moderate');
    if (d) for (const x of els) { const dy = before.get(x) - x.getBoundingClientRect().top; if (dy) x.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: d, easing: css('--rk-ease-base') }); }
    if (!cancel && to !== from) { if (onMove) onMove(from, to, item); say(tx('position', name(item), to + 1, els.length)); }
  };
  const key = (e) => {
    const grip = e.target.closest(handle), item = grip && itemOf(grip);
    if (!item) return;
    const els = all(), i = els.indexOf(item);
    if (grabbed === item) {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); if (moveTo(item, i + (e.key === 'ArrowUp' ? -1 : 1))) say(tx('position', '', all().indexOf(item) + 1, els.length)); }
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); grabbed.removeAttribute('data-rk-grabbed'); grip.setAttribute('aria-pressed', 'false'); grabbed = null; say(tx('putDown', name(item), i + 1, els.length)); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); moveTo(item, +item.dataset.rkFrom); item.removeAttribute('data-rk-grabbed'); grip.setAttribute('aria-pressed', 'false'); grabbed = null; say(tx('putBack', name(item))); }
      return;
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); if (moveTo(item, i + (e.key === 'ArrowUp' ? -1 : 1))) say(tx('position', name(item), all().indexOf(item) + 1, els.length)); return; }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault(); grabbed = item; item.dataset.rkFrom = String(i); item.setAttribute('data-rk-grabbed', ''); grip.setAttribute('aria-pressed', 'true');
      say(tx('pickedUp', name(item), i + 1, els.length));
    }
  };
  const blur = (e) => { if (grabbed && !moving && !grabbed.contains(e.relatedTarget)) { grabbed.removeAttribute('data-rk-grabbed'); const g = grabbed.querySelector(handle); if (g) g.setAttribute('aria-pressed', 'false'); grabbed = null; } };
  function prepare() { for (const it of all()) { const g = it.querySelector(handle); if (g) { g.setAttribute('aria-pressed', 'false'); if (!g.getAttribute('aria-label')) g.setAttribute('aria-label', tx('move', name(it))); } } }
  prepare();
  list.addEventListener('pointerdown', down); list.addEventListener('pointermove', move);
  list.addEventListener('pointerup', end); list.addEventListener('pointercancel', end);
  list.addEventListener('keydown', key); list.addEventListener('focusout', blur);
  return {
    move: moveTo, refresh: prepare,
    destroy() {
      list.removeEventListener('pointerdown', down); list.removeEventListener('pointermove', move); list.removeEventListener('pointerup', end);
      list.removeEventListener('pointercancel', end); list.removeEventListener('keydown', key); list.removeEventListener('focusout', blur); live.remove();
    },
  };
}

// Steps ---------------------------------------------------------------------------------------------------------------
// steps(el, { at }): the words of a flow's steps in one row (docs/navigation.md, "The steps of a flow"): el holds an
// ol, one li per step. Those behind have a check and are read as done, the one at hand is aria-current="step". Where
// the words do not fit on one line, two lines say it instead: "step 2 of 4", "next: Release". at counts from 0; the
// number of steps says that all are done. The row shows where someone is; it takes no press.
export function steps(el, { at = 0 } = {}) {
  const row = el.querySelector(':scope > ol'), items = () => [...row.children], tickOf = (li) => li.querySelector(':scope > .rk-steps-tick');
  const parts = () => items().flatMap((li) => [...li.children]);         // each word, and the checks: what glides
  const short = document.createElement('div');
  let run = 0, waiting = [];
  short.className = 'rk-steps-short';
  short.innerHTML = '<p class="rk-kicker"></p><p class="rk-meta"></p>';
  el.append(short);
  // The row keeps its place unseen while the two lines show, so its words are measured the same way either time. It is
  // the row that is observed: the two lines change the height of el, and an observer that did so to its own would loop.
  const fit = () => { const tops = new Set(items().map((li) => li.offsetTop)); el.toggleAttribute('data-rk-short', tops.size > 1); };
  const ro = new ResizeObserver(fit);
  ro.observe(row);
  function newTick() {
    const t = document.createElement('span');
    t.className = 'rk-steps-tick'; t.setAttribute('role', 'img'); t.setAttribute('aria-label', tx('stepDone')); t.setAttribute('data-rk-motion', 'inline');
    return t;
  }
  function wrapWord(li) {
    if (li.querySelector(':scope > .rk-steps-word')) return;
    const word = document.createElement('span');
    word.className = 'rk-steps-word'; word.append(...li.childNodes); li.append(word);
  }
  // Draws the row as it is at this step; returns the checks that are new.
  function draw() {
    return items().flatMap((li, i) => {
      wrapWord(li);
      if (i === at) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      const old = tickOf(li);
      if (i >= at && old) old.remove();
      if (i >= at || old) return [];
      li.prepend(newTick());
      return [tickOf(li)];
    });
  }
  function drawShort() {
    const list = items(), next = list[at + 1];
    short.firstChild.textContent = tx('stepOf', Math.min(at + 1, list.length), list.length);
    short.lastChild.textContent = next ? tx('stepNext', next.textContent.replace(/\s+/g, ' ').trim()) : tx(at < list.length ? 'stepLast' : 'stepDone');
  }
  const fadesOf = (part) => part.getAnimations().filter((a) => a.effect.getKeyframes().some((k) => k.opacity !== undefined));
  // A check that was leaving and stays after all comes back from where it stands, or goes on waiting for its room. Its
  // leaving goes first in either case: it holds its end, unseen, for good.
  function comeBack(tick) {
    const fades = fadesOf(tick), stands = +getComputedStyle(tick).opacity;
    fades.filter((a) => !waiting.includes(a)).forEach((a) => a.cancel());
    if (stands === 1 || waiting.some((a) => a.effect.target === tick)) return;
    tick.animate([{ opacity: stands }, { opacity: 1 }], { duration: timeFor(ms('--rk-duration-short'), 1 - stands), easing: css('--rk-ease-landing') });
  }
  // As in any one-line bar (motion.md, "Arriving, leaving"): a check that goes fades first, then the words close the gap;
  // for one that comes they make room first, then it fades in.
  async function move() {
    const mine = ++run, going = items().slice(at).map(tickOf).filter(Boolean);
    drawShort();
    items().slice(0, at).map(tickOf).filter(Boolean).forEach(comeBack);
    if (going.length && ms('--rk-duration-quick')) await Promise.all(going.map(leave));
    if (mine !== run) return;
    const settled = reflow(row, () => {
      for (const tick of draw()) { const a = arrival(tick); if (a) { a.pause(); waiting.push(a); } }
    }, { items: parts, size: false });
    fit();
    await settled;
    if (mine !== run) return;
    waiting.forEach((a) => a.play());
    waiting = [];
  }
  draw(); drawShort(); fit();
  return {
    get at() { return at; },
    go(to) {
      const n = Math.max(0, Math.min(items().length, to));
      if (n === at) return;
      at = n;
      move();
    },
    destroy() {
      run += 1; ro.disconnect(); short.remove(); el.removeAttribute('data-rk-short');
      items().forEach((li) => { const word = li.querySelector(':scope > .rk-steps-word'); if (word) li.replaceChildren(...word.childNodes); });
    },
  };
}

// Copyable -----------------------------------------------------------------------------------------------------------
// copyable(el, { toaster, text }): a statement block of values meant to be copied, such as versions, ids or
// diagnostics, or a block of code (.rk-code) (docs/typography.md). It takes focus as one stop and is named by its own
// text, so it is read as it stands; a hint at its end says the key. Ctrl/Cmd+C copies it whole as plain lines (text,
// else one per line it shows), and the toaster says "copied". A refusal is said at the block, which is still on screen
// (states.md): the hint turns into "not copied" in a field error's tone (forms.md) for as long as a toast would stand
// (timing.toast), said once in a live region after the block. A selection in it is the platform's to copy. Each line
// stays one line, cut with an ellipsis, and shows the overflow tip while it is cut.
// Code keeps its lines and scrolls sideways instead: the pre is the focus stop, named by the kicker, and a quiet button
// "copy" stands beside the kicker. Pressed, its word says "copied" for timing.level; no hint tells the key.
export function copyable(el, { toaster = null, text = null } = {}) {
  const pre = el.matches('.rk-code') ? el.querySelector(':scope > pre') : null, stop = pre || el;
  const hint = document.createElement('p');
  hint.className = 'rk-hint';
  const live = document.createElement('span');
  live.className = 'rk-sr'; live.setAttribute('role', 'status');
  const tipped = pre ? [] : [...el.children].filter((c) => !c.hasAttribute('data-rk-tip'));
  tipped.forEach((c) => c.setAttribute('data-rk-tip', 'overflow'));
  el.append(hint);
  el.after(live);
  el.setAttribute('data-rk-copyable', '');
  if (!stop.hasAttribute('tabindex')) stop.tabIndex = 0;
  if (!stop.hasAttribute('role')) stop.setAttribute('role', 'group');
  const kicker = pre && el.querySelector(':scope > .rk-kicker'), name = kicker || stop;
  if (!stop.hasAttribute('aria-label') && !stop.hasAttribute('aria-labelledby')) {
    if (!name.id) name.id = uid('rk-copy');
    stop.setAttribute('aria-labelledby', name.id);
  }
  const button = pre ? copyButton(kicker) : null;
  if (button) { pre.before(button); button.addEventListener('click', () => copy(true)); }
  let back = 0;
  function rest() {
    clearTimeout(back);
    hint.textContent = pre ? '' : tx('copyHint', keysText('Control+C Meta+C'));
    delete hint.dataset.status;
    live.textContent = '';
    if (button) button.removeAttribute('data-rk-copied');
  }
  function refused() {
    clearTimeout(back);
    if (button) button.removeAttribute('data-rk-copied');
    hint.textContent = tx('notCopied');
    hint.dataset.status = 'error';
    speak(live, tx('notCopied'));
    back = setTimeout(rest, ms('--rk-duration-toast'));
  }
  function said() {
    button.setAttribute('data-rk-copied', '');
    speak(live, tx('copied'));
    back = setTimeout(rest, ms('--rk-duration-level'));
  }
  rest();
  // A line end after the last line would run a command as it is pasted into a terminal.
  const lines = () => (pre ? pre.textContent.replace(/\r?\n$/, '') : [...el.children].filter((c) => c !== hint && !c.hidden).map((c) => c.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'));
  async function copy(pressed) {
    try { await navigator.clipboard.writeText(typeof text === 'function' ? text() : text || lines()); }
    catch { refused(); return; }                                    // no clipboard here: not a secure page, or refused
    rest();
    if (button && (pressed || !toaster)) said();
    else if (toaster) toaster.show(tx('copied'), { key: 'rk-copy', from: el });
  }
  const key = (e) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'c') return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.containsNode(el, true)) return;
    e.preventDefault();
    copy(false);
  };
  el.addEventListener('keydown', key);
  return {
    destroy() {
      clearTimeout(back);
      el.removeEventListener('keydown', key); hint.remove(); live.remove(); el.removeAttribute('data-rk-copyable');
      if (button) button.remove();
      tipped.forEach((c) => c.removeAttribute('data-rk-tip'));
    },
  };
}
// The button of a block of code. Both its words lie in one place, one of them hidden, so it never changes its width; it is
// named with the block ("copy, set up"), since a page may hold several.
function copyButton(kicker) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'rk-btn rk-btn--quiet rk-code-copy'; b.id = uid('rk-copy');
  for (const word of ['copy', 'copied']) { const w = document.createElement('span'); w.textContent = tx(word); b.append(w); }
  if (kicker) b.setAttribute('aria-labelledby', `${b.id} ${kicker.id}`);
  return b;
}

// Removable ----------------------------------------------------------------------------------------------------------
// removable(list, { items, onRemove }): entries a person may remove, each removal reversible (docs/collections.md).
// Three ways, all calling onRemove(item, { left }): a button marked data-rk-remove inside the entry; Delete (or ⌫,
// outside a text field) on the entry focus is in; and dragging the entry towards its trailing edge, a shortcut beside
// the other two. Focus that was in the removed entry moves to the next entry, or the one before at the end; when none
// is left, to the tab stop before the list, else to the place's focus fallback. A control that empties the list and
// hides with it ("dismiss all") calls focusBefore() for the same. Dragged, the entry follows the pointer sideways; let
// go past half its width it leaves that way (left: true: it has gone from sight, so remove it at once, with no
// leave() of its own), else it glides back. A drag starts only sideways and never from the window's edges, where a
// phone's back gesture begins; a click that ends one is cancelled, so dragging never activates.
export function removable(list, { items = ':scope > li, :scope > tr', onRemove = () => {} } = {}) {
  const entries = () => [...list.querySelectorAll(items)].filter((x) => !x.hidden);
  const entryOf = (t) => { const x = t && t.closest && t.closest(items.split(',').map((s) => s.trim().replace(/^:scope > /, '')).join(', ')); return x && list.contains(x) && entries().includes(x) ? x : null; };
  const away = () => (getComputedStyle(list).direction === 'rtl' ? -1 : 1);
  const focusable = (x) => (x.matches('[tabindex], a[href], button') ? x : x.querySelector('[tabindex]:not([tabindex="-1"]), a[href], button:not([data-rk-remove])') || x);
  function remove(item, left) {
    const all = entries(), i = all.indexOf(item), next = all[i + 1] || all[i - 1] || null;
    const hadFocus = item.contains(document.activeElement);
    onRemove(item, { left });
    if (!hadFocus) return;
    const rest = entries().filter((x) => x !== item), to = next && next.isConnected ? next : rest[Math.min(i, rest.length - 1)];
    if (!to) { focusBefore(); return; }
    const f = focusable(to); if (f.tabIndex < 0 && !f.hasAttribute('tabindex')) f.tabIndex = -1; f.focus();
  }
  const focusBefore = () => focusStopBefore(list);
  const click = (e) => {
    const b = e.target.closest && e.target.closest('[data-rk-remove]'), item = b && entryOf(b);
    if (item) { e.preventDefault(); remove(item, false); }
  };
  const key = (e) => {
    if ((e.key !== 'Delete' && e.key !== 'Backspace') || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || isEditable(e.target)) return;
    const item = entryOf(e.target);
    if (!item) return;
    e.preventDefault(); remove(item, false);
  };
  let drag = null, swallow = false;
  const down = (e) => {
    if (e.button !== 0 || drag) return;
    const item = entryOf(e.target);
    if (!item || e.target.closest('a, button, input, select, textarea, label, .rk-grip, [data-rk-remove]')) return;
    const edge = px('--rk-space-l');
    if (e.pointerType !== 'mouse' && (e.clientX < edge || e.clientX > innerWidth - edge)) return;
    drag = { item, id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, on: false, trail: [] };
  };
  const move = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { drag = null; return; }      // a scroll, not a drag
      if (dx * away() < 8 || Math.abs(dx) <= Math.abs(dy)) return;
      drag.on = true;
      try { list.setPointerCapture(e.pointerId); } catch { /* the pointer has gone */ }
      for (const a of drag.item.getAnimations()) a.cancel();
    }
    drag.dx = Math.max(0, dx * away()) * away();
    drag.trail = trailOf(drag.trail, e.timeStamp, e.clientX);
    drag.item.style.transform = `translateX(${drag.dx}px)`;
  };
  // A finger's speed as it lets go, in px/ms towards the way out; a mouse has none, half the way decides for it.
  const momentum = (e) => (e.pointerType === 'mouse' ? 0 : speedOf(drag.trail, e.timeStamp, e.clientX) * away());
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { item, dx, on } = drag, speed = momentum(e), flick = num('--rk-flick-speed');
    drag = null;
    if (!on) return;
    swallow = true; setTimeout(() => { swallow = false; });
    const w = item.getBoundingClientRect().width, way = Math.min(1, Math.abs(dx) / w);
    const gone = e.type === 'pointerup' && (Math.abs(speed) >= flick ? speed > 0 : way > 0.5);
    item.style.transform = '';
    const from = `translateX(${dx}px)`;
    if (gone) {
      const d = timeFor(ms('--rk-duration-quick'), 1 - way);
      if (d) item.animate([{ transform: from, opacity: 1 }, { transform: `translateX(${away() * w}px)`, opacity: 0 }], { duration: d, easing: css('--rk-ease-out'), fill: 'forwards' }).finished.then(() => remove(item, true), () => {});
      else { item.style.opacity = '0'; remove(item, true); }
    } else {
      const d = timeFor(ms('--rk-duration-short'), way);
      if (d) item.animate([{ transform: from }, { transform: 'none' }], { duration: d, easing: css('--rk-ease-base') });
    }
  };
  const stopClick = (e) => { if (swallow) { e.preventDefault(); e.stopImmediatePropagation(); swallow = false; } };
  list.setAttribute('data-rk-removable', '');
  list.addEventListener('click', click); list.addEventListener('keydown', key);
  list.addEventListener('pointerdown', down); list.addEventListener('pointermove', move);
  list.addEventListener('pointerup', end); list.addEventListener('pointercancel', end);
  list.addEventListener('click', stopClick, true);
  return {
    remove: (item) => remove(item, false),
    focusBefore,
    destroy() {
      list.removeAttribute('data-rk-removable');
      list.removeEventListener('click', click); list.removeEventListener('keydown', key);
      list.removeEventListener('pointerdown', down); list.removeEventListener('pointermove', move);
      list.removeEventListener('pointerup', end); list.removeEventListener('pointercancel', end);
      list.removeEventListener('click', stopClick, true);
    },
  };
}

// Virtual list -----------------------------------------------------------------------------------------------------
// virtual(el, { count, render, onShow, onChange, appbar, label }): a list of any length in a .rk-virtual scroller
// with a bounded height. Only the rows in view (and a few more) exist; render(i, row) fills a row. It is one tab stop
// (a listbox; the active row by aria-activedescendant) chosen like select(): a click selects and shows,
// Ctrl/Cmd+click starts the selection mode, Shift takes a range, Ctrl/Cmd+A all, Escape ends the mode. ↑ ↓ PageUp
// PageDown Home End move, and letters jump (typeAhead) by text(i), an item's words; without it, by the text render()
// writes into a row that is not shown (once per item, until refresh()). A row is the density's control height.
export function virtual(el, { count = 0, render, text = null, onShow = null, onChange = null, appbar = null, label = '' } = {}) {
  const id = uid('rk-virtual');
  el.setAttribute('role', 'listbox'); el.setAttribute('aria-multiselectable', 'true'); el.tabIndex = 0;
  if (label) el.setAttribute('aria-label', label);
  const body = document.createElement('div');
  body.className = 'rk-virtual-body';
  el.replaceChildren(body);
  let n = count, h = 0, first = 0, last = 0, active = -1, anchor = -1, mode = false, frame = 0;
  const sel = new Set(), find = typeAhead(), words = new Map();
  const textAt = (i) => {
    if (text) return text(i);
    if (!words.has(i)) { const row = document.createElement('div'); render(i, row); words.set(i, row.textContent); }
    return words.get(i);
  };
  function paint(force = false) {
    frame = 0;
    h = px('--rk-control-height') || 44;
    body.style.height = `${n * h}px`;
    const top = el.scrollTop, vh = el.clientHeight || 400, over = 6;
    const a = Math.max(0, Math.floor(top / h) - over), b = Math.min(n, Math.ceil((top + vh) / h) + over);
    if (force || a !== first || b !== last) {
      const rows = [];
      for (let i = a; i < b; i++) {
        const row = document.createElement('div');
        row.className = 'rk-virtual-row'; row.id = `${id}-${i}`; row.dataset.index = String(i);
        row.setAttribute('role', 'option'); row.setAttribute('aria-posinset', String(i + 1)); row.setAttribute('aria-setsize', String(n));
        row.setAttribute('data-rk-press', '');
        row.style.top = `${i * h}px`;
        render(i, row);
        rows.push(row);
      }
      body.replaceChildren(...rows);
      first = a; last = b;
    }
    mark();
  }
  function mark() {
    for (const row of body.children) {
      const i = +row.dataset.index;
      row.setAttribute('aria-selected', String(sel.has(i)));
      row.toggleAttribute('data-rk-active', i === active);
    }
    if (active >= first && active < last) el.setAttribute('aria-activedescendant', `${id}-${active}`); else el.removeAttribute('aria-activedescendant');
  }
  const queue = () => { if (!frame) frame = requestAnimationFrame(() => paint()); };
  function sync() {
    if (!sel.size) mode = false;
    el.toggleAttribute('data-rk-selecting', mode);
    if (appbar) selectionMode(appbar, el, mode, sel.size);
    mark();
    const list = [...sel].sort((x, y) => x - y);
    if (onChange) onChange(list, { mode });
    el.dispatchEvent(new CustomEvent('rk:selectionchange', { bubbles: true, detail: { count: sel.size, mode, indices: list } }));
  }
  function reveal(i) {
    const top = i * h, bottom = top + h;
    if (top < el.scrollTop) el.scrollTop = top; else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
    paint();
  }
  function only(i, { show = true } = {}) { mode = false; sel.clear(); if (i >= 0) sel.add(i); active = anchor = i; sync(); if (show && i >= 0 && onShow) onShow(i); }
  function toggle(i) { mode = true; if (sel.has(i)) sel.delete(i); else sel.add(i); active = anchor = i; sync(); }
  function range(i, add) { const a = anchor < 0 ? i : anchor; if (!add) sel.clear(); for (let k = Math.min(a, i); k <= Math.max(a, i); k++) sel.add(k); mode = sel.size > 1; active = i; sync(); }
  function act(i, { add = false, extend = false } = {}) { if (extend) range(i, add || mode); else if (add || mode) toggle(i); else only(i); }
  const click = (e) => {
    const row = e.target.closest('.rk-virtual-row');
    if (!row || e.button !== 0) return;
    act(+row.dataset.index, { add: e.ctrlKey || e.metaKey, extend: e.shiftKey });
    el.focus({ preventScroll: true });
  };
  const key = (e) => {
    if (e.target !== el || e.altKey) return;
    const page = Math.max(1, Math.floor(el.clientHeight / h) - 1);
    const to = { ArrowDown: active + 1, ArrowUp: active - 1, PageDown: active + page, PageUp: active - page, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      const i = Math.max(0, Math.min(n - 1, active < 0 ? 0 : to));
      if (e.shiftKey) range(i, mode); else { active = i; mark(); }
      reveal(i);
      return;
    }
    if ((e.key === ' ' || e.key === 'Enter') && active >= 0) { e.preventDefault(); act(active, { add: e.ctrlKey || e.metaKey, extend: e.shiftKey }); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); mode = true; for (let i = 0; i < n; i++) sel.add(i); sync(); }
    else {
      const hit = find(e, Array.from({ length: n }, (_, i) => i), active, textAt);
      if (hit !== null) { e.preventDefault(); active = hit; mark(); reveal(hit); }
    }
  };
  const focus = () => { if (active < 0 && n) { active = Math.min(n - 1, Math.floor(el.scrollTop / (h || 1))); mark(); } };
  const offEsc = keys.on(20, (e) => {
    if (e.key !== 'Escape' || !mode || (!el.contains(e.target) && !(appbar && appbar.contains(e.target)))) return false;
    sel.clear(); sync(); return true;
  });
  const clearClick = (e) => { if (e.target.closest('[data-rk-clear]') && mode) { sel.clear(); sync(); } };
  const ro = new ResizeObserver(() => paint(true));
  ro.observe(el);
  const dens = () => paint(true);
  el.addEventListener('scroll', queue, { passive: true });
  el.addEventListener('click', click); el.addEventListener('keydown', key); el.addEventListener('focus', focus);
  document.addEventListener('rk:prefs', dens);
  if (appbar) appbar.addEventListener('click', clearClick);
  paint(true);
  return {
    refresh(count = n) { n = count; words.clear(); for (const i of [...sel]) if (i >= n) sel.delete(i); if (active >= n) active = n - 1; paint(true); sync(); },
    scrollTo(i) { active = i; reveal(i); },
    selected: () => [...sel].sort((x, y) => x - y),
    only, clear() { sel.clear(); sync(); },
    get mode() { return mode; },
    get count() { return n; },
    destroy() {
      ro.disconnect(); offEsc(); el.removeEventListener('scroll', queue); el.removeEventListener('click', click); el.removeEventListener('keydown', key);
      el.removeEventListener('focus', focus); document.removeEventListener('rk:prefs', dens);
      if (appbar) { appbar.removeEventListener('click', clearClick); selectionMode(appbar, el, false, 0); }
    },
  };
}

// Undo history -----------------------------------------------------------------------------------------------------
// undoStack({ toaster, limit }): actions that can be taken back. do({ label, run, undo, redo, by }) runs and remembers
// one (by: the program that took it, else the person); its toast offers undo. Ctrl/Cmd+Z undoes the last (outside text
// fields), Ctrl/Cmd+Shift+Z or Ctrl+Y redoes; an undo's toast offers redo. entries() lists them for a history view.
// rk:historychange on document after each change.
export function undoStack({ toaster: toasts = null, limit = 50 } = {}) {
  const done = [], undone = [];
  const fire = () => document.dispatchEvent(new CustomEvent('rk:historychange', { detail: { undo: done.length ? done[done.length - 1].label : null, redo: undone.length ? undone[undone.length - 1].label : null } }));
  const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  async function doIt({ label, run, undo, redo = run, by = '' }) {
    await run();
    done.push({ label, undo, redo, by, at: Date.now() });
    if (done.length > limit) done.shift();
    undone.length = 0;
    if (toasts) toasts.show(label, { key: `rk-history-${label}`, undo: () => undoIt() });
    fire();
  }
  async function undoIt() {
    const e = done.pop();
    if (!e) { if (toasts) toasts.show(tx('nothingToUndo'), { key: 'rk-history-none' }); return false; }
    await e.undo();
    undone.push(e);
    // A program's step starts with the program's name, which keeps its capital.
    if (toasts) toasts.show(tx('undone', e.by ? e.label : lower(e.label)), { key: `rk-history-undone-${e.label}`, undo: () => redoIt(), action: 'redo' });
    fire();
    return true;
  }
  async function redoIt() {
    const e = undone.pop();
    if (!e) return false;
    await e.redo();
    done.push(e);
    if (toasts) toasts.show(e.label, { key: `rk-history-${e.label}`, undo: () => undoIt() });
    fire();
    return true;
  }
  const off = keys.on(4, (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || isEditable(e.target)) return false;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { if (!done.length) return false; undoIt(); return true; }
    if ((k === 'z' && e.shiftKey) || (k === 'y' && !isMac)) { if (!undone.length) return false; redoIt(); return true; }
    return false;
  });
  return {
    do: doIt, undo: undoIt, redo: redoIt,
    get canUndo() { return done.length > 0; },
    get canRedo() { return undone.length > 0; },
    entries: () => [...done.map((e) => ({ label: e.label, by: e.by, at: e.at, done: true })), ...undone.slice().reverse().map((e) => ({ label: e.label, by: e.by, at: e.at, done: false }))],
    clear() { done.length = 0; undone.length = 0; fire(); },
    destroy() { off(); },
  };
}

// Live contract ----------------------------------------------------------------------------------------------------
// live(region, { stale, age, hold }): a region of live values keeps its promise. It says how fresh it is (.rk-age:
// "updated 4 s ago"); with no update or heartbeat for stale (timing.stale) it is stale, and offline when told, and
// says that too (data-rk-live = fresh | stale | offline). While the pointer rests on it or focus is in it, it holds
// still (data-rk-held): updates wait, a button says how many, and they apply when it is let go or the button is
// pressed. update(apply, key) applies or queues one (the same key replaces a waiting one); beat() is a heartbeat
// without a change.
export function live(region, { stale = 0, age = region.querySelector('.rk-age'), hold = true } = {}) {
  let last = Date.now(), held = false, offline = false, waiting = [];
  const limit = () => stale || ms('--rk-duration-stale') || 30000;
  const more = document.createElement('button');
  more.type = 'button'; more.className = 'rk-btn rk-btn--quiet rk-live-more'; more.hidden = true;
  (age || region).after(more);
  const ago = (d) => { const s = Math.round(d / 1000); return s < 5 ? tx('justNow') : s < 60 ? tx('secondsAgo', s) : s < 3600 ? tx('minutesAgo', Math.floor(s / 60)) : tx('at', clock(new Date(Date.now() - d))); };
  const staleFor = (d) => { const s = Math.round(d / 1000); return tx('staleFor', s, Math.floor(s / 60), clock(new Date(Date.now() - d))); };
  const state = () => (offline ? 'offline' : Date.now() - last > limit() ? 'stale' : 'fresh');
  function paint() {
    const s = state(), since = Date.now() - last;
    if (region.dataset.rkLive !== s) region.dataset.rkLive = s;
    if (age) age.textContent = s === 'offline' ? tx('offlineSince', ago(since)) : s === 'stale' ? staleFor(since) : held ? tx('heldUpdated', ago(since)) : tx('updated', ago(since));
    more.hidden = !waiting.length;
    more.textContent = tx('updatesWaiting', waiting.length);
  }
  function flush() { const list = waiting; waiting = []; list.forEach((w) => w.apply()); paint(); }
  function update(apply, key = null) {
    last = Date.now();
    if (held && hold) { if (key) waiting = waiting.filter((w) => w.key !== key); waiting.push({ apply, key }); } else apply();
    paint();
  }
  const setHeld = (v) => { if (held === v) return; held = v; region.toggleAttribute('data-rk-held', v); if (!v) flush(); else paint(); };
  let pointer = false, focusIn = false;
  const enter = (e) => { if (e.pointerType !== 'touch') { pointer = true; setHeld(true); } };
  const leave = (e) => { if (e.pointerType !== 'touch') { pointer = false; setHeld(focusIn); } };
  const fin = () => { focusIn = true; setHeld(true); };
  const fout = (e) => { if (!region.contains(e.relatedTarget) && e.relatedTarget !== more) { focusIn = false; setHeld(pointer); } };
  const tick = setInterval(paint, 1000);
  if (hold) { region.addEventListener('pointerenter', enter); region.addEventListener('pointerleave', leave); region.addEventListener('focusin', fin); region.addEventListener('focusout', fout); }
  more.addEventListener('click', flush);
  paint();
  return {
    update, flush,
    beat() { last = Date.now(); paint(); },
    offline(v = true) { offline = v; if (!v) last = Date.now(); paint(); },
    get state() { return state(); },
    get held() { return held; },
    get waiting() { return waiting.length; },
    destroy() {
      clearInterval(tick); more.remove();
      region.removeEventListener('pointerenter', enter); region.removeEventListener('pointerleave', leave); region.removeEventListener('focusin', fin); region.removeEventListener('focusout', fout);
    },
  };
}

// Chat -------------------------------------------------------------------------------------------------------------
// chat(el, { onSend, onStop, me }): a conversation as rows, oldest first (docs/live.md, "A conversation"). el holds the
// log (.rk-chat-log) and a form with a textarea and one button, which says "send", and "stop" while an answer grows.
export function chat(el, opts = {}) {
  const o = { onSend: null, onStop: null, me: '', ...opts };
  const log = el.querySelector('.rk-chat-log'), form = el.querySelector('form'), field = form.querySelector('textarea'), button = form.querySelector('button');
  const posts = () => [...log.querySelectorAll(':scope > .rk-post')];
  // Both words stand in the button, one unseen, so it is as wide for the one as for the other.
  const [sendWord, stopWord] = ['send', 'stop'].map((key) => Object.assign(document.createElement('span'), { textContent: tx(key) }));
  button.replaceChildren(sendWord, stopWord);
  const more = Object.assign(document.createElement('button'), { type: 'button', className: 'rk-btn rk-btn--quiet rk-live-more', textContent: tx('newBelow'), hidden: true });
  log.after(more);
  const say = Object.assign(document.createElement('span'), { className: 'rk-sr' });
  say.setAttribute('role', 'status'); el.append(say);
  // The log speaks through the status alone: a live log would read an answer word by word.
  log.setAttribute('role', 'log'); log.setAttribute('aria-live', 'off');
  if (!log.hasAttribute('tabindex')) log.tabIndex = 0;
  posts().forEach((post) => { post.tabIndex = -1; });
  let run = null, following = true, lastTop = 0, lastEnd = 0, unsaid = [], turned = -Infinity;

  const showRunning = (since = performance.now()) => { turned = since; sendWord.style.visibility = run ? 'hidden' : ''; stopWord.style.visibility = run ? '' : 'hidden'; };
  const end = () => log.scrollHeight - log.clientHeight, gap = () => end() - log.scrollTop;
  const row = () => parseFloat(getComputedStyle(log).lineHeight) || 24;
  // A platform that bounces tells of places past the end; coming back from there is no scroll up.
  const top = () => Math.min(log.scrollTop, end());
  function noted() { lastTop = top(); lastEnd = end(); }
  function toEnd() { following = true; more.hidden = true; log.scrollTop = log.scrollHeight; noted(); }
  // A scroll up whose event is still to come counts already, and a list that stands at its end is not set there again:
  // WebKit drops the scroll that has just begun when the script sets a place, so a fast answer would swallow the wheel.
  function grew() {
    scrolled();
    if (!following) { if (gap() > 1) more.hidden = false; return; }
    if (gap() > 0) toEnd(); else noted();
  }
  // Any scroll up stops following at once, so a growing answer never pulls against the hand. A list that got shorter or
  // taller moves up by itself, to its end: that is no scroll. Nor is the late word of a place the script itself set.
  const scrolled = () => {
    if (top() === lastTop) return;
    const left = gap(), clamped = left <= 1 && end() < lastEnd, up = top() < lastTop && !clamped;
    noted();
    if (up) following = false; else if (left <= row()) toEnd();
  };
  // Focus on an earlier post holds the list; once it leaves with the end in view, the end is followed again.
  const focused = (e) => { if (posts().slice(0, -1).includes(e.target)) following = false; };
  const unfocused = (e) => { if (document.hasFocus() && !log.contains(e.relatedTarget) && gap() <= 1) toEnd(); };
  // Posts that come together are said in one go: the status holds one text, and the later would take the earlier's place
  // unheard. Emptied first, it says the same words again too.
  function tell(line) {
    if (unsaid.push(line) > 1) return;
    say.textContent = '';
    setTimeout(() => { say.textContent = unsaid.splice(0).join('\n'); }, 30);
  }
  const showNew = () => { toEnd(); log.focus({ preventScroll: true }); };

  const paragraph = (post) => post.querySelector('.rk-post-text').appendChild(document.createElement('p'));
  function addPost(by, when) {
    const post = document.createElement('div'), head = document.createElement('p'), name = document.createElement('b'), meta = document.createElement('span'), text = document.createElement('div');
    post.className = 'rk-post'; post.tabIndex = -1; meta.className = 'rk-meta'; text.className = 'rk-post-text';
    name.textContent = by; meta.textContent = when;
    head.append(name, ' ', meta); post.append(head, text); log.append(post);
    if (following) enter(post);
    return post;
  }
  function add({ by, text, time = clock(new Date()) }) {
    const post = addPost(by, time);
    String(text).split(/\n+/).forEach((line) => { paragraph(post).textContent = line; });
    grew();
    if (by !== mine()) tell(`${by}: ${text}`);
    return post;
  }
  const mine = () => o.me || tx('you');

  // New words fade in where they stand; the busy line above them says the rest is still coming.
  function put(line, text) {
    const d = ms('--rk-duration-short');
    if (!d) { line.append(text); return; }
    const words = line.appendChild(document.createElement('span'));
    words.textContent = text;
    words.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d, easing: css('--rk-ease-base') }).finished.then(() => { words.replaceWith(...words.childNodes); line.normalize(); }, () => {});
  }
  function begin({ by }) {
    const since = run ? turned : performance.now();                         // one answer after another: still "stop"
    if (run) run.end();
    const post = addPost(by, tx('writing'));
    let line = null, finish;
    post.classList.add('rk-region');
    busy(post, new Promise((done) => { finish = done; }));
    const mineNow = run = {
      post,
      write(text) {
        if (run !== mineNow) return;
        String(text).split(/(\n+)/).forEach((part) => {
          if (part.startsWith('\n')) line = null; else if (part) put(line = line || paragraph(post), part);
        });
        grew();
      },
      end(note = '') {
        if (run !== mineNow) return;
        run = null; finish(); showRunning();
        post.querySelector('.rk-meta').textContent = clock(new Date());
        const text = [...post.querySelectorAll('.rk-post-text > p')].map((p) => p.textContent).join('\n');
        if (note) { const p = paragraph(post); p.className = 'rk-meta'; p.textContent = note; }
        grew();
        tell([`${by}: ${text}`, note].filter(Boolean).join('\n'));
      },
    };
    showRunning(since); grew();
    tell(tx('isWriting', by));
    return mineNow;
  }
  function stop() { run.end(tx('stopped')); if (o.onStop) o.onStop(); }

  function size() { if (CSS.supports('field-sizing', 'content')) return; field.style.height = 'auto'; field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`; if (following) toEnd(); }
  function send() {
    const text = field.value.trim();
    if (run) return;
    if (!text) { field.focus(); return; }
    following = true; field.value = ''; size();
    add({ by: mine(), text });
    if (o.onSend) o.onSend(text);
  }
  // The button is "send" and "stop" by turns, so a press counts from the moment it began: one that began before the word
  // turned, or within timing.second-press after it or after a press that did nothing, was meant for the word before and does nothing. The time is the
  // event's own, however late a busy page hears of it. Pointer and key are kept apart (only a pointer's click counts its
  // clicks in detail), so a press let go elsewhere leaves nothing behind; a click that neither began, as assistive
  // technology gives one, begins now. A key held down presses once.
  let byPointer = null, byKey = null;
  const pointed = (e) => { byPointer = e.timeStamp; };
  const keyed = (e) => { if (e.key !== 'Enter' && e.key !== ' ') return; if (e.repeat) e.preventDefault(); else byKey = e.timeStamp; };
  const press = (e) => {
    const began = (e.detail ? byPointer : byKey) ?? e.timeStamp, meant = began >= turned + ms('--rk-duration-second-press');
    byPointer = byKey = null;
    if (!meant) turned = Math.max(turned, began);      // struck on and on, the time runs from the last press
    if (run || !meant) e.preventDefault();
    if (run && meant) stop();
  };
  const submit = (e) => { e.preventDefault(); send(); };
  const typed = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!e.repeat) send(); } };
  const key = (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    // Held down, Escape does not go on from the answer to the sheet around it.
    if (e.key === 'Escape' && (run || e.repeat)) { e.preventDefault(); if (run && !e.repeat) stop(); return; }
    if (!log.contains(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    const all = posts(), at = all.indexOf(document.activeElement), last = all.length - 1;
    const to = { ArrowUp: at < 0 ? last : Math.max(0, at - 1), ArrowDown: at < 0 ? last : Math.min(last, at + 1), Home: 0, End: last }[e.key];
    if (to === undefined || last < 0) return;
    e.preventDefault(); all[to].focus({ preventScroll: true }); all[to].scrollIntoView({ block: 'nearest' });
  };
  // The log gets lower as the field grows or the on-screen keyboard comes: whoever follows still sees the end.
  // Hiding the way back makes the list taller again: done in the observer's own frame, the browser reports a loop.
  const inView = () => { if (!following && gap() <= 1) more.hidden = true; };
  const resized = new ResizeObserver(() => { if (following) toEnd(); else requestAnimationFrame(inView); });
  resized.observe(log);
  const events = [[log, 'scroll', scrolled], [log, 'focusin', focused], [log, 'focusout', unfocused], [more, 'click', showNew], [button, 'pointerdown', pointed], [button, 'keydown', keyed], [button, 'click', press], [form, 'submit', submit], [field, 'keydown', typed], [field, 'input', size], [el, 'keydown', key]];
  events.forEach(([target, type, fn]) => target.addEventListener(type, fn));
  showRunning(-Infinity); toEnd();
  return {
    add, begin,
    get following() { return following; },
    destroy() {
      if (run) run.end();
      resized.disconnect(); more.remove(); say.remove();
      events.forEach(([target, type, fn]) => target.removeEventListener(type, fn));
    },
  };
}

// Charts -----------------------------------------------------------------------------------------------------------
// chart(el, { type, labels, series, unit, min, max, height, summary, table }): a line or bar chart in ink and grey,
// drawn as SVG at the element's width and redrawn when it changes. series is [{ label, values }]: the first is ink
// (text-primary), a second grey (text-contrast-medium); the accent marks only the point under the pointer. One axis,
// hairline gridlines at round ticks, 2px lines, bars at most 24px wide with 2px between them, square ends. Two series
// get a legend; lines get labels at their ends when they do not collide. Hover or ←→ on the focused chart shows every
// value at that point in a tooltip (and to screen readers); a table of the same numbers follows it. Lines draw in and
// bars grow from the baseline once, when first drawn.
const SVGNS = 'http://www.w3.org/2000/svg';
// A series in a product's domain colour code (series.code: 1 to 8, --rk-series-N; docs/data.md).
const code = (s) => (s.code ? { 'data-rk-code': String(Math.max(1, Math.min(8, Math.round(+s.code) || 1))) } : {});
const svgEl = (tag, attrs = {}, parent = null) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (parent) parent.appendChild(e); return e; };
function niceTicks(lo, hi, count = 4) {
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, out = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}
const compact = (v) => number(v);
export function chart(el, opts = {}) {
  let o = { type: 'line', labels: [], series: [], unit: '', min: undefined, max: undefined, height: 220, summary: '', table: true, ...opts };
  el.classList.add('rk-chart');
  const legend = document.createElement('ul'); legend.className = 'rk-legend';
  const svg = svgEl('svg', { role: 'img', tabindex: '0', class: 'rk-chart-svg' });
  const say = document.createElement('span'); say.className = 'rk-sr'; say.setAttribute('role', 'status');
  const details = document.createElement('details'); details.className = 'rk-chart-table';
  el.replaceChildren(legend, svg, say, details);
  let drawn = false, active = -1, geo = null;
  const fmt = (v) => `${compact(v)}${o.unit}`;
  function draw() {
    const W = Math.max(240, el.clientWidth), H = o.height, n = o.labels.length, bars = o.type === 'bars';
    const all = o.series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
    const ticks = niceTicks(o.min !== undefined ? o.min : bars ? 0 : Math.min(...all), o.max !== undefined ? o.max : Math.max(...all));
    const lo = ticks[0], hi = ticks[ticks.length - 1];
    const charW = (px('--rk-font-size-small') || 12) * 0.62;
    const ends = !bars && o.series.length <= 4 && (W >= 480 || o.series.length < 2);
    const left = Math.ceil(Math.max(...ticks.map((t) => fmt(t).length)) * charW) + 10;
    const right = ends ? Math.ceil(Math.max(...o.series.map((s) => s.label.length)) * charW) + 14 : 8;
    const top = 8, bottom = 24, pw = W - left - right, ph = H - top - bottom;
    const y = (v) => top + ph - ((v - lo) / (hi - lo || 1)) * ph;
    const band = pw / Math.max(1, n), x = (i) => (bars ? left + band * (i + 0.5) : left + (n > 1 ? (pw * i) / (n - 1) : pw / 2));
    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H);
    svg.setAttribute('aria-label', o.summary || tx('chartName', o.type, o.series.map((s) => s.label), o.labels[0], o.labels[n - 1]));
    const grid = svgEl('g', { class: 'rk-chart-grid' }, svg);
    for (const t of ticks) {
      svgEl('line', { x1: left, x2: W - right, y1: y(t), y2: y(t) }, grid);
      svgEl('text', { x: left - 8, y: y(t), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, grid).textContent = fmt(t);
    }
    const every = Math.max(1, Math.ceil((n * (Math.max(...o.labels.map((l) => String(l).length)) * charW + 12)) / pw));
    const shown = o.labels.map((_, i) => i).filter((i) => i % every === 0);
    if (n > 1 && shown[shown.length - 1] !== n - 1) { if (n - 1 - shown[shown.length - 1] < every) shown.pop(); shown.push(n - 1); }
    o.labels.forEach((l, i) => { if (shown.includes(i)) svgEl('text', { x: x(i), y: H - 6, 'text-anchor': bars ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle', class: 'rk-chart-x' }, grid).textContent = l; });
    const marks = svgEl('g', { class: 'rk-chart-marks' }, svg);
    const motion = !drawn && ms('--rk-duration-long') > 0;
    if (bars) {
      const k = o.series.length, w = Math.max(2, Math.min(24, (band - 4) / k - 2)), y0 = y(Math.max(lo, 0));
      let peak = { v: -Infinity };
      o.series.forEach((s, si) => s.values.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const bx = x(i) - (k * w + (k - 1) * 2) / 2 + si * (w + 2), by = Math.min(y(v), y0), bh = Math.max(1, Math.abs(y0 - y(v)));
        const r = svgEl('rect', { x: bx, y: by, width: w, height: bh, class: `rk-bar rk-s${si}`, 'data-i': i, ...code(s) }, marks);
        if (motion) { r.setAttribute('data-rk-grow', ''); r.style.cssText = `animation-delay:${Math.min(i, 10) * ms('--rk-duration-stagger')}ms`; }
        if (si === 0 && v > peak.v) peak = { v, x: bx + w / 2, y: by, i };
      }));
      if (Number.isFinite(peak.v)) svgEl('text', { x: peak.x, y: peak.y - 6, 'text-anchor': 'middle', class: 'rk-chart-value' }, marks).textContent = fmt(peak.v);
    } else {
      const endYs = [];
      o.series.forEach((s, si) => {
        const pts = s.values.map((v, i) => (Number.isFinite(v) ? [x(i), y(v)] : null));
        const d = pts.reduce((acc, p, i) => (p ? `${acc}${acc && pts[i - 1] ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}` : acc), '');
        svgEl('path', { d, class: `rk-line rk-s${si}`, pathLength: '1', ...code(s), ...(motion ? { 'data-rk-draw': '' } : {}) }, marks);
        const lastI = s.values.length - 1;
        if (Number.isFinite(s.values[lastI])) endYs.push({ si, y: y(s.values[lastI]), label: s.label });
      });
      const clash = endYs.some((a, i) => endYs.some((b, j) => j > i && Math.abs(a.y - b.y) < 14));
      if (ends && !clash) endYs.forEach((e) => { svgEl('text', { x: W - right + 6, y: e.y, 'dominant-baseline': 'middle', class: `rk-chart-end rk-t${e.si}` }, marks).textContent = e.label; });
    }
    const hot = svgEl('g', { class: 'rk-chart-hot', 'aria-hidden': 'true' }, svg);
    geo = { x, y, n, band, left, right, W, top, ph, bars, hot };
    svgEl('rect', { x: left, y: top, width: pw, height: ph, class: 'rk-chart-hit' }, svg);
    legend.hidden = o.series.length < 2;
    legend.replaceChildren(...o.series.map((s, si) => { const li = document.createElement('li'); li.innerHTML = `<i class="rk-key-${bars ? 'box' : 'line'} rk-s${si}"${s.code ? ` data-rk-code="${+s.code}"` : ''}></i>`; li.append(s.label); return li; }));
    if (o.table) {
      details.hidden = false;
      details.innerHTML = '<summary></summary><table class="rk-table"><thead><tr><th scope="col"></th></tr></thead><tbody></tbody></table>';
      details.querySelector('summary').textContent = tx('chartNumbers');
      const hr = details.querySelector('thead tr'), body = details.querySelector('tbody');
      o.series.forEach((s) => { const th = document.createElement('th'); th.scope = 'col'; th.className = 'rk-num'; th.textContent = s.label; hr.appendChild(th); });
      o.labels.forEach((l, i) => { const tr = document.createElement('tr'); const th = document.createElement('th'); th.scope = 'row'; th.textContent = l; tr.appendChild(th); o.series.forEach((s) => { const td = document.createElement('td'); td.className = 'rk-num'; td.textContent = Number.isFinite(s.values[i]) ? fmt(s.values[i]) : '–'; tr.appendChild(td); }); body.appendChild(tr); });
    } else details.hidden = true;
    drawn = true;
    if (active >= 0) mark(Math.min(active, n - 1), false);
  }
  function mark(i, speak = true) {
    if (!geo) return;
    active = i;
    const { x, y, hot, top, ph, bars } = geo;
    hot.replaceChildren();
    svg.toggleAttribute('data-rk-hovering', i >= 0);
    svg.querySelectorAll('[data-rk-hot]').forEach((b) => b.removeAttribute('data-rk-hot'));
    if (i < 0) { hideTip(); return; }
    let anchor;
    if (bars) { svg.querySelectorAll(`.rk-bar[data-i="${i}"]`).forEach((b) => b.setAttribute('data-rk-hot', '')); anchor = svg.querySelector(`.rk-bar[data-i="${i}"]`); }
    else {
      anchor = svgEl('line', { x1: x(i), x2: x(i), y1: top, y2: top + ph, class: 'rk-chart-cross' }, hot);
      o.series.forEach((s, si) => { if (Number.isFinite(s.values[i])) svgEl('circle', { cx: x(i), cy: y(s.values[i]), r: 4, class: `rk-chart-dot rk-s${si}`, ...code(s) }, hot); });
    }
    const text = `${o.labels[i]} · ${o.series.map((s) => `${o.series.length > 1 ? `${s.label} ` : ''}${Number.isFinite(s.values[i]) ? fmt(s.values[i]) : tx('noValue')}`).join(' · ')}`;
    if (anchor) showTip(anchor, text);
    if (speak) say.textContent = text;
  }
  const at = (e) => { if (!geo) return -1; const r = svg.getBoundingClientRect(), sx = (e.clientX - r.left) * (geo.W / r.width), { n, left, bars, band } = geo; const pw = geo.W - left - geo.right; const i = bars ? Math.floor((sx - left) / band) : Math.round(((sx - left) / (pw || 1)) * (n - 1)); return i >= 0 && i < n ? i : -1; };
  const move = (e) => { if (e.pointerType === 'touch' && e.type === 'pointermove' && !e.pressure) return; const i = at(e); if (i !== active) mark(i, false); };
  const leave = () => { if (document.activeElement !== svg) mark(-1); };
  const key = (e) => {
    const n = geo ? geo.n : 0, to = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); mark(Math.max(0, Math.min(n - 1, active < 0 ? (e.key === 'ArrowLeft' || e.key === 'End' ? n - 1 : 0) : to)));
  };
  const blur = () => mark(-1);
  svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move); svg.addEventListener('pointerleave', leave);
  svg.addEventListener('keydown', key); svg.addEventListener('blur', blur);
  svg.addEventListener('focus', () => { if (active < 0) mark(geo ? geo.n - 1 : -1); });
  let w0 = 0;
  const ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - w0) > 1) { w0 = el.clientWidth; draw(); } });
  ro.observe(el);
  const theme = () => draw();
  document.addEventListener('rk:prefs', theme);
  draw();
  let tween = 0;
  return {
    // New numbers glide to their place over duration-long (bars grow or shrink, lines bend); new labels redraw, and
    // lines draw in and bars grow from the baseline again.
    update(next) {
      const was = o, d = ms('--rk-duration-long');
      o = { ...o, ...next };
      cancelAnimationFrame(tween);
      const same = was.labels.length === o.labels.length && was.series.length === o.series.length && o.labels.every((l, i) => l === was.labels[i]);
      if (!same) drawn = false;
      if (!same || !d) { draw(); return; }
      const target = o, t0 = performance.now(), ease = bezier('--rk-ease-base');
      // The axis travels with the values: from the old extent to the new one, so it ends where a fresh draw would.
      const extent = (x) => { const v = x.series.flatMap((s) => s.values).filter(Number.isFinite); return [x.min !== undefined ? x.min : x.type === 'bars' ? Math.min(0, ...v) : Math.min(...v), x.max !== undefined ? x.max : Math.max(...v)]; };
      const [lo0, hi0] = extent(was), [lo1, hi1] = extent(target);
      const frame = (now) => {
        const t = Math.min(1, (now - t0) / d), k = ease(t);
        o = { ...target, series: target.series.map((s, si) => ({ ...s, values: s.values.map((v, i) => { const f = was.series[si].values[i]; return Number.isFinite(f) && Number.isFinite(v) ? f + (v - f) * k : v; }) })), min: lo0 + (lo1 - lo0) * k, max: hi0 + (hi1 - hi0) * k };
        draw();
        if (t < 1) tween = requestAnimationFrame(frame); else { o = target; draw(); }
      };
      tween = requestAnimationFrame(frame);
    },
    get active() { return active; },
    destroy() { ro.disconnect(); document.removeEventListener('rk:prefs', theme); hideTip(); },
  };
}

// Shell ------------------------------------------------------------------------------------------------------------
// icon(name, { label, src }): an <svg class="rk-icon"> that uses the icon from the sprite (rekta.icons.svg, inlined in
// the page, or at src). Without label it is decoration (aria-hidden); with one, an image with that name.
export function icon(name, { label = '', src = '' } = {}) {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('class', 'rk-icon');
  if (label) { s.setAttribute('role', 'img'); s.setAttribute('aria-label', label); } else s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(SVGNS, 'use');
  u.setAttribute('href', `${src}#rk-i-${name}`);
  s.appendChild(u);
  return s;
}

// titlebar(el, { router }): the title bar of an installed app (.rk-titlebar), shown in the window-controls overlay of
// an installed PWA, or when a native shell (Electron, Tauri, a WebView) sets data-rk-titlebar on the root. It is the
// window's drag area; its back button follows the router and its place line names the current place. The window's
// own controls keep their room (titlebar-area-*).
export function titlebar(el, { router = null } = {}) {
  const place = el.querySelector('.rk-titlebar-place');
  const wco = typeof navigator !== 'undefined' ? navigator.windowControlsOverlay : null;
  const paint = () => {
    if (!place || !router) return;
    const p = document.querySelector(`[data-rk-place="${CSS.escape(router.current || '')}"]`), h = p && p.querySelector('.rk-title');
    place.textContent = p && p.dataset.rkParent && h ? h.textContent.trim() : '';
  };
  const geometry = () => docEl().toggleAttribute('data-rk-wco', !!(wco && wco.visible));
  // Another window is the active one: the name steps back (data-rk-inactive). Read after the event, since focus
  // moving into a frame of the page blurs the window first and still leaves the page active.
  const active = () => setTimeout(() => el.toggleAttribute('data-rk-inactive', !document.hasFocus()));
  document.addEventListener('rk:placechange', paint);
  if (wco) wco.addEventListener('geometrychange', geometry);
  addEventListener('focus', active); addEventListener('blur', active);
  paint(); geometry(); active();
  return {
    destroy() {
      document.removeEventListener('rk:placechange', paint); if (wco) wco.removeEventListener('geometrychange', geometry);
      removeEventListener('focus', active); removeEventListener('blur', active); el.removeAttribute('data-rk-inactive');
    },
  };
}

// pwa({ sw, toaster, onChange }): the page as an installable app. Registers the service worker (only where a web app
// manifest is linked and the page is in a secure context), says once it works offline, offers "reload" in a toast
// when a new version waits, and keeps the browser's install prompt for install(). onChange(state) and rk:pwa on
// document follow every change of { supported, installed, canInstall, offlineReady, updateReady }.
export function pwa({ sw = 'sw.js', toaster: toasts = null, onChange = null } = {}) {
  const standalone = () => matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)').matches;
  const state = { supported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator && isSecureContext, installed: standalone(), canInstall: false, offlineReady: false, updateReady: false };
  let prompt = null, waiting = null, reg = null, reloading = false;
  const fire = () => { const s = { ...state }; if (onChange) onChange(s); document.dispatchEvent(new CustomEvent('rk:pwa', { detail: s })); };
  const before = (e) => { e.preventDefault(); prompt = e; state.canInstall = true; fire(); };
  const installed = () => { prompt = null; state.canInstall = false; state.installed = true; fire(); if (toasts) toasts.show(tx('installed'), { key: 'rk-pwa' }); };
  function wait(w) {
    waiting = w; state.updateReady = true; fire();
    if (toasts) toasts.show(tx('newVersion'), { key: 'rk-pwa-update', act: { label: tx('reload'), run: () => update() } });
  }
  async function register() {
    if (!state.supported || !sw || !document.querySelector('link[rel="manifest"]')) return;
    try {
      reg = await navigator.serviceWorker.register(sw);
      if (reg.waiting && navigator.serviceWorker.controller) wait(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state !== 'installed') return; if (navigator.serviceWorker.controller) wait(w); else { state.offlineReady = true; fire(); } });
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading) location.reload(); });
      await navigator.serviceWorker.ready;
      if (!state.offlineReady) { state.offlineReady = true; fire(); }
    } catch { state.supported = false; fire(); }
  }
  function update() {
    if (!waiting) { if (reg) reg.update(); return false; }
    reloading = true; waiting.postMessage('skip-waiting'); return true;
  }
  async function install() {
    if (!prompt) return false;
    prompt.prompt();
    const { outcome } = await prompt.userChoice;
    prompt = null; state.canInstall = false; fire();
    return outcome === 'accepted';
  }
  addEventListener('beforeinstallprompt', before);
  addEventListener('appinstalled', installed);
  register();
  return {
    get state() { return { ...state }; },
    install, update,
    check() { if (reg) return reg.update(); return Promise.resolve(); },
    destroy() { removeEventListener('beforeinstallprompt', before); removeEventListener('appinstalled', installed); },
  };
}

// Motion -----------------------------------------------------------------------------------------------------------
// The movements that follow a change of content. Each one has one meaning (docs/motion.md) and takes its duration
// from a token, so reduced motion makes it instant, never skipped.
const shown = (el) => el.getClientRects().length > 0;
const finished = (anims) => Promise.all(anims.map((a) => a.finished.catch(() => {})));
// A movement turned round before its end starts from where the part stands and takes only the share of its time that
// is left of its way, duration-press at least (docs/motion.md#turning-round). share: 0 to 1 of the whole way.
const timeFor = (d, share) => d && Math.max(ms('--rk-duration-press'), d * Math.min(1, Math.max(0, share)));
// A finger's speed as it lets go, in px/ms, read from its last way: trailOf keeps where it was over the last MOMENTUM ms.
const MOMENTUM = 100;
const trailOf = (trail, t, at) => [...trail, { t, at }].filter((p) => t - p.t < MOMENTUM);
const speedOf = (trail, t, at) => { const first = trail.find((p) => t - p.t < MOMENTUM); return !first || t === first.t ? 0 : (at - first.at) / (t - first.t); };
// Writes where a part stands into the custom properties its leaving or returning keyframes start from.
function standsAt(el, d, share = +getComputedStyle(el).opacity) {
  const now = getComputedStyle(el);
  el.style.setProperty('--_rk-at-opacity', now.opacity); el.style.setProperty('--_rk-at-transform', now.transform);
  el.style.setProperty('--_rk-at-time', `${timeFor(d, share)}ms`);
}
const standsAnew = (el) => ['opacity', 'transform', 'time'].forEach((x) => el.style.removeProperty(`--_rk-at-${x}`));
// A control in a one-line bar (the app bar, a row of actions, a row of tags marked data-rk-motion="inline") is neither
// a row nor a tile: a path would lead out of a bar of fixed height, or into the next control. It arrives and leaves
// by a fade only, and grows or shrinks without scaling, its content standing.
const INLINE = '.rk-appbar > *, .rk-actions > *, [data-rk-motion="inline"]';
// reflow(scope, change, { items, size }): FLIP. Whatever change() moves or resizes among the items (scope's children
// by default) glides from where it was to where it is, over duration-moderate. A box that changes size scales from
// its old size and fades its content back in near the end, so text is never seen stretched: a tile resized, a grid
// re-flowed around it. A bar control only glides: it takes its new size at once and its content stands. What still
// glides from an earlier call goes on from where it is seen, and undisturbed where its place stays the same
// (docs/motion.md#turning-round), in the share of the time that is left of its way. Under reduced motion it stands at
// once. Resolves with change()'s result once everything has settled.
const box = (el) => el.getBoundingClientRect();
const way = (a, b) => Math.max(...['left', 'top', 'width', 'height'].map((k) => Math.abs(a[k] - b[k])));
const sameBox = (a, b) => way(a, b) < 0.5;
const animationsOf = (el, id) => el.getAnimations().filter((a) => a.id === id);
const glidesOf = (el) => animationsOf(el, 'rk-reflow');
const contentFadesOf = (el) => [...el.children].flatMap((c) => animationsOf(c, 'rk-reflow-fade'));
const stopGlide = (el) => [...glidesOf(el), ...contentFadesOf(el)].forEach((a) => a.cancel());
// A run that a shorter one replaces would show again once that one is over, so it loses its frames. It runs on to its
// own end all the same: whoever waits for it is answered then.
function empty(a) { a.id = ''; a.effect.setKeyframes([]); }
// The boxes of els as they are once the glides (a Map of element to its running ones) are over: a new glide replaces
// the running one, so a place measured with that one's shift in it would be off by the shift.
function restingBoxes(els, glides) {
  const aim = (at) => glides.forEach((list, el) => list.forEach((a) => { a.effect.target = at(el); }));
  aim(() => null);
  const boxes = new Map(els.map((el) => [el, box(el)]));
  aim((el) => el);
  return boxes;
}
export function reflow(scope, change, { items = null, size = true } = {}) {
  const list = () => (items ? [...(typeof items === 'function' ? items() : items)] : [...scope.children]);
  const els = list().filter(shown), before = new Map(els.map((el) => [el, box(el)]));
  const glides = new Map(els.map((el) => [el, glidesOf(el)]).filter(([, running]) => running.length));
  const bound = restingBoxes([...glides.keys()], glides);
  const out = change();
  const d = ms('--rk-duration-moderate');
  if (!d) { els.forEach(stopGlide); return Promise.resolve(out); }
  const anims = [], ease = css('--rk-ease-base');
  for (const [el, b] of restingBoxes(list().filter((el) => before.has(el) && shown(el)), glides)) {
    const a = before.get(el), gliding = glides.has(el);
    if (gliding && sameBox(bound.get(el), b)) { anims.push(...glides.get(el)); continue; }
    const scale = size && !el.matches(INLINE);
    const dx = a.left - b.left, dy = a.top - b.top, sx = scale && b.width ? a.width / b.width : 1, sy = scale && b.height ? a.height / b.height : 1;
    const resized = Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01;
    if (!gliding && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && !resized) continue;
    // Of the whole way, from the old resting place to the new one, not of the run broken off: a third turn is no
    // more hurried than the first.
    const time = gliding ? timeFor(d, way(a, b) / way(bound.get(el), b)) : d;
    if (gliding) [...glides.get(el), ...contentFadesOf(el)].forEach(empty);
    anims.push(el.animate([{ transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: time, easing: ease, id: 'rk-reflow' }));
    if (resized) for (const c of el.children) anims.push(c.animate([{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1 }], { duration: time, easing: 'linear', id: 'rk-reflow-fade' }));
  }
  return finished(anims).then(() => out);
}
// enter(el): something new arrives in a list or a grid: a row slides in by 6px and fades up, a tile builds in, a bar
// control fades in.
export function enter(el) { const a = arrival(el); return a ? a.finished.catch(() => {}) : Promise.resolve(); }
function arrival(el) {
  const tile = el.classList.contains('rk-tile'), d = ms(tile ? '--rk-duration-long' : el.matches(INLINE) ? '--rk-duration-short' : '--rk-duration-moderate');
  if (!d || !shown(el)) return null;
  const frames = tile ? [{ opacity: 0, transform: 'translateY(6px) scale(0.96)' }, { opacity: 1, transform: 'none' }]
    : el.matches(INLINE) ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }];
  return el.animate(frames, { duration: d, easing: css('--rk-ease-landing'), fill: 'backwards' });
}
// leave(el): something goes: a row fades and drifts 12px towards its trailing edge, a tile shrinks and fades, a bar
// control fades. It starts from where the element stands (opacity and path as at that instant, so a part still arriving
// does not jump to full), on the curve of leaving, in the share of its time that is left of the way; it lies over the arrival, which needs no cancelling.
// The animation holds its end until the caller hides or removes the element; resolves with it (cancel it afterwards).
export function leave(el) {
  const d = ms('--rk-duration-quick');
  if (!d || !shown(el)) return Promise.resolve(null);
  const tile = el.classList.contains('rk-tile');
  const now = getComputedStyle(el), at = { opacity: now.opacity, transform: now.transform };
  const frames = tile ? [at, { opacity: 0, transform: 'scale(0.9)' }]
    : el.matches(INLINE) ? [{ opacity: at.opacity }, { opacity: 0 }] : [at, { opacity: 0, transform: 'translateX(12px)' }];
  const a = el.animate(frames, { duration: timeFor(d, +at.opacity), easing: css('--rk-ease-out'), fill: 'forwards' });
  return a.finished.then(() => a, () => a);
}
// presence(scope, { items, show }): items come and go by show(item). Those that go leave first; then the rest close
// the gap (FLIP) while those that come enter. A bar control that comes waits, unseen, until the others have made room
// for it, then fades in: the mirror of leaving, so nothing lies over its neighbour. A newer call finishes the one still
// running at once. More than 60 changes at a time are shown at once: motion is for a few things moving, not for a
// whole list replaced.
const presenceRuns = new WeakMap();
export async function presence(scope, { items = () => [...scope.children], show }) {
  const prev = presenceRuns.get(scope);
  if (prev) prev.finish();
  const all = typeof items === 'function' ? items() : [...items];
  const going = all.filter((el) => !el.hidden && !show(el)), coming = all.filter((el) => el.hidden && show(el));
  let done = false, leaving = [], waiting = [];
  const apply = () => { going.forEach((el) => { el.hidden = true; }); coming.forEach((el) => { el.hidden = false; }); };
  const run = { finish() { waiting.forEach((a) => a.finish()); waiting = []; if (done) return; done = true; leaving.forEach((a) => a && a.cancel()); apply(); } };
  presenceRuns.set(scope, run);
  if (!going.length && !coming.length) { done = true; return; }
  if (!ms('--rk-duration-short') || going.length + coming.length > 60) { all.forEach(stopGlide); run.finish(); return; }
  leaving = await Promise.all(going.map(leave));
  if (done) return;
  done = true;
  await reflow(scope, () => {
    apply(); leaving.forEach((a) => a && a.cancel());
    // A bar control's fade is held at its start, unseen, while the others glide.
    for (const el of coming) { const a = arrival(el); if (a && el.matches(INLINE)) { a.pause(); waiting.push(a); } }
  }, { items: () => all.filter((el) => !el.hidden || going.includes(el)), size: false });
  waiting.forEach((a) => a.play());
  await finished(waiting);
  waiting = [];
  if (presenceRuns.get(scope) === run) presenceRuns.delete(scope);
}
// Several tiles with news within duration-moderate show it one after another in reading order (the document's),
// duration-greet apart, four steps at most: the rest go with the fourth. Each tileUpdate() starts its animations at
// once; the calls made together are sorted in a microtask, before the frame that would show them, and each one's
// animations wait for its step.
let news = null;
function greet(tile, anims) {
  if (!news) news = { t0: -Infinity, n: 0, batch: [] };
  news.batch.push({ tile, anims });
  if (news.batch.length > 1) return;
  queueMicrotask(() => {
    const now = performance.now(), batch = news.batch.sort((a, b) => (a.tile.compareDocumentPosition(b.tile) & 4 ? -1 : 1));
    news.batch = [];
    if (now - news.t0 > ms('--rk-duration-moderate')) { news.t0 = now; news.n = 0; }
    const step = ms('--rk-duration-greet');
    for (const { anims } of batch) {
      const wait = Math.max(0, news.t0 + Math.min(news.n, 3) * step - now);
      news.n += 1;
      for (const a of anims) a.effect.updateTiming({ delay: a.effect.getTiming().delay + wait });
    }
  });
}
// indicate(control, content): a short indicator (a volume or a brightness being set) stands in place of a control: what
// the control says peeks away as a live tile's words do for a new status, and the indicator rises; timing.level after
// the last call it comes back the same way. A call while it stands changes it in place: a reading that keeps changing
// is no news. The control's own children are hidden meanwhile, and data-rk-indicating is on it. The words to hear go
// through a live region, not through this.
const indicating = new WeakMap();
export function indicate(control, content) {
  let s = indicating.get(control);
  const back = () => {
    const t = indicating.get(control);
    if (!t) return;
    indicating.delete(control);
    tileUpdate(control, () => { t.node.remove(); t.hid.forEach((k) => { k.hidden = false; }); control.removeAttribute('data-rk-indicating'); }, { kind: 'flip' });
  };
  if (s) {
    if (s.node !== content) { s.node.replaceWith(content); s.node = content; }
  } else {
    s = { node: content, hid: [], timer: 0 };
    indicating.set(control, s);
    tileUpdate(control, () => {
      s.hid = [...control.children].filter((k) => !k.hidden);
      s.hid.forEach((k) => { k.hidden = true; });
      control.appendChild(s.node);
      control.setAttribute('data-rk-indicating', '');
    }, { kind: 'flip' });
  }
  clearTimeout(s.timer);
  s.timer = setTimeout(back, ms('--rk-duration-level'));
}
// tileUpdate(tile, change, { kind }): a live tile has news. 'peek' (a new number or line): the new content rises
// from peek-travel of its height below while the old one leaves upwards by as much, over duration-moderate. What peeks
// is the tile's .rk-stat, or the part a page marks data-rk-peek (a count in an app-bar control). 'flip' (a new status):
// everything the tile says peeks together, while its fill changes as a state does. A continuous reading (frames a
// second) is no news: it updates in place. Inside a live region (live()) the change already waits while the region is
// held. News on several tiles at once comes one after another (greet).
export function tileUpdate(tile, change, { kind = 'peek' } = {}) {
  const d = ms('--rk-duration-moderate');
  if (!d || !shown(tile)) { change(); return Promise.resolve(); }
  const whole = kind === 'flip', target = (!whole && tile.querySelector('.rk-stat, [data-rk-peek]')) || tile, was = target.textContent;
  const old = (el) => el.matches('[aria-hidden][inert]');
  const ghost = target.cloneNode(true);
  const tr = tile.getBoundingClientRect(), r = target.getBoundingClientRect();
  change();
  const rising = whole ? [...tile.children].filter((el) => !el.hidden && !old(el)) : [target];
  if (whole ? !rising.length : target.textContent === was || target === tile) return Promise.resolve();
  ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true;
  [...ghost.children].filter(old).forEach((x) => x.remove());
  // Ids and names stay with the originals: a second checked radio button of a group would clear the first.
  for (const x of [ghost, ...ghost.querySelectorAll('[id], [name]')]) { x.removeAttribute('id'); x.removeAttribute('name'); }
  ghost.style.cssText = `position:absolute;left:${r.left - tr.left}px;top:${r.top - tr.top}px;width:${r.width}px;margin:0;pointer-events:none${whole ? `;height:${r.height}px;box-sizing:border-box;background:none;animation:none` : ''}`;
  tile.appendChild(ghost);
  tile.style.overflow = 'hidden';                                                    // the old number leaves through the edge
  const travel = num('--rk-peek-travel') * 100, below = whole ? `${travel / 100 * r.height}px` : `${travel}%`;
  const out = ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${-travel}%)` }], { duration: d * 0.6, easing: css('--rk-ease-out'), fill: 'forwards' });
  const inn = rising.map((el) => el.animate([{ opacity: 0, transform: `translateY(${below})` }, { opacity: 1, transform: 'none' }], { duration: d * 0.8, delay: d * 0.2, easing: css('--rk-ease-in'), fill: 'backwards' }));
  greet(tile, [out, ...inn]);
  return finished([out, ...inn]).then(() => { ghost.remove(); if (![...tile.children].some(old)) tile.style.overflow = ''; });
}
// roll(el, text): a clock's or a countdown's figures change: only the characters that changed roll, as news peeks. The
// element's text is the new one from the first frame, whole, for whoever reads it.
export function roll(el, text) {
  const was = el.textContent, d = ms('--rk-duration-moderate'), travel = num('--rk-peek-travel') * 100;
  if (was === text) return Promise.resolve();
  el.textContent = text;
  if (!d || !was || !shown(el)) return Promise.resolve();
  const late = was.length - text.length, anims = [];
  el.replaceChildren(...[...text].map((c, i) => {
    const old = was[i + late] ?? '';
    if (c === old) return document.createTextNode(c);
    const cell = document.createElement('span'), now = document.createElement('span'), ghost = document.createElement('span');
    cell.className = 'rk-digit'; now.textContent = c; ghost.dataset.rkOld = old; ghost.setAttribute('aria-hidden', 'true');
    cell.append(now, ghost);
    anims.push([ghost, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${-travel}%)` }], { duration: d * 0.6, easing: css('--rk-ease-out'), fill: 'forwards' }],
      [now, [{ opacity: 0, transform: `translateY(${travel}%)` }, { opacity: 1, transform: 'none' }], { duration: d * 0.8, delay: d * 0.2, easing: css('--rk-ease-in'), fill: 'backwards' }]);
    return cell;
  }));
  const cells = [...el.childNodes];
  return finished(anims.map(([part, frames, timing]) => part.animate(frames, timing))).then(() => { if (el.contains(cells[0])) el.textContent = text; });
}
// nudge(el, direction): a part that answers a gesture nobody can see (a swipe) hints at it when it is only tapped: it
// moves nudge-distance the gesture's way ('left', 'right', 'up', 'down') and back, duration-short each way on
// ease-landing, and rests where it was. The movement adds to the part's own transform, so a press still shows under
// it; a tap while it moves starts it again. Under reduced motion it stays still: the words that name the gesture say it.
const nudges = new WeakMap();
export function nudge(el, direction) {
  const d = ms('--rk-duration-short'), n = num('--rk-nudge-distance');
  const to = { left: [-n, 0], right: [n, 0], up: [0, -n], down: [0, n] }[direction];
  if (!to) throw new Error(`unknown nudge direction ${direction}`);
  if (nudges.has(el)) nudges.get(el).cancel();
  if (!d || !shown(el)) return Promise.resolve();
  const ease = css('--rk-ease-landing');
  const a = el.animate([{ transform: 'none', easing: ease }, { transform: `translate(${to[0]}px, ${to[1]}px)`, easing: ease }, { transform: 'none' }], { duration: 2 * d, composite: 'add' });
  nudges.set(el, a);
  return a.finished.catch(() => {}).then(() => { if (nudges.get(el) === a) nudges.delete(el); });
}
// sparkTo(line, points): a live line moves to its new points over duration-long instead of jumping. Points are an
// SVG points list; with the same number of points each one travels, otherwise the line is redrawn at once.
const sparkRuns = new WeakMap();
export function sparkTo(line, points) {
  const parse = (s) => (s || '').trim().split(/\s+/).filter(Boolean).map((p) => p.split(',').map(Number));
  const from = parse(line.getAttribute('points')), to = parse(points), d = ms('--rk-duration-long');
  cancelAnimationFrame(sparkRuns.get(line) || 0);
  if (!d || from.length !== to.length) { line.setAttribute('points', points); return; }
  const t0 = performance.now(), ease = bezier('--rk-ease-base');
  const step = (now) => {
    const t = Math.min(1, (now - t0) / d), k = ease(t);
    line.setAttribute('points', to.map(([x, y], i) => `${(from[i][0] + (x - from[i][0]) * k).toFixed(1)},${(from[i][1] + (y - from[i][1]) * k).toFixed(1)}`).join(' '));
    if (t < 1) sparkRuns.set(line, requestAnimationFrame(step));
  };
  sparkRuns.set(line, requestAnimationFrame(step));
}
// crossfade(change): a change of the whole look (theme, accent) fades over duration-short instead of flipping, where
// the browser has view transitions. Rekta's timing applies to its own transitions only (data-rk-crossfade on the
// root while one runs): an app's own root view transitions keep theirs.
export function crossfade(change) {
  if (!ms('--rk-duration-short') || !document.startViewTransition) { change(); return Promise.resolve(); }
  docEl().setAttribute('data-rk-crossfade', '');
  return document.startViewTransition(change).finished.catch(() => {}).finally(() => docEl().removeAttribute('data-rk-crossfade'));
}

// Inputs -----------------------------------------------------------------------------------------------------------
// combobox(input, { options, source, onSelect, free }): a text field with a list of choices that filters as you type.
// options is a list of strings or { label, value, group, hint, keywords }, or a function returning one; source(q)
// instead returns them as a promise (the list shows the loading line while it waits). The list floats below the
// field like a menu. ↓ or Alt+↓ opens, ↑ ↓ move, Enter chooses, Escape closes, then clears; a click chooses. Without
// free, the field only keeps a choice from the list: leaving it with other text puts the last choice back.
export function combobox(input, { options = [], source = null, onSelect = null, free = false } = {}) {
  const wrap = input.closest('.rk-combo') || input.parentElement;
  const button = wrap.querySelector('.rk-combo-btn');
  const list = document.createElement('ul');
  list.className = 'rk-float rk-combo-list';
  list.id = uid('rk-combo');
  list.setAttribute('role', 'listbox');
  if (canPopover) list.setAttribute('popover', 'manual'); else list.hidden = true;
  wrap.appendChild(list);
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-controls', list.id); input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('autocomplete', 'off'); input.spellcheck = false;
  if (button) { button.tabIndex = -1; button.setAttribute('aria-hidden', 'true'); }
  const norm = (o) => (typeof o === 'string' ? { label: o, value: o } : { value: o.label, ...o });
  let shown = [], active = -1, chosen = input.value ? { label: input.value, value: input.dataset.value || input.value } : null, asked = 0;
  const all = () => (typeof options === 'function' ? options() : options).map(norm);
  async function render() {
    const q = input.value.trim(), n = ++asked;
    let opts;
    if (source) {
      const wait = setTimeout(() => list.setAttribute('aria-busy', 'true'), ms('--rk-duration-busy-delay'));
      try { opts = (await source(q)).map(norm); } catch { opts = null; }
      clearTimeout(wait); list.removeAttribute('aria-busy');
      if (n !== asked) return;
    } else opts = all();
    shown = [];
    if (opts) opts.forEach((o, i) => { const s = source ? 1 : matchScore(o.label, o.keywords, q === (chosen && chosen.label) ? '' : q); if (s) shown.push({ o, s, i }); });
    if (!source && q && q !== (chosen && chosen.label)) shown.sort((a, b) => b.s - a.s || a.i - b.i);
    list.replaceChildren();
    let group = null;
    shown.forEach(({ o }, k) => {
      if ((o.group || '') !== group) {
        group = o.group || '';
        if (group) { const h = document.createElement('li'); h.className = 'rk-menu-label'; h.setAttribute('role', 'presentation'); h.textContent = group; list.appendChild(h); }
      }
      const li = document.createElement('li');
      li.className = 'rk-menu-item'; li.id = `${list.id}-o${k}`; li.setAttribute('role', 'option');
      if (chosen && o.value === chosen.value) li.setAttribute('data-rk-chosen', '');
      li.append(o.label);
      if (o.hint) { const h = document.createElement('span'); h.className = 'rk-menu-key'; h.textContent = o.hint; li.appendChild(h); }
      li.addEventListener('pointermove', () => mark(k));
      li.addEventListener('pointerdown', (e) => e.preventDefault());               // keep focus in the field
      li.addEventListener('click', () => choose(k));
      list.appendChild(li);
    });
    if (!shown.length) {
      const li = document.createElement('li'); li.className = 'rk-empty rk-palette-empty'; li.setAttribute('role', 'presentation');
      li.textContent = opts ? (q ? tx('noMatch', q) : tx('nothingYet')) : tx('loadFailed');
      list.appendChild(li);
    }
    const at = chosen ? shown.findIndex(({ o }) => o.value === chosen.value) : -1;
    mark(q && q !== (chosen && chosen.label) ? 0 : at);
    if (isOpen(list)) place(list, input);
  }
  function mark(k) {
    active = shown.length ? Math.max(-1, Math.min(k, shown.length - 1)) : -1;
    list.querySelectorAll('[role=option]').forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
    const o = active >= 0 && list.querySelector(`#${CSS.escape(`${list.id}-o${active}`)}`);
    if (o) { input.setAttribute('aria-activedescendant', o.id); o.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  }
  function open() {
    if (isOpen(list)) return;
    list.style.minWidth = `${input.offsetWidth}px`;
    openFloat(list); place(list, input);
    input.setAttribute('aria-expanded', 'true');
    render();
  }
  function close() {
    if (!isOpen(list)) return;
    closeFloat(list); input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
  }
  function choose(k) {
    const pick = shown[k];
    if (!pick) return;
    chosen = { label: pick.o.label, value: pick.o.value };
    input.value = pick.o.label; input.dataset.value = pick.o.value;
    close();
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (onSelect) onSelect(pick.o);
  }
  function settle() {
    const q = input.value.trim();
    if (free || !q || (chosen && q === chosen.label)) { if (!q && chosen && !free) { chosen = null; delete input.dataset.value; if (onSelect) onSelect(null); } return; }
    const exact = all().find((o) => o.label.toLowerCase() === q.toLowerCase());
    if (exact && !source) { chosen = { label: exact.label, value: exact.value }; input.value = exact.label; input.dataset.value = exact.value; if (onSelect) onSelect(exact); }
    else input.value = chosen ? chosen.label : '';
  }
  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!isOpen(list)) open(); else mark(active + 1 >= shown.length ? 0 : active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (isOpen(list)) mark(active <= 0 ? shown.length - 1 : active - 1); }
    else if (e.key === 'Enter') { if (isOpen(list)) { e.preventDefault(); choose(active); } }
    else if (e.key === 'Escape') {
      if (isOpen(list)) { e.preventDefault(); e.stopPropagation(); close(); }
      else if (input.value) { e.preventDefault(); e.stopPropagation(); input.value = ''; settle(); }
    } else if (e.key === 'Tab') close();
  };
  const typed = () => { if (!isOpen(list)) open(); else render(); };
  const blur = () => { close(); settle(); };
  const toggle = (e) => { e.preventDefault(); if (isOpen(list)) close(); else { input.focus(); open(); } };
  const outside = (e) => { if (isOpen(list) && !list.contains(e.target) && !wrap.contains(e.target)) close(); };
  const reflow = () => { if (isOpen(list)) place(list, input); };
  input.addEventListener('keydown', key);
  input.addEventListener('input', typed);
  input.addEventListener('blur', blur);
  input.addEventListener('click', () => { if (!isOpen(list)) open(); });
  if (button) { button.addEventListener('pointerdown', (e) => e.preventDefault()); button.addEventListener('click', toggle); }
  document.addEventListener('pointerdown', outside, true);
  addEventListener('resize', reflow); addEventListener('scroll', reflow, true);
  return {
    open, close,
    get value() { return chosen ? chosen.value : (free ? input.value : null); },
    set(value) { const o = all().find((x) => x.value === value); chosen = o ? { label: o.label, value: o.value } : null; input.value = o ? o.label : ''; if (o) input.dataset.value = o.value; else delete input.dataset.value; },
    destroy() {
      input.removeEventListener('keydown', key); input.removeEventListener('input', typed); input.removeEventListener('blur', blur);
      document.removeEventListener('pointerdown', outside, true); removeEventListener('resize', reflow); removeEventListener('scroll', reflow, true); list.remove();
    },
  };
}

// stepper(el): a number field between − and + buttons (.rk-stepper holding an input[type=number] and two buttons with
// data-rk-step="-1" and "1"). A press steps once; held, it repeats. The buttons say when the limit is reached.
export function stepper(el) {
  const input = el.querySelector('input'), btns = [...el.querySelectorAll('[data-rk-step]')];
  let repeat = 0, delay = 0;
  const paint = () => {
    const v = input.valueAsNumber, min = input.min === '' ? -Infinity : +input.min, max = input.max === '' ? Infinity : +input.max;
    for (const b of btns) { const up = +b.dataset.rkStep > 0, at = Number.isFinite(v) && (up ? v >= max : v <= min); b.setAttribute('aria-disabled', String(at)); }
  };
  function step(b) {
    if (b.getAttribute('aria-disabled') === 'true' || input.disabled || input.getAttribute('aria-disabled') === 'true') return false;
    const n = +b.dataset.rkStep;
    try { if (n > 0) input.stepUp(n); else input.stepDown(-n); } catch { input.value = String((+input.value || 0) + n); }
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
    paint();
    return true;
  }
  const stop = () => { clearTimeout(delay); clearInterval(repeat); delay = repeat = 0; };
  const down = (e) => {
    const b = e.target.closest('[data-rk-step]');
    if (!b || e.button !== 0) return;
    e.preventDefault(); input.focus({ preventScroll: true });
    if (!step(b)) return;
    delay = setTimeout(() => { repeat = setInterval(() => { if (!step(b)) stop(); }, 80); }, 400);
  };
  const click = (e) => { const b = e.target.closest('[data-rk-step]'); if (b && e.detail === 0) step(b); };    // keyboard
  el.addEventListener('pointerdown', down);
  el.addEventListener('click', click);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, stop);
  input.addEventListener('input', paint);
  for (const b of btns) { b.type = 'button'; b.tabIndex = -1; }
  paint();
  return { destroy() { stop(); el.removeEventListener('pointerdown', down); el.removeEventListener('click', click); input.removeEventListener('input', paint); } };
}

// Segments: the ink block slides from the old choice to the new one over duration-short; the new segment takes
// its fill when the block arrives.
const segChosen = new WeakMap();
const segOf = (g) => { const i = g.querySelector('input:checked'); return i ? i.closest('label') : null; };
function onSegment(e) {
  const input = e.target;
  if (!input.matches || !input.matches('.rk-segments input[type=radio]')) return;
  const g = input.closest('.rk-segments'), to = input.closest('label'), from = segChosen.get(g);
  segChosen.set(g, to);
  const d = ms('--rk-duration-short');
  if (!from || from === to || !d || !shown(from)) return;
  const gr = g.getBoundingClientRect(), a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  const block = document.createElement('span');
  block.className = 'rk-segments-slide'; block.setAttribute('aria-hidden', 'true');
  block.style.cssText = `left:${b.left - gr.left}px;top:${b.top - gr.top}px;width:${b.width}px;height:${b.height}px`;
  g.querySelectorAll('.rk-segments-slide').forEach((x) => x.remove());
  g.querySelectorAll('label[data-rk-sliding]').forEach((x) => x.removeAttribute('data-rk-sliding'));
  g.appendChild(block);
  g.setAttribute('data-rk-sliding', ''); to.setAttribute('data-rk-sliding', '');
  block.animate([{ transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transform: 'none' }], { duration: d, easing: css('--rk-ease-base') })
    .finished.catch(() => {}).then(() => {
      if (!block.isConnected) return;                                                  // a newer slide took over
      block.remove(); to.removeAttribute('data-rk-sliding');
      getComputedStyle(to).backgroundColor;                                            // settle without a transition
      g.removeAttribute('data-rk-sliding');
    });
}

// A slider (.rk-range) fills up to its value; an <output> right after it shows the value (with data-unit).
function rangeFill(r) {
  const min = +r.min || 0, max = r.max === '' ? 100 : +r.max, v = +r.value;
  r.style.setProperty('--_rk-v', `${((v - min) / (max - min || 1)) * 100}%`);
  const out = r.nextElementSibling;
  if (out && out.tagName === 'OUTPUT') out.textContent = `${r.value}${out.dataset.unit || ''}`;
}
const onRange = (e) => { if (e.target.matches && e.target.matches('input.rk-range')) rangeFill(e.target); };

// drop(el, { onFiles, accept }): a .rk-drop zone around a file input takes files dropped on it or chosen with the
// input. While files are dragged over it, it gets data-rk-over. Dropping files elsewhere on the page never opens
// them in the browser while a zone is mounted. While its input is disabled (or aria-disabled) it takes none.
export function drop(el, { onFiles = null, accept = null } = {}) {
  const input = el.querySelector('input[type=file]');
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const off = () => !!input && (input.disabled || input.getAttribute('aria-disabled') === 'true');
  const ok = (f) => !accept || accept.split(',').some((a) => { a = a.trim(); return a.startsWith('.') ? f.name.toLowerCase().endsWith(a.toLowerCase()) : a.endsWith('/*') ? f.type.startsWith(a.slice(0, -1)) : f.type === a; });
  const give = (files) => { const list = [...files].filter(ok); if (list.length && onFiles) onFiles(list, [...files].filter((f) => !ok(f))); };
  const enter = (e) => { if (!hasFiles(e)) return; e.preventDefault(); if (off()) return; depth += 1; el.setAttribute('data-rk-over', ''); };
  const over = (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = off() ? 'none' : 'copy'; };
  const leave = () => { depth = Math.max(0, depth - 1); if (!depth) el.removeAttribute('data-rk-over'); };
  const dropped = (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; el.removeAttribute('data-rk-over'); if (!off()) give(e.dataTransfer.files); };
  const page = (e) => { if (hasFiles(e) && !el.contains(e.target)) { e.preventDefault(); if (e.type === 'dragover') e.dataTransfer.dropEffect = 'none'; } };
  const chose = () => { give(input.files); input.value = ''; };
  el.addEventListener('dragenter', enter); el.addEventListener('dragover', over); el.addEventListener('dragleave', leave); el.addEventListener('drop', dropped);
  addEventListener('dragover', page); addEventListener('drop', page);
  if (input) { if (accept) input.accept = accept; input.addEventListener('change', chose); }
  return {
    destroy() {
      el.removeEventListener('dragenter', enter); el.removeEventListener('dragover', over); el.removeEventListener('dragleave', leave); el.removeEventListener('drop', dropped);
      removeEventListener('dragover', page); removeEventListener('drop', page); if (input) input.removeEventListener('change', chose);
    },
  };
}

// A row's picture that cannot be shown (docs/collections.md): a browser draws a sign of its own in it, and WebKit draws
// it over any cover the stylesheet puts there, so its source becomes a transparent pixel and the square stays the
// surface. The pixel's GIF has a colour table: WebKit paints no background under one without, and the ground shows.
const NO_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
function noPicture(img) { if (img.matches && img.matches('img.rk-row-pic') && img.getAttribute('src') !== NO_PICTURE) img.src = NO_PICTURE; }
const onPictureError = (e) => noPicture(e.target);

// Scrolling (docs/motion.md#scrolling) --------------------------------------------------------------------------------
// elastic(root): while someone scrolls a box fast, what the hand pushes ahead of it stays as close as at rest, and the
// gaps behind the hand stretch; the item under it stays under it. Wheeled on at its end, the content gives and comes
// back. Only a scroll by wheel or touch answers, not one by script. The scroll itself stays the browser's: the answer is
// a `translate` over it, taken away at rest, when nothing runs. Where the platform answers a finger at the end itself (a
// bounce, a stretch), that stands.
const ITEMS = '.rk-rows > *, .rk-tiles > *, tbody > tr, .rk-virtual-row';
// What moves apart: sideways the box's own parts (a panorama's sections), down it every item and whatever stands between
// the items (a heading), or an item would slide over it. What sticks stays.
function itemsOf(box, axis) {
  const still = (el) => el.localName === 'thead' || /sticky|fixed/.test(getComputedStyle(el).position);
  const within = (n) => [...n.children].flatMap((el) => (el.matches(ITEMS) ? [el] : el.querySelector(ITEMS) ? within(el) : still(el) ? [] : [el]));
  return (axis === 'x' ? [...box.children].filter((el) => !still(el)) : within(box)).filter((el) => el.getClientRects().length);
}
function elasticBox(box) {
  const way = (axis) => (axis === 'x' ? box.scrollLeft : box.scrollTop), room = (axis) => (axis === 'x' ? box.scrollWidth - box.clientWidth : box.scrollHeight - box.clientHeight);
  const length = () => (axis === 'x' ? box.clientWidth : box.clientHeight), within = (v, low, high) => Math.max(low, Math.min(high, v));
  let axis = 'y', items = null, pitch = 1, raf = 0, last = 0, at = 0, asked = 0, over = 0, give = 0;
  // The gap has a sign: scrolled on, what follows comes from the end and stretches there; scrolled back, from the start.
  // A turn passes through nought, so the side changes without a jump.
  let gap = 0;
  // Where the hand is: a finger holds a point of the content; a pointer, and a finger once lifted, a point of the view.
  let hand = 0, held = false;
  // What was stretched when the hand came down elsewhere goes back on its own, by this share of each item's `was`.
  let left = 0;
  // Where the box can be at rest. The items moved out at its end lengthen what the browser lets it scroll.
  let first = 0, end = 0;
  const place = () => within(way(axis), first, end), anchor = () => within(hand + (held ? 0 : way(axis)), way(axis), way(axis) + length());
  const settle = () => { if (items) items.forEach(({ el }) => { el.style.translate = ''; }); };
  // Where each item's middle lies in the content, measured as a scroll begins and when the items are new. The pitch is
  // the farthest two neighbours' edges can lie apart: all items share it, so no gap grows by more than the token and
  // none closes, however unequal they are.
  const measure = () => {
    settle();
    const b = box.getBoundingClientRect(), before = left > 0.001 ? items : null, back = axis === 'x' && getComputedStyle(box).direction === 'rtl';
    first = back ? -room(axis) : 0; end = back ? 0 : room(axis);
    items = itemsOf(box, axis).map((el) => {
      const r = el.getBoundingClientRect(), half = (axis === 'x' ? r.width : r.height) / 2;
      return { el, half, mid: half + (axis === 'x' ? r.left - b.left + box.scrollLeft : r.top - b.top + box.scrollTop), was: 0 };
    });
    // An item made anew goes on from where the nearest one before it stood: both are walked once, in the order they lie.
    if (before && before.length) {
      const along = (list) => [...list].sort((a, b) => a.mid - b.mid), old = along(before);
      let i = 0;
      for (const it of along(items)) {
        while (i + 1 < old.length && Math.abs(old[i + 1].mid - it.mid) <= Math.abs(old[i].mid - it.mid)) i += 1;
        it.was = old[i].was;
      }
    }
    const apart = items.slice(1).map((it, i) => Math.abs(it.mid - items[i].mid) - it.half - items[i].half);
    pitch = apart.length ? Math.max(1, 2 * Math.max(...items.map((it) => it.half)) + Math.max(0, ...apart)) : Infinity;
  };
  // What shows now goes back on its own from here, and the gaps open anew.
  const keep = () => { const from = anchor(), now = way(axis); for (const it of items) it.was = moved(it, from, now); left = 1; gap = 0; };
  // Content that grew during the scroll (a picture that loaded, an item that opened) has moved the end on: seen there. The
  // items stood close at the old end, and it is from there that they stretch towards the new one.
  const grown = () => { if (Math.abs(way(axis)) >= end - first - 1 && room(axis) > end - first + 1) { keep(); measure(); } };
  // A list that makes its rows anew as it scrolls (virtual()) puts them in after this frame's answer: they get theirs
  // before they are painted.
  const news = new MutationObserver((list) => {
    if (!list.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && n.matches(ITEMS)))) return;
    measure(); lay();
  });
  const rest = () => { cancelAnimationFrame(raf); raf = 0; news.disconnect(); settle(); items = null; gap = 0; left = 0; over = 0; give = 0; };
  // How far an item stands from its place: nought up to the hand, then farther with every item that follows. Never by
  // more than there is still to scroll, so the last item arrives where it rests. The place of the box is read once for all
  // items: read between two of them, it would lay the page out anew for each.
  const moved = ({ mid, half, was }, from, now) => {
    const behind = gap > 0 ? Math.max(0, mid - half - from) : Math.max(0, from - mid - half);
    return within((behind / pitch) * gap + was * left, Math.min(0, first - now), Math.max(0, end - now));
  };
  const lay = () => {
    const view = length(), now = way(axis), middle = now + view / 2, from = anchor();
    for (const it of items) {
      const { el, mid, half } = it;
      if (Math.abs(mid - middle) - half > view) { if (el.style.translate) el.style.translate = ''; continue; }
      const by = moved(it, from, now) - give;
      el.style.translate = axis === 'x' ? `${by.toFixed(2)}px` : `0 ${by.toFixed(2)}px`;
    }
  };
  const frame = (now) => {
    grown();
    const dt = Math.max(1, now - last), speed = (place() - at) / dt, near = 1 - Math.exp(-dt / num('--rk-scroll-settle'));
    last = now; at = place();
    left *= 1 - near;
    gap += (within(speed / num('--rk-scroll-speed'), -1, 1) * px('--rk-scroll-gap') - gap) * near;
    give += (Math.sign(over) * px('--rk-scroll-give') * (1 - Math.exp(-Math.abs(over) / num('--rk-scroll-settle'))) - give) * near;
    over *= 1 - near;
    // The browser scrolls a frame or more after it was asked to: only then does standing still mean rest.
    if (now - asked > num('--rk-scroll-settle') && Math.abs(speed) < 0.01 && Math.abs(gap) < 0.05 && left < 0.001 && Math.abs(give) < 0.05) { rest(); return; }
    lay();
    raf = requestAnimationFrame(frame);
  };
  // The hand is at another point of the view: what is stretched goes back, and the gaps open anew from there. A finger
  // takes hold of the item it finds where it shows, so that item's place becomes the one it rests in.
  const grip = (point, finger) => {
    const b = box.getBoundingClientRect(), to = axis === 'x' ? point.clientX - b.left : point.clientY - b.top;
    if (!finger && !held && Math.abs(to - hand) < 1) return;
    if (items && items.length) {
      keep();
      if (finger) {
        const old = way(axis), off = items.map((it) => Math.abs(it.mid + it.was - give - old - to) - it.half);
        box.scrollTo({ [axis === 'x' ? 'left' : 'top']: old - items[off.indexOf(Math.min(...off))].was, behavior: 'instant' });
        const by = old - way(axis); at = place();
        for (const it of items) it.was -= by;
      }
    }
    held = finger; hand = finger ? to + way(axis) : to;
    if (items && finger) lay();
  };
  return {
    rest,
    // A finger comes down on what is still moving, and is lifted.
    caught(point) { held = false; if (raf) grip(point, true); },
    lifted() { if (held) { hand = anchor() - way(axis); held = false; } },
    // By how much someone scrolls on, and where the hand is; past the end of the box it gives.
    scrolled(along, delta, point, finger) {
      if (!ms('--rk-duration-short')) return;
      if (along !== axis) { rest(); axis = along; held = false; }
      if (!finger || !held) grip(point, finger);
      if (!raf) { measure(); news.observe(box, { childList: true, subtree: true }); at = place(); last = performance.now(); raf = requestAnimationFrame(frame); }
      asked = performance.now();
      if (delta > 0 ? way(axis) >= end - 1 : way(axis) <= first + 1) over += delta;
    },
  };
}
export function elastic(root = document) {
  const boxes = new Map();
  const scrolls = (el, axis) => { const s = getComputedStyle(el); return axis === 'x' ? el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(s.overflowX) : el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(s.overflowY); };
  const above = (target) => { const path = []; for (let n = target; n && n !== document.body && n.nodeType === 1; n = n.parentElement) path.push(n); return path; };
  const answer = (path, dx, dy, point, finger) => {
    const boxAt = (axis) => path.find((n) => scrolls(n, axis));
    let axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y', el = boxAt(axis);
    if (!el && axis === 'y') { axis = 'x'; el = boxAt(axis); }                              // the wheel over a panorama
    if (!el) return;
    if (!boxes.has(el)) boxes.set(el, elasticBox(el));
    boxes.get(el).scrolled(axis, dx || dy, point, finger);
  };
  const unit = (e) => (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
  const wheel = (e) => { if (!e.ctrlKey) answer(above(e.target), (e.shiftKey ? e.deltaY : e.deltaX) * unit(e), e.shiftKey ? 0 : e.deltaY * unit(e), e, false); };
  // A finger's events go to what it came down on, also once a list that makes its rows anew has taken that row away: so
  // they are heard there, and the boxes around it are those of the moment it came down.
  let touch = null;
  const pressed = new Map(), finger = { touchmove: (e) => { if (!root.contains(e.target)) move(e); }, touchend: (e) => up(e), touchcancel: (e) => up(e) };
  const down = (e) => {
    pressed.set(e.target, above(e.target)); for (const [type, hear] of Object.entries(finger)) e.target.addEventListener(type, hear, { passive: true });
    touch = e.touches.length === 1 ? e.touches[0] : null;
    if (touch) boxes.forEach((b, el) => { if (pressed.get(e.target).includes(el)) b.caught(touch); });
  };
  const move = (e) => { const t = e.touches[0]; if (touch && touch.identifier === t.identifier) answer(pressed.get(t.target) || [], touch.clientX - t.clientX, touch.clientY - t.clientY, touch, true); touch = t; };
  // What draws a surface along with the finger (sheet()) says so further up, by preventing the scroll: a finger is told of
  // once all have heard it. One whose row is gone reaches nobody further up.
  const passed = (e) => { if (e.defaultPrevented) touch = e.touches[0]; else move(e); };
  const off = () => { pressed.forEach((_, el) => { for (const [type, hear] of Object.entries(finger)) el.removeEventListener(type, hear); }); pressed.clear(); };
  const up = (e) => { if (!e.touches.length) { off(); boxes.forEach((b) => b.lifted()); } };
  root.addEventListener('wheel', wheel, { passive: true }); root.addEventListener('touchstart', down, { passive: true }); root.addEventListener('touchmove', passed, { passive: true });
  return {
    destroy() {
      root.removeEventListener('wheel', wheel); root.removeEventListener('touchstart', down); root.removeEventListener('touchmove', passed); off();
      boxes.forEach((b) => b.rest()); boxes.clear();
    },
  };
}

// Focus --------------------------------------------------------------------------------------------------------------
// ringTravels(root): the keyboard's focus ring goes from one control of a group to the next over duration-press, so the
// eye follows it; between groups, while a key is held, and where no key led there, it is simply there. The control has
// focus from the first frame, so Enter acts on it at once: only the ring's picture is on its way. Where Tab brings a
// control in from outside the view, the scroller glides there over duration-short instead, and the ring comes with it.
const RING_GROUPS = '[role=menu], [role=tablist], [role=radiogroup], [role=toolbar], [role=listbox], [role=tree], [role=grid], .rk-tiles, .rk-rows, .rk-folds, .rk-pivot, .rk-appbar, .rk-actions, tbody';
export function ringTravels(root = document) {
  let pressed = false, tab = false, last = null, ring = null, byKey = false, gone = false, left = null;
  // The ring is the keyboard's: a press of the pointer takes it away (data-rk-pointer, read by the stylesheet) until a key
  // moves the focus, or the active entry of a list that keeps the focus. A bare Shift moves nothing.
  // The attribute is the page's, so the hands are heard on the document, whatever the root. A key pressed in a frame or in
  // the browser's own bar is not heard at all: once the window has lost the focus, focus that comes without a press counts
  // as a key's, unless the window only gives it back to what had it, as it does just before a click that returns to the page.
  // The key that left the window is no key of the page's: it is forgotten there, or its own shortcut would bring the ring back.
  const page = document.documentElement, shows = () => page.removeAttribute('data-rk-pointer');
  const hides = () => { byKey = gone = false; land(); page.setAttribute('data-rk-pointer', ''); };
  const keyed = (e) => { byKey = true; if (/^(Tab|Arrow|Home|End|Page)/.test(e.key)) shows(); }, led = (e) => { if (byKey || (gone && e.target !== left)) shows(); gone = false; };
  const away = () => { gone = true; byKey = false; left = document.activeElement; };
  // The box that shows a control's ring: its own, or that of the label or the track it stands in for.
  const ringed = (el) => [el, el.closest('label'), el.nextElementSibling, el.firstElementChild].find((b) => { if (!b) return false; const s = getComputedStyle(b); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0; });
  const land = () => { if (!ring) return; ring.to.removeAttribute('data-rk-ringless'); ring.el.remove(); ring = null; };
  const travel = (from, to) => {
    const d = ms('--rk-duration-press'), a = (ring ? ring.el : from).getBoundingClientRect(), b = to.getBoundingClientRect();
    land();
    if (!d || !a.width || !b.width) return;
    const s = getComputedStyle(to), el = document.createElement('i'), box = (r) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    el.className = 'rk-ring'; el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, box(b), { outlineWidth: s.outlineWidth, outlineOffset: s.outlineOffset, outlineColor: s.outlineColor });
    (to.closest('dialog, [popover]') || document.body).append(el);
    // A box that has moved, as a sheet has, is what `fixed` counts from in it, not the window: the ring starts by as much off.
    const put = el.getBoundingClientRect(), dx = b.left - put.left, dy = b.top - put.top;
    for (const r of [a, b]) { r.x += dx; r.y += dy; }
    Object.assign(el.style, box(b));
    const mine = ring = { el, to };
    to.setAttribute('data-rk-ringless', '');
    el.animate([box(a), box(b)], { duration: d, easing: css('--rk-ease-base') }).finished.catch(() => {}).then(() => { if (ring === mine) land(); });
  };
  // The browser scrolls with the focus. Where each box stood is read as Tab goes down, so a scroll for another reason that no
  // event has told of yet is not taken for the focus's own: put the box back there and glide.
  const stood = new Map(), prune = () => { for (const n of stood.keys()) if (!n.isConnected) stood.delete(n); };
  const scrolled = (e) => { const n = e.target === document ? document.scrollingElement : e.target; if (!n) return; if (!stood.has(n)) prune(); stood.set(n, n.scrollTop); };
  const gliding = new Set(), stop = () => { gliding.forEach(haltScroll); gliding.clear(); };
  // True once the browser has moved the box from where it stood; a glide under way gives way to it.
  const moved = (n, before, smooth) => {
    const to = n.scrollTop;
    if (Math.abs(to - before) < 1 || getComputedStyle(n).scrollBehavior === 'smooth') return false;
    haltScroll(n); gliding.delete(n); land();
    if (!smooth) return true;
    n.scrollTo({ top: before, behavior: 'instant' }); gliding.add(n);
    animateScroll(n, to, ms('--rk-duration-short'), bezier('--rk-ease-base'), 'top');
    return true;
  };
  const glideIn = (el, smooth) => {
    const boxes = [];
    for (let n = el.parentElement; n; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 1) boxes.push([n, stood.get(n) ?? 0]);
    const late = boxes.filter(([n, before]) => !moved(n, before, smooth));
    late.forEach(([n]) => { if (gliding.delete(n)) haltScroll(n); });     // where the browser has not scrolled, the control is in view, or it scrolls later: the glide to the last one would take it out again
    if (smooth) requestAnimationFrame(() => late.forEach(([n, before]) => moved(n, before, smooth)));     // a browser that scrolls after it tells of the focus
  };
  const standNow = () => { prune(); for (let n = document.activeElement; n; n = n.parentElement) stood.set(n, 0); for (const n of stood.keys()) stood.set(n, n.scrollTop); };
  const key = (e) => { pressed = !e.repeat; tab = pressed && e.key === 'Tab'; if (tab) standNow(); }, up = () => { pressed = false; };
  const focusin = (e) => {
    const el = e.target, was = last, box = el.matches(':focus-visible') ? ringed(el) : null, group = el.closest(RING_GROUPS);
    last = box ? { el, box } : null;
    if (box && was && pressed && group && group.contains(was.el) && was.el !== el) travel(was.box, box); else land();
    if (tab || gliding.size) glideIn(el, tab && ms('--rk-duration-short') > 0);
    tab = false;
  };
  window.addEventListener('blur', away); document.addEventListener('pointerdown', hides, true); document.addEventListener('keydown', keyed, true); document.addEventListener('focusin', led, true);
  root.addEventListener('keydown', key, true); root.addEventListener('keyup', up, true); root.addEventListener('focusin', focusin); root.addEventListener('scroll', scrolled, { capture: true, passive: true }); root.addEventListener('wheel', stop, { passive: true });
  return { destroy() { land(); stop(); shows(); window.removeEventListener('blur', away); document.removeEventListener('pointerdown', hides, true); document.removeEventListener('keydown', keyed, true); document.removeEventListener('focusin', led, true); root.removeEventListener('wheel', stop); root.removeEventListener('scroll', scrolled, true); root.removeEventListener('keydown', key, true); root.removeEventListener('keyup', up, true); root.removeEventListener('focusin', focusin); } };
}

// Start --------------------------------------------------------------------------------------------------------------
// The defaults for a page: restore the user's prefs, press on tiles, sheets, steppers, sliders, switches, tile grids
// (one tab stop, arrows), row pictures that cannot be shown, and the first paint's build-in. An embedded page whose host
// owns theme, density and motion passes restore: false.
export function start({ root = document, restore = true, locale: tag = '', strings: words = null, focusFallback = null } = {}) {
  if (tag) setLocale(tag);
  if (focusFallback) fallbackFocus = focusFallback;
  if (words) setStrings(words);
  if (restore) prefs.restore();
  const parts = [press(root), folds(root)];
  root.querySelectorAll('dialog.rk-sheet').forEach((d) => parts.push(sheet(d)));
  root.querySelectorAll('.rk-stepper').forEach((s) => parts.push(stepper(s)));
  root.querySelectorAll('.rk-tiles').forEach((g) => { if (!g.hasAttribute('data-rk-select') && g.querySelector(OPENS)) parts.push(grid(g)); });
  root.querySelectorAll('input.rk-range').forEach(rangeFill);
  root.querySelectorAll('.rk-toggle input[type=checkbox]').forEach((i) => i.setAttribute('role', 'switch'));
  parts.push(tips(), ringTravels(root), elastic(root));
  root.querySelectorAll('.rk-segments').forEach((g) => segChosen.set(g, segOf(g)));
  document.addEventListener('input', onRange);
  document.addEventListener('change', onSegment);
  // An error does not bubble: heard on its way down. A picture that failed before this ran is found by its decode; a
  // decode also fails when the page changes the source meanwhile, so only a picture that has failed is put away.
  document.addEventListener('error', onPictureError, true);
  root.querySelectorAll('img.rk-row-pic[src]').forEach((img) => { if (img.complete) img.decode().catch(() => { if (img.complete && !img.naturalWidth) noPicture(img); }); });
  parts.push({ destroy() { document.removeEventListener('input', onRange); document.removeEventListener('change', onSegment); document.removeEventListener('error', onPictureError, true); } });
  arrive(docEl());
  return { destroy() { parts.forEach((p) => p.destroy()); if (focusFallback && fallbackFocus === focusFallback) fallbackFocus = null; } };
}
