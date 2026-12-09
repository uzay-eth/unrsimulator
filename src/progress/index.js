// Exploration progress (docs/ENGINE-API.md): experience from walking, discovering places and talking to people.
// No combat anywhere. Stored locally (localStorage); the level travels to the presence server, which clamps it.
//
// Several tabs of the game share what is stored. No tab ever writes its own copy over it: a save reads what is stored,
// merges, and writes the result; a tab also takes in what another tab wrote (the `storage` event). What is stored is
// made of parts that can be merged in any order, any number of times. Between tabs of this version nothing is lost
// and nothing is counted twice (the limits are two saves in the same instant without Web Locks, and tabs with unsaved
// progress closed in the same instant: a few seconds can be lost, never doubled):
//   deeds   things paid once, by key (a building found, a person met, a quest finished): the union of both sides
//   flow    experience that has no key (distance, time, pickups), metres and minutes, as whole-number counters in
//           slots. A slot only ever grows, so merging is the larger number. A tab adds what it earned since its last save to ONE
//           slot: its own, held through the Web Locks API for as long as the page lives, so no other tab writes it.
//           Without that API all tabs add to the shared slot `x`; two saves in the same instant can then lose (never
//           double) the few seconds of walking one of them was adding.
//   base    what the version before this one had saved, or earned since, as a plain total
//   top     the largest totals this version has written into the plain record (see below)
// Two keys. The parts live in `unr.progress.parts.v1`. The key of the version before, `unr.progress.v1`, keeps its
// plain shape (level, xp, buildings, landmarks, npcs, metres, minutes), worked out from the parts and marked `v: 2`,
// so that version reads what it always read (a rollback, or a tab still open from before the release). When that
// version writes the plain record, the mark is gone, and its totals are taken in as: what exceeds `top` is new, and
// goes to the base once. The parts themselves are out of its reach. This is exact when the tabs of this version have
// heard each other's saves. It is not exact in every order: see `takePlain` for the orders in which a page of the
// version before, open next to tabs of this version, still leads to experience counted twice or lost.
import { MAX_LEVEL } from '../../shared/protocol.js';
import { isHubLocalId } from '../../shared/quad-hub-id.js';
import { personEvent } from '../onboard/owner.js';

const KEY = 'unr.progress.v1';             // the plain record: what the version before reads and writes
const PARTS_KEY = 'unr.progress.parts.v1'; // this version's parts
const SHARED_SLOT = 'x';
const MAX_SLOTS = 16;      // own slots s0..s15: as many tabs as that can each hold one
const MAX_DEEDS = 4000, MAX_IDS = 4000, MAX_KEY = 80, MAX_PAY = 5000;
const MAX_NUM = 1e9;        // no number read from storage is larger, so sums stay finite whatever a damaged record holds
const SLOT = /^(x|s([0-9]|1[0-5]))$/; // the shared slot and s0..s15, nothing else
const SUMS = ['xp', 'metres', 'minutes'];
const PLACES = [['buildings', 'b:'], ['landmarks', 'l:'], ['npcs', 'n:']]; // each list of the plain record, and the mark of its deeds
export const XP_RULES = {
  footMetres: 25,       // 1 XP per 25 m on foot
  mountedMetres: 60,    // 1 XP per 60 m on the broom (it is the only ride; the bike and the horse are gone)
  building: 15,         // first visit to a named building
  landmark: 60,         // first visit to a hand-made landmark
  npc: 30,              // first conversation with a talkable character
  perMinute: 2,         // per active minute on campus
};
export function xpToNext(level) { return 40 + 20 * level; }
// a number from storage: finite, not negative, not beyond MAX_NUM ("Infinity" and the like read as 0)
function num(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(MAX_NUM, n) : 0; }

