import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MAX_FRAME_BYTES, NEAR_MAX, MAX_LEVEL, LEVEL_UP_MIN_MS, TELEPORT_COOLDOWN_MS, decodeSnapshot, validLook, BODIES } from '../../shared/protocol.js';
import { createHub, CLOSE } from './hub.js';
import { startServer, client, sleep, until, LOOK, FakeWS, testConfig, rawWs } from './testkit.js';
import net from 'node:net';

const state = (x, z, seq = 1) => ({ t: 's', p: [x, 0, z, 0, 3, 4], seq });
const snaps = (c) => c.frames.filter((f) => f.bin).map((f) => decodeSnapshot(f.data));
// a player's first state has been applied (it has a position and takes part in snapshots, nearby, em and ph relays)
const placed = (srv, ...ids) => () => ids.every((id) => srv.hub.conns.get(id)?.ready);

test('health endpoint and 404', async (t) => {
  const srv = await startServer(t);
  const h = await (await fetch(`http://127.0.0.1:${srv.port}/health`)).json();
  assert.equal(h.ok, true); assert.equal(h.players, 0); assert.equal(h.chat, false); assert.equal(h.pm, false);
  assert.equal(typeof h.uptimeS, 'number'); assert.ok(h.version);
  const r = await fetch(`http://127.0.0.1:${srv.port}/nope`);
  assert.equal(r.status, 404);
  const r2 = await fetch(`http://127.0.0.1:${srv.port}/ws`); // plain GET, no upgrade
  assert.equal(r2.status, 404);
  const bad = await new Promise((resolve) => { // a request target URL cannot parse: 400, not 500
    const sk = net.connect(srv.port, '127.0.0.1', () => sk.write('GET //[::1 HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
    let d = ''; sk.on('data', (b) => { d += b; }); sk.on('close', () => resolve(d.split('\r\n')[0])); sk.on('error', () => resolve(d));
  });
  assert.equal(bad, 'HTTP/1.1 400 Bad Request');
});

test('hello -> welcome with a list name and resume token; two players see each other', async (t) => {
  const srv = await startServer(t);
  const a = client(srv), b = client(srv);
  const wa = await a.welcome, wb = await b.welcome;
  assert.match(wa.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.notEqual(wa.name, wb.name);
  assert.notEqual(wa.id, wb.id);
  assert.equal(typeof wa.resume, 'string'); assert.ok(wa.resume.length >= 20 && wa.resume.length <= 64);
  assert.deepEqual(wa.features, { chat: false, pm: false, stream: false, auth: false });
  assert.equal(wa.tick, 10);
  a.send(state(140, 507)); b.send(state(150, 507));
  const j = await a.next((f) => f.t === 'join' && f.id === wb.id);
  assert.equal(j.name, wb.name); assert.deepEqual(j.look, validLook(LOOK)); assert.equal(j.level, 1);
  await a.next((f) => f.bin && decodeSnapshot(f.data).entries.some((e) => e.id === wb.id && e.x === 150));
  // never yourself
  for (const s of snaps(a)) assert.ok(!s.entries.some((e) => e.id === wa.id));
  await b.close();
  const l = await a.next((f) => f.t === 'leave' && f.id === wb.id);
  assert.ok(l);
});

test('an old client still sends bike and horse: everyone else sees it walking or running, nobody is corrected or kicked', async (t) => {
  const srv = await startServer(t);
  const a = client(srv), b = client(srv);
  const wa = await a.welcome; await b.welcome;
  b.send(state(150, 507));
  // 10 Hz at 12 m/s on a "bike" (mode bits 2) then a "horse" (3): legal speed for the old controller, so no correction
  let x = 140;
  for (let i = 0; i < 12; i++) {
    a.send({ t: 's', p: [x, 0, 507, 0, 12, (i % 2 ? 3 : 2) | 4], seq: i + 1 });
    x += 1.2;
    await sleep(110);
  }
  const seenA = () => snaps(b).flatMap((s) => s.entries).filter((e) => e.id === wa.id);
  await until(() => seenA().length > 2 && seenA().some((e) => e.x > 143), 'b sees the sender moving');
  const seen = seenA();
  assert.ok(seen.length > 2, 'the other client sees the sender');
  for (const e of seen) {
    assert.ok(e.mode === 'walk' || e.mode === 'run', `relayed mode ${e.mode}: nobody is seen on a bike or a horse`);
    assert.equal(e.grounded, true, 'the other bits are kept');
  }
  assert.equal(seen.at(-1).mode, 'run', 'a fast mounted sender is a runner');
  assert.ok(!a.frames.some((f) => f.t === 'you'), 'no correction for the old bike speed');
  assert.equal(a.frames.some((f) => f.t === 'err' || f.t === 'kick'), false, 'not kicked');
});

test('HTML or script in hello fields never becomes a name', async (t) => {
  const srv = await startServer(t);
  const c = client(srv, { hello: false });
  await c.open;
  c.send({ t: 'hello', v: 1, look: LOOK, name: '<img src=x onerror=alert(1)>', displayName: '<b>x</b>' });
  const w = await c.type('welcome');
  assert.match(w.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  // HTML in a look field is rejected (looks are numbers and list values only)
  const d = client(srv, { hello: false });
  await d.open;
  d.send({ t: 'hello', v: 1, look: { ...LOOK, hat: '<script>' } });
  await d.closedP;
  assert.equal(d.closed, CLOSE.violation);
  assert.ok(d.frames.some((f) => f.t === 'err' && f.code === 'invalid'));
});

test('first message must be hello; wrong version is refused', async (t) => {
  const srv = await startServer(t);
  const c = client(srv, { hello: false });
  await c.open;
  c.send(state(0, 0));
  await c.closedP;
  assert.equal(c.closed, CLOSE.violation);
  assert.ok(c.frames.some((f) => f.t === 'err' && f.code === 'hello'));
  const v = client(srv, { hello: false });
  await v.open;
  v.send({ t: 'hello', v: 99, look: LOOK });
  await v.closedP;
  assert.equal(v.closed, CLOSE.version);
});

test('bad JSON, unknown type, binary frame and bad shapes are violations; repeated ones close', async (t) => {
  const srv = await startServer(t);
  const c = client(srv);
  await c.welcome;
  c.send('{not json');
  await c.next((f) => f.t === 'err' && f.code === 'invalid' && f.m === 'json');
  c.send({ t: 'warp', x: 1 });
  await c.next((f) => f.t === 'err' && f.code === 'invalid' && f.m === 'unknown');
  c.ws.send(Buffer.from([1, 2, 3]), { binary: true });
  await c.next((f) => f.t === 'err' && f.m === 'binary');
  c.send('[1,2]');
  await c.next((f) => f.t === 'err' && f.m === 'shape');
  c.send({ t: 's', p: [0, 0, 0, 0, 0, 0xf0], seq: 1 });
  await c.next((f) => f.t === 'err' && f.m === 's');
  assert.equal(c.closed, null, 'still open after 5 violations');
  for (let i = 0; i < 10; i++) c.send('garbage');
  await c.closedP;
  assert.equal(c.closed, CLOSE.violation);
  assert.ok(c.frames.some((f) => f.t === 'err' && f.code === 'violation'));
  // no stack traces or internals in any error frame
  for (const f of c.frames.filter((x) => x.t === 'err')) assert.ok(!/at |Error|\/home|\.js/.test(JSON.stringify(f)), JSON.stringify(f));
});

test('oversized frame closes the connection with 1009', async (t) => {
  const srv = await startServer(t);
  const c = client(srv);
  await c.welcome;
  c.send({ t: 'em', e: 'wave', pad: 'x'.repeat(MAX_FRAME_BYTES) });
  await c.closedP;
  assert.equal(c.closed, CLOSE.tooBig);
});

test('origin check: listed origin ok, other origin refused with HTTP 403 before the upgrade, missing origin only from loopback', async (t) => {
  const srv = await startServer(t);
  const ok = client(srv, { origin: 'http://127.0.0.1:5173' });
  await ok.welcome;
  const bad = await rawWs(srv, { Origin: 'https://evil.example' });
  assert.equal(bad.status, 403);
  await bad.endedP; // the TCP socket is closed, it never became a WebSocket
  assert.equal(srv.hub.sockets.size, 1);
  assert.equal(srv.hub.statsSnapshot().closes.refused_origin, 1);
  const none = client(srv); // node client sends no Origin: allowed from 127.0.0.1
  await none.welcome;
  // the same without an origin from a non-loopback address
  const hub = createHub(testConfig());
  assert.deepEqual(hub.admit('203.0.113.7', undefined), { status: 403, code: 'origin' });
  assert.equal(hub.admit('::ffff:127.0.0.1', undefined), null);
  // direct accept() (no admit) still refuses
  const ws = new FakeWS();
  hub.accept(ws, { ip: '203.0.113.7', origin: undefined });
  await sleep(5);
  assert.equal(ws.closeCode, CLOSE.violation);
  assert.deepEqual(ws.json(), [{ t: 'err', code: 'origin' }]);
  const ws2 = new FakeWS();
  hub.accept(ws2, { ip: '::ffff:127.0.0.1', origin: undefined });
  assert.equal(ws2.closeCode, null);
});

test('per-IP and global connection caps answer HTTP 503 before the upgrade', async (t) => {
  const srv = await startServer(t, { maxPerIp: 3, maxConnections: 50 });
  const cs = [client(srv), client(srv), client(srv)];
  await Promise.all(cs.map((c) => c.welcome));
  const extra = await rawWs(srv);
  assert.equal(extra.status, 503);
  await extra.endedP;
  assert.equal(srv.hub.sockets.size, 3);
  // a freed slot can be used again right away
  await cs[0].close();
  await until(() => srv.hub.sockets.size === 2, 'the server sees the close');
  await client(srv).welcome;
  const srv2 = await startServer(t, { maxPerIp: 10, maxConnections: 2 });
  const d = [client(srv2), client(srv2)];
  await Promise.all(d.map((c) => c.welcome));
  const e = await rawWs(srv2);
  assert.equal(e.status, 503);
  const s = srv2.hub.statsSnapshot();
  assert.equal(s.closes.refused_full, 1); assert.equal(s.sockets, 2);
});

test('closing window: a closed socket handles no further frames, even pipelined or when the peer ignores Close', async (t) => {
  const srv = await startServer(t, { maxPerIp: 2 }, { timing: { closeGraceMs: 300 } });
  const by = client(srv);
  const wb = await by.welcome;
  by.send(state(140, 507));
  // 1) a non-hello first frame closes; a hello + emote pipelined in the same TCP write must not be handled
  const p = await rawWs(srv);
  assert.equal(p.status, 101);
  p.sock.cork();
  p.send({ t: 's', p: [140, 0, 507, 0, 0, 4], seq: 1 });
  p.send({ t: 'hello', v: 1, look: LOOK });
  p.send({ t: 's', p: [141, 0, 507, 0, 0, 4], seq: 2 });
  p.send({ t: 'em', e: 'wave' });
  p.sock.uncork();
  await until(() => p.closeCodes.length, 'the close frame');
  await sleep(150); // the old window, for what must NOT happen: the pipelined frames are never handled
  assert.deepEqual(p.frames, [{ t: 'err', code: 'hello' }]);
  assert.deepEqual(p.closeCodes, [CLOSE.violation]);
  assert.equal(srv.hub.conns.size, 1, 'no player joined through the closing socket');
  // it no longer counts toward MAX_PER_IP: two more sockets from 127.0.0.1 fit (cap 2, bystander holds one)
  assert.equal(srv.hub.sockets.size, 1);
  // 2) a kicked player that ignores Close keeps sending: nothing is handled, others see it leave at once
  const k = await rawWs(srv);
  k.send({ t: 'hello', v: 1, look: LOOK });
  const wk = await until(() => k.frames.find((f) => f.t === 'welcome'), 'welcome on the raw socket');
  assert.ok(wk);
  k.send({ t: 's', p: [141, 0, 507, 0, 0, 4], seq: 1 });
  await by.next((f) => f.t === 'join' && f.id === wk.id);
  srv.hub.kick(srv.hub.conns.get(wk.id), 'banned');
  await by.next((f) => f.t === 'leave' && f.id === wk.id);
  assert.equal(srv.hub.conns.size, 1);
  assert.equal(srv.hub.sockets.size, 1, 'the kicked socket stopped counting before its close handshake');
  const before = srv.hub.stats.msgsIn;
  for (let i = 0; i < 5; i++) { k.send({ t: 'em', e: 'wave' }); k.send({ t: 'hello', v: 1, look: LOOK }); }
  await sleep(100);
  assert.equal(srv.hub.stats.msgsIn, before, 'frames after the kick are not handled');
  assert.ok(!by.frames.some((f) => f.t === 'em'));
  assert.equal(k.frames.filter((f) => f.t === 'welcome').length, 1);
  // both misbehaving peers are dropped after the grace
  await Promise.all([p.endedP, k.endedP]);
  assert.ok(srv.hub.conns.has(wb.id));
});

test('a deaf socket (never completes the close handshake) is uncounted at once and terminated after the grace', async () => {
  const hub = createHub(testConfig({ maxPerIp: 1 }), { timing: { closeGraceMs: 30 } });
  class DeafWS extends FakeWS {
    close(code) { this.closeCode = code; this.readyState = 2; }
    terminate() { this.terminated = true; this.readyState = 3; this.emit('close', 1006); }
  }
  const ws = new DeafWS();
  const conn = hub.accept(ws, { ip: '198.51.100.4', origin: 'http://127.0.0.1:5173' });
  assert.ok(hub.admit('198.51.100.4', 'http://127.0.0.1:5173'), 'at the per-IP cap');
  hub.kick(conn, 'banned');
  assert.equal(conn.closing, true);
  assert.equal(hub.sockets.size, 0);
  assert.equal(hub.admit('198.51.100.4', 'http://127.0.0.1:5173'), null, 'the slot is free during the grace');
  assert.equal(ws.listenerCount('message'), 0);
  ws.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: 1, look: LOOK })), false);
  await sleep(10);
  assert.equal(hub.conns.size, 0);
  assert.equal(hub.stats.msgsIn, 0);
  await until(() => ws.terminated, 'terminated after the grace');
  assert.equal(ws.terminated, true);
  assert.equal(hub.statsSnapshot().closes.banned, 1);
});

