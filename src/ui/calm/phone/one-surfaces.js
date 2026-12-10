// One top-level surface at a time (docs/designs/phone-hud.md, 8): the table of surfaces and the rule. Pure: no DOM
// writes, no CSS import, so node --test drives it and Playwright can reuse it (page.evaluate with SURFACES' selectors).
//
// A surface is "top-level" when it is a window or a modal of its own (Character, the Bag, the Full Map, Help, the
// sign-up modal, Customize ...). A dialog that belongs to an open one (a confirm, an item detail, the "leave" question
// of the Menu, the consent -> email -> code steps of sign-up, which are one modal) is its child: it is not in the table,
// never closes its parent, and closes with it.

// MMO window stack ids (src/mmo/stack.js; econ/quadfun/pets/wardrobe/broom ride on it through api.mmo.windows.open or
// src/econ/layers.js). Only these are top-level surfaces.
export const MMO_TOP = {
  system: 'menu', character: 'character', quests: 'quests', options: 'options', blocked: 'blocked', help: 'mmo-help',
  profile: 'profile', letter: 'quest-letter', whisper: 'whisper',
  'econ-inventory': 'inventory', 'econ-market': 'market', 'broom-master': 'broom-master', 'wd-shop': 'wardrobe-shop',
  'year-departments': 'departments', 'qf-busker': 'busker', 'qf-claw': 'claw', 'qf-truck': 'food-truck', pets: 'pets',
};
// The Menu ('system', VITE_MENU_ESC's window titled Menu) is a window of the shell: a surface. A window opened by a tap
// inside it (Character, Quests, Help ...) is its child (the runtime's "opened from inside"): Esc goes back to the Menu,
// as today, and the pair counts as one. "The Menu's list" that spec 8 keeps out is the calm HUD's All-tools list
// (.calm-menu-open), which is no window and not in this table.
// On the stack but not surfaces (spec 8: NPC talk, the person menu, the invite toast): never closed by the rule, never
// close anything, and what sits on them belongs to them.
export const MMO_IGNORE = new Set(['talk', 'pmenu', 'invite']);
// Every other id on the stack (econ confirms 'econ-*', 'econ-read', 'wd-buy', pet adopt/unseal, 'ext:*' ...) is a
// child of the entry under it: closed with it, never on its own.

// windows on the stack that carry no data-win of their own
const MMO_SEL = {
  'broom-master': '.mmo-layer .broom-panel',
  'wd-shop': '.mmo-layer .wd-shop',
  pets: '.mmo-layer .pet-win',
  'year-departments': '.mmo-layer .yr-dir',
  'qf-truck': '.mmo-layer .qf-truck-win',
};

