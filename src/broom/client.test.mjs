// The Broom Master's client state (src/broom/client.js): what it shows, what it sends, and what it forgets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GIVE_UP_MS, HELLO_GAP_MS, RESEND_MS, WAIT_RETRY_MS, broomIn, createBroomClient, makeReq, normalizeState,
} from './client.js';
import { BROOM_REQ_RE } from '../../shared/broom.js';

/** A link the tests drive: frames in with deliver(), frames out in `sent`, and a clock of its own. */
function fakeNet({ account = { pid: 'p1' }, state = 'online' } = {}) {
  const ls = { message: new Set(), state: new Set(), socket: new Set(), auth: new Set() };
  const net = {
    state,
    sent: [],
    refuse: false,
    auth: { account },
    sendExt(obj) { if (net.state !== 'online' || net.refuse) return false; net.sent.push(JSON.parse(JSON.stringify(obj))); return true; },
    on(ev, fn) { ls[ev].add(fn); return () => ls[ev].delete(fn); },
    emit(ev, v) { for (const fn of [...ls[ev]]) fn(v); },
    deliver(m) { net.emit('message', m); },
    go(st) { net.state = st; net.emit('state', st); },
    listeners: () => Object.values(ls).reduce((n, s) => n + s.size, 0),
  };
  return net;
}
function clock() {
  let t = 1_000_000, seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer(fn, ms) { const id = ++seq; timers.set(id, { at: t + Math.max(0, ms), fn }); return id; },
    clearTimer(id) { timers.delete(id); },
    pass(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next.at)) next = { id, ...x };
        if (!next) break;
        timers.delete(next.id);
        t = next.at;
        next.fn();
      }
      t = end;
    },
    get pending() { return timers.size; },
  };
}
const OK = { t: 'broom_state', ok: true, eq: 'pine', owned: {}, wb: 300, finds: { cone: 9, lens: 2 } };
const CFG_ON = { t: 'broom_cfg', on: true, v: 1 };
function setup(opts = {}) {
  const net = fakeNet(opts);
  const ck = clock();
  let flying = false;
  const client = createBroomClient({ net, flying: () => flying, now: ck.now, setTimer: ck.setTimer, clearTimer: ck.clearTimer });
  return { net, ck, client, fly: (v) => { flying = v; } };
}
/** A client that has its cfg and a state. */
function ready(state = OK, opts = {}) {
  const x = setup(opts);
  x.net.deliver(CFG_ON);
  x.net.deliver(state);
  x.ck.pass(HELLO_GAP_MS * 3); // the cfg's hello has gone, and the next one is free to go at once
  x.net.sent.length = 0;
  return x;
}
const types = (net) => net.sent.map((m) => m.t);

test('a request id is 16 characters the server accepts, and two are different', () => {
  const a = makeReq(), b = makeReq();
  assert.equal(a.length, 16);
  assert.match(a, BROOM_REQ_RE);
  assert.notEqual(a, b);
});

test('normalizeState: the frame\'s own shape, unknown fields dropped, and nothing guessed from a frame that does not hold together', () => {
  assert.deepEqual(normalizeState({ ...OK, extra: 1, owned: { aspen: { lv: 4, f: 2, x: 1 }, oak: { lv: 1, f: 0 } }, finds: { cone: 3, gold: 9, leaf: 0 } }),
    { ok: true, eq: 'pine', owned: { aspen: { lv: 4, f: 2 } }, wb: 300, finds: { cone: 3 } });
  for (const why of ['guest', 'wait', 'closed']) assert.deepEqual(normalizeState({ t: 'broom_state', ok: false, why }), { ok: false, why });
  const wait = { ok: false, why: 'wait' };
  assert.deepEqual(normalizeState({ ok: false, why: 'something' }), wait);
  assert.deepEqual(normalizeState(null), wait);
  assert.deepEqual(normalizeState({ ...OK, eq: 'oak' }), wait, 'an unknown wood ridden');
  assert.deepEqual(normalizeState({ ...OK, eq: 'aspen' }), wait, 'a wood ridden that is not owned');
  assert.deepEqual(normalizeState({ ...OK, eq: 'aspen', owned: { aspen: { lv: 10, f: 0 } } }), wait, 'a level outside 0..9 is no broom');
  assert.deepEqual(normalizeState({ ...OK, wb: -5 }).wb, 0);
  assert.deepEqual(normalizeState({ ...OK, wb: 1.5 }).wb, 0);
  assert.deepEqual(normalizeState({ ...OK, owned: { __proto__: { lv: 1, f: 0 } }, finds: [1, 2] }).owned, {});
  // the starter before its first press has no entry and reads +0 with no misses; another wood not owned is no broom
  assert.deepEqual(broomIn(normalizeState(OK), 'pine'), { lv: 0, f: 0 });
  assert.equal(broomIn(normalizeState(OK), 'aspen'), null);
  assert.equal(broomIn({ ok: false, why: 'guest' }, 'pine'), null);
});

