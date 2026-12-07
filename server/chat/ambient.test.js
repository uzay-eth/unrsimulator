// node --test "server/**/*.test.js"  (launch: ambient lines through the chat module; moderation against ambient players)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './testkit.js';
import { fakeSim } from '../ambient/talk/testkit.js';
import { NEARBY_CHAT_RADIUS } from '../../shared/protocol.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
const TERMS = { terms: TERMS_VERSION, age: true };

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
const chats = (c) => c.inbox.filter((m) => m.t === 'chat');

test('stream with chat and PMs off: features, guests receive campus lines, Nearby only near, nothing marks them', async () => {
  const k = withAmbient(OFF);
  try {
    assert.deepEqual(k.chat.features(), { chat: false, pm: false, stream: true, auth: false });
    assert.deepEqual(k.hub.featuresSent.at(-1), { chat: false, pm: false, stream: true, auth: false }, 'features re-sent when ambient attaches');
    const g1 = k.connect({ x: 0, z: 0 });
    const g2 = k.connect({ x: NEARBY_CHAT_RADIUS + 5, z: 0 });
    const bot = k.bot({ pos: { x: 3, y: 0, z: 0 } });
    assert.equal(k.chat.ambientLine(bot, 'campus', 'anyone near the Quad?', { tpl: 't1' }), 2);
    for (const g of [g1, g2]) {
      const [m] = chats(g);
      assert.deepEqual(Object.keys(m).sort(), ['ch', 'from', 'id', 't', 'text', 'ts'], 'same shape as a real line');
      assert.deepEqual(Object.keys(m.from).sort(), ['id', 'name', 'pid']);
      assert.equal(m.from.id, bot.id); assert.equal(m.from.pid, bot.pid); assert.equal(m.from.name, bot.name);
      assert.equal(m.ch, 'campus'); assert.equal(m.text, 'anyone near the Quad?');
    }
    k.take(g1); k.take(g2);
    assert.equal(k.chat.ambientLine(bot, 'near', 'nice spot'), 1);
    assert.equal(chats(g1).length, 1); assert.equal(chats(g2).length, 0, 'Nearby only within NEARBY_CHAT_RADIUS');
    const far = k.bot({ pos: { x: 900, y: 0, z: 900 } });
    assert.equal(k.chat.ambientLine(far, 'near', 'nobody hears this'), 0, 'no listener: not stored, not sent');
    assert.equal(Number(k.store.db.prepare("SELECT COUNT(*) n FROM messages WHERE text = 'nobody hears this'").get().n), 0);
    // stored with the ambient flag, logged with ambient:true
    const rows = k.store.db.prepare('SELECT ch, from_pid, ambient, flags FROM messages ORDER BY id').all();
    assert.deepEqual(rows.map((r) => [r.ch, r.from_pid, r.ambient, r.flags]), [['campus', bot.pid, 1, 'ambient'], ['near', bot.pid, 1, 'ambient']]);
    const logs = k.hub.logs.filter(([e]) => e === 'chat');
    assert.equal(logs.length, 2);
    assert.ok(logs.every(([, d]) => d.ambient === true));
    // the stream switch: admin override off -> nothing goes out
    k.store.setSetting('stream_override', '0'); k.chat._internals.poll();
    assert.equal(k.chat.features().stream, false);
    assert.deepEqual(k.hub.featuresSent.at(-1), { chat: false, pm: false, stream: false, auth: false });
    assert.equal(k.chat.ambientLine(bot, 'campus', 'off now'), 0);
    // free text and PMs stay off for everyone
    await k.send(g1, { t: 'chat', ch: 'campus', text: 'hello' });
    assert.equal(k.lastOf(g1, 'err').code, 'disabled');
    await k.send(g1, { t: 'auth_start', ...TERMS, email: 'a@unr.edu' });
    assert.equal(k.lastOf(g1, 'err').code, 'disabled', 'no sign-in while chat and PMs are off');
  } finally { k.close(); }
});

