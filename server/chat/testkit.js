// Test helpers for server/chat/*.test.js: a fake hub implementing the S1 contract (docs/PROTOCOL.md), a fake
// clock, a capturing mailer. Not loaded by the server.
import { randomBytes } from 'node:crypto';
import { openStore } from './store.js';
import { createChat } from './index.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

export function fakeClock(start = Date.UTC(2026, 11, 1, 9, 0, 0)) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => { t += ms; };
  return now;
}

export function fakeHub() {
  const hub = { conns: new Map(), kicked: [], logs: [], featuresSent: [], routes: [] };
  hub.send = (c, o) => { c.inbox.push(JSON.parse(JSON.stringify(o))); };
  hub.broadcast = (o, f) => { for (const c of hub.conns.values()) if (!f || f(c)) hub.send(c, o); };
  hub.nearby = (conn, r) => [...hub.conns.values()].filter((c) => c !== conn && Math.hypot(c.pos.x - conn.pos.x, c.pos.z - conn.pos.z) <= r);
  hub.kick = (c, code) => { hub.kicked.push({ id: c.id, code }); c.closed = code; hub.conns.delete(c.id); };
  hub.setFeatures = (f) => { hub.featuresSent.push(f); hub.broadcast({ t: 'features', ...f }); };
  hub.route = (m, p, h) => hub.routes.push([m, p, h]);
  hub.log = (e, d) => hub.logs.push([e, d]);
  return hub;
}

export function capturingMailer() {
  const sent = [];
  return { kind: 'dev', sent, async sendCode(to, code) { sent.push({ to, code }); }, last() { return sent[sent.length - 1]; } };
}

export const tick = () => new Promise((r) => setImmediate(r));

/**
 * A chat module on an in-memory store with a fake hub/clock/mailer.
 * env defaults: both switches on (tests of the "off" state pass {}).
 */
export function setup(env = { CHAT_ENABLED: '1', PM_ENABLED: '1' }, cfg = {}) {
  const now = fakeClock();
  const hub = fakeHub();
  const store = openStore({ file: ':memory:', now, env: {} });
  const mailer = capturingMailer();
  const chat = createChat(hub, env, { now, store, mailer, secret: randomBytes(32), cfg: { pollMs: 60000, ...cfg } });
  let nextId = 1;
  const kit = {
    now, hub, store, mailer, chat,
    /** connect a client: runs onHello like core would; returns conn or {refused} */
    connect({ ip = '10.0.0.1', x = 0, z = 0, auth, tabId } = {}) {
      const conn = { id: nextId++, name: `Guest ${nextId}`, ip, origin: 'http://127.0.0.1:5173', look: {}, pos: { x, y: 0, z }, account: null, meta: {}, inbox: [], ...(tabId ? { tabId } : {}) };
      const res = chat.onHello(conn, { t: 'hello', v: 1, look: {}, ...(auth ? { auth } : {}), ...(tabId ? { tabId } : {}) });
      if (res && res.code) return { refused: res.code, conn };
      hub.conns.set(conn.id, conn);
      return conn;
    },
    leave(conn) { hub.conns.delete(conn.id); chat.onLeave(conn); },
    async send(conn, msg) { chat.onMessage(conn, msg); await tick(); await tick(); return conn.inbox; },
    take(conn, t) { const out = conn.inbox.filter((m) => !t || m.t === t); conn.inbox.length = 0; return out; },
    lastOf(conn, t) { const l = conn.inbox.filter((m) => m.t === t); return l[l.length - 1]; },
    async signIn(conn, email = `user${conn.id}@unr.edu`) {
      await kit.send(conn, { t: 'auth_start', email, terms: TERMS_VERSION, age: true });
      const st = kit.lastOf(conn, 'auth');
      if (st.state !== 'code_sent') throw new Error(`auth_start: ${JSON.stringify(st)}`);
      const code = mailer.last().code;
      await kit.send(conn, { t: 'auth_code', email, code, terms: TERMS_VERSION, age: true });
      const res = kit.lastOf(conn, 'auth');
      if (res.state !== 'signed_in') throw new Error(`auth_code: ${JSON.stringify(res)}`);
      // pass the per-account chat bucket / per-conn bucket a little time
      now.advance(5000);
      conn.inbox.length = 0;
      return res;
    },
    close() { chat.close(); store.close(); },
  };
  return kit;
}
