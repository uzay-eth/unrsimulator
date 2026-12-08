// Test kit for the books tests: a real presence server with YEAR and ECON (in memory or on a data dir), WebSocket
// clients that speak the game's protocol, and the few steps every test needs (hello, declare, walk, send and wait).
// Every wait has a timeout; every client closes with the server.
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../../core/server.js';
import { loadConfig } from '../../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../../shared/protocol.js';
import { totalXpForLevel } from '../../../shared/academics.js';
import { loadYearCampus } from '../../year/campus.js';
import { attachYear } from '../../year/index.js';
import { attachEcon } from '../index.js';

export const yearCampus = loadYearCampus();
export const DAY = 86_400_000;
export const T0 = Date.UTC(2026, 11, 7, 17, 0, 0); // 09:00 in Reno
export const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73,
  shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let reqSeq = 0;
export const newReq = () => `bk${String(++reqSeq).padStart(8, '0')}`;

export async function until(fn, timeoutMs = 8000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(10);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

/** A client: hello on open (optionally with a chat session token), every frame kept, year_state / econ_state tracked. */
export function connectClient(url, { auth = null, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const timer = setTimeout(() => { reject(new Error('no welcome')); try { ws.terminate(); } catch { /* closed */ } }, timeoutMs);
    const client = {
      ws, inbox, id: null, seq: 1, yearState: null, yearToken: null, econ: null, closeCode: null,
      send(obj) { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); },
      find(pred) { return inbox.find(pred); },
      all(pred) { return inbox.filter(pred); },
      clear() { inbox.length = 0; },
      result(req) { return until(() => inbox.find((m) => m.t === 'econ_result' && m.req === req), 8000, `econ_result ${req}`); },
      close() {
        return new Promise((r) => {
          if (ws.readyState === 3) return r();
          const t = setTimeout(() => { try { ws.terminate(); } catch { /* closed */ } r(); }, 2000);
          ws.once('close', () => { clearTimeout(t); r(); });
          ws.close();
        });
      },
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1, ...(auth ? { auth } : {}) })));
    ws.on('close', (code) => { client.closeCode = code; clearTimeout(timer); });
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { client.id = m.id; clearTimeout(timer); resolve(client); }
      if (m.t === 'year_state') { client.yearState = m; if (typeof m.token === 'string') client.yearToken = m.token; }
      if (m.t === 'econ_state') client.econ = m;
    });
    ws.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

/**
 * A presence server with YEAR and ECON on a test clock. env: switches for both (ECON_ENABLED is set unless
 * `econ: false`); yearOpts: attachYear options (dbFile ':memory:' unless given).
 */
export async function startServer({ env = {}, yearOpts = {}, econ = true, rng } = {}) {
  let clock = T0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
  });
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1', NO_DAILY_CAP: '1', ...env }, {
    force: true, dbFile: ':memory:', campus: yearCampus, now: () => clock, classDurationMs: 0, classCooldownMs: 0, ...yearOpts,
  });
  const ctx = {
    srv, hub: srv.hub, year, econ: null, clients: [],
    get clock() { return clock; },
    advance(ms) { clock += ms; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; },
    attach(extra = {}) {
      ctx.econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ...env, ...extra }, { now: () => clock, rng });
      return ctx.econ;
    },
    async client(opts) { const c = await connectClient(srv.url, opts); ctx.clients.push(c); return c; },
    async stop() {
      for (const c of ctx.clients) await c.close();
      srv.hub.econHeld?.stop?.();
      ctx.econ?.close();
      year?.close();
      await srv.stop();
    },
  };
  if (econ) ctx.attach();
  return ctx;
}

/** year_hello (a guest token optional), then econ_hello when ECON is on. -> the holder id */
export async function hello(ctx, c, token) {
  c.send(token ? { t: 'year_hello', token } : { t: 'year_hello' });
  await until(() => c.yearState, 8000, 'year_state');
  const conn = ctx.hub.conns.get(c.id);
  const holderId = await until(() => ctx.year.holderIdOf(conn), 8000, 'holder');
  if (ctx.econ) {
    const before = c.econ;
    c.send({ t: 'econ_hello' });
    await until(() => c.econ && c.econ !== before, 8000, 'econ_state after hello');
  }
  return holderId;
}

/** An ECON action with a fresh req (the clock moves 250 ms so the per-holder bucket refills). -> its econ_result */
export async function send(ctx, c, msg) {
  ctx.advance(250);
  const req = msg.req || newReq();
  c.send({ ...msg, req });
  return c.result(req);
}

/** Level 5 and a declared major, through YEAR's store (setup). */
export function declare(ctx, holderId, deptId) {
  ctx.year.store.grantDeed(holderId, 'q:test-level', 5000, 0, ctx.clock);
  assert.ok(ctx.year.store.stateOf(holderId).totalXp >= totalXpForLevel(5));
  const r = ctx.year.store.declareDepartment(holderId, deptId, 5, ctx.clock);
  assert.equal(r.ok, true, r.code);
}

/** Teleport 10 m west of (x, z), then walk there on foot (the server's accepted position, the hub ticking). */
export async function moveAndWalk(ctx, c, x, z) {
  ctx.advance(2500);
  c.send({ t: 'tp', to: [x - 10, z] });
  await sleep(25);
  c.send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: ++c.seq });
  await sleep(25);
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    c.send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++c.seq });
    await sleep(15);
    ctx.hub.tickOnce();
  }
}

export const count = (ctx, sql, ...args) => Number(ctx.year.store.db.prepare(sql).get(...args).n);
export const itemsOf = (st, kind) => st.items.filter((i) => i.kind === kind);
export const qtyOf = (st, kind) => itemsOf(st, kind).reduce((s, i) => s + i.qty, 0);
export const clean = (ctx) => assert.deepEqual(ctx.econ.store.checkInvariants(), [], 'invariants');
