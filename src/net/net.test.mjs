// node --test src/net/   (uses the fake server in devserver.mjs; no browser, no THREE)
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { sampleAt, pushSample, Clock, wrapPi } from './interp.js';
import { createLink } from './link.js';
import { startDevServer } from './devserver.mjs';
import { EMOTES, PHRASES } from '../../shared/protocol.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// How long a test waits for something that must happen. Only a failing test waits this long; it is generous because a
// loaded machine (many agents, many test files at once) runs timers and sockets late (issue #44).
const WAIT_MS = 15_000;
async function until(fn, ms = WAIT_MS, what = 'condition') {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await sleep(20); }
  assert.fail('timeout waiting for ' + what);
}
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x0b1e33, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none' };
// Ports (issue #44): never a random number, which can belong to another server on a shared machine. A server the test
// starts itself listens on port 0 and reads the port back. startDevServer cannot report a port-0 bind, so it gets a port
// the kernel has just handed out (bind 0, read, close).
async function freePort() {
  const s = net.createServer();
  s.listen(0, '127.0.0.1'); await once(s, 'listening');
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}
async function wsServer(t) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/ws' });
  await once(wss, 'listening');
  // drop whoever is still connected first: close() waits for every socket, and a failed test leaves its link open
  t.after(() => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }));
  return { wss, url: `ws://127.0.0.1:${wss.address().port}/ws` };
}
const S = (t, x, z, h = 0, sp = 0, st = 0) => ({ t, x, y: 0, z, h, sp, st });

test('interp: linear inside, hold before, extrapolate gently after, snap on teleport', () => {
  const b = []; pushSample(b, S(1000, 0, 0)); pushSample(b, S(1100, 1, 0)); pushSample(b, S(1200, 2, 0));
  assert.equal(sampleAt(b, 1050).x, 0.5);
  assert.equal(sampleAt(b, 900).x, 0);
  const e = sampleAt(b, 1300, {}); assert.ok(e.extrapolating && e.x > 2 && e.x < 3.1, 'extrapolates ' + e.x);
  const far = sampleAt(b, 5000, {}); assert.ok(far.x < 2 + 0.3 * 10 + 0.01 && far.sp === 0, 'near extrapolation is capped');
  pushSample(b, S(1300, 100, 0)); // teleport: > 30 m
  assert.equal(sampleAt(b, 1250).x, 2, 'holds the old position until the jump sample');
  assert.equal(sampleAt(b, 1300).x, 100);
});
test('interp: far players (1 Hz) extrapolate up to 1.5 s', () => {
  const b = []; pushSample(b, S(0, 0, 0)); pushSample(b, S(1000, 5, 0));
  const s = sampleAt(b, 1800, {}); assert.ok(s.far && s.extrapolating && s.x > 7.5 && s.x < 9.1, 'x=' + s.x);
  assert.ok(sampleAt(b, 60000, {}).x < 5 + 5 * 1.5 * 0.75 + 0.01);
});
test('interp: heading takes the short way round', () => {
  const b = []; pushSample(b, S(0, 0, 0, 6.2)); pushSample(b, S(100, 0, 0, 0.1));
  const h = sampleAt(b, 50).h; assert.ok(Math.abs(wrapPi(h - 6.2 - 0.0919)) < 0.2 || Math.abs(wrapPi(h)) < 0.2, 'h=' + h);
});
test('interp: out of order and duplicate samples are ignored/replaced', () => {
  const b = []; pushSample(b, S(100, 1, 0)); pushSample(b, S(50, 9, 0)); pushSample(b, S(100, 2, 0));
  assert.equal(b.length, 1); assert.equal(b[0].x, 2);
});
test('clock: unwraps the u32 server time and follows lowest latency', () => {
  const c = new Clock(); c.init(2 ** 32 - 50, 0);          // just before the u32 wrap
  const t = c.observe((2 ** 32 + 40) >>> 0, 100);           // header wrapped to 40
  assert.ok(t > 2 ** 32 && Math.abs(t - (2 ** 32 + 40)) < 1, 't=' + t);
});

test('off: no url means nothing happens', async () => {
  const l = createLink({ url: null, getLook: () => LOOK });
  l.connect(); l.sendState({ x: 0, y: 0, z: 0, heading: 0, speed: 0, mode: 'walk' }); l.emote('wave');
  assert.equal(l.state, 'off'); assert.equal(l.count, 1); assert.equal(l.players.size, 0);
});