/** All the experience behind a level and the experience inside it. */
export function totalOf(level, xp) {
  const lv = Math.min(MAX_LEVEL, Math.max(1, level | 0 || 1));
  let t = Math.floor(num(xp));
  for (let l = 1; l < lv; l++) t += xpToNext(l);
  return t;
}
/** The level a sum of experience gives, and what is left inside that level (capped at the last level, as before). */
export function levelOf(total) {
  let level = 1, xp = Math.floor(num(total));
  while (level < MAX_LEVEL && xp >= xpToNext(level)) { xp -= xpToNext(level); level++; }
  if (level >= MAX_LEVEL) xp = Math.min(xp, xpToNext(level));
  return { level, xp };
}

const ids = (list) => {
  const out = new Set();
  if (Array.isArray(list)) for (const v of list) { if ((typeof v === 'string' || typeof v === 'number') && String(v).length <= MAX_KEY && out.size < MAX_IDS) out.add(String(v)); }
  return out;
};
const sums3 = (v) => ({ xp: Math.floor(num(v?.xp)), metres: num(v?.metres), minutes: Math.floor(num(v?.minutes)) });
const emptyLedger = () => ({ base: sums3(null), top: sums3(null), deeds: new Map(), flow: new Map(),
  buildings: new Set(), landmarks: new Set(), npcs: new Set() });