test('AMBIENT_CHAT=0 keeps the stream off; without ambient players it is off too', () => {
  const k = setup({ ...OFF, AMBIENT_CHAT: '0' });
  try {
    k.chat.attachAmbient({ sim: fakeSim({ n: 1 }) });
    assert.equal(k.chat.features().stream, false);
  } finally { k.close(); }
  const k2 = setup(OFF);
  try { assert.equal(k2.chat.features().stream, false, 'no server/ambient -> no stream'); } finally { k2.close(); }
});

test('guests get ambient lines but still no real free text; real accounts keep M2 audiences', async () => {
  const k = withAmbient(ON);
  try {
    const guest = k.connect();
    const a = k.connect(); const b = k.connect();
    await k.signIn(a); await k.signIn(b);
    k.take(guest);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'real words from a student' });
    assert.equal(chats(b).length, 1, 'signed-in players get real lines');
    assert.equal(chats(guest).length, 0, 'guests never get real free text');
    const bot = k.bot();
    k.chat.ambientLine(bot, 'campus', 'just got to the Quad');
    assert.equal(chats(guest).length, 1);
    assert.equal(chats(b).length, 2);
    const logs = k.hub.logs.filter(([e]) => e === 'chat').map(([, d]) => d.ambient);
    assert.deepEqual(logs, [false, true], 'logs tell real and ambient lines apart');
    assert.deepEqual(k.store.db.prepare('SELECT ambient FROM messages ORDER BY id').all().map((r) => r.ambient), [0, 1]);
  } finally { k.close(); }
});

test('history: guests get recent ambient lines only; accounts get real ones too while chat is on', async () => {
  const k = withAmbient(ON);
  try {
    const a = k.connect(); await k.signIn(a);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'a real line' });
    const bot = k.bot();
    k.chat.ambientLine(bot, 'campus', 'an ambient line');
    const g = k.connect();
    await k.send(g, { t: 'history', ch: 'campus' });
    const hg = k.lastOf(g, 'history');
    assert.deepEqual(hg.items.map((i) => i.text), ['an ambient line']);
    assert.deepEqual(Object.keys(hg.items[0]).sort(), ['ch', 'from', 'id', 't', 'text', 'ts']);
    await k.send(a, { t: 'history', ch: 'campus' });
    assert.deepEqual(k.lastOf(a, 'history').items.map((i) => i.text), ['a real line', 'an ambient line']);
    await k.send(g, { t: 'history', ch: 'pm' });
    assert.equal(k.lastOf(g, 'err').code, 'auth_required');
  } finally { k.close(); }
  const k2 = withAmbient(OFF);
  try {
    const bot = k2.bot();
    k2.chat.ambientLine(bot, 'campus', 'stream only');
    const g = k2.connect();
    await k2.send(g, { t: 'history', ch: 'campus' });
    assert.deepEqual(k2.lastOf(g, 'history').items.map((i) => i.text), ['stream only'], 'history works with chat off');
  } finally { k2.close(); }
});

test('block/unblock an ambient player: stored with the ambient flag for accounts, per connection for guests', async () => {
  const k = withAmbient(ON);
  try {
    const a = k.connect(); await k.signIn(a);
    const bot = k.bot();
    await k.send(a, { t: 'block', id: bot.pid });
    assert.deepEqual(k.lastOf(a, 'blocked').ids, [bot.pid]);
    assert.equal(k.store.db.prepare('SELECT ambient FROM blocks WHERE target = ?').get(bot.pid).ambient, 1);
    k.take(a);
    k.chat.ambientLine(bot, 'campus', 'you will not see this');
    assert.equal(chats(a).length, 0, 'blocked speaker filtered');
    await k.send(a, { t: 'unblock', id: bot.pid });
    assert.deepEqual(k.lastOf(a, 'blocked').ids, []);
    // by player id as well
    await k.send(a, { t: 'block', playerId: bot.id });
    assert.deepEqual(k.lastOf(a, 'blocked').ids, [bot.pid]);
  } finally { k.close(); }
  const k2 = withAmbient(OFF);
  try {
    const g = k2.connect(); const g2 = k2.connect();
    const bot = k2.bot();
    await k2.send(g, { t: 'block', playerId: bot.id });
    assert.deepEqual(k2.lastOf(g, 'blocked').ids, [bot.pid]);
    assert.equal(Number(k2.store.db.prepare('SELECT COUNT(*) n FROM blocks').get().n), 0, 'nothing stored for a guest');
    k2.take(g); k2.take(g2);
    k2.chat.ambientLine(bot, 'campus', 'hidden for one guest');
    assert.equal(chats(g).length, 0); assert.equal(chats(g2).length, 1);
    await k2.send(g, { t: 'history', ch: 'campus' });
    assert.deepEqual(k2.lastOf(g, 'history').items, [], 'blocked speaker left out of history too');
  } finally { k2.close(); }
});

