// Hunt helpers for the UI: safe access to api.hunt (HUNT.md "Client seams"), the bag as a view model, season time text.
// Nothing here talks to the network. Every read of api.hunt is defensive: it is filled in late and may be absent (hunt off).
import { KINDS, SETS, UNLOCKS, EVERYTHING_UNLOCK, SET_PIECE_POINTS, SET_BONUS, EVERYTHING_BONUS, kindById, setById } from '../../shared/hunt.js';
import { unwrap } from './netutil.js';

export { KINDS, SETS, UNLOCKS, EVERYTHING_UNLOCK, SET_PIECE_POINTS, SET_BONUS, EVERYTHING_BONUS, kindById, setById };

// Small exploration XP per server-validated pickup (server enforces daily/weekly/seasonal per-holder respawn before sending 'got').
export const PICKUP_XP = { common: 5, set: 10, rare: 15 };

/** XP granted for a single pickup, by kind id ('cone', 'feather', 'set:lake') or tier ('common'|'rare'|'set'). */
export function pickupXpFor(kindOrTier) {
  if (!kindOrTier || typeof kindOrTier !== 'string') return 0;
  if (kindOrTier === 'set' || kindOrTier.startsWith('set:')) return PICKUP_XP.set;
  if (kindOrTier === 'rare' || kindOrTier === 'common') return PICKUP_XP[kindOrTier];
  const k = kindById(kindOrTier);
  return k ? (PICKUP_XP[k.tier] || 0) : 0;
}

/** One-line purpose shown for each item kind in the Bag ("what it is for": quest, Everything look, XP). */
export function kindReason(k, { quest = null, everythingUnlockName = UNLOCKS[EVERYTHING_UNLOCK]?.name || '' } = {}) {
  if (!k) return '';
  const xp = PICKUP_XP[k.tier] || 0;
  const xpTag = xp ? `+${xp} XP each` : '';
  if (k.tier === 'rare') {
    const ev = everythingUnlockName ? `Needed for Everything (opens ${everythingUnlockName})` : 'Needed for Everything';
    return xpTag ? `${xpTag} · ${ev}` : ev;
  }
  if (quest && quest.giver && quest.count > 0) {
    if (quest.done) return `Done for ${quest.giver} · ${xpTag}`;
    if (quest.active && typeof quest.returnTo === 'string' && quest.returnTo) return `Bring to ${quest.returnTo} (${quest.have} of ${quest.count}) · ${xpTag}`;
    if (quest.active) return `Needed for ${quest.giver} (${quest.have} of ${quest.count}) · ${xpTag}`;
    return `${quest.giver} asks for ${quest.count} · ${xpTag}`;
  }
  return xpTag ? `${xpTag} · Daily campus find` : 'Daily campus find';
}

/** One-line summary of what finishing a set gives in the Bag (look opened + per-piece XP). */
export function setReason(s, { unlockName = '', open = false } = {}) {
  if (!s) return '';
  const xp = `+${PICKUP_XP.set} XP per piece`;
  if (open) return unlockName ? `Opened: ${unlockName} · ${xp}` : `Complete · ${xp}`;
  return unlockName ? `Finish all ${s.total}: opens ${unlockName} · ${xp}` : `Finish all ${s.total} · ${xp}`;
}

/** One-line summary of what finishing Everything gives in the Bag. */
export function everythingReason({ unlockName = '', open = false, setsTotal = SETS.length, rareTotal = KINDS.filter((k) => k.tier === 'rare').length } = {}) {
  if (open) return unlockName ? `Opened: ${unlockName}` : 'Complete';
  return unlockName
    ? `Finish all ${setsTotal} sets & ${rareTotal} rares: opens ${unlockName}`
    : `Finish all ${setsTotal} sets & ${rareTotal} rares`;
}

/**
 * Format a pickup toast's headline and reason line so every pickup tells the player why it mattered
 * (quest progress, set progress, Everything unlock, and XP). No banned words (docs/HUNT.md).
 */