test('HTTP: slow headers are cut off by headersTimeout; maxConnections is set', async (t) => {
  const srv = await startServer(t, { maxConnections: 30 }, { httpTimeouts: { headersTimeout: 600, requestTimeout: 600, connectionsCheckingInterval: 200 } });
  assert.equal(srv.server.maxConnections, 130);
  assert.equal(srv.server.headersTimeout, 600);
  const t0 = Date.now();
  const ms = await new Promise((resolve) => {
    const s = net.connect(srv.port, '127.0.0.1', () => s.write('GET /health HTTP/1.1\r\nHost: x\r\n')); // never finishes
    s.on('error', () => {});
    s.resume(); // read the 408 so 'close' can fire
    s.on('close', () => resolve(Date.now() - t0));
    setTimeout(() => { s.destroy(); resolve(-1); }, 3000).unref();
  });
  assert.ok(ms > 0 && ms < 1500, `closed after ${ms} ms`);
});

test('stats reset only from loopback; the upgrade-attempt map is capped between sweeps', async (t) => {
  const srv = await startServer(t, { trustProxy: true }, { attemptIpsMax: 20 });
  const c = client(srv);
  await c.welcome;
  const base = `http://127.0.0.1:${srv.port}/stats`;
  assert.ok((await (await fetch(base)).json()).msgsIn >= 1);
  await (await fetch(`${base}?reset=1`, { headers: { 'x-forwarded-for': '203.0.113.9' } })).json();
  assert.ok((await (await fetch(base)).json()).msgsIn >= 1, 'reset from a remote client is ignored');
  await (await fetch(`${base}?reset=1`)).json();
  assert.equal((await (await fetch(base)).json()).msgsIn, 0, 'reset from loopback works');
  for (let i = 0; i < 60; i++) {
    const r = await rawWs(srv, { 'X-Forwarded-For': `10.9.${i >> 8}.${i & 255}` }); // no Origin from a remote IP: 403
    assert.equal(r.status, 403);
  }
  assert.ok(srv.attemptIps <= 20, `attempt buckets: ${srv.attemptIps}`);
});

