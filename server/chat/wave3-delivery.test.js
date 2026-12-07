// Wave 3 CHAT server delivery & seam tests:
// - dropDeleted() notifies hub.profiles?.forget?.(pid) on self-delete and CLI delete (START seam);
// - poll() retries mod_seq if dropDeleted() fails transiently instead of silently advancing modSeq (#282 pt 3);
// - two real accounts + third session send/receive Campus, Nearby, PM, and self-mute round-trip cleanly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './testkit.js';

test('START seam: dropDeleted() calls hub.profiles.forget(pid) on self-delete and admin delete; profile error never blocks cleanup', async () => {
  const k = setup();
  try {
    const forgotten = [];
    k.hub.profiles = {
      forget(pid) {
        forgotten.push(pid);
        if (forgotten.length === 1) throw new Error('transient profile db error');
      },
    };
    const a = k.connect({ ip: '10.0.0.1' });
    const b = k.connect({ ip: '10.0.0.2' });
    const ra = await k.signIn(a, 'w3.del.a@unr.edu');
    const rb = await k.signIn(b, 'w3.del.b@unr.edu');

    // Self-delete on A (first forget throws; must still sign A out cleanly without crashing)
    await k.send(a, { t: 'account_delete', confirm: 'delete' });
    assert.equal(k.lastOf(a, 'auth')?.state, 'signed_out');
    assert.equal(k.lastOf(a, 'auth')?.reason, 'deleted');
    assert.deepEqual(forgotten, [ra.account.pid]);

    // Admin delete on B -> poll() runs dropDeleted() and calls hub.profiles.forget(rb.account.pid)
    k.store.deleteAccount(rb.account.pid, 'admin');
    k.chat._internals.poll();
    assert.equal(k.lastOf(b, 'auth')?.state, 'signed_out');
    assert.equal(k.lastOf(b, 'auth')?.reason, 'deleted');
    assert.deepEqual(forgotten, [ra.account.pid, rb.account.pid]);
  } finally {
    k.close();
  }
});

test('#282 pt 3: poll() does not advance modSeq if dropDeleted() throws, so the next poll retries and completes cleanup', async () => {
  const k = setup();
  try {
    const a = k.connect({ ip: '10.0.0.1' });
    const ra = await k.signIn(a, 'w3.poll.a@unr.edu');
    k.store.addSanction('ban', ra.account.pid, k.now() + 600000, 'test ban');

    // Simulate a transient failure on the first enforceBans/kick inside poll()
    const origKick = k.hub.kick;
    let calls = 0;
    k.hub.kick = (conn, code) => {
      calls++;
      if (calls === 1) throw new Error('transient kick error');
      return origKick(conn, code);
    };

    k.chat._internals.poll();
    assert.equal(calls, 1);
    assert.ok(k.hub.conns.has(a.id), 'connection still present after failed sweep');
    // Second poll must retry because modSeq was NOT advanced past the failed sweep
    k.chat._internals.poll();
    assert.equal(calls, 2);
    assert.equal(k.hub.conns.has(a.id), false, 'retry kicked the banned connection');
  } finally {
    k.close();
  }
});

