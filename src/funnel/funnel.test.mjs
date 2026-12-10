// node --test src/funnel/funnel.test.mjs: the first-session funnel's client (src/funnel/index.js), its link.js seam, the
// shared contract (shared/funnel.js), and one end-to-end page over real sockets against the presence server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import {
  FUNNEL_CLIENT_ALLOWED, FUNNEL_FAIL_REASONS, FUNNEL_LABELS, FUNNEL_LOAD_BUCKETS, FUNNEL_MILESTONES, FUNNEL_SERVER_ONLY, bucketLoadMs,
  clampLoadMs, hasOnlyKeys, isClientMilestone, newFunnelSid, parseFunnelEv, parseFunnelHandoff, parseFunnelOpen, renoDayOf, funnelDayBefore,
  validSid,
} from '../../shared/funnel.js';
import { createFunnelClient, hasPriorPlay, sameHostProbe, initFunnel, getFunnel, funnelMark, _resetFunnel } from './index.js';
import { createLink } from '../net/link.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what = 'condition', ms = 15_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await sleep(10); }
  assert.fail('timeout waiting for ' + what);
}

class MemStorage {
  constructor(init = {}) { this.m = new Map(Object.entries(init)); this.writes = 0; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.writes++; this.m.set(k, String(v)); }
  removeItem(k) { this.writes++; this.m.delete(k); }
}
class BlockedStorage {
  getItem() { throw new Error('SecurityError'); }
  setItem() { throw new Error('SecurityError'); }
  removeItem() { throw new Error('SecurityError'); }
}

/** A fake browser WebSocket: records frames; the test opens/closes it. */
function fakeWSClass() {
  const all = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.frames = []; this.closedWith = null; all.push(this); }
    send(s) { this.frames.push(JSON.parse(s)); }
    close(code) { this.closedWith = code ?? 1005; this.readyState = 3; this.onclose?.({ code: this.closedWith }); }
    open() { this.readyState = 1; this.onopen?.(); }
    drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
  }
  FakeWS.all = all;
  return FakeWS;
}

/** A fake net: on/emit like link.js. */
function fakeNet() {
  const hs = new Map();
  const out = [];
  return {
    out,
    on(ev, cb) { if (!hs.has(ev)) hs.set(ev, new Set()); hs.get(ev).add(cb); return () => hs.get(ev).delete(cb); },
    emit(ev, p) { for (const cb of [...(hs.get(ev) || [])]) cb(p); },
    cfg(on = true) { this.emit('welcome', {}); this.emit('funnel_cfg', { on, send: (o) => { out.push(o); return true; } }); },
  };
}

const PAGE = { host: 'campus.example', protocol: 'https:' };
const URL_SAME = 'wss://campus.example/ws';
const healthOn = async () => ({ ok: true, json: async () => ({ ok: true, funnel: true }) });
const healthOff = async () => ({ ok: true, json: async () => ({ ok: true, players: 3 }) });
const timers = () => {
  const list = [];
  return {
    list,
    setTimeout: (fn, ms) => { const h = { fn, ms, done: false }; list.push(h); return h; },
    clearTimeout: (h) => { if (h) h.done = true; },
    run() { for (const h of [...list]) if (!h.done) { h.done = true; h.fn(); } },
  };
};

// ---- shared contract ----