// Every top-level surface: name, a selector that matches only while it is open (document.querySelector(sel) !== null
// means open; no layout read), how it closes (its own path; the runtime in one-modal.js runs it), and when it is
// blocking: while it is open a newly opened surface is the one that yields, because closing it would lose typed
// text, a pending code, a server step or a running game. `mmo` = the MMO stack id (closed with api.mmo.windows.close,
// which runs the window's own onClose). `closeSel` = the surface's own × (its click handler is its close path:
// .has-modal, the touch layer, focus all follow). `block`: true = always; 'input' = while it holds typed text, a
// ticked box or a pending code; 'firstCreate' = while the character does not exist yet. `leaf`: nothing opens from
// inside it as a window, so it is never a parent (a window that opens just after a tap in the sign-up yields to it).
export const SURFACES = [
  // classic modals of the HUD (src/ui/modal.js createModal; src/ui/hud.js syncModal keeps .has-modal and the touch layer)
  { name: 'settings', sel: '.modal.modal-settings:not([hidden])', closeSel: '.modal-head .icon-btn' },
  { name: 'about', sel: '.modal.modal-about:not([hidden])', closeSel: '.modal-head .icon-btn' },
  { name: 'help', sel: '.modal.modal-help:not([hidden])', closeSel: '.modal-head .icon-btn' },
  { name: 'hunt-bag', sel: '.modal.modal-bag:not([hidden])', closeSel: '.modal-head .icon-btn' },
  { name: 'standing', sel: '.modal.modal-standing:not([hidden])', closeSel: '.modal-head .icon-btn' },
  { name: 'sheet', sel: '.modal.modal-sheet:not([hidden])', closeSel: '.modal-head .icon-btn' },
  { name: 'stopped', leaf: true, sel: '.modal.modal-stopped:not([hidden])', block: true, why: 'the shared campus stopped for good: the player must read it' },
  { name: 'signup', leaf: true, sel: '.modal.modal-signin:not(.modal-unr-verify):not([hidden])', closeSel: '.modal-head .icon-btn', block: 'input', why: 'typed e-mail, ticked consent or a pending code (consent -> email -> code are steps of this one modal)' },
  { name: 'unr-verify', leaf: true, sel: '.modal.modal-unr-verify:not([hidden])', closeSel: '.modal-head .icon-btn', block: 'input', why: 'typed e-mail or a pending code' },
  { name: 'report', leaf: true, sel: '.modal.modal-report:not([hidden])', closeSel: '.modal-head .icon-btn', block: 'input', why: 'typed report note' },
  { name: 'map', sel: '.fullmap:not([hidden])', closeSel: '.fm-close', hudCloseAll: true },
  // onboarding (src/onboard/controller.js): Customize in game (title root with .onb-ingame-cust) and the rename modal
  { name: 'customize', leaf: true, sel: '.onb-ingame-cust:not([hidden])', onboard: 'customize', block: 'firstCreate', why: 'first create: the character does not exist yet' },
  { name: 'rename', leaf: true, sel: '.onb-rename-backdrop:not([hidden])', block: true, why: 'a typed name the server refused' },
  // YEAR modals that own the screen (src/econ/layers.js modalShowing): never closed from here
  { name: 'declare-gate', sel: '.yr-gate-backdrop:not([hidden])', block: true, why: 'mandatory Declare window, no close' },
  { name: 'class-game', sel: '.cg-backdrop', block: true, why: 'a running class mini-game (closing loses the lesson)' },
  { name: 'advisor', sel: '.yr-adv-backdrop:not([hidden])', block: true, why: 'advising conversation; it opens the departments list from inside (a flow)' },
  // MMO stack windows (DOM view; the runtime uses the stack itself). data-win is the stack id where the window sets it.
  ...Object.entries(MMO_TOP).map(([id, name]) => ({ name, mmo: id, sel: MMO_SEL[id] || `[data-win="${id}"]` })),
];

/** Does an open surface's element hold the player's input (typed text, a ticked box, a pending code)? */
export function holdsInput(el) {
  if (!el?.querySelectorAll) return false;
  if (el.querySelector('input.is-code')) return true; // sign-up / UNR verify: a code was sent and is awaited
  for (const i of el.querySelectorAll('input, textarea')) {
    if (i.type === 'radio') continue; // one of a group is always chosen (Report opens with a reason picked): not input
    if (i.type === 'checkbox') { if (i.checked) return true; continue; }
    if (i.type === 'hidden' || i.type === 'range' || i.type === 'button' || i.type === 'submit') continue;
    if (String(i.value || '').trim()) return true;
  }
  return false;
}

/** Is this open surface blocking now? s: a SURFACES row, el: its open element, created: has the character been made. */
export function isBlocking(s, el, { created = true } = {}) {
  if (!s?.block) return false;
  if (s.block === true) return true;
  if (s.block === 'input') return holdsInput(el);
  if (s.block === 'firstCreate') return created === false;
  return false;
}

export const byName = (name) => SURFACES.find((s) => s.name === name) || null;
/** may `name` be the parent of a surface opened from inside it? */
export const canParent = (name) => { const s = byName(name); return !!s && !s.leaf; };
/** may `name` be a child (stay open with the surface it was opened from)? Only a window of the MMO stack: it is drawn
 *  over its parent. A classic modal, the Full Map, Customize and the rename modal are drawn UNDER the window layer, so
 *  as a child one would lie hidden behind its parent (the sign-up opened by Character's "enroll" button): it is a
 *  surface of its own instead, and the window it was opened from closes. */
export const canBeChild = (name) => { const s = byName(name); return !!s && !!s.mmo; };