test('nothing is shown before the first state; a hello goes out once per socket and the cfg starts the state', () => {
  const { net, client } = setup();
  assert.deepEqual(types(net), ['broom_hello'], 'loaded on an open socket: one hello');
  assert.equal(client.state, null);
  assert.deepEqual(client.cfg, { on: false });
  assert.equal(client.skin(), null);
  assert.equal(client.hello(), false, 'no second hello before the server has said the Master is open');
  let cfgs = 0, states = 0;
  client.on('cfg', () => cfgs++); client.on('state', () => states++);
  net.deliver(OK);
  assert.equal(client.state, null, 'a state before any cfg is not shown');
  net.deliver(CFG_ON);
  assert.deepEqual(client.cfg, { on: true });
  assert.equal(cfgs, 1);
  net.deliver({ ...OK, eq: 'aspen', owned: { aspen: { lv: 7, f: 1 } } });
  assert.equal(states, 1);
  assert.deepEqual(client.skin(), { wood: 'aspen', level: 7 });
  // every state replaces the last one whole
  net.deliver({ t: 'broom_state', ok: true, eq: 'pine', owned: {}, wb: 0, finds: {} });
  assert.deepEqual(client.state, { ok: true, eq: 'pine', owned: {}, wb: 0, finds: {} });
  assert.deepEqual(client.skin(), { wood: 'pine', level: 0 });
  // the same state again says nothing
  net.deliver({ t: 'broom_state', ok: true, eq: 'pine', owned: {}, wb: 0, finds: {} });
  assert.equal(states, 2);
});

test('a cfg of another protocol version, or off, closes: no state, no action, and it opens again on the next cfg', async () => {
  const { net, client } = ready();
  net.deliver({ t: 'broom_cfg', on: true, v: 2 });
  assert.deepEqual(client.cfg, { on: false });
  assert.equal(client.state, null);
  assert.deepEqual(await client.buy('aspen'), { ok: false, code: 'closed' });
  assert.deepEqual(net.sent, []);
  net.deliver(OK);
  assert.equal(client.state, null, 'a state of a closed Master is not shown');
  net.deliver(CFG_ON);
  assert.deepEqual(types(net), ['broom_hello']);
});

test('two hellos are never closer than the gap; the later one goes when the gap has passed', () => {
  const { net, ck, client } = ready();
  assert.equal(client.hello(), true);
  assert.equal(client.hello(), true);
  assert.equal(client.hello(), true);
  assert.deepEqual(types(net), ['broom_hello']);
  ck.pass(HELLO_GAP_MS);
  assert.deepEqual(types(net), ['broom_hello', 'broom_hello']);
  ck.pass(HELLO_GAP_MS * 3);
  assert.deepEqual(types(net), ['broom_hello', 'broom_hello']);
});

