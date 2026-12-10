// One top-level surface at a time (docs/designs/phone-hud.md, 8). ctx: { engine, api, ui, uiRoot, hud }.
// The table and the rule are pure (one-surfaces.js). Here: watch for opens (a MutationObserver on [hidden]/class and
// on added nodes, the MMO window stack's own onChange, and a slow per-frame fallback), then close the others through
// their own close paths (the MMO stack's close, which runs each window's onClose; a modal's own ×; Customize's
// closeCustomize), so each surface's cleanup runs (.has-modal, .mmo-has-win, the touch layer, pointer lock, focus).
//
// "Opened from inside": a surface that opens within OPEN_CAUSE_MS of a click (or Enter/Space) inside another open
// surface is that surface's child (Character -> "Browse UNR courses" -> Departments; the Advisor -> Departments): both
// stay, as today, and it closes with its parent. A hotkey is not a cause (C then I on a desktop: the Bag replaces
// Character).
import { SURFACES, byName, canParent, canBeChild, mmoEntries, openSurfaces, planOneModal, isBlocking, tooMany } from './one-surfaces.js';

const OPEN_CAUSE_MS = 900;
const YIELD_GRACE_MS = 350; // a blocking modal that is itself closing (sign-up after its last step) must not take the newcomer with it

export function installOneModal(ctx) {
  const api = ctx?.api || null;
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc) return null;
  let prev = [];            // names open at the last check, oldest first
  const parents = {};       // child name -> parent name (opened from inside it)
  const closeLog = [];      // { name, at } for the loop guard
  const warned = new Set();
  const yieldTimers = new Map();
  let cause = null;         // { target, at } of the last click / Enter / Space
  let checking = false, queued = false, frames = 0, stackHooked = null;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const note = (e) => { cause = { target: e.target, at: now() }; };
  doc.addEventListener('pointerdown', note, true);
  doc.addEventListener('click', note, true);
  const noteKey = (e) => { if (e.key === 'Enter' || e.key === ' ' || e.code === 'Space') note(e); };
  doc.addEventListener('keydown', noteKey, true);

  const stack = () => api?.mmo?._?.stack || null;
  const created = () => { try { const s = api?.onboard?.state?.(); return s ? s.created !== false : true; } catch { return true; } };
  const elOf = (name) => { const s = byName(name); try { return s ? doc.querySelector(s.sel) : null; } catch { return null; } };

  // names open now. MMO windows from the stack itself when it is there (its order is the open order), else the DOM.
  function census() {
    const st = stack();
    const entries = st ? mmoEntries(st.ids()) : null;
    const dom = openSurfaces(doc).filter((n) => !entries || !byName(n)?.mmo);
    return { names: [...dom, ...(entries ? entries.map((e) => e.name) : [])], entries: entries || [] };
  }

  function closeOne(name, entries) {
    const s = byName(name);
    if (!s) return;
    const at = now();
    if (tooMany(closeLog, name, at)) { if (!warned.has(name)) { warned.add(name); console.warn('[one-modal] ' + name + ' keeps reopening; leaving it'); } return; }
    closeLog.push({ name, at });
    while (closeLog.length > 50) closeLog.shift();
    // its children first (opened from inside it), so no confirm outlives its window
    for (const [c, p] of Object.entries(parents)) if (p === name) { delete parents[c]; closeOne(c, entries); }
    try {
      if (s.mmo) {
        const st = stack(), w = api?.mmo?.windows;
        const e = entries.find((x) => x.name === name);
        for (const id of [...(e?.children || [])].reverse()) { try { w?.close?.(id); } catch (err) { console.error('[one-modal] close', id, err); } }
        if (st?.has?.(s.mmo) || !e) w?.close?.(s.mmo);
        return;
      }
      if (s.onboard === 'customize') { api?.onboard?.closeCustomize?.({ save: true }); return; }
      const el = elOf(name);
      if (!el) return;
      // the Full Map's × runs the HUD's closeAll (every HUD panel and the chat modals): it would take the surface that
      // won with it. Only the map's own close runs (hud.closeMap, SEAM in src/ui/hud.js); without that seam the × is
      // used unless a blocking surface is open (then the map is left open rather than lose typed text)
      if (s.hudCloseAll) {
        if (typeof ctx?.hud?.closeMap === 'function') { ctx.hud.closeMap(); return; }
        if (blockingOpen().length) return;
      }
      const x = s.closeSel ? el.querySelector(s.closeSel) : null;
      if (x) x.click();
    } catch (err) { console.error('[one-modal] close ' + name, err); }
  }

  function blockingOpen(names = census().names) {
    const c = created();
    return names.filter((n) => { const s = byName(n); return s?.block && isBlocking(s, elOf(n), { created: c }); });
  }

  function insideOf(name, target) {
    if (!target) return false;
    const el = elOf(name);
    return !!(el && el.contains && el.contains(target));
  }

  function check() {
    if (checking) return;
    checking = true;
    try {
      hookStack();
      let { names, entries } = census();
      // forget parents that closed: the child is now the newest open surface of its own
      for (const c of Object.keys(parents)) {
        if (!names.includes(c)) delete parents[c];
        else if (!names.includes(parents[c])) { delete parents[c]; prev = prev.filter((n) => n !== c); }
      }
      const fresh = names.filter((n) => !prev.includes(n));
      if (fresh.length && cause && now() - cause.at <= OPEN_CAUSE_MS) {
        for (const n of fresh) {
          if (!canBeChild(n)) continue; // drawn under the window layer: never a child (it would open behind its parent)
          const p = prev.find((o) => names.includes(o) && canParent(o) && insideOf(o, cause.target));
          if (p) parents[n] = p;
        }
      }
      const ordered = [...prev.filter((n) => names.includes(n)), ...fresh];
      const plan = planOneModal({ prev, now: ordered, blocking: blockingOpen(names), parents });
      for (const n of plan.close) closeOne(n, entries);
      for (const n of plan.yield) scheduleYield(n);
      if (plan.close.length) ({ names } = census());
      prev = ordered.filter((n) => names.includes(n)).concat(names.filter((n) => !ordered.includes(n)));
    } catch (err) {
      console.error('[one-modal]', err);
    } finally {
      checking = false;
    }
  }

  // the newcomer yields to a blocking surface, after a short grace: if the blocking one closed meanwhile, it stays
  function scheduleYield(name) {
    if (yieldTimers.has(name)) return;
    yieldTimers.set(name, setTimeout(() => {
      yieldTimers.delete(name);
      const { names, entries } = census();
      if (!names.includes(name)) return;
      // every blocking surface counts, also one that is a child, except the newcomer's own family
      const rootOf = (n) => { const seen = new Set(); let r = n; while (parents[r] && names.includes(parents[r]) && !seen.has(r)) { seen.add(r); r = parents[r]; } return r; };
      const b = blockingOpen(names).filter((n) => n !== name && rootOf(n) !== rootOf(name));
      if (!b.length) { check(); return; }
      closeOne(name, entries);
      check();
    }, YIELD_GRACE_MS));
  }

  const queue = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; check(); }); };
  function hookStack() {
    const st = stack();
    if (!st || stackHooked === st || typeof st.onChange !== 'function') return;
    stackHooked = st;
    st.onChange(queue);
  }

  let mo = null;
  if (typeof MutationObserver === 'function' && doc.body) {
    mo = new MutationObserver(queue);
    mo.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  }
  prev = census().names; // what is open at install stays as it is

  const part = {
    /** names of the open top-level surfaces, children folded into their parent (the QA asserts length <= 1) */
    open() { const { names } = census(); return names.filter((n) => !(parents[n] && names.includes(parents[n]))); },
    /** every open surface with its parent, for debugging and the QA report */
    detail() { const { names } = census(); return names.map((n) => ({ name: n, parent: parents[n] || null, blocking: blockingOpen(names).includes(n) })); },
    /** names of the open surfaces that are blocking now (a window about to open asks this first; SEAM in src/mmo/index.js) */
    blocking() { return blockingOpen(); },
    surfaces: SURFACES,
    check,
    update() { if (++frames % 15 === 0) check(); },
    dispose() { mo?.disconnect(); for (const t of yieldTimers.values()) clearTimeout(t); doc.removeEventListener('pointerdown', note, true); doc.removeEventListener('click', note, true); doc.removeEventListener('keydown', noteKey, true); },
  };
  return part;
}
