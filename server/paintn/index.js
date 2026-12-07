// Paint the N: today's shared whitewash on the hillside letter (docs/night/paint-n/RESULT.md).
//
// attachPaintN(hub, cfg) hooks into the presence hub through its documented seams only (hub.route, hub.onJoin, hub.send,
// hub.broadcast): no core file knows about it. PAINTN=0 turns it off (nothing is registered, nothing is sent).
//
// What is kept: ONE aggregate for today in DATA_DIR/paintn.json: the day, 12 patch numbers (0..100), how many
// painters, and when it was finished. Nothing per guest reaches the disk or the log. In memory only, and only until
// midnight in Reno or a restart: a session counter on each live connection, and per address (salted hash) a session
// counter and the paint it added; request rate buckets under the same salted hash, forgotten when idle (within
// about 40 s). No raw address is kept by this module.
//
// Server -> client (WebSocket, type 'paintn'; old clients ignore unknown types):
//   on join    {t:'paintn', v, k: <ticket>, day, patches, painters, fresh, freshPainters}
//   on change  the same without k, at most every 1.5 s
// Client -> server (HTTP on the same host; POST bodies are JSON sent as text/plain, at most 2 KB):
//   GET  /paintn/today            today's aggregate (public)
//   POST /paintn/start  {k}       -> {ok, sid, left, ...today}       the connection must stand at the trailhead
//   POST /paintn/finish {k, sid, g: [12 integers 0..COAT], again?}  -> {ok, added, capped?, left, ...today}
// The ticket k ties an HTTP request to one live WebSocket connection: its accepted position, its address, its caps.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Bucket } from '../core/ratelimit.js';
import { capKey, isLoopback } from '../core/ip.js'; // capKey: an IPv4 address, or the /64 of an IPv6 address
import { clientIp } from '../core/server.js';
import { bool } from '../core/config.js';
import {
  VERSION, COAT, GOAL, PATCHES, TRAILHEAD, TRAILHEAD_R, renoDay, emptyPatches, validPatches, isFresh, checkGains, applyGains, wouldAdd,
} from './rules.js';

export const BODY_MAX = 2048;
export const BODY_MS = 3000;
export const ADDR_TABLE_MAX = 20000;
const MIN_PAINTER_GAIN = COAT / 2; // a session that reports less paint than half a patch is not counted as a painter

function int(v, dflt, min, max) {
  const n = Number(v);
  return v === undefined || v === '' || !Number.isInteger(n) || n < min || n > max ? dflt : n;
}

