// Whose quest-line progress this browser shows (fix/quest-save-signout).
//
// The quest save, the local experience and the First Year saves are plain browser keys, not tied to an account. On a
// shared browser the next person would see (and could finish) the previous person's quests. So each person who plays
// here gets a slot of their own, and the page reads and writes the person keys in the slot of the person it is for:
//   - 'guest': progress made here without an account (a visitor keeps it across visits; signing in takes it into the
//     account, as the server does with the guest's own record);
//   - 'a:<hash>': progress of the signed-in account with that pid (hashed: the record only has to tell two accounts apart).
// The game keeps using the plain key names (src/mmo, src/progress, src/year): the storage's getItem, setItem and
// removeItem take a person key to the page's slot. Slot '' is the plain keys themselves; another slot s keeps key i under
// '~' + i + s.
//
// The record (OWNER_KEY) says whose the page is (o), counts the times that changed on this browser (g) and maps each
// person to their slot (m). A change of hands only writes the record: nothing is ever moved or removed from a slot, so a
// storage that refuses a step (full, read-only) can lose no one's progress; a record that cannot be written leaves the
// keys where they were and the page shows none of them. The record is written padded to a length that does not depend
// on o or g, so a change of hands between people who have a slot needs no more room than the record had (it fits in a
// full storage); only a person new to this browser adds to the map.
//   - sign-out (or a session the server ended, or a page that starts without a session over an account's record): the
//     page is the guest's again (the guest always has a slot);
//   - a sign-in over the guest's page: an account that has a slot here gets it back (the guest's stays the guest's);
//     one that has none takes the guest's slot (the guest's progress goes into the account, as on the server) and the
//     guest gets a new, empty one;
//   - a sign-in over another account's page: the account gets its slot back, or a new, empty one.
// The page then starts again (the caller reloads) when its slot changed, so nothing of the previous person stays in
// memory; every other open page of this browser sees the record change and stops writing (watchOtherPages), and every
// write of a person key first reads the record (a page whose owner changed writes nothing more, even before the storage
// event reaches it). An account with no slot here gets its quests back from its server deeds (mergeServerQuestsDone),
// which only go into the keys once the server says the page is that account's (ownerFitsAccount).
// A save from before this record (release 64: the plain keys, no record) is the signed-in account's when the page has
// a session and the server confirms it (its slot becomes ''), and no one's otherwise: it is never shown again, and
// emptied when the storage allows (a visitor's quests come back from its guest record on the server).
// The fault model is the browsers': a full storage refuses writes that need room and takes removals and same-size
// writes; a storage that is off throws on every call. A storage that reads but refuses both writes and removals is not
// one a browser has; for it the page that starts with a session over an account's record writes nothing and shows none
// of the keys (it cannot tell whether a sign-out here failed to take effect).

