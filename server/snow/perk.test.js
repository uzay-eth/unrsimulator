// Owner Infinite Snow Perk (docs/designs/owner-snow-perk.md): the snow_perks table in year.sqlite, the admin tool's
// `snow perk` commands, and the server runtime. A perk holder's carry stays full; every throw, hit, duel and Golem gate
// stays exactly as it is, and guests, simulated players and everyone without the perk see byte-identical frames.
//
//   1. store: the exact table, created once; anything else under snow_* is refused with nothing written
//   2. admin tool: on / off / list (--json), argument checks, live-account check, audit rows, terminal safety,
//      delete-account cleanup, and it never creates year.sqlite or snow_perks
//   3. runtime (real sockets, fake clock, the chat module's seam stood in): join full, throws keep 5, the throw rate
//      limit is the same as anyone's, anti-cheat unchanged, duels, live grant / revoke, sign-in / sign-out, opt-out,
//      spoofed client keys, simulated players and players without the perk unchanged
//   4. end to end with the real chat module, YEAR, ECON and the Golem, exactly server/index.js's order
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';
import { openStore } from '../chat/store.js';
import { openYearStore } from '../year/store.js';
import { run } from '../admin/cli.js';
import { PERK_POLL_MS, attachSnow } from './index.js';
import {
  INFINITE_SNOW_PERK, SNOW_PERK_DDL, SNOW_PERK_SCHEMA_ID, SnowPerkSchemaError, openSnowPerkStore, snowPerkSchemaStatus,
} from './perk-store.js';
import { forgetSnowPerkIfPresent, listSnowPerks, setSnowPerk, snowPerkSchema } from './admin.js';
import { SNOW_LIMITS, SNOW_PILES, THROW_ORIGIN_OFFSET, computeThrowOrigin, evalSnowArc, solveBallisticThrow } from './protocol.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';

const OWNER = 'OwnerPid0001';
const OTHER = 'OtherPid0002';
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none' };
const PILE = SNOW_PILES.find((p) => p.id === 'quad-spawn-edge'); // (136.0, 511.2)
const WAIT_MS = 15_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const snowObjects = (db) => db.prepare("SELECT type, name FROM sqlite_master WHERE name LIKE 'snow\\_%' ESCAPE '\\' ORDER BY name").all().map((r) => `${r.type}:${r.name}`);

function chatStoreWith(accounts = {}) {
  const store = openStore({ file: ':memory:', env: {} });
  for (const [pid, name] of Object.entries(accounts)) store.q.accInsert.run(pid, `h-${pid}`, name, Date.now(), Date.now(), 'ff'.repeat(16));
  return store;
}
function cli(opts, ...args) {
  const out = [];
  const code = run(args, { out: (l) => out.push(String(l)), env: { USER: 'tester' }, ...opts });
  return { code, text: out.join('\n'), lines: out };
}

// ---- 1. the store ------------------------------------------------------------------------------------------------

test('store: snow_perks is created once with the exact DDL; perks set, list, forget; strict pids', () => {
  const ys = openYearStore({ file: ':memory:' });
  try {
    assert.deepEqual(snowObjects(ys.db), [], 'YEAR alone has no snow_* object');
    assert.equal(snowPerkSchemaStatus(ys.db).state, 'none');
    const ps = openSnowPerkStore({ yearStore: ys, now: () => 1234 });
    assert.equal(ps.schemaId, SNOW_PERK_SCHEMA_ID);
    assert.equal(SNOW_PERK_SCHEMA_ID, 'snow-perk-1');
    assert.equal(INFINITE_SNOW_PERK, 'infinite_snow');
    assert.deepEqual(snowObjects(ys.db), ['table:snow_perks']);
    assert.equal(ys.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'snow_perks'").get().sql,
      "CREATE TABLE snow_perks (pid TEXT NOT NULL, perk TEXT NOT NULL CHECK (perk IN ('infinite_snow')), granted_at INTEGER NOT NULL, granted_by TEXT NOT NULL, PRIMARY KEY (pid, perk)) WITHOUT ROWID");
    assert.equal(snowPerkSchemaStatus(ys.db).state, 'ok');
    // a second open writes nothing new
    const ps2 = openSnowPerkStore({ yearStore: ys });
    assert.deepEqual(snowObjects(ys.db), ['table:snow_perks']);

    assert.equal(ps.hasPerk(OWNER), false);
    assert.deepEqual(ps.setPerk(OWNER, true, { by: 'tester' }), { ok: true, changed: true });
    assert.deepEqual(ps.setPerk(OWNER, true, { by: 'again', at: 9999 }), { ok: true, changed: false }, 'a grant already there keeps its row');
    assert.equal(ps2.hasPerk(OWNER), true);
    assert.deepEqual(ps.listPerks(), [{ pid: OWNER, perk: 'infinite_snow', grantedAt: 1234, grantedBy: 'tester' }]);
    assert.deepEqual([...ps.allInfinitePids()], [OWNER]);
    for (const bad of ['short', 'has space 12', 'x'.repeat(13), null, 42, '../../etc/pw']) {
      assert.deepEqual(ps.setPerk(bad, true), { ok: false, code: 'bad_args' });
      assert.equal(ps.hasPerk(bad), false);
      assert.equal(ps.forget(bad), 0);
    }
    assert.throws(() => ys.db.prepare("INSERT INTO snow_perks VALUES (?, 'other_perk', 1, 'x')").run(OTHER), /CHECK/);
    assert.equal(ps.forget(OWNER), 1);
    assert.equal(ps.forget(OWNER), 0);
    assert.equal(ps.hasPerk(OWNER), false);
    assert.deepEqual(ps.setPerk(OWNER, false), { ok: true, changed: false });
  } finally { ys.close(); }
});

test('store: anything else under snow_* is refused (SnowPerkSchemaError) with nothing written', () => {
  const cases = [
    ['an extra table', (db) => { db.exec(SNOW_PERK_DDL); db.exec('CREATE TABLE snow_extra (k TEXT)'); }],
    ['an index on it', (db) => { db.exec(SNOW_PERK_DDL); db.exec('CREATE INDEX snow_perks_by_time ON snow_perks (granted_at)'); }],
    ['a different DDL', (db) => { db.exec('CREATE TABLE snow_perks (pid TEXT NOT NULL, perk TEXT NOT NULL, granted_at INTEGER NOT NULL, granted_by TEXT NOT NULL, PRIMARY KEY (pid, perk)) WITHOUT ROWID'); }],
    ['only a stranger', (db) => { db.exec('CREATE TABLE snow_settings (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID'); }],
  ];
  for (const [what, make] of cases) {
    const ys = openYearStore({ file: ':memory:' });
    try {
      make(ys.db);
      const before = ys.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all();
      assert.equal(snowPerkSchemaStatus(ys.db).state, 'other', what);
      assert.throws(() => openSnowPerkStore({ yearStore: ys }), SnowPerkSchemaError, what);
      assert.deepEqual(ys.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all(), before, `${what}: nothing written`);
      // the admin helpers refuse too, writing nothing
      assert.equal(snowPerkSchema(ys.db).state, 'other');
      assert.equal(setSnowPerk(ys, OWNER, true).code, 'schema');
      assert.equal(listSnowPerks(ys).code, 'schema');
      assert.equal(forgetSnowPerkIfPresent(ys, OWNER).code, 'schema');
      assert.deepEqual(ys.db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all(), before);
    } finally { ys.close(); }
  }
  // the admin helpers never create the table
  const ys = openYearStore({ file: ':memory:' });
  try {
    assert.deepEqual(setSnowPerk(ys, OWNER, true), { ok: false, code: 'no_tables' });
    assert.deepEqual(listSnowPerks(ys), { ok: false, code: 'no_tables' });
    assert.deepEqual(forgetSnowPerkIfPresent(ys, OWNER), { ok: true, removed: 0, present: false });
    assert.deepEqual(setSnowPerk(ys, 'bad', true), { ok: false, code: 'bad_args' });
    assert.deepEqual(snowObjects(ys.db), []);
  } finally { ys.close(); }
});

