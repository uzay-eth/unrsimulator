// The Inventory window (spec section 11): page tabs I / II, a 5x9 grid, a Pending strip, the money (Wolf Bucks) and Sort.
// One grid: after the page's slots come the campus hunt's finds (api.hunt, read through src/ui/huntutil.js by install.js),
// in the same slot look; they hold no ECON slot, no ECON action ever names one, and a tooltip or a tap says what each is
// for (a quest that asks for it, the Everything look). Desktop: right-click uses, left-drag moves,
// a drop on the same kind merges, Shift+drag splits, arrows / Enter / Delete on the keyboard. Phone (a finger): a long
// press of 450 ms uses (a ring fills under the finger), a tap selects and shows Use / Destroy; no drag, Sort instead.
// CI3-1: every item action carries the id of the item the player sees in that slot. One lookup (itemOf / heldItem)
// serves every place an item action starts: right-click, a long press (and its pointer-down), a tap or click (select),
// the action bar's Use / Move in / Destroy, Enter / Delete, a drag (its item and the slot it lands on) and the Pending
// strip. It returns the painted item only while it is the stored one: a slot whose chest lid still animates (it shows
// the chest, while the slot already holds what came out) is inert, and so is any slot whose painting differs from the
// state. Nothing is sent and nothing is queued then. (A double click has no handler: two clicks select.) A find's tile
// has no slot number (no data-econ-slot) and none of those handlers: it is inert to all of them, and a drop on it lands
// nowhere.
import { h } from '../ui/util.js';
import { SLOTS_PER_PAGE, BAG_COLS, BAG_ROWS, MAX_PAGES, BOOK_LOOP_TEXT } from '../../shared/econ.js';
import { UNR_CHEST_ID, UNR_CHEST_OPEN_HINT } from '../../shared/econ-unr.js';
import { fillMoney, money, moneyName } from './money.js';
import { itemInfo, gridCells, pendingItems, pageTabs, nextPage, joeModel, moveFocus, dropAction } from './model.js';
import { createPress } from './press.js';
import { readResultText } from './books.js';

export const OPEN_ANIM_MS = 600;
const DRAG_PX = 4;
const TOUCH_CLICK_GUARD_MS = 600;
/** Said when a click finds its action still unanswered (CI3-2: the client holds the key until the server's answer). */
export const WAIT_TEXT = 'Still waiting for the campus server. Try again in a moment.';

const ICON = {
  chest: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-lid" d="M5 13a6 6 0 0 1 6-6h10a6 6 0 0 1 6 6v1H5z"/><rect class="ei-body" x="5" y="14" width="22" height="12" rx="2"/><rect class="ei-lock" x="14" y="12" width="4" height="6" rx="1"/></svg>',
  box: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-lid" d="M4 9h24v5H4z"/><rect class="ei-body" x="6" y="14" width="20" height="12" rx="1.5"/><path class="ei-lock" d="M15 9h2v17h-2z"/></svg>',
  book: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-body" d="M7 5h15a3 3 0 0 1 3 3v19H10a3 3 0 0 1-3-3z"/><path class="ei-page" d="M10 24h15v3H10a1.5 1.5 0 0 1 0-3z"/><path class="ei-lock" d="M12 10h9M12 13.5h7"/></svg>',
  top: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-body" d="M11 5l5 3 5-3 7 5-3 5-3-2v14H10V13l-3 2-3-5z"/></svg>',
  bottom: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-body" d="M9 5h14l2 22h-6l-3-14-3 14H7z"/></svg>',
  shoes: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-body" d="M5 18l3-8h6l2 5 9 3a3 3 0 0 1 2 3v2H5z"/></svg>',
  hat: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-body" d="M8 19a8 8 0 0 1 16 0zM4 20h24v3H4z"/></svg>',
  hands: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-body" d="M11 27V14.5a5 5 0 0 1 10 0v3.1l2.3-2a1.9 1.9 0 0 1 2.6 2.7L21 23.6V27z"/><path class="ei-lock" d="M11 23h10"/></svg>', // WARDROBE: gloves
  pet: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle class="ei-body" cx="16" cy="19.5" r="5.5"/><circle class="ei-body" cx="9.2" cy="13.2" r="2.4"/><circle class="ei-body" cx="13.8" cy="9.5" r="2.4"/><circle class="ei-body" cx="18.2" cy="9.5" r="2.4"/><circle class="ei-body" cx="22.8" cy="13.2" r="2.4"/></svg>',
  // PROF_ERRANDS: a sealed scroll (a bound quest parcel); the seal is the ei-lock dot, the roll the ei-lid
  quest: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-body" d="M10 5h12a3.5 3.5 0 0 1 3.5 3.5v15A3.5 3.5 0 0 1 22 27H10a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z"/><path class="ei-lid" d="M7 8.5A3.5 3.5 0 0 1 10.5 5H13v22h-2.5A3.5 3.5 0 0 1 7 23.5z"/><circle class="ei-lock" cx="19.5" cy="16" r="3.6"/><path class="ei-page" d="M13.5 10h6M13.5 13h4"/></svg>',
  // QUAD_FUN: fallback ribbon star icon for bound claw keepsakes
  keepsake: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="ei-body" d="M16 5l3.2 6.5 7.2 1-5.2 5.1 1.2 7.2L16 21.4 9.6 24.8l1.2-7.2-5.2-5.1 7.2-1z"/></svg>',
  unknown: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle class="ei-body" cx="16" cy="16" r="9"/></svg>',
};
let petIconProvider = null;
/** PETS (src/pets): register a species SVG icon provider for Bag slots and Market rows. */
export function setPetIconProvider(fn) {
  petIconProvider = typeof fn === 'function' ? fn : null;
}
let keepsakeIconProvider = null;
/** QUAD_FUN (src/quadfun): register an SVG icon provider for Claw Machine keepsakes in Bag slots. */
export function setKeepsakeIconProvider(fn) {
  keepsakeIconProvider = typeof fn === 'function' ? fn : null;
}
export function iconFor(info) {
  if (info.category === 'pet') {
    const svg = petIconProvider?.(info);
    if (typeof svg === 'string' && svg) return svg;
    return ICON.pet;
  }
  if (info.category === 'keepsake') {
    const svg = keepsakeIconProvider?.(info);
    if (typeof svg === 'string' && svg) return svg;
    return ICON.keepsake;
  }
  if (info.category === 'wear') return ICON[info.wearSlot] || ICON.top;
  return ICON[info.category] || ICON.unknown;
}

/** The footer's money tip: what Wolf Bucks are for. */
export const MONEY_TIP = `${moneyName} buy clothes at the campus store in the Joe, and more Bag space.`;

/** What ECON windows say while connected but this holder's econ_state has not come (a sign-in, a switch, the lock). */
export const NO_STATE_TEXT = 'Loading your save…';

