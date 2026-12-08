// A signed-in page shows its ECON state one round trip after the link's auth frame, not after the 2 s fallback: the
// auth frame of a resumed session (no token) that names the account YEAR already holds on this socket needs no wait
// (CI1-same). Every real change of who is on the socket still waits for YEAR's re-bind: a sign-in from a guest, a
// sign-out, another account, a token-bearing sign-in that restarts the page on another owner's slot. A socket whose
// hello carried a session shows nothing until an auth frame on this socket names its account. Frames come at the
// times the server sends them (ms on the test clock from the page's start).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconClient, REBIND_FALLBACK_MS } from './client.js';
import { fakeNet, fakeYear, econState, clock } from './testkit.mjs';

const ENDS = { sessionEnds: 9_000_000_000_000, serverNow: 1_800_000_000_000 }; // the session's end, as signed_in carries it

/**
 * A page before its socket opens. `session`: the link holds a stored session (it goes in the hello); `account`: the pid
 * the link still names (a previous socket's), or null.
 */
function page({ session = true, account = null } = {}) {
  const net = fakeNet();
  net.state = 'closed';
  net.auth.hasToken = session;
  net.auth.account = account ? { pid: account, name: 'x' } : null;
  const year = fakeYear({ online: false, holderKind: null });
  const c = clock();
  const client = createEconClient({ net, year, setTimer: c.setTimer, clearTimer: c.clearTimer, now: c.now });
  const sent = [];
  const send0 = net.sendExt;
  net.sendExt = (o) => { const ok = send0(o); if (ok) sent.push({ t: o.t, at: c.now() }); return ok; };
  const shown = [];
  client.on('state', (s) => shown.push({ silver: s.silver, at: c.now() }));
  const holders = [];
  client.on('holder', (h) => holders.push(h.reason));
  const at = (ms) => c.run(ms - c.now());
  const p = {
    net, year, c, client, sent, shown, holders, at,
    hellos: () => sent.filter((m) => m.t === 'econ_hello').map((m) => m.at),
    open() { net.state = 'online'; net.emit('state', 'online'); },
    close({ keepYear = false } = {}) {
      net.state = 'closed'; net.emit('state', 'closed');
      if (!keepYear) year.set({ online: false, serverAuthoritative: false, holderKind: null }, 'offline');
    },
    yearState(kind, reason = null) { year.set({ online: true, serverAuthoritative: true, holderKind: kind }, reason); },
    cfg() { net.recv({ t: 'econ_cfg', on: true }); },
    state(rev, silver) { net.recv(econState({ rev, silver })); },
    signedIn(pid, token = null) {
      net.auth.account = { pid, name: 'x' };
      if (token) net.auth.hasToken = true;
      net.emit('auth', { t: 'auth', state: 'signed_in', ...(token ? { token } : {}), ...ENDS, account: net.auth.account });
    },
    signedOut(extra = {}) {
      net.auth.account = null;
      net.auth.hasToken = false;
      net.emit('auth', { t: 'auth', state: 'signed_out', ...extra });
    },
  };
  return p;
}

/** A signed-in page in the server's real cold-start order; the hello's answer at `answerAt`. -> the page */
function coldSignedIn(pid = 'pidA', { answerAt = 36, silver = 222 } = {}) {
  const p = page();
  p.at(29); p.open();
  p.at(31); p.yearState('account');
  p.at(32); p.cfg(); p.state(1, 111); p.signedIn(pid);
  p.at(answerAt); p.cfg(); p.state(2, silver);
  return p;
}

test('cold signed-in start in the measured frame order: the first state is shown 36 ms in, from a hello sent at the auth frame; nothing at the fallback', () => {
  const p = page();
  p.at(29); p.open();
  p.at(31); p.yearState('account'); // YEAR binds the session at join
  p.at(32); p.cfg(); p.state(1, 111); // pushed at join, before the link names the account
  assert.deepEqual(p.shown, [], 'the state before the auth frame is not shown');
  assert.deepEqual(p.hellos(), [], 'no hello before the auth frame');
  p.signedIn('pidA'); // the chat module's auth frame, a tick later, no token
  assert.deepEqual(p.hellos(), [32], 'the hello goes at the auth frame');
  p.at(34); p.yearState('account'); // YEAR's second year_state for the same holder
  p.at(36); p.cfg(); p.state(2, 222); // the hello's answer
  assert.deepEqual(p.shown, [{ silver: 222, at: 36 }]);
  assert.ok(p.shown[0].at < 200, 'under 200 ms from the page\'s start');
  const n = p.sent.length;
  p.at(36 + REBIND_FALLBACK_MS * 2);
  assert.equal(p.sent.length, n, 'nothing is sent at the fallback');
  assert.ok(p.client.canAct);
});

