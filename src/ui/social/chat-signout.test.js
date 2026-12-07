// Sign out with the real link (src/net/link.js) and the real chat UI over a scripted socket (issue #176, points 1 and 2):
// - Sign out forgets the account on this page at once, also while the connection is down;
// - what the server still sends to the account after Sign out (frames arrive in order: everything before its
//   signed_out) never reaches the page, and the next account to sign in on this page sees none of it (review, Opus);
// - a sign-out the server refuses or never answers ends in a new connection, which the server takes as a guest;
// - the guest's own blocks (made before signing in, kept by the server on the connection) come back with their Unblock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, texts } from './fakedom.js';

globalThis.location ??= new URL('http://localhost/');
const ACCOUNT = { pid: 'acct00000001', name: 'Sage Otter 41', pmPref: 'everyone', selfMuted: false };

const open = [];
test.afterEach(() => { for (const l of open.splice(0)) l.close(); }); // the link's timers would keep the test process alive
async function page() {
  const s = setup({ features: {} });
  const { createLink } = await import('../../net/link.js');
  const { createChat } = await import('../chat.js');
  let socket = null;
  class Socket {
    constructor() { socket = this; this.readyState = 1; this.sent = []; }
    send(line) { this.sent.push(JSON.parse(line)); }
    close() { this.closed = true; this.readyState = 3; }
    deliver(msg) { this.onmessage({ data: JSON.stringify(msg) }); s.flush(); }
  }
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const link = createLink({ url: 'ws://localhost/ws', WS: Socket, storage, getLook: () => ({}) });
  open.push(link); link.connect(); socket.onopen();
  socket.deliver({ t: 'welcome', id: 7, name: 'Quiet Fox 12', features: { chat: true, pm: true, stream: true, auth: true } });
  const chat = createChat({ ...s.api, net: link }, s.opts);
  const tick = () => { chat.update(1); s.flush(); };
  chat.bind(); tick();
  const root = chat.el;
  const menuRows = () => { chat._menu(true); s.flush(); return root.all('chat-menu-row').map((r) => r.textContent); };
  const button = (label) => { const all = []; const walk = (n) => { for (const c of n.children) { if (c.tagName === 'BUTTON' && c.textContent === label) all.push(c); walk(c); } }; walk(root); return all[0] || null; };
  return { ...s, link, chat, root, tick, menuRows, button, mem, get socket() { return socket; }, log: root.all('chat-log')[0] };
}
const signIn = (p) => { p.socket.deliver({ t: 'auth', state: 'signed_in', token: 'tok-1', account: ACCOUNT }); p.socket.deliver({ t: 'blocked', ids: [] }); p.tick(); };
const campus = (id, name, text) => ({ t: 'chat', ch: 'campus', id, ts: Date.now(), from: { id: 50 + id, pid: 'acct0000p' + String(id).padStart(3, '0'), name }, text });
const pmFrom = (id, text) => ({ t: 'pm', id, ts: Date.now(), from: { pid: 'acct00000bob', name: 'Bob' }, to: { pid: ACCOUNT.pid, name: ACCOUNT.name }, text });
const everything = (p) => JSON.stringify([p.root.textContent, [...p.root.all('chat-bar-prev'), ...p.root.all('chat-strip')].map((e) => e.textContent)]);

test('#176-1: Sign out while the connection is down forgets the account at once: no private message, no line, no name stays', async () => {
  const p = await page();
  signIn(p);
  p.socket.deliver(campus(1, 'Rin', 'what the account was shown'));
  p.socket.deliver(pmFrom(2, 'a private word for the account'));
  p.chat._setTab('messages'); p.flush();
  assert.match(everything(p), /a private word for the account/, 'the fixture really shows the private message first');
  p.socket.readyState = 3; // the connection is down: nothing can be sent
  p.chat._menu(true); p.flush();
  const out = p.button('Sign out'); assert.ok(out, 'Sign out is in the menu');
  out.click(); p.flush(); p.tick();
  assert.equal(p.link.auth.account, null);
  assert.equal(p.mem.size, 0, 'the session token is gone from this device');
  assert.doesNotMatch(everything(p), /a private word for the account|what the account was shown|Bob|Sage Otter/);
  assert.equal(p.root.all('conv-row').length, 0);
  p.chat._setTab('campus'); p.flush();
  assert.deepEqual(texts(p.log), []);
  assert.deepEqual(p.socket.sent.filter((m) => m.t === 'auth_logout'), [], 'nothing went out (offline)');
  assert.equal(p.root.all('chat-form')[0].hidden, true, 'a guest again: no text field');
});

