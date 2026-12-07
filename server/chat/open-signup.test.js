// Tests for three-tier sign-up (Visitor / Student / UNR-verified), OPEN_SIGNUP switch, abuse guards
// (Gmail dot/plus folding, bundled disposable email blocklist, 30-min new-account PM wait), late @unr.edu
// verification, one-time UNR Wolf Bucks welcome flag, Can's pre-existing account preservation, and server look clamping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './testkit.js';
import { isDisposableDomain } from './disposable.js';
import { normalizeEmail, canonicalEmail, parseAliases, openStore, makeHasher } from './store.js';
import { createChat } from './index.js';
import { openProfileStore } from '../core/profiles.js';
import { validateCustomName } from '../core/names.js';
import { startServer } from '../core/testkit.js';
import { WebSocket } from 'ws';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const TERMS = { terms: TERMS_VERSION, age: true };
const OPEN_ENV = {
  CHAT_ENABLED: '1',
  PM_ENABLED: '1',
  VERIFIED_BADGE: '1',
  STUDENT_GATE: '1',
  OPEN_SIGNUP: '1',
};

test('disposable blocklist: rejects throwaway domains and subdomains, never blocks real providers', () => {
  for (const bad of ['mailinator.com', 'sub.mailinator.com', 'yopmail.com', '10minutemail.com', 'guerrillamail.com', 'temp-mail.org', 'throwaway.email', 'sharklasers.com']) {
    assert.equal(isDisposableDomain(bad), true, `expected disposable: ${bad}`);
  }
  for (const good of ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'proton.me', 'fastmail.com', 'unr.edu', 'nevada.unr.edu', 'stanford.edu']) {
    assert.equal(isDisposableDomain(good), false, `must not block real domain: ${good}`);
  }
});

test('canonicalEmail: folds case, +tags, nevada.unr.edu=unr.edu, googlemail.com=gmail.com, and Gmail dots only', () => {
  const aliases = parseAliases('nevada.unr.edu=unr.edu');
  const canon = (raw) => canonicalEmail(normalizeEmail(raw), aliases);
  assert.equal(canon('J.o.h.n.Doe+promo@Gmail.COM'), 'johndoe@gmail.com');
  assert.equal(canon('johndoe+test@googlemail.com'), 'johndoe@gmail.com');
  assert.equal(canon('johndoe@gmail.com'), 'johndoe@gmail.com');
  // Non-Gmail domains preserve dots in local part while stripping +tags
  assert.equal(canon('First.Last+tag@unr.edu'), 'first.last@unr.edu');
  assert.equal(canon('first.last@nevada.unr.edu'), 'first.last@unr.edu');
  assert.equal(canon('a.b+1@outlook.com'), 'a.b@outlook.com');
});

test('OPEN_SIGNUP=0 (default): blocks non-UNR domains, omits features.openSignup, STUDENT_GATE stays UNR-only', async (t) => {
  const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1', VERIFIED_BADGE: '1', STUDENT_GATE: '1' });
  t.after(() => k.close());
  assert.equal('openSignup' in k.chat.features(), false, 'openSignup omitted when OFF');
  const c = k.connect();
  await k.send(c, { t: 'auth_start', email: 'player@gmail.com', ...TERMS });
  assert.equal(k.lastOf(c, 'auth').error, 'domain');
  assert.equal(k.mailer.sent.length, 0);
});

