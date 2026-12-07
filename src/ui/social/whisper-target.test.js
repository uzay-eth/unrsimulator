// Exercise the wire contract with the real presence hub, chat handlers and in-memory SQLite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createChat } from '../../../server/chat/index.js';
import { openStore } from '../../../server/chat/store.js';
import { fakeClock, capturingMailer, tick } from '../../../server/chat/testkit.js';
import { createHub } from '../../../server/core/hub.js';
import { testConfig, LOOK, FakeWS } from '../../../server/core/testkit.js';
import { TERMS_VERSION } from '../../../shared/chat-terms.js';

function campus(t, env = { CHAT_ENABLED: '1', PM_ENABLED: '1' }, config = {}) {
  const now = fakeClock(), store = openStore({ file: ':memory:', now, env: {} });
  const hub = createHub(testConfig(), { now }), mailer = capturingMailer();
  const chat = createChat(hub, env, { now, store, mailer, secret: randomBytes(32), cfg: config });
  hub.attachChat(chat);
  t.after(async () => { await hub.close(); store.close(); });
  let nextIp = 1;
  async function player(hello = { showWhisperTargets: true }) {
    const ws = new FakeWS();
    const conn = hub.accept(ws, { ip: '192.0.2.' + nextIp++, origin: 'http://127.0.0.1:5173' });
    const send = msg => ws.emit('message', Buffer.from(JSON.stringify(msg)), false);
    send({ t: 'hello', v: 1, look: LOOK, ...hello }); await tick();
    send({ t: 's', p: [0, 0, 0, 0, 0, 4], seq: 1 });
    return { ws, id: conn.id, send, last: type => ws.json().findLast(m => m.t === type),
      joined: id => ws.json().findLast(m => m.t === 'join' && m.id === id) };
  }
  async function signIn(p) {
    const email = 'student' + p.id + '@unr.edu';
    p.send({ t: 'auth_start', email, terms: TERMS_VERSION, age: true }); await tick();
    assert.equal(p.last('auth')?.state, 'code_sent');
    p.send({ t: 'auth_code', email, code: mailer.last().code, terms: TERMS_VERSION, age: true });
    assert.equal(p.last('auth')?.state, 'signed_in');
    now.advance(5000);
    return p.last('auth');
  }
  return { hub, now, store, chat, player, signIn };
}

const validWhisperTarget = value => typeof value === 'string' && /^w_[A-Za-z0-9_-]{24}$/.test(value);
const bareJoin = ['id', 'level', 'look', 'name', 't'];
const markedJoin = [...bareJoin, 'whisperTarget'];
const pm = (p, address, text) => p.send({ t: 'pm', whisperTarget: address, text });
function refused(player, message, code) {
  const offset = player.ws.sent.length;
  player.send(message);
  const replies = player.ws.sent.slice(offset).filter(frame => typeof frame === 'string').map(frame => JSON.parse(frame));
  assert.deepEqual(replies, [{ t: 'err', ref: message.t, code }]);
}
const refusedPm = (p, address, text, code) => refused(p, { t: 'pm', whisperTarget: address, text }, code);

test('presence adds exactly one opaque address for a consenting account, never for guests, bots or legacy viewers', async t => {
  const { hub, player, signIn } = campus(t);
  const viewer = await player(), legacy = await player({});
  const claimed = 'w_' + 'a'.repeat(24);
  const guest = await player({ showWhisperTargets: true, whisperTarget: claimed, look: { ...LOOK, whisperTarget: claimed } });
  const bot = hub.addAmbient({ look: { ...LOOK, whisperTarget: claimed } });
  const recipient = await player();
  hub.tickOnce();
  for (const id of [guest.id, bot.id, recipient.id]) {
    const join = viewer.joined(id);
    assert.deepEqual(Object.keys(join).sort(), bareJoin);
    assert.ok(!Object.hasOwn(join.look, 'whisperTarget'));
  }
  const { account } = await signIn(recipient);
  assert.deepEqual(Object.keys(viewer.joined(recipient.id)).sort(), bareJoin);
  await signIn(viewer);
  const published = viewer.joined(recipient.id);
  assert.deepEqual(Object.keys(published).sort(), markedJoin);
  assert.ok(validWhisperTarget(published.whisperTarget));
  assert.ok(!JSON.stringify(published).includes(account.pid));
  assert.ok(!JSON.stringify(published).includes('@'));
  assert.deepEqual(Object.keys(legacy.joined(recipient.id)).sort(), bareJoin);
  guest.send({ t: 'look', look: { ...LOOK, top: 1, whisperTarget: published.whisperTarget }, whisperTarget: published.whisperTarget });
  assert.ok(hub.ambientLook(bot, { ...LOOK, top: 2, whisperTarget: published.whisperTarget }));
  for (const id of [guest.id, bot.id]) assert.deepEqual(Object.keys(viewer.joined(id)).sort(), bareJoin);
  const late = await player(); hub.tickOnce();
  assert.deepEqual(Object.keys(late.joined(recipient.id)).sort(), bareJoin);
  await signIn(late);
  assert.ok(validWhisperTarget(late.joined(recipient.id).whisperTarget));
  assert.notEqual(late.joined(recipient.id).whisperTarget, published.whisperTarget);
});