/** "2× Nursing Skill Book, 1× English Skill Book" */
export function openedText(opened) {
  // only entries the server could mean ({ kind, qty }): a null or a string in the list is skipped, never thrown on
  return (Array.isArray(opened) ? opened : []).filter((o) => o && typeof o === 'object' && typeof o.kind === 'string')
    .map((o) => `${Math.max(1, o.qty | 0)}× ${itemInfo(o.kind).name}`).join(', ');
}

export function createInventory({
  client, layers, toast = () => {}, reducedMotion = () => false,
  // the hunt's finds to show after the slots: [{ id, name, n, tier, icon (svg), reason, where }] (install.js)
  finds = () => [],
  vibrate = (ms) => { try { globalThis.navigator?.vibrate?.(ms); } catch {} },
  doc = document, win = window, setTimer = setTimeout, clearTimer = clearTimeout, autoFocus = () => true,
  visitorNote = () => null,
  // a Skill Book's Read goes through the Read dialog (books.js): readBook(item, recheck), where recheck() is the item as
  // the player still sees it, or null; bookHint(item) is the tooltip's line on where the book goes now (or null)
  readBook = null, bookHint = () => null, catalogOpts = () => undefined,
  // a Skill Book's lines for the tooltip and the action bar (books.js bookLines): [{ cls, text }]; null: bookHint's one line
  bookLines = null,
} = {}) {
  let page = 0;
  let focus = 0;
  // the selected item, by its id and where it was when selected; it stays selected only while that item is still there
  let selected = null; // { place: 'bag', id, slot } | { place: 'pending', id }
  let opened = false;
  let cells = new Array(SLOTS_PER_PAGE).fill(null);
  let pend = [];
  let lastTouch = -1e9;
  let drag = null;
  let tipArmed = false, park = null, quietFocus = false; // the tooltip waits for a real pointer move (open())
  const painted = new WeakMap(); // slot element -> the item painted in it (null: empty): what the player sees there
  const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());

  // ---- frame
  const el = h('section', 'mmo-win econ-inv');
  el.setAttribute('data-win', 'econ-inventory');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Inventory');
  const head = h('header', 'mmo-win-head econ-inv-head');
  const title = h('h2', 'mmo-win-title econ-inv-title', 'Inventory');
  const x = h('button', 'mmo-x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', 'Close Inventory');
  head.append(title, x);

  const body = h('div', 'mmo-win-body econ-inv-body allow-scroll');
  const pendWrap = h('div', 'econ-pending');
  pendWrap.hidden = true;
  const pendHead = h('div', 'econ-pend-head');
  pendHead.append(h('strong', '', 'Pending'), h('small', '', 'Your inventory was full. Tap one to move it in.'));
  const pendStrip = h('div', 'econ-pend-strip');
  pendWrap.append(pendHead, pendStrip);

  // Joe's (only while the server says the player stands there): the bookstore counter and the campus-store rack
  const joe = h('section', 'econ-joe');
  joe.hidden = true;
  joe.setAttribute('aria-label', 'Joe\'s bookstore');

  // a row other features may fill (the Broom Master's broom slot, on 'econ-bag-open' below); empty and hidden otherwise
  const extras = h('div', 'econ-inv-extras');
  extras.hidden = true;

  const pages = h('div', 'econ-pages');
  pages.setAttribute('role', 'tablist');
  pages.setAttribute('aria-label', 'Inventory pages');
  const pageBtns = Array.from({ length: MAX_PAGES }, (_, p) => {
    const b = h('button', 'econ-page');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('data-econ-page', String(p));
    b.addEventListener('click', () => pickPage(p));
    pages.append(b);
    return b;
  });

  const grid = h('div', 'econ-grid');
  grid.setAttribute('role', 'grid');
  grid.setAttribute('aria-label', 'Inventory page I');
  grid.style.setProperty('--econ-cols', String(BAG_COLS));
  const slotEls = [];
  for (let r = 0; r < BAG_ROWS; r++) {
    for (let c = 0; c < BAG_COLS; c++) {
      const i = r * BAG_COLS + c;
      const s = h('button', 'econ-slot is-empty');
      s.type = 'button';
      s.setAttribute('data-econ-slot', String(i));
      s.setAttribute('role', 'gridcell');
      s.tabIndex = i === 0 ? 0 : -1;
      wireSlot(s, () => ({ place: 'bag', index: i }));
      slotEls.push(s);
      grid.append(s);
    }
  }

  const act = h('div', 'econ-act');
  act.hidden = true;
  const actName = h('strong', 'econ-act-name');
  const actDoes = h('small', 'econ-act-does');
  const actInfo = h('div', 'econ-act-info');
  actInfo.append(actName, actDoes);
  const actUse = h('button', 'econ-btn econ-act-use', 'Use');
  actUse.type = 'button';
  const actPetName = h('button', 'econ-btn econ-act-pet-name', 'Name');
  actPetName.type = 'button';
  actPetName.hidden = true;
  const actDestroy = h('button', 'econ-btn is-warn econ-act-destroy', 'Destroy');
  actDestroy.type = 'button';
  act.append(actInfo, actUse, actPetName, actDestroy);
  actUse.addEventListener('click', () => {
    const it = selectedItem();
    if (it) useItem(it);
    else if (wearPart?.selectedWorn?.()) wearPart.takeOff(); // WARDROBE: a worn piece is selected: Take off
  });
  actPetName.addEventListener('click', () => { const it = selectedItem(); if (it) petPart?.onName?.(it); });
  actDestroy.addEventListener('click', () => { const it = selectedItem(); if (it && !actDestroy.disabled) destroyDialog(it); });

  const foot = h('div', 'econ-foot');
  const silver = h('span', 'econ-silver');
  silver.title = MONEY_TIP;
  // "?": the rule of books in one sentence (a tap says it; a mouse also sees it on hover)
  const help = h('button', 'econ-btn econ-help', '?');
  help.type = 'button';
  help.title = BOOK_LOOP_TEXT;
  help.setAttribute('aria-label', 'How Skill Books work');
  help.addEventListener('click', () => toast(BOOK_LOOP_TEXT));
  const sortBtn = h('button', 'econ-btn econ-sort', 'Sort');
  sortBtn.type = 'button';
  sortBtn.addEventListener('click', () => { if (!guardOnline()) return; sent(client.sort(), 'sort'); });
  foot.append(silver, help, sortBtn);

  const empty = h('p', 'econ-empty', 'Connecting to the campus server…');
  // a visitor's Bag (install.js visitorNote: a guest holder, sign-in available): one line on keeping it by signing up,
  // over the slots, so it shows without scrolling the body (a phone's sheet shows about six rows of them)
  const visitor = h('p', 'econ-visitor-note');
  visitor.hidden = true;
  // the first-time guide's place while the Bag is open (guide.js fills it)
  const guideHost = h('div', 'econ-guide-host');
  guideHost.hidden = true;
  // an empty Bag says where books come from and what they do
  const bagHint = h('p', 'econ-bag-hint'); // its words only while it shows
  bagHint.hidden = true;
  // a course the last read passed and what it paid, said here too: an open window is drawn over the game's toast (on a
  // phone the Bag hides it whole). It heads the scrolling body, so it covers nothing and squeezes nothing on any screen,
  // until the next read, the Bag closing or another holder.
  const paid = h('p', 'econ-paid');
  paid.hidden = true;
  const sayPaid = (res) => {
    const text = opened && res?.completed?.length ? readResultText(res, catalogOpts()) : null;
    paid.textContent = text || '';
    paid.hidden = !text;
    if (text) body.scrollTop = 0; // in sight at once, however far the Bag was scrolled
  };
  const sayBagBanner = (text) => {
    const msg = opened && typeof text === 'string' && text ? text : '';
    paid.textContent = msg;
    paid.hidden = !msg;
    if (msg) body.scrollTop = 0;
  };
  // WARDROBE: the wear slots' place at the top of the Bag (src/wardrobe fills it through setWearPart; hidden without it)
  const wearHost = h('div', 'wd-host');
  wearHost.hidden = true;
  let wearPart = null; // { render(), selectedWorn() -> item | null, takeOff(), clear() }
  let petPart = null; // PETS (src/pets): header button, pet tile badge/name, tooltip, action bar and summon/unseal route
  body.append(paid, guideHost, wearHost, pendWrap, joe, extras, pages, visitor, bagHint, grid, act, empty);

  const tip = h('div', 'econ-tip');
  tip.hidden = true;
  tip.setAttribute('role', 'tooltip');
  const ring = h('div', 'econ-ring');
  ring.hidden = true;
  // the money and Sort stand under the scrolling body, so Joe's long sections never push them out of sight (QA L3)
  el.append(head, body, foot, tip, ring);

  x.addEventListener('click', () => close());

  // keyboard: arrows move focus, Enter uses, Delete asks to destroy (Esc is the layer stack's)
  grid.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    // on a find's tile Enter and Delete are not the focused slot's: a find has no action (the button's own Enter shows
    // its words)
    if ((k === 'Enter' || k === 'Delete' || k === 'Backspace') && e.target?.closest?.('[data-find]')) return;
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
      setFocus(moveFocus(focus, k), true);
    } else if (k === 'Enter') {
      if (e.repeat) { e.preventDefault(); e.stopPropagation(); return; } // a held key acts once
      const it = itemOf({ place: 'bag', index: focus });
      if (it) useItem(it);
    } else if (k === 'Delete' || k === 'Backspace') {
      if (e.repeat) { e.preventDefault(); e.stopPropagation(); return; }
      const it = itemOf({ place: 'bag', index: focus });
      if (it) destroyDialog(it);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ---- presses (a finger)
  let pressActed = false; // a press that acted (tap selected, hold used) cancels its touchend, so no click lands on what it opened
  const press = createPress({
    setTimer, clearTimer,
    onStart: (p) => showRing(p.x0, p.y0),
    onEnd: () => hideRing(),
    onHold: (target) => {
      lastTouch = now(); // the browser's own long-press contextmenu / click that may follow is not a second use
      pressActed = true; // and its touchend is cancelled, so no click lands on the dialog the hold opened
      // the item the finger went down on, and only while it is still in that place: a state that moved it (Sort, a
      // claim, a new chest) during the hold cancels the press (render), and this check holds even without a render
      const it = heldItem(target);
      if (!it) return;
      vibrate(15);
      useItem(it);
    },
    onTap: (target) => { pressActed = true; select(target); keepAboveAct(target.el); },
  });

  function wireSlot(s, targetOf) {
    s.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (now() - lastTouch < TOUCH_CLICK_GUARD_MS || press.active) return; // a long press's own menu event
      const it = itemOf(targetOf());
      if (it) useItem(it);
    });
    s.addEventListener('touchend', (e) => { if (pressActed) { pressActed = false; if (e.cancelable !== false) e.preventDefault?.(); } });
    s.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        lastTouch = now();
        pressActed = false;
        hideTip();
        // bound to the item under the finger now (its id and place), never to the slot: no hold on an empty slot (a tap
        // there only clears the selection)
        const t = targetOf();
        const it = itemOf(t);
        if (!it) { press.cancel(); select(t); return; }
        press.down(e.pointerId, e.clientX, e.clientY, { ...t, id: it.id, slot: it.place === 'bag' ? it.slot : null, el: s });
        return;
      }
      if (e.button !== 0) return;
      const t = targetOf();
      const it = itemOf(t);
      if (!it || t.place !== 'bag') return;
      // a second pointerdown before the pointerup (another button, a lost up): the old drag ends first, its window
      // listeners and ghost with it, so they never stack
      if (drag) endDrag();
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, item: it, shift: !!e.shiftKey, active: false, ghost: null };
      win.addEventListener?.('pointermove', onDragMove);
      win.addEventListener?.('pointerup', onDragUp);
      win.addEventListener?.('pointercancel', onDragCancel);
    });
    s.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') { press.move(e.pointerId, e.clientX, e.clientY); return; }
      if (drag?.active) return;
      // the Bag opens under a parked pointer: the browser's own move events there (the pointer did not move) show no
      // tooltip; the first move to another spot inside a slot does
      if (!tipArmed) {
        if (!park) { park = { x: e.clientX, y: e.clientY }; return; }
        if (e.clientX === park.x && e.clientY === park.y) return;
        tipArmed = true;
      }
      showTip(itemOf(targetOf()), s);
    });
    s.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') { lastTouch = now(); press.up(e.pointerId); }
    });
    s.addEventListener('pointercancel', () => press.cancel());
    s.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hideTip(); });
    s.addEventListener('click', () => {
      if (now() - lastTouch < TOUCH_CLICK_GUARD_MS) return; // the tap was already handled by the press
      const t = targetOf();
      if (t.place === 'pending') { const it = itemOf(t); if (it) useItem(it); return; }
      setFocus(t.index, false);
      select(t);
      keepAboveAct(s);
    });
    s.addEventListener('focus', () => {
      const t = targetOf();
      if (t.place === 'bag') { focus = t.index; syncTabIndex(); if (!quietFocus) showTip(itemOf(t), s); }
    });
    s.addEventListener('blur', () => hideTip());
  }

  // ---- mouse drag
  function onDragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) <= DRAG_PX) return;
      drag.active = true;
      hideTip();
      const info = itemInfo(drag.item.kind);
      const g = h('div', 'econ-ghost');
      g.innerHTML = iconFor(info);
      g.style.setProperty('--econ-c', info.color);
      if (drag.item.qty > 1) g.append(h('span', 'econ-qty', String(drag.shift ? Math.floor(drag.item.qty / 2) : drag.item.qty)));
      (doc.body || el).append(g);
      drag.ghost = g;
      el.classList.add('is-dragging');
      doc.body?.classList?.add('econ-dragging');
    }
    if (drag.ghost) { drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px'; }
  }
  function endDrag() {
    win.removeEventListener?.('pointermove', onDragMove);
    win.removeEventListener?.('pointerup', onDragUp);
    win.removeEventListener?.('pointercancel', onDragCancel);
    drag?.ghost?.remove?.();
    el.classList.remove('is-dragging');
    doc.body?.classList?.remove('econ-dragging');
    drag = null;
  }
  function onDragCancel() { endDrag(); }
  function onDragUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    endDrag();
    if (!d.active) return;
    drop(d.item, resolveTarget(e.clientX, e.clientY), d.shift || !!e.shiftKey);
  }
  function resolveTarget(cx, cy) {
    const at = doc.elementFromPoint?.(cx, cy);
    if (!at?.closest) return null;
    const s = at.closest('[data-econ-slot]');
    if (s && el.contains?.(s)) return { type: 'slot', slot: page * SLOTS_PER_PAGE + Number(s.getAttribute('data-econ-slot')), index: Number(s.getAttribute('data-econ-slot')) };
    const w = at.closest('[data-econ-wear]');
    if (w) return { type: 'wear', wearSlot: w.getAttribute('data-econ-wear') };
    return null;
  }
  /** Drop `item` on a target ({type:'slot', slot} | {type:'wear', wearSlot}); returns the req or null. */
  function drop(item, target, shift = false) {
    if (!item || !target) return null;
    // the dragged item as it is now (still painted and stored where the drag began), and the slot it lands on as the
    // player sees it: a lid that animates there, or a painting that differs from the state, refuses the drop
    item = heldItem({ place: 'bag', id: item.id, slot: item.slot });
    if (!item) return null;
    let occupant = null;
    if (target.type === 'slot' && Number.isInteger(target.index)) {
      if (target.index < 0 || target.index >= SLOTS_PER_PAGE) return null;
      occupant = itemOf({ place: 'bag', index: target.index });
      if (!occupant && (cells[target.index] || painted.get(slotEls[target.index]) || slotEls[target.index] === openingEl)) return null;
    }
    const a = dropAction(item, target, { shift, occupant });
    if (!a) {
      if (target.type === 'wear') toast('That does not go there.');
      return null;
    }
    if (!guardOnline()) return null;
    if (a.t === 'use') return sent(client.use(item.id, { slot: item.slot, kind: item.kind }), 'use:' + item.id);
    return sent(client.move(item.id, a.slot, a.qty), 'move:' + item.id);
  }

  // ---- helpers
  /** The item the player sees at a target ({ place: 'bag', index } | { place: 'pending', id }), or null (CI3-1). */
  function itemOf(t) {
    if (!t) return null;
    if (t.place === 'pending') return heldItem({ place: 'pending', id: t.id });
    const it = cells[t.index];
    return it ? heldItem({ place: 'bag', id: it.id, slot: it.slot }) : null;
  }
  /**
   * The item a press or a selection was made on ({ place, id, slot }), from the current state, only while it is still
   * in the same place (Pending, or the same bag slot); null once it is gone or has moved. Never whatever now sits in
   * that slot. CI3-1: and only while the player sees it there: its slot is on this page, painted with this item, and
   * not a chest lid still animating (inert).
   */
  function heldItem(ref) {
    if (!ref || ref.id == null) return null;
    if (ref.place === 'pending') {
      const shown = pend.find((p) => p.id === ref.id);
      const it = shown && (client.state?.items || []).find((x) => x.id === ref.id);
      return it && it.place === 'pending' ? it : null;
    }
    const it = (client.state?.items || []).find((x) => x.id === ref.id);
    if (!it || it.place !== 'bag' || it.slot !== ref.slot) return null;
    const s = slotEls[it.slot - page * SLOTS_PER_PAGE];
    if (!s || s === openingEl || painted.get(s)?.id !== it.id) return null;
    return it;
  }
  const selectedItem = () => heldItem(selected);
  // the action bar is sticky at the foot of the body: a tile chosen in the bottom row (the finds are always there) would
  // sit under it, so the body scrolls just enough to keep the chosen tile in sight above the bar
  function keepAboveAct(s) {
    if (!s || act.hidden || typeof s.getBoundingClientRect !== 'function' || typeof act.getBoundingClientRect !== 'function') return;
    const over = s.getBoundingClientRect().bottom + 6 - act.getBoundingClientRect().top;
    if (over > 0) body.scrollTop = (Number(body.scrollTop) || 0) + Math.ceil(over);
  }
  function select(t) {
    findSel = null;
    wearPart?.clear?.(); // WARDROBE: one selection at a time (a Bag slot or a worn piece)
    const it = itemOf(t);
    if (!it) { selected = null; renderAct(); return; }
    selected = it.place === 'pending' ? { place: 'pending', id: it.id } : { place: 'bag', id: it.id, slot: it.slot };
    renderAct();
  }
  function guardOnline() {
    if (client.canAct) return true;
    toast('Not connected to the campus server right now.');
    return false;
  }
  /** An action that did not go because the same one is still unanswered (CI3-2) says so; returns the req. */
  function sent(req, key) {
    if (req == null && client.canAct && client.isBusy?.(key) && client.waiting) toast(WAIT_TEXT);
    return req;
  }
  function useItem(it) {
    if (!it) return null;
    if (!guardOnline()) return null;
    if (it.place === 'pending') return sent(client.claimPending(it.id), 'claim:' + it.id);
    const info = itemInfo(it.kind);
    if (!info.usable) return null;
    // a Skill Book: the Read dialog shows the course it counts for; it sends the read (once per confirm)
    if (info.category === 'book' && typeof readBook === 'function') {
      const ref = { place: 'bag', id: it.id, slot: it.slot };
      readBook(it, () => heldItem(ref));
      return null;
    }
    // PETS: summon, dismiss or confirm-unseal through the companion pets client (never econ_use)
    if (info.category === 'pet' && typeof petPart?.usePet === 'function') {
      const ref = { place: 'bag', id: it.id, slot: it.slot };
      petPart.usePet(it, () => heldItem(ref));
      return null;
    }
    return sent(client.use(it.id, { slot: it.slot, kind: it.kind }), 'use:' + it.id);
  }
  function setFocus(i, move) {
    focus = Math.max(0, Math.min(SLOTS_PER_PAGE - 1, i));
    syncTabIndex();
    if (move) slotEls[focus].focus?.();
  }
  function syncTabIndex() { slotEls.forEach((s, i) => { s.tabIndex = i === focus ? 0 : -1; }); }
  function pickPage(p) {
    const tab = pageTabs(client.state)[p];
    if (!tab) return;
    if (tab.locked) { buyPageDialog(p); return; }
    page = p;
    selected = null;
    render();
  }

  function showTip(it, anchor) {
    if (!it) { hideTip(); return; }
    const info = itemInfo(it.kind, { bound: it.bound });
    const petTip = info.category === 'pet' && typeof petPart?.tipLines === 'function' ? petPart.tipLines(it, info) : null;
    tip.replaceChildren();
    const displayTitle = petTip?.name || info.name;
    const name = h('strong', 'econ-tip-name', it.qty > 1 ? `${displayTitle} ×${it.qty}` : displayTitle);
    tip.style.setProperty('--econ-c', info.color);
    tip.append(name);
    // a course book's own lines name its course (bookTipLines), so its "Read: …" line would say it twice
    if (info.does && !info.courseId && !petTip) tip.append(h('span', 'econ-tip-does', info.does));
    if (info.category === 'book') {
      for (const l of bookTipLines(it)) tip.append(h('span', 'econ-tip-where econ-tip-' + l.cls, l.text));
    }
    if (petTip?.lines) {
      for (const l of petTip.lines) if (l && l.text) tip.append(h('span', 'econ-tip-where econ-tip-' + (l.cls || 'bar'), l.text));
    }
    if (info.loop) tip.append(h('small', 'econ-tip-loop', info.loop));
    tip.append(h('small', 'econ-tip-trade ' + (info.tradeable ? 'is-trade' : 'is-bound'), info.tradeable ? 'Tradeable' : 'Bound: cannot be traded or sold'));
    // PROF_ERRANDS: a quest parcel says what it is for and that it cannot be used, sold or destroyed while the errand runs
    if (info.category === 'quest') tip.append(h('small', 'econ-tip-quest', 'Bound quest parcel — deliver to complete or abandon at the professor.'));
    else if (info.category === 'keepsake') tip.append(h('small', 'econ-tip-quest', 'Bound Quad keepsake — collectible from the Wolf Pack Claw.'));
    else tip.append(h('small', 'econ-tip-keys', 'Right-click: ' + (petTip?.verb || info.verb || 'Use'))); // quest parcels are not usable
    tip.hidden = false;
    placeTip(anchor);
  }
  /** A book's lines (its course, books read, read for it or why not; a wildcard's department), never a throw. */
  function bookTipLines(it) {
    try {
      if (typeof bookLines === 'function') return (bookLines(it) || []).filter((l) => l && l.text);
      const where = bookHint(it);
      return where ? [{ cls: 'bar', text: where }] : [];
    } catch { return []; }
  }
  function hideTip() { tip.hidden = true; }
  /** Over the slot; under it when the words would run off the top of the screen and there is more room below. */
  function placeTip(anchor) {
    const r = anchor?.getBoundingClientRect?.(), f = el.getBoundingClientRect?.();
    if (!r || !f) return;
    tip.style.left = Math.round(r.left - f.left + r.width / 2) + 'px';
    tip.style.top = Math.round(r.top - f.top) + 'px';
    tip.classList.remove('is-below');
    const t = tip.getBoundingClientRect?.();
    const vh = Number(win?.innerHeight) || 0;
    if (t && t.height > 0 && t.top < 4 && (!vh || vh - r.bottom > r.top)) {
      tip.classList.add('is-below');
      tip.style.top = Math.round(r.bottom - f.top) + 'px';
    }
  }
  function showFindTip(f, anchor) {
    if (!f) { hideTip(); return; }
    tip.replaceChildren();
    tip.style.setProperty('--econ-c', findColor(f));
    tip.append(h('strong', 'econ-tip-name', f.n > 1 ? `${f.name} ×${f.n}` : f.name));
    if (f.reason) tip.append(h('span', 'econ-tip-does', f.reason));
    tip.append(h('small', 'econ-tip-find', `Campus find · ${f.where || 'Found on campus'}`));
    tip.hidden = false;
    placeTip(anchor);
  }

  // ---- the hunt's finds: after the slots, in the same grid; shown, never acted on
  let findEls = [];
  let findList = [];
  let findsKey = '';
  let findSel = null; // the id of the find whose words the action bar shows (a tap or a click)
  const findColor = (f) => (f.tier === 'rare' ? '#f2cf88' : '#9fd8ff');
  const readFinds = () => { try { const l = finds(); return Array.isArray(l) ? l.filter((f) => f && f.id && f.n > 0) : []; } catch { return []; } };
  const keyOf = (l) => JSON.stringify(l.map((f) => [f.id, f.n, f.reason || '', f.where || '']));
  function renderFinds(list = readFinds()) {
    findList = list;
    findsKey = keyOf(list);
    for (const f of findEls) f.remove();
    findEls = [];
    if (findSel && !list.some((f) => f.id === findSel)) findSel = null;
    for (const f of list) {
      const s = h('button', 'econ-slot is-find');
      s.type = 'button';
      s.tabIndex = -1;
      s.setAttribute('role', 'gridcell');
      s.setAttribute('data-find', f.id);
      s.style.setProperty('--econ-c', findColor(f));
      const ico = h('span', 'econ-ico');
      ico.innerHTML = f.icon || '';
      s.append(ico);
      if (f.n > 1) s.append(h('span', 'econ-qty', String(f.n)));
      s.setAttribute('aria-label', `${f.name}${f.n > 1 ? ' ×' + f.n : ''}. ${f.reason ? f.reason + '. ' : ''}Campus find.`);
      if (f.id === findSel) s.classList.add('is-sel');
      s.addEventListener('contextmenu', (e) => e.preventDefault()); // nothing to use
      s.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch' || drag?.active) return; showFindTip(f, s); });
      s.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hideTip(); });
      s.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') { lastTouch = now(); hideTip(); } });
      s.addEventListener('focus', () => showFindTip(f, s));
      s.addEventListener('blur', () => hideTip());
      s.addEventListener('click', () => { selected = null; wearPart?.clear?.(); findSel = f.id; renderAct(); keepAboveAct(s); });
      findEls.push(s);
      grid.append(s);
    }
  }
  /** The finds changed (a pickup, a quest's count, the hunt starting or ending): repaint them only when they differ. */
  function refreshFinds() {
    if (!opened || !client.state) return;
    const l = readFinds();
    if (keyOf(l) !== findsKey) { renderFinds(l); renderAct(); }
  }
  function showRing(cx, cy) {
    const f = el.getBoundingClientRect?.();
    ring.style.left = Math.round(cx - (f?.left || 0)) + 'px';
    ring.style.top = Math.round(cy - (f?.top || 0)) + 'px';
    ring.hidden = false;
    ring.classList.remove('is-on');
    void ring.offsetWidth;
    ring.classList.add('is-on');
  }
  function hideRing() { ring.hidden = true; ring.classList.remove('is-on'); }

  // ---- dialogs (on the layer stack: Esc closes only the dialog)
  function dialog({ id, title, text, okLabel, warn = false, qty = 0, okDisabled = false, note = '', onOk }) {
    const d = h('section', 'mmo-win econ-confirm');
    d.setAttribute('data-win', id);
    d.setAttribute('role', 'alertdialog');
    d.setAttribute('aria-label', title);
    const hd = h('header', 'mmo-win-head');
    hd.append(h('h2', 'mmo-win-title', title));
    const bd = h('div', 'mmo-win-body');
    const p = h('p', 'mmo-p econ-confirm-text', text(qty));
    bd.append(p);
    let n = qty;
    if (qty > 1) {
      const step = h('div', 'econ-step');
      const minus = h('button', 'econ-btn econ-step-minus', '−');
      const plus = h('button', 'econ-btn econ-step-plus', '+');
      const val = h('span', 'econ-step-n', String(n));
      minus.type = plus.type = 'button';
      const set = (v) => { n = Math.max(1, Math.min(qty, v)); val.textContent = String(n); p.textContent = text(n); };
      minus.addEventListener('click', () => set(n - 1));
      plus.addEventListener('click', () => set(n + 1));
      step.append(minus, val, plus);
      bd.append(step);
    }
    if (note) bd.append(h('small', 'econ-confirm-note', note));
    const row = h('div', 'econ-confirm-acts');
    const cancel = h('button', 'econ-btn econ-cancel', 'Cancel');
    const ok = h('button', 'econ-btn econ-ok' + (warn ? ' is-warn' : ''), okLabel);
    cancel.type = ok.type = 'button';
    ok.disabled = okDisabled;
    cancel.addEventListener('click', () => layers.close(id));
    ok.addEventListener('click', () => { layers.close(id); onOk(n); });
    row.append(cancel, ok);
    bd.append(row);
    d.append(hd, bd);
    layers.open(d, id);
    if (autoFocus()) (okDisabled ? cancel : ok).focus?.();
    return d;
  }
  function destroyDialog(it) {
    const info = itemInfo(it.kind);
    const plural = (n) => (n === 1 ? info.name : info.name.replace(/(Book|Chest|Box)$/, '$1' + (/(Box)$/.test(info.name) ? 'es' : 's')));
    return dialog({
      id: 'econ-destroy',
      title: 'Destroy',
      okLabel: 'Destroy',
      warn: true,
      qty: it.qty,
      text: (n) => `Destroy ${n === 1 && it.qty === 1 ? 'your' : n} ${plural(n)}? This cannot be undone.`,
      onOk: (n) => {
        // CI3-1: the item the confirm names, still where the player saw it (else nothing goes)
        const cur = heldItem(it.place === 'pending' ? { place: 'pending', id: it.id } : { place: 'bag', id: it.id, slot: it.slot });
        if (!cur || !guardOnline()) return;
        sent(client.destroy(cur.id, cur.qty > 1 ? Math.min(n, cur.qty) : 1), 'destroy:' + cur.id);
      },
    });
  }
  /** Offers the next page at its price (pages unlock in order: a click on page III first offers page II). */
  function buyPageDialog(clicked) {
    const next = nextPage(client.state);
    if (!next) return null;
    const { price, label } = next;
    const have = client.state?.silver || 0;
    const notes = [];
    if (Number.isInteger(clicked) && clicked !== next.page) notes.push(`Page ${label} comes first.`);
    if (have < price) notes.push(`You have ${money(have)}.`);
    return dialog({
      id: 'econ-page',
      title: `Inventory page ${label}`,
      okLabel: 'Buy for ' + money(price),
      text: () => `Buy inventory page ${label} (${SLOTS_PER_PAGE} more slots) for ${money(price)}?`,
      okDisabled: have < price,
      note: notes.join(' '),
      onOk: () => { if (guardOnline()) sent(client.pageBuy({ page: next.page }), 'page'); },
    });
  }

  // ---- Joe's
  /** A Joe's button; `key` is its action's busy key (CI3-2): disabled while that action is unanswered. */
  function joeBtn(label, cls, disabled, key, onClick) {
    const b = h('button', 'econ-btn ' + cls, label);
    b.type = 'button';
    b.disabled = !!disabled || !!client.isBusy?.(key);
    b.addEventListener('click', () => { if (!b.disabled && guardOnline()) sent(onClick(), key); });
    return b;
  }
  function renderJoe(st) {
    const m = joeModel(st);
    joe.hidden = !m;
    joe.replaceChildren();
    if (!m) return;
    if (m.counter) {
      const c = m.counter;
      const box = h('div', 'econ-joe-part econ-counter');
      const head = h('div', 'econ-joe-head');
      head.append(h('strong', '', 'Bookstore counter'), h('small', 'econ-counter-left', `${money(c.price)} a book · ${c.left} left today`));
      box.append(head);
      const boundBooks = (st.items || []).some((it) => it.place === 'bag' && it.bound && itemInfo(it.kind).category === 'book');
      if (!c.rows.length) box.append(h('p', 'econ-joe-empty', boundBooks ? 'Joe buys Skill Books you can trade. Yours are bound to you, so they cannot be sold.' : 'Joe buys Skill Books you can trade. You have none in your inventory.'));
      for (const r of c.rows) {
        const row = h('div', 'econ-joe-row');
        row.setAttribute('data-sell', r.kind);
        row.style.setProperty('--econ-c', r.color);
        row.append(h('span', 'econ-joe-name', `${r.name} ×${r.qty}`));
        row.append(joeBtn('Sell 1', 'econ-sell-1', c.left < 1, 'counter:' + r.kind, () => client.counterSell(r.kind, 1)));
        if (r.qty > 1) {
          const all = joeBtn(`Sell ${r.sellAll || r.qty}`, 'econ-sell-all', r.sellAll < 2, 'counter:' + r.kind, () => client.counterSell(r.kind, r.sellAll));
          all.setAttribute('aria-label', `Sell ${r.sellAll} for ${money(r.sellAll * c.price)}`);
          row.append(all);
        }
        box.append(row);
      }
      joe.append(box);
    }
    const store = h('div', 'econ-joe-part econ-store');
    const sh = h('div', 'econ-joe-head');
    sh.append(h('strong', '', 'Campus store'), h('small', '', 'This week\'s rack'));
    store.append(sh);
    if (!m.rack.length) store.append(h('p', 'econ-joe-empty', 'The rack is empty this week.'));
    for (const r of m.rack) {
      const row = h('div', 'econ-joe-row');
      row.setAttribute('data-buy', r.kind);
      row.style.setProperty('--econ-c', r.color);
      row.append(h('span', 'econ-joe-name', r.name), h('small', 'econ-joe-price', money(r.price)));
      const b = joeBtn('Buy', 'econ-buy', !r.afford, 'store:' + r.kind, () => client.storeBuy(r.kind));
      b.setAttribute('aria-label', `Buy ${r.name} for ${money(r.price)}${r.afford ? '' : ` (not enough ${moneyName})`}`);
      row.append(b);
      store.append(row);
    }
    joe.append(store);
  }

  // ---- render
  let openingEl = null; // the slot whose chest lid is opening: left as it is until its OPEN_ANIM_MS end
  let openTimer = null; // its OPEN_ANIM_MS timer (the toast of what came out is said when it fires)
  function stopOpening() {
    if (openTimer != null) { clearTimer(openTimer); openTimer = null; }
    if (openingEl) openingEl.classList.remove('is-opening');
    openingEl = null;
    el.classList.remove('is-opening');
  }
  function paintSlot(s, it) {
    if (s === openingEl) return; // keeps its chest (and stays inert) until the lid's OPEN_ANIM_MS end
    painted.set(s, it || null);
    s.replaceChildren();
    s.classList.toggle('is-empty', !it);
    s.classList.remove('is-chest', 'is-box', 'is-book', 'is-wear', 'is-pet', 'is-pet-active', 'is-bound', 'is-opening');
    s.removeAttribute('data-kind');
    if (!it) { s.setAttribute('aria-label', 'Empty slot'); s.style.removeProperty?.('--econ-c'); return; }
    const info = itemInfo(it.kind, { bound: it.bound });
    s.setAttribute('data-kind', it.kind);
    s.classList.add('is-' + info.category);
    if (info.bound) s.classList.add('is-bound');
    s.style.setProperty('--econ-c', info.color);
    const ico = h('span', 'econ-ico');
    const customPetSvg = info.category === 'pet' && typeof petPart?.iconFor === 'function' ? petPart.iconFor(info) : null;
    ico.innerHTML = customPetSvg || iconFor(info);
    s.append(ico);
    if (info.category === 'book') s.append(bookTag(info));
    if (it.qty > 1) s.append(h('span', 'econ-qty', String(it.qty)));
    s.setAttribute('aria-label', `${info.name}${it.qty > 1 ? ' ×' + it.qty : ''}. ${info.does}`);
    if (info.category === 'pet') {
      try { petPart?.decorateSlot?.(s, it, info); } catch (e) { console.error('[pets] slot', e); }
    }
  }
  /** On a Skill Book's slot: its course code ("MATH 181"), or "Any" for a department book (a wildcard). */
  function bookTag(info) {
    const tag = h('span', 'econ-book-tag' + (info.wild ? ' is-wild' : ''), info.wild ? 'Any' : info.code || '');
    tag.setAttribute('aria-hidden', 'true'); // the slot's name says it
    return tag;
  }
  function renderAct() {
    const it = selectedItem();
    for (const s of slotEls) s.classList.remove('is-sel');
    for (const s of findEls) s.classList.toggle('is-sel', !it && s.getAttribute('data-find') === findSel);
    const find = !it && findSel ? findList.find((f) => f.id === findSel) : null;
    actUse.hidden = actDestroy.hidden = !!find;
    actPetName.hidden = true;
    actDestroy.disabled = false;
    if (find) {
      // a find: its words only, no Use and no Destroy (no ECON action ever names one)
      actName.textContent = find.n > 1 ? `${find.name} ×${find.n}` : find.name;
      actDoes.textContent = [find.reason, 'Campus find'].filter(Boolean).join(' · ');
      act.hidden = false;
      return;
    }
    if (!it) {
      // WARDROBE: a worn piece selected in the wear slots: its name and one action, Take off (never Destroy)
      const worn = wearPart?.selectedWorn?.() || null;
      if (worn) {
        const info = itemInfo(worn.kind, { bound: worn.bound });
        actName.textContent = info.name;
        actDoes.textContent = `Worn${info.does ? ' · ' + info.does.replace(/^Wear: /, '') : ''} · ${info.tradeable ? 'Tradeable' : 'Bound'}`;
        actUse.textContent = 'Take off';
        actUse.disabled = false;
        actDestroy.hidden = true;
        act.hidden = false;
        return;
      }
      act.hidden = true;
      return;
    }
    if (it.place === 'bag') {
      const i = it.slot - page * SLOTS_PER_PAGE;
      if (i >= 0 && i < SLOTS_PER_PAGE) slotEls[i].classList.add('is-sel');
    }
    const info = itemInfo(it.kind, { bound: it.bound });
    const petAct = info.category === 'pet' && typeof petPart?.actState === 'function' ? petPart.actState(it, info) : null;
    if (petAct) {
      actName.textContent = petAct.name || info.name;
      actDoes.textContent = petAct.does || [info.does, info.tradeable ? 'Tradeable' : 'Bound'].filter(Boolean).join(' · ');
      actUse.textContent = it.place === 'pending' ? 'Move in' : (petAct.useLabel || info.verb || 'Use');
      actUse.disabled = it.place === 'pending' ? false : Boolean(petAct.useDisabled);
      actDestroy.disabled = Boolean(petAct.destroyDisabled);
      actPetName.hidden = it.place !== 'bag' || !petAct.showNameBtn;
      act.hidden = false;
      return;
    }
    actName.textContent = it.qty > 1 ? `${info.name} ×${it.qty}` : info.name;
    // a Skill Book also says its course and books read, and whether it reads now (a finger has no tooltip)
    const lines = info.category === 'book' && it.place === 'bag' ? bookTipLines(it).map((l) => l.text) : [];
    actDoes.textContent = [lines.length && info.courseId ? null : info.does, ...lines, info.tradeable ? 'Tradeable' : 'Bound'].filter(Boolean).join(' · ');
    actUse.textContent = it.place === 'pending' ? 'Move in' : info.verb || 'Use';
    actUse.disabled = !info.usable && it.place !== 'pending';
    act.hidden = false;
  }
  function render() {
    const st = client.state;
    empty.hidden = !!st;
    // no state: the socket is down, or another holder's state has not come yet (client.js resetIdentity)
    if (!st) empty.textContent = client.connected ? NO_STATE_TEXT : 'Connecting to the campus server…';
    grid.hidden = pages.hidden = foot.hidden = !st;
    const note = st ? visitorNote() : null;
    visitor.hidden = !note;
    visitor.textContent = note || '';
    wearHost.hidden = !st || !wearPart; // WARDROBE
    try { wearPart?.render?.(); } catch (e) { console.error('[wardrobe] panel', e); } // it empties itself without a state
    try { petPart?.render?.(); } catch (e) { console.error('[pets] bag', e); } // PETS: header button state
    if (!st) {
      // nothing of a previous holder stays in the DOM either (hidden or not): the Joe counter, the pending strip, the
      // slots and the money are emptied
      pendWrap.hidden = true; act.hidden = true; joe.hidden = true; bagHint.hidden = true; bagHint.textContent = '';
      press.cancel(); selected = null; // nothing is pressed or selected without a state
      joe.replaceChildren(); pendStrip.replaceChildren(); pend = []; cells = new Array(SLOTS_PER_PAGE).fill(null);
      slotEls.forEach((s) => paintSlot(s, null));
      findSel = null; renderFinds([]);
      silver.replaceChildren(); silver.removeAttribute('aria-label');
      return;
    }
    renderJoe(st);
    const tabsModel = pageTabs(st);
    const next = nextPage(st);
    if (!tabsModel[page] || tabsModel[page].locked) page = 0;
    pageBtns.forEach((b, i) => { b.hidden = i >= tabsModel.length; }); // page III only once the server grants it
    for (const t of tabsModel) {
      const b = pageBtns[t.page];
      b.replaceChildren();
      b.classList.toggle('is-on', t.page === page);
      b.classList.toggle('is-locked', t.locked);
      b.setAttribute('aria-selected', String(t.page === page));
      if (t.locked) {
        // a price, never a balance: named for what it buys and said to be locked in words ("Page II locked: 2,000 Wolf
        // Bucks"; a drawn padlock this small read as "||"), in the dim ink of a label (econ.css), no coin and no gold;
        // the money the player owns is only the footer's .econ-silver
        b.append(h('small', 'econ-page-price', `Page ${t.label} locked: ${money(t.price)}`));
        b.title = `Page ${t.label} is locked: ${SLOTS_PER_PAGE} more slots for ${money(t.price)}`;
        b.setAttribute('aria-label', `Page ${t.label}: locked. ${t.page === next?.page ? 'The next page costs' : 'It costs'} ${money(t.price)}`);
      } else {
        // the page's name in words: a bare Roman numeral (I, II) read as a glyph
        b.append(h('span', 'econ-page-n', `Page ${t.label}`));
        b.title = `Page ${t.label} of the Bag`;
        b.setAttribute('aria-label', `Page ${t.label}`);
      }
    }
    grid.setAttribute('aria-label', `Inventory page ${tabsModel[page].label}`);
    // nothing in the Bag at all (every page and Pending): where books come from and what they do
    bagHint.hidden = (st.items || []).some((it) => it.place === 'bag' || it.place === 'pending') || st.student === false;
    bagHint.textContent = bagHint.hidden ? '' : BOOK_LOOP_TEXT;
    cells = gridCells(st, page);
    slotEls.forEach((s, i) => paintSlot(s, cells[i]));
    renderFinds();
    pend = pendingItems(st);
    // a press or a selection whose item is gone or has moved ends here: a hold in progress never lands on what now
    // sits in its slot, and Use / Destroy never act on it
    if (press.target && !heldItem(press.target)) press.cancel();
    if (selected && !heldItem(selected)) selected = null;
    pendWrap.hidden = pend.length === 0;
    pendStrip.replaceChildren();
    for (const it of pend) {
      const s = h('button', 'econ-slot econ-pend');
      s.type = 'button';
      paintSlot(s, it);
      const id = it.id;
      wireSlot(s, () => ({ place: 'pending', id }));
      pendStrip.append(s);
    }
    fillMoney(silver, st.silver, { label: `You have ${money(st.silver)}` });
    renderAct();
  }

  /** econ_result of an econ_use (or claim): the chest lid opens, then a toast lists what came out. */
  function onUseResult(res) {
    if (!res?.ok) return;
    const kind = res.meta?.kind;
    const info = itemInfo(kind);
    if (Array.isArray(res.opened)) {
      const isUnrChest = kind === UNR_CHEST_ID;
      const msg = isUnrChest
        ? `${info.name} opened! Received: ${openedText(res.opened) || 'nothing'}. ${UNR_CHEST_OPEN_HINT}`
        : `Opened ${info.name || 'it'}: ${openedText(res.opened) || 'nothing'}.${info.category === 'chest' ? ' ' + BOOK_LOOP_TEXT : ''}`;
      const announce = () => {
        if (isUnrChest) sayBagBanner(msg);
        toast(msg);
      };
      const i = Number.isInteger(res.meta?.slot) ? res.meta.slot - page * SLOTS_PER_PAGE : -1;
      if (!opened || reducedMotion() || i < 0 || i >= SLOTS_PER_PAGE) { announce(); return; }
      const s = slotEls[i];
      s.classList.add('is-opening');
      el.classList.add('is-opening');
      // the econ_state that follows repaints the grid: this slot keeps its chest and the lid animation for the full
      // OPEN_ANIM_MS (paintSlot leaves it alone), then shows what is there now
      stopOpening(); // one lid at a time
      openingEl = s;
      openTimer = setTimer(() => {
        openTimer = null;
        if (openingEl === s) openingEl = null;
        s.classList.remove('is-opening'); el.classList.remove('is-opening');
        if (opened) render();
        announce();
      }, OPEN_ANIM_MS);
      return;
    }
    if (info.category === 'book') { toast(readResultText(res, catalogOpts()) || `${info.name} read.`); sayPaid(res); }
    else if (info.category === 'wear') toast(`Wearing ${info.name}.`);
  }

  function open() {
    if (opened || layers.blocked) return; // the Declare window or a class mini-game is up (layers.js modalShowing)
    opened = true;
    render();
    layers.open(el, 'econ-inventory', () => { opened = false; selected = null; findSel = null; wearPart?.clear?.(); hideTip(); press.cancel(); endDrag(); sayPaid(null); });
    try { el.dispatchEvent(new CustomEvent('econ-bag-open', { bubbles: true, detail: { extras } })); } catch { /* no listener, or no events here */ }
    tipArmed = false; park = null;
    // the focus the Bag takes on open shows no tooltip (it would cover the tabs and the money); an arrow key's does
    quietFocus = true;
    try { if (autoFocus()) slotEls[focus].focus?.(); } finally { quietFocus = false; }
  }
  function close() {
    if (!opened) return;
    layers.close('econ-inventory');
    opened = false;
  }

  /**
   * Another holder (client.js resetIdentity: a sign-in, sign-out or account switch, YEAR's re-bind, the socket closing,
   * ECON off): nothing of the old one stays. Its Destroy and Page II confirms close, a chest lid stops with its toast
   * unsaid, the selection, page, focus, drag, press, tooltip and ring go, and the Bag repaints from no state.
   */
  function onHolder() {
    layers.close('econ-destroy');
    layers.close('econ-page');
    stopOpening();
    endDrag();
    press.cancel();
    hideTip();
    hideRing();
    selected = null;
    findSel = null;
    sayPaid(null);
    page = 0;
    focus = 0;
    syncTabIndex();
    tipArmed = false; park = null;
    lastTouch = -1e9;
    if (opened) render();
  }
  const offHolder = client.on?.('holder', onHolder);

  return {
    el,
    sayPaid,
    get isOpen() { return opened; },
    get page() { return page; },
    open,
    close,
    toggle() { if (opened) close(); else open(); },
    render() { if (opened) render(); },
    refreshFinds,
    onUseResult,
    drop,
    destroyDialog,
    buyPageDialog,
    guideHost,
    // WARDROBE (src/wardrobe/index.js): the wear slots at the top of the Bag. setWearPart mounts the part's element in
    // wearHost and makes the Bag call it (render, the selection, Take off); clearSelection and renderAct let the part
    // keep the one selection and the action bar in step; the ring is the Bag's own long-press ring.
    wearHost,
    setWearPart(part) {
      wearPart = part || null;
      wearHost.replaceChildren(...(part?.el ? [part.el] : []));
      el.classList.toggle('wd-on', !!part);
      if (opened) render();
    },
    setPetPart(part) {
      if (petPart?.headerBtn?.parentNode === head) petPart.headerBtn.remove();
      petPart = part || null;
      if (petPart?.headerBtn) head.insertBefore(petPart.headerBtn, x);
      el.classList.toggle('pets-on', !!petPart);
      if (opened) render();
    },
    clearSelection() { selected = null; findSel = null; renderAct(); },
    renderAct,
    showRing,
    hideRing,
    _: { joe, slotEls, bagHint, help, guideHost, pageBtns, pendStrip, act, actUse, actDestroy, tip, ring, title, sortBtn, silver, press, grid, render, get findEls() { return findEls; }, select: (i) => select({ place: 'bag', index: i }) },
    dispose() { close(); endDrag(); press.cancel(); stopOpening(); offHolder?.(); },
  };
}