test('OPEN_SIGNUP=1: any non-disposable email signs up in 1 email, can study, no UNR badge/perks; disposable rejected', async (t) => {
  const k = setup(OPEN_ENV);
  t.after(() => k.close());
  assert.equal(k.chat.features().openSignup, true);

  // Disposable domain blocked with zero emails sent
  const d = k.connect();
  await k.send(d, { t: 'auth_start', email: 'spam@mailinator.com', ...TERMS });
  assert.equal(k.lastOf(d, 'auth').error, 'disposable');
  assert.equal(k.mailer.sent.length, 0);

  // Real Gmail account signs up -> exactly 1 email sent
  const a = k.connect();
  k.hub.conns.set(a.id, a);
  await k.send(a, { t: 'auth_start', email: 'Al.Ex+game@gmail.com', ...TERMS });
  assert.equal(k.lastOf(a, 'auth').state, 'code_sent');
  assert.equal(k.mailer.sent.length, 1, 'exactly 1 email per sign-up');
  assert.equal(k.mailer.last().to, 'al.ex@gmail.com', 'delivers to dotted mailbox with +tag stripped');
  await k.send(a, { t: 'auth_code', email: 'Al.Ex+game@gmail.com', code: k.mailer.last().code, ...TERMS });
  const signed = k.lastOf(a, 'auth');
  assert.equal(signed.state, 'signed_in');
  assert.equal(signed.isNew, true);
  assert.equal(signed.account.verified, undefined, 'non-UNR student gets no UNR badge');
  assert.equal(signed.account.unr, undefined);
  assert.equal(signed.account.unrWelcome, undefined);
  assert.equal(k.hub.auth.isStudent(a), true, 'signed-in non-UNR player is a student under OPEN_SIGNUP=1');
  assert.equal(k.hub.auth.canStudy(a), true);
  assert.equal(k.hub.auth.isUnr(a), false);
  assert.equal(k.hub.auth.hasUnrWelcomePending(signed.account.pid), false);

  // Visitor (guest) still cannot study
  const g = k.connect();
  assert.equal(k.hub.auth.isStudent(g), false);
  assert.equal(k.hub.auth.canStudy(g), false);

  // Returning sign-in via googlemail.com without dots maps to the exact same account with isNew: false
  k.now.advance(61000);
  const a2 = k.connect();
  k.hub.conns.set(a2.id, a2);
  await k.send(a2, { t: 'auth_start', email: 'alex@googlemail.com', ...TERMS });
  await k.send(a2, { t: 'auth_code', email: 'alex@googlemail.com', code: k.mailer.last().code, ...TERMS });
  const back = k.lastOf(a2, 'auth');
  assert.equal(back.state, 'signed_in');
  assert.equal(back.isNew, false, 'returning sign-in skips new-account flag');
  assert.equal(back.account.pid, signed.account.pid, 'Gmail dot/googlemail variant maps to same account');
});

test('OPEN_SIGNUP=1: 30-min PM guard on new non-UNR accounts while public chat, report, block work immediately; UNR PMs immediately', async (t) => {
  const k = setup(OPEN_ENV);
  t.after(() => k.close());
  const nonUnr = k.connect(), unr = k.connect();
  k.hub.conns.set(nonUnr.id, nonUnr);
  k.hub.conns.set(unr.id, unr);
  const rNon = await k.signIn(nonUnr, 'fresh@gmail.com');
  const rUnr = await k.signIn(unr, 'wolf@unr.edu');

  // Public chat works immediately for new non-UNR account
  await k.send(nonUnr, { t: 'chat', ch: 'campus', text: 'hello campus!' });
  assert.equal(k.lastOf(unr, 'chat')?.text, 'hello campus!');

  // PM refused during first 30 minutes for new non-UNR account
  await k.send(nonUnr, { t: 'pm', to: rUnr.account.pid, text: 'hi there' });
  const pmErr = k.lastOf(nonUnr, 'err');
  assert.equal(pmErr.code, 'pm_new_account');
  assert.equal(pmErr.ref, 'pm');
  assert.ok(pmErr.retryS > 1700 && pmErr.retryS <= 1800);

  // Report and block still work immediately for new non-UNR account
  await k.send(nonUnr, { t: 'report', pid: rUnr.account.pid, reason: 'spam' });
  assert.ok(k.lastOf(nonUnr, 'reported')?.id > 0);
  await k.send(nonUnr, { t: 'block', id: rUnr.account.pid });
  assert.ok(k.lastOf(nonUnr, 'blocked')?.ids.includes(rUnr.account.pid));
  await k.send(nonUnr, { t: 'unblock', id: rUnr.account.pid });

  // UNR-verified account can PM immediately at minute 0
  await k.send(unr, { t: 'pm', to: rNon.account.pid, text: 'welcome to UNR!' });
  assert.equal(k.lastOf(nonUnr, 'pm')?.text, 'welcome to UNR!');

  // After 31 minutes, non-UNR account can send PMs cleanly
  k.now.advance(31 * 60 * 1000);
  await k.send(nonUnr, { t: 'pm', to: rUnr.account.pid, text: 'now PMs work!' });
  assert.equal(k.lastOf(unr, 'pm')?.text, 'now PMs work!');
});

