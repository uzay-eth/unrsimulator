// Launch review (Neon H2, L2, L3): with the stream on, no reply tells a guest player from an ambient player; history
// lines can be reported; a held session token attaches only when chat or PMs come back on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './testkit.js';
import { fakeSim } from '../ambient/talk/testkit.js';
import { PID_RE } from './store.js';

const OFF = { CHAT_ENABLED: '0', PM_ENABLED: '0' };
const ON = { CHAT_ENABLED: '1', PM_ENABLED: '1' };

function withAmbient(env = OFF) {
  const k = setup(env);
  const sim = fakeSim({ n: 0, now: k.now });
  k.chat.attachAmbient({ sim });
  k.sim = sim;
  k.bot = (fields) => sim.add({ pos: { x: 0, y: 0, z: 0 }, ...fields });
  return k;
}

// the shape of a reply: type, error code/ref, keys, and for id lists the count and that every id is a pid
function shape(m) {
  if (!m) return null;
  const o = { t: m.t, keys: Object.keys(m).sort().join(',') };
  if (m.t === 'err') { o.code = m.code; o.ref = m.ref; }
  if (Array.isArray(m.ids)) { o.pids = m.ids.every((x) => typeof x === 'string' && PID_RE.test(x)); }
  return o;
}
async function reply(k, conn, msg) { k.take(conn); await k.send(conn, msg); return conn.inbox.filter((m) => m.t !== 'chat' && m.t !== 'features'); }

test('H2: block / unblock / report / pm / history by player id answer the same for a guest and an ambient player (chat and PMs off)', async () => {
  const k = withAmbient(OFF);
  try {
    const me = k.connect();
    const guest = k.connect({ x: 2 });
    const bot = k.bot({ pos: { x: 3, y: 0, z: 0 } });
    const same = async (build, label) => {
      const a = await reply(k, me, build(bot.id));
      const b = await reply(k, me, build(guest.id));
      assert.deepEqual(a.map(shape), b.map(shape), `${label}: bot ${JSON.stringify(a)} guest ${JSON.stringify(b)}`);
      k.now.advance(1000); // the per-connection bucket
      return [a, b];
    };
    const [blk] = await same((id) => ({ t: 'block', playerId: id }), 'block');
    assert.equal(blk[0].t, 'blocked');
    // blocking both: two pids, same form
    const both = k.lastOf(me, 'blocked');
    assert.equal(both.ids.length, 2); assert.ok(both.ids.every((x) => PID_RE.test(x)));
    await same((id) => ({ t: 'unblock', playerId: id }), 'unblock');
    assert.deepEqual(k.lastOf(me, 'blocked').ids, []);
    const [rep] = await same((id) => ({ t: 'report', reason: 'spam', playerId: id }), 'report');
    assert.equal(rep[0].t, 'reported');
    await same((id) => ({ t: 'report', reason: 'spam', pid: 'AAAAAAAAAAAA', playerId: id }), 'report pid as guest');
    await same((id) => ({ t: 'pm', playerId: id, text: 'hi' }), 'pm (off)');
    await same(() => ({ t: 'history', ch: 'campus' }), 'history');
    // a pid learnt from a block answer: block / unblock by pid answer alike too
    await k.send(me, { t: 'block', playerId: guest.id });
    const gpid = k.lastOf(me, 'blocked').ids[0];
    await k.send(me, { t: 'unblock', playerId: guest.id });
    k.now.advance(1000);
    await same((id) => ({ t: 'block', id: id === bot.id ? bot.pid : gpid }), 'block by pid');
    await same((id) => ({ t: 'unblock', id: id === bot.id ? bot.pid : gpid }), 'unblock by pid');
    // a guest cannot block itself (same as an account)
    const self = await reply(k, guest, { t: 'block', playerId: guest.id });
    assert.equal(self[0].code, 'invalid');
    // nothing stored for guests
    assert.equal(Number(k.store.db.prepare('SELECT COUNT(*) n FROM blocks').get().n), 0);
  } finally { k.close(); }
});

