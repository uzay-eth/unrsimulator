// "UNR verified" badge (wave 3B CHATON): the server decides, frames carry only verified:true, never the address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './testkit.js';
import { studentPolicy, isUnrRow, createBadger, UNR_DOMAINS } from './verified.js';
import { chatConfig } from './config.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const ON = { CHAT_ENABLED: '1', PM_ENABLED: '1', VERIFIED_BADGE: '1' };
const noAddress = (frames) => {
  const s = JSON.stringify(frames);
  assert.ok(!/@|unr\.edu/i.test(s), 'no address or domain in any frame: ' + s.slice(0, 300));
};

test('policy: badge and gate off by default, each on by its own switch; unrOnly from the sign-in domains', () => {
  assert.deepEqual(UNR_DOMAINS, ['unr.edu', 'nevada.unr.edu']);
  assert.deepEqual(studentPolicy(chatConfig({})), { unrOnly: true, badge: false, gate: false });
  assert.deepEqual(studentPolicy(chatConfig({ VERIFIED_BADGE: '1' })), { unrOnly: true, badge: true, gate: false });
  assert.deepEqual(studentPolicy(chatConfig({ STUDENT_GATE: '1' })), { unrOnly: true, badge: false, gate: true });
  assert.equal(studentPolicy(chatConfig({ AUTH_ALLOWED_DOMAINS: 'unr.edu' })).unrOnly, true);
  assert.equal(studentPolicy(chatConfig({ AUTH_ALLOWED_DOMAINS: 'unr.edu,gmail.com' })).unrOnly, false);
  assert.equal(studentPolicy(chatConfig({ VERIFIED_BADGE: '0', STUDENT_GATE: '0' })).badge, false);
  assert.equal(studentPolicy({ allowedDomains: [] }).unrOnly, false);
});

test('isUnrRow: a live account that signed in with a UNR address; old rows (unr NULL) only under UNR-only domains', () => {
  const unrOnly = { unrOnly: true }, mixed = { unrOnly: false };
  assert.equal(isUnrRow({ pid: 'p', unr: 1 }, mixed), true);
  assert.equal(isUnrRow({ pid: 'p', unr: 0 }, unrOnly), false);
  assert.equal(isUnrRow({ pid: 'p', unr: null }, unrOnly), true);
  assert.equal(isUnrRow({ pid: 'p', unr: null }, mixed), false, 'fail closed: another domain could have made it');
  assert.equal(isUnrRow({ pid: 'p', unr: 1, deleted: 123 }, unrOnly), false, 'a deletion mark is nobody');
  assert.equal(isUnrRow(null, unrOnly), false);
  assert.equal(isUnrRow(undefined, unrOnly), false);
});

test('badger: decorates real speakers only, copies (never mutates), decorates a shared frame once', () => {
  let calls = 0;
  const badge = createBadger((pid) => { calls++; return pid === 'acct00000001'; });
  const line = { t: 'chat', ch: 'campus', id: 1, from: { id: 3, pid: 'acct00000001', name: 'Quiet Heron 42' }, text: 'hi', ts: 1 };
  const a = badge(line), b = badge(line);
  assert.equal(a, b); assert.equal(calls, 1);
  assert.equal(a.from.verified, true); assert.equal(line.from.verified, undefined);
  const bot = { t: 'chat', ch: 'campus', id: 2, from: { id: 9, pid: 'botpid000001', name: 'Amber Fox 12' }, text: 'yo', ts: 2 };
  assert.equal(badge(bot), bot);
  const pm = { t: 'pm', id: 3, from: { pid: 'acct00000001', name: 'x' }, to: { pid: 'gone00000001', name: 'y' }, text: 'p', ts: 3 };
  assert.equal(badge(pm).from.verified, true); assert.equal(badge(pm).to.verified, undefined);
  const hist = { t: 'history', ch: 'campus', items: [line, bot] };
  const h = badge(hist);
  assert.equal(h.items[0].from.verified, true); assert.equal(h.items[1], bot);
  const auth = { t: 'auth', state: 'signed_in', account: { pid: 'acct00000001', name: 'x' } };
  assert.equal(badge(auth).account.verified, true); assert.equal(auth.account.verified, undefined);
  const out = { t: 'auth', state: 'signed_out' };
  assert.equal(badge(out), out);
  const other = { t: 'join', id: 1 };
  assert.equal(badge(other), other);
});