// ---- 2. the admin tool -------------------------------------------------------------------------------------------

test('admin: snow perk on / off / list / list --json, idempotent, audit rows, help', () => {
  const store = chatStoreWith({ [OWNER]: 'Silver Owl 7', [OTHER]: 'Quiet Heron 42' });
  const ys = openYearStore({ file: ':memory:' });
  try {
    openSnowPerkStore({ yearStore: ys }); // the server created it
    const o = { store, yearStore: ys };
    assert.match(cli(o, 'help').text, /snow perk <pid> on[\s\S]*snow perk <pid> off[\s\S]*snow perk list \[--json\]/);
    assert.deepEqual([cli(o, 'snow', 'perk', 'list').code, cli(o, 'snow', 'perk', 'list').text], [0, 'no snow perks granted']);
    assert.equal(cli(o, 'snow', 'perk', 'list', '--json').text, '[]');

    let r = cli(o, 'snow', 'perk', OWNER, 'on');
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /snow perk on for OwnerPid0001: unlimited snowballs \(the running server applies it within 2 s\)/);
    r = cli(o, 'snow', 'perk', OWNER, 'on');
    assert.equal(r.code, 0);
    assert.match(r.text, /snow perk already on for OwnerPid0001/);
    assert.equal(Number(ys.db.prepare('SELECT COUNT(*) AS n FROM snow_perks').get().n), 1, 'one row, however often granted');

    r = cli(o, 'snow', 'perk', 'list');
    assert.equal(r.code, 0);
    assert.match(r.text, /^OwnerPid0001 infinite_snow Silver Owl 7 granted \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z by tester$/);
    const js = JSON.parse(cli(o, 'snow', 'perk', 'list', '--json').text);
    assert.equal(js.length, 1);
    assert.deepEqual({ ...js[0], grantedAt: typeof js[0].grantedAt }, { pid: OWNER, perk: 'infinite_snow', name: 'Silver Owl 7', account: 'live', grantedAt: 'number', grantedBy: 'tester' });

    r = cli(o, 'snow', 'perk', OWNER, 'off');
    assert.equal(r.code, 0);
    assert.match(r.text, /snow perk off for OwnerPid0001: row removed/);
    r = cli(o, 'snow', 'perk', OWNER, 'off');
    assert.equal(r.code, 0);
    assert.match(r.text, /snow perk was not on for OwnerPid0001: no row removed/);
    assert.equal(cli(o, 'snow', 'perk', 'list').text, 'no snow perks granted');

    const audit = store.db.prepare("SELECT actor, action, detail FROM audit WHERE action LIKE 'snow_perk_%' ORDER BY id").all()
      .map((a) => `${a.actor}:${a.action}:${a.detail}`);
    assert.deepEqual(audit, [
      `tester:snow_perk_on:{"pid":"${OWNER}","changed":true}`,
      `tester:snow_perk_on:{"pid":"${OWNER}","changed":false}`,
      `tester:snow_perk_off:{"pid":"${OWNER}","changed":true}`,
      `tester:snow_perk_off:{"pid":"${OWNER}","changed":false}`,
    ]);
  } finally { ys.close(); store.close(); }
});

test('admin: bad arguments, bad pids and unknown or deleted accounts are refused with exit 2 and nothing written', () => {
  const store = chatStoreWith({ [OWNER]: 'Silver Owl 7', [OTHER]: 'Quiet Heron 42' });
  const ys = openYearStore({ file: ':memory:' });
  try {
    openSnowPerkStore({ yearStore: ys });
    const o = { store, yearStore: ys };
    const refused = [
      ['snow'], ['snow', 'perks'], ['snow', 'perk'], ['snow', 'perk', OWNER], ['snow', 'perk', OWNER, 'maybe'],
      ['snow', 'perk', OWNER, 'on', 'extra'], ['snow', 'perk', OWNER, 'ON'], ['snow', 'perk', 'not-a-pid', 'on'],
      ['snow', 'perk', 'x'.repeat(13), 'on'], ['snow', 'perk', 'list', 'extra'], ['snow', 'perk', 'list', '--json', '--json'],
      ['snow', 'perk', 'list', '--csv'], ['snow', 'perk', 'on', OWNER], ['snow', 'perk', '--json', 'list'],
      ['snow', 'perk', 'NobodyPid999', 'on'], // no such account
    ];
    for (const args of refused) {
      const r = cli(o, ...args);
      assert.equal(r.code, 2, `${args.join(' ')} -> ${r.text}`);
      assert.match(r.text, /^error: /m);
    }
    assert.match(cli(o, 'snow', 'perk', 'NobodyPid999', 'on').text, /no live account NobodyPid999; nothing written/);
    // a deleted account cannot be granted; its stale row can still be taken back
    ys.db.prepare("INSERT INTO snow_perks VALUES (?, 'infinite_snow', 5, 'earlier')").run(OTHER);
    assert.ok(store.deleteAccount(OTHER, 'tester'));
    assert.equal(store.accountStatus(OTHER), 'gone');
    assert.equal(cli(o, 'snow', 'perk', OTHER, 'on').code, 2);
    assert.match(cli(o, 'snow', 'perk', 'list').text, /OtherPid0002 infinite_snow \(no account\) granted/);
    const off = cli(o, 'snow', 'perk', OTHER, 'off');
    assert.equal(off.code, 0, off.text);
    assert.match(off.text, /row removed/);
    assert.equal(cli(o, 'snow', 'perk', 'NobodyPid999', 'off').code, 0, 'off on an unknown pid is allowed (nothing to remove)');
    assert.equal(Number(ys.db.prepare('SELECT COUNT(*) AS n FROM snow_perks').get().n), 0);
    const actions = store.db.prepare("SELECT action FROM audit WHERE action LIKE 'snow_perk_%'").all().map((a) => a.action);
    assert.deepEqual(actions, ['snow_perk_off', 'snow_perk_off'], 'refused commands leave no audit row');
  } finally { ys.close(); store.close(); }
});

