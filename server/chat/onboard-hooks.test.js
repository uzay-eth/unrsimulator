// End-to-end tests for the four ONBOARD_ENABLED <-> server/chat hooks:
//   1. hub.onSignOut(conn) in chat detach() (real auth_logout, deleted-account sweep, account switch)
//   2. hub.profiles.forget(pid) on account delete + startup/purge reconcile against chat.sqlite
//   3. conn.name stamping on chat, PM, history, reports, and auth frames when ONBOARD_ENABLED=1 (zero change when off)
//   4. Default-off parity when ONBOARD_ENABLED=0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { createPresenceServer } from '../core/server.js';
import { testConfig, client, LOOK } from '../core/testkit.js';
import { openProfileStore } from '../core/profiles.js';
import { attachYear } from '../year/index.js';
import { openYearStore } from '../year/store.js';
import { openStore } from './store.js';
import { createLink } from '../../src/net/link.js';

const TERMS = { terms: TERMS_VERSION, age: true };
const CHAT = fileURLToPath(new URL('./index.js', import.meta.url));

async function bootServer(t, { dir, onboardEnabled = false, chatEnv = {} } = {}) {
  const workDir = dir || mkdtempSync(join(tmpdir(), 'unr-chat-hooks-'));
  if (!dir) t.after(() => rmSync(workDir, { recursive: true, force: true }));
  const env = {
    DATA_DIR: workDir,
    CHAT_ENABLED: '1',
    PM_ENABLED: '1',
    AUTH_DEV_ECHO: '1',
    CHAT_SETTINGS_POLL_MS: '60000',
    AMBIENT_WEATHER: '0',
    ...(onboardEnabled ? { ONBOARD_ENABLED: '1' } : {}),
    ...chatEnv,
  };
  const srv = await createPresenceServer(
    testConfig({
      env,
      chatEnabled: true,
      pmEnabled: true,
      onboardEnabled,
    }),
    { chatModule: CHAT, huntModule: false, ambientModule: false, simModule: false, flyModule: false },
  );
  t.after(() => srv.stop());
  const connect = async (helloExtra = {}) => {
    const c = client(srv, { hello: false });
    await c.open;
    c.send({ t: 'hello', v: 1, look: LOOK, ...helloExtra });
    c.w = await c.type('welcome');
    return c;
  };
  return { srv, dir: workDir, connect };
}

async function signIn(c, email) {
  c.frames.length = 0;
  c.send({ t: 'auth_start', ...TERMS, email });
  const st = await c.next((f) => f.t === 'auth' && f.state === 'code_sent');
  assert.match(st.code, /^\d{6}$/);
  c.frames.length = 0;
  c.send({ t: 'auth_code', ...TERMS, email, code: st.code });
  return c.next((f) => f.t === 'auth' && f.state === 'signed_in');
}

test('ONBOARD_ENABLED=0: chat hooks are complete no-ops (no profile frames, legacy generated names unchanged)', async (t) => {
  const { srv, connect } = await bootServer(t, { onboardEnabled: false });
  const a = await connect({ name: 'Elena' });
  const b = await connect({ name: 'Marcus' });
  assert.notEqual(a.w.name, 'Elena', 'hello.name ignored when ONBOARD_ENABLED=0');

  const frames = [];
  a.ws.on('message', (d, isBinary) => { if (!isBinary) frames.push(JSON.parse(d.toString())); });

  const ra = await signIn(a, 'off-a@unr.edu');
  const rb = await signIn(b, 'off-b@unr.edu');
  await a.next((f) => f.t === 'sys');

  const store = srv.hub.chat._internals.store;
  const rowA = store.q.accByPid.get(ra.account.pid);
  assert.equal(ra.account.name, rowA.name);

  a.send({ t: 'chat', ch: 'campus', text: 'hello legacy' });
  const chatMsg = await b.next((f) => f.t === 'chat');
  assert.equal(chatMsg.from.name, rowA.name);

  a.send({ t: 'auth_logout' });
  const out = await a.next((f) => f.t === 'auth' && f.state === 'signed_out');
  assert.equal(out.state, 'signed_out');
  assert.equal(frames.some((f) => f.t === 'profile'), false, 'zero profile frames sent when ONBOARD_ENABLED=0');

  a.close();
  b.close();
});

