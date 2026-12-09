// Wear panel at the top of the Bag (Inventory window): a still picture of the player's avatar, five wear slots
// (Hat, Top, Hands, Bottom, Shoes), and the seasonal stall button while the sale is open.
// No CSS import here so node --test can load this module directly; src/wardrobe/index.js loads wardrobe.css.
import { WEAR_SLOT_IDS, WEAR_SLOT_LABEL } from '../../shared/econ-season.js';
import { iconFor, WAIT_TEXT } from '../econ/inventory.js';
import { itemInfo as defaultItemInfo, wornBySlot } from '../econ/model.js';
import { createPress } from '../econ/press.js';

const DRAG_PX = 4;
const TOUCH_CLICK_GUARD_MS = 600;
const OFFLINE_TEXT = 'Not connected to the campus server right now.';
const PIC_WIDTH = 240;
const PIC_HEIGHT = 400;

// Static outline SVGs for empty slots (32x32 viewBox, matching src/econ/inventory.js).
const OUTLINE_ICON = Object.freeze({
  hat: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 20a8 8 0 0 1 16 0"/><path d="M4 20h24v3H4z"/></svg>',
  top: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 6l5 3 5-3 6 4.5-2.5 4.5-3.5-2v13H11V13l-3.5 2L5 10.5z"/></svg>',
  hands: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 26V15a5 5 0 0 1 10 0v3.5l2.5-2.2a1.8 1.8 0 0 1 2.5 2.5L21 24v2z"/><path d="M11 23h10"/></svg>',
  bottom: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h14l2 20h-5.5L16 13l-3.5 13H7z"/></svg>',
  shoes: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 18l3-7.5h6l2 4.5 8.5 3a3 3 0 0 1 2.5 3v2H5z"/></svg>',
});

/**
 * Create the wear panel for the top of the Bag.
 * Returns { el, render(opts), select(slotId | null), get selected(), onHolder(), dispose() }.
 */