test('rate limits: emote flood is dropped with err rate, flood of everything closes', async (t) => {
  const srv = await startServer(t);
  const a = client(srv), b = client(srv);
  const wa = await a.welcome, wb = await b.welcome;
  a.send(state(140, 507)); b.send(state(141, 507));
  await until(placed(srv, wa.id, wb.id), 'both placed');
  for (let i = 0; i < 6; i++) a.send({ t: 'em', e: 'wave' });
  await a.next((f) => f.t === 'err' && f.code === 'rate' && f.m === 'em');
  await until(() => b.frames.filter((f) => f.t === 'em' && f.id === wa.id).length >= 3, 'the burst reaches b');
  await sleep(100); // the old window, for what must NOT arrive: the dropped emotes
  const got = b.frames.filter((f) => f.t === 'em' && f.id === wa.id).length;
  assert.equal(got, 3, 'burst of 3 delivered, rest dropped');
  assert.ok(!a.frames.some((f) => f.t === 'em'), 'not echoed to the sender');
  // invalid emote and phrase
  a.send({ t: 'ph', i: 99 });
  await a.next((f) => f.t === 'err' && f.m === 'ph');
  // sustained flood: the connection is closed
  const c = client(srv);
  await c.welcome;
  for (let i = 0; i < 400; i++) c.send({ t: 'look', look: LOOK });
  await c.closedP;
  assert.equal(c.closed, CLOSE.violation);
});