export function attachPaintN(hub, cfg, opts = {}) {
  const env = cfg.env || process.env;
  if (!bool(env.PAINTN, true)) return null;
  const now = opts.now || Date.now;
  const connMax = int(env.PAINTN_CONN_SESSIONS, 3, 1, 1000);   // counted sessions per connection per day
  const addrMax = int(env.PAINTN_ADDR_SESSIONS, 30, 1, 100000); // counted sessions per address (IPv4, or IPv6 /64) per day
  // the part of the whole N one address may paint per day, in percent: by default no single network finishes it alone
  const addrShare = Math.floor((int(env.PAINTN_ADDR_SHARE, 50, 1, 100) * PATCHES * GOAL) / 100); // whole points
  const file = opts.file === undefined ? path.join(cfg.dataDir || env.DATA_DIR || 'server/data', 'paintn.json') : opts.file;
  const salt = randomBytes(16);
  const reqTableMax = opts.reqTableMax || ADDR_TABLE_MAX;
  const tickets = new Map();   // ticket -> live connection
  const addrs = new Map();     // salted hash of the address key -> { n: counted sessions today, pts: paint added today }
  const reqBuckets = new Map(); // salted hash of the request's address key -> Bucket (all three routes)
  let state = load();
  let pushTimer = null;

  function fresh(day) { return { day, patches: emptyPatches(), painters: 0, freshAt: null, freshPainters: null }; }
  function load() {
    const day = renoDay(now());
    if (!file) return fresh(day);
    try {
      const s = JSON.parse(readFileSync(file, 'utf8'));
      if (s && s.day === day && validPatches(s.patches) && Number.isInteger(s.painters) && s.painters >= 0) {
        return {
          day, patches: s.patches, painters: s.painters,
          freshAt: Number.isFinite(s.freshAt) ? s.freshAt : null, freshPainters: Number.isInteger(s.freshPainters) ? s.freshPainters : null,
        };
      }
    } catch { /* no file yet, or unreadable: start the day empty */ }
    return fresh(day);
  }
  function save() {
    if (!file) return;
    try {
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
      renameSync(file + '.tmp', file);
    } catch (e) { hub.log('paintn_error', { where: 'save', err: e.message }); }
  }
  function today() {
    return { v: VERSION, day: state.day, patches: state.patches.slice(), painters: state.painters, fresh: state.freshAt !== null, freshPainters: state.freshPainters };
  }
  function push(soon = false) {
    if (soon) { clearTimeout(pushTimer); pushTimer = null; hub.broadcast({ t: 'paintn', ...today() }); return; }
    if (pushTimer) return;
    pushTimer = setTimeout(() => { pushTimer = null; hub.broadcast({ t: 'paintn', ...today() }); }, 1500);
    pushTimer.unref?.();
  }
  // midnight in Reno: a new, unpainted day; the per-address counters go with the old one
  function rollover() {
    const day = renoDay(now());
    if (day === state.day) return false;
    state = fresh(day);
    addrs.clear(); reqBuckets.clear();
    save();
    push(true);
    hub.log('paintn_day', { day });
    return true;
  }

  const live = (conn) => !!conn && conn.phase === 'live' && hub.conns.get(conn.id) === conn;
  function connOf(k) {
    if (typeof k !== 'string' || k.length !== 24) return null;
    const conn = tickets.get(k);
    if (!conn) return null;
    if (!live(conn)) { tickets.delete(k); return null; }
    return conn;
  }
  function meta(conn) {
    const m = conn.meta.paintn;
    if (m.day !== state.day) { m.day = state.day; m.sessions = 0; m.counted = false; }
    return m;
  }
  // one key per IPv4 address or IPv6 /64 (server/core/ip.js capKey), hashed with a salt this process never stores
  const hashKey = (ip) => createHash('sha256').update(salt).update(capKey(ip)).digest('hex').slice(0, 16);
  const addrKey = (conn) => hashKey(conn.ip);
  // a full table: the addresses that do not fit share one counter
  const addrOf = (key) => addrs.get(key) || (addrs.size >= ADDR_TABLE_MAX ? addrs.get('overflow') : null) || { n: 0, pts: 0 };
  function addrCount(key) { return addrOf(key).n; }
  function addrAdd(key, pts) {
    if (!addrs.has(key) && addrs.size >= ADDR_TABLE_MAX) key = 'overflow';
    const a = addrs.get(key) || { n: 0, pts: 0 };
    a.n++; a.pts += pts;
    addrs.set(key, a);
  }
  const near = (conn) => conn.ready && Math.hypot(conn.pos.x - TRAILHEAD.x, conn.pos.z - TRAILHEAD.z) <= TRAILHEAD_R;

  hub.onJoin((conn) => {
    rollover();
    const k = randomBytes(18).toString('base64url'); // 24 characters
    conn.meta.paintn = { k, day: state.day, sessions: 0, counted: false, cur: null, bucket: new Bucket(1, 6, now()) };
    tickets.set(k, conn);
    hub.send(conn, { t: 'paintn', k, ...today() });
  });

  // ---------- HTTP ----------
  function corsOf(req) {
    const o = req.headers.origin;
    return o && cfg.allowedOrigins?.includes(o) ? { 'access-control-allow-origin': o, vary: 'Origin' } : {};
  }
  // hangUp: the request's body was refused unread, so the connection is closed after the answer
  function reply(req, res, status, obj, hangUp = false) {
    if (res.destroyed || res.writableEnded) return;
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-length': Buffer.byteLength(body), ...corsOf(req), ...(hangUp ? { connection: 'close' } : {}),
    });
    res.end(body, hangUp ? () => req.destroy() : undefined);
  }
  function allowed(req, res) {
    const ip = clientIp(req, cfg.trustProxy);
    let key = hashKey(ip);
    let b = reqBuckets.get(key);
    if (!b) {
      // a full table never forgets a bucket that is in use: idle ones are dropped, and when that is not enough the
      // addresses that do not fit share one bucket (a flood of new addresses slows itself, not the people already here)
      if (reqBuckets.size >= reqTableMax) {
        const t = now();
        for (const [k, v] of reqBuckets) if (v.full(t)) reqBuckets.delete(k);
        if (reqBuckets.size >= reqTableMax) { key = 'overflow'; b = reqBuckets.get(key); }
      }
      if (!b) { b = new Bucket(2, 20, now()); reqBuckets.set(key, b); }
    }
    if (!b.take(now())) { reply(req, res, 429, { ok: false, why: 'rate' }); return null; }
    return ip;
  }
  // a browser always sends Origin with a POST: it must be one of ours. No Origin at all: only from this machine (tools, tests)
  function originOk(req, ip) {
    const o = req.headers.origin;
    return o ? !!cfg.allowedOrigins?.includes(o) : isLoopback(ip);
  }
  function readBody(req) {
    return new Promise((resolve) => {
      let n = 0; const parts = [];
      let done = false;
      const end = (v) => { if (!done) { done = true; clearTimeout(slow); resolve(v); } };
      // a body this small arrives at once; a sender that dribbles it is dropped after BODY_MS, not after the server's 10 s
      const slow = setTimeout(() => end(null), opts.bodyMs || BODY_MS);
      if (Number(req.headers['content-length']) > BODY_MAX) return end(null); // answered 400 and closed, never read
      req.on('data', (d) => { n += d.length; if (n > BODY_MAX) end(null); else if (!done) parts.push(d); });
      req.on('end', () => {
        try { const o = JSON.parse(Buffer.concat(parts).toString('utf8')); end(o && typeof o === 'object' && !Array.isArray(o) ? o : null); } catch { end(null); }
      });
      req.on('error', () => end(null));
      req.on('close', () => end(null));
    });
  }
  // the checks every POST shares; answers and returns null when the request stops here
  async function enter(req, res) {
    const ip = allowed(req, res);
    if (!ip) return null;
    if (!originOk(req, ip)) { reply(req, res, 403, { ok: false, why: 'origin' }); return null; }
    const body = await readBody(req);
    if (!body) { reply(req, res, 400, { ok: false, why: 'shape' }, true); return null; }
    const conn = connOf(body.k);
    if (!conn) { reply(req, res, 403, { ok: false, why: 'ticket' }); return null; }
    rollover();
    const m = meta(conn);
    if (!m.bucket.take(now())) { reply(req, res, 429, { ok: false, why: 'rate' }); return null; }
    return { body, conn, m, key: addrKey(conn) };
  }
  const refuse = (req, res, why) => reply(req, res, 200, { ok: false, why, ...today() });

  hub.route('GET', '/paintn/today', (req, res) => {
    if (!allowed(req, res)) return;
    rollover();
    reply(req, res, 200, { ok: true, ...today() });
  });

  hub.route('POST', '/paintn/start', async (req, res) => {
    const e = await enter(req, res);
    if (!e) return;
    const { conn, m, key } = e;
    if (!near(conn)) return refuse(req, res, 'far');
    if (m.sessions >= connMax || addrCount(key) >= addrMax) return refuse(req, res, 'cap');
    m.cur = { sid: randomBytes(12).toString('base64url'), at: now(), day: state.day };
    reply(req, res, 200, { ok: true, sid: m.cur.sid, left: connMax - m.sessions, ...today() });
  });

  hub.route('POST', '/paintn/finish', async (req, res) => {
    const e = await enter(req, res);
    if (!e) return;
    const { body, conn, m, key } = e;
    const cur = m.cur;
    if (!cur || typeof body.sid !== 'string' || body.sid !== cur.sid) return refuse(req, res, 'session');
    m.cur = null; // a session finishes once, whatever the answer is
    if (cur.day !== state.day) return refuse(req, res, 'new_day');
    const chk = checkGains(body.g, now() - cur.at);
    if (!chk.ok) { hub.log('paintn_refused', { id: conn.id, why: chk.why }); return refuse(req, res, chk.why); }
    if (!near(conn)) return refuse(req, res, 'far');
    if (m.sessions >= connMax || addrCount(key) >= addrMax) return refuse(req, res, 'cap');
    if (chk.sum === 0) return reply(req, res, 200, { ok: true, added: 0, left: connMax - m.sessions, ...today() });
    const want = wouldAdd(state.patches, body.g);
    const added = applyGains(state.patches, body.g, Math.max(0, addrShare - addrOf(key).pts));
    const capped = added < want; // this address has painted its share of today's N
    m.sessions++; addrAdd(key, added);
    // painters are counted, never named: once per connection per day, only when the session really added paint, and
    // not when the client says this browser already painted today (an honest reload is not a second painter)
    if (added > 0 && chk.sum >= MIN_PAINTER_GAIN && !m.counted) { m.counted = true; if (body.again !== true) state.painters++; }
    const justFresh = state.freshAt === null && isFresh(state.patches);
    if (justFresh) { state.freshAt = now(); state.freshPainters = state.painters; hub.log('paintn_fresh', { day: state.day, painters: state.painters }); }
    save();
    push(justFresh);
    hub.log('paintn_session', { id: conn.id, added, painters: state.painters });
    reply(req, res, 200, { ok: true, added, ...(capped ? { capped: true } : {}), left: connMax - m.sessions, ...today() });
  });

  // forget tickets of connections that left; notice midnight while nobody paints
  const sweep = setInterval(() => {
    for (const [k, c] of tickets) if (!live(c)) tickets.delete(k);
    const t = now();
    for (const [k, b] of reqBuckets) if (b.full(t)) reqBuckets.delete(k); // idle for 10 s: forgotten
    rollover();
  }, 30000);
  sweep.unref?.();

  hub.log('paintn_loaded', { day: state.day, connMax, addrMax, addrShare });
  return {
    today, rollover,
    get tickets() { return tickets.size; },
    get addrs() { return addrs.size; },
    get reqBuckets() { return reqBuckets.size; },
    sweep() { const t = now(); for (const [k, b] of reqBuckets) if (b.full(t)) reqBuckets.delete(k); },
    close() { clearInterval(sweep); clearTimeout(pushTimer); pushTimer = null; save(); },
  };
}