test('H2: with chat and PMs on, an account gets the same answers for a guest and an ambient player (block, report by pid, pm)', async () => {
  const k = withAmbient(ON);
  try {
    const a = k.connect(); await k.signIn(a);
    const guest = k.connect({ x: 2 });
    const bot = k.bot({ pos: { x: 3, y: 0, z: 0 } });
    const pidOf = async (id) => { await k.send(a, { t: 'block', playerId: id }); const p = k.lastOf(a, 'blocked').ids.find((x) => x !== bot.pid || id === bot.id); await k.send(a, { t: 'unblock', playerId: id }); k.now.advance(1000); return p; };
    const gpid = await pidOf(guest.id);
    assert.ok(PID_RE.test(gpid)); assert.notEqual(gpid, bot.pid);
    const same = async (build, label) => {
      const x = await reply(k, a, build(bot.id, bot.pid));
      const y = await reply(k, a, build(guest.id, gpid));
      assert.deepEqual(x.map(shape), y.map(shape), `${label}: bot ${JSON.stringify(x)} guest ${JSON.stringify(y)}`);
      k.now.advance(1000);
      return [x, y];
    };
    await same((id) => ({ t: 'block', playerId: id }), 'block');
    await same((id) => ({ t: 'unblock', playerId: id }), 'unblock');
    const [r] = await same((id, pid) => ({ t: 'report', reason: 'spam', pid }), 'report by pid');
    assert.equal(r[0].t, 'reported');
    await same((id, pid) => ({ t: 'report', reason: 'spam', pid, playerId: id }), 'report by pid and player id');
    await same((id, pid) => ({ t: 'report', reason: 'spam', pid, playerId: a.id }), 'report: pid and someone else\'s player id');
    k.now.advance(10_000);
    const [p] = await same((id) => ({ t: 'pm', playerId: id, text: 'hello there ' + id }), 'pm by player id');
    assert.equal(p[0].code, 'pm_refused');
    k.now.advance(10_000);
    await same((id, pid) => ({ t: 'pm', to: pid, text: 'hello again ' + id }), 'pm by pid');
    // the guest's reports are stored without a pid (it has no account), with its IP hash
    const row = k.store.db.prepare('SELECT target_pid, target_name, target_ip_hash FROM reports WHERE target_name = ?').get(guest.name);
    assert.equal(row.target_pid, null); assert.ok(row.target_ip_hash);
    // a guest who left: its pid is gone
    k.leave(guest);
    const gone = await reply(k, a, { t: 'report', reason: 'spam', pid: gpid });
    assert.equal(gone[0].code, 'not_found');
  } finally { k.close(); }
});

test('L2: a guest can report any campus history line it was shown; the report context keeps the newest RING lines', async () => {
  const k = withAmbient(OFF);
  try {
    const bot = k.bot();
    for (let i = 0; i < 25; i++) { k.chat.ambientLine(bot, 'campus', `line ${i}`); k.now.advance(10); }
    const g = k.connect();
    await k.send(g, { t: 'history', ch: 'campus' });
    const items = k.lastOf(g, 'history').items;
    assert.equal(items.length, 25);
    k.take(g);
    await k.send(g, { t: 'report', reason: 'spam', msgId: items.at(-1).id });
    assert.ok(k.lastOf(g, 'reported'), JSON.stringify(g.inbox));
    k.take(g); k.now.advance(1000);
    // a live line after the history must not push delivered history lines out again (final review, Grok)
    k.chat.ambientLine(bot, 'campus', 'live before report');
    k.take(g);
    await k.send(g, { t: 'report', reason: 'spam', msgId: items[0].id });
    assert.ok(k.lastOf(g, 'reported'), 'every delivered history line is reportable, also after a live line (Neon N2, Grok)');
    // the report's context carries what the guest was shown
    const ctx = JSON.parse(k.store.db.prepare('SELECT context FROM reports ORDER BY id DESC LIMIT 1').get().context);
    assert.equal(ctx.seen.length, 20); assert.equal(ctx.seen.at(-1).text, 'live before report');
    // a live line after the history keeps time order
    k.chat.ambientLine(bot, 'campus', 'live one');
    await k.send(g, { t: 'history', ch: 'campus' });
    k.take(g); k.now.advance(1000);
    await k.send(g, { t: 'report', reason: 'spam', msgId: k.store.db.prepare("SELECT id FROM messages WHERE text = 'live one'").get().id });
    assert.ok(k.lastOf(g, 'reported'));
  } finally { k.close(); }
});