test('a press sends the level and misses the state shows, with a fresh id, and resolves with its own answer', async () => {
  const { net, client } = ready({ ...OK, owned: { pine: { lv: 7, f: 3 } } });
  const p = client.up('pine', 'lens');
  assert.equal(client.busy, true);
  const sent = net.sent[0];
  assert.deepEqual({ ...sent, req: null }, { t: 'broom_up', wood: 'pine', lv: 7, fails: 3, kind: 'lens', req: null });
  assert.match(sent.req, BROOM_REQ_RE);
  // one action at a time
  assert.deepEqual(await client.equip('pine'), { ok: false, code: 'rate' });
  // an answer for another id is not this press's
  net.deliver({ t: 'broom_result', req: 'someone-elses-1', ok: true, act: 'up', outcome: 'up' });
  assert.equal(client.busy, true);
  net.deliver({ t: 'broom_result', req: sent.req, ok: true, act: 'up', wood: 'pine', from: 7, to: 6, outcome: 'drop', r1: 9000, need: 4600, r2: 100, drop: 3333, kind: 'lens', wb: 150 });
  assert.deepEqual(await p, { ok: true, act: 'up', wood: 'pine', from: 7, to: 6, outcome: 'drop', r1: 9000, need: 4600, r2: 100, drop: 3333, kind: 'lens', wb: 150 });
  assert.equal(client.busy, false);
  // the next press has another id
  const p2 = client.up('pine', 'lens');
  assert.notEqual(net.sent.at(-1).req, sent.req);
  net.deliver({ t: 'broom_result', req: net.sent.at(-1).req, ok: false, code: 'no_finds', kind: 'lens', need: 1, have: 0 });
  assert.deepEqual(await p2, { ok: false, code: 'no_finds', kind: 'lens', need: 1, have: 0 });
  // a refusal with no code reads as internal, never as a success
  const p3 = client.buy('aspen');
  net.deliver({ t: 'broom_result', req: net.sent.at(-1).req });
  assert.deepEqual(await p3, { ok: false, code: 'internal' });
});

test('the starter before its first press is sent as +0 with no misses; a wood not owned is refused here', async () => {
  const { net, client } = ready();
  const p = client.up('pine', 'cone');
  assert.deepEqual({ ...net.sent[0], req: 0 }, { t: 'broom_up', wood: 'pine', lv: 0, fails: 0, kind: 'cone', req: 0 });
  net.deliver({ t: 'broom_result', req: net.sent[0].req, ok: true, act: 'up', outcome: 'up', from: 0, to: 1 });
  await p;
  net.sent.length = 0;
  assert.deepEqual(await client.up('aspen', 'leaf'), { ok: false, code: 'not_owned' });
  assert.deepEqual(await client.up('oak', 'leaf'), { ok: false, code: 'bad_args' });
  assert.deepEqual(await client.buy('oak'), { ok: false, code: 'bad_args' });
  assert.deepEqual(await client.equip(null), { ok: false, code: 'bad_args' });
  assert.deepEqual(net.sent, []);
  const q = client.buy('aspen');
  assert.deepEqual({ ...net.sent[0], req: 0 }, { t: 'broom_buy', wood: 'aspen', req: 0 });
  net.deliver({ t: 'broom_result', req: net.sent[0].req, ok: true, act: 'buy', wood: 'aspen', wb: 150, kind: 'leaf' });
  await q;
  const e = client.equip('aspen');
  assert.deepEqual({ ...net.sent[1], req: 0 }, { t: 'broom_equip', wood: 'aspen', req: 0 });
  net.deliver({ t: 'broom_result', req: net.sent[1].req, ok: true, act: 'equip', wood: 'aspen' });
  assert.deepEqual(await e, { ok: true, act: 'equip', wood: 'aspen' });
});

test('no action goes out without a state that names brooms: each refusal says the state\'s own reason', async () => {
  for (const why of ['guest', 'wait', 'closed']) {
    const { net, client } = ready({ t: 'broom_state', ok: false, why });
    assert.deepEqual(await client.up('pine', 'cone'), { ok: false, code: why });
    assert.deepEqual(await client.buy('aspen'), { ok: false, code: why });
    assert.deepEqual(await client.equip('pine'), { ok: false, code: why });
    assert.deepEqual(net.sent.filter((m) => m.t !== 'broom_hello'), []);
  }
  const { net, client } = setup();
  net.deliver(CFG_ON);
  net.sent.length = 0;
  assert.deepEqual(await client.up('pine', 'cone'), { ok: false, code: 'wait' }, 'no state yet');
  assert.deepEqual(net.sent, []);
  // offline, and a link that refuses the frame
  const off = ready();
  off.net.refuse = true;
  assert.deepEqual(await off.client.buy('aspen'), { ok: false, code: 'closed' });
  assert.equal(off.client.busy, false);
});