test('ONBOARD_ENABLED=1: real auth_logout calls hub.onSignOut via detach, preserves link.name, releases custom name, and isolates account switch', async (t) => {
  const { srv, connect } = await bootServer(t, { onboardEnabled: true });

  // Connect peer observer
  const peer = await connect({ name: 'Observer' });
  peer.send({ t: 's', p: [0, 0, 0, 0, 0, 4] });

  // Connect real createLink client with custom name 'Elena'
  const link = createLink({
    url: srv.url,
    getLook: () => LOOK,
    getLevel: () => 1,
    getName: () => 'Elena',
    WS: WebSocket,
  });
  t.after(() => link.close());
  link.connect();

  const events = [];
  let codeSent = null;
  let signedIn = null;
  let signedOut = null;
  link.on('profile', (p) => events.push({ ev: 'profile', ...p }));
  link.on('auth', (m) => {
    if (!m.local) events.push({ ev: 'auth', state: m.state, name: m.account?.name || null });
    if (m.state === 'code_sent') codeSent = m;
    if (m.state === 'signed_in') signedIn = m;
    if (m.state === 'signed_out' && !m.local) signedOut = m;
  });

  const t0 = Date.now();
  while (link.state !== 'online' && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(link.name, 'Elena');

  // Sign in via real auth_start / auth_code
  assert.equal(link.auth.start('elena@unr.edu', TERMS), true);
  while (!codeSent && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(link.auth.code('elena@unr.edu', codeSent.code, TERMS), true);
  while (!signedIn && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(link.name, 'Elena');
  assert.equal(signedIn.account.name, 'Elena');
  assert.equal(srv.hub.profiles.get(signedIn.account.pid)?.name, 'Elena');

  // Sign out via real auth_logout -> chat detach() calls hub.onSignOut(conn) -> profile cleared BEFORE auth signed_out
  events.length = 0;
  assert.equal(link.auth.logout(), true);
  while (!signedOut && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));

  const profClearedIdx = events.findIndex((e) => e.ev === 'profile' && e.cleared === true);
  const authOutIdx = events.findIndex((e) => e.ev === 'auth' && e.state === 'signed_out');
  assert.ok(profClearedIdx >= 0, 'real auth_logout must emit profile { cleared: true }');
  assert.ok(authOutIdx > profClearedIdx, 'profile cleared arrives before auth signed_out');
  const guestName = events[profClearedIdx].name;
  assert.ok(guestName && guestName !== 'Elena', `expected fresh guest name, got ${guestName}`);
  assert.equal(link.name, guestName, 'link.name must preserve guest name across signed_out frame');
  assert.equal(link.account, null);

  // 'Elena' was released by hub.onSignOut so another player can immediately claim 'Elena' without suffix
  const newcomer = await connect({ name: 'Elena' });
  assert.equal(newcomer.w.name, 'Elena', 'released custom name must be free for newcomer');
  newcomer.close();

  // Direct Account A -> fresh Account B switch on the same socket isolates A's custom name
  const cSwitch = await connect({ name: 'Sienna' });
  const rA = await signIn(cSwitch, 'switch-a@unr.edu');
  assert.equal(rA.account.name, 'Sienna');
  assert.equal(srv.hub.profiles.get(rA.account.pid)?.name, 'Sienna');

  const rB = await signIn(cSwitch, 'switch-b@unr.edu');
  assert.notEqual(rB.account.pid, rA.account.pid);
  assert.notEqual(rB.account.name, 'Sienna', 'fresh Account B must NOT inherit Account A custom name');
  assert.equal(srv.hub.profiles.get(rB.account.pid), null, 'fresh Account B must not save Account A profile');

  cSwitch.close();
  peer.close();
});

test('ONBOARD_ENABLED=1: chat, PM, history, and reports stamp conn.name (including live renames and offline profile lookup)', async (t) => {
  const { srv, connect } = await bootServer(t, { onboardEnabled: true });
  const a = await connect({ name: 'Elena' });
  const b = await connect({ name: 'Mateo' });

  const ra = await signIn(a, 'stamp-a@unr.edu');
  const rb = await signIn(b, 'stamp-b@unr.edu');
  await a.next((f) => f.t === 'sys');
  await b.next((f) => f.t === 'sys');

  const store = srv.hub.chat._internals.store;
  const legacyA = store.q.accByPid.get(ra.account.pid).name;
  const legacyB = store.q.accByPid.get(rb.account.pid).name;
  assert.notEqual(legacyA, 'Elena');
  assert.notEqual(legacyB, 'Mateo');

  // Campus chat stamps custom name 'Elena'
  a.send({ t: 'chat', ch: 'campus', text: 'hello quad' });
  const chatGot = await b.next((f) => f.t === 'chat');
  assert.equal(chatGot.from.name, 'Elena');

  // PM stamps both sender ('Elena') and recipient ('Mateo') custom names
  a.send({ t: 'pm', to: rb.account.pid, text: 'meet at KC' });
  const pmGot = await b.next((f) => f.t === 'pm');
  assert.equal(pmGot.from.name, 'Elena');
  assert.equal(pmGot.to.name, 'Mateo');

  // History (campus and PM) reflects custom names for both sender and recipient
  a.send({ t: 'history', ch: 'campus' });
  const histCampus = await a.next((f) => f.t === 'history' && f.ch === 'campus');
  assert.equal(histCampus.items.at(-1).from.name, 'Elena');

  a.send({ t: 'history', ch: 'pm' });
  const histPm = await a.next((f) => f.t === 'history' && f.ch === 'pm');
  assert.equal(histPm.items.at(-1).from.name, 'Elena');
  assert.equal(histPm.items.at(-1).to.name, 'Mateo');

  // Live rename -> subsequent chat & PM stamp the new live conn.name
  a.send({ t: 'name', name: 'Elena Prime' });
  const renamed = await a.type('name');
  assert.equal(renamed.ok, true);
  assert.equal(renamed.name, 'Elena Prime');

  a.send({ t: 'chat', ch: 'campus', text: 'renamed line' });
  const chat2 = await b.next((f) => f.t === 'chat' && f.text === 'renamed line');
  assert.equal(chat2.from.name, 'Elena Prime');

  // Report by msgId and by pid both stamp custom name (not legacy generated account name)
  b.send({ t: 'report', msgId: chat2.id, reason: 'spam', note: 'msg report' });
  const rep1 = await b.type('reported');
  const repRow1 = store.db.prepare('SELECT target_name FROM reports WHERE id = ?').get(rep1.id);
  assert.equal(repRow1.target_name, 'Elena Prime');

  // Close A so A is offline, then B reports A by pid -> resolves from profiles.sqlite
  a.close();
  await new Promise((r) => setTimeout(r, 50));
  b.send({ t: 'report', pid: ra.account.pid, reason: 'other', note: 'offline pid report' });
  const rep2 = await b.type('reported');
  const repRow2 = store.db.prepare('SELECT target_name FROM reports WHERE id = ?').get(rep2.id);
  assert.equal(repRow2.target_name, 'Elena Prime');

  // PM from B to offline A resolves A's saved profile name for to.name in both live echo and PM history
  b.send({ t: 'pm', to: ra.account.pid, text: 'catch you later' });
  const pmOff = await b.next((f) => f.t === 'pm' && f.text === 'catch you later');
  assert.equal(pmOff.from.name, 'Mateo');
  assert.equal(pmOff.to.name, 'Elena Prime');

  b.send({ t: 'history', ch: 'pm' });
  const histPmB = await b.next((f) => f.t === 'history' && f.ch === 'pm');
  assert.equal(histPmB.items.at(-1).from.name, 'Mateo');
  assert.equal(histPmB.items.at(-1).to.name, 'Elena Prime');

  b.close();
});

test('ONBOARD_ENABLED=1: account_delete forgets profile immediately, startup reconcile cleans crash leftovers safely, and mark revival never inherits old profile', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'unr-reconcile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 1. Self-delete via account_delete forgets profile immediately and sends profile.cleared -> auth signed_out(deleted)
  {
    const { srv, connect } = await bootServer(t, { dir, onboardEnabled: true });
    const c = await connect({ name: 'Sierra' });
    const r = await signIn(c, 'selfdel@unr.edu');
    const pid = r.account.pid;
    assert.equal(srv.hub.profiles.get(pid)?.name, 'Sierra');

    const seq = [];
    c.ws.on('message', (d, isBinary) => {
      if (isBinary) return;
      const m = JSON.parse(d.toString());
      if (m.t === 'profile' || m.t === 'auth') seq.push(m);
    });

    c.send({ t: 'account_delete', confirm: 'delete' });
    const out = await c.next((f) => f.t === 'auth' && f.state === 'signed_out');
    assert.equal(out.reason, 'deleted');
    assert.equal(srv.hub.profiles.get(pid), null, 'account_delete must forget profiles.sqlite row immediately');
    assert.ok(seq.some((m) => m.t === 'profile' && m.cleared === true), 'account_delete triggers hub.onSignOut profile.cleared');

    // Create three more accounts for startup reconcile and revival checks
    const cKeep = await connect({ name: 'KeepMe' });
    const rKeep = await signIn(cKeep, 'keep@unr.edu');
    const cHard = await connect({ name: 'CrashHard' });
    const rHard = await signIn(cHard, 'crash-hard@unr.edu');
    const cMuted = await connect({ name: 'CrashMuted' });
    const rMuted = await signIn(cMuted, 'crash-muted@unr.edu');
    const cRevive = await connect({ name: 'OldRevive' });
    const rRevive = await signIn(cRevive, 'revive@unr.edu');

    // Close live server before simulating crash/offline deletions directly in chat.sqlite
    c.close(); cKeep.close(); cHard.close(); cMuted.close(); cRevive.close();
    await srv.stop();

    const chatStore = openStore({ env: { DATA_DIR: dir } });
    const profStore = openProfileStore({ env: { DATA_DIR: dir } });
    // Hard-delete rHard in chat.sqlite only (simulating crash before profiles.forget)
    chatStore.deleteAccount(rHard.account.pid, 'admin');
    // Mute then soft-delete rMuted (leaves deletion mark in accounts + audit row)
    chatStore.addSanction('mute', rMuted.account.pid, Date.now() + 3600_000, 'test');
    chatStore.deleteAccount(rMuted.account.pid, 'admin');
    // Insert a profile for an unknown pid (simulating chat.sqlite restored from an older copy)
    const UNKNOWN_PID = 'unknownOld99';
    profStore.save(UNKNOWN_PID, { name: 'RestoredSafe', look: LOOK });

    assert.ok(profStore.get(rHard.account.pid));
    assert.ok(profStore.get(rMuted.account.pid));
    assert.ok(profStore.get(rKeep.account.pid));
    assert.ok(profStore.get(UNKNOWN_PID));
    chatStore.close();
    profStore.close();

    // 2. Restart server -> startup reconcileProfiles('start') cleans rHard & rMuted while keeping rKeep & UNKNOWN_PID
    const srv2 = await bootServer(t, { dir, onboardEnabled: true });
    assert.equal(srv2.srv.hub.profiles.get(rHard.account.pid), null, 'startup reconcile forgets hard-deleted account profile');
    assert.equal(srv2.srv.hub.profiles.get(rMuted.account.pid), null, 'startup reconcile forgets soft-deleted mark profile');
    assert.equal(srv2.srv.hub.profiles.get(rKeep.account.pid)?.name, 'KeepMe', 'startup reconcile preserves live account profile');
    assert.equal(srv2.srv.hub.profiles.get(UNKNOWN_PID)?.name, 'RestoredSafe', 'startup reconcile never deletes by absence alone');

    // 3. Admin deletes muted rRevive AND hard-deletes cHardLive directly in chat.sqlite while server is running:
    //    (a) reporting during the poll gap by pid (online & offline) OR by playerId alone (soft-deleted signed-in reporter
    //        AND hard-deleted guest reporter) must store 'Deleted account', NEVER the deleted custom name
    //    (b) user reviving via auth_code BEFORE poll forgets old profile first via dropDeleted()
    const cRep = await srv2.connect({ name: 'Reporter' });
    await signIn(cRep, 'rep-gap@unr.edu');
    const cGuestRep = await srv2.connect({ name: 'GuestRep' });
    const cLiveDel = await srv2.connect({ name: 'OldRevive' });
    await signIn(cLiveDel, 'revive@unr.edu');
    const cHardLive = await srv2.connect({ name: 'HardLiveName' });
    const rHardLive = await signIn(cHardLive, 'hard-live@unr.edu');

    const extChat = openStore({ env: { DATA_DIR: dir } });
    extChat.addSanction('mute', rRevive.account.pid, Date.now() + 3600_000, 'mute before delete');
    extChat.deleteAccount(rRevive.account.pid, 'admin');
    extChat.deleteAccount(rHardLive.account.pid, 'admin');
    extChat.close();
    assert.equal(srv2.srv.hub.profiles.get(rRevive.account.pid)?.name, 'OldRevive', 'profile still present before poll/onAuthCode sweep');
    assert.equal(srv2.srv.hub.profiles.get(rHardLive.account.pid)?.name, 'HardLiveName', 'hard-deleted profile still present before poll');

    const srv2Store = srv2.srv.hub.chat._internals.store;
    // Report during poll gap by pid while target socket is still live
    cRep.frames.length = 0;
    cRep.send({ t: 'report', pid: rRevive.account.pid, reason: 'other', note: 'poll gap live pid' });
    const repGapLive = await cRep.type('reported');
    assert.equal(
      srv2Store.db.prepare('SELECT target_name FROM reports WHERE id = ?').get(repGapLive.id).target_name,
      'Deleted account',
      'report by pid during poll gap (online) must NOT leak deleted account custom name',
    );
    // Report during poll gap by playerId alone against soft-deleted account (signed-in reporter)
    cRep.frames.length = 0;
    cRep.send({ t: 'report', playerId: cLiveDel.w.id, reason: 'other', note: 'poll gap playerId soft' });
    const repGapPidSoft = await cRep.type('reported');
    assert.equal(
      srv2Store.db.prepare('SELECT target_name FROM reports WHERE id = ?').get(repGapPidSoft.id).target_name,
      'Deleted account',
      'report by playerId during poll gap (soft-deleted) must NOT leak deleted account custom name',
    );
    // Report during poll gap by playerId alone against hard-deleted account (guest reporter)
    cGuestRep.frames.length = 0;
    cGuestRep.send({ t: 'report', playerId: cHardLive.w.id, reason: 'other', note: 'poll gap playerId hard' });
    const repGapPidHard = await cGuestRep.type('reported');
    assert.equal(
      srv2Store.db.prepare('SELECT target_name FROM reports WHERE id = ?').get(repGapPidHard.id).target_name,
      'Deleted account',
      'report by playerId during poll gap (hard-deleted, guest reporter) must NOT leak deleted account custom name',
    );
    cHardLive.close();
    cGuestRep.close();
    // Close target socket and report during poll gap while offline
    cLiveDel.close();
    await new Promise((r) => setTimeout(r, 40));
    cRep.frames.length = 0;
    cRep.send({ t: 'report', pid: rRevive.account.pid, reason: 'other', note: 'poll gap offline' });
    const repGapOff = await cRep.type('reported');
    assert.equal(
      srv2Store.db.prepare('SELECT target_name FROM reports WHERE id = ?').get(repGapOff.id).target_name,
      'Deleted account',
      'report during poll gap (offline) must NOT leak deleted account custom name',
    );
    cRep.close();

    const cRev2 = await srv2.connect();
    const rRev2 = await signIn(cRev2, 'revive@unr.edu');
    assert.equal(rRev2.account.pid, rRevive.account.pid, 'muted mark revived under same pid');
    assert.notEqual(rRev2.account.name, 'OldRevive', 'revived account must NOT inherit deleted custom profile');
    assert.equal(srv2.srv.hub.profiles.get(rRevive.account.pid), null, 'old profile was forgotten before mark revival');
    cRev2.close();
  }
});

test('YEAR_ENABLED=1 (even with ONBOARD_ENABLED=0): account_delete calls hub.year.forget, startup reconcile cleans offline/audit-purged deletions without touching live/unknown accounts, and mark revival forgets first', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'unr-year-hooks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const hasYearAccount = (yearStore, pid) =>
    !!yearStore.db.prepare("SELECT 1 FROM holders WHERE kind = 'account' AND pid = ?").get(pid);

  // 1. Live server with YEAR_ENABLED=1 and ONBOARD_ENABLED=0 (current production live state)
  const srv = await bootServer(t, { dir, onboardEnabled: false });
  const year1 = attachYear(srv.srv.hub, { DATA_DIR: dir, YEAR_ENABLED: '1' });
  t.after(() => { try { year1?.close(); } catch {} });
  srv.srv.hub.chat.reconcileYear('start');

  const cSelf = await srv.connect();
  const rSelf = await signIn(cSelf, 'year-self@unr.edu');
  const cKeep = await srv.connect();
  const rKeep = await signIn(cKeep, 'year-keep@unr.edu');
  const cHard = await srv.connect();
  const rHard = await signIn(cHard, 'year-hard@unr.edu');
  const cMuted = await srv.connect();
  const rMuted = await signIn(cMuted, 'year-muted@unr.edu');
  const cPurgedMark = await srv.connect();
  const rPurgedMark = await signIn(cPurgedMark, 'year-purged-mark@unr.edu');
  const cRevive = await srv.connect();
  const rRevive = await signIn(cRevive, 'year-revive@unr.edu');

  // Seed real server-authoritative academic data (holder + deeds + XP/credits) for each account
  for (const r of [rSelf, rKeep, rHard, rMuted, rPurgedMark, rRevive]) {
    const h = year1.store.account(r.account.pid);
    year1.store.grantDeed(h.id, 'quest:nevadafit', 300, 3); // below the Lv-5 cap (360 XP) for Undeclared holders
  }
  // Bind cSelf live in year via year_hello so forget(pid) also resets its live connection
  cSelf.frames.length = 0;
  cSelf.send({ t: 'year_hello' });
  const initState = await cSelf.type('year_state');
  assert.ok(initState.totalXp >= 300, 'cSelf bound to seeded academic account');

  // 1a. Self-delete immediately calls hub.year.forget(pid) via dropDeleted()
  cSelf.frames.length = 0;
  cSelf.send({ t: 'account_delete', confirm: 'delete' });
  await cSelf.type('auth');
  const resetState = await cSelf.type('year_state');
  assert.equal(resetState.reason, 'account_deleted', 'live socket receives fresh guest year_state on delete');
  assert.equal(resetState.totalXp, 0, 'live socket XP reset to 0 after account delete');
  assert.equal(hasYearAccount(year1.store, rSelf.account.pid), false, 'year.sqlite forgot self-deleted account immediately');

  cSelf.close(); cKeep.close(); cHard.close(); cMuted.close(); cPurgedMark.close(); cRevive.close();
  year1.close();
  await srv.srv.stop();

  // 2. Simulate offline/crash admin deletions directly in chat.sqlite while server is stopped
  const chatStore = openStore({ env: { DATA_DIR: dir } });
  const ysOffline = openYearStore({ env: { DATA_DIR: dir } });
  // Hard-delete rHard in chat.sqlite
  chatStore.deleteAccount(rHard.account.pid, 'admin');
  // Mute + soft-delete rMuted in chat.sqlite (keeps deletion mark + audit row)
  chatStore.addSanction('mute', rMuted.account.pid, Date.now() + 3600_000, 'test');
  chatStore.deleteAccount(rMuted.account.pid, 'admin');
  // Mute + soft-delete rPurgedMark, then purge its audit row (simulating >365d audit purge while mark stays)
  chatStore.addSanction('mute', rPurgedMark.account.pid, Date.now() + 3600_000, 'test');
  chatStore.deleteAccount(rPurgedMark.account.pid, 'admin');
  chatStore.db.prepare("DELETE FROM audit WHERE action = 'account_delete' AND detail LIKE ?").run(`%${rPurgedMark.account.pid}%`);
  // Insert an unknown account pid into year.sqlite (simulating chat.sqlite restored from an older backup)
  const UNKNOWN_YEAR_PID = 'unknownYr999';
  const unkH = ysOffline.account(UNKNOWN_YEAR_PID);
  ysOffline.grantDeed(unkH.id, 'quest:nevadafit', 250, 2);

  assert.equal(hasYearAccount(ysOffline, rHard.account.pid), true);
  assert.equal(hasYearAccount(ysOffline, rMuted.account.pid), true);
  assert.equal(hasYearAccount(ysOffline, rPurgedMark.account.pid), true);
  assert.equal(hasYearAccount(ysOffline, rKeep.account.pid), true);
  assert.equal(hasYearAccount(ysOffline, UNKNOWN_YEAR_PID), true);
  chatStore.close();
  ysOffline.close();

  // 3. Restart server, attach YEAR (matching server/index.js boot order), run startup reconcile
  const srv2 = await bootServer(t, { dir, onboardEnabled: false });
  const year2 = attachYear(srv2.srv.hub, { DATA_DIR: dir, YEAR_ENABLED: '1' });
  t.after(() => { try { year2?.close(); } catch {} });
  const rec = srv2.srv.hub.chat.reconcileYear('start');
  assert.ok(rec.forgotten.includes(rHard.account.pid), 'reconcileYear reports hard-deleted account');
  assert.ok(rec.forgotten.includes(rMuted.account.pid), 'reconcileYear reports soft-deleted mark');
  assert.ok(rec.forgotten.includes(rPurgedMark.account.pid), 'reconcileYear catches audit-purged soft-deleted mark');
  assert.equal(hasYearAccount(year2.store, rHard.account.pid), false, 'hard-deleted account forgotten from year.sqlite');
  assert.equal(hasYearAccount(year2.store, rMuted.account.pid), false, 'soft-deleted mark forgotten from year.sqlite');
  assert.equal(hasYearAccount(year2.store, rPurgedMark.account.pid), false, 'audit-purged mark forgotten from year.sqlite');
  assert.equal(hasYearAccount(year2.store, rKeep.account.pid), true, 'live account preserved in year.sqlite');
  assert.equal(hasYearAccount(year2.store, UNKNOWN_YEAR_PID), true, 'reconcile never deletes by absence alone');

  // 4. Live admin deletion while server runs -> muted mark revived via auth_code BEFORE poll forgets old academic data first
  const oldRevRow = year2.store.db.prepare("SELECT id, total_xp, credits FROM holders WHERE kind = 'account' AND pid = ?").get(rRevive.account.pid);
  assert.ok(oldRevRow && oldRevRow.total_xp >= 300, 'precondition: seeded academic row exists before admin delete');

  const extChat = openStore({ env: { DATA_DIR: dir } });
  extChat.addSanction('mute', rRevive.account.pid, Date.now() + 3600_000, 'mute before delete');
  extChat.deleteAccount(rRevive.account.pid, 'admin');
  extChat.close();
  assert.equal(hasYearAccount(year2.store, rRevive.account.pid), true, 'old academic row still present before auth_code sweep');

  const cRev2 = await srv2.connect();
  const rRev2 = await signIn(cRev2, 'year-revive@unr.edu');
  assert.equal(rRev2.account.pid, rRevive.account.pid, 'muted mark revived under same pid');
  // 10 Hz hub.onTick may already auto-bind the freshly revived account into a brand-new 0-XP holder row;
  // assert the old holder row id and all its deeds were forgotten before revival.
  const postRevRow = year2.store.db.prepare("SELECT id, total_xp, credits FROM holders WHERE kind = 'account' AND pid = ?").get(rRevive.account.pid);
  assert.equal(
    year2.store.db.prepare('SELECT COUNT(*) AS n FROM deeds WHERE holder = ?').get(oldRevRow.id).n,
    0,
    'old holder deeds forgotten before mark revival',
  );
  if (postRevRow) {
    assert.notEqual(postRevRow.id, oldRevRow.id, 'revived account never reuses deleted holder row');
    assert.equal(postRevRow.total_xp, 0, 'freshly auto-bound holder starts at 0 XP');
    assert.equal(postRevRow.credits, 0, 'freshly auto-bound holder starts at 0 credits');
  }
  cRev2.frames.length = 0;
  cRev2.send({ t: 'year_hello' });
  const revState = await cRev2.type('year_state');
  assert.equal(revState.totalXp, 0, 'revived mark starts with 0 XP (never inherits deleted academic progress)');
  assert.equal(revState.credits, 0, 'revived mark starts with 0 credits');
  // New academic progress earned after revival must NOT be wiped by subsequent hourly purge/reconcile despite old audit row
  const revHolder = year2.store.account(rRevive.account.pid);
  year2.store.grantDeed(revHolder.id, 'quest:nevadafit', 150, 1);
  srv2.srv.hub.chat._internals.purge('purge');
  assert.equal(hasYearAccount(year2.store, rRevive.account.pid), true, 'revived live account keeps new academic data across reconcile');
  assert.equal(year2.store.stateOf(revHolder.id).totalXp, 150);
  cRev2.close();
});
