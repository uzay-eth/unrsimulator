// Helpers for server/hunt/*.test.js (not a test file itself): a real presence server on an ephemeral loopback port
// with the chat module (sign-in by the dev code echo, chat and PMs off, AUTH_ENABLED=1) and the hunt module, its
// data in a fresh directory under /tmp/claude-1003/hs/.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, client, LOOK, sleep } from '../core/testkit.js';
import { buildSpots } from './spots.js';
import { campus } from '../ambient/sim/index.js';
import { accountReport } from './report.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const HUNT_MODULE = path.join(HERE, 'index.js');
export const CHAT_MODULE = path.resolve(HERE, '../chat/index.js');
const BASE = process.env.HUNT_TEST_TMP || '/tmp/claude-1003/hs';

let spotsCache = null;
export function spots() { return spotsCache || (spotsCache = buildSpots({ campus: campus() })); }

export function tmpDir(t) {
  mkdirSync(BASE, { recursive: true, mode: 0o700 });
  const d = mkdtempSync(path.join(BASE, 'test-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

/** a clock the hunt reads (hub and chat keep the real one) */
export function fakeClock(start = Date.now()) {
  const c = { t: start, now: () => c.t, add(ms) { c.t += ms; return c.t; } };
  return c;
}

/** server with chat (sign-in only) and the hunt. opts: {season, clock, env, huntOpts} */
export async function huntServer(t, { season = null, clock = null, env = {}, huntOpts = {}, cfg = {} } = {}) {
  const dataDir = tmpDir(t);
  const e = { DATA_DIR: dataDir, AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', CHAT_SETTINGS_POLL_MS: '200', AMBIENT_CHAT: '0', ...env };
  const srv = await startServer(t, { env: e, maxPerIp: 50, ...cfg }, {
    chatModule: CHAT_MODULE, huntModule: HUNT_MODULE,
    huntOpts: { spots: spots(), season, timers: false, afterJumpMs: 0, pendingMs: 150, ...(clock ? { now: clock.now } : {}), ...huntOpts },
  });
  srv.dataDir = dataDir;
  return srv;
}

/** a connected client after welcome. opts: {bag, auth, look} */
export async function player(srv, { bag, auth, look = LOOK } = {}) {
  const c = client(srv, { hello: false });
  await c.open;
  c.send({ t: 'hello', v: 1, look, ...(bag ? { bag } : {}), ...(auth ? { auth } : {}) });
  c.w = await c.type('welcome');
  c.seq = 0;
  c.state = (x, y, z, mode = 0) => c.send({ t: 's', p: [x, y, z, 0, 0, mode | 4], seq: ++c.seq });
  // the finds this client knows now: Map k -> find
  c.finds = () => {
    const m = new Map();
    for (const f of c.frames) {
      if (f.t !== 'finds') continue;
      for (const k of f.del) m.delete(k);
      for (const a of f.add) m.set(a.k, a);
    }
    for (const f of c.frames) if (f.t === 'got') m.delete(f.k);
    return m;
  };
  c.findAt = (s) => [...c.finds().values()].find((f) => Math.abs(f.x - s.x) < 0.11 && Math.abs(f.z - s.z) < 0.11) || null;
  // the find at s, waiting up to ms for it (finds arrive only once the travel rule is met: under load, a little later)
  c.findWait = async (s, ms = 1500) => {
    const until = Date.now() + ms;
    while (!c.findAt(s) && Date.now() < until) await sleep(20);
    return c.findAt(s);
  };
  c.count = (pred) => c.frames.filter(pred).length;
  c.nextAfter = (n, pred, ms = 2000) => {
    const start = n;
    return c.next((f) => c.frames.indexOf(f) >= start && pred(f), ms);
  };
  return c;
}

/** sign in through the dev code echo -> session token */
export async function signIn(c, email) {
  const n = c.frames.length;
  c.send({ t: 'auth_start', email });
  const sent = await c.nextAfter(n, (f) => f.t === 'auth' && (f.state === 'code_sent' || f.state === 'error'));
  if (sent.state !== 'code_sent') throw new Error('auth_start: ' + JSON.stringify(sent));
  const m = c.frames.length;
  c.send({ t: 'auth_code', email, code: sent.code });
  const ok = await c.nextAfter(m, (f) => f.t === 'auth' && (f.state === 'signed_in' || f.state === 'error'));
  if (ok.state !== 'signed_in') throw new Error('auth_code: ' + JSON.stringify(ok));
  return ok;
}

/**
 * Walk the client to spot s legally: spawn `from` metres away along a clear line (the first state is accepted
 * anywhere), then steps of `step` metres every `everyMs` (well inside the movement budget).
 */
export async function walkTo(c, s, { from = 24, step = 1.6, everyMs = 100, dir = null } = {}) {
  const C = campus();
  let ax = 1, az = 0;
  const dirs = dir ? [dir] : [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
  for (const [dx, dz] of dirs) {
    const x = s.x + dx * from, z = s.z + dz * from;
    if (!C.inside(x, z) && C.segmentClear(x, z, s.x, s.z, 0.5)) { ax = dx; az = dz; break; }
  }
  const sx = s.x + ax * from, sz = s.z + az * from;
  c.state(sx, C.heightAt(sx, sz), sz);
  await sleep(30);
  const n = Math.ceil(from / step);
  for (let i = 1; i <= n; i++) {
    const f = 1 - i / n;
    const x = s.x + ax * from * f, z = s.z + az * from * f;
    c.state(x, i === n ? s.y : C.heightAt(x, z), z);
    await sleep(everyMs);
  }
  await sleep(40);
  if (c.findWait) await c.findWait(s); // returns at once when it is there; a taken spot just waits out the bound
}

/** a season running now (fix/hunt-flags: while a season is active a failed path check is a foul, as before) */
export const activeSeason = () => ({ id: 's1', start: Date.now() - 3600000, end: Date.now() + 86400000, rule: 'points', text: '' });
/** the flag policy's two sides, for tests that run an attack under both: 'flag' (no season) and 'season' (active) */
export const POLICY_MODES = ['flag', 'season'];
export const modeOpts = (mode) => (mode === 'season' ? { season: activeSeason() } : {});
/** the newest pickup on the server, its stored path parsed, and the finalist report of its holder (guest or account) */
export function lastPick(srv) {
  const st = srv.hub.hunt.store;
  const row = st.db.prepare('SELECT * FROM pickups ORDER BY id DESC LIMIT 1').get();
  if (!row) return null;
  const holder = st.db.prepare('SELECT * FROM holders WHERE id = ?').get(row.holder);
  return { row, path: JSON.parse(row.path || '{}'), report: accountReport(st, holder, {}) };
}
/** the report shows the path of a flagged pickup with the flagged check on it */
export const showsFlaggedPath = (r) => r.lines.some((l) => /^\s+path: .*\[flagged check\]/.test(l));
export { LOOK, sleep };