test('phrase goes to nearby players only', async (t) => {
  const srv = await startServer(t);
  const a = client(srv), near = client(srv), far = client(srv);
  const wa = await a.welcome, wn = await near.welcome, wf = await far.welcome;
  a.send(state(0, 0)); near.send(state(20, 0)); far.send(state(900, 900));
  await until(placed(srv, wa.id, wn.id, wf.id), 'all three placed');
  a.send({ t: 'ph', i: 3 });
  const p = await near.next((f) => f.t === 'ph');
  assert.deepEqual(p, { t: 'ph', id: wa.id, i: 3 });
  await sleep(150);
  assert.ok(!far.frames.some((f) => f.t === 'ph'));
});

test('forged position is clamped for everyone and corrected for the sender; teleport intent allows one jump', async (t) => {
  let off = 0; // the server's clock is the real one plus this
  const srv = await startServer(t, {}, { now: () => Date.now() + off });
  const a = client(srv), b = client(srv);
  const wa = await a.welcome; await b.welcome;
  a.send(state(100, 100, 1)); b.send(state(110, 100, 1));
  await sleep(200);
  a.send(state(1000, 1000, 2));
  const you = await a.type('you');
  assert.ok(Math.hypot(you.p[0] - 100, you.p[2] - 100) <= 21, JSON.stringify(you));
  const seen = (pred) => b.next((f) => f.bin && decodeSnapshot(f.data).entries.some((e) => e.id === wa.id && pred(e)));
  await seen((e) => e.x > 100.5); // the clamped move arrived
  const last = snaps(b).flatMap((s) => s.entries).filter((e) => e.id === wa.id).pop();
  assert.ok(last.x < 130 && last.z < 130, `others see the clamped position ${last.x},${last.z}`);
  assert.ok(!snaps(b).some((s) => s.entries.some((e) => e.id === wa.id && e.x > 130)), 'the forged position never reached anyone');
  // explicit teleport
  await sleep(300);
  a.send({ t: 'tp', to: [-600, 800] });
  a.send(state(-595, 805, 3));
  // second teleport inside the cooldown is refused. It goes out right behind the first: b sees the new place only on
  // its next far tick, and on a loaded machine ten ticks can outlast the 2 s cooldown (issue #44).
  a.send({ t: 'tp', to: [0, 0] });
  await a.next((f) => f.t === 'err' && f.code === 'rate' && f.m === 'tp');
  await seen((e) => e.x === -595 && e.z === 805);
  assert.ok(!snaps(b).some((s) => s.entries.some((e) => e.id === wa.id && e.x === 0 && e.z === 0)), 'the refused teleport moved nobody');
  // out-of-world teleport target is invalid (the cooldown is over: the server's clock is moved, not waited for)
  off += TELEPORT_COOLDOWN_MS + 100;
  a.send({ t: 'tp', to: [0, 99999] });
  await a.next((f) => f.t === 'err' && f.code === 'invalid' && f.m === 'tp');
});

