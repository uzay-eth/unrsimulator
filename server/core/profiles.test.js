// Unit + WebSocket integration tests for server/core/profiles.js, server/core/hub.js custom names & profiles,
// and src/net/link.js profile/name client handling.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { openProfileStore } from './profiles.js';
import { validateCustomName, validName } from './names.js';
import { createPresenceServer } from './server.js';
import { testConfig, client, LOOK, until } from './testkit.js';

// wait until the server has dropped these closed connections (its retire ran, the name is free or held as it should
// be), not a fixed 40 ms: on a loaded machine the next hello came first and got the name suffixed (issue #44)
const dropped = (srv, ...ids) => until(() => ids.every((id) => !srv.hub.conns.has(id)), 'the server to drop the closed connection');
import { createLink } from '../../src/net/link.js';

const state = (x, z, y = 0, sp = 3, st = 4) => ({ t: 's', p: [x, y, z, 0, sp, st] });

const LOOK_F08 = { ...LOOK, hairStyle: 'long', top: 0xa63a2b, body: 'f08' };
const LOOK_F12 = { ...LOOK, hairStyle: 'ponytail', top: 0x2f684e, body: 'f12' };
const LOOK_UNLOCKED = { ...LOOK, style: 'adventurer', colorway: 4, trim: 1, body: 'f08' };
const PID_A = 'acctA1234567';
const PID_B = 'acctB1234567';
const PID_C = 'acctC1234567';

async function startSrv(t, cfgOverrides = {}, opts = {}) {
  const srv = await createPresenceServer(testConfig(cfgOverrides), { chatModule: false, huntModule: false, ambientModule: false, simModule: false, ...opts });
  t.after(() => srv.stop());
  return srv;
}

test('openProfileStore: CRUD, normalization, validation, 0600 permissions, and forget', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unr-prof-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'profiles.sqlite');
  let clock = 1000;
  const store = openProfileStore({ file, now: () => clock });
  t.after(() => store.close());

  assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'sqlite file is 0600');
  assert.equal(store.get(PID_A), null);
  assert.equal(store.save(PID_A, null), null, 'guards null input');
  assert.equal(store.save('bad', { name: 'Alex', look: LOOK_F08 }), null, 'rejects invalid pid');
  assert.equal(store.save(PID_A, { name: '<b>Admin</b>', look: LOOK_F08 }), null, 'rejects invalid name');
  assert.equal(store.save(PID_A, { name: 'Alex', look: { bogus: 1 } }), null, 'rejects invalid look');

  const saved = store.save(PID_A, { name: '  Alex   Rivera  ', look: LOOK_F08 });
  assert.equal(saved.pid, PID_A);
  assert.equal(saved.name, 'Alex Rivera', 'stores normalized display name');
  assert.equal(saved.look.body, 'f08');
  assert.equal(saved.created, 1000);

  clock = 2000;
  assert.equal(store.updateLook(PID_A, LOOK_F12), true);
  const afterLook = store.get(PID_A);
  assert.equal(afterLook.name, 'Alex Rivera', 'updateLook preserves name');
  assert.equal(afterLook.look.body, 'f12');
  assert.equal(afterLook.created, 1000, 'updateLook preserves created');
  assert.equal(afterLook.updated, 2000);

  clock = 3000;
  assert.equal(store.updateName(PID_A, '  Can  '), true);
  assert.equal(store.updateName(PID_A, 'Admin'), false, 'rejects reserved name');
  assert.equal(store.get(PID_A).name, 'Can', 'updateName stores normalized name');
  assert.equal(store.get(PID_A).look.body, 'f12');

  assert.equal(store.forget(PID_A), true);
  assert.equal(store.get(PID_A), null);
  assert.equal(store.forget(PID_A), false);
});

test('ONBOARD_ENABLED off by default: hello.name is ignored and {t:"name"} returns disabled', async (t) => {
  const srv = await startSrv(t, { onboardEnabled: false });
  const c = client(srv, { hello: false });
  await c.open;
  c.send({ t: 'hello', v: 1, look: LOOK, name: 'Alex' });
  const w = await c.type('welcome');
  assert.match(w.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/, 'generated student name when switch is off');
  assert.equal(validName(w.name), true, `valid student name: ${w.name}`);
  assert.equal(w.profile, undefined);
  c.send({ t: 'name', name: 'Alex' });
  const err = await c.type('err');
  assert.equal(err.code, 'disabled');
  assert.equal(err.m, 'name');
});