test('silent first contact uses the existing sign-in, block, refusal and account rate gates', async t => {
  const { hub, player, signIn, now } = campus(t, undefined, { rateBurst: 1, ratePerS: 1 });
  const sender = await player(), receiver = await player();
  await signIn(receiver); hub.tickOnce();
  refusedPm(sender, 'w_' + 'a'.repeat(24), 'From a guest', 'auth_required');
  await signIn(sender);
  const address = sender.joined(receiver.id).whisperTarget;
  assert.ok(validWhisperTarget(address));
  pm(sender, address, 'First contact');
  assert.equal(receiver.last('pm')?.text, 'First contact');
  assert.equal(receiver.last('pm').whisperTarget, receiver.joined(sender.id).whisperTarget);
  assert.notEqual(receiver.last('pm').whisperTarget, address);
  assert.equal(sender.last('pm')?.whisperTarget, address);
  refusedPm(sender, address, 'Too soon', 'rate');
  now.advance(5000);
  receiver.send({ t: 'block', playerId: sender.id });
  assert.deepEqual(Object.keys(sender.joined(receiver.id)).sort(), bareJoin);
  refusedPm(sender, address, 'After block', 'pm_refused');
  receiver.send({ t: 'unblock', playerId: sender.id }); now.advance(5000);
  sender.send({ t: 'block', playerId: receiver.id });
  assert.deepEqual(Object.keys(sender.joined(receiver.id)).sort(), bareJoin);
  refusedPm(sender, address, 'Sender block', 'pm_refused');
  refused(sender, { t: 'pm', playerId: receiver.id, text: 'Legacy' }, 'you_blocked');
  assert.equal(receiver.ws.json().filter(m => m.t === 'pm').length, 1);
});

test('the address cannot identify an account for other actions or retrieve its history', async t => {
  const { hub, player, signIn } = campus(t);
  const a = await player(), b = await player(), c = await player();
  await signIn(a); await signIn(b); await signIn(c); hub.tickOnce();
  const address = a.joined(b.id).whisperTarget;
  assert.ok(validWhisperTarget(address));
  refusedPm(c, address, 'Other viewer address', 'pm_refused');
  pm(c, c.joined(b.id).whisperTarget, 'Between C and B'); assert.equal(b.last('pm')?.text, 'Between C and B');
  for (const msg of [{ t: 'block', id: address }, { t: 'unblock', id: address }, { t: 'report', pid: address, reason: 'other' }]) {
    refused(a, msg, 'invalid');
  }
  a.send({ t: 'history', ch: 'pm', whisperTarget: address });
  assert.deepEqual(a.last('history').items, []);
  const guest = await player({ auth: address });
  assert.ok(!guest.last('auth')?.account);
});