test('shared/funnel.js: 34 ordered milestones (PLAY_FIRST added first_reward and save_prompt, FIRST_CLASS first_course, sign-up signup_code_sent, CAMPUS_GUIDE guide_talk and guide_chat), disjoint server/client sets, buckets, strict parsers', () => {
  assert.equal(FUNNEL_MILESTONES.length, 34);
  assert.equal(FUNNEL_MILESTONES[0], 'page_open');
  assert.equal(FUNNEL_MILESTONES[33], 'returned_next_day');
  assert.deepEqual(FUNNEL_MILESTONES.slice(8, 17), ['tut:walk', 'tut:camera', 'tut:run', 'tut:jump', 'tut:broom-mount', 'tut:broom-fly', 'tut:broom-land', 'tut:done', 'tut:skipped']);
  for (const m of FUNNEL_SERVER_ONLY) assert.equal(FUNNEL_CLIENT_ALLOWED.includes(m), false, m);
  assert.equal(FUNNEL_CLIENT_ALLOWED.includes('page_open'), false);
  assert.equal(FUNNEL_CLIENT_ALLOWED.includes('returned_next_day'), false);
  assert.equal(FUNNEL_SERVER_ONLY.length + FUNNEL_CLIENT_ALLOWED.length + 2, 34);
  assert.deepEqual(FUNNEL_LOAD_BUCKETS, ['lt_3s', '3s_6s', '6s_10s', '10s_20s', 'gte_20s']);
  assert.deepEqual(FUNNEL_FAIL_REASONS, ['webgl_unsupported', 'asset_error', 'ws_disconnect_before_ready']);
  const cases = [[0, 'lt_3s'], [2999, 'lt_3s'], [3000, '3s_6s'], [5999, '3s_6s'], [6000, '6s_10s'], [9999, '6s_10s'], [10_000, '10s_20s'], [19_999, '10s_20s'], [20_000, 'gte_20s'], [9e9, 'gte_20s'], [-5, 'lt_3s']];
  for (const [ms, b] of cases) assert.equal(bucketLoadMs(ms), b, String(ms));
  assert.equal(bucketLoadMs(NaN), null);
  assert.equal(bucketLoadMs('100'), null);
  assert.equal(clampLoadMs(700_000), 600_000);
  assert.ok(validSid(newFunnelSid()));
  assert.equal(newFunnelSid().length, 24);
  assert.equal(validSid('ABCDEF0123456789'), false);
  assert.equal(validSid('0123456789abcde'), false);
  assert.equal(hasOnlyKeys({ a: 1 }, ['a', 'b']), true);
  assert.equal(hasOnlyKeys({ c: 1 }, ['a']), false);
  assert.equal(hasOnlyKeys([], ['a']), false);
  const sid = newFunnelSid();
  assert.deepEqual(parseFunnelOpen({ t: 'funnel_open', sid, device: 'phone', isNew: true }), { sid, device: 'phone', isNew: true, resuming: false, firstDay: null });
  assert.equal(parseFunnelOpen({ t: 'funnel_open', sid, device: 'phone', isNew: true, ip: '1.2.3.4' }), null);
  assert.equal(parseFunnelOpen({ t: 'funnel_open', sid, device: 'phone', isNew: true, firstDay: '2026-02-30' }), null);
  assert.equal(parseFunnelEv({ t: 'funnel_ev', m: 'first_move' }), null);
  assert.equal(parseFunnelEv({ t: 'funnel_ev', m: 'tut:walk' }).m, 'tut:walk');
  assert.equal(parseFunnelEv({ t: 'funnel_ev', m: 'world_ready', loadMs: 1234.4 }).loadMs, 1234);
  assert.equal(parseFunnelHandoff({ t: 'funnel_handoff', sid, device: 'desktop', isNew: false, loadMs: Infinity }), null);
  assert.equal(funnelDayBefore('2026-03-01'), '2026-02-28');
  assert.equal(renoDayOf(Date.UTC(2026, 11, 9, 7, 59)), '2026-12-08'); // 23:59 Reno
  assert.equal(renoDayOf(Date.UTC(2026, 11, 9, 8, 0)), '2026-12-09');
});

test('helpers: same-host probe only for one host and matching scheme; prior play from onboarding saves', () => {
  assert.equal(sameHostProbe(URL_SAME, PAGE), true);
  assert.equal(sameHostProbe('ws://127.0.0.1:8510/ws', { host: '127.0.0.1:5173', protocol: 'http:' }), false); // two-port dev/QA
  assert.equal(sameHostProbe('ws://campus.example/ws', PAGE), false);
  assert.equal(sameHostProbe(null, PAGE), false);
  assert.equal(hasPriorPlay(new MemStorage({ 'unr.onboard.v1': JSON.stringify({ created: true }) })), true);
  assert.equal(hasPriorPlay(new MemStorage({ 'unr.onboard.v1': JSON.stringify({ created: false }) })), false);
  assert.equal(hasPriorPlay(new MemStorage({ 'unr.progress.v1': '{}' })), true);
  assert.equal(hasPriorPlay(new BlockedStorage()), false);
  assert.equal(hasPriorPlay(null), false);
});