test('an unanswered press is sent once more with the same id, then given up as timeout with a hello', async () => {
  const { net, ck, client } = ready();
  const p = client.up('pine', 'cone');
  const first = net.sent[0];
  ck.pass(RESEND_MS - 1);
  assert.equal(net.sent.length, 1);
  ck.pass(1);
  assert.deepEqual(net.sent[1], first, 'the same frame, the same id');
  ck.pass(GIVE_UP_MS - RESEND_MS - 1);
  assert.equal(client.busy, true);
  ck.pass(1);
  assert.deepEqual(await p, { ok: false, code: 'timeout' });
  assert.deepEqual(types(net), ['broom_up', 'broom_up', 'broom_hello']);
  // a late answer to it is ignored, and never resolves the next action
  const q = client.buy('aspen');
  net.deliver({ t: 'broom_result', req: first.req, ok: true, act: 'up', outcome: 'up' });
  assert.equal(client.busy, true);
  net.deliver({ t: 'broom_result', req: net.sent.at(-1).req, ok: false, code: 'owned' });
  assert.deepEqual(await q, { ok: false, code: 'owned' });
  assert.equal(ck.pending, 0, 'no timer is left behind');
});

test('the answer to the second sending settles it: the stored result, once', async () => {
  const { net, ck, client } = ready();
  const p = client.up('pine', 'cone');
  ck.pass(RESEND_MS);
  net.deliver({ t: 'broom_result', req: net.sent[0].req, ok: true, act: 'up', outcome: 'stay', from: 0, to: 0 });
  assert.deepEqual(await p, { ok: true, act: 'up', outcome: 'stay', from: 0, to: 0 });
  ck.pass(GIVE_UP_MS * 2);
  assert.deepEqual(types(net), ['broom_up', 'broom_up'], 'no third sending and no give-up after the answer');
});

test('the socket going ends everything: state, cfg and the unanswered action; nothing is resent on the next socket', async () => {
  const { net, ck, client } = ready({ ...OK, eq: 'aspen', owned: { aspen: { lv: 9, f: 0 } } });
  const p = client.up('pine', 'cone');
  const req = net.sent[0].req;
  let states = 0; client.on('state', () => states++);
  net.go('retrying');
  assert.deepEqual(await p, { ok: false, code: 'timeout' });
  assert.equal(client.state, null);
  assert.deepEqual(client.cfg, { on: false });
  assert.equal(client.skin(), null, 'the plain broom until the next socket says otherwise');
  assert.equal(states, 1);
  net.sent.length = 0;
  ck.pass(GIVE_UP_MS * 2);
  assert.deepEqual(net.sent, []);
  net.go('online');
  assert.deepEqual(types(net), ['broom_hello'], 'a hello, and nothing of the old socket');
  net.deliver(CFG_ON);
  net.deliver(OK);
  ck.pass(GIVE_UP_MS * 2);
  assert.equal(net.sent.filter((m) => m.t === 'broom_up').length, 0);
  // an answer to the old socket's action that comes on the new one is nobody's
  net.deliver({ t: 'broom_result', req, ok: true, act: 'up', outcome: 'up' });
  assert.equal(client.busy, false);
  // a socket that closes without a state change (the link's own word) ends things the same way
  const q = client.buy('aspen');
  net.emit('socket', { open: false });
  assert.deepEqual(await q, { ok: false, code: 'timeout' });
  assert.equal(client.state, null);
});