test('#176-1: what the server sends to the account after Sign out never reaches the page; the next account here sees none of it', async () => {
  const p = await page();
  signIn(p);
  p.socket.deliver(campus(1, 'Rin', 'seen as the account'));
  p.chat._menu(true); p.flush();
  p.button('Sign out').click(); p.flush(); p.tick();
  assert.equal(p.socket.sent.filter((m) => m.t === 'auth_logout').length, 1);
  assert.deepEqual(texts(p.log), []);
  // still on their way when Sign out was pressed: a private message, a real line, the account's history, its block list
  p.socket.deliver(pmFrom(2, 'SECRET for the first account'));
  p.socket.deliver(campus(3, 'Ada', 'a real line sent to the account'));
  p.socket.deliver({ t: 'history', ch: 'campus', items: [{ id: 9, ts: Date.now(), from: { pid: 'acct0000p009', name: 'Kai' }, text: 'history of the account' }] });
  p.socket.deliver({ t: 'blocked', ids: ['acct0000p777'] });
  p.tick();
  assert.deepEqual(texts(p.log), [], 'nothing of it is on the Campus tab');
  assert.doesNotMatch(everything(p), /SECRET|a real line sent to the account|history of the account|Bob/);
  assert.equal(p.root.all('badge').filter((b) => !b.hidden).length, 0, 'no unread badge for a message the guest must not have');
  assert.deepEqual([...p.link.chat.blocked], []);
  // the server's answer: forgotten once more (harmless), and from here on frames are the guest's
  p.socket.deliver({ t: 'auth', state: 'signed_out' });
  p.socket.deliver({ t: 'blocked', ids: [] });
  p.socket.deliver(campus(5, 'Sim', 'a line for the guest'));
  p.tick();
  assert.deepEqual(texts(p.log), ['a line for the guest']);
  // another account signs in on the same page and opens Messages: nothing of the first account
  p.socket.deliver({ t: 'auth', state: 'signed_in', token: 'tok-2', account: { pid: 'acct00000002', name: 'Bold Wren 7', pmPref: 'everyone', selfMuted: false } });
  p.socket.deliver({ t: 'blocked', ids: [] }); p.tick();
  p.chat._setTab('messages'); p.flush();
  assert.equal(p.root.all('conv-row').length, 0);
  assert.doesNotMatch(everything(p), /SECRET|Bob|Sage Otter/);
  // a sign-out that did NOT start here (session revoked, another tab) forgets everything too
  p.chat._setTab('campus'); p.flush();
  p.socket.deliver(campus(6, 'Rin', 'seen as the second account'));
  p.socket.deliver({ t: 'auth', state: 'signed_out' });
  p.tick();
  assert.deepEqual(texts(p.log), []);
});

test('#176-1: an answer to something sent before Sign out (signed_in again) does not sign the page back in', async () => {
  const p = await page();
  signIn(p);
  p.chat._menu(true); p.flush();
  p.button('Sign out').click(); p.flush(); p.tick();
  p.socket.deliver({ t: 'auth', state: 'signed_in', token: 'tok-late', account: ACCOUNT }); // e.g. the reply to terms_accept
  p.tick();
  assert.equal(p.link.auth.account, null);
  assert.equal(p.mem.size, 0, 'the late token is not stored');
  p.socket.deliver({ t: 'auth', state: 'signed_out' }); p.tick();
  assert.equal(p.link.auth.account, null);
});