test('opting out immediately removes every live mark and permanently revokes old addresses', async t => {
  const { hub, player, signIn, now } = campus(t);
  const observer = await player(), first = await player(), legacy = await player({});
  await signIn(observer);
  const { token } = await signIn(first);
  const second = await player({ auth: token }); hub.tickOnce();
  assert.deepEqual(Object.keys(second.joined(first.id)).sort(), bareJoin);
  const ids = [first.id, second.id];
  const old = ids.map(id => observer.joined(id).whisperTarget);
  assert.ok(old.every(validWhisperTarget)); assert.notEqual(old[0], old[1]);
  observer.ws.sent.length = legacy.ws.sent.length = 0;
  first.send({ t: 'pm_pref', from: 'nobody' });
  for (const id of ids) {
    assert.deepEqual(Object.keys(observer.joined(id)).sort(), bareJoin);
    assert.equal(legacy.joined(id), undefined);
  }
  const late = await player(); hub.tickOnce();
  assert.ok(ids.every(id => !Object.hasOwn(late.joined(id), 'whisperTarget')));
  observer.ws.sent.length = 0;
  const pid = first.last('auth').account.pid;
  observer.send({ t: 'block', id: pid }); observer.send({ t: 'unblock', id: pid });
  assert.equal(observer.ws.json().filter(m => m.t === 'join').length, 0, 'hidden identities emit no addressing updates');
  for (const address of old) {
    // A stale opaque address takes precedence even if a caller supplies a legacy fallback.
    refused(observer, { t: 'pm', whisperTarget: address, to: pid, text: 'Withdrawn' }, 'pm_refused');
    now.advance(5000);
  }
  second.send({ t: 'pm_pref', from: 'everyone' });
  const renewed = ids.map(id => observer.joined(id).whisperTarget);
  assert.ok(renewed.every(address => validWhisperTarget(address) && !old.includes(address)));
  refusedPm(observer, old[0], 'Still revoked', 'pm_refused');
  now.advance(5000);
  pm(observer, renewed[1], 'Opted back in'); assert.equal(first.last('pm')?.text, 'Opted back in');
  first.send({ t: 'auth_logout' });
  assert.ok(ids.every(id => !Object.hasOwn(observer.joined(id), 'whisperTarget')));
  now.advance(5000); refusedPm(observer, renewed[0], 'After logout', 'pm_refused');
});

test('PM switch and disconnect revoke addresses without changing the default presence contract', async t => {
  const { hub, player, signIn, store, chat, now } = campus(t, { AUTH_ENABLED: '1' });
  const viewer = await player(), target = await player();
  await signIn(target); await signIn(viewer); hub.tickOnce();
  assert.deepEqual(Object.keys(viewer.joined(target.id)).sort(), bareJoin);
  const toggle = value => { store.setSetting('pm_override', value); chat._internals.poll(); };
  toggle('1'); const first = viewer.joined(target.id).whisperTarget;
  assert.ok(validWhisperTarget(first));
  toggle('0'); assert.deepEqual(Object.keys(viewer.joined(target.id)).sort(), bareJoin);
  refusedPm(viewer, first, 'PMs disabled', 'disabled');
  toggle('1'); const fresh = viewer.joined(target.id).whisperTarget;
  assert.ok(validWhisperTarget(fresh)); assert.notEqual(first, fresh);
  refusedPm(viewer, first, 'Old address', 'pm_refused');
  target.ws.close(1000); await tick(); now.advance(5000);
  refusedPm(viewer, fresh, 'Left campus', 'pm_refused');
});