// ---- silence when off ----

test('off: a two-port stack never fetches /health; no cfg after welcome -> off; nothing sent, nothing stored', async () => {
  let fetches = 0;
  const ls = new MemStorage(), ss = new MemStorage();
  const WS = fakeWSClass();
  const tm = timers();
  const f = createFunnelClient({
    presenceUrl: 'ws://127.0.0.1:8510/ws', location: { host: '127.0.0.1:5173', protocol: 'http:' }, storage: ls, tabStorage: ss,
    fetch: async () => { fetches++; return healthOn(); }, WS, setTimeout: tm.setTimeout, clearTimeout: tm.clearTimeout,
  });
  assert.equal(await f.probeHealth(), false);
  assert.equal(fetches, 0);
  f.mark('onb_welcome');
  f.worldReady();
  f.fail('asset_error');
  const net = fakeNet();
  f.attachNet(net);
  net.emit('welcome', {});
  tm.run(); // no funnel_cfg within the wait: off for this page
  assert.equal(f.state, 'off');
  net.emit('funnel_cfg', { on: true, send: (o) => { net.out.push(o); return true; } }); // too late: stays off
  assert.equal(net.out.length, 0);
  assert.equal(WS.all.length, 0);
  assert.equal(ls.writes + ss.writes, 0);
});

test('off: same host but /health without funnel -> no probe, no storage; blocked storage and failing fetch never throw', async () => {
  const ls = new MemStorage(), ss = new MemStorage();
  const WS = fakeWSClass();
  const f = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: ls, tabStorage: ss, fetch: healthOff, WS });
  assert.equal(await f.probeHealth(), false);
  f.mark('onb_welcome');
  assert.equal(WS.all.length, 0);
  assert.equal(ls.writes + ss.writes, 0);
  const g = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: new BlockedStorage(), tabStorage: new BlockedStorage(), fetch: async () => { throw new Error('offline'); }, WS });
  assert.equal(await g.probeHealth(), false);
  g.mark('tut:walk');
  g.fail('webgl_unsupported');
  assert.equal(WS.all.length, 0);
  // blocked storage with the funnel on: still no error, the page just cannot resume after a reload
  const h = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: new BlockedStorage(), tabStorage: new BlockedStorage(), fetch: healthOn, WS });
  assert.equal(await h.probeHealth(), true);
  assert.equal(h.isNew, true);
});

// ---- on ----

test('on (same host): probe funnel_open, storage written, buffered milestones flushed after the handoff, probe closed 1000', async () => {
  const ls = new MemStorage(), ss = new MemStorage();
  const WS = fakeWSClass();
  let t = 1000;
  const f = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: ls, tabStorage: ss, fetch: healthOn, WS, isMobile: true, now: () => t, bootStartMs: 1000, dateNow: () => Date.UTC(2026, 11, 8, 20) });
  assert.equal(f.isNew, true);
  assert.equal(await f.probeHealth(), true);
  assert.equal(WS.all.length, 1);
  const probe = WS.all[0];
  probe.open();
  assert.deepEqual(probe.frames, [{ t: 'funnel_open', sid: f.sid, device: 'phone', isNew: true }]);
  assert.deepEqual(JSON.parse(ss.getItem('unr.funnel.sid')), { sid: f.sid, cohortDay: '2026-12-08' });
  assert.deepEqual(JSON.parse(ls.getItem('unr.funnel.v1')), { firstDay: '2026-12-08', done: false, retSent: false });
  t = 8200;
  f.worldReady();
  f.mark('onb_welcome');
  f.mark('onb_welcome'); // once
  f.mark('first_move');  // server-only: never sent by a client
  f.mark('onb_step1');
  const net = fakeNet();
  f.attachNet(net);
  net.cfg();
  assert.deepEqual(net.out[0], { t: 'funnel_handoff', sid: f.sid, device: 'phone', isNew: false, resuming: true, loadMs: 7200 });
  assert.deepEqual(net.out.slice(1), [{ t: 'funnel_ev', m: 'onb_welcome' }, { t: 'funnel_ev', m: 'onb_step1' }]);
  assert.equal(probe.closedWith, 1000);
  f.mark('tut:walk');
  assert.deepEqual(net.out.at(-1), { t: 'funnel_ev', m: 'tut:walk' });
  // a reconnect of the game socket: one handoff again (resuming), nothing re-sent
  net.cfg();
  assert.deepEqual(net.out.at(-1), { t: 'funnel_handoff', sid: f.sid, device: 'phone', isNew: false, resuming: true, loadMs: 7200 });
  assert.equal(WS.all.length, 1);
});

