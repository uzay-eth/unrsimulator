// ECON across a sign-in and a sign-out on one socket, against the real server (spec 9 `retired`): chat
// signs a socket in or out at once, YEAR re-binds its holder only on its next frame or tick, and in between every
// econ_* action is refused with `retired`. The real ECON client (installEcon on the ECON test DOM) over a real
// WebSocket, the real chat module (AUTH_ENABLED, the dev mailer's echoed code), YEAR and ECON from this tree, in a
// temporary data dir. Checks, for each change: from the chat's auth frame until YEAR applies it the client shows no data
// of the old holder and sends nothing (client : its identity reset); a frame sent in that window (raw, by this
// check) is answered `retired`; an action already on its way when the change happened is answered `retired` and says
// nothing; nothing stays pending or busy; once YEAR applies the change the client says econ_hello for the new holder
// by itself, its econ_state arrives, and the next action acts on the new holder. What only a hello runs is
// made visible: ECON's launch time is moved a day ahead (raw SQL on econ_meta, setup only), so the account and the
// fresh guest count as players from before the launch and get the 100 Wolf Bucks welcome on their hello (spec 6.6).
// Not part of npm test.
//   node tools/econ-live-auth.mjs [--port=19340]
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createPresenceServer } from '../server/core/server.js';
import { loadConfig } from '../server/core/config.js';
import { loadYearCampus } from '../server/year/campus.js';
import { bootYearEcon } from '../server/econ/boot.js';
import { PROTOCOL_VERSION } from '../shared/protocol.js';
import { TERMS_VERSION } from '../shared/chat-terms.js';
import { WELCOME_SILVER } from '../shared/econ.js';
import { setupDom } from '../src/econ/testdom.mjs';
import { installEcon } from '../src/econ/install.js';
import { errorText } from '../src/econ/errors.js';
import { makeReq } from '../src/econ/client.js';

const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '--port=0').slice(7));
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };
const RETIRED = errorText('retired');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(...a);

async function until(fn, ms = 20000, what = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(10); }
  throw new Error('timeout waiting for ' + what);
}

// ---- the server: chat (auth, dev mailer echo) + YEAR + ECON, as server/econ/econ.test.js startAuthServer
const dir = mkdtempSync(path.join(tmpdir(), 'econ-live-auth-'));
let clock = Date.UTC(2026, 8, 10, 18, 0, 0);
const cfg = loadConfig({ PORT: String(PORT), HOST: '127.0.0.1', QUIET: '1', DATA_DIR: dir, AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', AMBIENT_CHAT: '0' });
const srv = await createPresenceServer(cfg, { huntModule: false, ambientModule: false, simModule: false, now: () => clock });
clearInterval(srv.hub._tickTimer); // YEAR applies a sign-in or sign-out on our tickOnce, so the window is ours to hold open
assert.ok(srv.hub.chat, 'the real chat module');
const { year: yearSrv, econ: econSrv } = bootYearEcon(srv.hub, { ...cfg.env, YEAR_ENABLED: '1', ECON_ENABLED: '1' }, {
  yearOpts: { force: true, dbFile: path.join(dir, 'year.sqlite'), campus: loadYearCampus(), now: () => clock, classDurationMs: 0, classCooldownMs: 0 },
  econOpts: { now: () => clock },
});
const advance = (ms) => { clock += ms; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; };
say('server', srv.url, '(chat with sign-in, YEAR, ECON from this tree; data in a temp dir)');

// ---- the client: net with auth from the chat's auth frames, YEAR's state (and its reason) from year_state
const inbox = [];
const sent = [];
const handlers = new Map();
const emit = (ev, d) => { for (const cb of [...(handlers.get(ev) || [])]) cb(d); };
const ws = new WebSocket(srv.url);
const raw = (o) => { sent.push(o); ws.send(JSON.stringify(o)); };
const net = {
  state: 'connecting', url: srv.url, players: new Map(), auth: { account: null }, id: null,
  sendExt(o) { if (net.state !== 'online') return false; raw(o); return true; },
  on(ev, cb) { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev).add(cb); return () => handlers.get(ev)?.delete(cb); },
};
const yHandlers = new Map();
const yEmit = (ev, d) => { for (const cb of [...(yHandlers.get(ev) || [])]) cb(d); };
let yState = { online: false, serverAuthoritative: false, level: 1, department: null, needsDeclaration: false, coursesCompleted: [], credits: 0 };
const year = {
  getState: () => ({ ...yState }),
  on(ev, cb) { if (!yHandlers.has(ev)) yHandlers.set(ev, new Set()); yHandlers.get(ev).add(cb); return () => yHandlers.get(ev)?.delete(cb); },
  declareDepartment() { return false; },
};
ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 })));
ws.on('message', (data, bin) => {
  if (bin) return;
  const m = JSON.parse(String(data));
  inbox.push(m);
  if (m.t === 'welcome') { net.id = m.id; net.state = 'online'; emit('state', 'online'); }
  if (m.t === 'auth') {
    if (m.state === 'signed_in') net.auth = { ...net.auth, account: m.account };
    if (m.state === 'signed_out') net.auth = { ...net.auth, account: null };
    emit('auth', m);
  }
  if (m.t === 'year_state') {
    const prev = yState;
    yState = { ...yState, online: true, serverAuthoritative: true, holderKind: m.holderKind, level: m.level, department: m.department, needsDeclaration: !!m.needsDeclaration };
    yEmit('change', { state: yState, prev, reason: m.reason || null }); // as src/year/academics/client.js
  }
  emit('message', m);
});

