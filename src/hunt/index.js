// Client hunt logic (docs/HUNT.md "Client seams"; owner: lead). The server decides everything: this module only draws the
// finds the server sent, asks for a pickup when the local player walks onto one, plays the effects and keeps the bag the
// server reports. Offline (no server) or with the hunt off it does nothing.
import { kindById, setById, PICK_REACH_M, UNLOCKS } from '../../shared/hunt.js';
import { pickupXpFor } from '../ui/huntutil.js';

const RETRY_MS = 1500;          // a refused or unanswered pick of the same find is not repeated sooner
const STANDING_TIMEOUT_MS = 6000;

export function createHunt(ctx, artOrLoad) {
  const net = ctx.net;
  const listeners = new Map();
  const on = (ev, cb) => { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(cb); return () => listeners.get(ev)?.delete(cb); };
  const emit = (ev, v) => { for (const cb of listeners.get(ev) || []) { try { cb(v); } catch (e) { console.error('[hunt]', ev, e); } } };
  const H = () => net?.hunt || null;

  let art = typeof artOrLoad === 'function' ? null : artOrLoad;
  const loadArt = typeof artOrLoad === 'function' ? artOrLoad : null;
  let artLoading = null;
  let disposed = false;
  function ensureArt(onReady) {
    if (art) { onReady?.(art); return; }
    if (!loadArt || disposed) return;
    if (!artLoading) {
      artLoading = Promise.resolve().then(() => loadArt()).then((a) => {
        if (disposed) { try { a?.dispose?.(); } catch { /* ignore */ } return null; }
        art = a;
        dirty = true;
        return a;
      }).catch((e) => { console.error('[hunt] art load', e); artLoading = null; return null; });
    }
    if (onReady) artLoading.then((a) => { if (a && !disposed) onReady(a); });
  }

  let bag = H()?.bag || null;
  let season = H()?.season || null;
  const known = new Map();   // k -> find (kept after the server removes it, for the pickup effect)
  const tried = new Map();   // k -> time of the last pick request
  const offs = [];
  let dirty = true;
  let wasBroom = false;
  let pickSeq = 0;

  const syncArt = (hide = false) => {
    dirty = false;
    const list = hide ? [] : [...(H()?.finds?.values() || [])];
    if (!art) {
      if (list.length) ensureArt();
      return;
    }
    try { art.set(list); } catch (e) { console.error('[hunt] art', e); }
  };
  const nameOf = (kind) => {
    if (typeof kind === 'string' && kind.startsWith('set:')) { const s = setById(kind.slice(4)); return s ? s.name : 'Keepsake'; }
    return kindById(kind)?.name || 'Something';
  };

  if (net?.on) {
    // a new holder (sign-in, sign-out, a new connection): forget every token of the previous one
    offs.push(net.on('hunt', (h) => { known.clear(); tried.clear(); bag = h.bag || null; season = h.season || null; dirty = true; emit('bag', bag); emit('season', season); }));
    offs.push(net.on('finds', ({ add, del }) => {
      for (const f of add) known.set(f.k, f);
      for (const k of del) { tried.delete(k); known.delete(k); } // withdrawn: nothing is kept (review, Codex low)
      dirty = true;
    }));
    offs.push(net.on('got', (m) => {
      // our own pickup: at the find if we still know it, else where we stand (within reach of it anyway)
      const f = known.get(m.k) || ctx.getPlayer?.();
      if (f) { ensureArt((a) => { try { a.pickFx(f.x, f.y, f.z, m.kind); } catch { /* ignore */ } }); }
      known.delete(m.k); tried.delete(m.k); dirty = true;
      const unlocked = Array.isArray(m.unlocked) ? m.unlocked.filter((u) => UNLOCKS[u]) : [];
      // Server already validated per-holder daily/weekly/seasonal respawn before sending 'got'
      const xp = pickupXpFor(m.set ? 'set' : m.kind);
      if (xp > 0) ctx.progress?.grant?.(xp, 'hunt');
      emit('got', { seq: ++pickSeq, kind: m.kind, name: nameOf(m.kind), set: m.set || null, setName: m.set ? setById(m.set)?.name || null : null,
        piece: m.piece ?? null /* piece 0 is a real piece (review, Neon F5) */, n: m.n ?? null, points: m.points ?? null, xp });
      for (const u of unlocked) emit('unlock', { id: u, name: UNLOCKS[u].name, set: m.set || null });
      if (m.bag && typeof m.bag === 'object') { bag = m.bag; emit('bag', bag); } else H()?.requestBag?.(); // the server's bag is the truth
    }));
    offs.push(net.on('pickErr', ({ k }) => { if (k) tried.set(k, performance.now()); }));
    offs.push(net.on('fx', (e) => {
      if (e.e !== 'pick') return;
      // only where the server says (it sends coordinates only to players near the spot); never guessed from the picker
      const { x, y, z } = e;
      if ([x, y, z].every(Number.isFinite)) { ensureArt((a) => { try { a.pickFx(x, y, z, e.kind); } catch { /* ignore */ } }); }
    }));
    offs.push(net.on('bag', (b) => { bag = b; emit('bag', bag); }));
    offs.push(net.on('season', (s) => { season = s; emit('season', season); }));
  }

  function update(dt, camera) {
    const h = H();
    const p = ctx.getPlayer?.();
    const onBroom = p?.mode === 'broom';
    if (onBroom !== wasBroom) { wasBroom = onBroom; dirty = true; }
    if (dirty) syncArt(onBroom);
    try { art?.update(dt, camera, ctx.nightFactor?.() || 0); } catch (e) { console.error('[hunt] art update', e); }
    if (!h || !h.on || !h.finds?.size || !p || onBroom) return;
    const t = performance.now();
    for (const f of h.finds.values()) {
      const dx = f.x - p.x, dz = f.z - p.z;
      if (dx * dx + dz * dz > PICK_REACH_M * PICK_REACH_M || Math.abs(f.y - p.y) > 3) continue;
      if (t - (tried.get(f.k) ?? -1e9) < RETRY_MS) continue;
      tried.set(f.k, t);
      h.pick(f.k);
    }
  }

  function standing() {
    return new Promise((resolve) => {
      const h = H();
      if (!h?.requestStanding) return resolve(null);
      let done = false;
      const off = net.on('standing', (m) => { if (done) return; done = true; off(); resolve(m); });
      setTimeout(() => { if (!done) { done = true; off(); resolve(null); } }, STANDING_TIMEOUT_MS);
      if (!h.requestStanding()) { done = true; off(); resolve(null); }
    });
  }

  const api = {
    get on() { return !!H()?.on; },
    bag: () => bag,
    season: () => season,
    standing,
    on,
    unlocked: (id) => !!(bag && Array.isArray(bag.unlocked) && bag.unlocked.includes(id)),
    nameOf,
  };

  return {
    api, update,
    dispose() { disposed = true; for (const off of offs) { try { off?.(); } catch { /* ignore */ } } try { art?.dispose(); } catch { /* ignore */ } },
  };
}