test('UNR perks & late @unr.edu verification: badge, one-time Wolf Bucks welcome flag, no duplicate UNR email, persists across Gmail re-login', async (t) => {
  const k = setup(OPEN_ENV);
  t.after(() => k.close());
  const refreshed = [];
  k.hub.refreshPresence = (c) => refreshed.push(c.id);

  // 1. Direct UNR sign-up gets one-time welcome flag
  const u = k.connect();
  k.hub.conns.set(u.id, u);
  const ru = await k.signIn(u, 'direct@nevada.unr.edu');
  assert.equal(ru.account.verified, true);
  assert.equal(ru.account.unr, true);
  assert.equal(ru.account.unrWelcome, true);
  assert.equal(k.hub.auth.isUnr(u), true);
  assert.equal(k.hub.auth.hasUnrWelcomePending(ru.account.pid), true);
  assert.equal(k.hub.auth.redeemUnrWelcome(ru.account.pid), true, 'ECON redeems welcome flag once');
  assert.equal(k.hub.auth.redeemUnrWelcome(ru.account.pid), false, 'cannot redeem twice');
  assert.equal(k.hub.auth.hasUnrWelcomePending(ru.account.pid), false);

  // 2. Non-UNR student verifies a @unr.edu email later -> unlocks badge, welcome flag, lifts PM wait
  const s = k.connect();
  k.hub.conns.set(s.id, s);
  const rs = await k.signIn(s, 'student@gmail.com');
  assert.equal(k.hub.auth.isUnr(s), false);
  assert.equal(k.hub.auth.hasUnrWelcomePending(rs.account.pid), false);

  // Rejects non-UNR domain; already-claimed UNR address does NOT leak existence/ban from unr_verify_start
  // (answers code_sent identically with cooldown; unr_in_use is returned only after code proves mailbox ownership)
  await k.send(s, { t: 'unr_verify_start', email: 'other@gmail.com' });
  assert.equal(k.lastOf(s, 'unr_verify').error, 'domain');
  k.now.advance(61000);
  await k.send(s, { t: 'unr_verify_start', email: 'direct@unr.edu' }); // alias of direct@nevada.unr.edu!
  assert.equal(k.lastOf(s, 'unr_verify').state, 'code_sent', 'unr_verify_start hides account existence / ban status');
  await k.send(s, { t: 'unr_verify_start', email: 'direct@unr.edu' });
  assert.equal(k.lastOf(s, 'unr_verify').error, 'cooldown', 'same resend cooldown on in-use UNR address');
  await k.send(s, { t: 'unr_verify_code', email: 'direct@unr.edu', code: k.mailer.last().code });
  assert.equal(k.lastOf(s, 'unr_verify').error, 'unr_in_use', 'unr_in_use surfaces only after proving mailbox ownership');

  // Verify fresh UNR address (sends 1 email)
  const sentBefore = k.mailer.sent.length;
  await k.send(s, { t: 'unr_verify_start', email: 'later@unr.edu' });
  assert.equal(k.lastOf(s, 'unr_verify').state, 'code_sent');
  assert.equal(k.mailer.sent.length, sentBefore + 1);
  await k.send(s, { t: 'unr_verify_code', email: 'later@unr.edu', code: k.mailer.last().code });
  const vRes = k.lastOf(s, 'unr_verify');
  assert.equal(vRes.state, 'verified');
  assert.equal(vRes.welcomeGranted, true);
  assert.equal(k.hub.auth.isUnr(s), true);
  assert.equal(k.chat.verifiedFor(s), true);
  assert.equal(k.hub.auth.hasUnrWelcomePending(rs.account.pid), true);
  assert.ok(refreshed.includes(s.id), 'presence refreshed with new badge');
  // PM wait lifted immediately upon UNR verification
  await k.send(s, { t: 'pm', to: ru.account.pid, text: 'verified now!' });
  assert.equal(k.lastOf(u, 'pm')?.text, 'verified now!');

  // Re-signing in with original Gmail keeps UNR verification and does NOT re-grant welcome bonus
  assert.equal(k.hub.auth.redeemUnrWelcome(rs.account.pid), true);
  k.now.advance(61000);
  const s2 = k.connect();
  k.hub.conns.set(s2.id, s2);
  const rs2 = await k.signIn(s2, 'student@gmail.com');
  assert.equal(rs2.account.pid, rs.account.pid);
  assert.equal(k.hub.auth.isUnr(s2), true, 'UNR status preserved on future Gmail sign-in');
  assert.equal(k.hub.auth.hasUnrWelcomePending(rs.account.pid), false, 'welcome flag never re-granted');

  // Signing in with the linked UNR email also resolves the same account (no duplicate account created)
  k.now.advance(61000);
  const s3 = k.connect();
  k.hub.conns.set(s3.id, s3);
  const rs3 = await k.signIn(s3, 'later@nevada.unr.edu');
  assert.equal(rs3.account.pid, rs.account.pid, 'linked UNR alias signs into existing account');
});