test('report an ambient player by pid, player id and message id: stored and marked ambient, no IP', async () => {
  const k = withAmbient(ON);
  try {
    const a = k.connect(); await k.signIn(a);
    const bot = k.bot();
    k.chat.ambientLine(bot, 'campus', 'a line to report');
    const msgId = chats(a).at(-1).id;
    for (const body of [{ pid: bot.pid }, { playerId: bot.id }, { msgId }, { msgId, playerId: bot.id }]) {
      k.take(a);
      await k.send(a, { t: 'report', reason: 'spam', ...body });
      assert.ok(k.lastOf(a, 'reported'), `reported: ${JSON.stringify(body)} -> ${JSON.stringify(a.inbox)}`);
    }
    const rows = k.store.db.prepare('SELECT target_pid, target_name, target_ip_hash, ambient FROM reports').all();
    assert.equal(rows.length, 4);
    for (const r of rows) { assert.equal(r.target_pid, bot.pid); assert.equal(r.target_name, bot.name); assert.equal(r.target_ip_hash, null); assert.equal(r.ambient, 1); }
    assert.ok(k.hub.logs.filter(([e]) => e === 'report').every(([, d]) => d.ambient === true));
    // the ambient player went offline: its pid is still known from the stored lines
    k.sim.remove(bot);
    k.take(a);
    await k.send(a, { t: 'report', reason: 'spam', pid: bot.pid });
    assert.ok(k.lastOf(a, 'reported'));
  } finally { k.close(); }
  // guests with the stream: a line they were shown and a player they see; not a pid, not an unseen line
  const k2 = withAmbient(OFF);
  try {
    const g = k2.connect();
    const bot = k2.bot();
    k2.chat.ambientLine(bot, 'campus', 'guest saw this');
    const msgId = chats(g).at(-1).id;
    await k2.send(g, { t: 'report', reason: 'spam', msgId });
    assert.ok(k2.lastOf(g, 'reported'));
    await k2.send(g, { t: 'report', reason: 'spam', playerId: bot.id });
    assert.ok(k2.take(g, 'reported').length === 2);
    await k2.send(g, { t: 'report', reason: 'spam', pid: bot.pid });
    assert.equal(k2.lastOf(g, 'err').code, 'auth_required');
    const late = k2.connect();
    await k2.send(late, { t: 'report', reason: 'spam', msgId });
    assert.equal(k2.lastOf(late, 'err').code, 'not_found', 'a line this connection never received');
    assert.equal(Number(k2.store.db.prepare('SELECT COUNT(*) n FROM reports WHERE ambient = 1').get().n), 2);
  } finally { k2.close(); }
});

test('a PM to an ambient player answers exactly like a player whose PM preference is "nobody"', async () => {
  const k = withAmbient(ON);
  try {
    const a = k.connect(); const n = k.connect();
    await k.signIn(a); const rn = await k.signIn(n);
    await k.send(n, { t: 'pm_pref', from: 'nobody' });
    const bot = k.bot();
    const answer = async (body) => { k.take(a); k.now.advance(3000); await k.send(a, { t: 'pm', text: `hello ${Math.random()}`, ...body }); return a.inbox.map((m) => ({ ...m })); };
    const toBot = await answer({ to: bot.pid });
    const toNobody = await answer({ to: rn.account.pid });
    const toBotById = await answer({ playerId: bot.id });
    assert.deepEqual(toBot, [{ t: 'err', code: 'pm_refused', ref: 'pm' }]);
    assert.deepEqual(toBot, toNobody);
    assert.deepEqual(toBotById, toNobody);
    assert.equal(Number(k.store.db.prepare("SELECT COUNT(*) n FROM messages WHERE ch = 'pm'").get().n), 0);
  } finally { k.close(); }
  const k2 = withAmbient(OFF);
  try {
    const g = k2.connect();
    await k2.send(g, { t: 'pm', to: k2.bot().pid, text: 'hi' });
    assert.equal(k2.lastOf(g, 'err').code, 'disabled', 'PM_ENABLED=0: disabled for everyone');
  } finally { k2.close(); }
});