test('on (two-port): no probe; the first handoff is isNew and carries the load time', () => {
  const ls = new MemStorage(), ss = new MemStorage();
  const f = createFunnelClient({ presenceUrl: 'ws://127.0.0.1:8510/ws', location: { host: '127.0.0.1:5173', protocol: 'http:' }, storage: ls, tabStorage: ss, now: () => 2500, bootStartMs: 0 });
  f.worldReady();
  f.mark('onb_visitor');
  const net = fakeNet();
  f.attachNet(net);
  net.cfg();
  assert.deepEqual(net.out, [
    { t: 'funnel_handoff', sid: f.sid, device: 'desktop', isNew: true, loadMs: 2500 },
    { t: 'funnel_ev', m: 'onb_visitor' },
  ]);
  assert.ok(ss.getItem('unr.funnel.sid'));
});

test('load failures: no WebGL reported on the probe (open then fail, then closed); a dropped probe reopens with the same sid', async () => {
  const WS = fakeWSClass();
  const tm = timers();
  const f = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: new MemStorage(), tabStorage: new MemStorage(), fetch: healthOn, WS, setTimeout: tm.setTimeout, clearTimeout: tm.clearTimeout });
  f.fail('webgl_unsupported'); // before /health answered: kept
  await f.probeHealth();
  WS.all[0].open();
  assert.deepEqual(WS.all[0].frames.map((x) => x.t), ['funnel_open', 'funnel_fail']);
  assert.equal(WS.all[0].frames[1].reason, 'webgl_unsupported');
  tm.run();
  assert.equal(WS.all[0].closedWith, 1000);

  const WS2 = fakeWSClass();
  const tm2 = timers();
  const g = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: new MemStorage(), tabStorage: new MemStorage(), fetch: healthOn, WS: WS2, setTimeout: tm2.setTimeout, clearTimeout: tm2.clearTimeout });
  await g.probeHealth();
  WS2.all[0].open();
  WS2.all[0].drop(1006);
  tm2.run();
  assert.equal(WS2.all.length, 2);
  WS2.all[1].open();
  assert.deepEqual(WS2.all[1].frames, [
    { t: 'funnel_open', sid: g.sid, device: 'desktop', isNew: false, resuming: true },
    { t: 'funnel_fail', sid: g.sid, device: 'desktop', reason: 'ws_disconnect_before_ready' },
  ]);
  // after the campus is up nothing is a load failure
  g.worldReady();
  g.fail('asset_error');
  assert.equal(WS2.all[1].frames.length, 2);
});