/**
 * The census: names of the top-level surfaces open now, in table order. `doc` is a document (or an element to scope
 * to). Pure read of the DOM by selectors only, the same in the game and in Playwright:
 *   page.evaluate(() => window.__calm.phone.parts.oneModal.open())   // the runtime's view, children folded in
 * A surface the runtime knows to be a child of another open one (opened from inside it, see one-modal.js) is still
 * listed here; use the runtime's open() for the rooted count.
 */
export function openSurfaces(doc) {
  const out = [];
  for (const s of SURFACES) { try { if (doc?.querySelector?.(s.sel)) out.push(s.name); } catch { /* bad selector in an old engine */ } }
  return out;
}

/**
 * Top-level entries of an MMO stack (ids bottom to top): [{ name, id, children: [ids above it that belong to it] }].
 * An id that is neither top-level nor ignored is a child of the nearest entry under it (conservative: never closed or
 * counted on its own; it closes with that entry). What sits on an ignored entry (the Menu's 'leave') is ignored too.
 */
export function mmoEntries(ids = []) {
  const out = [];
  let owner = null; // the entry new children belong to: a top-level row, or 'ignore'
  for (const id of ids) {
    const name = MMO_TOP[id];
    if (name) { owner = { name, id, children: [] }; out.push(owner); continue; }
    if (MMO_IGNORE.has(id)) { owner = 'ignore'; continue; }
    if (owner && owner !== 'ignore') owner.children.push(id);
  }
  return out;
}

/**
 * The rule. Input:
 *   prev: names open at the last check, oldest first
 *   now:  names open now (any order; order among several new ones = the order they were seen)
 *   blocking: Set (or array) of names that are blocking now
 *   parents: { child: parent } for open surfaces that are children of another open one
 * Output: { close: names to close now (with their children, by the runtime), yield: new names that must give way to
 * a blocking one (the runtime waits a moment first: a blocking modal that is itself closing, like sign-up after its
 * last step, must not take the new surface with it), keep: the surface that won (or null) }.
 * Rules: when nothing new opened, nothing happens. Children never close their parent and never close anything (a
 * child is never the winner). Last opened wins, unless an older open surface is blocking: then the new ones yield. A
 * new blocking surface wins over a new plain one.
 */
export function planOneModal({ prev = [], now = [], blocking = [], parents = {} } = {}) {
  const block = blocking instanceof Set ? blocking : new Set(blocking);
  const prevSet = new Set(prev);
  const fresh = now.filter((n) => !prevSet.has(n));
  const old = prev.filter((n) => now.includes(n));
  const rootOf = (n) => { const seen = new Set(); let r = n; while (parents[r] && now.includes(parents[r]) && !seen.has(r)) { seen.add(r); r = parents[r]; } return r; };
  const freshRoots = fresh.filter((n) => !(parents[n] && now.includes(parents[n])));
  if (!freshRoots.length) return { close: [], yield: [], keep: null };
  // an old surface that is blocking protects its whole family: its root counts as blocking (a blocking child must not
  // be closed with a parent that lost)
  const oldBlocking = [...new Set(old.filter((n) => block.has(n)).map(rootOf))];
  if (oldBlocking.length) return { close: [], yield: freshRoots.filter((n) => !oldBlocking.includes(rootOf(n))), keep: oldBlocking[oldBlocking.length - 1] };
  const winner = [...freshRoots].reverse().find((n) => block.has(n)) || freshRoots[freshRoots.length - 1];
  // close every other open root (its children go with it); the winner's own children stay
  const close = [];
  for (const n of [...old, ...fresh]) if (rootOf(n) === n && n !== winner && !close.includes(n)) close.push(n);
  return { close, yield: [], keep: winner };
}

/**
 * Loop guard: the same surface closed by the rule more than `max` times within `windowMs` means two surfaces keep
 * re-opening each other (A closes B whose close re-opens A): stop acting on it. Pure over a log of { name, at }.
 */
export function tooMany(log, name, at, { max = 3, windowMs = 2000 } = {}) {
  return log.filter((e) => e.name === name && at - e.at <= windowMs).length >= max;
}