const dom = setupDom();
const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
const toasts = [];
const ui = { showToast: (t) => { toasts.push(t); say('  toast:', JSON.stringify(t)); }, update() {}, closeMap() {} };
const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin: (p) => p }, isMobile: false };
const econ = installEcon({ net, world }, api, ui, { doc: dom.doc, win: dom.win });
const { client } = econ._;
const es = econSrv.store;
const ys = yearSrv.store;
const conn = () => srv.hub.conns.get(net.id);
const holder = () => yearSrv.holderIdOf(conn());
const hellos = () => sent.filter((m) => m.t === 'econ_hello').length;
const kindQty = (st, kind) => (st?.items || []).filter((i) => i.kind === kind).reduce((n, i) => n + (i.qty || 1), 0);
const resultOf = (req) => until(() => inbox.find((m) => m.t === 'econ_result' && m.req === req), 20000, 'econ_result ' + req);

/** Chat sign-in (auth_start, auth_code with the echoed code). YEAR has not applied it until the next tick. */
async function signIn(email) {
  const n = inbox.length;
  raw({ t: 'auth_start', email, terms: TERMS_VERSION, age: true });
  const code = await until(() => inbox.slice(n).find((m) => m.t === 'auth' && (m.state === 'code_sent' || m.state === 'error')), 20000, 'code_sent');
  assert.equal(code.state, 'code_sent', JSON.stringify(code));
  raw({ t: 'auth_code', email, code: code.code, terms: TERMS_VERSION, age: true });
}

await until(() => net.id, 20000, 'welcome');
raw({ t: 'year_hello' });
await until(() => client.state, 20000, 'econ_state after the client\'s own econ_hello');
const g = holder();
say('1. a guest (holder', g + '); the client said econ_hello itself:', hellos());
assert.equal(hellos(), 1);