test('two clients see each other, emote and phrase relay, corrections, teleport, reconnect', async (t) => {
  const p = await freePort();
  const srv = startDevServer({ port: p });
  t.after(() => srv.close());
  const url = `ws://127.0.0.1:${p}/ws`;
  const a = createLink({ url, getLook: () => LOOK }), b = createLink({ url, getLook: () => LOOK });
  t.after(() => { a.close(); b.close(); });
  a.connect(); b.connect();
  await until(() => a.state === 'online' && b.state === 'online', WAIT_MS, 'online');
  assert.ok(a.selfId && b.selfId && a.selfId !== b.selfId); assert.match(a.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  await until(() => a.count === 2 && b.count === 2, WAIT_MS, 'count');
  assert.deepEqual(a.features, { chat: false, pm: false, stream: false, auth: false });

  const pl = (x, z, extra = {}) => ({ x, y: 5, z, heading: 1, speed: 3, mode: 'walk', grounded: true, ...extra });
  a.sendState(pl(10, 20)); b.sendState(pl(-30, 40));
  await until(() => a.players.get(b.selfId)?.hasPos && b.players.get(a.selfId)?.hasPos, WAIT_MS, 'snapshots');
  // under load the first snapshot can predate the server applying our state (it then says 0,0), and only that first
  // snapshot is written to x/z directly: later ones go to the interpolation buffer, which no frame loop drains here.
  // So wait for the position in the newest buffered sample (as the teleport check below does).
  const lastA = () => b.players.get(a.selfId)?.buf.at(-1);
  await until(() => { const q = lastA(); return q && Math.abs(q.x - 10) < 0.11 && Math.abs(q.z - 20) < 0.11; }, WAIT_MS, 'position 10,20 seen by b');
  const seenA = b.players.get(a.selfId);
  assert.equal(seenA.name, a.name); assert.equal(seenA.look.top, LOOK.top);

  // emote + phrase
  const got = [];
  b.on('emote', (e) => got.push(['emote', e.e])); b.on('phrase', (e) => got.push(['phrase', e.text]));
  a.emote('wave'); await sleep(300); a.phrase(3);
  await until(() => got.length === 2, WAIT_MS, 'em+ph ' + JSON.stringify(got));
  assert.deepEqual(got, [['emote', 'wave'], ['phrase', PHRASES[3]]]);
  assert.equal(seenA.emote, 'wave'); assert.equal(seenA.bubble.text, PHRASES[3]);
  assert.equal(a.self.bubble.text, PHRASES[3], 'own bubble set locally');
  assert.ok(!a.emote('nonsense') && !a.phrase(99));

  // forged jump is corrected, back to the accepted position
  let corr = null; a.onCorrection = (x, y, z) => { corr = [x, y, z]; };
  await sleep(150); a.sendState(pl(11, 20)); await sleep(150);
  a.sendState(pl(900, 20));
  await until(() => corr, WAIT_MS, 'correction');
  assert.ok(Math.abs(corr[0] - 11) < 0.01, 'corrected to ' + corr);

  // announced teleport is honoured
  corr = null; a.teleport(300, -200); await sleep(60);
  a.sendState(pl(305, -195));
  await sleep(500);
  assert.equal(corr, null, 'teleport accepted');
  await until(() => Math.abs(b.players.get(a.selfId).buf.at(-1).x - 305) < 0.2, WAIT_MS, 'teleported position seen');

  // leave
  const left = []; b.on('leave', (pp) => left.push(pp.id));
  const aid = a.selfId; a.close();
  await until(() => left.includes(aid), WAIT_MS, 'leave');
  assert.equal(b.players.has(aid), false);
  await until(() => b.count === 1, WAIT_MS, 'count drops');

  // server drops everyone: client goes 'retrying' and comes back by itself
  const states = []; b.on('state', (s) => states.push(s));
  for (const c of [...srv.conns.values()]) c.ws.terminate();
  await until(() => states.includes('retrying'), WAIT_MS, 'retrying');
  await until(() => b.state === 'online', WAIT_MS, 'reconnected');
  assert.ok(b.selfId);
});

test('unreachable server: retrying with backoff, no throw; err codes hold off longer', async (t) => {
  // A port nothing can answer on: our own listener resets every connection, so no other server can hold that port
  // meanwhile (a random or freed port can be taken). To the WebSocket this is what a refused connection is: an error,
  // then close 1006, never open.
  const dead = net.createServer((sock) => sock.resetAndDestroy());
  dead.listen(0, '127.0.0.1'); await once(dead, 'listening');
  t.after(() => new Promise((r) => dead.close(r)));
  const l = createLink({ url: `ws://127.0.0.1:${dead.address().port}/ws`, getLook: () => LOOK, rand: () => 0.5 });
  t.after(() => l.close());
  l.connect();
  await until(() => l.state === 'retrying', WAIT_MS, 'retrying');
  const first = l.nextRetryMs;
  assert.ok(first >= 600 && first <= 1500, 'first delay ' + first);
  l.close(); assert.equal(l.state, 'off');

  // server that says "full"
  const { wss, url } = await wsServer(t);
  wss.on('connection', (ws) => ws.on('message', () => { ws.send(JSON.stringify({ t: 'err', code: 'full' })); ws.close(1013); }));
  const f = createLink({ url, getLook: () => LOOK, rand: () => 0.5 });
  t.after(() => f.close());
  f.connect();
  await until(() => f.lastErr === 'full' && f.state === 'retrying', WAIT_MS, 'full');
  assert.ok(f.nextRetryMs >= 18000, 'full backs off long: ' + f.nextRetryMs);
});

test('features toggle and fake chat events reach the client', async (t) => {
  const p = await freePort();
  const srv = startDevServer({ port: p, chat: true, pm: false });
  t.after(() => srv.close());
  const a = createLink({ url: `ws://127.0.0.1:${p}/ws`, getLook: () => LOOK });
  t.after(() => a.close());
  const ev = []; a.on('features', (f) => ev.push(['features', f.chat, f.pm])); a.on('chat', (m) => ev.push(['chat', m.text])); a.on('auth', (m) => ev.push(['auth', m.state]));
  a.connect(); await until(() => a.state === 'online');
  assert.equal(a.chat.pm('x', 'hi'), false, 'pm disabled');
  a.auth.start('student@unr.edu'); a.auth.code('student@unr.edu', '123456');
  await until(() => a.auth.account, WAIT_MS, 'signed in');
  a.chat.send('campus', 'hello <b>world</b>');
  await until(() => ev.some((e) => e[0] === 'chat'), WAIT_MS, 'chat echo');
  assert.deepEqual(ev.find((e) => e[0] === 'chat'), ['chat', 'hello <b>world</b>']);
  srv.setFeatures({ chat: false });
  await until(() => a.features.chat === false, WAIT_MS, 'features off');
  assert.equal(a.chat.send('campus', 'x'), false);
});

test('part E: hello level, lv relay, join.level, count banners; an old client\'s horse is relayed as running', async (t) => {
  const p = await freePort();
  const srv = startDevServer({ port: p, bots: 3 });
  t.after(() => srv.close());
  const url = `ws://127.0.0.1:${p}/ws`;
  const a = createLink({ url, getLook: () => ({ ...LOOK, banner: 2 }), getLevel: () => 7 }), b = createLink({ url, getLook: () => LOOK });
  t.after(() => { a.close(); b.close(); });
  const counts = []; b.on('count', (n, banners) => counts.push([n, banners]));
  a.connect(); b.connect();
  await until(() => a.state === 'online' && b.state === 'online');
  assert.equal(a.level, 7);
  const pl = (extra = {}) => ({ x: 1, y: 0, z: 1, heading: 0, speed: 0, mode: 'walk', grounded: true, ...extra });
  a.sendState(pl({ mode: 'horse', speed: 8 })); b.sendState(pl({ x: 3 }));
  await until(() => b.players.get(a.selfId)?.hasPos, WAIT_MS, 'a seen');
  const seen = b.players.get(a.selfId);
  assert.equal(seen.level, 7); assert.equal(seen.look.banner, 2);
  await until(() => seen.buf.length && (seen.buf.at(-1).st & 3) === 1, WAIT_MS, 'a horse at 8 m/s is relayed as running (mode bits 1), never as a horse (3)');
  a.setLevel(8); await until(() => seen.level === 8, WAIT_MS, 'lv');
  await until(() => counts.some(([n, bn]) => bn && bn[2] === 1), WAIT_MS, 'banner count');
});

// ---------------- review fixes (fake socket: deterministic, no server) ----------------
class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeWS.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; queueMicrotask(() => this.onclose?.({ code })); }
  srv(obj) { this.onmessage?.({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) }); }
  sentOf(t) { return this.sent.filter((m) => m.t === t); }
}
const memStore = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
async function fakeOnline(opts = {}, welcome = {}) {
  FakeWS.all.length = 0;
  const l = createLink({ url: 'ws://campus.test:8510/ws', getLook: () => LOOK, WS: FakeWS, rand: () => 0.5, ...opts });
  l.connect();
  await until(() => FakeWS.all[0]?.sent.length, WAIT_MS, 'hello');
  const ws = FakeWS.all.at(-1);
  ws.srv({ t: 'welcome', id: 1, name: 'Test Fox 01', features: { chat: true, pm: false }, serverTime: Date.now(), count: 1, ...welcome });
  assert.equal(l.state, 'online');
  return { l, ws };
}