test('chat module, switch off (default): no verified field anywhere', async (t) => {
  const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1' });
  t.after(() => k.close());
  const a = k.connect(), b = k.connect();
  await k.signIn(a); await k.signIn(b);
  assert.equal(k.chat.verifiedFor(a), false);
  await k.send(a, { t: 'chat', ch: 'campus', text: 'hello there' });
  const l = k.lastOf(b, 'chat');
  assert.equal(l.text, 'hello there');
  assert.ok(!JSON.stringify([...a.inbox, ...b.inbox]).includes('verified'));
});

test('chat module, switch on: own account, chat line, pm and history carry verified; guests and ambient do not', async (t) => {
  const k = setup(ON);
  t.after(() => k.close());
  const a = k.connect(), b = k.connect(), g = k.connect();
  k.hub.conns.set(a.id, a); k.hub.conns.set(b.id, b); k.hub.conns.set(g.id, g);
  // the sign-in answer: the own account is verified (for the Character page)
  await k.send(a, { t: 'auth_start', email: 'chaton.a@unr.edu', terms: TERMS_VERSION, age: true });
  await k.send(a, { t: 'auth_code', email: 'chaton.a@unr.edu', code: k.mailer.last().code, terms: TERMS_VERSION, age: true });
  const signed = k.lastOf(a, 'auth');
  assert.equal(signed.state, 'signed_in'); assert.equal(signed.account.verified, true);
  noAddress(a.inbox.filter((f) => f.t === 'auth' && f.state === 'signed_in'));
  k.now.advance(5000); a.inbox.length = 0;
  const rb = await k.signIn(b, 'chaton.b@nevada.unr.edu');
  assert.equal(k.chat.verifiedFor(a), true);
  assert.equal(k.chat.verifiedFor(g), false, 'a guest is never verified');
  // campus line: the speaker is verified for every receiver
  await k.send(a, { t: 'chat', ch: 'campus', text: 'badge test line' });
  const seen = k.lastOf(b, 'chat');
  assert.equal(seen.from.verified, true);
  assert.equal(k.lastOf(a, 'chat').from.verified, true);
  noAddress([seen]);
  // a private message: both ends are accounts
  await k.send(a, { t: 'pm', to: rb.account.pid, text: 'a private one' });
  const pm = k.lastOf(b, 'pm');
  assert.equal(pm.from.verified, true); assert.equal(pm.to.verified, true);
  // history after a reload
  b.inbox.length = 0;
  await k.send(b, { t: 'history', ch: 'campus' });
  const hist = k.lastOf(b, 'history');
  assert.ok(hist.items.length >= 1);
  assert.ok(hist.items.every((it) => it.from.verified === true));
  // an ambient line (a simulated person): never verified
  const bot = { id: 900, pid: 'botpid000001', name: 'Amber Fox 12', pos: { x: 0, y: 0, z: 0 } };
  k.chat.attachAmbient({ sim: { isAmbient: (id) => id === 900, get: () => bot, byPid: () => null } });
  const n = k.chat.ambientLine(bot, 'campus', 'Nice day on the Quad');
  assert.ok(n >= 1);
  const amb = k.lastOf(b, 'chat');
  assert.equal(amb.text, 'Nice day on the Quad'); assert.equal(amb.from.verified, undefined);
  assert.equal(k.lastOf(g, 'chat').from.verified, undefined);
});

test('chat module, switch on: after sign-out and after account delete the player is no longer verified', async (t) => {
  const k = setup(ON);
  t.after(() => k.close());
  const a = k.connect(), b = k.connect();
  k.hub.conns.set(a.id, a); k.hub.conns.set(b.id, b);
  const refreshed = [];
  k.hub.refreshPresence = (c) => refreshed.push(c.id);
  await k.signIn(a); await k.signIn(b);
  assert.equal(k.chat.verifiedFor(a), true);
  await k.send(a, { t: 'auth_logout' });
  assert.equal(k.chat.verifiedFor(a), false);
  assert.ok(refreshed.includes(a.id), 'others are told (join is sent again)');
  await k.signIn(a);
  assert.equal(k.chat.verifiedFor(a), true);
  await k.send(a, { t: 'chat', ch: 'campus', text: 'before delete' });
  await k.send(a, { t: 'account_delete', confirm: 'delete' });
  assert.equal(k.chat.verifiedFor(a), false);
  b.inbox.length = 0;
  await k.send(b, { t: 'history', ch: 'campus' });
  assert.ok(!k.lastOf(b, 'history').items.some((it) => it.text === 'before delete'));
});