// the guest declares a major (as a player at Level 5 would; the server fills its study tasks on the next econ_hello)
// and gets two books
ys.grantDeed(g, 'q:live-level', 5000, 0, clock);
yearSrv.syncHolder(g, 'live');
await until(() => year.getState().level >= 5, 20000, 'level 5');
advance(1000); raw({ t: 'year_declare', deptId: 'geology' });
await until(() => client.state?.items?.some((it) => it.kind === 'chest.book'), 20000, 'the starter');
es.grant(g, 'book.math', 2, { ledgerKind: 'admin', system: true });
advance(1100); await resultOf(client.sort()); // an action's econ_state carries the grant
await until(() => kindQty(client.state, 'book.math') === 2, 20000, 'the guest\'s books');
const gBook = client.state.items.find((i) => i.kind === 'book.math');
const guestSilver = client.state.silver;
// setup: every holder counts as one from before the launch, so each gets its welcome at its first settle (that
// settle may come before its econ_hello, so the first econ_state can already carry it). The launch marker
// is the holder id (spec 6.6: holders.id <= econ_meta.welcome_max_holder, the highest id at launch), so the
// ceiling is raised; the launch time is moved too, for a server that still reads it
yearSrv.store.db.prepare("UPDATE econ_meta SET v = ? WHERE k = 'econ_launch_at'").run(String(clock + 86_400_000));
yearSrv.store.db.prepare("INSERT INTO econ_meta (k, v) VALUES ('welcome_max_holder', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(String(1e9));
say('   declared geology (the starter is in the Bag; tasks come on the next econ_hello:', client.state.tasks.length + '); 2 book.math');

// ---- 2. sign in; an econ action the moment chat says signed_in, before YEAR applies it
await signIn('live.signin@unr.edu');
await until(() => net.auth.account, 20000, 'signed_in');
let n = toasts.length;
const s0 = sent.length;
assert.equal(client.state, null, 'the guest\'s data is not shown for the account');
const req1 = client.destroy(gBook.id, 1);
assert.equal(req1, null, 'the client sends nothing before YEAR re-binds the socket');
// the server's side of the window: the same frame sent raw on this socket is refused
const rawReq = makeReq();
raw({ t: 'econ_destroy', req: rawReq, itemId: gBook.id, qty: 1 });
const r1 = await resultOf(rawReq);
await sleep(50);
say('2. signed in (chat): no data shown, the client\'s destroy is refused locally; the same frame raw ->', JSON.stringify({ ok: r1.ok, code: r1.code }), '| toasts', JSON.stringify(toasts.slice(n)));
assert.deepEqual([r1.ok, r1.code], [false, 'retired']);
assert.deepEqual(sent.slice(s0).map((m) => m.t), ['econ_destroy'], 'only the raw frame went');
assert.deepEqual(toasts.slice(n), [], 'an answer to a frame the client did not send says nothing');
assert.notEqual(RETIRED, errorText('no_such_code_at_all'), 'retired has its own sentence');
assert.equal(client.pending.length, 0, 'nothing pending');
assert.equal(client.isBusy('destroy:' + gBook.id), false, 'not busy');
assert.equal(kindQty(es.stateOf(g), 'book.math'), 2, 'the guest\'s books are untouched');

// YEAR applies it (the guest merges into the account); the client says hello for the new holder by itself
let h0 = hellos(); n = inbox.length;
srv.hub.tickOnce();
const a = await until(() => { const id = holder(); return id && id !== g && ys.stateOf(id)?.kind === 'account' && id; }, 20000, 'the account holder');
await until(() => inbox.slice(n).some((m) => m.t === 'year_state' && m.reason === 'account_merged'), 20000, 'year_state account_merged');
await until(() => kindQty(client.state, 'book.math') === 2, 20000, 'the account\'s econ_state (pushed on YEAR\'s re-bind)');
await sleep(300);
say('   YEAR applied it: the account\'s econ_state is in (the books came with the merge) | econ_hello since:', hellos() - h0);
await until(() => hellos() > h0, 5000, 'the client\'s econ_hello for the account');
await until(() => client.state.silver === guestSilver + WELCOME_SILVER, 5000, 'the account\'s welcome (paid at its first settle, on or before its econ_hello)');
say('   the client said econ_hello for account', a + ':', hellos() - h0, '| its welcome is paid: Wolf Bucks', guestSilver, '->', client.state.silver);
const aBook = client.state.items.find((i) => i.kind === 'book.math');
const req2 = client.destroy(aBook.id, 1);
const r2 = await resultOf(req2);
assert.equal(r2.ok, true, JSON.stringify(r2));
await until(() => kindQty(client.state, 'book.math') === 1, 20000, 'the destroy shown');
say('   the next action acts on the account: destroy ->', JSON.stringify({ ok: r2.ok }), '| Bag: 1 book.math');

// ---- 3. sign out; an econ action straight after, before YEAR applies it
advance(1100); // the per-holder rate bucket
n = toasts.length;
const before = JSON.stringify(es.stateOf(a));
raw({ t: 'auth_logout' });
const req3 = client.destroy(aBook.id, 1); // the chat's signed_out has not reached the client yet: this one goes
assert.ok(req3);
const r3 = await resultOf(req3);
await until(() => inbox.some((m) => m.t === 'auth' && m.state === 'signed_out'), 20000, 'signed_out');
await sleep(50);
assert.equal(client.state, null, 'the account\'s data is not shown for the guest');
assert.equal(client.destroy(aBook.id, 1), null, 'nothing goes before YEAR re-binds');
say('3. signed out (chat); destroy at once ->', JSON.stringify({ ok: r3.ok, code: r3.code }), '| toasts', JSON.stringify(toasts.slice(n)));
assert.deepEqual([r3.ok, r3.code], [false, 'retired']);
// the sign-out drops what was unanswered (another holder speaks on this socket): its late answer says nothing
assert.ok(toasts.slice(n).every((t) => t === RETIRED), 'no other line');
assert.equal(client.pending.length, 0, 'nothing pending');
assert.equal(JSON.stringify(es.stateOf(a)), before, 'the signed-out account is untouched');
h0 = hellos(); n = inbox.length;
srv.hub.tickOnce();
const g2 = await until(() => { const id = holder(); return id && id !== a && id; }, 20000, 'the fresh guest');
await until(() => inbox.slice(n).some((m) => m.t === 'year_state' && m.reason === 'signed_out'), 20000, 'year_state signed_out');
await until(() => hellos() > h0, 20000, 'the client\'s econ_hello for the fresh guest');
await until(() => kindQty(client.state, 'book.math') === 0 && client.state.silver === WELCOME_SILVER, 5000, 'the fresh guest\'s econ_state with its welcome (paid at its first settle, on or before its econ_hello)');
say('   YEAR applied it: fresh guest', g2, '| econ_hello sent by the client:', hellos() - h0, '| Bag: no book.math; Wolf Bucks', client.state.silver, '(its welcome)');
const r4 = await resultOf(client.destroy(aBook.id, 1));
assert.deepEqual([r4.ok, r4.code], [false, 'no_item'], 'the account\'s book is out of reach');
say('   the next action acts on the fresh guest: destroy of the account\'s book ->', JSON.stringify({ ok: r4.ok, code: r4.code }));
assert.equal(client.pending.length, 0);

say('\nall toasts:', JSON.stringify(toasts, null, 1));
say('\necon-live-auth: every check passed');
econ.dispose();
ws.close();
econSrv.close(); yearSrv.close(); await srv.stop();
rmSync(dir, { recursive: true, force: true });
process.exit(0);