test('security: the session token is scoped to the issuing server origin', async () => {
  const st = memStore();
  st.setItem('unr-sim.session', 'legacy-token');                       // unscoped token from before the fix
  const { l, ws } = await fakeOnline({ storage: st });
  assert.equal(ws.sent[0].t, 'hello'); assert.equal(ws.sent[0].auth, undefined, 'legacy token never sent');
  assert.equal(st.m.has('unr-sim.session'), false, 'legacy key removed');
  ws.srv({ t: 'auth', state: 'signed_in', token: 'T'.repeat(43), account: { pid: 'Ab3_xY9-kLmN', name: 'Me' } });
  assert.deepEqual([...st.m.keys()], ['unr-sim.session@ws://campus.test:8510']);
  l.close();

  FakeWS.all.length = 0;                                                // same origin, other path: token goes back
  const same = createLink({ url: 'ws://campus.test:8510/other', getLook: () => LOOK, WS: FakeWS, storage: st });
  same.connect(); await until(() => FakeWS.all[0]?.sent.length, WAIT_MS, 'hello');
  assert.equal(FakeWS.all[0].sent[0].auth, 'T'.repeat(43)); same.close();

  for (const evil of ['wss://attacker.example/ws', 'ws://campus.test:8511/ws', 'wss://campus.test:8510/ws']) {
    FakeWS.all.length = 0;
    const e = createLink({ url: evil, getLook: () => LOOK, WS: FakeWS, storage: st });
    e.connect(); await until(() => FakeWS.all[0]?.sent.length, WAIT_MS, 'hello');
    assert.equal(FakeWS.all[0].sent[0].auth, undefined, 'no token to ' + evil); e.close();
  }
  // a value copied under another origin's key is refused too
  st.setItem('unr-sim.session@wss://attacker.example', st.getItem('unr-sim.session@ws://campus.test:8510'));
  FakeWS.all.length = 0;
  const e2 = createLink({ url: 'wss://attacker.example/ws', getLook: () => LOOK, WS: FakeWS, storage: st });
  e2.connect(); await until(() => FakeWS.all[0]?.sent.length, WAIT_MS, 'hello');
  assert.equal(FakeWS.all[0].sent[0].auth, undefined); e2.close();
});

test('security: ?server= is dead in a build with a built-in server; dev, or a private address in a test build', async () => {
  const { pickPresenceUrl, isPrivateHost } = await import('./index.js');
  const built = 'wss://campus.example/ws';
  assert.equal(pickPresenceUrl('wss://attacker.example/ws', built, false), built);
  assert.equal(pickPresenceUrl('wss://attacker.example/ws', null, false), null, 'offline build stays offline for public hosts');
  assert.equal(pickPresenceUrl('wss://attacker.example/ws', built, true), 'wss://attacker.example/ws', 'dev build');
  assert.equal(pickPresenceUrl(built, built, false), built);
  for (const ok of ['ws://127.0.0.1:8510/ws', 'ws://localhost:8510/ws', 'ws://100.101.2.3:8510/ws', 'ws://10.0.0.5/ws', 'ws://192.168.1.9/ws', 'ws://[::1]:8510/ws']) {
    assert.equal(pickPresenceUrl(ok, null, false), new URL(ok).href, 'test build without a built-in server: ' + ok);
    assert.equal(pickPresenceUrl(ok, built, false), built, 'public build ignores ?server=: ' + ok);
  }
  for (const h of ['100.128.0.1', '11.0.0.1', '192.169.0.1', '127.0.0.1.evil.com', 'localhost.evil.com', '300.1.1.1']) assert.equal(isPrivateHost(h), false, h);
  assert.equal(pickPresenceUrl('http://127.0.0.1/ws', built, false), built, 'only ws/wss');
});

test('chat: report forwards pid and note; history(pm) needs features.pm; block/pm by playerId; big frames pass', async () => {
  const { l, ws } = await fakeOnline();
  assert.equal(l.chat.report({ pid: 'Ab3_xY9-kLmN' + 'x'.repeat(40), note: 'n'.repeat(400), reason: 'spam' }), true);
  const r = ws.sentOf('report')[0];
  assert.equal(r.pid.length, 32); assert.equal(r.note.length, 300); assert.equal(r.reason, 'spam');
  l.chat.report({ playerId: 4, msgId: 9, reason: 'other', note: '  ' });
  assert.deepEqual(ws.sentOf('report')[1], { t: 'report', reason: 'other', playerId: 4, msgId: 9 });
  assert.equal(l.chat.report({ reason: 'spam' }), false, 'no target, nothing sent');
  assert.equal(l.chat.history('pm'), false, 'pm off');
  assert.equal(l.chat.history('campus'), true);
  ws.srv({ t: 'features', chat: false, pm: true });
  assert.equal(l.chat.history('pm'), true); assert.equal(l.chat.history('campus'), false);
  assert.deepEqual(ws.sentOf('history').map((m) => m.ch), ['campus', 'pm']);
  l.chat.block({ playerId: 7 }); l.chat.block('Ab3_xY9-kLmN'); l.chat.pm({ playerId: 7 }, 'hi');
  assert.deepEqual(ws.sentOf('block'), [{ t: 'block', playerId: 7 }, { t: 'block', id: 'Ab3_xY9-kLmN' }]);
  assert.deepEqual(ws.sentOf('pm')[0], { t: 'pm', playerId: 7, text: 'hi' });
  const got = []; l.on('history', (m) => got.push(m.items.length));
  const items = Array.from({ length: 300 }, (_, i) => ({ id: i, ch: 'campus', from: { pid: 'Ab3_xY9-kLmN', name: 'X' }, text: 'y'.repeat(200), ts: 1 }));
  const big = JSON.stringify({ t: 'history', ch: 'campus', items });
  assert.ok(big.length > 20000 && big.length < 131072, 'size ' + big.length);
  ws.srv(big); assert.deepEqual(got, [300]);
  l.close();
});