test('admin: names and actors with terminal escapes print safely (text and --json)', () => {
  const evilName = 'Evil\x1b]0;pwned\x07Name\u202E';
  const store = chatStoreWith({ [OWNER]: evilName });
  const ys = openYearStore({ file: ':memory:' });
  try {
    openSnowPerkStore({ yearStore: ys });
    const o = { store, yearStore: ys, env: { USER: 'ops\x1b[2J\x1b[31m' } };
    assert.equal(cli(o, 'snow', 'perk', OWNER, 'on').code, 0);
    for (const args of [['snow', 'perk', 'list'], ['snow', 'perk', 'list', '--json']]) {
      const { code, text } = cli(o, ...args);
      assert.equal(code, 0);
      assert.ok(!/[\x1b\x07\u202E]/.test(text), `${args.join(' ')} output is clean: ${JSON.stringify(text)}`);
      assert.match(text, /Evil\?\]0;pwned\?Name\?/);
      assert.match(text, /ops\?\[2J\?\[31m/);
    }
  } finally { ys.close(); store.close(); }
});

test('admin: never creates year.sqlite or snow_perks; refuses an unreleased snow_* schema', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-perk-cli-'));
  try {
    const env = { DATA_DIR: dir, USER: 'tester' };
    // no year.sqlite: exit 2, and it is not created
    for (const args of [['snow', 'perk', 'list'], ['snow', 'perk', OWNER, 'on'], ['snow', 'perk', OWNER, 'off']]) {
      const r = cli({ env }, ...args);
      assert.equal(r.code, 2, r.text);
      assert.match(r.text, /no year\.sqlite here/);
      assert.equal(fs.existsSync(path.join(dir, 'year.sqlite')), false, 'year.sqlite not created');
    }
    // year.sqlite without snow_perks: exit 2, the table is not created
    openYearStore({ env }).close();
    for (const args of [['snow', 'perk', 'list'], ['snow', 'perk', OWNER, 'off']]) {
      const r = cli({ env }, ...args);
      assert.equal(r.code, 2, r.text);
      assert.match(r.text, /no snow_perks table in year\.sqlite/);
    }
    let ys = openYearStore({ env });
    assert.deepEqual(snowObjects(ys.db), [], 'snow_perks not created by the admin tool');
    // an unreleased schema: refused, untouched
    ys.db.exec('CREATE TABLE snow_extra (k TEXT)');
    ys.close();
    const r = cli({ env }, 'snow', 'perk', 'list');
    assert.equal(r.code, 2);
    assert.match(r.text, /not the snow-perk-1 schema \(table:snow_extra\); nothing written/);
    ys = openYearStore({ env });
    assert.deepEqual(snowObjects(ys.db), ['table:snow_extra']);
    ys.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('admin: delete-account removes the account\'s perk row (and never creates the table)', () => {
  const store = chatStoreWith({ [OWNER]: 'Silver Owl 7', [OTHER]: 'Quiet Heron 42' });
  const ys = openYearStore({ file: ':memory:' });
  const bare = openYearStore({ file: ':memory:' });
  try {
    openSnowPerkStore({ yearStore: ys });
    const o = { store, yearStore: ys };
    assert.equal(cli(o, 'snow', 'perk', OWNER, 'on').code, 0);
    assert.equal(cli(o, 'snow', 'perk', OTHER, 'on').code, 0);
    const r = cli(o, 'delete-account', OWNER, '--yes');
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /deleted OwnerPid0001: .*; snow perk: removed 1;/);
    assert.deepEqual(ys.db.prepare('SELECT pid FROM snow_perks').all().map((x) => x.pid), [OTHER], 'only the deleted account\'s row went');
    // a year.sqlite without snow_perks: delete-account works and creates nothing
    const r2 = cli({ store, yearStore: bare }, 'delete-account', OTHER, '--yes');
    assert.equal(r2.code, 0, r2.text);
    assert.doesNotMatch(r2.text, /snow perk/);
    assert.deepEqual(snowObjects(bare.db), []);
  } finally { bare.close(); ys.close(); store.close(); }
});

// ---- 3. the runtime --------------------------------------------------------------------------------------------

// A presence server on a fake clock with snow attached the way server/index.js does, a YEAR store (in memory) for
// snow_perks, and the chat module's seam stood in: conn.account = { id, pid, displayName } and
// hub.chat.onEvent('auth' | 'sign_out', { conn }) (server/chat/index.js attach / detach).
const liveClients = new Set();
async function startPerkServer({ snowOpts = {}, yearStore, chatStore } = {}) {
  let clock = 1_000_000; // January: the snow season
  const cfg = loadConfig({ PORT: '0', QUIET: '1', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, { chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock });
  clearInterval(srv.hub._tickTimer);
  const hub = srv.hub;
  const logs = [];
  hub.log = (ev, data) => { logs.push([ev, data]); };
  const chatHooks = [];
  const emit = (ev, data) => { for (const fn of [...chatHooks]) fn(ev, data); };
  const joinAs = [];
  // the chat module's place on the hub: onHello resumes a session (conn.account set before welcome), onEvent tells
  // other modules of sign-ins and sign-outs; no message types of its own here
  hub.attachChat({
    handles: [],
    features: () => ({ chat: false, pm: false, stream: false, auth: false }),
    onHello(conn) { const pid = joinAs.shift(); if (pid) conn.account = { id: pid, pid, displayName: pid }; return null; },
    onEvent(fn) { chatHooks.push(fn); return () => { const i = chatHooks.indexOf(fn); if (i >= 0) chatHooks.splice(i, 1); }; },
  });
  const ys = yearStore || openYearStore({ file: ':memory:', now: () => clock });
  const cs = chatStore || chatStoreWith({ [OWNER]: 'Silver Owl 7', [OTHER]: 'Quiet Heron 42' });
  let snow;
  try { snow = attachSnow(hub, { SNOW_ENABLED: '1' }, { now: () => clock, seasonActive: true, yearStore: ys, ...snowOpts }); } catch (e) { await srv.stop(); throw e; }
  const fresh = () => { for (const c of hub.conns.values()) c.lastMsgAt = clock; };
  const env = {
    srv, hub, snow, ys, cs, logs, chatHooks,
    now: () => clock,
    advance(ms) { clock += ms; fresh(); },
    tick() { hub.tickOnce(); },
    conn(c) { return hub.conns.get(c.id); },
    admin(...args) { return cli({ store: cs, yearStore: ys }, ...args); },
    signIn(c, pid) { const conn = env.conn(c); conn.account = { id: pid, pid, displayName: pid }; emit('auth', { conn, pid, unr: false, created: 1 }); },
    signOut(c) { const conn = env.conn(c); conn.account = null; emit('sign_out', { conn }); },
    async join(x, z, { as = null, optIn = true } = {}) {
      joinAs.push(as);
      const c = await connect(srv.url);
      c.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 });
      c.id = (await c.waitFor((m) => m.t === 'welcome')).id;
      c.send({ t: 's', p: [x, 18, z, 0, 0, 0x04], seq: 1 });
      await flush(hub);
      if (optIn) {
        c.send({ t: 'snow_opt', on: true, seq: 1 });
        await c.waitFor((m) => m.t === 'snow_opt' && m.id === c.id && m.on === true);
        await flush(hub);
      }
      hub.tickOnce();
      return c;
    },
    async close() {
      for (const c of [...liveClients]) await c.close();
      snow.close();
      await srv.stop();
      if (!yearStore) ys.close();
      if (!chatStore) cs.close();
    },
  };
  return env;
}
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const msgs = [], waiters = [];
    ws.on('message', (data, bin) => {
      if (bin) return;
      const m = JSON.parse(data.toString('utf8'));
      msgs.push(m);
      for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].pred(m)) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(m); }
    });
    ws.on('error', reject);
    ws.on('open', () => {
      const c = {
        msgs, id: null, sentBytes: 0,
        send(o) { const s = JSON.stringify(o); c.sentBytes += Buffer.byteLength(s); ws.send(s); },
        // `from`: only messages from that index of `msgs` on count
        waitFor(pred, ms = WAIT_MS, from = 0) {
          const have = msgs.slice(from).find(pred);
          if (have) return Promise.resolve(have);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('timeout waiting for a message; got ' + JSON.stringify(msgs.slice(-8)))), ms);
            waiters.push({ pred: (m) => msgs.indexOf(m) >= from && pred(m), resolve: res, timer });
          });
        },
        since(n, pred = () => true) { return msgs.slice(n).filter(pred); },
        async close() { if (ws.readyState === WebSocket.OPEN) ws.close(); liveClients.delete(c); await sleep(20); },
      };
      liveClients.add(c);
      resolve(c);
    });
  });
}
// Wait until the server has taken in every byte the clients sent, then let its answers arrive.
async function flush(hub) {
  const end = Date.now() + WAIT_MS;
  for (;;) {
    const behind = [...liveClients].filter((c) => {
      const conn = c.id ? hub.conns.get(c.id) : null;
      return conn && !conn.closing && !conn.closed && conn.bytesIn < c.sentBytes;
    });
    if (!behind.length) break;
    if (Date.now() > end) throw new Error('flush: the server has not taken in what the clients sent');
    await sleep(5);
  }
  await sleep(30);
}
const carryFrames = (c, from = 0) => c.since(from, (m) => m.t === 'snow_carry');
function aimFrom(env, c, { dx = 12, dz = 0, speed = 16, at = null } = {}) {
  const a = env.conn(c);
  const origin = [a.pos.x, a.pos.y + THROW_ORIGIN_OFFSET.height, a.pos.z];
  const aim = at ? [at.pos.x, at.pos.y + 1.1, at.pos.z] : [a.pos.x + dx, a.pos.y, a.pos.z + dz];
  return { origin, vel: solveBallisticThrow(origin, aim, speed), aim };
}
// One throw; -> { accepted, rateDropped, frames } (frames: what came back to the thrower)
async function throwOnce(env, c, seq, { o = null, v = null, extra = {} } = {}) {
  const { origin, vel } = aimFrom(env, c);
  const acc0 = env.snow.stats.throwsAccepted, rd0 = env.hub.stats.rateDrops, n0 = c.msgs.length;
  c.send({ t: 'snow_throw', s: seq, o: o || origin, v: v || vel, ...extra });
  await flush(env.hub);
  return { accepted: env.snow.stats.throwsAccepted - acc0, rateDropped: env.hub.stats.rateDrops - rd0, frames: c.since(n0) };
}
async function scoopOne(env, c) {
  const conn = env.conn(c);
  const was = { x: conn.pos.x, z: conn.pos.z };
  conn.pos.x = PILE.x; conn.pos.z = PILE.z;
  const before = env.snow.getCarry(c.id);
  const n0 = c.msgs.length;
  c.send({ t: 'snow_gather', op: 'start', pid: PILE.id });
  await flush(env.hub);
  env.advance(SNOW_LIMITS.gatherDurationMs);
  c.send({ t: 'snow_gather', op: 'done', pid: PILE.id });
  await c.waitFor((m) => m.t === 'snow_carry' && m.gather === true && m.n === before + 1, WAIT_MS, n0);
  conn.pos.x = was.x; conn.pos.z = was.z;
  env.advance(1200);
}