test('chat module: with another domain allowed, only the UNR sign-in is verified; an old account (unr NULL) is not', async (t) => {
  const k = setup({ ...ON, AUTH_ALLOWED_DOMAINS: 'unr.edu,example.org' });
  t.after(() => k.close());
  const a = k.connect(), b = k.connect();
  k.hub.conns.set(a.id, a); k.hub.conns.set(b.id, b);
  const ra = await k.signIn(a, 'someone@example.org'); const rb = await k.signIn(b);
  assert.equal(k.chat.verifiedFor(a), false); assert.equal(k.chat.verifiedFor(b), true);
  await k.send(a, { t: 'chat', ch: 'campus', text: 'no badge for the other domain' });
  assert.equal(k.lastOf(b, 'chat').from.verified, undefined);
  await k.send(b, { t: 'chat', ch: 'campus', text: 'badge for the UNR one' });
  assert.equal(k.lastOf(a, 'chat').from.verified, true);
  noAddress([...a.inbox, ...b.inbox]);
  // an account from before the unr column, under a mixed list: fail closed
  k.store.db.prepare('UPDATE accounts SET unr = NULL WHERE pid = ?').run(rb.account.pid);
  assert.equal(k.hub.auth.isStudent(rb.account.pid), false);
  assert.equal(k.hub.auth.isStudent(ra.account.pid), false);
});

// over real sockets with the real hub: the join frame (name plate, person menu) carries verified, and loses it again
const CORE = fileURLToPath(new URL('../core/testkit.js', import.meta.url));
const CHAT = fileURLToPath(new URL('./index.js', import.meta.url));
test('e2e: join frame carries verified for a signed-in player, not for a guest, and drops it on sign-out', { timeout: 30000 }, async (t) => {
  const { startServer, client } = await import(CORE);
  const dir = mkdtempSync(join(tmpdir(), 's2-verified-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { DATA_DIR: dir, CHAT_SETTINGS_POLL_MS: '200', AMBIENT_WEATHER: '0', ...ON, AUTH_DEV_ECHO: '1' };
  const srv = await startServer(t, { env, chatEnabled: true, pmEnabled: true }, { chatModule: CHAT });
  const a = client(srv), b = client(srv);
  const wa = await a.welcome, wb = await b.welcome;
  const st = (x) => ({ t: 's', p: [x, 0, 507, 0, 3, 4], seq: 1 });
  a.send(st(140)); b.send(st(150));
  const j0 = await a.next((f) => f.t === 'join' && f.id === wb.id);
  assert.equal(j0.verified, undefined, 'a guest has no badge');
  const T = { terms: TERMS_VERSION, age: true };
  b.send({ t: 'auth_start', ...T, email: 'chaton.e2e@unr.edu' });
  const cs = await b.next((f) => f.t === 'auth' && f.state === 'code_sent');
  b.send({ t: 'auth_code', ...T, email: 'chaton.e2e@unr.edu', code: cs.code });
  const signed = await b.next((f) => f.t === 'auth' && f.state === 'signed_in');
  assert.equal(signed.account.verified, true);
  const j1 = await a.next((f) => f.t === 'join' && f.id === wb.id && f.verified === true);
  assert.ok(!JSON.stringify(j1).includes('@'));
  const n = a.frames.length;
  b.send({ t: 'auth_logout' });
  await a.next((f) => f.t === 'join' && f.id === wb.id && a.frames.indexOf(f) >= n && f.verified === undefined);
  // signed in again on the same socket: same account, same name (the rename changes nothing), the badge comes back
  const n2 = a.frames.length;
  b.send({ t: 'auth_start', ...T, email: 'chaton.e2e@unr.edu' });
  await b.next((f) => f.t === 'auth' && f.state === 'code_sent' && b.frames.indexOf(f) > b.frames.indexOf(signed));
  const cs2 = b.frames.filter((f) => f.t === 'auth' && f.state === 'code_sent').at(-1);
  b.send({ t: 'auth_code', ...T, email: 'chaton.e2e@unr.edu', code: cs2.code });
  await b.next((f) => f.t === 'auth' && f.state === 'signed_in' && f !== signed);
  const j2 = await a.next((f) => f.t === 'join' && f.id === wb.id && a.frames.indexOf(f) >= n2 && f.verified === true);
  assert.equal(j2.name, j1.name, 'same name: only the badge changed');
  assert.equal(wa.features.chat, true);
  await a.close(); await b.close();
});