test('#176-1: a sign-out the server refuses, or never answers, ends in a new connection without a session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // refused (a server that still rate-limits it)
  const p = await page();
  signIn(p);
  p.chat._menu(true); p.flush();
  p.button('Sign out').click(); p.flush(); p.tick();
  const first = p.socket;
  first.deliver({ t: 'err', code: 'rate', ref: 'auth_logout' });
  assert.equal(first.closed, true, 'the socket that is still the account\'s is closed');
  assert.equal(p.link.state, 'retrying');
  assert.doesNotMatch(everything(p), /Slow down/, 'the refusal is not shown as a chat error');
  t.mock.timers.tick(120000);
  assert.notEqual(p.socket, first, 'a new connection');
  p.socket.onopen();
  assert.equal(p.socket.sent[0].t, 'hello');
  assert.equal(p.socket.sent[0].auth, undefined, 'no session in the hello: the server takes it as a guest');
  // never answered
  const q = await page();
  signIn(q);
  q.chat._menu(true); q.flush();
  q.button('Sign out').click(); q.flush(); q.tick();
  const old = q.socket;
  t.mock.timers.tick(3900);
  assert.notEqual(old.closed, true, 'it waits for the answer first');
  t.mock.timers.tick(200);
  assert.equal(old.closed, true);
  t.mock.timers.tick(120000);
  assert.notEqual(q.socket, old);
  q.socket.onopen();
  assert.equal(q.socket.sent[0].auth, undefined);
  // answered in time: the connection stays
  const r = await page();
  signIn(r);
  r.chat._menu(true); r.flush();
  r.button('Sign out').click(); r.flush(); r.tick();
  const kept = r.socket;
  kept.deliver({ t: 'auth', state: 'signed_out' }); kept.deliver({ t: 'blocked', ids: [] });
  t.mock.timers.tick(120000);
  assert.notEqual(kept.closed, true);
  assert.equal(r.socket, kept);
});

// review of #171 (Neon): the server's own gate (server/core/hub.js) names the refused message in `m`, not `ref`
test('#176-1: a sign-out refused by the server\'s own gate ({code: disabled, m: auth_logout}) also ends in a new connection without a session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = await page();
  signIn(p);
  p.chat._menu(true); p.flush();
  p.button('Sign out').click(); p.flush(); p.tick();
  const first = p.socket;
  first.deliver({ t: 'err', code: 'disabled', m: 'auth_logout' });
  assert.equal(first.closed, true);
  assert.equal(p.link.state, 'retrying');
  t.mock.timers.tick(120000);
  assert.notEqual(p.socket, first, 'a new connection');
  p.socket.onopen();
  assert.equal(p.socket.sent[0].auth, undefined, 'no session in the hello');
});

test('#176-2: after sign-out the guest sees its own earlier blocks again, with Unblock', async () => {
  const p = await page();
  p.socket.deliver({ t: 'blocked', ids: ['guestblock01'] }); // blocked as a guest, before signing in
  assert.equal(p.menuRows().filter((r) => /Unblock/.test(r)).length, 1);
  signIn(p); // the account's own list (empty) replaces it
  assert.equal(p.menuRows().filter((r) => /Unblock/.test(r)).length, 0);
  p.chat._menu(true); p.flush();
  p.button('Sign out').click(); p.flush(); p.tick();
  assert.equal(p.menuRows().filter((r) => /Unblock/.test(r)).length, 0, 'nothing of the account, and no guest list before the server says');
  p.socket.deliver({ t: 'auth', state: 'signed_out' });
  p.socket.deliver({ t: 'blocked', ids: ['guestblock01'] }); // server: the connection's guest blocks follow every signed_out
  p.tick();
  const rows = p.menuRows().filter((r) => /Unblock/.test(r));
  assert.equal(rows.length, 1, 'the guest block is listed again');
  assert.deepEqual([...p.link.chat.blocked], ['guestblock01']);
  // and it works: Unblock asks the server
  p.button('Unblock').click(); p.flush();
  assert.equal(p.socket.sent.at(-1).t, 'unblock');
});