test('runtime: a perk holder joins full (snow_cfg carry 5, inf true) and 12 throws keep the carry at 5', async () => {
  const env = await startPerkServer();
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    const owner = await env.join(140, 507, { as: OWNER });
    const cfg = owner.msgs.find((m) => m.t === 'snow_cfg');
    assert.equal(cfg.carry, 5);
    assert.equal(cfg.inf, true);
    assert.equal(cfg.maxCarry, 5);
    // opting in answers with the full carry
    assert.deepEqual(owner.msgs.find((m) => m.t === 'snow_carry'), { t: 'snow_carry', n: 5, inf: true });
    assert.equal(env.snow.isInfinite(owner.id), true);
    for (let s = 1; s <= 12; s++) {
      const r = await throwOnce(env, owner, s);
      assert.equal(r.accepted, 1, `throw ${s} accepted`);
      assert.deepEqual(r.frames.filter((m) => m.t === 'snow_carry'), [{ t: 'snow_carry', n: 5, inf: true }], `throw ${s}: carry stays 5`);
      assert.equal(env.snow.getCarry(owner.id), 5);
      env.advance(SNOW_LIMITS.cooldownMs + 100); // a human pace: the rate limits never bite
    }
    // scooping at a pile: nothing to take (the carry is full), the answer still says inf
    const conn = env.conn(owner);
    conn.pos.x = PILE.x; conn.pos.z = PILE.z;
    const n0 = owner.msgs.length;
    owner.send({ t: 'snow_gather', op: 'start', pid: PILE.id });
    await flush(env.hub);
    assert.deepEqual(carryFrames(owner, n0), [{ t: 'snow_carry', n: 5, inf: true }]);
    assert.equal(env.snow.getPile(PILE.id).stock, PILE.maxStock, 'the pile was not touched');
  } finally { await env.close(); }
});

test('runtime: a perk holder cannot throw faster than anyone else (600 ms cooldown, 1.5/s bucket, burst 2)', async () => {
  const env = await startPerkServer();
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    const owner = await env.join(140, 507, { as: OWNER });
    const plain = await env.join(150, 507, { as: OTHER });
    for (let k = 0; k < 5; k++) await scoopOne(env, plain);
    assert.equal(env.snow.getCarry(plain.id), 5);
    assert.equal(env.snow.isInfinite(plain.id), false);

    // the same schedule (ms after a rested start) for both: two inside the cooldown, the rest at its edge
    const schedule = [0, 100, 600, 1200, 1250, 1800];
    const outcome = async (c, seq0) => {
      env.advance(5000); // rested: cooldown over, bucket full
      const res = [];
      let at = 0;
      for (let i = 0; i < schedule.length; i++) {
        env.advance(schedule[i] - at); at = schedule[i];
        const r = await throwOnce(env, c, seq0 + i);
        res.push([r.accepted, r.rateDropped]);
      }
      return res;
    };
    const ownerRes = await outcome(owner, 1);
    const plainRes = await outcome(plain, 1);
    assert.deepEqual(ownerRes, [[1, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 0]]);
    assert.deepEqual(ownerRes, plainRes, 'the perk holder and a player without it are limited identically');
    assert.equal(env.snow.getCarry(owner.id), 5);
    assert.equal(env.snow.getCarry(plain.id), 1, 'four of five spent');

    // a burst of 10 in the same instant: one throw goes, nine are rate drops
    env.advance(5000);
    let acc = 0, drops = 0;
    for (let i = 0; i < 10; i++) { const r = await throwOnce(env, owner, 100 + i); acc += r.accepted; drops += r.rateDropped; }
    assert.deepEqual([acc, drops], [1, 9]);

    // 40 throws every 600 ms (just at the cooldown): the 1.5/s bucket runs dry and drops some, exactly as the
    // server's own Bucket says, and never more than burst + rate x time get through
    env.advance(5000);
    const ref = new Bucket(SNOW_LIMITS.throwRate, SNOW_LIMITS.throwBurst, 0);
    let refLast = -Infinity;
    const want = [], got = [];
    for (let i = 0; i < 40; i++) {
      const t = i * 600;
      const ok = !(t - refLast < SNOW_LIMITS.cooldownMs) && ref.take(t);
      if (ok) refLast = t;
      want.push(ok ? 1 : 0);
      const r = await throwOnce(env, owner, 200 + i);
      got.push(r.accepted);
      assert.equal(r.rateDropped, ok ? 0 : 1);
      env.advance(600);
    }
    assert.deepEqual(got, want);
    const accepted = got.reduce((a, b) => a + b, 0);
    assert.ok(got.includes(0), 'the bucket dropped some');
    assert.ok(accepted <= SNOW_LIMITS.throwBurst + SNOW_LIMITS.throwRate * (39 * 0.6), `${accepted} within burst + rate x time`);
    assert.equal(env.snow.getCarry(owner.id), 5);
  } finally { await env.close(); }
});