const parse = (raw) => {
  let v = null;
  try { v = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { v = null; }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
};

/** The stored parts as a ledger. Never throws; rubbish reads as empty. */
export function readLedger(raw) {
  const L = emptyLedger();
  const v = parse(raw);
  if (!v) return L;
  L.buildings = ids(v.buildings); L.landmarks = ids(v.landmarks); L.npcs = ids(v.npcs);
  L.base = sums3(v.base); L.top = sums3(v.top);
  if (v.deeds && typeof v.deeds === 'object' && !Array.isArray(v.deeds)) {
    for (const [k, x] of Object.entries(v.deeds)) {
      if (!k || k.length > MAX_KEY || L.deeds.size >= MAX_DEEDS) continue;
      L.deeds.set(k, Math.min(MAX_PAY, Math.floor(num(x))));
    }
  }
  if (v.flow && typeof v.flow === 'object' && !Array.isArray(v.flow)) {
    for (const [k, f] of Object.entries(v.flow)) {
      if (!SLOT.test(k) || !Array.isArray(f)) continue;
      L.flow.set(k, [Math.floor(num(f[0])), Math.floor(num(f[1])), Math.floor(num(f[2]))]);
    }
  }
  return L;
}

/** Sums of a ledger: experience, metres, minutes. */
export function sumsOf(L) {
  let xp = L.base.xp, metres = L.base.metres, minutes = L.base.minutes;
  for (const x of L.deeds.values()) xp += x;
  for (const f of L.flow.values()) { xp += f[0]; metres += f[1]; minutes += f[2]; }
  return { xp, metres, minutes };
}

/**
 * Take everything `from` (the stored parts) has into `into` (this tab's memory). Returns whether `into` then holds
 * something `from` lacks (`ahead`: the parts should be written again). Merging the same parts twice changes nothing.
 */
export function mergeLedger(into, from) {
  let ahead = false;
  for (const part of ['base', 'top']) {
    for (const k of SUMS) {
      if (into[part][k] > from[part][k]) ahead = true;
      else into[part][k] = from[part][k];
    }
  }
  // The lists have a size limit (only a damaged record reaches it). A full list takes no new key, and a key the full
  // record lacks is no reason to write: two tabs with different full lists would write to each other without end.
  const fullDeeds = from.deeds.size >= MAX_DEEDS;
  for (const [k, x] of into.deeds) { if (from.deeds.has(k) ? from.deeds.get(k) < x : !fullDeeds) ahead = true; }
  for (const [k, x] of from.deeds) {
    if (into.deeds.has(k)) { if (into.deeds.get(k) < x) into.deeds.set(k, x); }
    else if (into.deeds.size < MAX_DEEDS) into.deeds.set(k, x);
  }
  for (const [k, f] of into.flow) {
    const g = from.flow.get(k);
    if (!g || f[0] > g[0] || f[1] > g[1] || f[2] > g[2]) ahead = true;
  }
  for (const [k, g] of from.flow) {
    const f = into.flow.get(k);
    if (!f) into.flow.set(k, [g[0], g[1], g[2]]);
    else { f[0] = Math.max(f[0], g[0]); f[1] = Math.max(f[1], g[1]); f[2] = Math.max(f[2], g[2]); }
  }
  for (const name of ['buildings', 'landmarks', 'npcs']) {
    if (from[name].size < MAX_IDS) for (const id of into[name]) { if (!from[name].has(id)) { ahead = true; break; } }
    for (const id of from[name]) { if (into[name].size < MAX_IDS) into[name].add(id); }
  }
  return ahead;
}

/**
 * Take the plain record into a ledger. A record this version wrote (marked `v: 2`) says nothing the parts do not say,
 * unless there are no parts at all (`alone`: then it is all there is); the tab that wrote it had a `top` of at least
 * its totals, so `top` rises to them (a tab that hears of the plain record before it hears of the parts then knows).
 * A record the version before wrote holds totals: what exceeds `top`, the largest totals this version has written
 * into that record, is taken as earned by that version since, and goes to the base; `top` rises with it, so the same
 * record is never taken twice. The places and people it found are joined in (their experience is inside its total).
 * `fresh`: the keys of deeds this tab has paid and no save has put into `top` yet. A place in that record which this
 * tab also holds as a fresh deed was found by both (that version cannot have read it from here): it is inside the
 * total taken, so the deed gives way by as much, and the place is counted once.
 *
 * What is taken is what that version earned only if what it read, when its page loaded, was at most this ledger's
 * `top`. That holds when this version's tabs have heard each other's saves. It does not hold in these orders, all of
 * them with a page of the version before open next to tabs of this version (after a release, or around a rollback):
 *   - two tabs of this version save without having heard each other; the later save's parts carry a lower `top`
 *     until the first tab has put its record back. A page of this version that loads in that moment, after a page
 *     of the version before has written, takes too much: experience is counted twice.
 *   - this version's tabs earned more than that page did since it loaded: its record says less than `top`, and
 *     nothing of it is taken (the larger sum is kept, not both).
 *   - a place found by that page and by a tab of this version which saves before it hears of that page's record,
 *     while a second tab of this version hears of the record first: the second tab takes the place inside the total,
 *     the first keeps its deed, and the place is counted twice.
 *   - a quest finished in both versions before either heard of the other is paid in both (the plain record names no
 *     quests, so the deed cannot give way).
 * The test "known limits next to a page of the version before" replays the three that count twice.
 * Returns null (nothing there) or { mine: this version wrote it, total: its totals, found: its three lists,
 * changed: the ledger took something }.
 */
export function takePlain(L, raw, alone = false, fresh = null) {
  const v = parse(raw);
  if (!v) return null;
  // no total is beyond MAX_NUM: `top` takes these numbers, and what is read back from storage is capped there too
  const total = { xp: Math.min(MAX_NUM, totalOf(v.level, v.xp)), metres: num(v.metres), minutes: Math.floor(num(v.minutes)) };
  const found = { buildings: ids(v.buildings), landmarks: ids(v.landmarks), npcs: ids(v.npcs) };
  if (v.v === 2 && !alone) {
    for (const k of SUMS) { if (total[k] > L.top[k]) L.top[k] = total[k]; }
    return { mine: true, total, found, changed: false };
  }
  let changed = false;
  let over = Math.max(0, total.xp - L.top.xp); // the experience taken from this record
  for (const k of SUMS) {
    if (total[k] > L.top[k]) { L.base[k] = Math.min(MAX_NUM, L.base[k] + (total[k] - L.top[k])); L.top[k] = total[k]; changed = true; }
  }
  for (const [name, mark] of PLACES) {
    for (const id of found[name]) {
      if (!L[name].has(id)) { if (L[name].size < MAX_IDS) { L[name].add(id); changed = true; } continue; }
      const key = mark + id;
      if (!(over > 0) || !fresh?.has(key)) continue;
      const give = Math.min(over, L.deeds.get(key) || 0);
      if (give > 0) { L.deeds.set(key, L.deeds.get(key) - give); over -= give; changed = true; }
    }
  }
  return { mine: v.v === 2, total, found, changed };
}

/** The parts as they are stored. */
export function writeLedger(L) {
  const flow = {};
  for (const [k, f] of [...L.flow].sort((a, b) => (a[0] < b[0] ? -1 : 1))) flow[k] = [f[0], f[1], f[2]];
  return JSON.stringify({
    v: 2, base: { ...L.base }, top: { ...L.top }, deeds: Object.fromEntries(L.deeds), flow,
    buildings: [...L.buildings], landmarks: [...L.landmarks], npcs: [...L.npcs],
  });
}
/** The plain record worked out from the parts: the shape the version before reads, and the mark of this version. */
export function writePlain(L) {
  const sums = sumsOf(L);
  const { level, xp } = levelOf(sums.xp);
  return JSON.stringify({ level, xp, buildings: [...L.buildings], landmarks: [...L.landmarks], npcs: [...L.npcs],
    metres: Math.round(sums.metres), minutes: sums.minutes, v: 2 });
}

function browserEnv() {
  const g = globalThis;
  let storage = null, locks = null;
  try { storage = g.localStorage ?? null; } catch { /* private mode */ }
  try { locks = g.navigator?.locks ?? null; } catch { /* not there */ }
  return {
    storage, locks,
    on: (type, cb) => { try { g.addEventListener?.(type, cb); } catch { /* no window */ } },
    hidden: () => { try { return g.document?.visibilityState === 'hidden'; } catch { return false; } },
  };
}

export function createProgress(ctx, landmarkTargets, env = browserEnv()) {
  const read = (key) => { try { return env.storage?.getItem(key) ?? null; } catch { return null; } };
  const firstParts = parse(read(PARTS_KEY)); // parts that cannot be read are no parts: the plain record is then all there is
  const L = readLedger(firstParts);
  const firstPlain = takePlain(L, read(KEY), !firstParts);
  // what this tab earned since its last save and has not put in a slot yet: experience, metres, minutes
  const pending = [0, 0, 0];
  let own = null, release = null; // this tab's slot once the lock is held
  // deeds paid here that no save has put into `top` yet (see takePlain)
  const fresh = new Set();
  const shown = levelOf(sumsOf(L).xp);
  const handlers = new Map();
  const emit = (ev, d) => { for (const cb of handlers.get(ev) || []) { try { cb(d); } catch (e) { console.error(e); } } };
  // targets: named buildings (centroid + radius) and landmarks
  const targets = [];
  const byId = new Map(ctx.world.buildings.map((b) => [b.id, b]));
  for (const p of ctx.world.places) {
    if (p.kind !== 'building' || !p.ref) continue;
    const b = byId.get(p.ref); if (!b) continue;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of b.fp) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
    targets.push({ kind: 'building', id: p.ref, name: p.name, x: (minx + maxx) / 2, z: (minz + maxz) / 2, r: Math.hypot(maxx - minx, maxz - minz) / 2 * 0.75 + 10 });
  }
  for (const t of landmarkTargets) targets.push({ kind: 'landmark', ...t });
  const totals = { buildings: targets.filter((t) => t.kind === 'building').length, landmarks: landmarkTargets.length, npcs: 10 };
  let carry = 0, timeAcc = 0, scanAcc = 0, saveAcc = 0, dirty = false, sinceTp = Infinity;
  const last = { x: 0, z: 0, set: false };
  // a search teleport puts you next to a building: discovery counts only after walking a few metres from there
  ctx.events?.addEventListener?.('teleport', () => { sinceTp = 0; last.set = false; });

  // the level and experience shown follow the sum; a level reached here or in another tab is announced once
  function settle(synced = false) {
    const now = levelOf(sumsOf(L).xp + pending[0]);
    const was = shown.level * 1e6 + shown.xp;
    shown.xp = now.xp;
    if (now.level < shown.level) shown.level = now.level; // cannot happen while every part only grows
    while (shown.level < now.level) { shown.level++; emit('levelup', synced ? { level: shown.level, synced: true } : { level: shown.level }); }
    // what another tab earned arrives without an `xp` event (no pop for it): `sync` lets a bar follow
    if (synced && shown.level * 1e6 + shown.xp !== was) emit('sync', { level: shown.level, xp: shown.xp });
  }
  const holdsAnything = () => L.deeds.size > 0 || L.flow.size > 0 || L.base.xp > 0 || L.base.metres > 0 || L.base.minutes > 0
    || L.buildings.size + L.landmarks.size + L.npcs.size > 0;
  // The stored plain record (as takePlain read it) says less than the one this tab would write. Both sides are read
  // the same way, so a record this tab has just written is never behind (at the last level the experience stops
  // growing, and a place found there still counts).
  const plainBehind = (plain) => {
    const mine = takePlain(emptyLedger(), writePlain(L), true);
    return SUMS.some((k) => plain.total[k] < mine.total[k]) || PLACES.some(([name]) => plain.found[name].size < mine.found[name].size);
  };
  // The stored plain record is behind the stored parts, and no write of this tab is on its way: the tab that wrote
  // the parts has not written the plain record (yet: the two writes of a save arrive one after the other; or not at
  // all: its second write failed, or its page died in between). `lagFor` counts the seconds; below 0: no lag.
  let lagFor = firstParts && (firstPlain ? firstPlain.mine && plainBehind(firstPlain) : holdsAnything()) ? 0 : -1;
  // Take in what is stored (another tab may have written it); true when this tab holds more than what is stored.
  // A save writes the parts, then the plain record, and the two reach another tab one after the other: when only the
  // parts have arrived (`whole` false), a plain record of this version that is behind is not yet a reason to write.
  function absorb(whole = true) {
    const raw = read(PARTS_KEY);
    let ahead = raw == null ? holdsAnything() : mergeLedger(L, readLedger(raw));
    // the plain record after the parts: `top` is then as new as what is stored
    const plain = takePlain(L, read(KEY), false, fresh);
    const behind = plain ? plain.mine && plainBehind(plain) : holdsAnything();
    if (plain && !plain.mine) ahead = true; // the version before wrote it: this version's record goes back over it
    else if (whole && behind) ahead = true;
    if (!behind) lagFor = -1; else if (lagFor < 0) lagFor = 0;
    return ahead;
  }
  // something this tab has and has not written yet
  const unsaved = () => dirty || pending[0] > 0 || pending[1] >= 1 || pending[2] > 0;
  function save() {
    saveAcc = 0;
    if (lagFor > 0) lagFor = 0; // a save that fails is tried again after the same wait
    try {
      absorb();
      const metres = Math.floor(pending[1]); // whole metres go to the slot, the rest waits
      if (pending[0] || metres || pending[2]) {
        const slot = own || SHARED_SLOT;
        const f = L.flow.get(slot) || [0, 0, 0];
        f[0] = Math.min(MAX_NUM, f[0] + pending[0]); f[1] = Math.min(MAX_NUM, f[1] + metres); f[2] = Math.min(MAX_NUM, f[2] + pending[2]);
        L.flow.set(slot, f);
        pending[0] = pending[2] = 0; pending[1] -= metres;
      }
      const sums = sumsOf(L);
      // `top`: what the plain record written below says (its experience is capped at the last level; the sum is not less)
      for (const k of SUMS) L.top[k] = Math.max(L.top[k], Math.min(MAX_NUM, k === 'metres' ? Math.round(sums[k]) : sums[k]));
      fresh.clear();
      dirty = true; // until the writes below have worked: a write that fails (storage full) is tried again at the next save
      env.storage?.setItem(PARTS_KEY, writeLedger(L)); // the parts first: the plain record never says more than they do
      env.storage?.setItem(KEY, writePlain(L));
      dirty = false; lagFor = -1;
    } catch { /* storage unavailable or full: progress lives in this tab until a save works */ }
    settle(true);
  }
  // another tab wrote: take it in; write back only if this tab knows something that is not stored
  function onStorage(ev) {
    const e = personEvent(ev, env.storage); // this page's own slot only (src/onboard/owner.js)
    if (ev && !e) return;
    if (e && e.key != null && e.key !== KEY && e.key !== PARTS_KEY) return;
    let ahead = false;
    try {
      // what the event carries and what is stored now (this tab may have written since, and the tab that sent the
      // event may be closed by now): parts are merged in any order; a plain record is taken after the stored parts
      const partsOnly = e?.key === PARTS_KEY && typeof e.newValue === 'string';
      if (partsOnly) mergeLedger(L, readLedger(e.newValue));
      ahead = absorb(!partsOnly);
      if (e?.key === KEY && typeof e.newValue === 'string' && takePlain(L, e.newValue, false, fresh)?.changed) ahead = true;
    } catch { return; }
    settle(true);
    if (ahead) save();
  }
  // one slot per tab, for as long as the page lives; a slot whose tab is gone is taken up again by a later tab
  function claim() {
    const locks = env.locks;
    if (!locks || typeof locks.request !== 'function') return;
    let i = 0;
    const next = () => {
      if (own || i >= MAX_SLOTS) return;
      const name = 's' + i++;
      let got = false;
      let p;
      try {
        p = locks.request(KEY + '.' + name, { ifAvailable: true }, (lock) => {
          if (!lock || own) return undefined;
          got = true; own = name;
          return new Promise((done) => { release = () => { if (own === name) own = null; release = null; done(); }; });
        });
      } catch { return; }
      Promise.resolve(p).then(() => { if (!got) next(); }, () => { if (own === name) { own = null; release = null; } });
    };
    next();
  }
  claim();

  // What this tab earns shows at once, in the order it always had: the experience is counted before `xp` is told (a
  // bar that redraws on `xp` reads the new number), and each level it fills is told after it, with what is left then.
  function earned(amount, reason, detail) {
    shown.xp += amount;
    emit('xp', { amount, reason, detail });
    while (shown.level < MAX_LEVEL && shown.xp >= xpToNext(shown.level)) { shown.xp -= xpToNext(shown.level); shown.level++; emit('levelup', { level: shown.level }); }
    settle(); // the cap of the last level, and whatever a listener changed meanwhile
  }
  // experience without a key: it goes to this tab's slot at the next save
  function add(amount, reason, detail) {
    if (!(amount > 0)) return;
    pending[0] += amount; dirty = true;
    earned(amount, reason, detail);
  }
  // experience for a deed that can be done once: paid only if no tab has paid it
  function pay(key, amount, reason, detail) {
    if (typeof key !== 'string' || !key || key.length > MAX_KEY || L.deeds.has(key) || L.deeds.size >= MAX_DEEDS) return false;
    const n = Math.max(0, Math.min(MAX_PAY, Math.floor(Number(amount) || 0)));
    L.deeds.set(key, n); dirty = true;
    if (n > 0) { fresh.add(key); earned(n, reason, detail); }
    return true;
  }
  const api = {
    get level() { return shown.level; }, get xp() { return shown.xp; }, get xpToNext() { return xpToNext(shown.level); },
    get discovered() { return { buildings: L.buildings.size, landmarks: L.landmarks.size, npcs: L.npcs.size }; },
    totals, rules: XP_RULES,
    on(ev, cb) { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev).add(cb); return () => handlers.get(ev).delete(cb); },
    // engine hooks
    talked(npc) {
      if (!npc || npc.id == null || isHubLocalId(npc.id) || L.npcs.has(String(npc.id))) return; // a character of the Quad market is not one of the campus ten: no deed, no XP
      L.npcs.add(String(npc.id)); dirty = true;
      pay('n:' + npc.id, XP_RULES.npc, 'npc', npc.name);
    },
    update(dt, p, active) {
      if (!active) { last.set = false; return; }
      const flying = p?.mode === 'broom';
      if (last.set) {
        const d = Math.hypot(p.x - last.x, p.z - last.z);
        if (d < 30) { // ignore teleports
          pending[1] += d;
          if (!flying) sinceTp += d; // the walk that unlocks finding places is on foot
          carry += d / (flying ? XP_RULES.mountedMetres : XP_RULES.footMetres);
          if (carry >= 1) { const n = Math.floor(carry); carry -= n; add(n, 'distance'); }
        }
      }
      last.x = p.x; last.z = p.z; last.set = true;
      // time on campus counts on the broom as on foot (#112), as it did when riding; places are not found from a
      // roof or a skim
      timeAcc += dt;
      if (timeAcc >= 60) { timeAcc -= 60; pending[2]++; add(XP_RULES.perMinute, 'time'); }
      if (flying) scanAcc = 0;
      else {
        scanAcc += dt;
        if (scanAcc > 0.5 && sinceTp >= 8 && p.grounded !== false) { // places are found on foot, not from the air (a mid-air broom dismount)
          scanAcc = 0;
          for (const t of targets) {
            const set = t.kind === 'building' ? L.buildings : L.landmarks;
            if (set.has(t.id)) continue;
            if (Math.hypot(p.x - t.x, p.z - t.z) < t.r) {
              set.add(t.id); dirty = true;
              pay((t.kind === 'building' ? 'b:' : 'l:') + t.id, t.kind === 'building' ? XP_RULES.building : XP_RULES.landmark, t.kind, t.name);
            }
          }
        }
      }
      saveAcc += dt;
      if (lagFor >= 0) lagFor += dt;
      if ((dirty && saveAcc > 5) || lagFor > 5) save();
    },
    /**
     * Experience for something that can be done once (a quest): `key` names the deed. Paid, and true, only if no tab
     * of this game has paid that key before; an amount of 0 only records the key (a deed paid by an older version).
     */
    pay(key, amount, reason = 'quest', detail) { return pay(key, amount, reason, detail); },
    paid(key) { return L.deeds.has(key); },
    // screenshots and tests only (local progress; the server still accepts at most one level per 30 s)
    grant(amount, reason = 'test') { add(Math.max(0, Math.min(5000, amount | 0)), reason); },
    reset() { try { env.storage?.removeItem(KEY); env.storage?.removeItem(PARTS_KEY); } catch { /* ignore */ } },
    // write now (the page is going away, or a test wants the record)
    save,
  };
  // The page goes away, or is hidden: write what this tab has not written yet. A tab with nothing new writes nothing:
  // closing with another tab in the same instant, it has not heard that tab's last save and would write over it.
  // A plain record that has stayed behind the parts is written here too: this may be the last tab that can.
  env.on('pagehide', () => { if (unsaved() || lagFor >= 0) save(); });
  env.on('visibilitychange', () => { if (env.hidden?.() && (unsaved() || lagFor >= 0)) save(); });
  env.on('storage', onStorage);
  // a page restored from the back/forward cache has lost its lock: take a slot again
  env.on('pageshow', (e) => { if (e?.persisted) { release?.(); own = null; onStorage(null); claim(); } });
  return api;
}
