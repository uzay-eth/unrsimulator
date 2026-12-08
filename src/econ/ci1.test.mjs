// Rules CI1 and CI2 with a manual clock: every auth change clears ECON and waits; the wait ends on YEAR's re-bind to a
// holder of the kind the link's auth names, or after REBIND_FALLBACK_MS, whichever is first; a new change restarts it;
// the socket closing and dispose clear its timer. Whatever ends the wait, no hello goes, no state shows and no action
// goes while YEAR's holder kind disagrees with the link's auth (CI2-1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconClient, REBIND_FALLBACK_MS } from './client.js';
import { fakeNet, fakeYear, econState, clock } from './testkit.mjs';

function boot({ pid = 'pidA', kind = 'account' } = {}) {
  const net = fakeNet();
  if (pid) net.auth.account = { pid, name: 'x' };
  const year = fakeYear({ holderKind: kind });
  const c = clock();
  const client = createEconClient({ net, year, setTimer: c.setTimer, clearTimer: c.clearTimer });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ rev: 5, silver: 900 }));
  const auth = (state, extra = {}) => {
    net.auth.account = state === 'signed_in' ? { pid: extra.pid || 'pidA', name: 'x' } : null;
    net.emit('auth', { t: 'auth', state, ...extra });
  };
  const hellos = () => net.of('econ_hello').length;
  return { net, year, c, client, auth, hellos };
}

test('a sign-in YEAR has not re-bound yet: the fallback ends the wait, but nothing of the guest shows or goes until YEAR holds the account', () => {
  const t = boot({ pid: null, kind: 'guest' });
  const h0 = t.hellos();
  t.auth('signed_in', { pid: 'pidA' });
  assert.equal(t.client.state, null);
  assert.equal(t.client.sort(), null, 'no action while waiting');
  t.net.recv(econState({ rev: 6, silver: 900 })); // a state now (the previous holder's): dropped
  assert.equal(t.client.state, null);
  t.c.run(REBIND_FALLBACK_MS);
  assert.equal(t.hellos(), h0, 'YEAR still holds the guest: no hello for it');
  t.net.recv(econState({ rev: 7, silver: 900 }));
  assert.equal(t.client.state, null, 'the guest\'s state does not show to the signed-in link');
  assert.equal(t.client.canAct, false);
  t.year.set({ holderKind: 'account' }, null); // YEAR's re-bind (a kind change)
  assert.equal(t.hellos(), h0 + 1);
  t.net.recv(econState({ rev: 8, silver: 120 }));
  assert.equal(t.client.state.silver, 120);
  assert.ok(t.client.sort());
});

test('YEAR\'s re-bind ends the wait before the fallback; the fallback then sends nothing more', () => {
  const t = boot({ pid: null, kind: 'guest' });
  const h0 = t.hellos();
  t.auth('signed_in', { pid: 'pidA' });
  t.c.run(30);
  t.year.set({ holderKind: 'account' }, null); // a holder-kind change
  assert.equal(t.hellos(), h0 + 1);
  t.net.recv(econState({ rev: 7, silver: 120 }));
  t.c.run(REBIND_FALLBACK_MS * 2);
  assert.equal(t.hellos(), h0 + 1, 'no second hello from the fallback');
  assert.equal(t.client.state.silver, 120);
});

test('a new auth change during the wait restarts it; A -> sign-out -> A with no re-bind ends with A\'s state', () => {
  const t = boot();
  const h0 = t.hellos();
  t.auth('signed_out'); // the server's frame (a session ended elsewhere): its fallback runs from now
  t.c.run(REBIND_FALLBACK_MS - 500);
  t.auth('signed_in', { pid: 'pidA' }); // back as A before YEAR's tick: YEAR never re-binds (the same holder)
  t.c.run(REBIND_FALLBACK_MS - 1);
  assert.equal(t.hellos(), h0, 'the first wait\'s fallback did not fire: restarted');
  assert.equal(t.client.state, null);
  t.c.run(1);
  assert.equal(t.hellos(), h0 + 1);
  t.net.recv(econState({ rev: 9, silver: 900 }));
  assert.equal(t.client.state.silver, 900, 'A\'s state');
  assert.ok(t.client.sort());
});