test('runtime: origin, speed, sequence, opt-out, broom and hit validation are unchanged for a perk holder', async () => {
  const env = await startPerkServer();
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    const owner = await env.join(140, 507, { as: OWNER });
    const target = await env.join(150, 507);
    const { origin, vel } = aimFrom(env, owner);
    const step = () => env.advance(SNOW_LIMITS.cooldownMs + 1000);

    // an origin far from where the server has the thrower, an impossible speed, a non-monotonic sequence
    const far = [origin[0] + SNOW_LIMITS.originSlackH + 1, origin[1], origin[2]];
    assert.equal((await throwOnce(env, owner, 1, { o: far })).accepted, 0, 'origin too far');
    step();
    const high = [origin[0], origin[1] + SNOW_LIMITS.originSlackV + 1, origin[2]];
    assert.equal((await throwOnce(env, owner, 1, { o: high })).accepted, 0, 'origin too high');
    step();
    const tooFast = vel.map((x) => x * (SNOW_LIMITS.maxSpeed * 2 / Math.hypot(...vel)));
    assert.equal((await throwOnce(env, owner, 1, { v: tooFast })).accepted, 0, 'too fast');
    step();
    assert.equal((await throwOnce(env, owner, 5)).accepted, 1);
    step();
    assert.equal((await throwOnce(env, owner, 5)).accepted, 0, 'same sequence again');
    step();
    assert.equal((await throwOnce(env, owner, 3)).accepted, 0, 'older sequence');
    step();
    // on a broom: no throw
    env.conn(owner).meta = { ...(env.conn(owner).meta || {}), broom: true };
    assert.equal((await throwOnce(env, owner, 6)).accepted, 0, 'riding a broom');
    env.conn(owner).meta.broom = false;
    step();
    assert.equal(env.snow.getCarry(owner.id), 5);

    // hits: a good one counts; a reused throw, a point off the arc, a self-hit, a target that opted out do not
    const tconn = env.conn(target);
    const hitAt = async (seq, { p = null, tid = target.id, flightAdj = 0 } = {}) => {
      const a = aimFrom(env, owner, { at: tconn });
      const r = await throwOnce(env, owner, seq, { o: a.origin, v: a.vel });
      assert.equal(r.accepted, 1, `hit throw ${seq} accepted`);
      const flightS = Math.hypot(a.aim[0] - a.origin[0], a.aim[2] - a.origin[2]) / Math.hypot(a.vel[0], a.vel[2]);
      env.advance(Math.round(flightS * 1000) + flightAdj);
      const h0 = env.snow.stats.hitsAccepted;
      owner.send({ t: 'snow_hit', tid, s: seq, p: p || evalSnowArc(a.origin, a.vel, flightS) });
      await flush(env.hub);
      const got = env.snow.stats.hitsAccepted - h0;
      step();
      return { got, a, flightS };
    };
    const good = await hitAt(10);
    assert.equal(good.got, 1, 'a real hit counts');
    owner.send({ t: 'snow_hit', tid: target.id, s: 10, p: evalSnowArc(good.a.origin, good.a.vel, good.flightS) });
    await flush(env.hub);
    assert.equal(env.snow.stats.hitsAccepted, 1, 'the same throw cannot hit twice');
    assert.equal((await hitAt(11, { p: [tconn.pos.x + 9, tconn.pos.y + 1, tconn.pos.z + 9] })).got, 0, 'off the arc');
    assert.equal((await hitAt(12, { tid: owner.id })).got, 0, 'self');
    assert.equal((await hitAt(13, { tid: 999_999 })).got, 0, 'nobody');
    target.send({ t: 'snow_opt', on: false, seq: 2 });
    await flush(env.hub);
    assert.equal((await hitAt(14)).got, 0, 'a target that opted out');
    assert.equal(env.snow.getCarry(owner.id), 5);
    assert.equal(env.snow.stats.hitsAccepted, 1);
  } finally { await env.close(); }
});

test('runtime: the Golem\'s throw path (consumeThrowForGolem) is the same once-only gate for a perk holder', async () => {
  const env = await startPerkServer();
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    const owner = await env.join(140, 507, { as: OWNER });
    const out = {};
    assert.equal(env.snow.consumeThrowForGolem(owner.id, 1, env.now(), out), null, 'no throw yet');
    assert.equal(out.code, 'no_throw');
    const { origin, vel } = aimFrom(env, owner);
    assert.equal((await throwOnce(env, owner, 1)).accepted, 1);
    const th = env.snow.consumeThrowForGolem(owner.id, 1, env.now(), out);
    assert.deepEqual(th.o, origin);
    assert.deepEqual(th.v, vel);
    assert.equal(env.snow.consumeThrowForGolem(owner.id, 1, env.now(), out), null, 'used once');
    assert.equal(out.code, 'no_throw');
    // the hit-claim bucket (rate 2/s, burst 3) applies as to anyone
    const r0 = env.hub.stats.rateDrops;
    for (let i = 0; i < 3; i++) env.snow.consumeThrowForGolem(owner.id, 50 + i, env.now(), out);
    assert.equal(env.snow.consumeThrowForGolem(owner.id, 60, env.now(), out), null);
    assert.equal(out.code, 'rate');
    assert.ok(env.hub.stats.rateDrops > r0);
    // opted out: refused
    env.advance(5000);
    owner.send({ t: 'snow_opt', on: false, seq: 2 });
    await flush(env.hub);
    assert.equal(env.snow.consumeThrowForGolem(owner.id, 2, env.now(), out), null);
    assert.equal(out.code, 'opt_out');
  } finally { await env.close(); }
});

test('runtime: duels keep the perk holder at 5; the opponent starts at 3 and reads integer 5, no inf on snow_duel', async () => {
  const env = await startPerkServer();
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    const owner = await env.join(140, 507, { as: OWNER });
    const plain = await env.join(150, 507, { as: OTHER });
    const o0 = owner.msgs.length, p0 = plain.msgs.length;
    // the MMO invite path (server/mmo asks for snowballs: 3)
    assert.equal(env.snow.startDuel(owner.id, plain.id, { snowballs: 3, firstTo: 3, seconds: 60, countdownMs: 0 }), true);
    await flush(env.hub);
    assert.equal(env.snow.getCarry(owner.id), 5);
    assert.equal(env.snow.getCarry(plain.id), 3);
    assert.deepEqual(carryFrames(owner, o0), [{ t: 'snow_carry', n: 5, inf: true }]);
    assert.deepEqual(carryFrames(plain, p0), [{ t: 'snow_carry', n: 3 }], 'the opponent\'s own frame is as before');
    const oStart = owner.since(o0, (m) => m.t === 'snow_duel' && m.ev === 'start')[0];
    const pStart = plain.since(p0, (m) => m.t === 'snow_duel' && m.ev === 'start')[0];
    assert.equal(oStart.n, 5);
    assert.equal(pStart.n, 3);
    assert.deepEqual(plain.since(p0, (m) => m.t === 'snow_duel' && m.ev === 'carry'), [{ t: 'snow_duel', opp: owner.id, me: 0, them: 0, ev: 'carry', n: 5 }]);
    assert.deepEqual(owner.since(o0, (m) => m.t === 'snow_duel' && m.ev === 'carry'), [{ t: 'snow_duel', opp: plain.id, me: 0, them: 0, ev: 'carry', n: 3 }]);
    // the owner throws: the opponent reads 5 again
    const p1 = plain.msgs.length;
    assert.equal((await throwOnce(env, owner, 1)).accepted, 1);
    assert.deepEqual(plain.since(p1, (m) => m.t === 'snow_duel' && m.ev === 'carry').map((m) => m.n), [5]);
    for (const c of [owner, plain]) for (const m of c.msgs) if (m.t === 'snow_duel') assert.equal('inf' in m, false, 'no inf on snow_duel');
    env.snow.endDuel(owner.id, plain.id, 'quit', owner.id);

    // a duel with a campus character (solo): the perk holder keeps 5
    env.advance(SNOW_LIMITS.soloDuelCooldownMs + 1000);
    const s0 = owner.msgs.length;
    owner.send({ t: 'snow_duel', op: 'solo' });
    const ans = await owner.waitFor((m) => m.t === 'snow_carry' && m.duel === true, WAIT_MS, s0);
    assert.deepEqual(ans, { t: 'snow_carry', n: 5, duel: true, inf: true });
    // and a player without the perk still gets 3
    env.advance(SNOW_LIMITS.soloDuelCooldownMs + 1000);
    for (let s = 2; s <= 4; s++) { await throwOnce(env, plain, s); env.advance(SNOW_LIMITS.cooldownMs + 1000); }
    const q0 = plain.msgs.length;
    plain.send({ t: 'snow_duel', op: 'solo' });
    assert.deepEqual(await plain.waitFor((m) => m.t === 'snow_carry' && m.duel === true, WAIT_MS, q0), { t: 'snow_carry', n: 3, duel: true });
  } finally { await env.close(); }
});

