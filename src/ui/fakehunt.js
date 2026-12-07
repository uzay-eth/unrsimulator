// Fake api.hunt for the UI sandbox only (docs/HUNT.md "Client seams"): bag(), season(), standing() -> Promise, on(ev, cb) -> off, unlocked(id).
// Bags: empty | half | set (one set complete) | all. Test hooks: window.__hunt.got(kind) / piece(setId) / reset(name) / season(...).
import { KINDS, SETS, UNLOCKS, EVERYTHING_UNLOCK } from '../../shared/hunt.js';

const PLACES = {
  leaf: ['The Quad', 'Morrill Hall', 'Getchell Library', 'Jot Travis Student Union', 'Church Fine Arts'],
  pebble: ['Manzanita Lake', 'Manzanita Lake', 'Manzanita Hall'],
  cone: ['Lawlor Events Center', 'Scrugham Engineering Mines', 'Fleischmann Agriculture'],
  crane: ['Mathewson-IGT Knowledge Center', 'Jot Travis Student Union', 'Ansari Business Building'],
  feather: ['Mackay Stadium'], lens: ['Fleischmann Planetarium'], compass: ['Lawlor Events Center'], postcard: ['Morrill Hall', 'Getchell Library'],
};
const SET_PLACES = { quad: ['Morrill Hall', 'The Quad', 'Lincoln Hall'], lake: ['Manzanita Lake'], hill: ['Lawlor Events Center'], arts: ['Church Fine Arts'], fields: ['Mackay Stadium'] };

export function makeBag(name) {
  const bag = { items: {}, found: [], sets: {}, unlocked: [], points: 0, seasonPoints: 0 };
  for (const s of SETS) bag.sets[s.id] = [false, false, false, false, false];
  let ts = Date.now() - 86400000 * 3;
  const add = (kind, n) => { for (let i = 0; i < n; i++) { const pl = PLACES[kind]; bag.found.unshift({ kind, place: pl[i % pl.length], ts: (ts += 61000) }); } bag.items[kind] = (bag.items[kind] || 0) + n; };
  const piece = (setId, i) => { bag.sets[setId][i] = true; const pl = SET_PLACES[setId]; bag.found.unshift({ kind: 'set:' + setId, set: setId, piece: SETS.find((x) => x.id === setId).pieces[i], place: pl[i % pl.length], ts: (ts += 90000) }); };
  if (name === 'empty') return bag;
  if (name === 'half') {
    add('leaf', 12); add('pebble', 7); add('cone', 3); add('crane', 5); add('feather', 1); add('postcard', 2);
    [0, 2, 3].forEach((i) => piece('quad', i)); [1, 4].forEach((i) => piece('lake', i)); piece('hill', 0);
  } else if (name === 'set' || name === 'all') {
    add('leaf', 31); add('pebble', 18); add('cone', 9); add('crane', 14); add('feather', 2); add('lens', 1); add('postcard', 4);
    for (let i = 0; i < 5; i++) piece('lake', i);
    [0, 1, 3, 4].forEach((i) => piece('quad', i)); [0, 1].forEach((i) => piece('arts', i));
    bag.unlocked.push('saddle:0');
  }
  if (name === 'all') {
    add('compass', 1);
    for (const s of SETS) { for (let i = 0; i < 5; i++) bag.sets[s.id][i] = true; for (let i = 0; i < 5; i++) if (!bag.found.some((f) => f.set === s.id && f.piece === s.pieces[i])) { bag.found.unshift({ kind: 'set:' + s.id, set: s.id, piece: s.pieces[i], place: SET_PLACES[s.id][i % SET_PLACES[s.id].length], ts: Date.now() - 1000 * i }); } }
    bag.unlocked = [...Object.keys(UNLOCKS)];
  }
  bag.points = bag.seasonPoints = 61;
  return bag;
}