export const OWNER_KEY = 'unr.owner.v2';
const OLD_KEYS = Object.freeze(['unr.owner.v1', 'unr.owner.aside.v1']); // earlier heads of this fix (never released): removed
export const PERSON_KEYS = Object.freeze([
  'unr.mmo.quests.v1', // quests seen, accepted, done; collect counts; turn-ins waiting (src/mmo/quests.js)
  'unr.progress.v1', // local experience, level, landmarks, paid quest keys (src/progress)
  'unr.progress.parts.v1',
  'unr.year.v1', // First Year: August, September, October (src/year)
  'unr.year.september.v1',
  'unr.year.october.v1',
]);
export const GUEST = 'guest';
const LEGACY = '?'; // the map's name for a save from before the record, while its owner is not known yet
const SIGN_OUT_WAIT_MS = 4500; // a sign-out made here waits this long for the server's answer (link.js OUT_WAIT_MS 4 s)
const RELOAD_GUARD_KEY = 'unr.owner.reload'; // sessionStorage: a reload asked for while the record could not be written
const RELOAD_GUARD_MS = 60_000;
const RELOAD_MARK_RE = /(?:^#|&)owner-reload=(\d+)/; // the same note in the address (#owner-reload=<ms>) when sessionStorage is gone
const SLOT_ABC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-';
const SLOT_RE = /^[0-9A-Za-z_-]{0,4}$/;

function defaultStorage() { try { return globalThis.localStorage ?? null; } catch { return null; } }
function defaultSession() { try { return globalThis.sessionStorage ?? null; } catch { return null; } }

// cyrb53: a small, stable 53-bit string hash; the record never holds the pid itself
export function ownerTag(pid) {
  if (typeof pid !== 'string' || !pid) return null;
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < pid.length; i++) {
    const c = pid.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 'a:' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export const isAccount = (o) => typeof o === 'string' && /^a:[0-9a-z]{1,11}$/.test(o);
const isOwner = (o) => o === GUEST || isAccount(o);
const genOf = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const keyIndex = (k) => PERSON_KEYS.indexOf(String(k));
export const slotKey = (slot, i) => (slot === '' ? PERSON_KEYS[i] : '~' + i + slot);

// ---- the page: whose slot it reads and writes ----
let frozen = false; // this page writes no person key (its owner changed hands, or the record could not say whose they are)
let hidden = false; // this page reads no person key either
let bypass = 0; // this module's own reads and writes
// What this page wrote to its person keys while it could not store them (writes stopped, the page's keys hidden, or a
// sign-in's record still owed): key index -> value, or null for a removal. The page reads its own
// writes back from here, so a save it could not store is not read as no save (the First Year engine would take that for a
// chapter reset); nothing here reaches the storage, or any other page.
const shadow = new Map();
let pageRef = null, pageStorage = null; // what this page knows (settleOwnerAtStart, watchOwner), and of which storage
const guarded = new WeakSet();

// the slot this page reads and writes: undefined when nothing is known (a build without a server: the plain keys, as
// before), null when it reads none
function pageSlot(storage) {
  if (!pageRef?.known || storage !== pageStorage) return undefined;
  if (hidden) return null;
  const s = pageRef.slot;
  return typeof s === 'string' ? s : null;
}
// the record names another owner or gen than this page knows: the keys changed hands under it
function changedHands(storage) {
  if (!pageRef?.known || storage !== pageStorage) return false;
  const r = readRecord(storage);
  if (!r) return pageRef.wrote; // a record this page wrote is gone: another page could not write its own
  return r.o !== pageRef.owner || r.g !== pageRef.gen;
}
function knowPage(page, storage) { if (page && storage) { pageRef = page; pageStorage = storage; } }

// a sign-in whose record could not be written yet (the map had no room): written now, before the page's next person-key
// write, which waits for it
function settlePending(storage) {
  const p = pageRef?.pending;
  if (!p || storage !== pageStorage) return true;
  if (!writeRecord(storage, p.rec)) return false;
  applyRecord(pageRef, p.rec);
  delete pageRef.pending;
  // what the page wrote while the record was owed is the account's (its slot is the page's own): it is stored now; a
  // write that does not fit stays read back from memory, and the next write of that key tries again
  for (const [i, v] of shadow) {
    const ok = v === null ? rawRemove(storage, slotKey(pageRef.slot, i)) : rawSet(storage, slotKey(pageRef.slot, i), v);
    if (ok) shadow.delete(i);
  }
  return true;
}

function guard(storage) {
  if (!storage || guarded.has(storage)) return;
  const S = globalThis.Storage;
  const real = typeof S === 'function' && storage instanceof S;
  if (real && guarded.has(S.prototype)) { guarded.add(storage); return; }
  const host = real ? S.prototype : storage;
  const set = host.setItem, get = host.getItem, del = host.removeItem;
  if (typeof set !== 'function' || typeof get !== 'function') return;
  const wrappedSet = function setItem(k, v) {
    const i = bypass ? -1 : keyIndex(k);
    if (i < 0) return set.call(this, k, v);
    const slot = pageSlot(this);
    if (slot === undefined) return set.call(this, k, v);
    if (frozen || slot === null) { shadow.set(i, String(v)); return undefined; }
    if (changedHands(this)) { frozen = true; shadow.set(i, String(v)); return undefined; }
    if (!settlePending(this)) { shadow.set(i, String(v)); return undefined; }
    const r = set.call(this, slotKey(pageRef.slot, i), v);
    shadow.delete(i);
    return r;
  };
  const wrappedGet = function getItem(k) {
    const i = bypass ? -1 : keyIndex(k);
    if (i < 0) return get.call(this, k);
    const slot = pageSlot(this);
    if (slot === undefined) return get.call(this, k);
    if (shadow.has(i)) return shadow.get(i);
    if (slot === null) return null;
    return get.call(this, slotKey(slot, i));
  };
  const wrappedDel = function removeItem(k) {
    const i = bypass ? -1 : keyIndex(k);
    if (i < 0) return del.call(this, k);
    const slot = pageSlot(this);
    if (slot === undefined) return del.call(this, k);
    if (frozen || slot === null || changedHands(this)) { shadow.set(i, null); return undefined; }
    if (!settlePending(this)) { shadow.set(i, null); return undefined; }
    const r = del.call(this, slotKey(pageRef.slot, i));
    shadow.delete(i);
    return r;
  };
  const put = (name, fn) => {
    if (real) S.prototype[name] = fn;
    else Object.defineProperty(storage, name, { value: fn, configurable: true, writable: true });
  };
  put('setItem', wrappedSet);
  put('getItem', wrappedGet);
  if (typeof del === 'function') put('removeItem', wrappedDel);
  guarded.add(host);
  guarded.add(storage);
}

/** Stop this page writing the person keys, for good (until it starts again). */
export function stopPersonWrites(storage = defaultStorage()) { guard(storage); frozen = true; }
export function personWritesStopped() { return frozen; }
/** This page neither reads nor writes the person keys. */
function hidePersonKeys(storage) { guard(storage); frozen = true; hidden = true; }
export function personKeysHidden() { return hidden; }
/** Tests only: a fresh page. */
export function _resetPage() { frozen = false; hidden = false; bypass = 0; pageRef = null; pageStorage = null; shadow.clear(); }
function own(fn) { bypass++; try { return fn(); } finally { bypass--; } }
const rawSet = (storage, k, v) => { try { own(() => storage.setItem(k, v)); return true; } catch { return false; } };
const rawRemove = (storage, k) => { try { own(() => storage.removeItem(k)); return true; } catch { return false; } };
const rawGet = (storage, k) => { try { const v = own(() => storage.getItem(k)); return typeof v === 'string' ? v : null; } catch { return null; } };

// ---- the record ----
function cleanMap(m) {
  const out = {};
  if (!m || typeof m !== 'object') return out;
  const used = new Set();
  for (const [o, s] of Object.entries(m)) {
    if ((!isOwner(o) && o !== LEGACY) || typeof s !== 'string' || !SLOT_RE.test(s) || used.has(s)) continue;
    used.add(s);
    out[o] = s;
  }
  return out;
}
/** The record as stored: { o: owner or null, g: gen, m: { owner: slot } }, or null when there is none (or it is unreadable). */
export function readRecord(storage = defaultStorage()) {
  try {
    const v = JSON.parse(rawGet(storage, OWNER_KEY) || 'null');
    if (!v || typeof v !== 'object') return null;
    return { o: isOwner(v.o) ? v.o : null, g: genOf(v.g), m: cleanMap(v.m) };
  } catch { return null; }
}
/** { owner, gen } as the record says (tests, QA). */
export function readOwner(storage = defaultStorage()) {
  const r = readRecord(storage);
  return { owner: r?.o ?? null, gen: r?.g ?? 0 };
}
// The record is padded to a length worked out with the longest owner and gen there can be, so writing it again with
// another owner or gen (a change of hands between people who have a slot) never needs more room than it had.
function recordText(rec) {
  const json = JSON.stringify({ o: rec.o, g: rec.g, m: rec.m });
  const widest = JSON.stringify({ o: 'a:' + 'z'.repeat(11), g: Number.MAX_SAFE_INTEGER, m: rec.m }).length;
  return json.padEnd(Math.ceil(widest / 32) * 32, ' ');
}
function writeRecord(storage, rec) {
  if (!rawSet(storage, OWNER_KEY, recordText(rec))) return false;
  const back = readRecord(storage);
  return !!back && back.o === rec.o && back.g === rec.g;
}
function freshSlot(m) {
  const used = new Set(Object.values(m));
  for (let len = 1; len <= 4; len++) {
    const n = SLOT_ABC.length ** len;
    for (let v = 0; v < n; v++) {
      let s = '', x = v;
      for (let j = 0; j < len; j++) { s = SLOT_ABC[x % SLOT_ABC.length] + s; x = Math.floor(x / SLOT_ABC.length); }
      if (!used.has(s)) return s;
    }
  }
  return null;
}
const slotHasData = (storage, slot) => typeof slot === 'string' && PERSON_KEYS.some((_, i) => rawGet(storage, slotKey(slot, i)) !== null);
const plainHasData = (storage) => slotHasData(storage, '');
// the page reads and writes the slot of the record's owner (the legacy save while its owner is not known yet)
function applyRecord(page, rec) {
  page.owner = rec.o;
  page.gen = rec.g;
  page.slot = rec.o ? (rec.m[rec.o] ?? null) : (rec.m[LEGACY] ?? null);
}

/** Owners other than the page's whose slot holds progress here (tests, QA): names: the storage's key names. */
export function keptOwners({ record, names }) {
  const has = new Set(names);
  const out = [];
  for (const [o, s] of Object.entries(record?.m || {})) {
    if (o === LEGACY || o === record.o) continue;
    if (PERSON_KEYS.some((_, i) => has.has(slotKey(s, i)))) out.push(o);
  }
  return out;
}

/**
 * The record after the keys change hands to `to` (adopt: an account that has no slot here takes the guest's, or the
 * legacy save's, and the guest gets a new one). Returns the new record, or null (no slot could be named).
 */
function nextRecord(rec, to, { adopt = false } = {}) {
  const m = { ...rec.m };
  if (isAccount(to) && m[to] === undefined && adopt) {
    if (m[LEGACY] !== undefined) { m[to] = m[LEGACY]; delete m[LEGACY]; }
    else if (rec.o === GUEST && m[GUEST] !== undefined) {
      m[to] = m[GUEST];
      const s = freshSlot(m);
      if (s === null) return null;
      m[GUEST] = s;
    }
  }
  if (m[to] === undefined) { const s = freshSlot(m); if (s === null) return null; m[to] = s; }
  if (m[GUEST] === undefined) { const s = freshSlot(m); if (s === null) return null; m[GUEST] = s; }
  return { o: to, g: rec.g + 1, m };
}

/**
 * The keys change hands to `to`. Returns the record now in force, or null when it could not be written (nothing moved:
 * every slot is as it was). The caller has stopped its own page's writes when the page goes on running.
 */
export function handOver(storage, to, opts = {}) {
  if (!storage || !isOwner(to)) return null;
  const rec = readRecord(storage) || opts.base || { o: null, g: 0, m: {} };
  const next = nextRecord(rec, to, opts);
  if (!next) return null;
  return writeRecord(storage, next) ? next : null;
}

// the legacy save whose owner turned out not to be known (no session, or the server refused it): it is never read again,
// and emptied as far as the storage allows
function dropLegacy(storage, rec) {
  for (const k of PERSON_KEYS) rawRemove(storage, k);
  const m = { ...rec.m };
  delete m[LEGACY];
  // the plain keys go to the guest only when nothing of the old save is left in them
  if (m[GUEST] === undefined) m[GUEST] = plainHasData(storage) || Object.values(m).includes('') ? freshSlot(m) : '';
  return { o: GUEST, g: rec.g + 1, m };
}

/**
 * Page start, before anything reads the keys. hasSession: this page holds a session token for its server (null: the
 * build has no server, so nothing can be told and nothing is touched). Returns what this page knows.
 */
export function settleOwnerAtStart(storage = defaultStorage(), { hasSession = null } = {}) {
  if (!storage) return { owner: null, gen: 0, known: false };
  guard(storage);
  if (hasSession === null) return { ...readOwner(storage), known: false };
  for (const k of OLD_KEYS) rawRemove(storage, k);
  let rec = readRecord(storage);
  let want = null;
  if (!rec) {
    // the first start with the record: the plain keys are a save from before it (release 64), or nothing
    if (!plainHasData(storage)) want = { o: GUEST, g: 0, m: { [GUEST]: '' } };
    else if (hasSession) want = { o: null, g: 0, m: { [LEGACY]: '', [GUEST]: '0' } }; // the account's, once the server says
    else want = dropLegacy(storage, { o: null, g: 0, m: {} });
  } else if (!hasSession && rec.o !== GUEST) {
    // no session: the page is a visitor's (an account signed out, or its session ended, with the record still its own)
    want = rec.o === null ? dropLegacy(storage, rec) : nextRecord(rec, GUEST);
  }
  const page = { owner: null, gen: 0, slot: null, known: true, session: !!hasSession, wrote: false };
  // the legacy save whose owner the server is to name: remembered here too, so a record that could not be written now
  // (full storage) still gives it to that account once the server answers (watchOwner), never to a new, empty slot
  if ((want || rec)?.m?.[LEGACY] !== undefined) page.legacy = true;
  if (want) {
    if (writeRecord(storage, want)) { rec = want; page.wrote = true; }
    else {
      // the record cannot say whose the keys are: this page shows none of them (nothing was moved)
      applyRecord(page, rec || want);
      knowPage(page, storage);
      hidePersonKeys(storage);
      return page;
    }
  } else page.wrote = true;
  applyRecord(page, rec);
  knowPage(page, storage);
  // a stored session over an account's record in a storage that takes no write: a sign-out here could not have taken
  // effect, so the session may be one the server has ended and the person at the browser someone else
  if (hasSession && isAccount(rec.o) && !writeRecord(storage, rec)) hidePersonKeys(storage);
  return page;
}

/**
 * The account the server says this page is signed in as (null: none yet, or a visitor) owns the keys this page shows,
 * so what the server says it has done can go into them (src/mmo mergeServerQuestsDone). Until the server's answer
 * comes, a page with a stored session waits: the keys may be another person's on a shared browser, about to change
 * hands (watchOwner). A build that cannot tell, or a page that writes none of the keys, takes them.
 */
export function ownerFitsAccount(account) {
  if (!pageRef?.known || hidden) return true;
  const cur = pageRef.pending ? pageRef.pending.rec.o : pageRef.owner;
  const tag = ownerTag(account?.pid);
  if (tag) return cur === tag;
  return !pageRef.session && cur === GUEST;
}

/**
 * A `storage` event as this page should take it (the game's handlers that take in another tab's save: src/mmo,
 * src/progress): an event about this page's own slot, under the plain key name the game uses; null for one this page
 * must not take in (another person's slot, or a page whose keys changed hands or that shows none of them); any other
 * event as it is. Without this, a page left open would take in the next person's save from the event itself.
 */
export function personEvent(e, storage = defaultStorage()) {
  if (!e || pageSlot(storage) === undefined) return e;
  const slot = pageSlot(storage);
  const plain = e.key === null || keyIndex(e.key) >= 0;
  const m = typeof e.key === 'string' ? /^~([0-9])(.*)$/.exec(e.key) : null;
  const own = m && Number(m[1]) < PERSON_KEYS.length && SLOT_RE.test(m[2]);
  if (!plain && !own) return e;
  if (frozen || slot === null || changedHands(storage)) return null;
  if (e.key === null) return e;
  if (plain) return slot === '' ? e : null;
  if (m[2] !== slot || slot === '') return null;
  return { key: PERSON_KEYS[Number(m[1])], newValue: e.newValue, oldValue: e.oldValue, storageArea: e.storageArea };
}

/**
 * Another open page of this browser changed whose the keys are: this page stops writing them. page is what
 * settleOwnerAtStart returned, kept up to date by watchOwner (the same object).
 */
export function watchOtherPages(page, { storage = defaultStorage(), listen = defaultListen, onStop = () => {} } = {}) {
  if (!storage) return () => {};
  guard(storage);
  return listen((e) => {
    if (!e || (e.key !== null && e.key !== OWNER_KEY)) return;
    if (e.storageArea && e.storageArea !== storage) return;
    const now = readOwner(storage);
    if (e.key === null || now.gen !== page.gen || now.owner !== page.owner) {
      if (!frozen) { stopPersonWrites(storage); onStop(); }
    }
  });
}
function defaultListen(fn) {
  if (typeof addEventListener !== 'function') return () => {};
  addEventListener('storage', fn);
  return () => removeEventListener('storage', fn);
}

function defaultMark() {
  const loc = () => globalThis.location, hist = () => globalThis.history;
  return {
    get() { try { const m = RELOAD_MARK_RE.exec(loc()?.hash || ''); return m ? Number(m[1]) : 0; } catch { return 0; } },
    set(v) {
      try { const l = loc(); hist().replaceState(hist().state, '', `${l.pathname}${l.search}#owner-reload=${v}`); return RELOAD_MARK_RE.test(l.hash); } catch { return false; }
    },
    clear() {
      try { const l = loc(); if (RELOAD_MARK_RE.test(l.hash)) hist().replaceState(hist().state, '', `${l.pathname}${l.search}`); } catch { /* ignore */ }
    },
  };
}

function reloadGuard(session, mark, ok, now) {
  // a record that cannot be written would ask for the same change on every page start: one reload a minute at most,
  // noted in sessionStorage, else in the address; a reload that cannot be noted anywhere is not made
  if (ok) { try { session?.removeItem(RELOAD_GUARD_KEY); } catch { /* ignore */ } mark?.clear?.(); return true; }
  let last = 0;
  try { last = Number(session?.getItem(RELOAD_GUARD_KEY)) || 0; } catch { /* ignore */ }
  last = Math.max(last, Number(mark?.get?.()) || 0);
  if (last && now - last < RELOAD_GUARD_MS) return false;
  let noted = false;
  try { session.setItem(RELOAD_GUARD_KEY, String(now)); noted = session.getItem(RELOAD_GUARD_KEY) === String(now); } catch { noted = false; }
  if (!noted) noted = !!mark?.set?.(now);
  return noted;
}

/**
 * Follow the page's account: net is the presence net (net.on('auth'|'err'), net.auth.account). page is what
 * settleOwnerAtStart returned (it is kept up to date here). reload() starts the page again; it is called at most once.
 * A sign-out made here (the 'auth' event with local: true, sent) waits for the server's own signed_out, or
 * SIGN_OUT_WAIT_MS, so the sign-out reaches the server before the page goes.
 */
export function watchOwner(net, {
  storage = defaultStorage(), session = defaultSession(), mark = defaultMark(), page = null, reload,
  setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(),
  sessionKept = null, onNoRoom = () => {},
} = {}) {
  if (!net?.on || typeof reload !== 'function') return () => {};
  let me = page;
  if (!me) {
    const rec = readRecord(storage);
    me = { owner: null, gen: 0, slot: null, known: true, wrote: !!rec };
    if (rec) applyRecord(me, rec);
  }
  knowPage(me, storage);
  // leavingFor: the owner the page was leaving for; stuck: the reload guard held that restart back (a record that cannot
  // be written, again within the minute), so the page stays, showing and writing none of the keys
  let leaving = false, leavingFor, stuck = false, waitTimer = null;
  const go = () => { if (waitTimer !== null) { clearTimer(waitTimer); waitTimer = null; } reload(); };
  const restart = (ok, wait = false) => {
    if (!reloadGuard(session, mark, ok, now())) { stuck = true; return; }
    stuck = false;
    if (wait) waitTimer = setTimer(go, SIGN_OUT_WAIT_MS);
    else go();
  };
  // a page that stayed (stuck) may hold the account's quests in memory (ownerFitsAccount takes a page that shows none
  // of the keys): a sign-out, or another account signing in, starts it again whatever the guard says. That follows a
  // person's own act or the server's answer, not the page start, so it cannot repeat on its own.
  const leaveAgain = (wait) => { shadow.clear(); restart(true, wait); };
  // the page stopped for want of room (no session could be kept) holds the account's play in memory: it starts again on
  // what is stored, and nothing of that play is stored anywhere
  const dropNoRoom = (wait) => { delete me.noRoom; leaving = true; leavingFor = undefined; stopPersonWrites(storage); leaveAgain(wait); };
  // the record as stored, or (none could be written yet) what this page started with
  const current = () => readRecord(storage) || (me.legacy ? { o: null, g: me.gen, m: { [LEGACY]: '', [GUEST]: '0' } } : { o: me.owner, g: me.gen, m: {} });
  // another page changed whose the keys are under this one: it writes nothing more and starts again
  const movedUnder = () => {
    const r = readRecord(storage);
    return r ? (r.o !== me.owner || r.g !== me.gen) : me.wrote;
  };
  // the keys are `to`'s from now on; the page starts again when its slot changed (after the server's answer when wait)
  function change(to, { adopt = false, wait = false, signIn = false } = {}) {
    if (leaving) return;
    leavingFor = to;
    const before = me.slot;
    const next = nextRecord(current(), to, { adopt });
    // a sign-in that starts the page again on another slot needs its session to outlast the restart: with no room left
    // to keep the token anywhere, the restart would come back as the guest's on every sign-in. The page changes nothing,
    // writes nothing more (the account's progress never goes into the guest's slot) and the player is told why.
    if (signIn && next && (next.m[to] !== before || hidden) && typeof sessionKept === 'function' && !sessionKept()) {
      stopPersonWrites(storage);
      me.noRoom = true;
      onNoRoom();
      return;
    }
    if (me.noRoom) {
      // the page holds the play of a sign-in it could not keep: whatever whose the keys are next, nothing of that play
      // goes into them; the page starts again on what is stored
      if (next && writeRecord(storage, next)) { applyRecord(me, next); me.wrote = true; delete me.pending; }
      dropNoRoom(wait);
      return;
    }
    const rec = next && writeRecord(storage, next) ? next : null;
    if (!rec) {
      // the record cannot say so (no room for a new slot, or the storage takes no write). A sign-in that takes this
      // page's own slot (adopt) can wait for room; anything else shows the keys to no one on this page
      if (adopt && hiddenNot() && takesSlotOf(to)) { me.pending = { rec: pendingRecord(to) }; return; }
      leaving = true;
      hidePersonKeys(storage);
      restart(false, wait);
      return;
    }
    applyRecord(me, rec);
    me.wrote = true;
    delete me.pending;
    if (rec.m[to] === before && !hidden) return; // the same progress, now the account's: the page goes on
    leaving = true;
    stopPersonWrites(storage);
    restart(true, wait);
  }
  const hiddenNot = () => !hidden;
  // the account would take this page's own slot (the guest's, or the legacy save's)
  function takesSlotOf(to) {
    const rec = current();
    if (rec.m[to] !== undefined) return false;
    return rec.m[LEGACY] !== undefined ? me.owner === null : me.owner === GUEST;
  }
  function pendingRecord(to) {
    return nextRecord(current(), to, { adopt: true });
  }
  function signedIn(account) {
    const tag = ownerTag(account?.pid);
    if (!tag) return;
    if (leaving) { if (stuck && tag !== leavingFor) leaveAgain(false); return; }
    if (movedUnder()) { leaving = true; stopPersonWrites(storage); go(); return; }
    const cur = me.pending ? me.pending.rec.o : me.owner;
    if (me.owner === null && me.legacy) me.named = tag; // the server names the release-64 save's owner (signedOut)
    if (cur === tag) {
      // a page that shows none of the keys while the record is the account's (a change that failed before the storage
      // took writes again): it starts again to show them
      if (hidden && readRecord(storage)?.o === tag && writeRecord(storage, readRecord(storage))) { leaving = true; restart(true); }
      return;
    }
    change(tag, { adopt: cur === GUEST || cur === null, signIn: true });
  }
  function signedOut(wait) {
    me.session = false; // no session from now on: a visitor's keys take the guest's deeds (ownerFitsAccount)
    // the release-64 save the server named this account's (signedIn) while no record could say so (no room): it stays
    // the account's (slot ''), and the guest gets a slot of its own. A sign-out made here has just taken the session
    // token away (src/net/link.js logout), which leaves room for the record. Without room the keys are shown to no one
    const named = me.named;
    delete me.named;
    const stayed = () => { if (stuck) leaveAgain(wait); else if (!wait && waitTimer !== null) go(); };
    if (named && me.owner === null && me.legacy) {
      const base = nextRecord(current(), named, { adopt: true });
      const next = base && base.m[named] === '' ? nextRecord(base, GUEST) : null;
      const ok = !!next && writeRecord(storage, next);
      if (ok) applyRecord(me, next);
      if (leaving) { if (!ok) hidePersonKeys(storage); stayed(); return; }
      leaving = true;
      stopPersonWrites(storage);
      if (!ok) hidePersonKeys(storage);
      restart(ok, wait);
      return;
    }
    if (leaving) { stayed(); return; }
    if (!me.known) return; // a build that cannot tell: nothing is touched
    // a sign-in that never got its record: the keys stay the guest's. The page may hold the account's quests in memory
    // (its server deeds go in once the server names it, ownerFitsAccount), so it starts again on the guest's slot
    const owed = !!me.pending;
    delete me.pending;
    if (me.owner === GUEST) {
      if (owed) { leaving = true; stopPersonWrites(storage); restart(true, wait); return; }
      // a sign-in that stopped the guest's page for want of room never changed whose it is, but the page holds that
      // account's play: it starts again on the guest's stored progress
      if (me.noRoom) dropNoRoom(wait);
      return;
    }
    if (movedUnder()) { leaving = true; stopPersonWrites(storage); restart(true, wait); return; }
    if (me.owner === null) {
      // the legacy save of a session the server refused: no one's
      const rec = current();
      leaving = true;
      stopPersonWrites(storage);
      const next = dropLegacy(storage, rec);
      const ok = writeRecord(storage, next);
      if (ok) applyRecord(me, next); else hidePersonKeys(storage);
      restart(ok, wait);
      return;
    }
    change(GUEST, { wait });
  }
  const offAuth = net.on('auth', (m) => {
    if (!m) return;
    if (m.state === 'signed_in') { signedIn(m.account); return; }
    if (m.state === 'signed_out') signedOut(!!(m.local && m.sent));
  });
  // a stored session the server refused: the page goes on as a guest
  const offErr = net.on('err', (e) => { if (e?.code === 'auth') signedOut(false); });
  if (net.auth?.account) signedIn(net.auth.account); // signed in before this watch began
  return () => { offAuth?.(); offErr?.(); if (waitTimer !== null) { clearTimer(waitTimer); waitTimer = null; } };
}
