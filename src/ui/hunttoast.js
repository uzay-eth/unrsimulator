// Pickup toasts ("Pine Cone 2 of 3 for Devon", "+5 XP", "Lakeside set 3 of 5") and the set-complete card.
// Small, top of the screen, pointer-events none: nothing here can block play.
// Fed by api.hunt events 'got' and 'unlock'. Texts come from shared/hunt.js, huntutil.js, the bag, and api.questGuide.
import { h } from './util.js';
import { ICONS } from './icons.js';
import { kindIcon, setIcon } from './huntart.js';
import { bagOf, kindById, setById, SETS, UNLOCKS, EVERYTHING_UNLOCK, bagModel, pickupMessage } from './huntutil.js';

const LIFE_MS = 3200, SET_LIFE_MS = 6200, MAX_STACK = 3;

export function createHuntToasts(api, { onNew } = {}) {
  const root = h('div', 'hunt-toasts'); root.setAttribute('role', 'status'); root.setAttribute('aria-live', 'polite');
  const live = new Map(); // coalesce key -> { el, n, timer, titleEl, subEl }
  const announced = new Set();
  const lastFlags = {}; // set id -> flags last seen (to name the piece that just arrived)
  let seeded = false;

  function snapshot() {
    const m = bagModel(bagOf(api), api);
    for (const s of m.sets) lastFlags[s.id] = s.pieces.map((p) => p.have);
    for (const u of m.unlocks) if (u.open) announced.add(u.id);
    seeded = true;
  }

  function drop(key, entry) { clearTimeout(entry.timer); entry.el.classList.add('out'); setTimeout(() => entry.el.remove(), 350); live.delete(key); }
  function push(key, { ic, render, text, sub, cls, life }) {
    let e = key ? live.get(key) : null;
    if (e && e.el.isConnected) { // the same kind again within the life of its toast: count up & refresh reason line
      e.n++;
      const next = typeof render === 'function' ? render(e.n) : { title: typeof text === 'function' ? text(e.n) : text, sub };
      e.titleEl.textContent = next.title;
      if (next.sub) {
        if (!e.subEl) { e.subEl = h('span', 'ht-s'); e.txtEl.append(e.subEl); }
        e.subEl.textContent = next.sub;
      }
      clearTimeout(e.timer); e.timer = setTimeout(() => drop(key, e), life || LIFE_MS);
      e.el.classList.remove('bump'); void e.el.offsetWidth; e.el.classList.add('bump');
      return;
    }
    const el = h('div', 'hunt-toast ' + (cls || ''));
    const pic = h('span', 'ht-pic'); pic.innerHTML = ic || '';
    const txt = h('span', 'ht-txt'); const titleEl = h('span', 'ht-t'); txt.append(titleEl);
    const initial = typeof render === 'function' ? render(1) : { title: typeof text === 'function' ? text(1) : text, sub };
    titleEl.textContent = initial.title;
    let subEl = null;
    if (initial.sub) { subEl = h('span', 'ht-s', initial.sub); txt.append(subEl); }
    el.append(pic, txt);
    const entry = { el, n: 1, txtEl: txt, titleEl, subEl, timer: 0 };
    entry.timer = setTimeout(() => drop(key || el, entry), life || LIFE_MS);
    live.set(key || el, entry);
    root.append(el);
    while (root.children.length > MAX_STACK) { const first = root.firstElementChild; const k = [...live.entries()].find(([, v]) => v.el === first); if (k) drop(k[0], k[1]); else first.remove(); }
    if (onNew) onNew();
  }

  /** the piece that came into the bag since the last look (flags differ), else null */
  function newPiece(setId) {
    const m = bagModel(bagOf(api), api);
    const s = m.sets.find((x) => x.id === setId);
    if (!s) return null;
    const before = lastFlags[setId] || [];
    const now = s.pieces.map((p) => p.have);
    let idx = now.findIndex((v, i) => v && !before[i]);
    for (const x of m.sets) lastFlags[x.id] = x.pieces.map((p) => p.have);
    if (idx < 0) return { s, piece: null, have: s.n };
    return { s, piece: s.pieces[idx], have: s.n };
  }

  function announceUnlocks(ids) {
    const list = (Array.isArray(ids) ? ids : [ids]).map((v) => (v && typeof v === 'object' ? v.id : v)).filter((v) => typeof v === 'string');
    for (const id of list) {
      if (announced.has(id)) continue;
      announced.add(id);
      const u = UNLOCKS[id]; if (!u) continue;
      const set = SETS.find((s) => s.unlock === id);
      const title = id === EVERYTHING_UNLOCK ? 'Everything found' : set ? 'Set complete: ' + set.name : 'Something new';
      push('unlock:' + id, { ic: set ? setIcon(set.id) : ICONS.star, text: title, sub: 'Opened: ' + u.name + ' · wear it from the character sheet', cls: 'is-set', life: SET_LIFE_MS });
    }
  }

  return {
    el: root,
    /** a 'got' message: { kind, set?, piece?, n, points?, xp?, unlocked? } (HUNT.md protocol) */
    onGot(m) {
      if (!m) return;
      if (!seeded) snapshot();
      // Advance any matching collecting quest synchronously (idempotent via m.seq) so the toast reads the new progress
      const questFromPick = api.questGuide?.onPickup?.(m) || null;
      const kind = typeof m.kind === 'string' ? m.kind : '';
      const setId = m.set || (kind.startsWith('set:') ? kind.slice(4) : null);
      if (setId && setById(setId)) {
        const s = setById(setId);
        const r = newPiece(setId);
        // the client sends the piece's name; fall back to diffing the bag
        const named = typeof m.piece === 'string' && m.piece ? m.piece : (Number.isInteger(m.piece) ? s.pieces[m.piece] : null);
        const piece = named || (r && r.piece ? r.piece.name : 'a piece');
        let have = r ? r.have : null;
        if (named && r) { const pc = bagModel(bagOf(api), api).sets.find((x) => x.id === setId).pieces.find((x) => x.name === named); if (pc && !pc.have) have = r.have + 1; }
        const msg = pickupMessage({ ...m, piece }, { setHave: have, setTotal: s.pieces.length, unlockName: UNLOCKS[s.unlock]?.name || '' });
        push(null, { ic: setIcon(setId), text: msg.title, sub: msg.sub, cls: 'is-piece', life: 3800 });
      } else {
        const k = kindById(kind);
        if (!k) return;
        const held = Number.isFinite(m.n) ? m.n : (bagOf(api) && bagOf(api).items ? bagOf(api).items[kind] : null);
        const quest = questFromPick || api.questGuide?.collectInfo?.(kind) || null;
        const everythingUnlockName = UNLOCKS[EVERYTHING_UNLOCK]?.name || '';
        const cls = (k.tier === 'rare' ? 'is-rare' : '') + (quest?.active ? ' is-piece' : '');
        push(quest?.active ? null : 'kind:' + kind, {
          ic: kindIcon(kind),
          render: (n) => pickupMessage(m, { quest, held, everythingUnlockName, count: n }),
          cls: cls.trim(),
          life: quest?.active ? 3800 : LIFE_MS,
        });
      }
      if (m.unlocked && m.unlocked.length) announceUnlocks(m.unlocked);
    },
    onUnlock(p) {
      if (!seeded) snapshot();
      announceUnlocks(p && p.ids ? p.ids : p && p.unlocked ? p.unlocked : p && p.id ? [p.id] : p);
    },
    onBag() { if (!seeded) snapshot(); }, // after that only 'got' moves the baseline, so the diff can name the new piece
    /** call when api.hunt first shows up: what is already unlocked is not announced again */
    seed() { snapshot(); },
  };
}
