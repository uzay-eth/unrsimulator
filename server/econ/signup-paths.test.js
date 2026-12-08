// ECON on main 73f25b1e's sign-in paths (#356: open sign-up behind OPEN_SIGNUP, the Visitor tier, late @unr.edu
// verification, sign-out), over a real presence server with the real chat module, YEAR and ECON (restack).
// Each path reaches a holder only through YEAR: the chat module sets conn.account (attach) or clears it (detach), and
// YEAR's checkAccountTransition binds, merges (mergeGuestToAccount with ECON's hooks) or creates a fresh guest. These
// tests pin that, and that a Visitor (a guest under STUDENT_GATE=1) gets no ECON grants and is refused as `visitor`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { testConfig } from '../core/testkit.js';
import { PROTOCOL_VERSION } from '../../shared/protocol.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from './index.js';

const CHAT = fileURLToPath(new URL('../chat/index.js', import.meta.url));
const TERMS = { terms: TERMS_VERSION, age: true };
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73,
  shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let reqSeq = 0;
const newReq = () => `sp${String(++reqSeq).padStart(8, '0')}`;

async function until(fn, timeoutMs = 20000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(10);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

function connect(url, hello) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const c = {
      ws, inbox, id: null,
      send(obj) { ws.send(JSON.stringify(obj)); },
      find(pred) { return inbox.find(pred); },
      last(pred) { for (let i = inbox.length - 1; i >= 0; i--) if (pred(inbox[i])) return inbox[i]; return null; },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1, ...hello })));
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { c.id = m.id; resolve(c); }
    });
    ws.on('error', reject);
  });
}