test('a sign-in or sign-out at the link: the last identity\'s state and action go, and a hello asks for the next one', async () => {
  for (const state of ['signed_in', 'signed_out']) {
    const { net, ck, client } = ready({ ...OK, eq: 'aspen', owned: { aspen: { lv: 9, f: 0 } } });
    const p = client.up('aspen', 'lens');
    net.sent.length = 0;
    if (state === 'signed_out') net.auth.account = null;
    net.emit('auth', { t: 'auth', state, local: state === 'signed_out' });
    assert.deepEqual(await p, { ok: false, code: 'wait' });
    assert.equal(client.state, null);
    assert.equal(client.skin(), null);
    assert.deepEqual(client.cfg, { on: true }, 'the Master is still open');
    assert.deepEqual(types(net), ['broom_hello']);
    ck.pass(GIVE_UP_MS * 2);
    assert.equal(net.sent.filter((m) => m.t === 'broom_up').length, 0, 'the action is never sent again');
  }
  // an auth frame that changes nothing (a code was sent, an error) changes nothing here
  const { net, client } = ready();
  net.emit('auth', { t: 'auth', state: 'code_sent' });
  assert.equal(client.state.ok, true);
  assert.deepEqual(net.sent, []);
});

test('brooms are an account\'s: a state that names brooms is not shown while the link names no account', () => {
  // the account signed out here; a frame the server sent it before it knew is still on its way
  const { net, ck, client } = ready({ ...OK, eq: 'aspen', owned: { aspen: { lv: 9, f: 0 } } });
  net.auth.account = null;
  net.emit('auth', { t: 'auth', state: 'signed_out', local: true, sent: true });
  net.deliver({ ...OK, eq: 'aspen', owned: { aspen: { lv: 9, f: 0 } } });
  assert.deepEqual(client.state, { ok: false, why: 'wait' });
  assert.equal(client.skin(), null);
  // the guest's own state is shown
  net.deliver({ t: 'broom_state', ok: false, why: 'guest' });
  assert.deepEqual(client.state, { ok: false, why: 'guest' });
  ck.pass(60_000);
  assert.equal(ck.pending, 0, 'and nothing keeps asking');
});

test('while the server says wait, the client asks again (2, 4, 8, 16, then every 30 s) and stops at the first real state', () => {
  const { net, ck, client } = setup();
  net.deliver(CFG_ON);
  ck.pass(HELLO_GAP_MS); // the cfg's hello has gone
  net.deliver({ t: 'broom_state', ok: false, why: 'wait' });
  const hellos = () => net.sent.filter((m) => m.t === 'broom_hello').length;
  let at = hellos();
  for (let i = 0; i < 7; i++) {
    const ms = WAIT_RETRY_MS[Math.min(i, WAIT_RETRY_MS.length - 1)];
    ck.pass(ms - 1);
    assert.equal(hellos(), at, `not before ${ms} ms (step ${i})`);
    ck.pass(1);
    at++;
    assert.equal(hellos(), at, `at ${ms} ms (step ${i})`);
    net.deliver({ t: 'broom_state', ok: false, why: 'wait' });
  }
  net.deliver(OK);
  ck.pass(120_000);
  assert.equal(hellos(), at, 'no hello after the state came');
  assert.equal(ck.pending, 0);
  assert.equal(client.state.ok, true);
});

test('flying() never throws, on() gives an off, and dispose takes every listener and timer away', async () => {
  const net = fakeNet();
  const ck = clock();
  const client = createBroomClient({ net, flying: () => { throw new Error('boom'); }, now: ck.now, setTimer: ck.setTimer, clearTimer: ck.clearTimer });
  assert.equal(client.flying(), false);
  net.deliver(CFG_ON);
  net.deliver(OK);
  let n = 0;
  const off = client.on('state', () => n++);
  off();
  net.deliver({ ...OK, wb: 1 });
  assert.equal(n, 0);
  assert.equal(typeof client.on('nothing', () => {}), 'function');
  const p = client.up('pine', 'cone');
  client.dispose();
  assert.deepEqual(await p, { ok: false, code: 'closed' });
  assert.equal(net.listeners(), 0);
  assert.equal(ck.pending, 0);
  assert.equal(client.state, null);
  net.deliver(CFG_ON);
  assert.deepEqual(client.cfg, { on: false });
  assert.deepEqual(await client.buy('aspen'), { ok: false, code: 'closed' });
});

test('a client made while offline says its hello when the socket comes', () => {
  const { net } = setup({ state: 'connecting' });
  assert.deepEqual(net.sent, []);
  net.go('online');
  assert.deepEqual(types(net), ['broom_hello']);
});
