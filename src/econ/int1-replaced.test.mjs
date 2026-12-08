// INT1 (#360 single session, main fed0a0a0) and ECON's client. A replaced tab: the server's {t:'session_replaced'}
// (then its 4001 close) or the same-browser guard's link.replaceLocally() both run link.js stopReplaced(), which sets
// ws = null before it closes the socket (so onClose, and its 'socket' event, do not run) and then setState('off').
// ECON's state handler takes 'off' like any state but 'online': onSocketClosed (endWait, resetSocketOrder,
// resetIdentity). A replaced tab never reconnects (connect() returns while link.stopped is 'session_replaced'), so the
// sent sign-out that CI2-2's 'socket' event clears can never carry into a next socket there.
// For a replace in every link state it can come in (online; joining before welcome on the first connect and on a
// reconnect; retrying with no socket), with ECON's timers armed (a wait's fallback, the settle path, the lock's hello
// wait): ECON's state is null, nothing is pending or busy, no ECON timer is left, canAct is false, and no frame goes
// after. Also: the merged link.js still says 'socket' { open: false } for an online socket that closes and for the
// sign-out force-close (outForce); link-socket.test.mjs has the pre-welcome close.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLink } from '../net/link.js';
import { createEconClient, BUSY_MS, REBIND_FALLBACK_MS } from './client.js';
import { fakeYear, econState, clock } from './testkit.mjs';

class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closedWith = null; FakeWS.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send(d) { this.sent.push(JSON.parse(d)); }
  close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.closedWith = code; queueMicrotask(() => this.onclose?.({ code })); }
  srv(m) { this.onmessage?.({ data: JSON.stringify(m) }); } // a frame from the server
  drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }); } // the network loses the socket
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };
const ACCOUNT = { pid: 'pA', name: 'Alice' };
const WELCOME = { t: 'welcome', id: 7, name: 'Alice' };

async function setup() {
  FakeWS.all.length = 0;
  const mem = new Map(), storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const link = createLink({ url: 'ws://campus.test:8510/ws', getLook: () => LOOK, WS: FakeWS, rand: () => 0.5, storage });
  const net = { get state() { return link.state; }, get auth() { return link.auth; }, on: (e, c) => link.on(e, c), sendExt: (o) => link.state === 'online' && !!link.send(o) };
  const year = fakeYear({ holderKind: 'guest' });
  const c = clock();
  const client = createEconClient({ net, year, setTimer: c.setTimer, clearTimer: c.clearTimer, now: c.now });
  const sockets = [];
  link.on('socket', (e) => sockets.push(e));
  link.connect();
  await tick();
  return { link, net, year, c, client, sockets, ws: () => FakeWS.all[FakeWS.all.length - 1] };
}
/** Online as Alice with her state shown (the connect cfg, the auth frame, YEAR's re-bind, the hello's answer). */
async function onlineAsAlice(t) {
  const ws = t.ws();
  ws.srv(WELCOME);
  assert.equal(t.link.state, 'online');
  ws.srv({ t: 'econ_cfg', on: true, book: false, market: false }); // the connect cfg (the guest's hello went on 'online')
  ws.srv({ t: 'auth', state: 'signed_in', account: ACCOUNT, token: 'tok' });
  const h0 = hellos(ws);
  t.year.set({ holderKind: 'account' }, 'account_merged');
  assert.equal(hellos(ws), h0 + 1, 'the account\'s hello');
  ws.srv({ t: 'econ_cfg', on: true, book: false, market: false });
  ws.srv(econState({ rev: 1, silver: 200 }));
  assert.equal(t.client.state.silver, 200);
  return ws;
}
const hellos = (ws) => ws.sent.filter((m) => m.t === 'econ_hello').length;
const sentCount = () => FakeWS.all.reduce((n, w) => n + w.sent.length, 0);
function assertClear(t, what) {
  assert.equal(t.link.state, 'off', what + ': the link is off');
  assert.equal(t.link.stopped, 'session_replaced');
  assert.equal(t.client.state, null, what + ': no state of the account');
  assert.equal(t.client.pending.length, 0, what + ': nothing pending');
  assert.equal(t.client.isBusy('store:wear.top.a'), false, what + ': nothing busy');
  assert.equal(t.client.waiting, false);
  assert.equal(t.client.canAct, false, what + ': canAct false');
  assert.equal(t.c.pending(), 0, what + ': no ECON timer left (no fallback, settle or lock hello)');
}
async function assertSilent(t, what) {
  const n = sentCount(), sockets = FakeWS.all.length;
  t.c.run(10 * 60_000); // ten minutes of ECON time
  assert.equal(t.client.storeBuy('wear.top.a'), null);
  assert.equal(t.client.sort(), null);
  assert.equal(t.client.hello(), false);
  t.link.connect(); // a replaced tab stays halted until a reload
  await new Promise((r) => setTimeout(r, 1100)); // past the link's first retry delay (1 s with rand 0.5)
  assert.equal(sentCount(), n, what + ': no frame after the replace');
  assert.equal(FakeWS.all.length, sockets, what + ': no new socket');
  assert.equal(t.client.state, null, what + ': still nothing shown');
}