export function pickupMessage(m, { quest = null, setHave = null, setTotal = 5, unlockName = '', everythingUnlockName = UNLOCKS[EVERYTHING_UNLOCK]?.name || '', held = null, count = 1 } = {}) {
  if (!m) return { title: '', sub: '' };
  const kind = typeof m.kind === 'string' ? m.kind : '';
  const setId = m.set || (kind.startsWith('set:') ? kind.slice(4) : null);
  const perXp = Number.isFinite(m.xp) ? m.xp : pickupXpFor(setId ? 'set' : kind);
  const totalXp = perXp * Math.max(1, count | 0);
  const xpStr = totalXp > 0 ? `+${totalXp} XP` : '';

  if (setId && setById(setId)) {
    const s = setById(setId);
    const sname = m.setName || s.name;
    const total = setTotal || s.pieces.length;
    const piece = typeof m.piece === 'string' && m.piece ? m.piece : (Number.isInteger(m.piece) ? s.pieces[m.piece] : 'a piece');
    const prog = setHave != null ? `${sname} set ${setHave} of ${total}` : `${sname} set`;
    const title = xpStr ? `${prog} · ${xpStr}` : prog;
    const uName = unlockName || UNLOCKS[s.unlock]?.name || '';
    const subParts = [piece];
    if (uName && (setHave == null || setHave < total)) subParts.push(`opens ${uName}`);
    return { title, sub: subParts.join(' · ') };
  }

  const k = kindById(kind);
  const itemName = m.name || k?.name || 'Find';
  const n = Math.max(1, count | 0);

  if (quest && quest.active && quest.giver && quest.count > 0) {
    const have = Math.min(quest.count, Math.max(0, quest.have | 0));
    const title = `${itemName} ${have} of ${quest.count} for ${quest.giver}`;
    const subParts = [];
    if (xpStr) subParts.push(xpStr);
    // a quest that waits for its giver (VITE_STORY) is not complete yet
    if (typeof quest.returnTo === 'string' && quest.returnTo) subParts.push(`Return to ${quest.returnTo}`);
    else if (quest.completed || have >= quest.count) subParts.push('Quest complete');
    return { title, sub: subParts.join(' · ') };
  }

  const title = `+${n} ${itemName}` + (xpStr ? ` · ${xpStr}` : '');
  if (k && k.tier === 'rare') {
    const sub = everythingUnlockName ? `Counts toward Everything · opens ${everythingUnlockName}` : 'Counts toward Everything';
    return { title, sub };
  }
  if (quest && quest.giver && quest.count > 0) {
    if (quest.done) {
      return { title, sub: (held ? `${held} held · ` : '') + `Done for ${quest.giver}` };
    }
    const progress = held != null ? ` (${Math.min(quest.count, held)} of ${quest.count} held)` : '';
    return { title, sub: `${quest.giver} asks for ${quest.count}${progress}` };
  }
  return { title, sub: held ? `${held} in bag · Daily campus find` : 'Daily campus find' };
}

export const huntOf = (api) => (api && api.hunt) || null;
export function bagOf(api) {
  const hu = huntOf(api);
  if (!hu || typeof hu.bag !== 'function') return null;
  try { return hu.bag() || null; } catch { return null; }
}
/** the hunt is usable when api.hunt exists and has a bag (a hunt that is off has none) */
export const huntActive = (api) => { try { if (api?.hunt?.on) return true; } catch { /* ignore */ } return !!bagOf(api); }; // the server says the hunt is on; a new guest may not have a bag yet

/**
 * Three-state hunt availability for quest progression:
 * - 'on': hunt is explicitly active (online with server hunt enabled and client hunt present)
 * - 'pending': presence connection is starting, connecting, or retrying (welcome not yet settled — never treated as 'off')
 * - 'off': hunt is explicitly unavailable (offline / no server URL / permanently stopped, client hunt absent, or online with server hunt disabled/absent)
 */