export function createWearPanel({
  client,
  toast = () => {},
  onSelect = () => {},
  openShop = () => {},
  showShop = () => false,
  renderPicture = null,
  showRing = null,
  hideRing = null,
  doc = document,
  win = window,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  itemInfo = defaultItemInfo,
  vibrate = (ms) => { try { globalThis.navigator?.vibrate?.(ms); } catch {} },
  now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()),
} = {}) {
  let selected = null;
  let drag = null;
  let lastTouch = -1e9;
  let disposed = false;
  let notifying = false;
  let picReady = false;
  let picToken = 0;
  let lastSig = null;
  const painted = new Map(); // slotId -> painted item or null

  const mk = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // ---- DOM ----
  const el = mk('section', 'wd-panel is-no-pic');
  el.setAttribute('aria-label', 'Wearing');

  const canvas = mk('canvas', 'wd-pic');
  canvas.width = PIC_WIDTH;
  canvas.height = PIC_HEIGHT;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;

  const side = mk('div', 'wd-side');
  const slotsWrap = mk('div', 'wd-slots');
  slotsWrap.setAttribute('role', 'group');
  slotsWrap.setAttribute('aria-label', 'Worn pieces');

  const slotEls = new Map();
  for (const slotId of WEAR_SLOT_IDS) {
    const btn = mk('button', 'wd-slot is-empty');
    btn.type = 'button';
    btn.setAttribute('data-econ-wear', slotId);
    wireSlot(btn, slotId);
    slotEls.set(slotId, btn);
    painted.set(slotId, null);
    paintSlot(btn, slotId, null, false);
    slotsWrap.append(btn);
  }

  const shopBtn = mk('button', 'econ-btn wd-stall-btn');
  shopBtn.type = 'button';
  shopBtn.append(mk('span', 'wd-stall-long', 'Christmas stall'), mk('span', 'wd-stall-short', 'Stall'));
  shopBtn.setAttribute('aria-label', 'Christmas stall');
  shopBtn.hidden = !(typeof showShop === 'function' && showShop());
  shopBtn.addEventListener('click', () => {
    if (disposed) return;
    openShop?.();
  });

  side.append(slotsWrap, shopBtn);
  el.append(canvas, side);

  // ---- helpers ----
  const isSlotBusy = (slotId) => !!client?.isBusy?.('wear:' + slotId);

  function itemAt(slotId) {
    if (!client?.state) return null;
    const cur = wornBySlot(client.state)[slotId] || null;
    const shown = painted.get(slotId) || null;
    if (!cur || !shown) return null;
    if (cur.id != null && shown.id != null ? cur.id !== shown.id : cur.kind !== shown.kind) return null;
    return cur;
  }

  function sendUnwear(slotId) {
    if (disposed || !itemAt(slotId)) return null;
    if (!client?.canAct) {
      toast(OFFLINE_TEXT);
      return null;
    }
    const key = 'wear:' + slotId;
    const req = client.unwear(slotId);
    if (req == null && client.isBusy?.(key)) toast(WAIT_TEXT);
    return req;
  }

  function syncSelectionClasses() {
    for (const [id, btn] of slotEls) {
      btn.classList.toggle('is-sel', id === selected);
    }
  }

  function notifySelect(value) {
    if (notifying) return;
    notifying = true;
    try {
      onSelect?.(value);
    } finally {
      notifying = false;
    }
  }

  function select(slotId) {
    const prev = selected;
    const next = typeof slotId === 'string' && slotEls.has(slotId) && itemAt(slotId) && !isSlotBusy(slotId)
      ? slotId
      : null;
    selected = next;
    syncSelectionClasses();
    if (next !== prev) notifySelect(selected);
  }

  // ---- finger press (450 ms hold takes off, tap selects) ----
  const press = createPress({
    setTimer,
    clearTimer,
    onStart: (p) => showRing?.(p.x0, p.y0),
    onEnd: () => hideRing?.(),
    onHold: (target) => {
      lastTouch = now();
      if (disposed || !target) return;
      const cur = itemAt(target.slotId);
      if (!cur || (target.id != null && cur.id !== target.id)) return;
      if (isSlotBusy(target.slotId)) return;
      vibrate(15);
      sendUnwear(target.slotId);
    },
    onTap: (target) => {
      if (disposed || !target) return;
      if (isSlotBusy(target.slotId)) return;
      const cur = itemAt(target.slotId);
      if (!cur || (target.id != null && cur.id !== target.id)) {
        select(null);
        return;
      }
      select(target.slotId);
    },
  });

  // ---- mouse drag from a filled wear slot onto a Bag grid slot ----
  function onDragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) <= DRAG_PX) return;
      drag.active = true;
      const info = itemInfo(drag.item.kind);
      const g = mk('div', 'econ-ghost');
      g.innerHTML = iconFor(info);
      g.style.setProperty('--econ-c', info.color);
      (doc.body || el).append(g);
      drag.ghost = g;
      el.classList.add('is-dragging');
      doc.body?.classList?.add('econ-dragging');
    }
    if (drag.ghost) {
      drag.ghost.style.left = e.clientX + 'px';
      drag.ghost.style.top = e.clientY + 'px';
    }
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

  function onDragCancel() {
    endDrag();
  }

  function onDragUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    endDrag();
    if (!d.active || disposed) return;
    const at = doc.elementFromPoint?.(e.clientX, e.clientY);
    const bagSlot = at?.closest?.('[data-econ-slot]');
    if (!bagSlot) return;
    const cur = itemAt(d.slotId);
    if (!cur || (d.item.id != null && cur.id !== d.item.id)) return;
    sendUnwear(d.slotId);
  }

  function wireSlot(btn, slotId) {
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (disposed || now() - lastTouch < TOUCH_CLICK_GUARD_MS || press.active) return;
      if (isSlotBusy(slotId)) return;
      if (!itemAt(slotId)) return;
      sendUnwear(slotId);
    });

    btn.addEventListener('pointerdown', (e) => {
      if (disposed) return;
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        lastTouch = now();
        if (isSlotBusy(slotId)) return;
        const it = itemAt(slotId);
        if (!it) {
          press.cancel();
          select(null);
          return;
        }
        press.down(e.pointerId, e.clientX, e.clientY, { slotId, id: it.id });
        return;
      }
      if (e.button !== 0) return;
      if (isSlotBusy(slotId)) return;
      const it = itemAt(slotId);
      if (!it) return;
      if (drag) endDrag();
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, slotId, item: it, active: false, ghost: null };
      win.addEventListener?.('pointermove', onDragMove);
      win.addEventListener?.('pointerup', onDragUp);
      win.addEventListener?.('pointercancel', onDragCancel);
    });

    btn.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        press.move(e.pointerId, e.clientX, e.clientY);
      }
    });

    btn.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        lastTouch = now();
        press.up(e.pointerId);
      }
    });

    btn.addEventListener('pointercancel', () => {
      press.cancel();
    });

    btn.addEventListener('click', () => {
      if (disposed || now() - lastTouch < TOUCH_CLICK_GUARD_MS) return;
      if (isSlotBusy(slotId)) return;
      if (!itemAt(slotId)) {
        select(null);
        return;
      }
      select(slotId);
    });
  }

  // ---- painting ----
  function paintSlot(btn, slotId, it, busy) {
    const label = WEAR_SLOT_LABEL[slotId] || slotId;
    painted.set(slotId, it || null);
    btn.replaceChildren();
    btn.classList.toggle('is-empty', !it);
    btn.classList.toggle('is-worn', !!it);
    btn.classList.toggle('is-busy', busy);
    if (busy) btn.setAttribute('aria-disabled', 'true');
    else btn.removeAttribute('aria-disabled');

    const ico = mk('span', 'econ-ico wd-ico');
    const lblEl = mk('span', 'wd-lbl', label);
    if (it) {
      const info = itemInfo(it.kind);
      const name = String(info?.name || 'Unknown item');
      btn.setAttribute('data-kind', it.kind);
      if (info?.color) btn.style.setProperty('--econ-c', info.color);
      else btn.style.removeProperty?.('--econ-c');
      ico.innerHTML = iconFor(info);
      btn.append(ico, lblEl);
      btn.title = `${label}: ${name}`;
      btn.setAttribute('aria-label', `${label}: ${name}. Take off`);
    } else {
      btn.removeAttribute('data-kind');
      btn.style.removeProperty?.('--econ-c');
      ico.innerHTML = OUTLINE_ICON[slotId] || OUTLINE_ICON.top;
      btn.append(ico, lblEl);
      btn.removeAttribute('title');
      btn.setAttribute('aria-label', `${label}: nothing worn`);
    }
  }

  // ---- picture ----
  function setPicVisible(on) {
    picReady = !!on;
    canvas.hidden = !picReady;
    el.classList.toggle('has-pic', picReady);
    el.classList.toggle('is-no-pic', !picReady);
  }

  function wornSignature(worn) {
    return WEAR_SLOT_IDS.map((id) => worn[id]?.kind || '').join('|');
  }

  function requestPicture() {
    const token = ++picToken;
    if (typeof renderPicture !== 'function') {
      setPicVisible(false);
      return;
    }
    let promise;
    try {
      promise = Promise.resolve(renderPicture(canvas));
    } catch {
      if (!disposed && token === picToken) setPicVisible(false);
      return;
    }
    promise.then(
      (ok) => {
        if (disposed || token !== picToken) return;
        setPicVisible(ok === true);
      },
      () => {
        if (disposed || token !== picToken) return;
        setPicVisible(false);
      },
    );
  }

  function render(opts = null) {
    if (disposed) return;
    const st = client?.state || null;
    shopBtn.hidden = !(typeof showShop === 'function' && showShop());

    if (!st) {
      endDrag();
      press.cancel();
      const hadSel = selected !== null;
      selected = null;
      for (const slotId of WEAR_SLOT_IDS) {
        paintSlot(slotEls.get(slotId), slotId, null, false);
      }
      syncSelectionClasses();
      if (hadSel) notifySelect(null);
      lastSig = null;
      picToken++;
      setPicVisible(false);
      return;
    }

    const worn = wornBySlot(st);
    for (const slotId of WEAR_SLOT_IDS) {
      paintSlot(slotEls.get(slotId), slotId, worn[slotId] || null, isSlotBusy(slotId));
    }

    // Cancel any active press whose slot emptied, changed item, or became busy
    if (press.target) {
      const pt = press.target;
      const cur = worn[pt.slotId] || null;
      if (!cur || (pt.id != null && cur.id !== pt.id) || isSlotBusy(pt.slotId)) {
        press.cancel();
      }
    }

    // Cancel any active drag whose piece is no longer worn in that slot
    if (drag) {
      const cur = worn[drag.slotId] || null;
      if (!cur || (drag.item.id != null && cur.id !== drag.item.id)) {
        endDrag();
      }
    }

    // Clear selection if its piece is no longer worn
    if (selected !== null && !worn[selected]) {
      selected = null;
      syncSelectionClasses();
      notifySelect(null);
    } else {
      syncSelectionClasses();
    }

    const sig = wornSignature(worn);
    const forcePicture = !!(opts && opts.picture === true);
    if (forcePicture || sig !== lastSig) {
      lastSig = sig;
      requestPicture();
    }
  }

  function onHolder() {
    if (disposed) return;
    lastTouch = -1e9;
    endDrag();
    press.cancel();
    hideRing?.();
    const hadSel = selected !== null;
    selected = null;
    syncSelectionClasses();
    if (hadSel) notifySelect(null);
    lastSig = null;
    picToken++;
    setPicVisible(false);
    render();
  }

  const offHolder = client?.on?.('holder', onHolder);

  function dispose() {
    if (disposed) return;
    disposed = true;
    picToken++;
    endDrag();
    press.cancel();
    hideRing?.();
    offHolder?.();
    el.remove?.();
  }

  return {
    el,
    render,
    select,
    get selected() { return selected; },
    onHolder,
    dispose,
  };
}