test('a full history reply stays reportable after live campus and near lines (review confirm, Neon/Grok)', async () => {
  const k = withAmbient(OFF);
  try {
    const bot = k.bot();
    for (let i = 0; i < 60; i++) { k.chat.ambientLine(bot, 'campus', `full ${i}`); k.now.advance(10); }
    const g = k.connect();
    await k.send(g, { t: 'history', ch: 'campus' });
    const items = k.lastOf(g, 'history').items;
    assert.equal(items.length, 50, 'a full history reply');
    for (let i = 0; i < 60; i++) { k.chat.ambientLine(bot, i % 2 ? 'campus' : 'near', `after ${i}`); k.now.advance(10); }
    k.take(g); k.now.advance(1000);
    await k.send(g, { t: 'report', reason: 'spam', msgId: items[0].id });
    assert.ok(k.lastOf(g, 'reported'), JSON.stringify(g.inbox));
    k.take(g); k.now.advance(1000);
    await k.send(g, { t: 'report', reason: 'spam', msgId: items[0].id - 1 });
    assert.equal(k.lastOf(g, 'err')?.code, 'not_found', 'a line never shown to this connection');
  } finally { k.close(); }
});

test('L3: chat and PMs off: a valid session token does not attach; it attaches when they come back on', async () => {
  const k = withAmbient(ON);
  try {
    const a = k.connect(); await k.signIn(a);
    const token = a.meta.s2.token;
    assert.ok(token);
    k.leave(a);
    k.store.setSetting('chat_override', '0'); k.store.setSetting('pm_override', '0'); k.chat._internals.poll();
    assert.deepEqual(k.chat.features(), { chat: false, pm: false, stream: true, auth: false });
    const seenBefore = k.store.db.prepare('SELECT last_seen FROM accounts').get().last_seen;
    k.now.advance(60_000);
    const c = k.connect({ auth: token });
    await new Promise((r) => setImmediate(r));
    assert.equal(c.account, null, 'plays as a guest');
    assert.equal(c.meta.s2.account, null);
    assert.equal(k.store.db.prepare('SELECT last_seen FROM accounts').get().last_seen, seenBefore, 'account not touched');
    assert.ok(!c.inbox.some((m) => m.t === 'auth'), 'nothing about the session is sent');
    // guest answers: no persistent block, no self-mute, no pid reports
    const bot = k.bot();
    await k.send(c, { t: 'block', playerId: bot.id });
    assert.equal(Number(k.store.db.prepare('SELECT COUNT(*) n FROM blocks').get().n), 0);
    await k.send(c, { t: 'mute_self', on: true });
    assert.equal(k.lastOf(c, 'err').code, 'auth_required');
    await k.send(c, { t: 'report', reason: 'spam', pid: bot.pid });
    assert.equal(k.lastOf(c, 'err').code, 'auth_required');
    assert.ok(k.store.db.prepare('SELECT COUNT(*) n FROM sessions').get().n >= 1, 'token kept');
    // PMs back on: the held token attaches and the client is told
    k.take(c);
    k.store.setSetting('pm_override', '1'); k.chat._internals.poll();
    assert.ok(c.meta.s2.account, 'attached');
    assert.equal(k.lastOf(c, 'auth').state, 'signed_in');
  } finally { k.close(); }
});