test('err keeps ref and until', async () => {
  const { l, ws } = await fakeOnline();
  const errs = []; l.on('err', (e) => errs.push(e));
  ws.srv({ t: 'err', code: 'muted', ref: 'chat', until: 1764579600000 });
  ws.srv({ t: 'err', code: 'muted', ref: 'chat', until: null });
  assert.deepEqual(errs, [{ code: 'muted', ref: 'chat', until: 1764579600000 }, { code: 'muted', ref: 'chat', until: null }]);
  l.close();
});

test('banned err / close 4001 / 4002 / 4003 stop retrying; other closes retry', async () => {
  for (const [errCode, close] of [['banned', 4002], [null, 4001], [null, 4002], [null, 4003], ['version', 1008]]) {
    const { l, ws } = await fakeOnline();
    const states = []; l.on('state', (s) => states.push(s));
    if (errCode) ws.srv({ t: 'err', code: errCode });
    ws.close(close);
    await until(() => l.state !== 'online', WAIT_MS, 'closed');
    await sleep(30);
    assert.equal(l.state, 'off', `${errCode}/${close}`); assert.ok(l.stopped, 'stopped reason');
    assert.ok(!states.includes('retrying'), 'never retried: ' + states);
    assert.equal(FakeWS.all.length, 1, 'no new socket');
    l.close();
  }
  const { l, ws } = await fakeOnline();
  ws.close(1001);
  await until(() => l.state === 'retrying', WAIT_MS, 'retrying after a restart');
  l.close();
});

test('the position the server got: net.sent follows only frames sent; a gap of more than 25 m between two counts as a jump', async () => {
  let t = 1000;
  const { l, ws } = await fakeOnline({ now: () => t });
  const pl = (x, z) => ({ x, y: 0, z, heading: 0, speed: 1, mode: 'walk', grounded: true });
  assert.equal(l.sent, null, 'nothing sent yet on this connection');
  l.sendState(pl(0, 0));
  assert.deepEqual(l.sent, { x: 0, z: 0, grounded: true });
  assert.equal(l.sentJumps, 0);
  // a congested socket skips frames: the walk goes on in the page, the server still has the first position
  ws.bufferedAmount = 100_000;
  for (let i = 1; i <= 40; i++) { t += 150; l.sendState(pl(i, 0)); }
  assert.deepEqual(l.sent, { x: 0, z: 0, grounded: true }, 'skipped frames are not what the server got');
  assert.equal(l.sentJumps, 0);
  // the next frame that goes is 40 m from the last one the server got: to the server (and so to the walk) a jump
  ws.bufferedAmount = 0;
  t += 150; l.sendState(pl(41, 0));
  assert.deepEqual(l.sent, { x: 41, z: 0, grounded: true });
  assert.equal(l.sentJumps, 1);
  t += 150; l.sendState(pl(43, 0));
  assert.equal(l.sentJumps, 1, 'a step is not a jump');
  // a new connection starts again (the server's walk does too)
  ws.srv({ t: 'welcome', id: 1, name: 'Test Fox 01', features: {}, serverTime: Date.now(), count: 1 });
  assert.equal(l.sent, null);
  l.close();
});

test('the game\'s net (createNet) shows what the quest line reads: sent, sentJumps, auth.account', async () => {
  const { createNet } = await import('./index.js');
  const n = createNet({}, { url: null });
  for (const k of ['sent', 'sentJumps']) assert.equal(typeof Object.getOwnPropertyDescriptor(n, k)?.get, 'function', k + ' follows the link');
  assert.equal(n.sent, null);
  assert.equal(n.sentJumps, 0);
  assert.equal(n.auth.account, null);
  n.dispose();
});

test('correction only when the accepted position is more than 5 m away', async () => {
  const { l, ws } = await fakeOnline();
  const corr = []; l.onCorrection = (x, y, z) => corr.push([x, y, z]);
  l.sendState({ x: 10, y: 2, z: 20, heading: 0, speed: 0, mode: 'walk' });
  ws.srv({ t: 'you', p: [12, 2, 22] });          // 2.8 m: ignore
  ws.srv({ t: 'you', p: [10, 2, 24.9] });        // 4.9 m: ignore
  assert.deepEqual(corr, []);
  ws.srv({ t: 'you', p: [16, 2, 20] });          // 6 m: snap
  assert.deepEqual(corr, [[16, 2, 20]]);
  l.close();
});

test('level pacing: one step at a time, never faster than the gap, never a jump', async (t) => {
  const gap = 80;
  let lvl = 3;
  // The link runs on the test's clock (issue #44): on a loaded machine more than a gap of real time can pass between two
  // lines of the test, so "still within the gap" is decided by a clock the test moves, not by how fast the test runs.
  let clk = 1e6;
  const { l, ws } = await fakeOnline({ getLevel: () => lvl, levelGapMs: gap, now: () => clk });
  t.after(() => l.close());
  assert.equal(ws.sent[0].level, 3); assert.equal(l.serverLevel, 3);
  const lvs = () => ws.sentOf('lv').map((m) => m.level);
  const at = [];
  const orig = ws.send.bind(ws); ws.send = (s) => { orig(s); if (JSON.parse(s).t === 'lv') at.push(clk); };
  l.setLevel(6);                                   // the local game jumped 3 -> 6 (e.g. quest rewards)
  assert.deepEqual(lvs(), [4], 'the first step goes at once');
  for (const next of [5, 6]) {
    clk += gap - 1; await sleep(gap * 2);          // the link's timer fires meanwhile; one ms short of the gap: nothing
    assert.equal(lvs().at(-1), next - 1, 'not before the gap: ' + lvs());
    clk += 1; await until(() => lvs().at(-1) === next, WAIT_MS, 'step ' + next);
  }
  assert.deepEqual(lvs(), [4, 5, 6]);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= gap, 'spaced ' + at);
  l.setLevel(7); assert.equal(ws.sentOf('lv').length, 3, 'still within the gap after lv 6');
  clk += gap;
  await until(() => ws.sentOf('lv').length === 4, WAIT_MS, 'next step after the gap');
  assert.equal(ws.sentOf('lv')[3].level, 7); assert.equal(l.serverLevel, 7);
  clk += gap * 2; await sleep(gap * 2); assert.equal(ws.sentOf('lv').length, 4, 'stops at the local level');
  l.close();
});