test('Can pre-existing account backfill: Connor Tucker keeps name, gets UNR status & one-time welcome flag across OPEN_SIGNUP flip', () => {
  const store = openStore({ file: ':memory:' });
  const secret = Buffer.from('a'.repeat(64), 'hex');
  const hasher = makeHasher(secret);
  const pid = 'ConnorPid123';
  const eh = hasher.email('connor@unr.edu');
  // Simulate pre-wave-3B UNR account (unr = NULL, no profiles.sqlite row)
  store.q.accInsert.run(pid, eh, 'Connor Tucker', 1000, 1000, 'ip1');
  assert.equal(store.q.accByPid.get(pid).unr, null);

  // Startup 1 (OPEN_SIGNUP=0, unrOnly=true): upgrades unr -> 1 and sets welcome flag once
  const hub1 = { conns: new Map(), log() {}, send() {}, setFeatures() {}, onJoin() { return () => {}; } };
  const chat1 = createChat(hub1, { CHAT_ENABLED: '1', VERIFIED_BADGE: '1', STUDENT_GATE: '1', OPEN_SIGNUP: '0' }, { store, secret });
  const row1 = store.q.accByPid.get(pid);
  assert.equal(row1.name, 'Connor Tucker');
  assert.equal(row1.unr, 1);
  assert.equal(row1.unr_welcome_pending, 1);
  assert.equal(row1.unr_welcome_granted, 1);
  assert.equal(hub1.auth.isUnr(pid), true);
  assert.equal(hub1.auth.redeemUnrWelcome(pid), true);
  assert.equal(hub1.auth.redeemUnrWelcome(pid), false);
  chat1.close();

  // Startup 2 (OPEN_SIGNUP=1 later): keeps unr = 1, verified, and does NOT re-grant welcome flag
  const hub2 = { conns: new Map(), log() {}, send() {}, setFeatures() {}, onJoin() { return () => {}; } };
  const chat2 = createChat(hub2, { CHAT_ENABLED: '1', VERIFIED_BADGE: '1', STUDENT_GATE: '1', OPEN_SIGNUP: '1' }, { store, secret });
  assert.equal(hub2.auth.isUnr(pid), true, 'Connor Tucker stays UNR verified after OPEN_SIGNUP=1');
  assert.equal(hub2.auth.isStudent(pid), true);
  assert.equal(hub2.auth.hasUnrWelcomePending(pid), false, 'welcome flag never re-granted');
  chat2.close();
  store.close();
});

const CORE = fileURLToPath(new URL('../core/testkit.js', import.meta.url));
const CHAT = fileURLToPath(new URL('./index.js', import.meta.url));