test('self-muted accounts get no ambient lines either', async () => {
  const k = withAmbient(ON);
  try {
    const a = k.connect(); await k.signIn(a);
    await k.send(a, { t: 'mute_self', on: true });
    k.take(a);
    k.chat.ambientLine(k.bot(), 'campus', 'quiet please');
    assert.equal(chats(a).length, 0);
  } finally { k.close(); }
});

// ---- end to end: the real presence server with the chat module and server/ambient, weather from a fake fetch ----
const CORE = fileURLToPath(new URL('../core/testkit.js', import.meta.url));
const HAVE_SIM = existsSync(fileURLToPath(new URL('../ambient/sim/index.js', import.meta.url)));
test('e2e: ambient players and the stream on a real server; weather in welcome and after a change', { skip: !(existsSync(CORE) && HAVE_SIM) && 'core or sim missing', timeout: 30000 }, async (t) => {
  const { startServer, client } = await import(CORE);
  const dir = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'a2-amb-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let reading = { temperature_2m: 4.2, weather_code: 61, cloud_cover: 90, wind_speed_10m: 12.5, wind_gusts_10m: 20 };
  const realFetch = globalThis.fetch;
  let weatherCalls = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.open-meteo.com/')) { weatherCalls++; return new Response(JSON.stringify({ current: reading }), { status: 200, headers: { 'content-type': 'application/json' } }); }
    return realFetch(url, init);
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const env = { DATA_DIR: dir, AMBIENT: '1', AMBIENT_MIN: '6', AMBIENT_MAX: '8', AMBIENT_SEED: '42', AMBIENT_CHAT: '1', CHAT_ENABLED: '0', PM_ENABLED: '0' };
  const srv = await startServer(t, { env }, { chatModule: fileURLToPath(new URL('./index.js', import.meta.url)), ambientModule: fileURLToPath(new URL('../ambient/index.js', import.meta.url)) });
  const hub = srv.hub;
  assert.ok(hub.ambient, 'server/ambient attached');
  // the first reading is fetched at start
  for (let i = 0; i < 50 && !hub.ambient.weather(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(hub.ambient.weather(), { code: 61, tempC: 4.2, windKmh: 12.5, cloud: 0.9 });
  const c = client(srv);
  const w = await c.type('welcome');
  assert.deepEqual(w.features, { chat: false, pm: false, stream: true, auth: false });
  assert.deepEqual(w.weather, { code: 61, tempC: 4.2, windKmh: 12.5, cloud: 0.9 });
  // a change is broadcast
  reading = { ...reading, weather_code: 0, temperature_2m: 9, cloud_cover: 5 };
  await hub.ambient._weather.refresh();
  const ww = await c.next((f) => f.t === 'weather');
  assert.deepEqual(ww, { t: 'weather', code: 0, tempC: 9, windKmh: 12.5, cloud: 0.05 });
  assert.ok(weatherCalls >= 2);
  // an ambient line reaches a guest over the socket through the real chat module
  for (let i = 0; i < 40 && ![...hub.ambient.sim.bots()].length; i++) await new Promise((r) => setTimeout(r, 50));
  const bot = [...hub.ambient.sim.bots()][0] || hub.ambient.sim._arrive?.();
  assert.ok(bot, 'bots online');
  hub.chat.ambientLine(bot, 'campus', 'hello from the e2e test');
  const line = await c.next((f) => f.t === 'chat');
  assert.equal(line.text, 'hello from the e2e test'); assert.equal(line.from.pid, bot.pid);
  // block and report against the bot work with chat and PMs off
  c.send({ t: 'block', playerId: bot.id });
  assert.deepEqual((await c.type('blocked')).ids, [bot.pid]);
  c.send({ t: 'report', playerId: bot.id, reason: 'spam' });
  assert.ok((await c.type('reported')).id > 0);
  c.close();
});