export function huntAvailability(api, { net = api?.net, serverHuntOn = null } = {}) {
  const hu = huntOf(api);
  const clientHuntMissing = !!(api && 'hunt' in api && !hu);
  const state = net?.state || null;
  if (state === 'connecting' || state === 'retrying') return clientHuntMissing ? 'off' : 'pending';
  if (state === 'off') return 'off';
  if (state === 'online') {
    if (!hu) return 'off';
    if (serverHuntOn === false) return 'off';
    if (serverHuntOn === true) return 'on';
    return (hu.on === true || net?.hunt?.on === true) ? 'on' : 'off';
  }
  if (!net) return hu && hu.on === true ? 'on' : 'off';
  if (clientHuntMissing) return 'off';
  return hu && hu.on === true ? 'on' : 'pending';
}
export function seasonOf(api) {
  const hu = huntOf(api);
  if (!hu || typeof hu.season !== 'function') return null;
  try { return hu.season() || null; } catch { return null; }
}
export function isUnlocked(api, id) {
  const hu = huntOf(api);
  try { if (hu && typeof hu.unlocked === 'function') return !!hu.unlocked(id); } catch { /* fall through */ }
  const b = bagOf(api);
  return !!(b && Array.isArray(b.unlocked) && b.unlocked.includes(id));
}
/** is sign-in offered right now? (net.features.signin, set by the lead; falls back to net.auth.enabled) */
export function signinAvailable(api) {
  const n = api && api.net;
  if (!n) return false;
  const f = n.features || {};
  if (f.auth === true || f.signin === true) return true; // net.features.auth: sign-in is available (chat, PMs or AUTH_ENABLED)
  return !!(n.auth && n.auth.enabled === true);
}
export const signedIn = (api) => !!(api && api.net && api.net.auth && (api.net.auth.signedIn || api.net.auth.account));

/**
 * Event subscriptions on api.hunt that survive it being filled in late or replaced.
 * watch.on(event, cb(payload)); watch.check() re-binds when api.hunt changed (cheap pointer compare, call it every frame).
 */
export function createHuntWatch(api) {
  let bound = null, subs = [];
  const wanted = [];
  // a listener that throws must never break the hunt's own event loop (or the next listener): log and go on
  const sub = (hu, ev, cb) => {
    try {
      const off = hu.on(ev, (a) => { try { cb(unwrap(a), ev); } catch (e) { try { console.warn('[ui] hunt ' + ev + ' listener:', e); } catch { /* ignore */ } } });
      if (typeof off === 'function') subs.push(off);
    } catch { /* no such event */ }
  };
  const fns = new Set();
  return {
    on(ev, cb) { wanted.push([ev, cb]); if (bound && typeof bound.on === 'function') sub(bound, ev, cb); },
    /** called once each time a (new) api.hunt shows up */
    onBind(fn) { fns.add(fn); if (bound) { try { fn(bound); } catch { /* ignore */ } } },
    check() {
      const hu = huntOf(api);
      if (hu === bound) return false;
      for (const off of subs) { try { off(); } catch { /* ignore */ } }
      subs = []; bound = hu;
      if (hu && typeof hu.on === 'function') for (const [ev, cb] of wanted) sub(hu, ev, cb);
      if (hu) for (const fn of fns) { try { fn(hu); } catch { /* ignore */ } }
      return true;
    },
    get hunt() { return bound; },
  };
}

// ---------------------------------------------------------------- bag as a view model
const flagsOf = (v) => {
  if (Array.isArray(v)) return v.map(Boolean);
  if (typeof v === 'number') return Array.from({ length: 5 }, (_, i) => i < v);
  return [false, false, false, false, false];
};

