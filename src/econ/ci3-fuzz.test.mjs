// CI3-2, a seeded fuzz over the settle path. A model server answers one socket's frames in order, as the real one
// does (server/econ/index.js): a hello it takes is answered with econ_cfg then econ_state, a hello it refuses (the lock,
// a rate) gets nothing; an action is answered with its econ_result then econ_state, or dropped with no answer (the
// link's global rate bucket); it also pushes states of its own at any time (another tab, a timer), each built from what
// it has handled so far. Frames reach the client late, in order. Sockets close at random (the server handles or drops
// what was still in transit, and the next socket starts with its connect cfg).
// Asserts:
//  (i)  safety: a store buy goes only when every earlier buy of the same kind is settled for the client: the server
//       has handled it and the client has received a frame the server sent after that (or its socket closed). So a
//       second click can never charge twice while the first is unknown;
//  (ii) no wedge: once the server is steady (every frame answered, every frame delivered), every key is free within a
//       bound of settle rounds: one per hello the server refused that no later answer has drained, plus two.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconClient, BUSY_MS } from './client.js';
import { fakeNet, econState, clock } from './testkit.mjs';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KINDS = ['wear.top.a', 'wear.hat.b'];

function run(seed, steps) {
  const r = mulberry32(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const c = clock();
  const net = fakeNet();
  const client = createEconClient({ net, setTimer: c.setTimer, clearTimer: c.clearTimer, now: c.now });
  const bad = [];
  let sock = 0;
  let inPtr = 0; // next client frame (index in net.sent) the server handles
  let out = []; // frames in transit to the client, in order: { m, pos }
  let gen = 0; // frames the server has sent on this socket
  let delivered = 0; // of them, received by the client
  let rev = 0;
  let refusedOpen = 0; // hellos refused on this socket (an upper bound of the stale ones)
  const buys = []; // every store buy sent: { kind, req, sock, idx, handled, pos, closed }
  const byIdx = new Map();
  const push = (m) => { out.push({ m, pos: gen++ }); };
  const state = () => push(econState({ rev: ++rev }));
  function openSocket() {
    sock++; out = []; gen = 0; delivered = 0; refusedOpen = 0;
    net.state = 'online';
    net.emit('state', 'online'); // the client may say hello before the connect cfg arrives
    push({ t: 'econ_cfg', on: true, book: false, market: false });
    state(); // the adoption push
  }
  function handle(steady) {
    while (inPtr < net.sent.length && net.sent[inPtr].sock !== sock) inPtr++;
    if (inPtr >= net.sent.length) return false;
    const m = net.sent[inPtr++];
    if (m.t === 'econ_hello') {
      if (!steady && r() < 0.25) { refusedOpen++; return true; }
      push({ t: 'econ_cfg', on: true, book: false, market: false }); state();
      return true;
    }
    const b = byIdx.get(inPtr - 1);
    if (b) { b.handled = true; b.pos = gen; }
    if (!steady && r() < 0.15) return true; // dropped: no answer, ever
    push({ t: 'econ_result', req: m.req, ok: true, price: 10 }); state();
    return true;
  }
  function deliver() {
    if (!out.length) return false;
    const { m } = out.shift();
    delivered++;
    net.recv(m);
    return true;
  }
  // every frame the client sends is tagged with its socket
  const sendExt = net.sendExt;
  net.sendExt = (o) => { const ok = sendExt.call(net, o); if (ok) net.sent[net.sent.length - 1].sock = sock; return ok; };
  function click() {
    const kind = pick(KINDS);
    const before = net.sent.length;
    const req = client.storeBuy(kind);
    if (!req) return;
    for (const b of buys) {
      if (b.kind !== kind || b.closed) continue;
      const settled = b.handled && b.sock === sock && delivered > b.pos;
      if (!settled) bad.push({ seed, kind, first: b.req, second: req, handled: b.handled, at: c.now() });
    }
    const b = { kind, req, sock, idx: before, handled: false, pos: Infinity, closed: false };
    buys.push(b); byIdx.set(before, b);
  }
  function closeSocket() {
    // what was in transit to the server is handled or lost; nothing more reaches the client from this socket
    while (handle(false));
    for (const b of buys) if (b.sock === sock) b.closed = true;
    net.state = 'retrying';
    net.emit('state', 'retrying');
    net.emit('socket', { open: false, code: 1006 });
    openSocket();
  }
  openSocket();
  for (let i = 0; i < steps; i++) {
    const x = r();
    if (x < 0.22) click();
    else if (x < 0.42) handle(false);
    else if (x < 0.62) deliver();
    else if (x < 0.70) state();
    else if (x < 0.97) c.run(Math.floor(r() * 6000));
    else closeSocket();
  }
  // steady: everything answered and delivered; the clock runs in 500 ms steps
  const t0 = c.now();
  const bound = (refusedOpen + 2) * BUSY_MS + 1000;
  let freeAt = null;
  for (let ms = 0; ms <= bound + BUSY_MS; ms += 500) {
    while (handle(true) || deliver());
    if (client.pending.length === 0) { freeAt = c.now() - t0; break; }
    c.run(500);
  }
  if (freeAt == null || freeAt > bound) bad.push({ seed, wedged: true, pending: client.pending.length, refusedOpen, freeAt });
  client.dispose();
  return { bad, freeAt, buys: buys.length };
}

test('CI3-2 fuzz: a second buy never goes while the first is unsettled; no key wedges once the server is steady', () => {
  const RUNS = Number(process.env.CI3_FUZZ_RUNS || 2000);
  const STEPS = Number(process.env.CI3_FUZZ_STEPS || 60);
  const bad = [];
  let worst = 0, buys = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const res = run(seed, STEPS);
    bad.push(...res.bad);
    buys += res.buys;
    if (res.freeAt != null) worst = Math.max(worst, res.freeAt);
  }
  if (process.env.CI3_FUZZ_LOG) console.log(JSON.stringify({ runs: RUNS, steps: STEPS, buys, worstFreeMs: worst, bad: bad.length }));
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} violations`);
  assert.ok(buys > RUNS, 'the runs did buy');
});