test('runtime: a simulated duelist and an ambient player never get the perk; their frames and carry are unchanged', async () => {
  const env = await startPerkServer({ snowOpts: { botOptInShare: 1, botInitiateP: 0, botDuelThrowRange: [400, 400], botDuelScatterM: 0 } });
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    const owner = await env.join(140, 507, { as: OWNER });
    const bot = env.hub.addAmbient({ look: LOOK, x: 148, y: 18, z: 507 });
    bot.account = { id: OWNER, pid: OWNER, displayName: OWNER }; // even with an account-like field
    bot.pid = OWNER;
    env.tick();
    env.advance(PERK_POLL_MS); env.tick();
    assert.equal(env.snow.isInfinite(bot.id), false);
    assert.equal(env.snow.startDuel(owner.id, bot.id, { snowballs: 3, firstTo: 9, seconds: 60, countdownMs: 0 }), true);
    await flush(env.hub);
    assert.equal(env.snow.getCarry(bot.id), 3, 'the simulated duelist starts at 3');
    assert.equal(env.snow.getCarry(owner.id), 5);
    const o0 = owner.msgs.length;
    for (let i = 0; i < 40 && env.snow.getCarry(bot.id) === 3; i++) {
      env.advance(100); env.tick(); await sleep(2);
    }
    await flush(env.hub);
    assert.equal(env.snow.getCarry(bot.id), 2, 'its throw spent one');
    const botThrow = owner.since(o0, (m) => m.t === 'snow_throw' && m.id === bot.id)[0];
    assert.ok(botThrow, 'the bot threw');
    assert.deepEqual(Object.keys(botThrow).sort(), ['id', 'o', 's', 't', 'v']);
    assert.deepEqual(owner.since(o0, (m) => m.t === 'snow_duel' && m.ev === 'carry').map((m) => m.n), [2]);
    assert.equal(env.snow.isInfinite(bot.id), false);
  } finally { await env.close(); }
});

test('runtime: guests and players without the perk see exactly the old frames (no inf key) and spend snowballs', async () => {
  const env = await startPerkServer();
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    const guest = await env.join(140, 507);
    const plain = await env.join(150, 507, { as: OTHER });
    for (const c of [guest, plain]) {
      const cfg = c.msgs.find((m) => m.t === 'snow_cfg');
      assert.deepEqual(Object.keys(cfg), ['t', 'on', 'opt', 'carry', 'maxCarry', 'piles', 'lateS'], 'snow_cfg as before');
      assert.equal(cfg.carry, 0);
      await scoopOne(env, c);
      await scoopOne(env, c);
      const r = await throwOnce(env, c, 1);
      assert.equal(r.accepted, 1);
      assert.deepEqual(r.frames.filter((m) => m.t === 'snow_carry'), [{ t: 'snow_carry', n: 1 }]);
      env.advance(PERK_POLL_MS); env.tick();
      await flush(env.hub);
      for (const m of c.msgs) assert.equal('inf' in m, false, `no inf on ${m.t}`);
      assert.equal(env.snow.isInfinite(c.id), false);
    }
  } finally { await env.close(); }
});

test('runtime: live grant and revoke by the admin tool apply within the 2 s poll; opt-out and opt-in', async () => {
  const env = await startPerkServer();
  try {
    const owner = await env.join(140, 507, { as: OWNER });
    assert.equal(owner.msgs.find((m) => m.t === 'snow_cfg').inf, undefined);
    await scoopOne(env, owner);
    env.tick(); // the poll runs now
    const base = env.now();
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    let n0 = owner.msgs.length;
    env.advance(PERK_POLL_MS - 1 - (env.now() - base)); env.tick(); await flush(env.hub);
    assert.deepEqual(carryFrames(owner, n0), [], 'not before the poll');
    env.advance(1); env.tick(); await flush(env.hub);
    assert.deepEqual(carryFrames(owner, n0), [{ t: 'snow_carry', n: 5, inf: true }], 'granted on the poll: carry full');
    assert.equal(env.snow.getCarry(owner.id), 5);
    assert.equal((await throwOnce(env, owner, 1)).accepted, 1);
    assert.equal(env.snow.getCarry(owner.id), 5);
    env.advance(SNOW_LIMITS.cooldownMs + 100);

    // opt out: carry 0, no throws; opt in: full again with inf
    n0 = owner.msgs.length;
    owner.send({ t: 'snow_opt', on: false, seq: 2 });
    await flush(env.hub);
    assert.equal(env.snow.getCarry(owner.id), 0);
    assert.equal((await throwOnce(env, owner, 2)).accepted, 0, 'no throws while opted out');
    env.advance(5000);
    owner.send({ t: 'snow_opt', on: true, seq: 3 });
    await owner.waitFor((m) => m.t === 'snow_carry' && m.n === 5 && m.inf === true, WAIT_MS, n0);
    assert.equal(env.snow.getCarry(owner.id), 5);
    assert.equal((await throwOnce(env, owner, 3)).accepted, 1);
    env.advance(SNOW_LIMITS.cooldownMs + 100);

    // revoke while signed in: the carry stays (5) and now runs down
    assert.equal(env.admin('snow', 'perk', OWNER, 'off').code, 0);
    n0 = owner.msgs.length;
    env.advance(PERK_POLL_MS); env.tick(); await flush(env.hub);
    assert.deepEqual(carryFrames(owner, n0), [{ t: 'snow_carry', n: 5, inf: false }]);
    assert.equal(env.snow.isInfinite(owner.id), false);
    const r = await throwOnce(env, owner, 4);
    assert.deepEqual(r.frames.filter((m) => m.t === 'snow_carry'), [{ t: 'snow_carry', n: 4 }], 'finite again, frames as before');
    assert.equal(env.snow.getCarry(owner.id), 4);
  } finally { await env.close(); }
});