test('interest: with 60 players in one spot a client gets at most NEAR_MAX per tick, all on far ticks', async (t) => {
  const srv = await startServer(t, { maxPerIp: 100, maxConnections: 100 });
  const cs = Array.from({ length: 61 }, () => client(srv));
  await Promise.all(cs.map((c) => c.welcome));
  cs.forEach((c, i) => c.send(state(140 + (i % 8), 507 + Math.floor(i / 8))));
  // Count ticks, not milliseconds: a loaded machine runs far fewer than 10 ticks in 1.3 s (issue #44). A snapshot with
  // all 60 others can only be a far tick after everyone is placed; from there on, wait for a near tick and a second far
  // tick, and look at every snapshot since that first full one.
  const sinceFull = () => { const all = snaps(cs[0]); const i = all.findIndex((x) => x.entries.length === 60); return i < 0 ? [] : all.slice(i); };
  await until(() => { const z = sinceFull().map((x) => x.entries.length); return z.includes(NEAR_MAX) && z.filter((n) => n === 60).length >= 2; },
    'a near tick and a second far tick after everyone is placed');
  const sizes = sinceFull().map((x) => x.entries.length);
  assert.ok(sizes.includes(NEAR_MAX), `near ticks carry ${NEAR_MAX}: ${sizes}`);
  assert.ok(sizes.includes(60), `far tick carries everyone: ${sizes}`);
  assert.ok(Math.max(...sizes) <= 60);
  assert.ok(sizes.every((n) => n === NEAR_MAX || n === 60), `with everyone in one spot a tick carries ${NEAR_MAX} or all 60: ${sizes}`);
  // one join per other player, before its first snapshot entry
  const joins = cs[0].frames.filter((f) => f.t === 'join');
  assert.equal(new Set(joins.map((j) => j.id)).size, 60);
});

test('resume token keeps the name after a reconnect; reuse of a live token replaces the old socket', async (t) => {
  const srv = await startServer(t);
  const a = client(srv);
  const wa = await a.welcome;
  await a.close();
  await until(() => srv.hub.conns.size === 0, 'the server saw the close');
  const a2 = client(srv, { resume: wa.resume });
  const wa2 = await a2.welcome;
  assert.equal(wa2.name, wa.name);
  assert.notEqual(wa2.resume, wa.resume, 'tokens rotate');
  // the old token no longer works
  const a3 = client(srv, { resume: wa.resume });
  const wa3 = await a3.welcome;
  assert.notEqual(wa3.name, wa.name);
  // a live token used again: the old socket is replaced and the name moves
  const a4 = client(srv, { resume: wa2.resume });
  const wa4 = await a4.welcome;
  assert.equal(wa4.name, wa.name);
  await a2.closedP;
  assert.equal(a2.closed, CLOSE.replaced);
  // invalid resume shape
  const bad = client(srv, { hello: false });
  await bad.open;
  bad.send({ t: 'hello', v: 1, look: LOOK, resume: 'x'.repeat(65) });
  await bad.closedP;
  assert.equal(bad.closed, CLOSE.violation);
});

test('chat types answer disabled when server/chat is absent', async (t) => {
  const srv = await startServer(t);
  const c = client(srv);
  await c.welcome;
  for (const ty of ['chat', 'pm', 'auth_start', 'history']) {
    c.send({ t: ty, ch: 'campus', text: '<script>alert(1)</script>' });
    await c.next((f) => f.t === 'err' && f.code === 'disabled' && f.m === ty);
  }
  assert.equal(c.closed, null, 'disabled is not a violation');
});

test('chat module interface: onHello refusal, onMessage routing, features, onLeave, HTTP route', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 's1-chat-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'index.js');
  writeFileSync(file, `
    export function createChat(hub, env) {
      const seen = globalThis.__s1chat = { msgs: [], left: [] };
      hub.route('GET', '/admin/ping', (req, res) => { res.writeHead(200); res.end('pong'); });
      return {
        handles: ['chat', 'pm', 's'],
        onHello(conn, msg) { if (msg.auth === 'banned') return { code: 'banned' }; if (msg.auth) conn.account = { id: 'acc1' }; },
        onMessage(conn, msg) { seen.msgs.push(msg.t); if (msg.t === 'pm') throw new Error('boom /secret/path.js'); hub.send(conn, { t: 'chat', ch: 'campus', text: 'ok' }); },
        onLeave(conn) { seen.left.push(conn.id); },
        features() { return { chat: true, pm: false }; },
        close() {},
      };
    }`);
  const srv = await startServer(t, {}, { chatModule: file });
  const c = client(srv);
  const w = await c.welcome;
  assert.deepEqual(w.features, { chat: true, pm: false, stream: false, auth: false });
  c.send({ t: 'chat', ch: 'campus', text: 'hi' });
  await c.next((f) => f.t === 'chat');
  c.send({ t: 'pm', to: 'x', text: 'hi' });
  const e = await c.next((f) => f.t === 'err' && f.code === 'server');
  assert.ok(!JSON.stringify(e).includes('boom'), 'no error text to the client');
  c.send(state(0, 0)); // a core type listed in handles stays with the core
  await until(placed(srv, w.id), 'the core applied the state');
  assert.deepEqual(globalThis.__s1chat.msgs, ['chat', 'pm']);
  const banned = client(srv, { hello: false });
  await banned.open;
  banned.send({ t: 'hello', v: 1, look: LOOK, auth: 'banned' });
  await banned.closedP;
  assert.equal(banned.closed, CLOSE.kicked);
  assert.ok(banned.frames.some((f) => f.t === 'err' && f.code === 'banned'));
  srv.hub.setFeatures({ chat: false, pm: false });
  await c.next((f) => f.t === 'features' && f.chat === false);
  c.send({ t: 'chat', ch: 'campus', text: 'hi' });
  await c.next((f) => f.t === 'err' && f.code === 'disabled');
  assert.equal(await (await fetch(`http://127.0.0.1:${srv.port}/admin/ping`)).text(), 'pong');
  // hub.nearby / hub.kick
  const d = client(srv); const wd = await d.welcome;
  d.send(state(10, 0)); await until(placed(srv, wd.id), 'd placed');
  const cc = srv.hub.conns.get(w.id);
  assert.deepEqual(srv.hub.nearby(cc, 40).map((x) => x.id), [wd.id]);
  assert.deepEqual(srv.hub.nearby(cc, 5), []);
  srv.hub.kick(srv.hub.conns.get(wd.id), 'banned');
  await d.closedP;
  assert.equal(d.closed, CLOSE.kicked);
  await until(() => globalThis.__s1chat.left.includes(wd.id), 'onLeave');
  assert.ok(globalThis.__s1chat.left.includes(wd.id));
});