test('guest to account by code: the token-bearing frame waits; a state before YEAR\'s re-bind is dropped; the hello goes at the re-bind', () => {
  const p = page({ session: false });
  p.at(10); p.open();
  p.at(12); p.yearState('guest');
  p.at(13); p.cfg(); p.state(1, 50);
  p.at(15); p.cfg(); p.state(2, 50);
  assert.equal(p.client.state.silver, 50, 'the guest\'s state shows');
  const h0 = p.hellos().length;
  p.at(500); p.signedIn('pidA', 'tokA');
  assert.equal(p.client.state, null);
  assert.equal(p.hellos().length, h0, 'no hello at a sign-in by code');
  assert.equal(p.client.sort(), null);
  p.at(520); p.state(3, 50); // the guest's, sent before the server handled the sign-in
  assert.equal(p.client.state, null);
  p.at(600); p.yearState('account', 'account_merged');
  assert.deepEqual(p.hellos().slice(h0), [600], 'the hello at YEAR\'s re-bind');
  p.at(610); p.cfg(); p.state(4, 900);
  assert.equal(p.client.state.silver, 900);
  // and with no re-bind, the fallback ends the wait but YEAR's guest never shows to the signed-in link
  const q = page({ session: false });
  q.at(10); q.open(); q.at(12); q.yearState('guest'); q.cfg(); q.state(1, 50);
  const g0 = q.hellos().length;
  q.at(500); q.signedIn('pidA', 'tokA');
  q.at(500 + REBIND_FALLBACK_MS);
  assert.equal(q.hellos().length, g0);
  q.state(5, 50);
  assert.equal(q.client.state, null);
});

test('account to guest: a sent sign-out waits; a signed_in frame during it does not end it; YEAR\'s re-bind to the guest does', () => {
  const p = coldSignedIn();
  const h0 = p.hellos().length;
  p.at(1000); p.signedOut({ local: true, sent: true });
  assert.equal(p.client.state, null);
  p.at(1010); p.signedIn('pidA'); // the link drops this while its sign-out waits; here it comes anyway
  p.at(1020); p.yearState('account'); // still the account's year_state
  assert.equal(p.hellos().length, h0, 'no hello for the account signing out');
  p.at(1030); p.signedOut(); // the server's answer
  p.at(1040); p.yearState('guest', 'signed_out');
  assert.deepEqual(p.hellos().slice(h0), [1040], 'the guest\'s hello at YEAR\'s re-bind');
  p.at(1050); p.cfg(); p.state(5, 10);
  assert.equal(p.client.state.silver, 10);
});

test('account A to account B: B by code waits, a token-less B after A was confirmed on the socket waits, and nothing before YEAR\'s re-bind shows', () => {
  for (const token of ['tokB', null]) {
    const p = coldSignedIn('pidA');
    const h0 = p.hellos().length;
    p.at(1000); p.signedIn('pidB', token);
    assert.equal(p.client.state, null, `${token}: A's state goes`);
    assert.equal(p.hellos().length, h0, `${token}: no hello before YEAR re-binds`);
    p.at(1010); p.state(3, 222); // A's, sent before the server handled the switch
    assert.equal(p.client.state, null, `${token}: A's state never shows under B`);
    assert.equal(p.client.sort(), null);
    p.at(1100); p.yearState('account', 'account_merged');
    assert.deepEqual(p.hellos().slice(h0), [1100], `${token}: B's hello at the re-bind`);
    p.at(1110); p.cfg(); p.state(4, 7);
    assert.equal(p.client.state.silver, 7);
  }
  // a token-less B while A's wait runs: it restarts the wait, never ends it
  const p = coldSignedIn('pidA');
  const h0 = p.hellos().length;
  p.at(1000); p.signedIn('pidB', 'tokB');
  p.at(1500); p.signedIn('pidB');
  p.at(1000 + REBIND_FALLBACK_MS);
  assert.equal(p.hellos().length, h0, 'the first wait\'s fallback is gone');
});