test('remote look key covers adventurer fields', async () => {
  const { lookKey } = await import('./render.js');
  const base = { ...LOOK, style: 'adventurer', cls: 'warden', colorway: 0, banner: 2 };
  for (const [k, v] of [['style', 'student'], ['cls', 'sage'], ['colorway', 3], ['banner', 5], ['body', 'm04']]) assert.notEqual(lookKey(base), lookKey({ ...base, [k]: v }), k);
});

test('auth: a resumed sign-in (no token) and a fresh one both store the account and the account name', async (t) => {
  const { wss, url } = await wsServer(t);
  let mode = 'resume';
  wss.on('connection', (ws) => ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.t !== 'hello') return;
    ws.send(JSON.stringify({ t: 'welcome', id: 7, name: 'Quick Fox 11', resume: 'r', features: { chat: true, pm: true }, tick: 10, serverTime: Date.now(), count: 1 }));
    const account = { pid: 'Ab3_xY9-kLmN', name: 'Swift Bison 25' };
    ws.send(JSON.stringify(mode === 'resume' ? { t: 'auth', state: 'signed_in', account } : { t: 'auth', state: 'signed_in', account, token: 'tok' }));
  }));
  for (const m of ['resume', 'fresh']) {
    mode = m;
    const l = createLink({ url, getLook: () => LOOK });
    t.after(() => l.close());
    l.connect();
    await until(() => l.account?.pid === 'Ab3_xY9-kLmN', WAIT_MS, m + ' account');
    assert.equal(l.name, 'Swift Bison 25', m + ' name');
    l.close();
  }
});

test('launch: stopped carries the reason (replaced, banned with until); features.stream; server-relayed weather', async () => {
  {
    const { l, ws } = await fakeOnline();
    const ev = []; l.on('stopped', (e) => ev.push(e));
    ws.close(4001);
    await until(() => ev.length, WAIT_MS, 'stopped');
    assert.deepEqual(ev[0], { code: 'replaced', close: 4001 });
    l.close();
  }
  {
    const { l, ws } = await fakeOnline();
    const ev = []; l.on('stopped', (e) => ev.push(e));
    ws.srv({ t: 'err', code: 'banned', until: 1764579600000 });
    ws.close(4002);
    await until(() => ev.length, WAIT_MS, 'stopped');
    assert.deepEqual(ev[0], { code: 'banned', close: 4002, until: 1764579600000 });
    l.close();
  }
  // stream only (launch: free text and PMs off): history(campus), block and report work, sending text does not
  const w = []; 
  const { l, ws } = await fakeOnline({}, { features: { chat: false, pm: false, stream: true }, weather: { code: 61, tempC: 4.5, windKmh: 12, cloud: 0.9 } });
  l.on('weather', (x) => w.push(x));
  assert.deepEqual(l.features, { chat: false, pm: false, stream: true, auth: false });
  assert.deepEqual(l.weather, { code: 61, tempC: 4.5, windKmh: 12, cloud: 0.9 });
  assert.equal(l.chat.streamEnabled, true);
  assert.equal(l.chat.history('campus'), true);
  assert.equal(l.chat.history('pm'), false);
  assert.equal(l.chat.send('campus', 'hello'), false, 'no typing while chat is off');
  assert.ok(l.chat.block('Ab3_xY9-kLmN')); assert.ok(l.chat.report({ pid: 'Ab3_xY9-kLmN', reason: 'spam' }));
  ws.srv({ t: 'weather', code: 3, tempC: 9, windKmh: 'x', cloud: 2 });
  assert.deepEqual(w.at(-1), { code: 3, tempC: 9, windKmh: null, cloud: null });
  ws.srv({ t: 'weather', code: 'rain' });
  assert.equal(w.length, 1, 'invalid reading ignored');
  ws.srv({ t: 'features', chat: 1, pm: false, stream: false });
  assert.deepEqual(l.features, { chat: false, pm: false, stream: false, auth: false }, 'only true booleans count');
  l.close();
});

test('hunt: finds add/del, pick only known tokens, bag token per origin in hello, pickErr, cleared on close', async () => {
  const mem = new Map(); const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const { l, ws } = await fakeOnline({ storage }, { hunt: { on: true, season: { id: 's1', rule: 'points' }, bag: { points: 0 } }, bagToken: 'B'.repeat(22) });
  assert.equal(l.hunt.on, true); assert.equal(l.hunt.season.id, 's1');
  assert.equal(mem.get('unr-sim.bag@ws://campus.test:8510'), JSON.stringify({ o: 'ws://campus.test:8510', t: 'B'.repeat(22) }));
  const ev = []; l.on('finds', (e) => ev.push(e)); const errs = []; l.on('pickErr', (e) => errs.push(e));
  ws.srv({ t: 'finds', add: [{ k: 'a1', kind: 'leaf', x: 1, y: 2, z: 3 }, { k: 'bad', kind: 'leaf', x: 'x', y: 0, z: 0 }, { k: 's1', kind: 'set:quad', set: 'quad', x: 4, y: 5, z: 6 }] });
  assert.deepEqual([...l.hunt.finds.keys()], ['a1', 's1']);
  assert.equal(l.hunt.pick('nope'), false, 'unknown token: nothing sent');
  assert.equal(l.hunt.pick('a1'), true); assert.deepEqual(ws.sentOf('pick'), [{ t: 'pick', k: 'a1' }]);
  ws.srv({ t: 'err', code: 'pick', k: 'a1', why: 'far' }); assert.deepEqual(errs, [{ k: 'a1', why: 'far' }]);
  ws.srv({ t: 'got', k: 'a1', kind: 'leaf', n: 1, points: 1 }); assert.ok(!l.hunt.finds.has('a1'));
  ws.srv({ t: 'finds', del: ['s1'] }); assert.equal(l.hunt.finds.size, 0);
  // mid-session hunt after sign-in / sign-out: a new bag token is stored
  ws.srv({ t: 'hunt', on: true, season: null, bag: { points: 3 }, bagToken: 'C'.repeat(22) });
  assert.equal(l.hunt.bag.points, 3); assert.equal(JSON.parse(mem.get('unr-sim.bag@ws://campus.test:8510')).t, 'C'.repeat(22));
  ws.srv({ t: 'got', k: 'zz', kind: 'leaf', n: 2, points: 1, bag: { points: 4, items: { leaf: 2 } } });
  assert.equal(l.hunt.bag.points, 4, 'got carries the whole bag');
  ws.srv({ t: 'finds', add: [{ k: 'c1', kind: 'cone', x: 0, y: 0, z: 0 }] });
  l.close();
  assert.equal(l.hunt.finds.size, 0, 'cleared when the socket goes');
  assert.deepEqual(ev.at(-1), { add: [], del: ['c1'] });
  // the next connection to the same origin sends the stored bag token, never to another origin
  const l2 = createLink({ url: 'ws://campus.test:8510/ws', getLook: () => LOOK, WS: FakeWS, rand: () => 0.5, storage });
  FakeWS.all.length = 0; l2.connect(); await until(() => FakeWS.all[0]?.sent.length, WAIT_MS, 'hello');
  assert.equal(FakeWS.all[0].sent[0].bag, 'C'.repeat(22)); l2.close();
  const l3 = createLink({ url: 'ws://other.test:8510/ws', getLook: () => LOOK, WS: FakeWS, rand: () => 0.5, storage });
  FakeWS.all.length = 0; l3.connect(); await until(() => FakeWS.all[0]?.sent.length, WAIT_MS, 'hello');
  assert.equal(FakeWS.all[0].sent[0].bag, undefined); l3.close();
});