test('replaced while online with an action unanswered past BUSY_MS (the settle path running): ECON clears and goes quiet', async () => {
  const t = await setup();
  try {
  const ws = await onlineAsAlice(t);
  assert.ok(t.client.storeBuy('wear.top.a'));
  const h0 = hellos(ws);
  t.c.run(BUSY_MS);
  assert.equal(hellos(ws), h0 + 1, 'the settle hello went');
  assert.ok(t.c.pending() > 0, 'the settle timer is armed');
  ws.srv({ t: 'session_replaced' }); // the server's word; its 4001 close comes after
  ws.close(4001);
  await tick();
  assertClear(t, 'online / settle');
  await assertSilent(t, 'online / settle');
  } finally { t.link.close(); }
});

test('replaced while online during an auth change\'s wait (its fallback armed): ECON clears, no fallback hello', async () => {
  const t = await setup();
  try {
  const ws = await onlineAsAlice(t);
  const h0 = hellos(ws);
  ws.srv({ t: 'auth', state: 'signed_in', account: { pid: 'pB', name: 'Bob' }, token: 't2' }); // a switch YEAR has not re-bound
  assert.equal(t.client.state, null);
  assert.ok(t.c.pending() > 0, 'the fallback is armed');
  t.link.replaceLocally(); // the same-browser guard (a newer tab)
  await tick();
  assertClear(t, 'online / wait');
  t.c.run(REBIND_FALLBACK_MS * 10);
  assert.equal(hellos(ws), h0, 'no fallback hello');
  await assertSilent(t, 'online / wait');
  } finally { t.link.close(); }
});

test('replaced while joining on the first connect (before welcome), the server\'s auth frame already in: ECON clears', async () => {
  const t = await setup();
  try {
  const ws = t.ws();
  assert.equal(t.link.state, 'connecting');
  ws.srv({ t: 'auth', state: 'signed_in', account: ACCOUNT, token: 'tok' }); // the connect's auth frame, before welcome
  assert.ok(t.c.pending() > 0, 'the wait\'s fallback is armed');
  ws.srv({ t: 'session_replaced' });
  ws.close(4001);
  await tick();
  assertClear(t, 'connecting');
  await assertSilent(t, 'connecting');
  } finally { t.link.close(); }
});

test('replaced while joining on a reconnect (retrying, a socket open, before welcome) with a wait open: ECON clears', async () => {
  const t = await setup();
  try {
  const ws0 = await onlineAsAlice(t);
  ws0.drop(); // the network loses socket 1: retrying
  assert.equal(t.link.state, 'retrying');
  assert.equal(t.client.state, null);
  await new Promise((r) => setTimeout(r, 1100)); // the retry opens socket 2
  const ws1 = t.ws();
  assert.notEqual(ws1, ws0);
  assert.equal(t.link.state, 'retrying', 'joining: no welcome yet');
  ws1.srv({ t: 'auth', state: 'signed_in', account: ACCOUNT }); // the reconnect's auth frame (hello.auth)
  assert.ok(t.c.pending() > 0, 'the wait\'s fallback is armed');
  ws1.srv({ t: 'session_replaced' });
  ws1.close(4001);
  await tick();
  assertClear(t, 'retrying / joining');
  await assertSilent(t, 'retrying / joining');
  } finally { t.link.close(); }
});

test('replaced while retrying with no socket (a local sign-out\'s wait open): ECON clears', async () => {
  const t = await setup();
  try {
  const ws0 = await onlineAsAlice(t);
  ws0.drop();
  assert.equal(t.link.state, 'retrying');
  t.link.auth.logout(); // not sent (no socket): a local sign-out starts the wait
  assert.ok(t.c.pending() > 0, 'the wait\'s fallback is armed');
  t.link.replaceLocally();
  await tick();
  assertClear(t, 'retrying / no socket');
  await assertSilent(t, 'retrying / no socket');
  } finally { t.link.close(); }
});

test('merged link.js: an online socket that closes, and the sign-out force-close (outForce), each say socket {open:false}', async () => {
  const t = await setup();
  try {
  const ws0 = await onlineAsAlice(t);
  ws0.drop(1006);
  assert.deepEqual(t.sockets, [{ open: false, code: 1006 }], 'an online socket\'s close');
  await new Promise((r) => setTimeout(r, 1100));
  const ws1 = t.ws();
  ws1.srv(WELCOME);
  ws1.srv({ t: 'auth', state: 'signed_in', account: ACCOUNT });
  assert.equal(t.link.state, 'online');
  t.link.auth.logout(); // sent; the server never answers: the link force-closes after OUT_WAIT_MS (4 s)
  await new Promise((r) => setTimeout(r, 4200));
  assert.equal(t.sockets.length, 2, 'the force-close is said');
  assert.equal(t.sockets[1].open, false);
  t.link.close();
  } finally { t.link.close(); }
});

test('replaced while online with a sign-out sent and unanswered (CI2\'s "sent" flag set): ECON clears and goes quiet', async () => {
  const t = await setup();
  try {
    const ws = await onlineAsAlice(t);
    assert.ok(t.link.auth.logout(), 'the sign-out went on the open socket');
    assert.ok(t.c.pending() > 0, 'the wait\'s fallback is armed');
    ws.srv({ t: 'session_replaced' }); // the server took the other session before it read the sign-out
    ws.close(4001);
    await tick();
    assertClear(t, 'online / sign-out sent');
    await assertSilent(t, 'online / sign-out sent');
  } finally { t.link.close(); }
});