async function startStack(t, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'econ-signup-'));
  const fullEnv = { DATA_DIR: dir, AUTH_DEV_ECHO: '1', ONBOARD_ENABLED: '1', CHAT_ENABLED: '1', CHAT_SETTINGS_POLL_MS: '200', AMBIENT_WEATHER: '0', ...env };
  const srv = await createPresenceServer(testConfig({ env: fullEnv, chatEnabled: true, onboardEnabled: true }), {
    chatModule: CHAT, huntModule: false, ambientModule: false, simModule: false, profilesStore: false,
  });
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1', ...env }, { force: true, dbFile: ':memory:', campus: loadYearCampus() });
  const econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ...env }, {});
  assert.ok(econ, 'ECON attached');
  const clients = [];
  t.after(async () => {
    for (const c of clients) await c.close();
    econ.close();
    year.close();
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ctx = {
    srv, hub: srv.hub, year, econ,
    async client(hello = {}) { const c = await connect(srv.url, hello); clients.push(c); return c; },
    conn(c) { return srv.hub.conns.get(c.id); },
    holder(c) { const conn = ctx.conn(c); return conn ? ctx.year.holderIdOf(conn) : null; },
    async econ_(c, msg) {
      const req = newReq();
      c.send({ ...msg, req });
      return until(() => c.find((m) => m.t === 'econ_result' && m.req === req), 20000, `econ_result ${msg.t}`);
    },
    async econHello(c) {
      const before = c.inbox.length;
      c.send({ t: 'econ_hello' });
      return until(() => c.inbox.slice(before).find((m) => m.t === 'econ_state'), 20000, 'econ_state');
    },
    grants(h) { return ctx.year.store.db.prepare("SELECT kind FROM econ_ledger WHERE holder = ? AND kind IN ('welcome','starter','course_reward','session_chest','task_reward','admin','page_refund')").all(h).map((r) => r.kind); },
  };
  return ctx;
}

async function signIn(c, email) {
  c.send({ t: 'auth_start', email, ...TERMS });
  const sent = await until(() => c.find((f) => f.t === 'auth' && (f.state === 'code_sent' || f.state === 'error')), 20000, 'auth_start');
  assert.equal(sent.state, 'code_sent', JSON.stringify(sent));
  c.send({ t: 'auth_code', email, code: sent.code, ...TERMS });
  const signed = await until(() => c.find((f) => f.t === 'auth' && (f.state === 'signed_in' || f.state === 'error') && f !== sent), 20000, 'auth_code');
  assert.equal(signed.state, 'signed_in', JSON.stringify(signed));
  return signed;
}

test('OPEN_SIGNUP=1 + STUDENT_GATE=1: a Visitor is a YEAR guest refused by ECON (visitor, no grants); open sign-up merges it through YEAR with ECON\'s hook; late @unr.edu verification keeps the holder and ECON\'s state; sign-out goes to a fresh guest', { timeout: 60000 }, async (t) => {
  const ctx = await startStack(t, { OPEN_SIGNUP: '1', STUDENT_GATE: '1', VERIFIED_BADGE: '1' });
  const c = await ctx.client({ visitor: true });
  assert.equal(c.find((m) => m.t === 'welcome').name, 'Visitor');
  assert.equal(ctx.conn(c).visitor, true);

  // Visitor tier: a guest holder through YEAR's year_hello, like any guest; ECON refuses actions and grants nothing.
  c.send({ t: 'year_hello' });
  const guest = await until(() => ctx.holder(c), 20000, 'guest holder');
  assert.equal(ctx.year.store.db.prepare('SELECT kind FROM holders WHERE id = ?').get(guest).kind, 'guest');
  const vs = await ctx.econHello(c);
  assert.equal(vs.student, false);
  assert.equal((await ctx.econ_(c, { t: 'econ_enrol', courseId: 'geology-1' })).code, 'visitor');
  // (a bag page is not study: a Visitor with no Wolf Bucks is refused for the money, spec 5)
  assert.equal((await ctx.econ_(c, { t: 'econ_page_buy' })).code, 'not_enough_silver');
  assert.deepEqual(ctx.grants(guest), [], 'a Visitor holds no ECON grants');

  // Open sign-up with a non-UNR address: chat attaches the account; YEAR's transition merges the guest (ECON's merge
  // hook runs inside that transaction: econ_merged); the socket is rebound to the account holder; it may study now.
  const signed = await signIn(c, 'Some.Player+x@gmail.com');
  assert.equal(signed.isNew, true);
  const pid = signed.account.pid;
  const account = await until(() => { const h = ctx.holder(c); return h != null && h !== guest ? h : null; }, 20000, 'account holder');
  assert.equal(Number(ctx.year.store.account(pid).id), account);
  await until(() => ctx.year.store.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(guest)?.merged_into === account, 20000, 'guest merged');
  const merged = ctx.year.store.db.prepare('SELECT guest, account FROM econ_merged WHERE guest = ?').get(guest);
  assert.deepEqual({ ...merged }, { guest, account }, 'ECON carried the guest inside YEAR\'s merge');
  const as = await ctx.econHello(c);
  assert.equal(as.student, true);
  assert.notEqual((await ctx.econ_(c, { t: 'econ_enrol', courseId: 'geology-1' })).code, 'visitor');
  assert.equal(ctx.hub.auth.isUnr(pid), false);

  // Late UNR verification: same pid, same holder; ECON's state is untouched; the one-time UNR welcome flag stays
  // pending (ECON does not redeem it in this PR: an open seam for the owner, see the evidence).
  const before = JSON.stringify(ctx.econ.store.stateOf(account));
  c.send({ t: 'unr_verify_start', email: 'someplayer@unr.edu' });
  const vsent = await until(() => c.find((f) => f.t === 'unr_verify' && (f.state === 'code_sent' || f.state === 'error')), 20000, 'unr_verify_start');
  assert.equal(vsent.state, 'code_sent', JSON.stringify(vsent));
  c.send({ t: 'unr_verify_code', email: 'someplayer@unr.edu', code: vsent.code });
  const done = await until(() => c.find((f) => f.t === 'unr_verify' && f !== vsent), 20000, 'unr_verify_code');
  assert.equal(done.state, 'verified', JSON.stringify(done));
  assert.equal(ctx.hub.auth.isUnr(pid), true);
  await sleep(1500); // a YEAR tick (checkAccountTransition) passes
  assert.equal(ctx.holder(c), account, 'verification never rebinds the socket');
  assert.equal(JSON.stringify(ctx.econ.store.stateOf(account)), before, 'verification leaves ECON\'s state alone');
  assert.equal(ctx.hub.auth.hasUnrWelcomePending(pid), true);

  // Sign-out (chat detach, then the hub's new onSignOut): YEAR moves the socket to a fresh guest; the account keeps
  // its ECON state.
  c.send({ t: 'auth_logout' });
  const fresh = await until(() => { const h = ctx.holder(c); return h != null && h !== account ? h : null; }, 20000, 'fresh guest');
  assert.notEqual(fresh, guest);
  assert.equal(ctx.year.store.db.prepare('SELECT kind FROM holders WHERE id = ?').get(fresh).kind, 'guest');
  assert.equal(JSON.stringify(ctx.econ.store.stateOf(account)), before);
  assert.equal((await ctx.econ_(c, { t: 'econ_enrol', courseId: 'geology-1' })).code, 'visitor');
  assert.deepEqual(ctx.econ.store.checkInvariants(), []);
});

test('OPEN_SIGNUP=0 (default): a non-UNR address is refused before any account exists; the guest holder and its ECON state are unchanged', { timeout: 60000 }, async (t) => {
  const ctx = await startStack(t, { STUDENT_GATE: '1' });
  const c = await ctx.client();
  c.send({ t: 'year_hello' });
  const guest = await until(() => ctx.holder(c), 20000, 'guest holder');
  await ctx.econHello(c);
  const before = JSON.stringify(ctx.econ.store.stateOf(guest));
  c.send({ t: 'auth_start', email: 'player@gmail.com', ...TERMS });
  const r = await until(() => c.find((f) => f.t === 'auth' && f.state === 'error'), 20000, 'auth error');
  assert.equal(r.error, 'domain');
  await sleep(1500);
  assert.equal(ctx.holder(c), guest);
  assert.equal(JSON.stringify(ctx.econ.store.stateOf(guest)), before);
  assert.equal(ctx.year.store.db.prepare('SELECT COUNT(*) AS n FROM econ_merged').get().n, 0);
  assert.deepEqual(ctx.econ.store.checkInvariants(), []);
});
