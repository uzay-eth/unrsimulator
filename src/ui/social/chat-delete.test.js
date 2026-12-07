// "Delete my account" with the real link (src/net/link.js) and the real chat UI over a scripted socket (wave 3B CHATON
// audit): the page is a guest again at once. No text box, the "Sign in to write" entry back, in the MMO chat box (moba,
// as shipped) and in the classic panel. In the box, deleting also closes it; its foot must not keep the account's
// composer while closed or after it opens again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fakedom.js';

globalThis.location ??= new URL('http://localhost/');
const ACCOUNT = { pid: 'acct00000001', name: 'Sage Otter 41', pmPref: 'everyone', selfMuted: false };

const open = [];
test.afterEach(() => { for (const l of open.splice(0)) l.close(); }); // the link's timers would keep the test process alive
async function page(moba) {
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
  const chat = createChat({ ...s.api, net: link }, { ...s.opts, moba });
  const tick = () => { chat.update(1); s.flush(); };
  chat.bind(); tick();
  const root = chat.el;
  const button = (re) => { let f = null; const walk = (n) => { for (const c of n.children) { if (!f && c.tagName === 'BUTTON' && re.test(c.textContent)) f = c; walk(c); } }; walk(root); return f; };
  const foot = () => ({ form: root.all('chat-form')[0].hidden, guest: root.all('chat-guest')[0].hidden });
  return { ...s, link, chat, root, tick, button, foot, get socket() { return socket; } };
}

for (const moba of [true, false]) {
  test(`delete my account (${moba ? 'chat box' : 'panel'}): a guest at once, no text box while closed or after opening again`, async () => {
    const p = await page(moba);
    if (moba) { p.chat._setActive(true); p.flush(); }
    p.socket.deliver({ t: 'auth', state: 'signed_in', token: 'tok-1', account: ACCOUNT });
    p.socket.deliver({ t: 'blocked', ids: [] });
    p.tick();
    assert.deepEqual(p.foot(), { form: false, guest: true }, 'signed in: the text box, no sign-in entry');
    p.chat._menu(true); p.flush();
    p.button(/^delete my account$/i).click(); p.flush();
    p.button(/^delete for good$/i).click(); p.flush();
    assert.deepEqual(p.socket.sent.filter((m) => m.t === 'account_delete'), [{ t: 'account_delete', confirm: 'delete' }]);
    // the server's answer, in its order: the visitor status, signed_out (deleted), the guest's own block list
    p.socket.deliver({ t: 'student', gate: true, student: false });
    p.socket.deliver({ t: 'auth', state: 'signed_out', reason: 'deleted' });
    p.socket.deliver({ t: 'blocked', ids: [] });
    p.tick();
    assert.equal(p.link.auth.account, null);
    assert.deepEqual(p.foot(), { form: true, guest: false }, 'a guest at once: the composer is gone, "Sign in to write" is back');
    if (moba) {
      assert.match(p.root.className, /is-collapsed/, 'the box closed with the account');
      p.chat._setActive(true); p.flush(); p.tick();
      assert.deepEqual(p.foot(), { form: true, guest: false }, 'opened again: still a guest');
    }
  });
}