test('runtime: sign-in grants at once; sign-out (or another account) empties the carry with inf false', async () => {
  const env = await startPerkServer();
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    const c = await env.join(140, 507); // a guest
    await scoopOne(env, c);
    assert.equal(env.snow.getCarry(c.id), 1);
    let n0 = c.msgs.length;
    env.signIn(c, OWNER);
    await flush(env.hub);
    assert.deepEqual(carryFrames(c, n0), [{ t: 'snow_carry', n: 5, inf: true }], 'the auth event grants at once');
    assert.equal(env.snow.getCarry(c.id), 5);

    n0 = c.msgs.length;
    env.signOut(c);
    await flush(env.hub);
    assert.deepEqual(carryFrames(c, n0), [{ t: 'snow_carry', n: 0, inf: false }], 'a guest never keeps the owner\'s snowballs');
    assert.equal(env.snow.getCarry(c.id), 0);
    assert.equal((await throwOnce(env, c, 1)).accepted, 0);

    // the same without the chat events: the tick sees conn.account change
    env.advance(5000);
    n0 = c.msgs.length;
    env.conn(c).account = { id: OWNER, pid: OWNER, displayName: OWNER };
    env.tick(); await flush(env.hub);
    assert.deepEqual(carryFrames(c, n0), [{ t: 'snow_carry', n: 5, inf: true }]);
    n0 = c.msgs.length;
    env.conn(c).account = { id: OTHER, pid: OTHER, displayName: OTHER }; // switched to an account without the perk
    env.tick(); await flush(env.hub);
    assert.deepEqual(carryFrames(c, n0), [{ t: 'snow_carry', n: 0, inf: false }]);
    // a malformed pid is nobody's
    env.conn(c).account = { pid: `${OWNER} ` };
    env.tick(); await flush(env.hub);
    assert.equal(env.snow.isInfinite(c.id), false);

    // in a duel, a sign-out tells the opponent 0
    const d = await env.join(150, 507);
    env.conn(c).account = { id: OWNER, pid: OWNER, displayName: OWNER };
    env.tick(); await flush(env.hub);
    assert.equal(env.snow.startDuel(c.id, d.id, { snowballs: 3, firstTo: 3, seconds: 60, countdownMs: 0 }), true);
    await flush(env.hub);
    const d0 = d.msgs.length;
    env.signOut(c);
    await flush(env.hub);
    assert.deepEqual(d.since(d0, (m) => m.t === 'snow_duel' && m.ev === 'carry').map((m) => m.n), [0]);
  } finally { await env.close(); }
});

test('runtime: client keys cannot claim the perk (inf on snow_opt / snow_throw / snow_gather, unknown types)', async () => {
  const env = await startPerkServer();
  try {
    const c = await env.join(140, 507, { as: OTHER, optIn: false });
    const n0 = c.msgs.length;
    c.send({ t: 'snow_opt', on: true, seq: 1, inf: true });
    await flush(env.hub);
    c.send({ t: 'snow_gather', op: 'start', pid: PILE.id, inf: true });
    c.send({ t: 'snow_inf', on: true });
    c.send({ t: 'snow_perk', perk: 'infinite_snow' });
    c.send({ t: 'snow_cfg', inf: true, carry: 5 });
    c.send({ t: 'snow_carry', n: 5, inf: true });
    await flush(env.hub);
    const r = await throwOnce(env, c, 1, { extra: { inf: true, n: 5 } });
    assert.equal(r.accepted, 0, 'no snowball to throw');
    env.advance(PERK_POLL_MS); env.tick(); await flush(env.hub);
    assert.equal(env.snow.isInfinite(c.id), false);
    assert.equal(env.snow.getCarry(c.id), 0);
    for (const m of c.since(n0)) assert.equal('inf' in m, false, `no inf on ${m.t}`);
    assert.deepEqual(env.ys.db.prepare('SELECT * FROM snow_perks').all(), []);
    assert.ok(env.hub.conns.has(c.id), 'still connected');
  } finally { await env.close(); }
});

test('runtime: a refused snow_* schema turns perks off (snow_perk_off logged) while snow works as before', async () => {
  const ys = openYearStore({ file: ':memory:' });
  ys.db.exec('CREATE TABLE snow_extra (k TEXT)');
  const env = await startPerkServer({ yearStore: ys });
  try {
    assert.ok(env.logs.some(([ev, d]) => ev === 'snow_perk_off' && d.why === 'schema'), JSON.stringify(env.logs));
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 2, 'the admin tool refuses too');
    const owner = await env.join(140, 507, { as: OWNER });
    assert.equal(owner.msgs.find((m) => m.t === 'snow_cfg').inf, undefined);
    await scoopOne(env, owner);
    const r = await throwOnce(env, owner, 1);
    assert.deepEqual(r.frames.filter((m) => m.t === 'snow_carry'), [{ t: 'snow_carry', n: 0 }]);
    assert.deepEqual(snowObjects(ys.db), ['table:snow_extra'], 'nothing written');
    assert.equal(env.snow.initPerks(), false);
    assert.equal(env.snow.forget(OWNER), false);
  } finally { await env.close(); ys.close(); }
});

test('runtime: forget(pid) deletes the row and takes the perk (and its carry) from a live connection', async () => {
  const env = await startPerkServer();
  try {
    assert.equal(env.admin('snow', 'perk', OWNER, 'on').code, 0);
    assert.equal(env.admin('snow', 'perk', OTHER, 'on').code, 0);
    const owner = await env.join(140, 507, { as: OWNER });
    assert.equal(env.snow.getCarry(owner.id), 5);
    const n0 = owner.msgs.length;
    assert.equal(env.snow.forget(OWNER), true);
    await flush(env.hub);
    assert.deepEqual(carryFrames(owner, n0), [{ t: 'snow_carry', n: 0, inf: false }]);
    assert.equal(env.snow.isInfinite(owner.id), false);
    assert.deepEqual(env.ys.db.prepare('SELECT pid FROM snow_perks').all().map((r) => r.pid), [OTHER]);
    assert.equal(env.snow.forget(OWNER), false, 'nothing left');
    assert.equal(env.snow.forget('bad pid'), false);
    env.advance(PERK_POLL_MS); env.tick(); await flush(env.hub);
    assert.equal(env.snow.isInfinite(owner.id), false, 'the poll does not bring it back');
  } finally { await env.close(); }
});

// ---- 4. end to end: the real chat module, YEAR, ECON and the Golem, in server/index.js's order -------------------

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHAT_MODULE = path.join(HERE, '../chat/index.js');