test('a local sign-out sent on this socket: an account re-bind keeps the wait; after the fallback nothing of the account shows; the guest re-bind brings the hello', () => {
  const t = boot();
  const h0 = t.hellos();
  t.auth('signed_out', { local: true, sent: true });
  assert.equal(t.client.state, null);
  t.year.set({}, 'account_merged'); // the account's own re-bind, after the sign-out
  t.net.recv(econState({ rev: 6, silver: 900 }));
  assert.equal(t.client.state, null, 'still waiting: the account\'s state is dropped');
  assert.equal(t.hellos(), h0, 'no hello for the account');
  t.c.run(60_000); // the fallback: the wait ends, but YEAR holds an account and the link is signed out
  assert.equal(t.hellos(), h0);
  t.net.recv(econState({ rev: 7, silver: 900 }));
  assert.equal(t.client.state, null);
  assert.equal(t.client.canAct, false);
  t.auth('signed_out'); // the server's answer
  t.year.set({ holderKind: 'guest' }, 'signed_out');
  assert.equal(t.hellos(), h0 + 1);
  t.net.recv(econState({ rev: 9, silver: 0 }));
  assert.equal(t.client.state.silver, 0);
});

test('a local sign-out sent on this socket: a guest re-bind before the server\'s answer does not end the wait (CI2-1); the fallback does', () => {
  const t = boot();
  const h0 = t.hellos();
  t.auth('signed_out', { local: true, sent: true });
  t.year.set({ holderKind: 'guest' }, 'guest_reset');
  assert.equal(t.hellos(), h0, 'unanswered sign-out: the re-bind resets and the wait goes on');
  t.c.run(REBIND_FALLBACK_MS - 1);
  assert.equal(t.hellos(), h0);
  t.c.run(1);
  assert.equal(t.hellos(), h0 + 1, 'the fallback ends it; the kinds agree: the hello');
});

test('a local sign-out the server never answers: the socket closing ends the wait; the new socket says its hello', () => {
  const t = boot();
  const h0 = t.hellos();
  t.auth('signed_out', { local: true, sent: true });
  t.net.recv(econState({ rev: 6, silver: 900 })); // the account's state, still on this socket: dropped
  assert.equal(t.client.state, null);
  t.net.state = 'closed'; t.net.emit('state', 'closed'); t.year.set({ online: false, holderKind: null }, 'offline');
  assert.equal(t.c.pending(), 0, 'no timer outlives the socket');
  t.net.state = 'online'; t.net.emit('state', 'online');
  t.year.set({ online: true, holderKind: 'guest' }, null);
  assert.equal(t.hellos(), h0 + 1, 'the new socket\'s hello (it went without the session)');
  t.net.recv(econState({ rev: 1, silver: 0 }));
  assert.equal(t.client.state.silver, 0);
});

test('a local sign-out while offline (not sent): a socket that comes online during the wait arms the fallback from there; one that comes after it says its hello at once', () => {
  const t = boot();
  t.net.state = 'closed'; t.net.emit('state', 'closed'); t.year.set({ online: false, holderKind: null }, 'offline');
  const h0 = t.hellos();
  t.auth('signed_out', { local: true, sent: false });
  t.c.run(REBIND_FALLBACK_MS - 500);
  t.net.state = 'online'; t.net.emit('state', 'online');
  t.year.set({ online: true, holderKind: 'guest' }, null); // the new hello went without the session
  assert.equal(t.hellos(), h0, 'the first year_state does not end the wait');
  t.c.run(REBIND_FALLBACK_MS - 1);
  assert.equal(t.hellos(), h0);
  t.c.run(1);
  assert.equal(t.hellos(), h0 + 1, 'the fallback, armed when the socket came online');
  // the wait ended while offline: the next socket's first year_state of the agreeing kind says the hello at once
  const u = boot();
  u.net.state = 'closed'; u.net.emit('state', 'closed'); u.year.set({ online: false, holderKind: null }, 'offline');
  const u0 = u.hellos();
  u.auth('signed_out', { local: true, sent: false });
  u.c.run(60_000);
  u.net.state = 'online'; u.net.emit('state', 'online');
  u.year.set({ online: true, holderKind: 'account' }, null); // a socket that is still the account's (it cannot be: no session went)
  assert.equal(u.hellos(), u0, 'the kinds disagree: no hello');
  u.year.set({ online: true, holderKind: 'guest' }, 'guest_replaced');
  assert.equal(u.hellos(), u0 + 1);
});