/** Normalise a bag snapshot ({items, found, sets, unlocked, points, seasonPoints}) for drawing. Works with null (empty bag). */
export function bagModel(bag, api) {
  const items = (bag && bag.items) || {};
  const found = Array.isArray(bag && bag.found) ? bag.found : [];
  const sets = (bag && bag.sets) || {};
  const unlockedList = new Set(Array.isArray(bag && bag.unlocked) ? bag.unlocked : []);
  const has = (id) => unlockedList.has(id) || (api ? isUnlocked(api, id) : false);

  const kinds = KINDS.map((k) => {
    const places = new Map();
    for (const f of found) if (f && f.kind === k.id && f.place) places.set(f.place, (places.get(f.place) || 0) + 1);
    const latest = found.find((f) => f && f.kind === k.id && f.place);
    return { ...k, n: Math.max(0, items[k.id] | 0), places: [...places.entries()].map(([place, n]) => ({ place, n })), latest: latest ? latest.place : '' };
  });

  const setList = SETS.map((s) => {
    const mine = (f) => f && (f.set === s.id || f.kind === 'set:' + s.id);
    const idxOf = (f) => (Number.isInteger(f.piece) ? f.piece : typeof f.piece === 'string' ? s.pieces.indexOf(f.piece) : -1); // the server names the piece
    const given = flagsOf(sets[s.id]);
    const finds = found.filter(mine).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0));
    const flags = s.pieces.map((_, i) => !!given[i] || finds.some((f) => idxOf(f) === i));
    // the place of each held piece: by piece when the server says which, else in the order they were found
    const placeAt = {};
    const loose = [];
    for (const f of finds) { const i = idxOf(f); if (i >= 0 && i < 5) placeAt[i] = f.place || ''; else loose.push(f); }
    let li = 0;
    const pieces = s.pieces.map((name, i) => {
      const have = !!flags[i];
      let place = placeAt[i] || '';
      if (have && !place && li < loose.length) place = loose[li++].place || '';
      return { i, name, have, place };
    });
    const n = pieces.filter((p) => p.have).length;
    return { ...s, pieces, n, total: pieces.length, complete: n === pieces.length, opened: has(s.unlock) };
  });

  const rare = kinds.filter((k) => k.tier === 'rare');
  const rareHeld = rare.filter((k) => k.n > 0).length;
  const setsDone = setList.filter((s) => s.complete).length;
  const everything = {
    sets: setsDone, setsTotal: setList.length, rare: rareHeld, rareTotal: rare.length,
    done: has(EVERYTHING_UNLOCK) || (setsDone === setList.length && rareHeld === rare.length),
    opened: has(EVERYTHING_UNLOCK),
  };
  const held = kinds.reduce((a, k) => a + k.n, 0) + setList.reduce((a, s) => a + s.n, 0);
  const unlocks = Object.keys(UNLOCKS).map((id) => {
    const set = SETS.find((s) => s.unlock === id) || null;
    return { id, name: UNLOCKS[id].name, look: UNLOCKS[id].look, set, everything: id === EVERYTHING_UNLOCK, open: has(id) };
  });
  return { kinds, sets: setList, everything, held, unlocks, points: bag && Number.isFinite(bag.points) ? bag.points : null, seasonPoints: bag && Number.isFinite(bag.seasonPoints) ? bag.seasonPoints : null };
}

/** "Complete Lakeside (Manzanita Lake and its banks) to open this" */
export function lockedText(unlockId) {
  if (unlockId === EVERYTHING_UNLOCK) return 'Find every set and one of each rare kind to open this.';
  const s = SETS.find((x) => x.unlock === unlockId);
  return s ? `Complete ${s.name} (${s.area.charAt(0).toLowerCase() + s.area.slice(1)}) to open this.` : 'Locked.';
}
/** short form for chips: "Lakeside set" */
export function lockedShort(unlockId) {
  if (unlockId === EVERYTHING_UNLOCK) return 'Everything';
  const s = SETS.find((x) => x.unlock === unlockId);
  return s ? s.name : '';
}

// ---------------------------------------------------------------- season text
const RENO = 'America/Los_Angeles';
export function toMs(v) {
  if (typeof v === 'number' && isFinite(v)) return v < 1e11 ? v * 1000 : v; // seconds or ms
  if (typeof v === 'string' && v) { const t = Date.parse(v); return isFinite(t) ? t : null; }
  return null;
}
export function fmtDate(ms) {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: RENO, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(ms)) + ' Reno time'; } catch { return ''; }
}
function span(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d >= 2) return d + ' days';
  if (d === 1) return '1 day' + (hh ? ' ' + hh + ' h' : '');
  if (hh >= 1) return hh + ' h' + (mm ? ' ' + mm + ' min' : '');
  return Math.max(1, mm) + ' min';
}
/** { state: 'before'|'on'|'after'|'none', line, start, end } from season {start, end} */
export function seasonTimes(season, now = Date.now()) {
  const start = season ? toMs(season.start) : null, end = season ? toMs(season.end) : null;
  if (!season || (start == null && end == null)) return { state: 'none', line: '', start, end };
  if (start != null && now < start) return { state: 'before', line: 'Starts in ' + span(start - now), start, end };
  if (end != null && now >= end) return { state: 'after', line: 'This season has ended', start, end };
  return { state: 'on', line: end != null ? span(end - now) + ' left' : 'Running now', start, end };
}
export const RULE_TEXT = { points: 'Most points when the season ends', first: 'First to find everything' };
export const ruleText = (rule) => RULE_TEXT[rule] || '';
export function seasonName(season) {
  if (!season) return '';
  const raw = typeof season.name === 'string' && season.name ? season.name : (typeof season.id === 'string' ? season.id : '');
  return raw.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
}
