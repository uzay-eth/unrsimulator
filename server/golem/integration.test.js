// Giant Snow Golem world event, end to end over real WebSocket sockets (docs/designs/snow-golem.md section 8):
// a real presence server (chat module for accounts, DATA_DIR with year.sqlite + chat.sqlite) with the live
// modules attached exactly as server/index.js does: attachSnow, bootYearEcon, attachPets, attachErrands, attachQuadFun, attachGolem.
//
//   1. off switch: with SNOW_GOLEM unset the server sends no golem_* frame, creates no golem_* table in
//      year.sqlite, and a golem_hello / golem_hit from a client neither crashes the server nor breaks snow.
//   2. a full cooperative fight with 4 real clients (3 signed-in accounts + 1 guest) standing on The Quad:
//      spawn -> warning -> landing -> shockwave telegraph/impact -> real snowball throws (snow_throw +
//      golem_hit on the server's own parabola) -> anti-AFK HP scaling -> defeat with Top 3, per-holder
//      golem_reward frames (accounts unbound, the guest bound) and clean econ / pets / golem invariants.
//   3. the operator CLI against the running server's DATA_DIR: `golem spawn-now --warn 0` is polled from
//      golem_meta('spawn_req') and launches the Golem within seconds; `golem report --json` prints valid
//      JSON counts and the spawn is in chat.sqlite's audit log.
//
// Tests 1-2 run the server on a fake clock (timers stopped, hub.tickOnce() driven by the test) so the fight is
// fast and exact; test 3 runs in real time, exactly like the live server polling a spawn request.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { attachSnow } from '../snow/index.js';
import { bootYearEcon } from '../econ/boot.js';
import { attachPets } from '../pets/index.js';
import { attachErrands } from '../errands/index.js';
import { attachQuadFun } from '../quadfun/index.js';
import { attachGolem, GOLEM_CHAT } from './index.js';
import { SNOW_LIMITS, SNOW_PILES, computeThrowOrigin, evalSnowArc, solveBallisticThrow } from '../snow/protocol.js';
import { GOLEM_LATE_START_MS, computeGolemMaxHp, golemClosestApproach, nextScheduledSlot, renoWallToMs } from '../../shared/golem.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { loadYearCampus } from '../year/campus.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const CHAT_MODULE = path.join(REPO, 'server/chat/index.js');
const TERMS = { terms: TERMS_VERSION, age: true };
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73,
  shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