test('CI2-2: a sent sign-out belongs to its socket: a close with no state event (the link\'s socket event) clears it; the next socket\'s guest re-bind ends the wait at once', () => {
  const t = boot();
  t.net.state = 'retrying'; t.net.emit('state', 'retrying'); t.year.set({ online: false, holderKind: null }, 'offline');
  t.net.state = 'online'; t.net.emit('state', 'online'); // socket 2 (a reconnect, its hello with the session)
  t.year.set({ online: true, holderKind: 'account' }, null);
  t.net.state = 'retrying'; // socket 2 drops; its close below is what the link reports (no state event here)
  t.auth('signed_out', { local: true, sent: true });
  t.net.emit('socket', { open: false });
  const h0 = t.hellos();
  t.net.state = 'online'; t.net.emit('state', 'online'); // socket 3, no session
  t.year.set({ online: true, holderKind: 'guest' }, 'guest_replaced');
  assert.equal(t.hellos(), h0 + 1, 'not held back by socket 2\'s sign-out: the hello at the re-bind, not at the fallback');
  t.net.recv(econState({ rev: 1, silver: 0 }));
  assert.equal(t.client.state.silver, 0);
});

test('before the first socket (the link still connecting): a sign-out waits; the first socket arms the fallback when it comes online; then the hello', () => {
  const net = fakeNet();
  net.state = 'connecting';
  net.auth.account = { pid: 'pidA', name: 'A' }; // restored from the page's session; no socket yet
  const year = fakeYear({ online: false, holderKind: null });
  const c = clock();
  const client = createEconClient({ net, year, setTimer: c.setTimer, clearTimer: c.clearTimer });
  net.auth.account = null;
  net.emit('auth', { t: 'auth', state: 'signed_out', local: true, sent: false });
  c.run(REBIND_FALLBACK_MS - 300); // the socket takes a while
  net.state = 'online'; net.emit('state', 'online');
  net.recv({ t: 'econ_cfg', on: true });
  year.set({ online: true, holderKind: 'guest' }, null);
  assert.equal(net.of('econ_hello').length, 0, 'still waiting: the fallback runs from the socket\'s opening');
  c.run(REBIND_FALLBACK_MS - 1);
  assert.equal(net.of('econ_hello').length, 0);
  c.run(1);
  assert.equal(net.of('econ_hello').length, 1);
  net.recv(econState({ rev: 1, silver: 0 }));
  assert.equal(client.state.silver, 0);
  assert.ok(client.canAct);
  client.dispose();
  assert.equal(c.pending(), 0);
});

test('the fallback timer goes with the socket closing and with dispose', () => {
  const t = boot();
  t.auth('signed_in', { pid: 'pidB' });
  assert.equal(t.c.pending(), 1, 'the fallback');
  t.net.state = 'closed'; t.net.emit('state', 'closed');
  assert.equal(t.c.pending(), 0);
  t.net.state = 'online'; t.net.emit('state', 'online');
  t.auth('signed_in', { pid: 'pidA' });
  assert.equal(t.c.pending(), 1);
  t.client.dispose();
  assert.equal(t.c.pending(), 0);
});