test('e2e: pre-existing account saves look edits to profiles, UNR outfit clamped for non-UNR, Visitor nameplate & random look', { timeout: 30000 }, async (t) => {
  const { startServer, client, LOOK } = await import(CORE);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's2-open-e2e-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profiles = openProfileStore({ file: path.join(dir, 'profiles.sqlite') });
  const env = {
    DATA_DIR: dir,
    CHAT_SETTINGS_POLL_MS: '200',
    AMBIENT_WEATHER: '0',
    AUTH_DEV_ECHO: '1',
    ONBOARD_ENABLED: '1',
    ...OPEN_ENV,
  };
  const srv = await startServer(t, { env, onboardEnabled: true, chatEnabled: true, pmEnabled: true }, { chatModule: CHAT, profilesStore: profiles });

  // 1. Visitor connecting with visitor:true gets 'Visitor' and 'Visitor 2', no profile saved, released on disconnect
  const v1 = client(srv, { hello: false });
  const v2 = client(srv, { hello: false });
  await Promise.all([v1.open, v2.open]);
  v1.send({ t: 'hello', v: 1, look: { ...LOOK, style: 'adventurer', hat: 'cap', saddle: 1, outfit: 'unr' }, visitor: true });
  const wv1 = await v1.type('welcome');
  assert.equal(wv1.name, 'Visitor');
  assert.equal(wv1.features.openSignup, true);
  const stV1 = await v1.type('student');
  assert.deepEqual(stV1, { t: 'student', gate: true, student: false });
  const v1Conn = srv.hub.conns.get(wv1.id);
  assert.equal(v1Conn.look.style, 'student', 'server strips Adventurer on hello');
  assert.equal(v1Conn.look.hat, 'none', 'server strips Hat on hello');
  assert.equal(v1Conn.look.saddle, -1, 'server strips Broom scarf on hello');
  assert.equal(v1Conn.look.outfit, undefined, 'server strips UNR outfit for visitor');

  v2.send({ t: 'hello', v: 1, look: LOOK, visitor: true });
  const wv2 = await v2.type('welcome');
  assert.equal(wv2.name, 'Visitor 2');
  await v1.close();
  await new Promise((r) => setTimeout(r, 40));
  const v3 = client(srv, { hello: false });
  await v3.open;
  v3.send({ t: 'hello', v: 1, look: LOOK, visitor: true });
  const wv3 = await v3.type('welcome');
  assert.equal(wv3.name, 'Visitor', 'visitor nameplate released immediately on leave');

  // 2. Non-UNR Gmail student signs up, cannot forge UNR outfit, CAN study, saves look edits without renaming
  const s = client(srv, { hello: false });
  await s.open;
  s.send({ t: 'hello', v: 1, look: LOOK, visitor: true });
  const ws = await s.type('welcome');
  s.send({ t: 'auth_start', email: 'player@gmail.com', ...TERMS });
  const cs = await s.next((f) => f.t === 'auth' && f.state === 'code_sent');
  s.send({ t: 'auth_code', email: 'player@gmail.com', code: cs.code, ...TERMS });
  const signedS = await s.next((f) => f.t === 'auth' && f.state === 'signed_in');
  assert.equal(signedS.isNew, true);
  assert.equal(signedS.account.verified, undefined);
  const stS = await s.next((f) => f.t === 'student' && f.student === true);
  assert.equal(stS.student, true);

  // Forged outfit:'unr' clamped away; edited body & top saved to profiles.sqlite EVEN WITHOUT calling {t:'name'}!
  const editedLook = { ...LOOK, body: 'f08', top: 0xa63a2b, outfit: 'unr', hat: 'cap', style: 'adventurer' };
  s.send({ t: 'look', look: editedLook });
  await new Promise((r) => setTimeout(r, 60));
  const savedS = profiles.get(signedS.account.pid);
  assert.ok(savedS, 'pre-profile signed-in account saves look edit to profiles.sqlite without renaming');
  assert.equal(savedS.look.body, 'f08');
  assert.equal(savedS.look.top, 0xa63a2b);
  assert.equal(savedS.look.outfit, undefined, 'forged UNR outfit clamped by server');
  assert.equal(savedS.look.hat, 'none');
  assert.equal(savedS.look.style, 'student');

  // 3. UNR-verified student CAN equip outfit:'unr', persists across fresh browser reconnect, and broadcasts to others
  const u = client(srv, { hello: false });
  await u.open;
  u.send({ t: 'hello', v: 1, look: LOOK });
  const wu = await u.type('welcome');
  u.send({ t: 'auth_start', email: 'wolf@unr.edu', ...TERMS });
  const cu = await u.next((f) => f.t === 'auth' && f.state === 'code_sent');
  u.send({ t: 'auth_code', email: 'wolf@unr.edu', code: cu.code, ...TERMS });
  const signedU = await u.next((f) => f.t === 'auth' && f.state === 'signed_in');
  assert.equal(signedU.account.verified, true);
  assert.equal(signedU.account.unr, true);
  assert.equal(signedU.account.unrWelcome, true);
  u.send({ t: 'look', look: { ...LOOK, body: 'm12', outfit: 'unr' } });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(profiles.get(signedU.account.pid)?.look.outfit, 'unr');
  assert.equal(profiles.get(signedU.account.pid)?.look.body, 'm12');

  // Fresh browser reconnect restores exact character including UNR outfit
  const uBack = client(srv, { hello: false });
  await uBack.open;
  uBack.send({ t: 'hello', v: 1, look: LOOK, auth: signedU.token });
  const wuBack = await uBack.type('welcome');
  assert.equal(wuBack.profile?.saved, true);
  assert.equal(wuBack.profile?.look.body, 'm12');
  assert.equal(wuBack.profile?.look.outfit, 'unr');
  assert.equal(wuBack.name, signedU.account.name);

  await Promise.all([v2.close(), v3.close(), s.close(), u.close(), uBack.close()]);
});