// 09:00 Reno: the next scheduled Golem is at 12:00, its warning would start at 11:50 (never during these tests).
const T0 = renoWallToMs(2026, 12, 9, 9);
const PILE = SNOW_PILES.find((p) => p.id === 'quad-north-lawn'); // the Quad North Drift, 9.7 m from the Golem's spot

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, what = 'condition', ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for ${what}`);
    await sleep(10);
  }
}

// ---- a real WS client that records every frame ------------------------------------------------
const liveClients = new Set();

function connect(url, { name } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const c = {
      ws, frames: [], waiters: [], id: null, seq: 0, sentBytes: 0, closed: null,
      send(o) { const s = JSON.stringify(o); c.sentBytes += Buffer.byteLength(s); ws.send(s); },
      find(pred) { return c.frames.find(pred); },
      all(pred) { return c.frames.filter(pred); },
      last(pred) { for (let i = c.frames.length - 1; i >= 0; i--) if (pred(c.frames[i])) return c.frames[i]; return null; },
      next(pred, ms = 20000, what = 'frame') {
        const hit = c.find(pred);
        if (hit) return Promise.resolve(hit);
        return new Promise((res, rej) => {
          const w = { pred, res: (f) => { clearTimeout(w.timer); res(f); } };
          w.timer = setTimeout(() => {
            c.waiters = c.waiters.filter((x) => x !== w);
            rej(new Error(`timeout waiting for ${what}; last frames: ${JSON.stringify(c.frames.slice(-25))}`));
          }, ms);
          w.timer.unref?.();
          c.waiters.push(w);
        });
      },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('message', (data, bin) => {
      if (bin) return;
      let m;
      try { m = JSON.parse(data.toString('utf8')); } catch { return; }
      c.frames.push(m);
      if (m.t === 'welcome') c.id = m.id;
      c.waiters = c.waiters.filter((w) => !(w.pred(m) && (w.res(m), true)));
    });
    ws.on('close', (code) => { c.closed = code; });
    ws.on('error', () => { /* close follows */ });
    ws.once('open', () => { c.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, name }); resolve(c); });
    ws.once('error', reject);
    liveClients.add(c);
    ws.on('close', () => liveClients.delete(c));
  });
}

// Wait until the server has taken in every byte the test's clients sent, then let its answers arrive.
async function flush(hub, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const behind = [...liveClients].filter((c) => {
      const conn = c.id ? hub.conns.get(c.id) : null;
      return conn && !conn.closing && !conn.closed && conn.bytesIn < c.sentBytes;
    });
    if (!behind.length) break;
    if (Date.now() > end) throw new Error(`flush: the server has not taken in what ${behind.length} client(s) sent`);
    await sleep(5);
  }
  await sleep(40);
}

// ---- the stack: exactly server/index.js's order on a scratch DATA_DIR --------------------------
async function bootStack({ dataDir, clock0 = T0, realtime = false, envExtra = {}, golemRng = null } = {}) {
  let clock = clock0;
  const now = realtime ? () => Date.now() : () => clock;
  const env = {
    DATA_DIR: dataDir, QUIET: '1', AUTH_DEV_ECHO: '1',
    CHAT_ENABLED: '1', PM_ENABLED: '1', ONBOARD_ENABLED: '1',
    SNOW_ENABLED: '1', SNOW_GOLEM: '1', YEAR_ENABLED: '1', ECON_ENABLED: '1',
    PETS_ENABLED: '1', PROF_ERRANDS: '1', QUAD_FUN: '1', NO_DAILY_CAP: '1',
    AMBIENT: '0', AMBIENT_CHAT: '0',
    ...envExtra,
  };
  const cfg = loadConfig({ ...env, HOST: '127.0.0.1', PORT: '0', ALLOWED_ORIGINS: 'http://127.0.0.1:4173' });
  const srv = await createPresenceServer(cfg, {
    chatModule: CHAT_MODULE, huntModule: false, ambientModule: false, simModule: false, profilesStore: false,
    ...(realtime ? {} : { now }),
  });
  if (!realtime) {
    clearInterval(srv.hub._tickTimer);
    clearInterval(srv.hub._sweepTimer);
    clearInterval(srv.hub._pingTimer);
  }
  const snow = attachSnow(srv.hub, env, { now, seasonActive: true });
  const { year, econ } = bootYearEcon(srv.hub, env, { yearOpts: { now, campus: loadYearCampus() }, econOpts: { now } });
  const pets = attachPets(srv.hub, env, { now });
  const errands = attachErrands(srv.hub, env, { now });
  const quadfun = attachQuadFun(srv.hub, env, { now });
  const golemOpts = { now, waveRng: () => 0.5 };
  if (golemRng) golemOpts.golemRng = golemRng;
  const golem = attachGolem(srv.hub, env, golemOpts);
  assert.ok(snow && year && econ && pets && errands && quadfun, 'snow, year, econ, pets, errands and quadfun attached');
  const ctx = {
    srv, hub: srv.hub, snow, year, econ, pets, errands, quadfun, golem, env, dataDir, now,
    advance(ms) { clock += ms; },
    tick() { srv.hub.tickOnce(); },
    /** Advance the fake clock in 100 ms steps, ticking the hub each step; keeps every conn's lastMsgAt fresh. */
    pass(ms) {
      let left = ms;
      while (left > 0) { const step = Math.min(100, left); clock += step; left -= step; srv.hub.tickOnce(); }
      for (const c of srv.hub.conns.values()) c.lastMsgAt = clock;
    },
    conn(c) { return srv.hub.conns.get(c.id); },
    holder(c) { const conn = ctx.conn(c); return conn ? year.holderIdOf(conn) : null; },
    holderKind(holderId) {
      return year.store.db.prepare('SELECT kind FROM holders WHERE id = ?').get(holderId)?.kind ?? null;
    },
    async stop() {
      try { golem?.close(); } catch { /* closing */ }
      try { quadfun?.close?.(); } catch { /* closing */ }
      try { errands?.close?.(); } catch { /* closing */ }
      try { pets?.close?.(); } catch { /* closing */ }
      try { econ?.close?.(); } catch { /* closing */ }
      try { year?.close?.(); } catch { /* closing */ }
      try { snow?.close?.(); } catch { /* closing */ }
      await srv.stop();
    },
  };
  return ctx;
}

function tmpDataDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// ---- one fighter: real socket, state frame on The Quad, YEAR holder, snow opt-in, golem_hello ----
async function joinFighter(ctx, { name, email = null, pos }) {
  const c = await connect(ctx.srv.url, { name });
  await c.next((m) => m.t === 'welcome', 20000, `welcome for ${name}`);
  const [x, y, z] = pos;
  c.send({ t: 's', p: [x, y, z, 0, 0, FLAG_GROUNDED], seq: ++c.seq });
  await flush(ctx.hub);
  assert.ok(ctx.conn(c)?.ready, `${name} is ready on the server`);
  c.send({ t: 'year_hello' });
  const guestHolder = await until(() => ctx.holder(c), `${name}'s guest holder`, 20000);
  let holder = guestHolder;
  if (email) {
    c.send({ t: 'auth_start', email, ...TERMS });
    const sent = await c.next((m) => m.t === 'auth' && (m.state === 'code_sent' || m.state === 'error'), 20000, `${name} auth code`);
    assert.equal(sent.state, 'code_sent', JSON.stringify(sent));
    c.send({ t: 'auth_code', email, code: sent.code, ...TERMS });
    const signed = await c.next((m) => m.t === 'auth' && m.state === 'signed_in' && m.token, 20000, `${name} signed in`);
    c.send({ t: 'name', name });
    // a year_ frame re-runs the account transition (the hub's tick timer is stopped on the fake clock)
    c.send({ t: 'year_hello' });
    await flush(ctx.hub);
    holder = await until(() => {
      ctx.tick();
      const h = ctx.holder(c);
      return h != null && h !== guestHolder ? h : null;
    }, `${name}'s account holder after sign-in`, 20000);
    assert.equal(ctx.holderKind(holder), 'account');
    assert.equal(ctx.year.store.account(signed.account.pid).id, holder);
  } else {
    assert.equal(ctx.holderKind(holder), 'guest');
  }
  c.send({ t: 'snow_opt', on: true, seq: 1 });
  await c.next((m) => m.t === 'snow_opt' && m.id === c.id && m.on === true, 20000, `${name} snow_opt ack`);
  c.send({ t: 'golem_hello' });
  await c.next((m) => m.t === 'golem_cfg', 20000, `${name} golem_cfg`);
  await c.next((m) => m.t === 'golem_state', 20000, `${name} golem_state`);
  await flush(ctx.hub);
  return { c, holder, name, guest: !email };
}

