// The local block list: who the player has blocked, kept on this device (localStorage `unr.mmo.blocks.v1`) so it
// survives a reload. Keys: a signed-in player's pid, otherwise the display name (guests and ambient players have no
// other stable id a client may know), or `npc:<name>` for the campus characters. A block hides that person's chat
// lines, whispers and invites in this client; the server is told the same keys (mmo_hello / mmo_block) so a blocked
// person's invites are refused there too.
export const BLOCKS_KEY = 'unr.mmo.blocks.v1';
export const MAX_BLOCKS = 200;
const validKey = (k) => typeof k === 'string' && k.length >= 1 && k.length <= 32;

// The storage itself can throw on access (a browser that denies site data throws SecurityError from the getter),
// so it is resolved inside a try: the list then lives for the page only.
export function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
export const MAX_SERVER_KEYS = 400; // the server's cap: every row's key, then the display names of players
// what the server is told for these rows: every player row's key first (so each blocked person is always there), then
// their display names as second keys. Campus characters stay on the device. At most MAX_BLOCKS rows, so at most 400.
function keysFor(list) {
  const out = new Set();
  const players = [...list].filter((r) => !r.key.startsWith('npc:'));
  for (const r of players) out.add(r.key);
  for (const r of players) if (validKey(r.name)) out.add(r.name);
  return [...out];
}

export function createBlocks(input) {
  const storage = resolveStorage(input);
  const rows = new Map(); // key -> { key, name, at }
  try {
    const saved = JSON.parse(storage?.getItem(BLOCKS_KEY) || '[]');
    if (Array.isArray(saved)) for (const r of saved.slice(0, MAX_BLOCKS)) {
      if (r && validKey(r.key)) rows.set(r.key, { key: r.key, name: String(r.name || r.key).slice(0, 32), at: Number(r.at) || 0 });
    }
  } catch { /* unreadable or blocked storage: start empty */ }
  const listeners = new Set();
  let persistent = !!storage;
  function save() {
    try { if (!storage) throw new Error('no storage'); storage.setItem(BLOCKS_KEY, JSON.stringify([...rows.values()])); persistent = true; } catch { persistent = false; }
    for (const fn of listeners) { try { fn(); } catch { /* ignore */ } }
  }
  const keyOf = (x) => (typeof x === 'string' ? x : x?.blockKey);
  return {
    has(x) { const k = keyOf(x); return !!k && rows.has(k); },
    // a player can be blocked under a pid and later seen only by name (or the other way): check both
    hasAny(...keys) { return keys.some((k) => validKey(k) && rows.has(k)); },
    add(key, name) {
      if (!validKey(key) || rows.has(key)) return false;
      if (rows.size >= MAX_BLOCKS) return false;
      const row = { key, name: String(name || key).slice(0, 32), at: Date.now() };
      // refuse rather than send a list the server could not take whole (more than 8 hello parts)
      if (!helloParts(keysFor([...rows.values(), row]))) return false;
      rows.set(key, row);
      save(); return true;
    },
    remove(key) { if (!rows.delete(key)) return false; save(); return true; },
    keys() { return [...rows.keys()]; },
    // a blocked player may be seen next under the other identity (pid or display name): match either
    hasName(name) { if (typeof name !== 'string' || !name) return false; for (const r of rows.values()) if (r.name === name) return true; return false; },
    // what the server is told: every player row's key first (so each blocked person is always there), then their
    // display names as second keys, at most MAX_SERVER_KEYS. Campus characters stay on the device.
    serverKeys() { return keysFor(rows.values()); },
    // false only for a list saved by an older version that no longer fits the server's 8 hello parts
    fits() { return !!helloParts(keysFor(rows.values())); },
    get full() { return rows.size >= MAX_BLOCKS; },
    list() { return [...rows.values()].sort((a, b) => b.at - a.at); },
    get persistent() { return persistent; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// The block list as hello frames: each part's whole JSON frame stays under maxBytes (the transport refuses frames over
// 4096 bytes; keys are counted in UTF-8 bytes, not characters). At most 8 parts (the server's limit).
export const HELLO_BYTES = 3600;
export function helloParts(keys, maxBytes = HELLO_BYTES) {
  const enc = new TextEncoder();
  const frame = (arr) => enc.encode(JSON.stringify({ t: 'mmo_hello', blocks: arr, part: 7, of: 8, sync: 999999999 })).length;
  const parts = [];
  let cur = [];
  for (const k of keys) {
    if (cur.length && frame([...cur, k]) > maxBytes) { parts.push(cur); cur = []; }
    cur.push(k);
  }
  parts.push(cur);
  return parts.length > 8 ? null : parts; // never cut a list short: a caller that gets null must refuse
}

// The display names under which blocked people may speak now: each row's stored name, and the current name of any
// player present whose account pid is blocked (a renamed account keeps its pid).
// `seen` (optional) keeps every name met with a blocked pid for the page, so lines stay hidden after that player left.
export function blockedNames(blocks, players = [], seen = null) {
  const names = new Set(blocks.list().map((r) => r.name));
  for (const p of players) if (p && typeof p.name === 'string' && p.name && blocks.hasAny(p.pid)) { names.add(p.name); seen?.add(p.name); }
  for (const n of seen || []) names.add(n);
  return names;
}
// A chat line, a phone-strip line or a Messages row (src/ui/chat.js) is hidden when the name on it is a blocked name, or
// when the account pid the record carries (data-pid) is blocked: a renamed, pid-blocked person stays hidden after they
// left and in restored history (#150).
export function lineBlocked(name, pid, names, blocks) {
  return (typeof name === 'string' && !!name && names.has(name)) || (typeof pid === 'string' && !!pid && blocks.hasAny(pid));
}
// The folded chat's preview line: "Name: text" (campus, nearby, phrases) or "Name (private): text" (a whisper).
export function previewBlocked(text, names) {
  const t = String(text || '');
  for (const n of names) if (t.startsWith(n + ': ') || t.startsWith(n + ' (private): ')) return true;
  return false;
}

// Is the person behind an MMO person key blocked? Other modules (snow) know a presence player only as
// 'player:<net id>', while the list stores that player's pid or display name: the key is resolved through the
// players known right now. `players`: Map<net id, { pid, name }>. Campus characters ('npc:<name>') and plain keys are
// looked up as they are.
export function personKeyBlocked(blocks, key, players) {
  if (typeof key !== 'string' || !key) return false;
  if (blocks.has(key)) return true;
  const m = /^player:(\d+)$/.exec(key);
  if (!m) return false;
  const p = players?.get?.(Number(m[1]));
  return !!p && (blocks.hasAny(p.pid, p.name) || blocks.hasName(p.name));
}