test('Addendum 2: stranger on another IP cannot lock victim email out; lockout is per (email, IP)', async (t) => {
  const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1' });
  t.after(() => k.close());
  const attacker = k.connect({ ip: '198.51.100.77' });
  const victim = k.connect({ ip: '203.0.113.10' });
  const email = 'target@unr.edu';

  // Attacker submits 10 wrong codes for victim's email from attacker IP
  for (let i = 0; i < 10; i++) {
    k.now.advance(600);
    await k.send(attacker, { t: 'auth_code', ...TERMS, email, code: String(100000 + i) });
  }
  // Attacker IP is locked for this email (both auth_code and auth_start)
  k.now.advance(600);
  await k.send(attacker, { t: 'auth_code', ...TERMS, email, code: '999999' });
  assert.equal(k.lastOf(attacker, 'auth').error, 'locked', 'attacker (email, IP) is locked on auth_code');
  k.now.advance(600);
  await k.send(attacker, { t: 'auth_start', ...TERMS, email });
  assert.equal(k.lastOf(attacker, 'auth').error, 'locked', 'attacker (email, IP) is locked on auth_start');

  // Victim on their own IP is NOT locked: requests a code and signs in cleanly
  await k.send(victim, { t: 'auth_start', ...TERMS, email });
  assert.equal(k.lastOf(victim, 'auth').state, 'code_sent', 'victim IP can still request a code');
  const realCode = k.mailer.last().code;
  k.now.advance(600);
  await k.send(victim, { t: 'auth_code', ...TERMS, email, code: realCode });
  assert.equal(k.lastOf(victim, 'auth').state, 'signed_in', 'victim signs in cleanly despite attacker lockout');
});

test('Addendum 2: distributed failures hitting higher per-email ceiling invalidate active code (force resend) without locking victim', async (t) => {
  const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1', AUTH_MAX_FAILS_EMAIL_H: '10', AUTH_MAX_FAILS_EMAIL_INVALIDATE_H: '25' });
  t.after(() => k.close());
  const email = 'distributed@unr.edu';

  // Distributed strangers across 4 IPs send 24 wrong guesses before victim asks for a code
  for (let ipIdx = 0; ipIdx < 4; ipIdx++) {
    const bot = k.connect({ ip: `198.51.100.${10 + ipIdx}` });
    for (let j = 0; j < 6; j++) {
      k.now.advance(600);
      await k.send(bot, { t: 'auth_code', ...TERMS, email, code: '000001' });
    }
  }
  // Victim requests a fresh code on a clean IP
  const victim = k.connect({ ip: '203.0.113.55' });
  await k.send(victim, { t: 'auth_start', ...TERMS, email });
  assert.equal(k.lastOf(victim, 'auth').state, 'code_sent');
  const firstCode = k.mailer.last().code;

  // One more wrong guess from a 5th IP hits the 25 per-email ceiling -> invalidates active code (forces resend), does NOT lock address
  const bot5 = k.connect({ ip: '198.51.100.99' });
  k.now.advance(600);
  await k.send(bot5, { t: 'auth_code', ...TERMS, email, code: firstCode === '123456' ? '654321' : '123456' });
  assert.equal(k.lastOf(bot5, 'auth').error, 'expired', 'ceiling invalidates active code with expired');

  // Even the previously valid code is now invalidated
  k.now.advance(600);
  await k.send(victim, { t: 'auth_code', ...TERMS, email, code: firstCode });
  assert.equal(k.lastOf(victim, 'auth').error, 'expired', 'old code invalidated by ceiling');

  // After resend cooldown, victim requests a new code (NOT locked!) and signs in cleanly
  k.now.advance(61000);
  await k.send(victim, { t: 'auth_start', ...TERMS, email });
  assert.equal(k.lastOf(victim, 'auth').state, 'code_sent', 'address is NOT locked; resend succeeds');
  const secondCode = k.mailer.last().code;
  k.now.advance(600);
  await k.send(victim, { t: 'auth_code', ...TERMS, email, code: secondCode });
  assert.equal(k.lastOf(victim, 'auth').state, 'signed_in', 'victim signs in with resent code');
});