test('sign-in works when only features.auth is on (hunt with chat and PMs off; review, Neon F2)', async () => {
  const { l, ws } = await fakeOnline({}, { features: { chat: false, pm: false, stream: true, auth: false } });
  assert.equal(l.auth.start('a@unr.edu'), false, 'no sign-in while nothing needs it');
  ws.srv({ t: 'features', chat: false, pm: false, stream: true, auth: true });
  assert.equal(l.auth.start('a@unr.edu'), true);
  assert.equal(l.auth.code('a@unr.edu', '123456'), true);
  assert.deepEqual(ws.sentOf('auth_start').map((m) => m.email), ['a@unr.edu']);
  l.close();
});

test('sign-out frame ordering (profile cleared -> auth signed_out) preserves guest link.name and drops stale profile during outTimer', async () => {
  const { l, ws } = await fakeOnline({}, { features: { chat: true, pm: true, stream: true, auth: true } });
  const profiles = [];
  l.on('profile', (p) => profiles.push(p));

  // Sign in with saved profile
  ws.srv({ t: 'profile', pid: 'acctA1234567', name: 'Can', saved: true });
  ws.srv({ t: 'auth', state: 'signed_in', account: { pid: 'acctA1234567', name: 'Swift Fox 11' }, token: 'tokA' });
  assert.equal(l.name, 'Can');
  assert.equal(l.account?.name, 'Can');

  // Initiate local sign-out -> starts outTimer
  assert.equal(l.auth.logout(), true);
  assert.equal(l.name, null);

  // In-flight non-cleared profile & name frames arriving during outTimer MUST be dropped
  ws.srv({ t: 'profile', pid: 'acctA1234567', name: 'Stale Sibling', saved: true });
  ws.srv({ t: 'name', ok: true, name: 'Secret Acct' });
  assert.equal(l.name, null, 'stale non-cleared profile and name replies dropped while outTimer active');
  assert.equal(profiles.length, 1);

  // Server detach() sends profile { cleared: true, name } BEFORE signedOut() sends auth { state: 'signed_out' }
  ws.srv({ t: 'profile', cleared: true, name: 'Gentle Moose 55' });
  assert.equal(l.name, 'Gentle Moose 55');
  assert.equal(profiles.length, 2);

  ws.srv({ t: 'auth', state: 'signed_out' });
  assert.equal(l.name, 'Gentle Moose 55', 'auth signed_out must NOT wipe the guest name from profile cleared');
  assert.equal(l.account, null);

  // Server-initiated sign-out without an intervening cleared frame still nulls link.name
  ws.srv({ t: 'auth', state: 'signed_in', account: { pid: 'acctB1234567', name: 'Calm Wolf 22' }, token: 'tokB' });
  assert.equal(l.name, 'Calm Wolf 22');
  ws.srv({ t: 'auth', state: 'signed_out' });
  assert.equal(l.name, null);
  l.close();
});

test('PEOPLE 2 (brooms): createRemotes prioritizes relayed broom riders over jumpers and keeps jumpers upright', async () => {
  const THREE = await import('three');
  const { createRemotes } = await import('./render.js');
  const { FLAG_GROUNDED, BROOM_TYPE } = await import('../../shared/protocol.js');

  const listeners = new Map();
  const players = new Map();
  const emit = (ev, data) => { for (const fn of listeners.get(ev) || []) fn(data); };
  const link = {
    players,
    clock: { now: (ms) => ms },
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
      return () => listeners.get(ev)?.delete(fn);
    },
    emit,
  };
  const scene = new THREE.Scene();
  const ctx = { THREE, scene, quality: 'low' }; // nearMax = 10
  const remotes = createRemotes(ctx, link, null);

  const nowMs = performance.now();
  const addRemote = (id, x, y, z, sp, st) => {
    const buf = [];
    pushSample(buf, { t: nowMs - 400, x, y, z, h: 0, sp, st });
    pushSample(buf, { t: nowMs + 400, x, y, z, h: 0, sp, st });
    players.set(id, { id, name: `Student ${id}`, look: LOOK, hasPos: true, lastSeen: nowMs, buf });
  };
  // 10 grounded walkers at 30 m (fill nearMax = 10)
  for (let i = 1; i <= 10; i++) addRemote(i, 30, 0, i * 0.5, 1.4, FLAG_GROUNDED);
  // Running jumper at 60 m (speed 7.2 m/s, airborne, NOT on a broom)
  const JUMPER_ID = 11;
  addRemote(JUMPER_ID, 60, 1.2, 0, 7.2, 0);
  // Relayed broom rider at 90 m slowing down to land (speed 2.0 m/s, airborne)
  const FLYER_ID = 12;
  addRemote(FLYER_ID, 90, 12, 0, 2.0, 0);

  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 2, 0);
  camera.updateMatrixWorld();
  emit('message', { t: BROOM_TYPE, id: FLYER_ID, on: true });
  remotes.update(0.3, camera);

  const group = scene.getObjectByName('net-remotes');
  const fullIds = new Set(group.children.map((c) => c.userData?.remoteId).filter(Number.isInteger));
  assert.equal(fullIds.size, 10, 'strictly respects nearMax=10 avatar cap');
  assert.equal(fullIds.has(FLYER_ID), true, 'relayed broom rider prioritized even while slowing (<4 m/s) to land');
  assert.equal(fullIds.has(JUMPER_ID), false, 'running jumper at 7.2 m/s does NOT steal an avatar slot');

  // Inspect marker matrices: neither the jumper nor the displaced walker should be tilted forward
  const markers = group.getObjectByName('net-markers');
  assert.equal(markers.count, 2);
  const mat = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
  const up = new THREE.Vector3();
  let sawJumper = false;
  for (let i = 0; i < markers.count; i++) {
    markers.getMatrixAt(i, mat);
    mat.decompose(pos, quat, scl);
    up.set(0, 1, 0).applyQuaternion(quat);
    if (Math.abs(pos.x - 60) < 1) {
      sawJumper = true;
      assert.ok(up.y > 0.99, `running jumper marker stays upright (up.y=${up.y.toFixed(3)})`);
    }
  }
  assert.equal(sawJumper, true, 'verified jumper marker orientation');

  // Dismounting clears broom priority cleanly -> 10 closer walkers reclaim all 10 avatar slots
  emit('message', { t: BROOM_TYPE, id: FLYER_ID, on: false });
  remotes.update(0.3, camera);
  const afterIds = new Set(group.children.map((c) => c.userData?.remoteId).filter(Number.isInteger));
  assert.equal(afterIds.has(FLYER_ID), false, 'dismounted flyer no longer prioritized over closer walkers');

  remotes.dispose();
  assert.equal(listeners.get('message')?.size ?? 0, 0, 'dispose cleans up link listeners');
});

