// Server single-session enforcement (Metin2-style newest-wins) over real WebSockets:
// - hello.auth takeover sends {t:'session_replaced'} + close 4001 to older socket, zero presence ghost, clean name
// - mid-session auth_code takeover replaces older live socket identically
// - same-tab reconnect (matching tabId) retires half-open socket quietly (1000, NO session_replaced) and keeps name
// - chat, PM, hunt, and year all see at most one live session per account
// - visitors on separate browsers/devices stay allowed simultaneously
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, client, sleep, until, LOOK } from '../core/testkit.js';
import { attachYear } from '../year/index.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const CHAT = fileURLToPath(new URL('./index.js', import.meta.url));
const HUNT = fileURLToPath(new URL('../hunt/index.js', import.meta.url));
const TERMS = { terms: TERMS_VERSION, age: true };

async function bootFull(t, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'single-session-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fullEnv = {
    DATA_DIR: dir,
    CHAT_ENABLED: '1',
    PM_ENABLED: '1',
    AUTH_DEV_ECHO: '1',
    OPEN_SIGNUP: '1',
    ONBOARD_ENABLED: '1',
    YEAR_ENABLED: '1',
    AMBIENT_WEATHER: '0',
    ...env,
  };
  const srv = await startServer(
    t,
    { env: fullEnv, chatEnabled: true, pmEnabled: true, onboardEnabled: fullEnv.ONBOARD_ENABLED === '1' },
    { chatModule: CHAT, huntModule: HUNT },
  );
  const year = attachYear(srv.hub, fullEnv);
  t.after(() => year.close());
  const connect = async (extra = {}) => {
    const c = client(srv, { hello: false });
    await c.open;
    c.send({ t: 'hello', v: 1, look: LOOK, ...extra });
    c.w = await c.type('welcome');
    return c;
  };
  const signIn = async (c, email) => {
    c.send({ t: 'auth_start', ...TERMS, email });
    const st = await c.next((f) => f.t === 'auth' && f.state === 'code_sent');
    c.send({ t: 'auth_code', ...TERMS, email, code: st.code });
    return c.next((f) => f.t === 'auth' && f.state === 'signed_in');
  };
  return { srv, year, connect, signIn };
}

test('single-session (hello.auth): newer tab sends session_replaced + 4001 to older tab, clears presence ghost, keeps clean name', async (t) => {
  const { srv, connect, signIn } = await bootFull(t);
  const obs = await connect({ tabId: 'obs-tab' });
  const tab1 = await connect({ tabId: 'tab-1' });
  const auth1 = await signIn(tab1, 'alex.single@gmail.com');
  const pid = auth1.account.pid;
  const baseName = auth1.account.name;
  tab1.send({ t: 's', p: [0, 0, 0, 0, 0, 4], seq: 1 });
  obs.send({ t: 's', p: [1, 0, 0, 0, 0, 4], seq: 1 });
  await obs.next((f) => f.t === 'join' && f.id === tab1.w.id, 3000);

  // Second tab/device opens with the same account token and a different tabId
  const tab2 = await connect({ auth: auth1.token, tabId: 'tab-2' });
  const auth2 = await tab2.next((f) => f.t === 'auth' && f.state === 'signed_in', 3000);
  assert.equal(auth2.account.pid, pid);

  // Older tab receives session_replaced and closes with 4001
  assert.deepEqual(await tab1.next((f) => f.t === 'session_replaced', 3000), { t: 'session_replaced' });
  assert.equal(await tab1.closedP, 4001);

  // Observer immediately sees leave for tab1 and presence holds only 1 connection for this account (zero ghost)
  await obs.next((f) => f.t === 'leave' && f.id === tab1.w.id, 3000);
  const liveForPid = [...srv.hub.conns.values()].filter((c) => c.account?.pid === pid);
  assert.equal(liveForPid.length, 1, 'exactly one live presence connection for the account');
  assert.equal(liveForPid[0].id, tab2.w.id);
  assert.equal(liveForPid[0].name, baseName, 'new session receives clean unsuffixed display name');

  // Observer sees tab2 join once it sends state
  tab2.send({ t: 's', p: [2, 0, 0, 0, 0, 4], seq: 1 });
  const join2 = await obs.next((f) => f.t === 'join' && f.id === tab2.w.id, 3000);
  assert.equal(join2.name, baseName);

  await tab2.close();
  await obs.close();
});

test('single-session (mid-session auth_code): signing into an account already open elsewhere replaces the older socket cleanly', async (t) => {
  const { srv, connect, signIn } = await bootFull(t);
  const obs = await connect({ tabId: 'obs-mid' });
  const dev1 = await connect({ tabId: 'desktop-tab' });
  const a1 = await signIn(dev1, 'mid.session@gmail.com');
  const pid = a1.account.pid;
  dev1.send({ t: 's', p: [0, 0, 0, 0, 0, 4], seq: 1 });
  obs.send({ t: 's', p: [2, 0, 0, 0, 0, 4], seq: 1 });
  await obs.next((f) => f.t === 'join' && f.id === dev1.w.id, 3000);

  // Second device starts as a guest/visitor, then signs into the same email via 6-digit code
  const dev2 = await connect({ tabId: 'phone-tab', visitor: true });
  dev2.send({ t: 's', p: [3, 0, 0, 0, 0, 4], seq: 1 });
  const a2 = await signIn(dev2, 'mid.session@gmail.com');
  assert.equal(a2.account.pid, pid);

  // First device gets session_replaced + 4001 and leaves presence immediately
  assert.deepEqual(await dev1.next((f) => f.t === 'session_replaced', 3000), { t: 'session_replaced' });
  assert.equal(await dev1.closedP, 4001);
  await obs.next((f) => f.t === 'leave' && f.id === dev1.w.id, 3000);

  const liveForPid = [...srv.hub.conns.values()].filter((c) => c.account?.pid === pid);
  assert.equal(liveForPid.length, 1);
  assert.equal(liveForPid[0].id, dev2.w.id);

  await dev2.close();
  await obs.close();
});