test('idle timeout and hello timeout', async (t) => {
  // the server's clock stands still until both are connected: on a loaded machine the handshake itself can take
  // longer than 300 ms, and the client would be dropped for a late hello before it was welcomed (issue #44)
  let clk = 1e6;
  const srv = await startServer(t, {}, { now: () => clk, timing: { idleMs: 300, helloTimeoutMs: 300, sweepMs: 50 } });
  const a = client(srv);
  await a.welcome;
  const h = client(srv, { hello: false });
  await h.open;
  await until(() => srv.hub.sockets.size === 2, 'both connected');
  await sleep(120); // two sweeps and more with the clock still: nobody is dropped
  assert.equal(a.closed, null); assert.equal(h.closed, null);
  clk += 301;
  await Promise.all([a.closedP, h.closedP]);
  assert.equal(a.closed, CLOSE.idle);
  assert.ok(a.frames.some((f) => f.t === 'err' && f.code === 'idle'));
  assert.equal(h.closed, CLOSE.violation);
});

test('heartbeat: a client that never answers pings is dropped after two missed pongs', async (t) => {
  const hub = createHub(testConfig(), { timing: { pingMs: 20, sweepMs: 10_000 } });
  const ws = new FakeWS();
  let terminated = false, pings = 0;
  ws.ping = () => { pings++; };
  ws.terminate = () => { terminated = true; ws.readyState = 3; ws.emit('close', 1006); };
  hub.accept(ws, { ip: '127.0.0.1' });
  t.after(() => hub.close()); // also when a wait below gives up: the hub's timers would keep the run alive
  hub.start();
  // wait for the ping rounds, not 120 ms: a late event loop runs one coalesced interval per sleep (issue #44)
  await until(() => terminated, 'terminated');
  await hub.close();
  assert.ok(terminated);
  assert.equal(pings, 2, 'dropped on the round after its second unanswered ping');
  // a client that answers stays
  const hub2 = createHub(testConfig(), { timing: { pingMs: 20, sweepMs: 10_000 } });
  const ws2 = new FakeWS();
  let pings2 = 0;
  ws2.ping = () => { pings2++; queueMicrotask(() => ws2.emit('pong')); };
  let t2 = false; ws2.terminate = () => { t2 = true; };
  hub2.accept(ws2, { ip: '127.0.0.1' });
  t.after(() => hub2.close());
  hub2.start();
  await until(() => pings2 >= 6, 'six ping rounds');
  assert.equal(t2, false);
  await hub2.close();
});

test('graceful stop closes clients with 1001', async (t) => {
  const srv = await startServer(t);
  const c = client(srv);
  await c.welcome;
  await srv.stop();
  await c.closedP;
  assert.equal(c.closed, CLOSE.shutdown);
});