test('reload (sign-up restart): the tab id carries on as resuming; a returning visitor sends firstDay once and marks nothing', async () => {
  const ss = new MemStorage({ 'unr.funnel.sid': JSON.stringify({ sid: 'abcdef0123456789abcdef01', cohortDay: '2026-12-08' }) });
  const ls = new MemStorage({ 'unr.funnel.v1': JSON.stringify({ firstDay: '2026-12-08', done: false, retSent: false }) });
  const WS = fakeWSClass();
  const f = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: ls, tabStorage: ss, fetch: healthOn, WS, hasSession: true });
  assert.equal(f.resuming, true);
  assert.equal(f.isNew, false);
  await f.probeHealth();
  WS.all[0].open();
  assert.deepEqual(WS.all[0].frames[0], { t: 'funnel_open', sid: 'abcdef0123456789abcdef01', device: 'desktop', isNew: false, resuming: true });

  // the next day, a new tab: v1 exists, no tab id -> a returning visitor
  const ls2 = new MemStorage({ 'unr.funnel.v1': JSON.stringify({ firstDay: '2026-12-08', done: false, retSent: false }) });
  const ss2 = new MemStorage();
  const WS2 = fakeWSClass();
  const g = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: ls2, tabStorage: ss2, fetch: healthOn, WS: WS2, dateNow: () => Date.UTC(2026, 11, 9, 20) });
  assert.equal(g.isNew, false);
  assert.equal(g.firstSession, false);
  await g.probeHealth();
  assert.equal(WS2.all.length, 0); // no probe for a returning visitor
  assert.equal(JSON.parse(ls2.getItem('unr.funnel.v1')).done, true);
  assert.equal(ss2.getItem('unr.funnel.sid'), null);
  g.mark('tut:walk');
  const net = fakeNet();
  g.attachNet(net);
  net.cfg();
  assert.equal(net.out.length, 1);
  assert.equal(net.out[0].t, 'funnel_handoff');
  assert.equal(net.out[0].isNew, false);
  assert.equal(net.out[0].firstDay, '2026-12-08');
  assert.ok(validSid(net.out[0].sid));
  net.emit('funnel_ack', { t: 'funnel_ack' });
  assert.deepEqual(JSON.parse(ls2.getItem('unr.funnel.v1')), { firstDay: '2026-12-08', done: true, retSent: true });
  net.cfg();
  assert.equal(net.out.at(-1).firstDay, undefined); // sent once

  // a browser that played before the funnel existed: never new, nothing stored
  const ls3 = new MemStorage({ 'unr.onboard.v1': JSON.stringify({ created: true }) });
  const h = createFunnelClient({ presenceUrl: URL_SAME, location: PAGE, storage: ls3, tabStorage: new MemStorage(), fetch: healthOn, WS: fakeWSClass() });
  assert.equal(h.isNew, false);
  await h.probeHealth();
  assert.equal(ls3.getItem('unr.funnel.v1'), null);
});

test('next-day return: a same-day second tab sends no firstDay and keeps retSent false; the next day sends it once', () => {
  const ls = new MemStorage();
  const twoPort = { presenceUrl: 'ws://127.0.0.1:8510/ws', location: { host: '127.0.0.1:5173', protocol: 'http:' }, storage: ls };
  const day1 = () => Date.UTC(2026, 11, 8, 20); // 12:00 Reno, 2026-12-08
  const ack = (net) => net.emit('funnel_ack', { t: 'funnel_ack' });

  // Day 1, first tab: a new visitor
  const a = createFunnelClient({ ...twoPort, tabStorage: new MemStorage(), dateNow: day1 });
  assert.equal(a.isNew, true);
  const na = fakeNet();
  a.attachNet(na);
  na.cfg();
  assert.equal(na.out[0].isNew, true);
  assert.equal(na.out[0].firstDay, undefined);
  ack(na);
  assert.deepEqual(JSON.parse(ls.getItem('unr.funnel.v1')), { firstDay: '2026-12-08', done: false, retSent: false });

  // Day 1, a second tab (later the same Reno day): not a return
  const b = createFunnelClient({ ...twoPort, tabStorage: new MemStorage(), dateNow: () => Date.UTC(2026, 11, 9, 7, 30) }); // 23:30 Reno
  assert.equal(b.firstSession, false);
  const nb = fakeNet();
  b.attachNet(nb);
  nb.cfg();
  assert.equal(nb.out.length, 1);
  assert.equal(nb.out[0].t, 'funnel_handoff');
  assert.equal('firstDay' in nb.out[0], false);
  ack(nb);
  nb.cfg(); // a reconnect on the same day: still nothing
  assert.equal('firstDay' in nb.out.at(-1), false);
  ack(nb);
  assert.deepEqual(JSON.parse(ls.getItem('unr.funnel.v1')), { firstDay: '2026-12-08', done: true, retSent: false });

  // Day 2: the real return carries firstDay; the ack spends it
  const c = createFunnelClient({ ...twoPort, tabStorage: new MemStorage(), dateNow: () => Date.UTC(2026, 11, 9, 20) });
  const nc = fakeNet();
  c.attachNet(nc);
  nc.cfg();
  assert.equal(nc.out[0].firstDay, '2026-12-08');
  ack(nc);
  assert.deepEqual(JSON.parse(ls.getItem('unr.funnel.v1')), { firstDay: '2026-12-08', done: true, retSent: true });

  // Day 3: never sent again
  const d = createFunnelClient({ ...twoPort, tabStorage: new MemStorage(), dateNow: () => Date.UTC(2026, 11, 10, 20) });
  const nd = fakeNet();
  d.attachNet(nd);
  nd.cfg();
  assert.equal('firstDay' in nd.out[0], false);
  assert.deepEqual(JSON.parse(ls.getItem('unr.funnel.v1')), { firstDay: '2026-12-08', done: true, retSent: true });
});