test('same-tab reconnect (matching tabId) does NOT emit session_replaced even while old socket is still half-open, and preserves name', async (t) => {
  const { srv, connect, signIn } = await bootFull(t);
  const s1 = await connect({ tabId: 'same-tab-abc' });
  const a1 = await signIn(s1, 'reconnect.same@gmail.com');
  const pid = a1.account.pid;
  const origName = srv.hub.conns.get(s1.w.id).name;

  // Simulate half-open drop: same tab opens a new socket with identical tabId + resume + auth before s1 closes
  const s2 = await connect({ auth: a1.token, resume: s1.w.resume, tabId: 'same-tab-abc' });
  const a2 = await s2.next((f) => f.t === 'auth' && f.state === 'signed_in', 3000);
  assert.equal(a2.account.pid, pid);
  const code = await s1.closedP;
  assert.equal(code, 1000, 'stale half-open socket closes quietly with 1000');
  assert.equal(s1.frames.some((f) => f.t === 'session_replaced'), false, 'same-tab reconnect must NEVER send session_replaced');
  assert.equal(srv.hub.conns.get(s2.w.id).name, origName, 'same-tab reconnect preserves display name');
  assert.equal([...srv.hub.conns.values()].filter((c) => c.account?.pid === pid).length, 1);

  // Normal drop followed by same-tab reconnect also succeeds cleanly with no kick
  await s2.close();
  await until(() => !srv.hub.conns.has(s2.w.id), 's2 retired');
  const s3 = await connect({ auth: a1.token, resume: s2.w.resume, tabId: 'same-tab-abc' });
  const a3 = await s3.next((f) => f.t === 'auth' && f.state === 'signed_in', 3000);
  assert.equal(a3.account.pid, pid);
  assert.equal(s3.frames.some((f) => f.t === 'session_replaced'), false);
  assert.equal(srv.hub.conns.get(s3.w.id).name, origName);

  await s3.close();
});

test('subsystems (chat, PM, hunt, year) see strictly one live session per account after replacement', async (t) => {
  const { srv, year, connect, signIn } = await bootFull(t);
  const friend = await connect({ tabId: 'friend-tab' });
  await signIn(friend, 'friend.one@unr.edu');

  const s1 = await connect({ tabId: 'acct-tab-1' });
  const a1 = await signIn(s1, 'multi.sub@gmail.com');
  const pid = a1.account.pid;
  s1.send({ t: 's', p: [0, 0, 0, 0, 0, 4], seq: 1 });
  await until(() => year.holderOf(s1.w.id), 'year attached s1');
  assert.equal(srv.hub.hunt._internals.holders.get(`a:${pid}`).conns.size, 1);

  // Tab 2 replaces Tab 1
  const s2 = await connect({ auth: a1.token, tabId: 'acct-tab-2' });
  await s2.next((f) => f.t === 'auth' && f.state === 'signed_in', 3000);
  assert.deepEqual(await s1.next((f) => f.t === 'session_replaced', 3000), { t: 'session_replaced' });
  assert.equal(await s1.closedP, 4001);

  // Year detached s1 synchronously via hub.onLeave and attached s2
  assert.equal(year.holderOf(s1.w.id), null, 'year detached replaced socket');
  assert.ok(year.holderOf(s2.w.id), 'year attached new socket');

  // Hunt holds strictly one live connection for the account
  const huntHolder = srv.hub.hunt._internals.holders.get(`a:${pid}`);
  assert.equal(huntHolder.conns.size, 1, 'hunt sees strictly one session');
  assert.ok(huntHolder.conns.has(srv.hub.conns.get(s2.w.id)));

  // Chat & PM deliver ONLY to s2
  const s1FramesBefore = s1.frames.length;
  friend.send({ t: 'pm', to: pid, text: 'hello single session' });
  const pm = await s2.next((f) => f.t === 'pm' && f.text === 'hello single session', 3000);
  assert.equal(pm.text, 'hello single session');
  await sleep(60);
  assert.equal(s1.frames.length, s1FramesBefore, 'replaced socket receives no PM frames');

  // Campus chat from s2 relays cleanly to friend (and never to s1)
  s2.send({ t: 'chat', ch: 'campus', text: 'campus check' });
  const ch = await friend.next((f) => f.t === 'chat' && f.text === 'campus check', 3000);
  assert.equal(ch.text, 'campus check');
  assert.equal(s1.frames.length, s1FramesBefore);

  await s2.close();
  await friend.close();
});

test('visitors from separate browsers/devices stay allowed simultaneously on the server', async (t) => {
  const { srv, connect } = await bootFull(t);
  const v1 = await connect({ tabId: 'visitor-browser-a', visitor: true });
  const v2 = await connect({ tabId: 'visitor-browser-b', visitor: true });
  v1.send({ t: 's', p: [0, 0, 0, 0, 0, 4], seq: 1 });
  v2.send({ t: 's', p: [4, 0, 0, 0, 0, 4], seq: 1 });
  await v1.next((f) => f.t === 'join' && f.id === v2.w.id, 3000);
  await v2.next((f) => f.t === 'join' && f.id === v1.w.id, 3000);
  assert.equal(v1.closed, null);
  assert.equal(v2.closed, null);
  assert.equal(v1.frames.some((f) => f.t === 'session_replaced'), false);
  assert.equal(v2.frames.some((f) => f.t === 'session_replaced'), false);
  assert.equal(srv.hub.conns.size, 2);
  await v1.close();
  await v2.close();
});