test('nearby observers get byte-identical withdrawal, refusal and restoration for block and preference changes', async t => {
  const { hub, player, signIn, now, chat } = campus(t);
  const viewer = await player(), receiver = await player(), outsider = await player();
  const viewerLogin = await signIn(viewer), receiverLogin = await signIn(receiver);
  const secondViewer = await player({ auth: viewerLogin.token, showWhisperTargets: true });
  const secondReceiver = await player({ auth: receiverLogin.token, showWhisperTargets: true });
  await signIn(outsider); hub.tickOnce();
  const viewers = [viewer, secondViewer], targets = [receiver, secondReceiver];
  const outsiderMarks = targets.map(p => outsider.joined(p.id).whisperTarget);
  const transcript = (action) => {
    for (const p of viewers) p.ws.sent.length = 0;
    action();
    return viewers.map(p => [...p.ws.sent]);
  };
  // Use the same entropy transcript for both restorations so even the raw JSON
  // can be compared. Production uses fresh random addresses on each restoration.
  const crypto = (await import('node:crypto')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const original = crypto.randomBytes;
  const restore = action => {
    const issue = chat.whisperTargetFor;
    const entropy = Buffer.alloc(18);
    chat.whisperTargetFor = (target, observer) => {
      entropy.writeUInt32BE(target.id, 0);
      entropy.writeUInt32BE(observer.id, 4);
      return issue(target, observer);
    };
    crypto.randomBytes = size => size === 18 ? Buffer.from(entropy) : original(size);
    syncBuiltinESMExports();
    try { return transcript(action); }
    finally {
      chat.whisperTargetFor = issue;
      crypto.randomBytes = original;
      syncBuiltinESMExports();
    }
  };
  const previous = viewers.map(p => p.joined(receiver.id).whisperTarget);
  const hidden = transcript(() => receiver.send({t:'block', playerId:viewer.id}));
  assert.ok(hidden.every(frames => frames.length === 2 && frames.every(f => !Object.hasOwn(JSON.parse(f),'whisperTarget'))));
  assert.deepEqual(targets.map(p => outsider.joined(p.id).whisperTarget), outsiderMarks);
  const denied = transcript(() => viewers.forEach((p,i) => pm(p, previous[i], 'Checking')));
  assert.ok(denied.every(frames => frames.length === 1 && JSON.parse(frames[0]).code === 'pm_refused'));
  const visible = restore(() => receiver.send({t:'unblock', playerId:viewer.id}));
  assert.ok(visible.every(frames => frames.length === 2 && frames.every(f => validWhisperTarget(JSON.parse(f).whisperTarget))));
  now.advance(5000);
  assert.deepEqual(transcript(() => receiver.send({t:'pm_pref', from:'nobody'})), hidden);
  assert.deepEqual(transcript(() => viewers.forEach((p,i) => pm(p, previous[i], 'Checking'))), denied);
  assert.deepEqual(restore(() => receiver.send({t:'pm_pref', from:'everyone'})), visible);
});

test('guests and shared-token sign-outs never receive a grant, even transiently', async t => {
  const { hub, player, signIn } = campus(t);
  const a = await player(), b = await player();
  await signIn(b); hub.tickOnce();
  assert.ok(a.ws.json().every(frame => !frame.whisperTarget));
  const { token } = await signIn(a);
  const sibling = await player({auth: token, showWhisperTargets: true}); hub.tickOnce();
  const previous = a.joined(b.id).whisperTarget;
  assert.ok(validWhisperTarget(previous));
  for (const p of [a,sibling]) p.ws.sent.length = 0;
  a.send({t:'auth_logout'});
  for (const p of [a,sibling]) {
    assert.equal(p.last('auth')?.state, 'signed_out');
    assert.deepEqual(Object.keys(p.joined(b.id)).sort(), bareJoin);
    assert.ok(p.ws.json().every(frame => !frame.whisperTarget));
    refusedPm(p, previous, 'Signed out', 'auth_required');
  }
  b.send({t:'pm_pref',from:'nobody'}); b.send({t:'pm_pref',from:'everyone'});
  for (const p of [a,sibling]) assert.ok(p.ws.json().every(frame => !frame.whisperTarget));
});

test('a restored address is fresh, viewer-bound, and unavailable to a muted viewer', async t => {
  const { hub, player, signIn, now, store, chat } = campus(t);
  const viewer = await player(), receiver = await player(), other = await player();
  const { account } = await signIn(viewer);
  await signIn(receiver); await signIn(other); hub.tickOnce();
  const first = viewer.joined(receiver.id).whisperTarget;
  receiver.send({t:'block',playerId:viewer.id});
  receiver.send({t:'unblock',playerId:viewer.id});
  const fresh = viewer.joined(receiver.id).whisperTarget;
  assert.ok(validWhisperTarget(fresh)); assert.notEqual(fresh, first);
  refusedPm(viewer, first, 'Revoked', 'pm_refused');
  refusedPm(other, fresh, 'Different viewer', 'pm_refused');
  pm(viewer, fresh, 'Restored'); assert.equal(receiver.last('pm').text, 'Restored');
  store.addSanction('mute', account.pid, now()+5000, 'test');
  chat._internals.poll();
  assert.deepEqual(Object.keys(viewer.joined(receiver.id)).sort(), bareJoin);
  now.advance(6000); chat._internals.poll();
  assert.ok(validWhisperTarget(viewer.joined(receiver.id).whisperTarget));
});