const NAMES = ['Maya Robinson', 'Diego Ramirez', 'Hannah Kim', 'Ethan Parker', 'Sofia Morales', 'Malik Brooks', 'Priya Patel', 'Omar Mansour', 'Leilani Akana', 'Talon Yazzie'];

export function createFakeHunt(o, net) {
  const handlers = new Map();
  const on = (ev, cb) => { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev).add(cb); return () => handlers.get(ev).delete(cb); };
  const emit = (ev, p) => { const s = handlers.get(ev); if (s) for (const cb of [...s]) cb(p); };
  let bag = makeBag(o.bag || 'half');
  const day = 86400000;
  let season = o.season === 'none' ? null : {
    id: o.seasonName || 'autumn-2026', start: new Date(Date.now() - 12 * day).toISOString(), end: new Date(Date.now() + 9 * day + 4 * 3600000).toISOString(),
    rule: o.season === 'first' ? 'first' : 'points', text: o.seasonText || '',
  };
  const hu = {
    bag: () => (o.bag === 'off' ? null : o.nosets ? { ...bag, sets: undefined, unlocked: undefined } : bag),
    season: () => season,
    unlocked: (id) => bag.unlocked.includes(id),
    on,
    standing() {
      if (o.standing === 'error') return Promise.reject(new Error('x'));
      return new Promise((res) => setTimeout(() => {
        const signed = !!(net && net.auth && net.auth.signedIn);
        const top = o.standing === 'empty' ? [] : NAMES.slice(0, 8).map((name, i) => ({ rank: i + 1, name: i === 3 && signed ? net.name : name, points: 142 - i * 14 - (i % 3), sets: Math.max(0, 5 - Math.floor(i * .7)), at: new Date(Date.now() - i * 3600000).toISOString(), complete: i < 2 }));
        const me = signed ? (o.standing === 'empty' ? null : (o.me === 'far' ? { rank: 23, name: net.name, points: 31, sets: 1 } : top[3])) : null;
        res({ season, top, me });
      }, o.standingDelay || 120));
    },
  };
  // test hooks
  const hooks = {
    reset(name) { bag = makeBag(name); emit('bag', bag); },
    season(s) { season = s; emit('season', s); },
    // same order as src/hunt/index.js: 'got', then 'unlock', and only then the new bag
    got(kind) {
      const n = (bag.items[kind] || 0) + 1;
      emit('got', { kind, name: KINDS.find((k) => k.id === kind).name, set: null, setName: null, piece: null, n, points: 1 });
      bag.items[kind] = n; const pl = PLACES[kind] || ['The Quad']; bag.found.unshift({ kind, place: pl[n % pl.length], ts: Date.now() });
      emit('bag', bag);
    },
    piece(setId) {
      const s = SETS.find((x) => x.id === setId); const flags = bag.sets[setId]; const i = flags.findIndex((v) => !v); if (i < 0) return;
      const done = flags.filter(Boolean).length === 4;
      emit('got', { kind: 'set:' + setId, name: s.name, set: setId, setName: s.name, piece: s.pieces[i], n: 1, points: 3 });
      if (done) emit('unlock', { id: s.unlock, name: UNLOCKS[s.unlock].name, set: setId });
      flags[i] = true; bag.found.unshift({ kind: 'set:' + setId, set: setId, piece: s.pieces[i], place: (SET_PLACES[setId] || ['The Quad'])[0], ts: Date.now() });
      if (done) bag.unlocked.push(s.unlock);
      emit('bag', bag);
    },
    everything() {
      emit('got', { kind: 'compass', name: 'Brass Compass', set: null, setName: null, piece: null, n: 1, points: 5 }); emit('unlock', { id: EVERYTHING_UNLOCK, name: UNLOCKS[EVERYTHING_UNLOCK].name, set: null });
      for (const s of SETS) for (let i = 0; i < 5; i++) bag.sets[s.id][i] = true; bag.unlocked = [...Object.keys(UNLOCKS)]; emit('bag', bag);
    },
    kinds: KINDS.map((k) => k.id),
  };
  return { hunt: hu, hooks };
}