test('level (Part E): hello level clamped, lv only old + 1 and one per LEVEL_UP_MIN_MS, ignored silently otherwise', async (t) => {
  let off = 0;
  const srv = await startServer(t, {}, { now: () => Date.now() + off });
  const obs = client(srv);
  await obs.welcome;
  obs.send(state(0, 0));
  const hi = (level) => { const c = client(srv, { hello: false }); c.open.then(() => c.send({ t: 'hello', v: 1, look: LOOK, ...(level !== undefined ? { level } : {}) })); return c; };
  const cases = [[999, MAX_LEVEL], [-5, 1], ['7', 1], [2.5, 1], [undefined, 1], [12, 12]];
  const cs = cases.map(([lv]) => hi(lv));
  const ws = await Promise.all(cs.map((c) => c.type('welcome')));
  cs.forEach((c) => c.send(state(5, 5)));
  for (let i = 0; i < cases.length; i++) {
    const j = await obs.next((f) => f.t === 'join' && f.id === ws[i].id);
    assert.equal(j.level, cases[i][1], `hello level ${cases[i][0]}`);
  }
  const p = cs[5], pid = ws[5].id; // level 12
  p.send({ t: 'lv', level: 13 });
  const up = await obs.next((f) => f.t === 'lv' && f.id === pid);
  assert.deepEqual(up, { t: 'lv', id: pid, level: 13 });
  p.send({ t: 'lv', level: 14 });          // too soon
  p.send({ t: 'lv', level: 20 });          // skips
  p.send({ t: 'lv', level: '14' });        // wrong type
  await sleep(200);
  assert.equal(obs.frames.filter((f) => f.t === 'lv').length, 1);
  assert.ok(!p.frames.some((f) => f.t === 'err'), 'no error spam for ignored level-ups');
  off += LEVEL_UP_MIN_MS;
  p.send({ t: 'lv', level: 14 });
  await obs.next((f) => f.t === 'lv' && f.id === pid && f.level === 14);
  // a late joiner sees the current level in join
  const late = client(srv); await late.welcome; late.send(state(1, 1));
  const j = await late.next((f) => f.t === 'join' && f.id === pid);
  assert.equal(j.level, 14);
  // the level-0/60 edges: MAX_LEVEL cannot be exceeded
  const top = cs[0];
  off += LEVEL_UP_MIN_MS;
  top.send({ t: 'lv', level: MAX_LEVEL + 1 });
  await sleep(150);
  assert.ok(!obs.frames.some((f) => f.t === 'lv' && f.id === ws[0].id));
});

test('count carries banners from looks (Part E)', async (t) => {
  const srv = await startServer(t, {}, { timing: { countEveryMs: 50 } });
  const a = client(srv, { look: { ...LOOK, banner: 3 } }), b = client(srv, { look: { ...LOOK, banner: 3 } }), c = client(srv, { look: { ...LOOK, banner: 99 } });
  await Promise.all([a.welcome, b.welcome, c.welcome]);
  const cnt = await a.next((f) => f.t === 'count' && f.n === 3);
  assert.deepEqual(cnt.banners, { 3: 2 }, 'invalid banner falls back to none');
});

test('S2 hooks: account displayName from onHello, hub.rename re-sends join, non-list names refused', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 's1-chat2-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'index.js');
  writeFileSync(file, `
    export function createChat(hub) {
      return {
        handles: ['chat'],
        onHello(conn, msg) {
          if (msg.auth === 'good') conn.account = { id: 'a1', displayName: 'Calm Otter 42' };
          if (msg.auth === 'evil') conn.account = { id: 'a2', displayName: '<img src=x onerror=alert(1)>' };
        },
        onMessage() {}, onLeave() {}, features() { return { chat: false, pm: false }; }, close() {},
      };
    }`);
  const srv = await startServer(t, {}, { chatModule: file });
  const hi = (auth) => { const c = client(srv, { hello: false }); c.open.then(() => c.send({ t: 'hello', v: 1, look: LOOK, auth })); return c; };
  const good = hi('good'), evil = hi('evil');
  const [wg, we] = await Promise.all([good.type('welcome'), evil.type('welcome')]);
  assert.equal(wg.name, 'Calm Otter 42');
  assert.match(we.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.notEqual(we.name, '<img src=x onerror=alert(1)>');
  const obs = client(srv); await obs.welcome; obs.send(state(0, 0));
  evil.send(state(1, 1));
  await obs.next((f) => f.t === 'join' && f.id === we.id);
  const conn = srv.hub.conns.get(we.id);
  assert.equal(srv.hub.rename(conn, '<b>Admin</b>'), false);
  assert.equal(srv.hub.rename(conn, 'Brave Lynx 77'), true);
  const j = await obs.next((f) => f.t === 'join' && f.id === we.id && f.name === 'Brave Lynx 77');
  assert.equal(j.level, 1); assert.ok(j.look);
  assert.ok(!evil.frames.some((f) => f.t === 'join' && f.id === we.id), 'no join about yourself');
  assert.equal(srv.hub.names.free('Brave Lynx 77'), false);
  assert.equal(srv.hub.names.free(we.name), true, 'old name released');
});

// ---------- launch: proxy addresses and caps (docs/BRIEF-LAUNCH.md task 4) ----------
test('client address: forwarded headers only with TRUST_PROXY=1 and only from a loopback peer', async () => {
  const { clientIp } = await import('./server.js');
  const req = (peer, headers = {}) => ({ socket: { remoteAddress: peer }, headers });
  const fwd = { 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '10.0.0.1, 203.0.113.9' };
  assert.equal(clientIp(req('127.0.0.1', fwd), false), '127.0.0.1', 'TRUST_PROXY off: the socket');
  assert.equal(clientIp(req('203.0.113.50', fwd), true), '203.0.113.50', 'a remote peer never picks its address');
  assert.equal(clientIp(req('::ffff:198.51.100.3', fwd), true), '198.51.100.3');
  assert.equal(clientIp(req('127.0.0.1', fwd), true), '198.51.100.7', 'X-Real-IP from our proxy');
  assert.equal(clientIp(req('::1', fwd), true), '198.51.100.7');
  assert.equal(clientIp(req('::ffff:127.0.0.1', fwd), true), '198.51.100.7');
  assert.equal(clientIp(req('127.0.0.1', { 'x-forwarded-for': '10.0.0.1, 203.0.113.9' }), true), '203.0.113.9', 'else the last XFF hop');
  assert.equal(clientIp(req('127.0.0.1', { 'x-real-ip': 'evil', 'x-forwarded-for': 'x, not-an-ip' }), true), 'unknown', 'junk fails closed (Neon M2)');
  assert.equal(clientIp(req('127.0.0.1', { 'x-real-ip': '2001:db8::5' }), true), '2001:db8::5');
  assert.equal(clientIp(req('127.0.0.1', { 'x-real-ip': '::ffff:192.0.2.4' }), true), '192.0.2.4');
  assert.equal(clientIp(req('127.0.0.1'), true), '127.0.0.1');
});