test('a token-less signed_in while a wait runs restarts it: the hello comes at the new fallback, not before', () => {
  const p = coldSignedIn('pidA');
  const h0 = p.hellos().length;
  p.at(1000); p.signedIn('pidA', 'tokA2'); // a sign-in by code (a new session) on the same account: waits
  p.at(1500); p.signedIn('pidA'); // a refresh during the wait
  p.at(1000 + REBIND_FALLBACK_MS);
  assert.equal(p.hellos().length, h0, 'not ended at the first fallback');
  p.at(1500 + REBIND_FALLBACK_MS);
  assert.deepEqual(p.hellos().slice(h0), [1500 + REBIND_FALLBACK_MS], 'the restarted wait\'s fallback');
});

test('chat coming back on (YEAR bound a guest at join): the token-less signed_in waits until YEAR re-binds the account', () => {
  const p = page({ session: true });
  p.at(29); p.open();
  p.at(31); p.yearState('guest'); // the server had no account for the socket at join
  p.at(32); p.cfg(); p.state(1, 50);
  const h0 = p.hellos().length;
  p.at(5000); p.signedIn('pidA'); // the held session attached
  assert.equal(p.client.state, null);
  p.at(5010); p.state(2, 50);
  assert.equal(p.client.state, null, 'the guest\'s state does not show to the signed-in link');
  assert.equal(p.hellos().length, h0, 'no hello while YEAR holds the guest');
  p.at(5100); p.yearState('account', null); // YEAR's re-bind (a kind change)
  assert.deepEqual(p.hellos().slice(h0), [5100]);
});

test('reconnect as the same account: the new socket\'s auth frame needs no wait; nothing of the old socket is sent again', () => {
  const p = coldSignedIn('pidA');
  assert.ok(p.client.storeBuy('wear.top.sierra-dusk'));
  p.at(3000); p.close();
  assert.equal(p.client.pending.length, 0);
  const n = p.sent.length;
  p.at(4000); p.open();
  p.at(4002); p.yearState('account');
  p.at(4003); p.cfg(); p.state(1, 780);
  assert.equal(p.sent.length, n, 'no hello before this socket\'s auth frame');
  assert.equal(p.client.state, null);
  p.signedIn('pidA');
  assert.deepEqual(p.sent.slice(n), [{ t: 'econ_hello', at: 4003 }], 'one hello, nothing resent');
  p.at(4006); p.cfg(); p.state(2, 780);
  assert.deepEqual(p.shown.at(-1), { silver: 780, at: 4006 });
  p.at(4006 + REBIND_FALLBACK_MS);
  assert.equal(p.sent.length, n + 1);
});

test('a same-account refresh (terms, verification): the state resets and the hello goes at once, with no blank until the fallback', () => {
  const p = coldSignedIn('pidA');
  const h0 = p.hellos().length;
  p.holders.length = 0;
  p.at(9000); p.signedIn('pidA');
  assert.deepEqual(p.holders, ['signed_in'], 'one reset');
  assert.equal(p.client.state, null);
  assert.deepEqual(p.hellos().slice(h0), [9000]);
  p.at(9003); p.cfg(); p.state(3, 222);
  assert.deepEqual(p.shown.at(-1), { silver: 222, at: 9003 });
});

test('the auth frame before any year_state on the socket waits as before: YEAR\'s first state does not end it, the fallback does', () => {
  const p = page();
  p.at(29); p.open();
  p.at(30); p.cfg();
  p.at(31); p.signedIn('pidA');
  p.at(33); p.yearState('account');
  p.at(34); p.state(1, 111);
  assert.deepEqual(p.hellos(), [], 'no hello during the wait');
  assert.equal(p.client.state, null);
  p.at(31 + REBIND_FALLBACK_MS);
  assert.deepEqual(p.hellos(), [31 + REBIND_FALLBACK_MS]);
});