// ---- scoop snowballs at the Quad North Drift through the real snow_gather protocol -------------
async function gather(ctx, c, want = SNOW_LIMITS.maxCarry) {
  for (let k = 0; k < 40 && ctx.snow.getCarry(c.id) < want; k++) {
    const before = ctx.snow.getCarry(c.id);
    c.send({ t: 'snow_gather', op: 'start', pid: PILE.id });
    await flush(ctx.hub);
    ctx.pass(1400);
    c.send({ t: 'snow_gather', op: 'done', pid: PILE.id });
    await flush(ctx.hub);
    await until(() => ctx.snow.getCarry(c.id) > before, `a snowball scooped (attempt ${k})`, 5000);
    ctx.pass(600);
  }
  assert.ok(ctx.snow.getCarry(c.id) >= want, `carry ${ctx.snow.getCarry(c.id)} >= ${want}`);
}

// ---- one real snowball at the Golem: snow_throw, wait its flight on the fake clock, golem_hit ----
async function throwAndHit(ctx, c, { aimDy = 1.5, speed = 18 } = {}) {
  if (ctx.snow.getCarry(c.id) < 1) await gather(ctx, c, SNOW_LIMITS.maxCarry);
  const conn = ctx.conn(c);
  const S = ctx.golem.spot();
  const pos = { x: conn.pos.x, y: conn.pos.y, z: conn.pos.z };
  const heading = Math.atan2(-(S.z - pos.z), S.x - pos.x);
  const o = computeThrowOrigin(pos, heading);
  const v = solveBallisticThrow(o, [S.x, S.y + aimDy, S.z], speed);
  const s = ++c.seq;
  const before = ctx.snow.getCarry(c.id);
  c.send({ t: 'snow_throw', s, o, v });
  await flush(ctx.hub);
  assert.equal(ctx.snow.getCarry(c.id), before - 1, 'the throw was accepted and spent one snowball');
  const ca = golemClosestApproach(o, v, S, 0.05, SNOW_LIMITS.maxFlightS, SNOW_LIMITS.gravity);
  ctx.pass(Math.max(60, Math.round(ca.tau * 1000)));
  const p = evalSnowArc(o, v, ca.tau, SNOW_LIMITS.gravity);
  c.send({ t: 'golem_hit', s, p });
  const ack = await c.next((m) => m.t === 'golem_hit_ack' && m.s === s, 20000, `golem_hit_ack s=${s}`);
  await flush(ctx.hub);
  ctx.pass(700); // the throw cooldown and the rate buckets refill
  return { ack, ca };
}