test('signup_code_sent: a milestone with a label, after signup_prompt, that the sign-in dialog may report', () => {
  const i = FUNNEL_MILESTONES.indexOf('signup_code_sent');
  assert.ok(i > FUNNEL_MILESTONES.indexOf('signup_prompt'));
  assert.equal(FUNNEL_LABELS.signup_code_sent, 'Sign-up code sent');
  assert.ok(FUNNEL_CLIENT_ALLOWED.includes('signup_code_sent'));
  assert.equal(isClientMilestone('signup_code_sent'), true);
  assert.equal(FUNNEL_SERVER_ONLY.includes('signup_code_sent'), false);
});

test('page singleton: funnelMark before init is a no-op; initFunnel is idempotent', () => {
  _resetFunnel();
  funnelMark('tut:walk');
  assert.equal(getFunnel(), null);
  const a = initFunnel({ storage: new MemStorage(), tabStorage: new MemStorage() });
  const b = initFunnel({ storage: new MemStorage(), tabStorage: new MemStorage() });
  assert.equal(a, b);
  funnelMark('tut:walk');
  _resetFunnel();
});

// ---- end to end: link.js + the presence server ----

test('end to end over real sockets: link.js funnel_cfg seam, handoff, milestones counted by the server', async (t) => {
  const { startServer } = await import('../../server/core/testkit.js');
  const { attachStats } = await import('../../server/stats/index.js');
  const dir = mkdtempSync(join(tmpdir(), 'funnel-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const srv = await startServer(t);
  const stats = attachStats(srv.hub, { DATA_DIR: dir, STATS_ENABLED: '1', FUNNEL_STATS: '1' }, { flushIntervalMs: 0, latestIntervalMs: 0, latestFile: null, funnel: { sweepMs: 0 } });
  t.after(() => stats.close());
  const f = createFunnelClient({ presenceUrl: srv.url, location: { host: 'elsewhere:5173', protocol: 'http:' }, storage: new MemStorage(), tabStorage: new MemStorage(), now: () => 4500, bootStartMs: 0 });
  f.worldReady();
  f.mark('onb_welcome');
  const link = createLink({ url: srv.url, WS: WebSocket, getLook: () => ({ skin: 0xc08060, hair: 0x202020, top: 0x3355aa, bottom: 0x222222, shoes: 0x111111, hairStyle: 'short', hat: 'none' }), storage: new MemStorage() });
  f.attachNet(link);
  link.connect();
  t.after(() => link.close());
  await until(() => f.state === 'on' && f.sent.length >= 2, 'handoff');
  f.mark('tut:walk');
  // the link's sender only carries funnel_* frames
  let sender = null;
  link.on('funnel_cfg', (ev) => { sender = ev.send; });
  link.close();
  await until(() => srv.hub.conns.size === 0, 'closed');
  link.connect();
  await until(() => sender !== null, 'cfg again');
  assert.equal(sender({ t: 'chat', ch: 'campus', text: 'x' }), false);
  await sleep(50);
  stats.flush();
  const db = new DatabaseSync(join(dir, 'stats.sqlite'), { readOnly: true });
  t.after(() => db.close());
  const rows = Object.fromEntries(db.prepare('SELECT milestone, SUM(count) AS n FROM stats_funnel_daily GROUP BY milestone').all().map((r) => [r.milestone, Number(r.n)]));
  assert.deepEqual(rows, { page_open: 1, world_ready: 1, onb_welcome: 1, 'tut:walk': 1 });
  assert.deepEqual(db.prepare('SELECT bucket, count FROM stats_funnel_load').all().map((r) => [r.bucket, Number(r.count)]), [['3s_6s', 1]]);
});