test('createRemotes setHidden hides remote avatars, markers, and overlay names during preview and restores immediately', async () => {
  const THREE = await import('three');
  const { createRemotes } = await import('./render.js');
  const { FLAG_GROUNDED } = await import('../../shared/protocol.js');
  const scene = new THREE.Scene();
  const players = new Map();
  const link = {
    players,
    clock: { now: (ms) => ms },
    on() { return () => {}; },
    emit() {},
  };
  const drawnOrders = [];
  const overlay = { draw(_cam, _now, order) { drawnOrders.push(order.map((p) => p.id)); } };
  const remotes = createRemotes({ THREE, scene, quality: 'low' }, link, overlay);

  const nowMs = performance.now();
  const buf = [];
  pushSample(buf, { t: nowMs - 200, x: 4, y: 0, z: 0, h: 0, sp: 1.5, st: FLAG_GROUNDED });
  pushSample(buf, { t: nowMs + 400, x: 10, y: 0, z: 0, h: 0, sp: 1.5, st: FLAG_GROUNDED });
  players.set(7, { id: 7, name: 'Selin Rahman', look: LOOK, hasPos: true, lastSeen: nowMs, buf });

  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 2, 0);
  camera.updateMatrixWorld();

  // Hidden before any avatar is shown (Welcome / Step 1 / Step 2)
  remotes.setHidden(true);
  remotes.update(0.3, camera);
  const group = scene.getObjectByName('net-remotes');
  const markers = group.getObjectByName('net-markers');
  assert.equal(remotes.hidden, true);
  assert.equal(group.visible, false, 'net-remotes group hidden during preview');
  assert.equal(markers.visible, false, 'net-markers hidden during preview');
  assert.equal(remotes.stats.avatars, 0);
  assert.equal(remotes.stats.markers, 0);
  assert.deepEqual(drawnOrders.at(-1), [], 'overlay receives empty remote name list while hidden');
  assert.equal(players.get(7).dispInit, true, 'remote position still interpolates while hidden');

  // Reveal immediately on Play / closeCustomize
  remotes.setHidden(false);
  remotes.update(0.016, camera);
  assert.equal(remotes.hidden, false);
  assert.equal(group.visible, true, 'net-remotes group visible after reveal');
  assert.equal(remotes.stats.avatars, 1, 'remote avatar immediately re-selected on reveal');
  assert.deepEqual(drawnOrders.at(-1), [7], 'remote nameplate immediately restored on reveal');

  // Hide again for in-game Customize -> clears overlay names and hides group immediately
  remotes.setHidden(true);
  remotes.update(0.016, camera);
  assert.equal(group.visible, false);
  assert.equal(markers.visible, false);
  assert.deepEqual(drawnOrders.at(-1), [], 'in-game Customize hides remote nameplates immediately');

  remotes.dispose();
});

test('single-session link: keeps constant tabId across reconnect, stops hard on session_replaced with zero reconnect loop', async () => {
  const mkStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const store = mkStore();
  store.setItem('unr-sim.auth.v1', JSON.stringify({ token: 'tok-keep' }));
  const sockets = [];
  class MultiFakeWS {
    constructor(u) { this.url = u; this.readyState = 0; this.sent = []; sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
    send(d) { this.sent.push(JSON.parse(d)); }
    close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; queueMicrotask(() => this.onclose?.({ code })); }
    srv(o) { this.onmessage?.({ data: JSON.stringify(o) }); }
  }
  const l = createLink({ url: 'ws://fake/ws', getLook: () => LOOK, tabId: 'tab-fixed-42', WS: MultiFakeWS, storage: store });
  const stopped = [];
  l.on('stopped', (e) => stopped.push(e));
  l.connect();
  await until(() => sockets.length === 1 && sockets[0].sent.some((m) => m.t === 'hello'), WAIT_MS, 'first hello');
  const h1 = sockets[0].sent.find((m) => m.t === 'hello');
  assert.equal(h1.tabId, 'tab-fixed-42');
  sockets[0].srv({ t: 'welcome', id: 1, name: 'Alex', resume: 'res-1', features: { chat: true, pm: true }, tick: 10, serverTime: Date.now(), count: 1 });
  assert.equal(l.state, 'online');

  // Network drop (1006) -> auto-reconnects with the exact same tabId and resume
  sockets[0].close(1006);
  await until(() => sockets.length === 2 && sockets[1].sent.some((m) => m.t === 'hello'), WAIT_MS, 'reconnect hello');
  const h2 = sockets[1].sent.find((m) => m.t === 'hello');
  assert.equal(h2.tabId, 'tab-fixed-42', 'same tabId sent across reconnect');
  assert.equal(h2.resume, 'res-1');
  sockets[1].srv({ t: 'welcome', id: 2, name: 'Alex', resume: 'res-2', features: { chat: true, pm: true }, tick: 10, serverTime: Date.now(), count: 1 });

  // Server sends session_replaced -> link halts completely, never reconnects, keeps auth token in storage
  sockets[1].srv({ t: 'session_replaced' });
  assert.equal(l.state, 'off');
  assert.equal(l.stopped, 'session_replaced');
  assert.equal(sockets[1].readyState, 3, 'socket closed immediately');
  assert.deepEqual(stopped, [{ code: 'session_replaced', close: 4001 }]);
  assert.equal(JSON.parse(store.getItem('unr-sim.auth.v1')).token, 'tok-keep', 'auth token preserved for Play here');

  // Even calling connect() again or waiting past retry timers never opens another socket
  l.connect();
  await sleep(120);
  assert.equal(sockets.length, 2, 'zero reconnect attempts after session_replaced');
  assert.equal(stopped.length, 1, 'stopped emitted once');
});