test('Addendum 2: auth_start never reveals ban status, sends zero mail, matches normal cooldown, and still prevents sign-in', async (t) => {
  const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1', AUTH_DEV_ECHO: '1' });
  t.after(() => k.close());
  const a = k.connect({ ip: '203.0.113.1' });
  const r = await k.signIn(a, 'banned.user@unr.edu');
  k.store.addSanction('ban', r.account.pid, k.now() + 86400000, 'abuse');

  k.now.advance(61000);
  const probe = k.connect({ ip: '198.51.100.200' });
  const sentBefore = k.mailer.sent.length;
  await k.send(probe, { t: 'auth_start', ...TERMS, email: 'banned.user@unr.edu' });
  const res1 = k.lastOf(probe, 'auth');
  assert.equal(res1.state, 'code_sent', 'banned auth_start returns code_sent like a normal send');
  assert.equal(res1.error, undefined);
  assert.equal(res1.code, undefined, 'no dev code echoed for banned address');
  assert.equal(k.mailer.sent.length, sentBefore, 'zero emails sent for banned address');

  // Immediate retry hits identical resend cooldown (no timing/cooldown ban oracle)
  await k.send(probe, { t: 'auth_start', ...TERMS, email: 'banned.user@unr.edu' });
  assert.equal(k.lastOf(probe, 'auth').error, 'cooldown', 'identical cooldown behavior hides ban');

  // Submitting any code cannot sign in
  k.now.advance(600);
  await k.send(probe, { t: 'auth_code', ...TERMS, email: 'banned.user@unr.edu', code: '123456' });
  assert.equal(k.lastOf(probe, 'auth').state, 'error');
  assert.equal(probe.meta?.s2?.account || null, null);
});

test('Review hardening: unr_verify_start is indistinguishable across unregistered, live-in-use, and banned UNR addresses', async (t) => {
  const k = setup({ ...OPEN_ENV, AUTH_DEV_ECHO: '0' });
  t.after(() => k.close());
  const liveOwner = k.connect({ ip: '10.1.0.1' });
  const bannedOwner = k.connect({ ip: '10.1.0.2' });
  const prober = k.connect({ ip: '10.1.0.3' });
  k.hub.conns.set(liveOwner.id, liveOwner);
  k.hub.conns.set(bannedOwner.id, bannedOwner);
  k.hub.conns.set(prober.id, prober);

  await k.signIn(liveOwner, 'live.student@unr.edu');
  const rb = await k.signIn(bannedOwner, 'banned.student@unr.edu');
  k.store.addSanction('ban', rb.account.pid, k.now() + 86400000, 'abuse');
  await k.signIn(prober, 'prober@gmail.com');

  k.now.advance(61000);
  const mailsBeforeBanned = k.mailer.sent.length;
  await k.send(prober, { t: 'unr_verify_start', email: 'banned.student@unr.edu' });
  const rBanned = k.lastOf(prober, 'unr_verify');
  assert.equal(k.mailer.sent.length, mailsBeforeBanned, 'banned UNR address sends 0 emails');

  await k.send(prober, { t: 'unr_verify_start', email: 'live.student@unr.edu' });
  const rLive = k.lastOf(prober, 'unr_verify');

  await k.send(prober, { t: 'unr_verify_start', email: 'nobody.yet@unr.edu' });
  const rNone = k.lastOf(prober, 'unr_verify');

  assert.deepEqual(rBanned, { t: 'unr_verify', state: 'code_sent' });
  assert.deepEqual(rLive, { t: 'unr_verify', state: 'code_sent' });
  assert.deepEqual(rNone, { t: 'unr_verify', state: 'code_sent' });

  // All three trigger identical resend cooldown on immediate retry
  for (const addr of ['banned.student@unr.edu', 'live.student@unr.edu', 'nobody.yet@unr.edu']) {
    k.take(prober);
    await k.send(prober, { t: 'unr_verify_start', email: addr });
    assert.equal(k.lastOf(prober, 'unr_verify').error, 'cooldown', `cooldown matches for ${addr}`);
  }
});