test('behind the proxy: per-address cap counts the forwarded address; without TRUST_PROXY the header is ignored', async (t) => {
  const origin = 'http://127.0.0.1:5173';
  const srv = await startServer(t, { trustProxy: true, maxPerIp: 2 });
  const A = { Origin: origin, 'X-Real-IP': '198.51.100.7' }, B = { Origin: origin, 'X-Real-IP': '198.51.100.8' };
  const a1 = await rawWs(srv, A), a2 = await rawWs(srv, A), a3 = await rawWs(srv, A), b1 = await rawWs(srv, B);
  assert.deepEqual([a1.status, a2.status, a3.status, b1.status], [101, 101, 503, 101]);
  assert.deepEqual([...srv.hub.sockets].map((c) => c.ip).sort(), ['198.51.100.7', '198.51.100.7', '198.51.100.8']);
  for (const r of [a1, a2, a3, b1]) r.destroy();
  const plain = await startServer(t, { trustProxy: false, maxPerIp: 5 });
  const p = await rawWs(plain, A);
  assert.equal(p.status, 101);
  assert.deepEqual([...plain.hub.sockets].map((c) => c.ip), ['127.0.0.1']);
  p.destroy();
});

test('a lecture hall behind one address: 100 players join at once with the default caps', async (t) => {
  const { loadConfig } = await import('./config.js');
  const d = loadConfig({});
  assert.ok(d.maxPerIp >= 100 && d.connectBurst >= 100, 'defaults leave room for a lecture hall');
  const srv = await startServer(t, { maxPerIp: d.maxPerIp, maxConnections: d.maxConnections, connectRate: d.connectRate, connectBurst: d.connectBurst });
  const cs = Array.from({ length: 100 }, () => client(srv));
  const ws = await Promise.all(cs.map((c) => c.welcome));
  assert.equal(new Set(ws.map((w) => w.id)).size, 100);
  assert.equal(srv.hub.conns.size, 100);
  await Promise.all(cs.map((c) => c.close()));
});

test('upgrade attempts per address: the burst, then the refill rate (HTTP 429)', async (t) => {
  const srv = await startServer(t, { maxPerIp: 50, connectRate: 1, connectBurst: 10 });
  const st = [];
  // all twelve at once: one after the other they can take more than the second in which the bucket refills by one
  for (const r of await Promise.all(Array.from({ length: 12 }, () => rawWs(srv)))) { st.push(r.status); r.destroy(); }
  assert.deepEqual(st.sort(), [...Array(10).fill(101), 429, 429]);
  await sleep(1100);
  const r = await rawWs(srv); assert.equal(r.status, 101); r.destroy();
});

test('look.body: a shipped body travels to late joiners; forged, unknown or missing ones are dropped (old clients)', async (t) => {
  // the shape check alone
  assert.equal(validLook({ ...LOOK, body: 'f08' }).body, 'f08');
  for (const body of ['m99', 'f08 ', '../m04', '<b>', 42, null, { id: 'm04' }, ''.padEnd(5000, 'x')]) {
    const out = validLook({ ...LOOK, body });
    assert.ok(out, 'the rest of the look still passes');
    assert.equal('body' in out, false, 'forged body ' + JSON.stringify(body).slice(0, 20) + ' is dropped');
  }
  assert.equal('body' in validLook(LOOK), false, 'an old look without a body stays without one');
  assert.ok(BODIES.length === 16 && BODIES.every((b) => /^[mf]\d\d$/.test(b)));
  // over the wire: a joins with f08; b joins later and sees f08; a forged body from c never reaches anyone
  const srv = await startServer(t);
  const a = client(srv, { look: { ...LOOK, body: 'f08' } });
  const wa = await a.welcome;
  a.send(state(140, 507));
  const c = client(srv, { look: { ...LOOK, body: 'm99' } });
  const wc = await c.welcome;
  c.send(state(145, 507));
  await until(placed(srv, wa.id, wc.id), 'a and c placed');
  const b = client(srv);
  await b.welcome;
  b.send(state(150, 507));
  const ja = await b.next((f) => f.t === 'join' && f.id === wa.id);
  assert.equal(ja.look.body, 'f08', 'the late joiner gets the body the player resolved');
  const jc = await b.next((f) => f.t === 'join' && f.id === wc.id);
  assert.equal('body' in jc.look, false, 'a forged body is not relayed');
});