const golemFrames = (c) => c.all((m) => typeof m.t === 'string' && m.t.startsWith('golem_'));
const sysLines = (c) => c.all((m) => m.t === 'sys').map((m) => m.text);

// ---- 1. the off switch --------------------------------------------------------------------------

test('off: SNOW_GOLEM unset -> no golem_* frame, no golem_* table in year.sqlite, golem_hello harmless', { timeout: 90000 }, async () => {
  const dataDir = tmpDataDir('golem-off-');
  const ctx = await bootStack({ dataDir, envExtra: { SNOW_GOLEM: '0' } });
  const mine = [];
  try {
    assert.equal(ctx.golem.on, false, 'the Golem is closed with the switch off');
    assert.equal(ctx.hub.golem, undefined, 'attachGolem left no handle on the hub');

    const c = await connect(ctx.srv.url, { name: 'OffSwitch' });
    mine.push(c);
    await c.next((m) => m.t === 'welcome', 20000, 'welcome');
    c.send({ t: 's', p: [PILE.x + 1, 18.55, PILE.z, 0, 0, FLAG_GROUNDED], seq: 1 });
    await flush(ctx.hub);
    c.send({ t: 'golem_hello' });
    c.send({ t: 'golem_hit', s: 1, p: [137.43, 20, 495.51] });
    c.send({ t: 'snow_opt', on: true, seq: 1 });
    await flush(ctx.hub);
    await sleep(300);

    assert.equal(golemFrames(c).length, 0, 'not one golem_* frame was sent');
    assert.ok(ctx.conn(c) && !ctx.conn(c).closing && !ctx.conn(c).closed, 'the connection is still live');
    assert.ok(c.find((m) => m.t === 'snow_opt' && m.id === c.id && m.on === true), 'snowball fights still answer');
    const tables = ctx.year.store.db.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'golem\\_%' ESCAPE '\\'").get().n;
    assert.equal(tables, 0, 'no golem_* table was created in year.sqlite');

    // snow still works end to end with the Golem off: scoop one snowball at the Quad North Drift
    c.send({ t: 'snow_gather', op: 'start', pid: PILE.id });
    await flush(ctx.hub);
    ctx.pass(1400);
    c.send({ t: 'snow_gather', op: 'done', pid: PILE.id });
    await flush(ctx.hub);
    await until(() => ctx.snow.getCarry(c.id) === 1, 'one snowball scooped with the Golem off', 5000);
    assert.equal(ctx.hub.conns.has(c.id), true, 'the hub never dropped the client');
  } finally {
    for (const c of mine) await c.close();
    await ctx.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// ---- 2. the full cooperative fight, 4 real clients ----------------------------------------------

test('on: 4 clients (3 accounts + 1 guest) spawn, warn, land, shockwave, fight and defeat the Golem', { timeout: 300000 }, async () => {
  const dataDir = tmpDataDir('golem-fight-');
  // every payout rolls a Book Chest (3000 < 3500) and a Golem Scarf (200 < 400) on the dedicated golem stream
  let rngCalls = 0;
  const golemRng = (n) => { assert.equal(n, 10000); rngCalls++; return (rngCalls % 2 === 1) ? 3000 : 200; };
  const ctx = await bootStack({ dataDir, golemRng });
  const mine = [];
  try {
    assert.equal(ctx.golem.on, true);
    const S = ctx.golem.spot();
    assert.deepEqual([S.x, S.y, S.z], [137.43, 18.55, 495.51], 'the Quad arena spot');

    // four standing spots around the Quad North Drift pile, all within scoop reach and throw range
    const spots = [0, 90, 180, 270].map((deg) => {
      const a = (deg * Math.PI) / 180;
      return [PILE.x + Math.cos(a) * 2.2, S.y, PILE.z + Math.sin(a) * 2.2];
    });
    const fighters = [];
    fighters.push(await joinFighter(ctx, { name: 'SierraWolf', email: 'sierra.wolf@unr.edu', pos: spots[0] }));
    fighters.push(await joinFighter(ctx, { name: 'TahoeFox', email: 'tahoe.fox@unr.edu', pos: spots[1] }));
    fighters.push(await joinFighter(ctx, { name: 'MayaChen', email: 'maya.chen@unr.edu', pos: spots[2] }));
    fighters.push(await joinFighter(ctx, { name: 'GuestGus', pos: spots[3] }));
    mine.push(...fighters.map((f) => f.c));
    assert.deepEqual(fighters.map((f) => f.guest), [false, false, false, true]);

    // the cfg every client got on join/hello: on, the spot, the Reno schedule
    for (const f of fighters) {
      const cfg = f.c.last((m) => m.t === 'golem_cfg');
      assert.deepEqual(cfg, { t: 'golem_cfg', on: true, v: 1, spot: [137.43, 18.55, 495.51], schedule: [12, 18, 21] });
    }

    // ---- spawn with a 1 s warning ----
    const spawn = ctx.golem.spawnNow({ warnSec: 1 });
    assert.equal(spawn.ok, true, JSON.stringify(spawn));
    ctx.tick();
    await flush(ctx.hub);
    for (const f of fighters) {
      const st = f.c.last((m) => m.t === 'golem_state');
      assert.equal(st.phase, 'warning', `${f.name} sees the warning`);
      assert.equal(st.eventId, spawn.eventId);
      assert.ok(st.landsAt > st.now, 'a landing time in the future');
      assert.ok(sysLines(f.c).some((t) => t === GOLEM_CHAT.warn('1 second')), `${f.name} got the warning chat line`);
    }
    let evRow = ctx.year.store.db.prepare('SELECT * FROM golem_events WHERE event_id = ?').get(spawn.eventId);
    assert.equal(evRow, undefined, 'no event row before it lands');

    // ---- it lands ----
    ctx.pass(1100);
    await flush(ctx.hub);
    assert.equal(ctx.golem.phase(), 'active');
    evRow = ctx.year.store.db.prepare('SELECT * FROM golem_events WHERE event_id = ?').get(spawn.eventId);
    assert.equal(evRow.outcome, 'active');
    assert.equal(Number(evRow.max_hp), 300);
    for (const f of fighters) {
      const st = f.c.last((m) => m.t === 'golem_state');
      assert.equal(st.phase, 'active');
      assert.equal(st.hp, 300);
      assert.equal(st.maxHp, 300);
      assert.equal(st.players, 0);
      assert.equal(st.minDamage, 30);
      assert.deepEqual(st.pos, [137.43, 18.55, 495.51]);
      assert.ok(sysLines(f.c).includes(GOLEM_CHAT.landed), `${f.name} got the landed chat line`);
    }

    // ---- a shockwave: telegraph now, impact GOLEM_WAVE_TELEGRAPH_MS later ----
    const waveId = ctx.golem.triggerWaveNow();
    assert.ok(Number.isInteger(waveId) && waveId >= 1, `telegraph started (waveId ${waveId})`);
    await flush(ctx.hub);
    for (const f of fighters) {
      const tel = f.c.last((m) => m.t === 'golem_wave' && m.phase === 'telegraph');
      assert.ok(tel && tel.waveId === waveId && tel.eventId === spawn.eventId, `${f.name} got the telegraph`);
      assert.equal(tel.radius, 9.2);
      assert.ok(tel.impactAt > tel.at);
    }
    ctx.pass(2400);
    await flush(ctx.hub);
    for (const f of fighters) {
      const imp = f.c.last((m) => m.t === 'golem_wave' && m.phase === 'impact');
      assert.ok(imp && imp.waveId === waveId, `${f.name} got the impact`);
      assert.equal(imp.radius, 9.2);
      assert.equal(imp.slowMs, 3500);
      assert.equal(imp.slowFactor, 0.55);
      assert.equal(imp.pushSpeed, 11.5);
    }

    // ---- everyone scoops at the Quad North Drift (the Golem keeps the pile stocked while active) ----
    for (const f of fighters) await gather(ctx, f.c, SNOW_LIMITS.maxCarry);

    // ---- the first hit of each distinct attacker raises the anti-AFK max HP ----
    const firstAcks = [];
    for (const f of fighters) {
      const { ack } = await throwAndHit(ctx, f.c, { aimDy: 5.8 });
      assert.equal(ack.ok, true, JSON.stringify(ack));
      assert.ok(ack.dmg === 15 && ack.crit === true, `a crown hit crits for 15 (${JSON.stringify(ack)})`);
      assert.equal(ack.myDamage, 15);
      firstAcks.push(ack);
    }
    let st = ctx.golem.state();
    assert.equal(st.attackers, 4, 'four distinct attackers');
    assert.equal(st.peak, 4, 'peak players grew to 4');
    assert.equal(st.maxHp, computeGolemMaxHp(4), 'maxHp scaled to 4 attackers');
    assert.ok(st.hp > 0 && st.hp < st.maxHp, `hp scaled up with maxHp (${st.hp}/${st.maxHp})`);
    assert.ok(ctx.golem.stats.crits >= 4, 'the server computed crits from its own parabola');
    for (const f of fighters) {
      const ack = f.c.last((m) => m.t === 'golem_hit_ack' && m.ok === true);
      assert.ok(ack && Number.isFinite(ack.hp) && Number.isFinite(ack.maxHp) && Number.isFinite(ack.myDamage), `${f.name} got hp/maxHp/myDamage in the ack`);
    }

    // ---- keep throwing real snowballs until the Golem falls ----
    for (let k = 0; k < 400 && ctx.golem.phase() === 'active'; k++) {
      const f = fighters[k % fighters.length];
      const { ack } = await throwAndHit(ctx, f.c, { aimDy: 5.8 });
      assert.equal(ack.ok, true, JSON.stringify(ack));
      assert.ok(ack.dmg === 10 || ack.dmg === 15);
    }
    assert.equal(ctx.golem.phase(), 'defeated', 'the Golem was defeated by the four clients');
    await flush(ctx.hub);
    st = ctx.golem.state();
    assert.equal(st.hp, 0);

    // ---- defeat frames: golem_defeat with Top 3 in descending damage order ----
    const names = new Set(fighters.map((f) => f.name));
    for (const f of fighters) {
      const d = f.c.last((m) => m.t === 'golem_defeat');
      assert.ok(d && d.eventId === spawn.eventId, `${f.name} got golem_defeat`);
      assert.equal(d.participants, 4);
      assert.ok(Array.isArray(d.top3) && d.top3.length === 3, 'top 3');
      assert.deepEqual(d.top3.map((r) => r.rank), [1, 2, 3]);
      assert.ok(d.top3[0].damage >= d.top3[1].damage && d.top3[1].damage >= d.top3[2].damage, 'descending damage');
      assert.ok(d.top3.every((r) => names.has(r.name)), `names are the fighters (${JSON.stringify(d.top3)})`);
      assert.ok(d.totalDamage >= 4 * 30 && d.durationMs > 0);
      const fallen = sysLines(f.c).find((t) => t.startsWith('The Giant Snow Golem has fallen! Top damage:'));
      assert.ok(fallen, `${f.name} got the Top-3 campus chat line`);
      assert.ok(fallen.includes(`1. ${d.top3[0].name} (${d.top3[0].damage})`), 'the line names the top dealer');
    }

    // ---- personal rewards: every qualifying holder, accounts unbound, the guest bound ----
    for (const f of fighters) {
      const r = f.c.last((m) => m.t === 'golem_reward');
      assert.ok(r && r.eventId === spawn.eventId, `${f.name} got a personal golem_reward`);
      assert.ok(r.damage >= 30, `qualified with ${r.damage} damage`);
      assert.equal(r.xp, 40);
      assert.equal(r.silver, 10);
      assert.equal(r.chest, 1);
      assert.equal(r.cosmetic, 'wear.top.golem-scarf');
      assert.equal(Number(r.bound), f.guest ? 1 : 0, `${f.name} bound=${r.bound}`);
      const item = ctx.econ.store.stateOf(f.holder).items.find((it) => it.kind === 'wear.top.golem-scarf');
      assert.ok(item, `${f.name}'s scarf is in the Bag/Pending`);
      assert.equal(item.bound, f.guest, `the stored scarf is ${f.guest ? 'bound' : 'unbound'}`);
      const chest = ctx.econ.store.stateOf(f.holder).items.find((it) => it.kind === 'chest.book');
      assert.ok(chest && chest.bound === f.guest, `${f.name}'s Book Chest is ${f.guest ? 'bound' : 'unbound'}`);
    }

    // ---- durable rows ----
    const db = ctx.year.store.db;
    evRow = db.prepare('SELECT * FROM golem_events WHERE event_id = ?').get(spawn.eventId);
    assert.equal(evRow.outcome, 'defeated');
    assert.equal(Number(evRow.peak_players), 4);
    assert.equal(Number(evRow.participants), 4);
    assert.equal(Number(evRow.qualifiers), 4);
    const dmgRows = db.prepare('SELECT * FROM golem_damage WHERE event_id = ?').all(spawn.eventId);
    assert.equal(dmgRows.length, 4);
    assert.ok(dmgRows.every((r) => Number(r.paid) === 1 && Number(r.damage) >= 30));
    const rwRows = db.prepare('SELECT * FROM golem_rewards WHERE event_id = ?').all(spawn.eventId);
    assert.equal(rwRows.length, 4);
    const guestHolder = fighters.find((f) => f.guest).holder;
    assert.equal(Number(db.prepare('SELECT bound FROM golem_rewards WHERE event_id = ? AND holder = ?').get(spawn.eventId, guestHolder).bound), 1);

    // ---- invariants: economy, pets, quadfun, golem ----
    assert.deepEqual(ctx.econ.store.checkInvariants(), [], 'econ invariants clean');
    assert.deepEqual(ctx.pets.store.checkPetInvariants(), [], 'pet invariants clean');
    assert.deepEqual(ctx.quadfun?.store?.checkQuadFunInvariants?.(), [], 'quadfun invariants clean');
    assert.deepEqual(ctx.golem.store.checkGolemInvariants(), [], 'golem invariants clean');
  } finally {
    for (const c of mine) await c.close();
    await ctx.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// ---- 3. the operator CLI against the running server's DATA_DIR -----------------------------------

test('admin CLI: golem spawn-now is polled and launches within seconds; golem report --json + audit row', { timeout: 120000 }, async () => {
  const dataDir = tmpDataDir('golem-cli-');
  const ctx = await bootStack({ dataDir, realtime: true, clock0: Date.now() });
  const mine = [];
  const runCli = (args) => spawnSync(process.execPath, [path.join(REPO, 'server/admin/cli.js'), ...args], {
    cwd: REPO, encoding: 'utf8', env: { ...process.env, DATA_DIR: dataDir }, timeout: 60000,
  });
  try {
    assert.ok(fs.existsSync(path.join(dataDir, 'year.sqlite')), 'year.sqlite exists');
    assert.ok(fs.existsSync(path.join(dataDir, 'chat.sqlite')), 'chat.sqlite exists');
    await until(() => ctx.golem.on === true, 'the Golem is open on the realtime server', 20000);

    // if the wall clock sits in a scheduled slot's warning/landing window, mark that slot as used so only the
    // CLI's request can launch an event during this test
    const slot = nextScheduledSlot(Date.now(), { graceMs: GOLEM_LATE_START_MS });
    if (slot && Date.now() >= slot.warnAt - 120_000) {
      const s = ctx.golem.store;
      s.insertEvent({ eventId: slot.eventId, source: 'schedule', dayKey: slot.dayKey, startedAt: Date.now(), maxHp: 300 });
      s.finishEvent(slot.eventId, {
        outcome: 'aborted', endedAt: Date.now(), maxHp: 300, peakPlayers: 1, participants: 0, qualifiers: 0,
        totalDamage: 0, top3: [], damage: [],
      });
    }

    // one real client is watching
    const c = await connect(ctx.srv.url, { name: 'CliWatch' });
    mine.push(c);
    await c.next((m) => m.t === 'welcome', 20000, 'welcome');
    c.send({ t: 's', p: [PILE.x + 1, 18.55, PILE.z, 0, 0, FLAG_GROUNDED], seq: 1 });
    c.send({ t: 'year_hello' });
    await until(() => ctx.holder(c), 'watcher holder', 20000);
    c.send({ t: 'golem_hello' });
    await c.next((m) => m.t === 'golem_cfg' && m.on === true, 20000, 'golem_cfg on');
    await flush(ctx.hub);
    assert.equal(ctx.golem.phase(), 'idle');

    // ---- spawn-now --warn 0: the server polls golem_meta('spawn_req') within ~1 s and lands at once ----
    await sleep(250); // let the first 100 ms hub tick fire before the CLI writes the spawn request
    const spawn = runCli(['golem', 'spawn-now', '--warn', '0']);
    assert.equal(spawn.status, 0, `cli spawn-now: ${spawn.stdout} ${spawn.stderr}`);
    assert.ok(/spawn requested/.test(spawn.stdout), spawn.stdout);
    const t0 = Date.now();
    const state = await until(() => (ctx.golem.phase() === 'active' ? ctx.golem.state() : null), 'the Golem launched by the spawn request', 8000);
    const elapsedMs = Date.now() - t0;
    console.log(`golem spawn-now polled and launched after ${elapsedMs} ms (event ${state.eventId})`);
    assert.ok(elapsedMs < 6000, `launched within ~2 s of the poll (took ${elapsedMs} ms)`);
    assert.ok(/^admin-\d+-\d+$/.test(state.eventId), `an admin event id (${state.eventId})`);
    const cfg = c.last((m) => m.t === 'golem_cfg');
    assert.equal(cfg.on, true);
    const active = await c.next((m) => m.t === 'golem_state' && m.phase === 'active', 10000, 'the watcher sees the active state');
    assert.equal(active.eventId, state.eventId);
    assert.equal(active.hp, 300);
    assert.ok(sysLines(c).includes(GOLEM_CHAT.landed), 'the landed chat line reached the client');
    const evRow = ctx.year.store.db.prepare('SELECT * FROM golem_events WHERE event_id = ?').get(state.eventId);
    assert.equal(evRow.outcome, 'active');
    assert.equal(evRow.source, 'admin');
    // the request was consumed exactly once
    const meta = ctx.year.store.db.prepare("SELECT v FROM golem_meta WHERE k = 'last_spawn_req_id'").get();
    assert.ok(meta && meta.v.length > 0);
    const result = JSON.parse(ctx.year.store.db.prepare("SELECT v FROM golem_meta WHERE k = 'last_spawn_req_result'").get().v);
    assert.equal(result.ok, true);
    assert.equal(result.eventId, state.eventId);

    // ---- report --json: valid JSON counts and clean invariants ----
    const rep = runCli(['golem', 'report', '--json']);
    assert.equal(rep.status, 0, `cli report: ${rep.stdout} ${rep.stderr}`);
    const j = JSON.parse(rep.stdout.trim().split('\n').pop());
    assert.ok(Number.isInteger(j.events) && j.events >= 1, `events count (${j.events})`);
    assert.ok(j.byOutcome && typeof j.byOutcome === 'object');
    assert.ok((j.byOutcome.active || 0) >= 1, 'the spawned event shows as active');
    assert.ok(Number.isInteger(j.peakPlayers) && Number.isInteger(j.participants) && Number.isInteger(j.qualifiers));
    assert.ok(j.rewards && Number.isInteger(j.rewards.rows) && Number.isInteger(j.rewards.silver));
    assert.ok(Array.isArray(j.recent) && j.recent.some((e) => e.eventId === state.eventId));
    assert.equal(j.invariants.golem, true, 'golem invariants clean in the report');
    assert.equal(j.invariants.econ, true, 'econ invariants clean in the report');
    assert.equal(j.golemProblems, 0);

    // ---- the spawn request is in chat.sqlite's audit log ----
    const auditRows = ctx.hub.chat._internals.store.db.prepare(
      "SELECT actor, action, detail FROM audit WHERE action = 'golem_spawn_now' ORDER BY id DESC LIMIT 5").all();
    assert.ok(auditRows.length >= 1, 'an audit row for golem_spawn_now');
    const detail = JSON.parse(auditRows[0].detail);
    assert.equal(detail.warnSec, 0);
    assert.ok(typeof detail.id === 'string' && detail.id.startsWith('req-'), JSON.stringify(detail));

    assert.deepEqual(ctx.golem.store.checkGolemInvariants(), [], 'golem invariants clean after the CLI spawn');
  } finally {
    for (const c of mine) await c.close();
    await ctx.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