test('3-player round-trip: Campus, Nearby (within/outside 40 m), PM by playerId+ref, and mute_self', async () => {
  const k = setup();
  try {
    const a = k.connect({ ip: '10.0.0.1', x: 10, z: 10 });
    const b = k.connect({ ip: '10.0.0.2', x: 20, z: 10 }); // 10 m from A
    const c = k.connect({ ip: '10.0.0.3', x: 100, z: 10 }); // 90 m from A
    const ra = await k.signIn(a, 'w3.rt.a@unr.edu');
    const rb = await k.signIn(b, 'w3.rt.b@unr.edu');
    const rc = await k.signIn(c, 'w3.rt.c@nevada.unr.edu');

    // Campus reaches all three
    await k.send(a, { t: 'chat', ch: 'campus', text: 'campus hello' });
    assert.equal(k.lastOf(a, 'chat')?.text, 'campus hello');
    assert.equal(k.lastOf(b, 'chat')?.text, 'campus hello');
    assert.equal(k.lastOf(c, 'chat')?.text, 'campus hello');
    k.take(a); k.take(b); k.take(c);

    // Nearby reaches A and B (10 m) but NOT C (90 m)
    await k.send(a, { t: 'chat', ch: 'near', text: 'near hello' });
    assert.equal(k.lastOf(a, 'chat')?.text, 'near hello');
    assert.equal(k.lastOf(b, 'chat')?.text, 'near hello');
    assert.equal(k.lastOf(c, 'chat'), undefined);
    k.take(a); k.take(b); k.take(c);

    // PM by live playerId with ref reaches sender (with ref) and receiver (without ref)
    await k.send(a, { t: 'pm', playerId: b.id, text: 'secret hi', ref: 'w_abc123' });
    const echoA = k.lastOf(a, 'pm');
    const recvB = k.lastOf(b, 'pm');
    assert.equal(echoA?.ref, 'w_abc123');
    assert.equal(echoA?.to?.pid, rb.account.pid);
    assert.equal(recvB?.ref, undefined);
    assert.equal(recvB?.text, 'secret hi');
    assert.equal(k.lastOf(c, 'pm'), undefined);
    k.take(a); k.take(b); k.take(c);

    // B toggles mute_self -> stops receiving public chat from A, still receives PMs, then unmutes
    await k.send(b, { t: 'mute_self', on: true });
    assert.equal(k.lastOf(b, 'pref')?.selfMuted, true);
    k.take(b);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'while B muted' });
    assert.equal(k.lastOf(b, 'chat'), undefined);
    assert.equal(k.lastOf(c, 'chat')?.text, 'while B muted');
    await k.send(a, { t: 'pm', to: rb.account.pid, text: 'pm still works' });
    assert.equal(k.lastOf(b, 'pm')?.text, 'pm still works');
    await k.send(b, { t: 'mute_self', on: false });
    assert.equal(k.lastOf(b, 'pref')?.selfMuted, false);
    k.take(b);
    k.now.advance(5000);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'after B unmuted' });
    assert.equal(k.lastOf(b, 'chat')?.text, 'after B unmuted');
    assert.ok(ra && rc);
  } finally {
    k.close();
  }
});

test('dropDeleted() defers auditSeen until cleanup completes and deduplicates duplicate deleted pids in one sweep', async () => {
  const k = setup();
  try {
    const forgotten = [];
    k.hub.profiles = { forget(pid) { forgotten.push(pid); } };
    const a = k.connect({ ip: '10.0.0.1' });
    const ra = await k.signIn(a, 'w3.audit.a@unr.edu');
    // Delete account twice via admin path (two audit rows for the same pid before poll)
    k.store.deleteAccount(ra.account.pid, 'admin');
    k.store.audit('admin', 'account_delete', { pid: ra.account.pid });

    // Force a mid-sweep failure AFTER evictDeletedCaches() inside the signedInConns loop
    const origGet = k.store.q.accByPid.get;
    let thrown = false;
    k.store.q.accByPid.get = function (...args) {
      if (!thrown) { thrown = true; throw new Error('transient mid-sweep db error'); }
      return origGet.apply(this, args);
    };

    k.chat._internals.poll();
    assert.equal(thrown, true);
    assert.deepEqual(forgotten, [], 'profileForget not called before error');

    // Retry poll succeeds: auditSeen was not advanced past the failed sweep, and duplicate pids only forget once
    k.chat._internals.poll();
    assert.deepEqual(forgotten, [ra.account.pid]);
    assert.equal(k.lastOf(a, 'auth')?.state, 'signed_out');
    assert.equal(k.lastOf(a, 'auth')?.reason, 'deleted');
  } finally {
    k.close();
  }
});