test('ONBOARD_ENABLED=1: custom names validate on server, suffix collisions, reject spoofing, preserve resumed live-renames, and rate limit', async (t) => {
  const srv = await startSrv(t, { onboardEnabled: true }, { profilesStore: openProfileStore({ file: ':memory:' }) });

  // Player 1 picks Alex
  const p1 = client(srv, { hello: false });
  await p1.open;
  p1.send({ t: 'hello', v: 1, look: LOOK_F08, name: 'Alex' });
  const w1 = await p1.type('welcome');
  assert.equal(w1.name, 'Alex');
  assert.equal(w1.nameAdjusted, undefined);
  assert.equal(w1.nameRejected, undefined);
  p1.send(state(0, 0));

  // Player 2 picks confusable "A_lex" (same canonical key) -> suffixed
  const p2 = client(srv, { hello: false });
  await p2.open;
  p2.send({ t: 'hello', v: 1, look: LOOK, name: 'A_lex' });
  const w2 = await p2.type('welcome');
  assert.equal(w2.nameAdjusted, 'suffixed');
  assert.equal(w2.name, 'A_lex 2');
  p2.send(state(1, 1));
  const j12 = await p1.next((f) => f.t === 'join' && f.id === w2.id);
  assert.equal(j12.name, w2.name);

  // Player 3 tries mixed-script Greek spoof "Αlex" -> rejected with code 'chars'
  const p3 = client(srv, { hello: false });
  await p3.open;
  p3.send({ t: 'hello', v: 1, look: LOOK, name: 'Αlex' });
  const w3 = await p3.type('welcome');
  assert.equal(w3.nameRejected, 'chars');
  assert.match(w3.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.equal(validName(w3.name), true);

  // Live rename on p2: rejects NPC/blocked, accepts valid, broadcasts join to p1
  p2.send({ t: 'name', name: 'Hector' });
  const bad = await p2.type('name');
  assert.deepEqual(bad, { t: 'name', ok: false, code: 'npc' });

  p2.send({ t: 'name', name: 'Elena' });
  const good = await p2.next((f) => f.t === 'name' && f.ok === true);
  assert.deepEqual(good, { t: 'name', ok: true, name: 'Elena', adjusted: null });
  const jUpd = await p1.next((f) => f.t === 'join' && f.id === w2.id && f.name === 'Elena');
  assert.equal(jUpd.name, 'Elena');

  // Reconnect with resume token after live rename keeps 'Elena' even if stale hello.name='A_lex' is sent!
  p2.close();
  await dropped(srv, w2.id);
  const p2Back = client(srv, { hello: false });
  await p2Back.open;
  p2Back.send({ t: 'hello', v: 1, look: LOOK, resume: w2.resume, name: 'A_lex' });
  const w2Back = await p2Back.type('welcome');
  assert.equal(w2Back.name, 'Elena', 'resumed live-renamed guest name is not clobbered by hello.name');
  assert.equal(w2Back.nameAdjusted, undefined);

  // Rate limit: burst of 3 name changes allowed, 4th triggers rate error
  const p4 = client(srv, { hello: false });
  await p4.open;
  p4.send({ t: 'hello', v: 1, look: LOOK, name: 'River' });
  await p4.type('welcome');
  for (const n of ['Rowan', 'Quinn', 'Riley']) {
    p4.send({ t: 'name', name: n });
    const ans = await p4.next((f) => f.t === 'name' && f.name === n);
    assert.equal(ans.ok, true);
  }
  p4.send({ t: 'name', name: 'Morgan' });
  const rateErr = await p4.next((f) => f.t === 'err' && f.code === 'rate');
  assert.equal(rateErr.code, 'rate');
  assert.equal(rateErr.m, 'name');
});

test('ONBOARD_ENABLED=1: signed-in persistence, no self-collision, no cross-account bleed, hunt unlocks preserved, multi-tab look intact', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unr-chat-mock-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const mockChat = path.join(tmp, 'chat.mjs');
  fs.writeFileSync(mockChat, `
    export function createChat(hub) {
      return {
        handles: [],
        onHello(conn, msg) {
          if (msg.auth === 'tokA') {
            conn.account = { id: '${PID_A}', pid: '${PID_A}', displayName: 'Calm Otter 42' };
            setImmediate(() => hub.send(conn, { t: 'auth', state: 'signed_in', account: { pid: '${PID_A}', name: 'Calm Otter 42' } }));
          }
          if (msg.auth === 'tokB') {
            conn.account = { id: '${PID_B}', pid: '${PID_B}', displayName: 'Brave Lynx 77' };
          }
        },
        onMessage() {}, onLeave() {}, features() { return { chat: false, pm: false, auth: true }; }, close() {},
      };
    }
  `);
  // Mock hunt module that unlocks colorway:4 & trim:1 ONLY once hunt.onAccount(conn) attaches PID_C
  const mockHunt = path.join(tmp, 'hunt.mjs');
  fs.writeFileSync(mockHunt, `
    export function createHunt() {
      return {
        handles: [],
        onHello(conn) { conn.meta.hunt = { holder: conn.account?.pid || 'guest' }; return { on: true }; },
        onAccount(conn) { conn.meta.hunt = { holder: conn.account?.pid || 'guest' }; },
        clampLook(conn, lk) {
          const unlocked = conn.meta?.hunt?.holder === '${PID_C}';
          return unlocked ? lk : { ...lk, colorway: Math.min(lk.colorway, 3), trim: 0 };
        },
        onState() {}, onMessage() {}, onLeave() {}, close() {},
      };
    }
  `);
  const profiles = openProfileStore({ file: ':memory:' });
  const srv = await startSrv(t, { onboardEnabled: true }, { chatModule: mockChat, huntModule: mockHunt, profilesStore: profiles });

  // 1. Account A first visit: creates character 'Can' with body f08
  const a1 = client(srv, { hello: false });
  await a1.open;
  a1.send({ t: 'hello', v: 1, look: LOOK_F08, auth: 'tokA', name: 'Can' });
  const wa1 = await a1.type('welcome');
  assert.equal(wa1.name, 'Can');
  assert.equal(wa1.profile.name, 'Can');
  assert.equal(wa1.profile.look.body, 'f08');
  assert.equal(profiles.get(PID_A).name, 'Can');

  // 2. Account A opens a brand-new browser using createLink: restores Can + f08,
  //    and late {t:'auth', account:{name:'Calm Otter 42'}} does NOT overwrite link.name OR emitted auth.account.name!
  const origin = new URL(srv.url).origin;
  const memStore = new Map([[`unr-sim.session@${origin}`, JSON.stringify({ o: origin, t: 'tokA' })]]);
  const linkA2 = createLink({
    url: srv.url, getLook: () => LOOK, WS: WebSocket,
    storage: { getItem: (k) => memStore.get(k) ?? null, setItem: (k, v) => memStore.set(k, v), removeItem: (k) => memStore.delete(k) },
  });
  t.after(() => linkA2.close());
  let restoredProfile = null;
  let authEv = null;
  linkA2.on('profile', (p) => { restoredProfile = p; });
  linkA2.on('auth', (m) => { authEv = m; });
  linkA2.connect();
  const t0 = Date.now();
  while ((!restoredProfile || !authEv) && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20));
  assert.ok(restoredProfile, 'profile restored on fresh browser');
  assert.equal(restoredProfile.name, 'Can');
  assert.equal(restoredProfile.look.body, 'f08');
  assert.equal(linkA2.name, 'Can');
  assert.equal(linkA2.account.name, 'Can');
  assert.equal(authEv.account.name, 'Can', 'emitted auth event carries restored profile name');

  // 3. Multi-tab: Tab 1 (a1) updates look to f12; Tab 2 (linkA2) renames -> Tab 2 must NOT clobber Tab 1's f12 look!
  a1.send({ t: 'look', look: LOOK_F12 });
  await until(() => profiles.get(PID_A)?.look?.body === 'f12', 'the look saved').catch(() => {}); // not a fixed 50 ms (issue #44)
  assert.equal(profiles.get(PID_A).look.body, 'f12');
  linkA2.setName('Can U');
  await until(() => profiles.get(PID_A)?.name === 'Can U', 'the name saved').catch(() => {}); // not a fixed 80 ms
  assert.equal(profiles.get(PID_A).name, 'Can U');
  assert.equal(profiles.get(PID_A).look.body, 'f12', 'multi-tab rename preserved sibling tab look');

  // 4. Mid-session sign-in SELF-COLLISION + HUNT UNLOCKS (B4 & B5):
  //    Account C has saved name 'Sienna' + unlocked cosmetics (colorway:4, trim:1).
  //    Guest joins as 'Sienna', then signs into Account C -> keeps 'Sienna' (NOT 'Sienna 2') AND keeps unlocked colorway:4/trim:1!
  profiles.save(PID_C, { name: 'Sienna', look: LOOK_UNLOCKED });
  const c = client(srv, { hello: false });
  await c.open;
  c.send({ t: 'hello', v: 1, look: LOOK_F08, name: 'Sienna' });
  const wc = await c.type('welcome');
  assert.equal(wc.name, 'Sienna');
  const cConn = srv.hub.conns.get(wc.id);
  cConn.account = { id: PID_C, pid: PID_C, displayName: 'Quiet Pine 22' };
  assert.equal(srv.hub.rename(cConn, 'Quiet Pine 22'), true);
  const cProf = await c.type('profile');
  assert.equal(cProf.name, 'Sienna', 'no self-collision suffix on mid-session sign-in');
  assert.equal(cProf.look.style, 'student', 'legacy Adventurer save migrated to student look');
  assert.equal(cProf.look.colorway, 0, 'legacy Adventurer colorway cleared');
  assert.equal(cProf.look.trim, 1, 'hunt unlock banner trim preserved on mid-session sign-in');

  // 5. Cross-account switch isolation (B3): Account C switches on same socket to fresh Account B (no saved profile)
  //    -> must NOT copy Account C's 'Sienna' or look into PID_B, and must NOT leave dual owners in canonOnline!
  cConn.account = { id: PID_B, pid: PID_B, displayName: 'Brave Lynx 77' };
  assert.equal(srv.hub.rename(cConn, 'Brave Lynx 77'), true);
  assert.equal(cConn.name, 'Brave Lynx 77');
  assert.equal(profiles.get(PID_B), null, 'Account C profile never bleeds into fresh Account B');
  assert.equal(srv.hub.names.free('Sienna', Date.now(), 'conn:probe'), true, 'Account C name cleanly released on switch');

  // 6. Mid-session sign-in from guest -> fresh Account B saves guest character cleanly
  const g = client(srv, { hello: false });
  await g.open;
  g.send({ t: 'hello', v: 1, look: LOOK_F08, name: 'Nora' });
  const wg = await g.type('welcome');
  assert.equal(wg.name, 'Nora');
  const gConn = srv.hub.conns.get(wg.id);
  gConn.account = { id: PID_B, pid: PID_B, displayName: 'Brave Lynx 77' };
  assert.equal(srv.hub.rename(gConn, 'Brave Lynx 77'), true);
  const gProf = await g.type('profile');
  assert.equal(gProf.name, 'Nora');
  assert.equal(profiles.get(PID_B).name, 'Nora');
  assert.equal(profiles.get(PID_B).look.body, 'f08');

  // 7. hub.onSignOut clears account-owned name, notifies client via cleared profile frame, and returns socket to a guest owner
  gConn.account = null;
  assert.equal(srv.hub.onSignOut(gConn), true);
  const gCleared = await g.next((f) => f.t === 'profile' && f.cleared === true);
  assert.equal(gCleared.name, gConn.name);
  assert.notEqual(gConn.name, 'Nora');
  assert.ok(gConn.nameOwner.startsWith('conn:'));
  assert.equal(srv.hub.names.free('Nora', Date.now(), 'conn:probe'), true);

  // 8. Client createLink Account A -> fresh Account B switch does NOT bleed Account A's name, and stale setName('Admin') clears on welcome
  let curDesired = 'Elena';
  const linkS = createLink({ url: srv.url, getLook: () => LOOK, getName: () => curDesired, WS: WebSocket });
  t.after(() => linkS.close());
  const statuses = [];
  linkS.on('nameStatus', (s) => statuses.push(s));
  linkS.setName('Admin'); // pre-connect invalid name -> rejected on welcome, then cleared so reconnect uses getName()!
  linkS.connect();
  const t1 = Date.now();
  while (statuses.length < 1 && Date.now() - t1 < 5000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(statuses[0].rejected, 'reserved');
  const firstFallback = linkS.name;
  linkS.close();
  await new Promise((r) => setTimeout(r, 40));
  // Drop server-side hold so reconnect runs fresh hello.name (proving stale desiredName='Admin' was cleared and getName()='Elena' is sent)
  srv.hub.names.dropHeld(firstFallback);
  linkS.connect();
  const t2 = Date.now();
  while (linkS.state !== 'online' && Date.now() - t2 < 5000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(statuses.length, 1, 'stale desiredName did not trigger a second rejection');
  assert.equal(linkS.name, 'Elena', 'cleared stale desiredName so reconnect uses getName()');

  // Account A (pid:A, 'Can U') -> fresh Account B (pid:B2, no profile) on live linkA2
  const PID_FRESH = 'acctF1234567';
  const a2Conn = [...srv.hub.conns.values()].find((c) => c.account?.pid === PID_A && c !== srv.hub.conns.get(wa1.id));
  assert.ok(a2Conn);
  let switchAuth = null;
  linkA2.on('auth', (m) => { switchAuth = m; });
  a2Conn.account = { id: PID_FRESH, pid: PID_FRESH, displayName: 'Swift Lynx 55' };
  srv.hub.rename(a2Conn, 'Swift Lynx 55');
  srv.hub.send(a2Conn, { t: 'auth', state: 'signed_in', account: { pid: PID_FRESH, name: 'Swift Lynx 55' } });
  const t3 = Date.now();
  while (!switchAuth && Date.now() - t3 < 5000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(linkA2.name, 'Swift Lynx 55', 'switching to fresh Account B clears Account A profile name');
  assert.equal(linkA2.account.name, 'Swift Lynx 55');
  assert.equal(switchAuth.account.name, 'Swift Lynx 55');

  // 9. Live WebSocket collision truncation never bypasses validateCustomName and falls back to safe generated name when none pass
  for (const payload of ['Hey_My_Friends_fagzz', 'Alex_aaaaaaa_staffzz', 'Alex_aaaaaaaaa_comzz']) {
    const p1 = client(srv, { hello: false });
    const p2 = client(srv, { hello: false });
    await Promise.all([p1.open, p2.open]);
    p1.send({ t: 'hello', v: 1, look: LOOK, name: payload });
    const w1 = await p1.type('welcome');
    assert.equal(w1.name, payload);
    p2.send({ t: 'hello', v: 1, look: LOOK, name: payload });
    const w2 = await p2.type('welcome');
    assert.equal(validateCustomName(w2.name).ok, true, `live suffixed name must pass validateCustomName: ${w2.name}`);
    p1.close();
    p2.close();
    await new Promise((r) => setTimeout(r, 30));
  }
  // When every suffixed truncation fails validateCustomName, hub falls back to a safe generated guest name
  const allFailPayload = 'Alex_aaaaaaa_fagsszz';
  assert.equal(validateCustomName(allFailPayload).ok, true, 'precondition: allFailPayload passes initial validation');
  const e1 = client(srv, { hello: false });
  const e2 = client(srv, { hello: false });
  await Promise.all([e1.open, e2.open]);
  e1.send({ t: 'hello', v: 1, look: LOOK, name: allFailPayload });
  const we1 = await e1.type('welcome');
  assert.equal(we1.name, allFailPayload, 'first client claims valid initial name');
  e2.send({ t: 'hello', v: 1, look: LOOK, name: allFailPayload });
  const we2 = await e2.type('welcome');
  assert.equal(validName(we2.name), true, `fallback must be a safe generated guest name, got: ${we2.name}`);
  assert.equal(we2.nameRejected, undefined, 'valid initial name hitting all-fail truncation falls back cleanly without nameRejected');
  e1.close();
  e2.close();

  // 10. Ambient bots never touch profiles.sqlite and receive a realistic gender-matched name
  const bot = srv.hub.addAmbient({ look: LOOK_F08, level: 2 });
  assert.ok(bot);
  assert.match(bot.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.equal(profiles.get(String(bot.id)), null);

  // 11. Guest picking a student-pool name ('Hannah Kim') keeps customName across resume and saves on sign-in
  const PID_D = 'dddd44444444';
  const g1 = client(srv, { hello: false });
  await g1.open;
  g1.send({ t: 'hello', v: 1, look: LOOK_F08, name: 'Hannah Kim' });
  const wg1 = await g1.type('welcome');
  assert.equal(wg1.name, 'Hannah Kim');
  const resumeTok = wg1.resume;
  g1.close();
  await dropped(srv, wg1.id);

  const g2 = client(srv, { hello: false });
  await g2.open;
  g2.send({ t: 'hello', v: 1, look: LOOK_F08, resume: resumeTok });
  const wg2 = await g2.type('welcome');
  assert.equal(wg2.name, 'Hannah Kim');
  const g2Conn = srv.hub.conns.get(wg2.id);
  g2Conn.account = { id: PID_D, pid: PID_D, displayName: 'Diego Ramirez' };
  assert.equal(srv.hub.rename(g2Conn, 'Diego Ramirez'), true);
  assert.equal(g2Conn.name, 'Hannah Kim', 'resumed chosen name beats fresh account default');
  assert.equal(profiles.get(PID_D)?.name, 'Hannah Kim', 'saved to account profile');
  g2.close();

  // 12. Two distinct accounts sharing the same stored name (e.g. 'Ethan Parker') NEVER appear online with duplicates
  //     (verified with onboarding ON and onboarding OFF, on hello AND on mid-session rename, and against an active bot).
  const srvOff = await startSrv(t, { onboardEnabled: false });
  const nextAcct = (list) => {
    let idx = 0;
    return {
      handles: [],
      onHello(conn) { const a = list[idx++]; if (a) conn.account = a; },
      features: () => ({ chat: false, pm: false }),
    };
  };
  srvOff.hub.attachChat(nextAcct([
    { id: 'acct_dup_1', pid: 'acct_dup_1', displayName: 'Ethan Parker' },
    { id: 'acct_dup_2', pid: 'acct_dup_2', displayName: 'Ethan Parker' },
    { id: 'acct_dup_1', pid: 'acct_dup_1', displayName: 'Ethan Parker' }, // same account 2nd tab
  ]));
  const d1 = client(srvOff, { hello: false });
  const d2 = client(srvOff, { hello: false });
  const d1Tab2 = client(srvOff, { hello: false });
  await Promise.all([d1.open, d2.open, d1Tab2.open]);
  d1.send({ t: 'hello', v: 1, look: LOOK });
  const wd1 = await d1.type('welcome');
  assert.equal(wd1.name, 'Ethan Parker');
  d2.send({ t: 'hello', v: 1, look: LOOK });
  const wd2 = await d2.type('welcome');
  assert.equal(wd2.name, 'Ethan Parker 2', 'distinct account colliding on hello gets suffixed');
  assert.equal(wd2.nameAdjusted, undefined, 'server-assigned account suffix does not emit custom-name nameAdjusted');
  d1Tab2.send({ t: 'hello', v: 1, look: LOOK });
  const wd1Tab2 = await d1Tab2.type('welcome');
  assert.equal(wd1Tab2.name, 'Ethan Parker', 'same account second tab keeps its own name');

  // Mid-session rename colliding with an online player or bot must also resolve uniquely
  const botColl = srvOff.hub.addAmbient({ look: LOOK, level: 2 });
  assert.ok(botColl);
  const d3 = client(srvOff, { hello: false });
  await d3.open;
  d3.send({ t: 'hello', v: 1, look: LOOK });
  const wd3 = await d3.type('welcome');
  const d3Conn = srvOff.hub.conns.get(wd3.id);
  d3Conn.account = { id: 'acct_bot_coll', pid: 'acct_bot_coll', displayName: botColl.name };
  assert.equal(srvOff.hub.rename(d3Conn, botColl.name), true);
  assert.notEqual(d3Conn.name, botColl.name, 'rename colliding with live bot must never duplicate online');
  assert.equal(d3Conn.name, `${botColl.name} 2`);
  d1.close(); d2.close(); d1Tab2.close(); d3.close();

  // Same uniqueness check with onboarding ON (`onboardEnabled: true`, in-memory profile store, no saved profile yet):
  // colliding account B gets suffixed while A is online, resuming B NEVER saves 'Diego Ramirez 2' into profiles.sqlite,
  // and once A leaves (and its hold expires), B connects fresh and gets its unsuffixed account name back.
  let clkOn = 100_000;
  const profilesOn = openProfileStore({ file: ':memory:', now: () => clkOn });
  t.after(() => profilesOn.close());
  const srvOn = await startSrv(t, { onboardEnabled: true }, { profilesStore: profilesOn, now: () => clkOn });
  srvOn.hub.attachChat(nextAcct([
    { id: 'acct_on_1', pid: 'acct_on_1', displayName: 'Diego Ramirez' },
    { id: 'acct_on_2', pid: 'acct_on_2', displayName: 'Diego Ramirez' },
    { id: 'acct_on_2', pid: 'acct_on_2', displayName: 'Diego Ramirez' }, // B resumes with token
    { id: 'acct_on_2', pid: 'acct_on_2', displayName: 'Diego Ramirez' }, // B reconnects fresh after A leaves
  ]));
  const o1 = client(srvOn, { hello: false });
  const o2 = client(srvOn, { hello: false });
  await Promise.all([o1.open, o2.open]);
  o1.send({ t: 'hello', v: 1, look: LOOK });
  const wo1 = await o1.type('welcome');
  assert.equal(wo1.name, 'Diego Ramirez');
  o2.send({ t: 'hello', v: 1, look: LOOK });
  const wo2 = await o2.type('welcome');
  assert.equal(wo2.name, 'Diego Ramirez 2', 'onboarding ON distinct account colliding on hello gets suffixed');
  assert.equal(wo2.nameAdjusted, undefined, 'account default suffix must not set nameAdjusted');
  assert.equal(profilesOn.get('acct_on_2'), null, 'no profile saved for unsaved colliding account');
  const o2ResumeTok = wo2.resume;
  o2.close();
  await dropped(srvOn, wo2.id);

  // B reconnects with its resume token while A is still online -> keeps 'Diego Ramirez 2', MUST NOT save to profiles
  const o2Res = client(srvOn, { hello: false });
  await o2Res.open;
  o2Res.send({ t: 'hello', v: 1, look: LOOK, resume: o2ResumeTok });
  const wo2Res = await o2Res.type('welcome');
  assert.equal(wo2Res.name, 'Diego Ramirez 2');
  assert.equal(profilesOn.get('acct_on_2'), null, 'resuming suffixed account default must NOT permanently save suffix to profile');
  assert.equal(wo2Res.profile, undefined, 'no profile frame emitted for uncustomized account');

  // A and B both leave, resume holds expire, then B joins fresh -> gets unsuffixed 'Diego Ramirez' back
  o1.close();
  o2Res.close();
  await dropped(srvOn, wo1.id, wo2Res.id);
  clkOn += 10 * 60 * 1000;
  const o2Fresh = client(srvOn, { hello: false });
  await o2Fresh.open;
  o2Fresh.send({ t: 'hello', v: 1, look: LOOK });
  const wo2Fresh = await o2Fresh.type('welcome');
  assert.equal(wo2Fresh.name, 'Diego Ramirez', 'fresh join after collision clears restores base account name');
  o2Fresh.close();
});