test('single-tab guard: newest wins over BroadcastChannel and localStorage fallback with zero ping-pong on Play here', async () => {
  const { createSingleTabGuard, makeTabId, SINGLE_TAB_STORAGE_KEY } = await import('./single-tab.js');
  const idA = makeTabId(), idB = makeTabId();
  assert.ok(idA.length >= 16 && idA.length <= 64);
  assert.notEqual(idA, idB);

  // 1) BroadcastChannel path + Play here reload take-back -> zero ping-pong
  const peers = new Set();
  let posts = 0;
  class FakeBC {
    constructor(name) { this.name = name; this.onmessage = null; this.closed = false; peers.add(this); }
    postMessage(data) {
      posts++;
      for (const p of [...peers]) {
        if (p !== this && !p.closed && p.name === this.name) p.onmessage?.({ data });
      }
    }
    close() { this.closed = true; peers.delete(this); }
  }
  const st = (() => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; })();
  let t = 1000;
  const events = [];
  const g1 = createSingleTabGuard({ tabId: 'tab-1', BroadcastChannelImpl: FakeBC, storage: st, win: null, now: () => t, onReplaced: (e) => events.push(['g1', e]) });
  t = 1050;
  const g2 = createSingleTabGuard({ tabId: 'tab-2', BroadcastChannelImpl: FakeBC, storage: st, win: null, now: () => t, onReplaced: (e) => events.push(['g2', e]) });
  assert.equal(g1.replaced, true, 'older tab replaced');
  assert.equal(g2.replaced, false, 'newer tab wins');
  assert.equal(events.length, 1);
  assert.equal(events[0][0], 'g1');
  assert.equal(posts, 2, 'only startup claims sent, zero ping-pong replies');

  // Tab 1 clicks "Play here" -> reloads with fresh tabId and newer ts -> replaces Tab 2, zero ping-pong
  t = 2000;
  const g1Reloaded = createSingleTabGuard({ tabId: 'tab-3', BroadcastChannelImpl: FakeBC, storage: st, win: null, now: () => t, onReplaced: (e) => events.push(['g3', e]) });
  assert.equal(g2.replaced, true, 'tab 2 replaced when tab 1 reloads');
  assert.equal(g1Reloaded.replaced, false, 'reloaded tab owns session');
  assert.equal(events.length, 2);
  assert.equal(events[1][0], 'g2');
  assert.equal(posts, 3, 'still zero ping-pong');
  g1Reloaded.dispose();

  // 2) localStorage storage-event fallback when BroadcastChannel is absent + deterministic same-ms tie-break
  const winListeners = [];
  const fakeWin = {
    addEventListener(type, fn) { if (type === 'storage') winListeners.push(fn); },
    removeEventListener(type, fn) { const i = winListeners.indexOf(fn); if (i >= 0) winListeners.splice(i, 1); },
  };
  const sharedStore = {
    data: new Map(),
    setItem(k, v) {
      this.data.set(k, String(v));
      // Browser fires storage event on other tabs
      for (const fn of [...winListeners]) fn({ key: k, newValue: String(v) });
    },
  };
  const fbEvents = [];
  const a = createSingleTabGuard({ tabId: 'a-tab', BroadcastChannelImpl: null, storage: sharedStore, win: fakeWin, now: () => 5000, onReplaced: () => fbEvents.push('a') });
  // Same timestamp, lexicographically greater tabId ('b-tab' > 'a-tab') deterministically wins
  const b = createSingleTabGuard({ tabId: 'b-tab', BroadcastChannelImpl: null, storage: sharedStore, win: fakeWin, now: () => 5000, onReplaced: () => fbEvents.push('b') });
  assert.equal(a.replaced, true);
  assert.equal(b.replaced, false);
  assert.deepEqual(fbEvents, ['a']);
  assert.ok(sharedStore.data.has(SINGLE_TAB_STORAGE_KEY));
  b.dispose();
});

test('PLAY_FIRST: features.playFirst passes only as true, like openSignup; absent otherwise', async () => {
  const { l, ws } = await fakeOnline({}, { features: { chat: false, pm: false, stream: false, auth: true, playFirst: true } });
  assert.deepEqual(l.features, { chat: false, pm: false, stream: false, auth: true, playFirst: true });
  ws.srv({ t: 'features', chat: false, pm: false, stream: false, auth: true, openSignup: true, playFirst: true });
  assert.deepEqual(l.features, { chat: false, pm: false, stream: false, auth: true, openSignup: true, playFirst: true });
  ws.srv({ t: 'features', chat: false, pm: false, stream: false, auth: true, playFirst: 1 });
  assert.deepEqual(l.features, { chat: false, pm: false, stream: false, auth: true }, 'only a true boolean counts');
  ws.srv({ t: 'features', chat: false, pm: false, stream: false, auth: true });
  assert.equal('playFirst' in l.features, false);
  l.close();
});

test('features.signupCompact: only a true boolean counts; left out otherwise (signup-compact)', async () => {
  const { l, ws } = await fakeOnline({}, { features: { chat: true, pm: false, stream: false, auth: true } });
  assert.deepEqual(l.features, { chat: true, pm: false, stream: false, auth: true }, 'no key without it');
  assert.equal('signupCompact' in l.features, false);
  const { l: l2 } = await fakeOnline({}, { features: { chat: true, pm: false, stream: false, auth: true, signupCompact: true } });
  assert.equal(l2.features.signupCompact, true, 'welcome carries it');
  ws.srv({ t: 'features', chat: true, pm: false, stream: false, auth: true, signupCompact: true });
  assert.equal(l.features.signupCompact, true, 'a features frame carries it');
  for (const v of ['yes', 1, 'true', {}]) {
    ws.srv({ t: 'features', chat: true, pm: false, stream: false, auth: true, signupCompact: v });
    assert.equal('signupCompact' in l.features, false, JSON.stringify(v));
  }
  ws.srv({ t: 'features', chat: true, pm: false, stream: false, auth: true });
  assert.equal('signupCompact' in l.features, false, 'gone when the server leaves it out');
  l.close(); l2.close();
});