test('Review hardening: one UNR Wolf Bucks welcome perk per UNR address even across delete + re-signup, and direct OPEN_SIGNUP=1 backfill works', async (t) => {
  const k = setup(OPEN_ENV);
  t.after(() => k.close());
  const a = k.connect({ ip: '10.2.0.1' });
  k.hub.conns.set(a.id, a);
  const r1 = await k.signIn(a, 'once@unr.edu');
  assert.equal(k.hub.auth.hasUnrWelcomePending(r1.account.pid), true);
  assert.equal(k.hub.auth.redeemUnrWelcome(r1.account.pid), true);

  // Delete account cleanly, then sign up fresh with the same @unr.edu address (or @nevada.unr.edu alias)
  await k.send(a, { t: 'account_delete', confirm: 'delete' });
  k.now.advance(61000);
  const b = k.connect({ ip: '10.2.0.2' });
  k.hub.conns.set(b.id, b);
  const r2 = await k.signIn(b, 'once@nevada.unr.edu');
  assert.notEqual(r2.account.pid, r1.account.pid, 'fresh account created after deletion');
  assert.equal(k.hub.auth.isUnr(b), true, 'UNR badge & outfit still work');
  assert.equal(k.hub.auth.hasUnrWelcomePending(r2.account.pid), false, 'welcome perk is NOT granted a second time for same UNR address');
  assert.equal(k.hub.auth.redeemUnrWelcome(r2.account.pid), false);

  // Direct boot with OPEN_SIGNUP=1 (with default UNR-only AUTH_ALLOWED_DOMAINS) still backfills legacy NULL unr rows
  const store2 = openStore({ file: ':memory:' });
  const secret = Buffer.from('b'.repeat(64), 'hex');
  const hasher = makeHasher(secret);
  store2.q.accInsert.run('LegacyDirect1', hasher.email('legacy@unr.edu'), 'Legacy Student', 1000, 1000, 'ip1');
  const hub2 = { conns: new Map(), log() {}, send() {}, setFeatures() {}, onJoin() { return () => {}; } };
  const chat2 = createChat(hub2, { CHAT_ENABLED: '1', VERIFIED_BADGE: '1', STUDENT_GATE: '1', OPEN_SIGNUP: '1' }, { store: store2, secret });
  try {
    assert.equal(hub2.auth.isUnr('LegacyDirect1'), true, 'legacy NULL unr row upgraded even on direct OPEN_SIGNUP=1 boot');
    assert.equal(hub2.auth.hasUnrWelcomePending('LegacyDirect1'), true);
  } finally {
    chat2.close();
    store2.close();
  }
});

test('Review hardening: Visitor name is reserved, visitor sockets cannot rename, and ONBOARD_ENABLED=0 still strips unearned UNR outfit', async (t) => {
  assert.equal(validateCustomName('Visitor').ok, false, 'signed-in players cannot impersonate Visitor');
  assert.equal(validateCustomName('visitor 2').ok, false, 'case-insensitive Visitor reservation');

  // Start a real hub with ONBOARD_ENABLED=0 and verify unearned outfit:'unr' is still stripped on hello & look
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unr-outfit-off-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const srv = await startServer(t, { onboardEnabled: false, env: { DATA_DIR: dir } });
  const openWs = (url) => new Promise((res, rej) => {
    const ws = new WebSocket(url);
    const msgs = [];
    ws.on('message', (d, isBin) => { if (!isBin) msgs.push(JSON.parse(d.toString())); });
    ws.once('open', () => res({ ws, msgs }));
    ws.once('error', rej);
  });
  const baseLook = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none', outfit: 'unr' };
  const c1 = await openWs(srv.url);
  const c2 = await openWs(srv.url);
  t.after(() => { c1.ws.close(); c2.ws.close(); });
  c1.ws.send(JSON.stringify({ t: 'hello', v: 1, look: baseLook }));
  c2.ws.send(JSON.stringify({ t: 'hello', v: 1, look: { ...baseLook, outfit: undefined } }));
  await new Promise((r) => setTimeout(r, 150));
  c1.ws.send(JSON.stringify({ t: 's', p: [0, 0, 0, 0, 0, 4], seq: 1 }));
  c2.ws.send(JSON.stringify({ t: 's', p: [1, 0, 0, 0, 0, 4], seq: 1 }));
  await new Promise((r) => setTimeout(r, 250));
  const j1 = c2.msgs.find((m) => m.t === 'join');
  assert.ok(j1, 'peer saw c1 join');
  assert.equal(j1.look.outfit, undefined, 'unearned outfit:unr stripped even when ONBOARD_ENABLED=0');

  // Visitor socket with ONBOARD_ENABLED=1 cannot forge a custom name via { t: 'name' }
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'unr-vis-name-'));
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true }));
  const srv2 = await startServer(t, { onboardEnabled: true, env: { DATA_DIR: dir2 } });
  const v = await openWs(srv2.url);
  t.after(() => v.ws.close());
  v.ws.send(JSON.stringify({ t: 'hello', v: 1, look: baseLook, visitor: true }));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(v.msgs.find((m) => m.t === 'welcome')?.name, 'Visitor');
  v.ws.send(JSON.stringify({ t: 'name', name: 'Fake Student' }));
  await new Promise((r) => setTimeout(r, 150));
  const nameReply = v.msgs.find((m) => m.t === 'name');
  assert.equal(nameReply?.ok, false);
  assert.equal(nameReply?.code, 'auth_required', 'visitor sockets cannot rename themselves');
});