test('end to end: server start creates snow_perks; sign-in, CLI grant/revoke, Golem hits, sign-out, account deletion', { timeout: 180000 }, async () => {
  const { bootYearEcon } = await import('../econ/boot.js');
  const { attachGolem } = await import('../golem/index.js');
  const { renoWallToMs, golemClosestApproach } = await import('../../shared/golem.js');
  const { TERMS_VERSION } = await import('../../shared/chat-terms.js');
  const { loadYearCampus } = await import('../year/campus.js');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-perk-e2e-'));
  let clock = renoWallToMs(2026, 12, 9, 9); // 09:00 Reno: no scheduled Golem during the test
  const now = () => clock;
  const env = {
    DATA_DIR: dataDir, QUIET: '1', AUTH_DEV_ECHO: '1', CHAT_ENABLED: '1', ONBOARD_ENABLED: '1',
    SNOW_ENABLED: '1', SNOW_GOLEM: '1', YEAR_ENABLED: '1', ECON_ENABLED: '1', NO_DAILY_CAP: '1', AMBIENT: '0', AMBIENT_CHAT: '0',
  };
  const cfg = loadConfig({ ...env, HOST: '127.0.0.1', PORT: '0', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, { chatModule: CHAT_MODULE, huntModule: false, ambientModule: false, simModule: false, profilesStore: false, now });
  clearInterval(srv.hub._tickTimer); clearInterval(srv.hub._sweepTimer); clearInterval(srv.hub._pingTimer);
  const hub = srv.hub;
  // server/index.js: attachSnow, then bootYearEcon, then snow.initPerks() with no await between
  const snow = attachSnow(hub, env, { now, seasonActive: true });
  const { year, econ } = bootYearEcon(hub, env, { yearOpts: { now, campus: loadYearCampus() }, econOpts: { now } });
  assert.equal(snow.initPerks(), true);
  const golem = attachGolem(hub, env, { now, waveRng: () => 0.5 });
  const pass = (ms) => { let left = ms; while (left > 0) { const s = Math.min(100, left); clock += s; left -= s; hub.tickOnce(); } for (const c of hub.conns.values()) c.lastMsgAt = clock; };
  const admin = (...args) => cli({ env: { DATA_DIR: dataDir, USER: 'tester' } }, ...args);
  const mine = [];
  try {
    assert.deepEqual(snowObjects(year.store.db), ['table:snow_perks'], 'created on server start');
    assert.equal(snowPerkSchemaStatus(year.store.db).state, 'ok');

    // a real sign-in (dev echo of the code)
    const c = await connect(srv.url);
    mine.push(c);
    c.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, name: 'Owner' });
    c.id = (await c.waitFor((m) => m.t === 'welcome')).id;
    const S = golem.spot();
    const stand = [137.43 + 8, S.y, 495.51];
    c.send({ t: 's', p: [stand[0], stand[1], stand[2], 0, 0, FLAG_GROUNDED], seq: 1 });
    await flush(hub);
    const TERMS = { terms: TERMS_VERSION, age: true };
    c.send({ t: 'auth_start', email: 'perk.owner@unr.edu', ...TERMS });
    const sent = await c.waitFor((m) => m.t === 'auth' && (m.state === 'code_sent' || m.state === 'error'));
    assert.equal(sent.state, 'code_sent', JSON.stringify(sent));
    c.send({ t: 'auth_code', email: 'perk.owner@unr.edu', code: sent.code, ...TERMS });
    const signed = await c.waitFor((m) => m.t === 'auth' && m.state === 'signed_in' && m.token);
    const pid = signed.account.pid;
    assert.equal(hub.conns.get(c.id).account.pid, pid, 'the chat module\'s seam: conn.account.pid');
    c.send({ t: 'snow_opt', on: true, seq: 1 });
    await c.waitFor((m) => m.t === 'snow_opt' && m.id === c.id && m.on === true);
    await flush(hub);
    assert.equal(snow.getCarry(c.id), 0);

    // the admin tool grants, against the running server's DATA_DIR; the poll applies it
    let r = admin('snow', 'perk', pid, 'on');
    assert.equal(r.code, 0, r.text);
    let n0 = c.msgs.length;
    pass(PERK_POLL_MS + 100);
    await c.waitFor((m) => m.t === 'snow_carry' && m.n === 5 && m.inf === true, WAIT_MS, n0);
    assert.equal(snow.getCarry(c.id), 5);
    assert.match(admin('snow', 'perk', 'list').text, new RegExp(`^${pid} infinite_snow \\S`));

    // the Golem lands; the owner hits it through the usual snow_throw + golem_hit path, never scooping
    assert.equal(golem.spawnNow({ warnSec: 1 }).ok, true);
    hub.tickOnce();
    pass(1100);
    await flush(hub);
    assert.equal(golem.phase(), 'active');
    for (let k = 0; k < 3; k++) {
      const conn = hub.conns.get(c.id);
      const pos = { x: conn.pos.x, y: conn.pos.y, z: conn.pos.z };
      const o = computeThrowOrigin(pos, Math.atan2(-(S.z - pos.z), S.x - pos.x));
      const v = solveBallisticThrow(o, [S.x, S.y + 1.5, S.z], 18);
      const s = 10 + k;
      c.send({ t: 'snow_throw', s, o, v });
      await flush(hub);
      assert.equal(snow.getCarry(c.id), 5, 'the throw spent nothing');
      const ca = golemClosestApproach(o, v, S, 0.05, SNOW_LIMITS.maxFlightS, SNOW_LIMITS.gravity);
      pass(Math.max(60, Math.round(ca.tau * 1000)));
      c.send({ t: 'golem_hit', s, p: evalSnowArc(o, v, ca.tau, SNOW_LIMITS.gravity) });
      const ack = await c.waitFor((m) => m.t === 'golem_hit_ack' && m.s === s);
      assert.equal(ack.ok, true, JSON.stringify(ack));
      // the same throw again: the once-only gate
      c.send({ t: 'golem_hit', s, p: evalSnowArc(o, v, ca.tau, SNOW_LIMITS.gravity) });
      const again = await c.waitFor((m) => m.t === 'golem_hit_ack' && m.s === s && m.ok === false);
      assert.equal(again.ok, false);
      pass(1500);
    }

    // revoke: finite again
    r = admin('snow', 'perk', pid, 'off');
    assert.equal(r.code, 0, r.text);
    n0 = c.msgs.length;
    pass(PERK_POLL_MS + 100);
    await c.waitFor((m) => m.t === 'snow_carry' && m.n === 5 && m.inf === false, WAIT_MS, n0);
    assert.equal(snow.isInfinite(c.id), false);

    // grant again, sign out: the carry goes to 0
    assert.equal(admin('snow', 'perk', pid, 'on').code, 0);
    pass(PERK_POLL_MS + 100);
    assert.equal(snow.isInfinite(c.id), true);
    n0 = c.msgs.length;
    c.send({ t: 'auth_logout' });
    await c.waitFor((m) => m.t === 'snow_carry' && m.n === 0 && m.inf === false, WAIT_MS, n0);
    assert.equal(snow.getCarry(c.id), 0);

    // sign in again: the auth event grants at once (no poll)
    c.send({ t: 'auth_start', email: 'perk.owner@unr.edu', ...TERMS });
    const sent2 = await c.waitFor((m) => m.t === 'auth' && m.state === 'code_sent' && m !== sent, WAIT_MS, n0);
    n0 = c.msgs.length;
    c.send({ t: 'auth_code', email: 'perk.owner@unr.edu', code: sent2.code, ...TERMS });
    await c.waitFor((m) => m.t === 'snow_carry' && m.n === 5 && m.inf === true, WAIT_MS, n0);

    // the player deletes the account: the row goes and the connection is a guest with 0
    n0 = c.msgs.length;
    c.send({ t: 'account_delete', confirm: 'delete' });
    await c.waitFor((m) => m.t === 'snow_carry' && m.n === 0 && m.inf === false, WAIT_MS, n0);
    await flush(hub);
    assert.deepEqual(year.store.db.prepare('SELECT pid FROM snow_perks').all(), [], 'the deleted account\'s row is gone');
    pass(PERK_POLL_MS + 100);
    assert.equal(snow.isInfinite(c.id), false);
    const audit = hub.chat._internals.store.db.prepare("SELECT action FROM audit WHERE action LIKE 'snow_perk_%' ORDER BY id").all().map((a) => a.action);
    assert.deepEqual(audit, ['snow_perk_on', 'snow_perk_off', 'snow_perk_on']);
  } finally {
    for (const c of mine) await c.close();
    try { golem?.close(); } catch { /* closing */ }
    try { econ?.close?.(); } catch { /* closing */ }
    try { year?.close?.(); } catch { /* closing */ }
    try { snow?.close?.(); } catch { /* closing */ }
    await srv.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