test('a YEAR client still holding the previous socket\'s account: the new socket\'s auth frame waits, since YEAR has named no holder on it', () => {
  const p = coldSignedIn('pidA');
  p.at(3000); p.close({ keepYear: true }); // this YEAR keeps its account state across the close
  const n = p.sent.length;
  p.at(4000); p.open();
  p.at(4003); p.cfg(); p.state(1, 780);
  p.signedIn('pidA');
  assert.equal(p.sent.length, n, 'no hello at the auth frame');
  assert.equal(p.client.state, null);
  p.at(4003 + REBIND_FALLBACK_MS);
  assert.deepEqual(p.sent.slice(n), [{ t: 'econ_hello', at: 4003 + REBIND_FALLBACK_MS }], 'the fallback says it, as before');
});

test('reconnect after the stored session became B\'s (A still on the link): nothing shows or goes before B\'s auth frame; the first state answers a hello sent after it', () => {
  const p = coldSignedIn('pidA');
  p.at(3000); p.close();
  const n = p.sent.length;
  const s0 = p.shown.length;
  p.at(4000); p.open();
  p.at(4002); p.yearState('account'); // the server bound B
  p.at(4003); p.cfg(); p.state(1, 555);
  assert.equal(p.sent.length, n, 'no hello while the link still names A');
  assert.equal(p.client.state, null);
  assert.equal(p.client.sort(), null, 'no action on B\'s holder under A\'s name');
  p.at(4004); p.signedIn('pidB');
  assert.deepEqual(p.sent.slice(n), [{ t: 'econ_hello', at: 4004 }]);
  p.at(4007); p.cfg(); p.state(2, 555);
  assert.deepEqual(p.shown.slice(s0), [{ silver: 555, at: 4007 }], 'the first state shown is the answer to that hello');
});

test('a sign-in that restarts the page on another owner\'s slot: the old page keeps waiting and shows no other holder before it reloads', () => {
  for (const from of ['guest', 'pidA']) {
    const p = from === 'guest' ? page({ session: false }) : coldSignedIn('pidA');
    if (from === 'guest') { p.at(29); p.open(); p.at(31); p.yearState('guest'); p.cfg(); p.state(1, 50); }
    p.at(5999); // the page has settled
    const h0 = p.hellos().length;
    const n = p.sent.length;
    p.holders.length = 0;
    p.at(6000); p.signedIn('pidB', 'tokB'); // the new session comes with its token; the page then reloads
    assert.deepEqual(p.holders, ['signed_in'], `${from}: one reset`);
    p.at(6010); p.state(9, 1); // the previous holder's state, sent before the server handled the sign-in
    p.at(6020); p.yearState(from === 'guest' ? 'guest' : 'account'); // YEAR has not re-bound yet
    p.at(6000 + REBIND_FALLBACK_MS - 1);
    assert.equal(p.client.state, null, `${from}: nothing shows`);
    assert.equal(p.client.canAct, false, `${from}: nothing can act`);
    assert.equal(p.hellos().length, h0, `${from}: no hello`);
    assert.equal(p.sent.length, n, `${from}: nothing sent`);
    p.client.dispose(); // the reload
    p.c.run(REBIND_FALLBACK_MS * 2);
    assert.equal(p.sent.length, n, `${from}: nothing after the reload`);
  }
});

test('chat off: the server holds the session with no auth frame and YEAR binds a guest; frames sent, states shown and their times are as before', () => {
  // cold start: the hello carries the session, the link names no account, YEAR names a guest
  const p = page({ session: true });
  p.at(29); p.open();
  p.at(31); p.yearState('guest');
  p.at(32); p.cfg(); p.state(1, 50);
  p.at(34); p.cfg(); p.state(2, 60);
  p.at(34 + REBIND_FALLBACK_MS * 2);
  assert.deepEqual(p.sent, [{ t: 'econ_hello', at: 31 }]);
  assert.deepEqual(p.shown, [{ silver: 50, at: 32 }, { silver: 60, at: 34 }]);
  assert.equal(p.client.canAct, true);
  // a reconnect while the link still names the account of a socket that had chat: YEAR's guest never shows to it
  const q = page({ session: true, account: 'pidA' });
  q.at(29); q.open();
  q.at(31); q.yearState('guest');
  q.at(32); q.cfg(); q.state(1, 50);
  q.at(34 + REBIND_FALLBACK_MS * 2);
  assert.deepEqual(q.sent, []);
  assert.deepEqual(q.shown, []);
  assert.equal(q.client.canAct, false);
});
