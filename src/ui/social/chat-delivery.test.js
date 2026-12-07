// Wave 3 CHAT delivery fixes (client):
// - /w <name> <message> works even when api.attachSocial is set by src/mmo without api.sendWhisperCommand;
// - /all, /near, /mute slash commands;
// - chronological history merge after sign-in (real messages sent while a guest do not prepend above older ambient lines);
// - link.chat.setSelfMute(on) + pref.selfMuted sync + mute toggle in menu + guest local mute;
// - focusInput() clears an open message action bar or settings menu so Enter always focuses the composer;
// - #268 points 4, 6, 8 (strip cleared on sign-out, Messages guest sign-in bar with PM_ENABLED=1 CHAT_ENABLED=0, no guest campus history request when stream is off).
import test from 'node:test';
import assert from 'node:assert/strict';
import { make, setup, line, texts } from './fakedom.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const byText = (root, cls, re) => root.all(cls).find((b) => re.test(b.textContent));

test('/w works when api.attachSocial is set by src/mmo without api.sendWhisperCommand (online player, known pid, ambiguous, missing, blocked)', async () => {
  const t = await make({ features: { chat: true, pm: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  t.api.attachSocial = () => {}; // src/mmo/index.js sets this even with SOCIAL_MENU off
  const pms = [];
  t.net.chat.pm = (to, text, ref) => { pms.push([to, text, ref]); return true; };
  t.net.players = new Map([
    [10, { id: 10, name: 'Swift Owl 86' }],
    [11, { id: 11, name: 'Twin Fox 1' }],
    [12, { id: 12, name: 'Twin Fox 1' }],
  ]);
  const input = t.root.all('chat-input')[0];
  const form = t.root.all('chat-form')[0];
  const submit = async (val) => { await wait(650); input.value = val; form.dispatch('submit'); t.flush(); };

  // 1. Live player without known pid yet -> sends by { playerId } with a ref, clears input, opens thread
  await submit('/w Swift Owl 86 hello from slash');
  assert.equal(input.value, '', 'input cleared on valid /w');
  assert.equal(pms.length, 1);
  assert.deepEqual(pms[0].slice(0, 2), [{ playerId: 10 }, 'hello from slash']);
  assert.match(pms[0][2], /^[A-Za-z0-9_-]{1,24}$/);
  assert.equal(t.root.all('conv-title')[0]?.textContent, 'Swift Owl 86');

  // Server echo binds the thread to the recipient's account pid
  t.emit('pm', { id: 21, ref: pms[0][2], from: { pid: 'meme12345678', name: 'Me' }, to: { pid: 'owl123456789', name: 'Swift Owl 86' }, text: 'hello from slash', ts: Date.now() });

  // 2. Subsequent /w after pid is known (even if player moved out of live interest!) -> sends by pid
  t.net.players.delete(10);
  t.chat._setTab('campus'); t.flush();
  await submit('/whisper Swift Owl 86 second whisper');
  assert.equal(input.value, '');
  assert.deepEqual(pms[1], ['owl123456789', 'second whisper', undefined]);

  // 3. Ambiguous online names -> refused with helpful notice, nothing sent
  t.chat._setTab('campus'); t.flush();
  await submit('/w Twin Fox 1 which one');
  assert.equal(pms.length, 2, 'ambiguous /w sends nothing');
  assert.ok(texts(t.log).some((x) => /more than one player/i.test(x)));

  // 4. Unknown player -> refused with helpful notice
  await submit('/w Nobody Here hi');
  assert.equal(pms.length, 2);
  assert.ok(texts(t.log).some((x) => /no player found/i.test(x)));

  // 5. Blocked player -> refused with you_blocked notice
  t.emit('blocked', { ids: ['owl123456789'] });
  await submit('/w Swift Owl 86 blocked test');
  assert.equal(pms.length, 2);
  assert.ok(texts(t.log).some((x) => /blocked/i.test(x)));

  // 6. When SOCIAL_MENU DOES provide api.sendWhisperCommand, delegate both /w and /whisper (normalized to /w)
  const delegated = [];
  t.api.sendWhisperCommand = (raw) => { delegated.push(raw); return true; };
  await submit('/w Anyone hi');
  await submit('/whisper Anyone else');
  assert.deepEqual(delegated, ['/w Anyone hi', '/w Anyone else']);
  assert.equal(input.value, '');
});

test('/w never misdirects on live socket ID reuse/account switch and leaves no orphan pending thread on pm() failure', async () => {
  const t = await make({ features: { chat: true, pm: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  const pms = [];
  let pmResult = true;
  t.net.chat.pm = (to, text, ref) => { pms.push([to, text, ref]); return pmResult; };
  t.net.players = new Map([[10, { id: 10, name: 'Alice' }]]);
  const input = t.root.all('chat-input')[0];
  const form = t.root.all('chat-form')[0];
  const submit = async (val) => { await wait(650); input.value = val; form.dispatch('submit'); t.flush(); };

  // Alice speaks on socket 10 (caches idToPid[10] = pidA), gets blocked, then leaves/is replaced on reused id 10 by Bob
  t.emit('chat', { id: 1, ch: 'campus', ts: 1000, from: { id: 10, pid: 'pidAlice1234', name: 'Alice' }, text: 'hi' });
  t.emit('blocked', { ids: ['pidAlice1234'] });
  t.emit('leave', { id: 10, name: 'Alice' });
  t.net.players.set(10, { id: 10, name: 'Bold Wren 7' });

  // Even without leave (e.g. account switch on socket 10), live players must route by { playerId: 10 }, never stale pidAlice1234
  await submit('/w Bold Wren 7 hi Bob');
  assert.equal(pms.length, 1);
  assert.deepEqual(pms[0].slice(0, 2), [{ playerId: 10 }, 'hi Bob']);
  assert.match(pms[0][2], /^[A-Za-z0-9_-]{1,24}$/);

  // Re-test with idToPid explicitly populated for socket 20 (account switch without leave)
  t.net.players.set(20, { id: 20, name: 'Switch Player' });
  t.emit('chat', { id: 2, ch: 'campus', ts: 1100, from: { id: 20, pid: 'pidAlice1234', name: 'Alice' }, text: 'before switch' });
  t.chat._setTab('campus'); t.flush();
  await submit('/w Switch Player still live');
  assert.equal(pms.length, 2);
  assert.deepEqual(pms[1].slice(0, 2), [{ playerId: 20 }, 'still live']);

  // Orphan pending thread check: if n.chat.pm returns false, no new pending conversation is added to Messages
  t.net.players.set(30, { id: 30, name: 'Offline Target' });
  t.chat._setTab('campus'); t.flush();
  pmResult = false;
  await submit('/w Offline Target cannot send');
  t.chat._setTab('messages'); t.flush();
  const rows = t.root.all('conv-row').map((r) => r.textContent);
  assert.equal(rows.some((r) => r.includes('Offline Target')), false, 'failed /w leaves no orphan pending thread');
});

test('/all and /near switch tabs and send to the requested channel; /mute toggles mute', async () => {
  const t = await make({ features: { chat: true, pm: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  const mutes = [];
  t.net.chat.setSelfMute = (on) => { mutes.push(on); return true; };
  const input = t.root.all('chat-input')[0];
  const form = t.root.all('chat-form')[0];
  const submit = async (val) => { await wait(650); input.value = val; form.dispatch('submit'); t.flush(); };

  await submit('/near hello nearby');
  assert.deepEqual(t.sent.at(-1), ['near', 'hello nearby']);
  assert.equal(t.root.all('chat-tab')[1].classList.contains('is-active'), true);

  await submit('/all hello everyone');
  assert.deepEqual(t.sent.at(-1), ['campus', 'hello everyone']);
  assert.equal(t.root.all('chat-tab')[0].classList.contains('is-active'), true);

  await submit('/mute');
  assert.equal(t.chat.isMuted, true);
  assert.deepEqual(mutes, [true]);
  // Incoming public chat from others is hidden while muted, own echo still shows
  t.emit('chat', line(50, 'campus', 'Other', 'should be hidden', 'oth123456789'));
  assert.equal(texts(t.log).includes('should be hidden'), false);
  t.emit('chat', { id: 51, ch: 'campus', ts: Date.now(), from: { id: 1, pid: 'meme12345678', name: 'Me' }, text: 'my own line' });
  assert.equal(texts(t.log).includes('my own line'), true);

  await submit('/mute');
  assert.equal(t.chat.isMuted, false);
  assert.deepEqual(mutes, [true, false]);
  t.emit('chat', line(52, 'campus', 'Other', 'visible again', 'oth123456789'));
  assert.equal(texts(t.log).includes('visible again'), true);
});

test('chronological history merge after sign-in: newer real messages land after older ambient lines, deduplicated by id', async () => {
  const t = await make({ features: { chat: true, stream: true } });
  // Guest receives ambient message id=10 at ts=1000
  t.emit('history', { ch: 'campus', items: [{ id: 10, ts: 1000, from: { id: 201, pid: 'amb000000001', name: 'Bot One' }, text: 'older ambient' }] });
  // Another ambient line arrives live: id=12 at ts=3000
  t.emit('chat', { id: 12, ch: 'campus', ts: 3000, from: { id: 202, pid: 'amb000000002', name: 'Bot Two' }, text: 'later ambient' });
  // Player signs in; server sends full campus history including real player B's message id=11 (ts=2000) and id=13 (ts=4000)
  t.net.auth.account = { pid: 'meme12345678', name: 'Me' };
  t.emit('auth', { state: 'signed_in', account: t.net.auth.account });
  t.emit('history', {
    ch: 'campus',
    items: [
      { id: 10, ts: 1000, from: { id: 201, pid: 'amb000000001', name: 'Bot One' }, text: 'older ambient' },
      { id: 11, ts: 2000, from: { id: 203, pid: 'real00000001', name: 'Real B' }, text: 'mid real message' },
      { id: 12, ts: 3000, from: { id: 202, pid: 'amb000000002', name: 'Bot Two' }, text: 'later ambient' },
      { id: 13, ts: 4000, from: { id: 203, pid: 'real00000001', name: 'Real B' }, text: 'newest real message' },
    ],
  });
  assert.deepEqual(texts(t.log), ['older ambient', 'mid real message', 'later ambient', 'newest real message']);

  // Equal-timestamp mixed id / id:null (sys) + intra-batch duplicate ids sort deterministically without cycles
  t.emit('sys', { text: 'equal-ts sys' });
  const sysTs = Date.now();
  t.emit('chat', { id: 20, ch: 'campus', ts: sysTs, from: { id: 203, pid: 'real00000001', name: 'Real B' }, text: 'live-20' });
  t.emit('history', {
    ch: 'campus',
    items: [
      { id: 15, ts: sysTs, from: { id: 203, pid: 'real00000001', name: 'Real B' }, text: 'hist-15' },
      { id: 15, ts: sysTs, from: { id: 203, pid: 'real00000001', name: 'Real B' }, text: 'hist-15' },
    ],
  });
  const afterEq = texts(t.log);
  assert.equal(afterEq.filter((x) => x === 'hist-15').length, 1, 'intra-batch duplicate history id deduplicated');
  assert.ok(afterEq.indexOf('hist-15') < afterEq.indexOf('live-20'), 'lower server id orders before higher server id at equal ts');
});

test('history respects isMuted(), offline signed-in setMuted refuses cleanly, link.js handles stream-only mute and ignores malformed pref', async () => {
  const s = setup({ features: {} });
  const { createLink } = await import('../../net/link.js');
  const { createChat } = await import('../chat.js');
  let socket = null;
  class Socket {
    constructor() { socket = this; this.readyState = 1; this.sent = []; }
    send(raw) { this.sent.push(JSON.parse(raw)); }
    close() { this.readyState = 3; }
    deliver(msg) { this.onmessage({ data: JSON.stringify(msg) }); s.flush(); }
  }
  const link = createLink({ url: 'ws://localhost/ws', WS: Socket, storage: { getItem: () => null, setItem() {}, removeItem() {} }, getLook: () => ({}) });
  try {
    link.connect(); socket.onopen();
    // Stream-only (chat:false, stream:true) still permits signed-in setSelfMute
    socket.deliver({ t: 'welcome', id: 7, name: 'Quiet Fox 12', features: { chat: false, pm: false, stream: true, auth: true } });
    const chat = createChat({ ...s.api, net: link }, s.opts);
    chat.bind(); chat.update(1); s.flush();
    // Stray pref while signed out must be ignored
    socket.deliver({ t: 'pref', pmPref: 'nobody', selfMuted: true });
    assert.equal(chat.isMuted, false);
    // Sign in with selfMuted: true -> history filters out other players' lines while keeping self lines
    socket.deliver({ t: 'auth', state: 'signed_in', token: 'tok-m', account: { pid: 'acct00000001', name: 'Sage Otter 41', pmPref: 'everyone', selfMuted: true } });
    chat.update(1); s.flush();
    assert.equal(chat.isMuted, true);
    socket.deliver({
      t: 'history',
      ch: 'campus',
      items: [
        { id: 1, ts: 1000, from: { id: 9, pid: 'oth000000001', name: 'Other' }, text: 'hidden backlog' },
        { id: 2, ts: 2000, from: { id: 7, pid: 'acct00000001', name: 'Sage Otter 41' }, text: 'my backlog' },
      ],
    });
    const logTexts = texts(chat.el.all('chat-log')[0]);
    assert.equal(logTexts.includes('hidden backlog'), false);
    assert.equal(logTexts.includes('my backlog'), true);
    // Malformed pref values are ignored
    socket.deliver({ t: 'pref', pmPref: 'invalid', selfMuted: 'yes' });
    assert.equal(link.account.pmPref, 'everyone');
    assert.equal(link.account.selfMuted, true);
    // Stream-only setSelfMute(false) sends cleanly
    assert.equal(chat.setMuted(false), true);
    assert.deepEqual(socket.sent.at(-1), { t: 'mute_self', on: false });
    // Offline setSelfMute refuses cleanly instead of faking local mute
    socket.readyState = 3;
    assert.equal(chat.setMuted(true), false);
    assert.equal(chat.isMuted, false);
    // Sign-out clears hidden log & menu DOM even while collapsed
    chat._collapse(true); s.flush();
    socket.deliver({ t: 'auth', state: 'signed_out' });
    assert.equal(chat.el.all('chat-log')[0].textContent, '');
    assert.equal(chat.el.all('chat-menu')[0].textContent, '');
  } finally {
    link.close();
  }
});

test('link.chat.setSelfMute and pref event sync selfMuted state; mute toggle is reachable in the chat menu', async () => {
  const s = setup({ features: {} });
  const { createLink } = await import('../../net/link.js');
  const { createChat } = await import('../chat.js');
  let socket = null;
  class Socket {
    constructor() { socket = this; this.readyState = 1; this.sent = []; }
    send(raw) { this.sent.push(JSON.parse(raw)); }
    close() { this.readyState = 3; }
    deliver(msg) { this.onmessage({ data: JSON.stringify(msg) }); s.flush(); }
  }
  const link = createLink({ url: 'ws://localhost/ws', WS: Socket, storage: { getItem: () => null, setItem() {}, removeItem() {} }, getLook: () => ({}) });
  try {
    link.connect(); socket.onopen();
    socket.deliver({ t: 'welcome', id: 7, name: 'Quiet Fox 12', features: { chat: true, pm: true, stream: true, auth: true } });
    const chat = createChat({ ...s.api, net: link }, s.opts);
    chat.bind(); chat.update(1); s.flush();
    // Guest cannot send mute_self to server (returns false), but local guest mute works
    assert.equal(link.chat.setSelfMute(true), false);
    chat.setMuted(true); s.flush();
    assert.equal(chat.isMuted, true);
    chat.setMuted(false); s.flush();
    // Signed in: menu Mute button sends mute_self to server and pref sync updates state
    socket.deliver({ t: 'auth', state: 'signed_in', token: 'tok-m', account: { pid: 'acct00000001', name: 'Sage Otter 41', pmPref: 'everyone', selfMuted: false } });
    chat.update(1); s.flush();
    chat._menu(true); s.flush();
    const muteBtn = byText(chat.el, 'btn', /^mute chat$/i);
    assert.ok(muteBtn, 'Mute chat button exists in menu');
    muteBtn.click(); s.flush();
    assert.deepEqual(socket.sent.at(-1), { t: 'mute_self', on: true });
    assert.equal(chat.isMuted, true);
    // Server pref broadcast from another tab updates link.account.selfMuted and chat.isMuted
    socket.deliver({ t: 'pref', pmPref: 'nobody', selfMuted: false });
    assert.equal(link.account.selfMuted, false);
    assert.equal(link.account.pmPref, 'nobody');
    assert.equal(chat.isMuted, false);
  } finally {
    link.close();
  }
});

test('focusInput clears open message action bar or settings menu so Enter always focuses input', async () => {
  const t = await make({ features: { chat: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  t.emit('chat', line(1, 'campus', 'Other', 'hello', 'oth123456789'));
  t.chat._select(0); t.flush();
  assert.equal(t.root.all('chat-form')[0].hidden, true, 'action bar replaces form while selected');
  assert.equal(t.chat.focusInput(), true);
  assert.equal(t.root.all('chat-form')[0].hidden, false, 'form restored');
  assert.equal(globalThis.document.activeElement, t.root.all('chat-input')[0], 'input focused');
  t.chat._menu(true); t.flush();
  assert.equal(t.root.all('chat-menu')[0].hidden, false);
  t.chat.focusInput();
  assert.equal(t.root.all('chat-menu')[0].hidden, true, 'menu closed on Enter');
  assert.equal(globalThis.document.activeElement, t.root.all('chat-input')[0]);
});

test('#268 pts 4, 6, 8: sign-out clears hidden phone strip, PM-only guest gets sign-in bar, guest skips campus history when stream is off', async () => {
  // pt 4: phone open panel -> sign-out clears hidden strip DOM too
  const p = await make({ mobile: true, features: { chat: true, stream: false }, account: { pid: 'acct00000001', name: 'Me' } });
  p.emit('chat', line(1, 'campus', 'Ana', 'secret account line', 'ana123456789'));
  assert.match(p.strip.textContent, /secret account line/);
  p.bar.click(); p.flush(); // open panel so strip is hidden
  p.net.auth.account = null;
  p.emit('auth', { state: 'signed_out' });
  assert.doesNotMatch(p.strip.textContent, /secret account line/, 'hidden strip cleared immediately on sign-out');

  // pt 6: PM_ENABLED=1, CHAT_ENABLED=0, guest on Messages tab sees Sign in to write
  const pmOnly = await make({ features: { chat: false, pm: true, stream: false } });
  pmOnly.bar.click(); pmOnly.flush();
  assert.equal(pmOnly.root.all('chat-foot')[0].hidden, false);
  assert.equal(pmOnly.root.all('chat-guest')[0].hidden, false);

  // pt 8: guest does NOT ask for campus history when chat=true, stream=false
  const asked = [];
  const s = setup({ features: { chat: true, pm: false, stream: false } });
  s.net.chat.history = (ch) => asked.push(ch);
  const { createChat } = await import('../chat.js');
  const c = createChat(s.api, s.opts);
  c.bind(); c.update(1); s.flush();
  assert.deepEqual(asked, [], 'guest does not request campus history when stream is off');
});
