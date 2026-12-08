// INT1 on the real stack with #360 (main fed0a0a0: one live session per account, the newest wins): the presence server
// with chat's single-session rule, YEAR + ECON (bootYearEcon, ECON_MARKET unset), and per "tab" the real link, YEAR's
// client and the real ECON install. The two tabs share one browser storage (the saved session token), with their own
// tabIds. "Play here" on the replaced card is a page reload (src/ui/replaced.js: location.reload(); src/main.js passes
// no onReload): a new page, so a new link and a new ECON client; the replaced link itself never reconnects.
//  (1) client side: the replaced tab's ECON is torn down with its socket: no state, nothing pending, no frame after (no
//      settle or fallback hello, its unanswered request never resent), no econ_state reaches it;
//  (2) the newest tab gets the account's full econ_state when it joins;
//  (3) replace, then "Play here": the page that came back gets a full, fresh econ_state, and the other tab is the
//      replaced one now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import RawWS from 'ws';
import { createPresenceServer } from '../../server/core/server.js';
import { loadConfig } from '../../server/core/config.js';
import { bootYearEcon } from '../../server/econ/boot.js';
import { createLink } from '../net/link.js';
import { createAcademicClient } from '../year/academics/client.js';
import { installEcon } from './install.js';
import { setupDom } from './testdom.mjs';
import { BUSY_MS, REBIND_FALLBACK_MS } from './client.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (p, ms = 5000, w = 'cond') => { const e = Date.now() + ms; while (Date.now() < e) { if (p()) return; await sleep(5); } throw new Error('timeout: ' + w); };
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };
const CONSENT = { terms: 'v1', age: true };

/** The presence server with #360's single session, YEAR and ECON; page() is one page load (one browser storage). */
async function stack(tag) {
  const dataDir = mkdtempSync(join(tmpdir(), tag));
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', TICK_HZ: '20', DATA_DIR: dataDir, AMBIENT: '0', AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', YEAR_ENABLED: '1', NO_DAILY_CAP: '1', ECON_ENABLED: '1', QUIET: '1' });
  const srv = await createPresenceServer(cfg);
  const { year, econ: econSrv } = bootYearEcon(srv.hub, cfg.env);
  const mem = new Map(), storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const pages = [];
  /** One page load: its own sockets (every frame sent and received is recorded), link, YEAR client and ECON. */
  function page(name) {
    const p = { name, sent: [], got: [], block: null, sockets: [] };
    class WS extends RawWS {
      constructor(u) {
        super(u, { headers: { Origin: 'http://127.0.0.1:5173' } });
        p.sockets.push(this);
        this.on('close', (code, reason) => { this.closed = { code, reason: String(reason || '') }; });
      }
      /** The network loses this socket for the page (its close reaches the link) while the server still holds it. */
      lose() { this.onclose?.({ code: 1006 }); }
      send(d, ...r) {
        const m = typeof d === 'string' ? JSON.parse(d) : null;
        if (m && p.block?.(m)) { p.sent.push({ ...m, blocked: true, at: Date.now() }); return; } // lost on the way
        if (m) p.sent.push({ ...m, at: Date.now() });
        return super.send(d, ...r);
      }
      set onmessage(fn) {
        super.onmessage = fn && ((ev) => { try { const m = JSON.parse(ev.data); if (m?.t) p.got.push({ t: m.t, at: Date.now() }); } catch {} fn(ev); });
      }
      get onmessage() { return super.onmessage; }
    }
    const dom = setupDom(); const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
    p.link = createLink({ url: srv.url, WS, storage, getLook: () => LOOK });
    const net = { get state() { return p.link.state; }, get url() { return srv.url; }, get auth() { return p.link.auth; }, on: (e, c) => p.link.on(e, c), sendExt: (o) => p.link.state === 'online' && !!p.link.send(o) };
    p.yc = createAcademicClient({ net, storage, useLocks: false });
    p.econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: p.yc, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false }, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win, loadMarket: null });
    p.client = p.econ._.client;
    p.states = [];
    p.client.on('state', (st) => p.states.push({ silver: st.silver, at: Date.now() }));
    p.close = () => { p.econ.dispose(); p.yc.dispose(); p.link.close(); };
    pages.push(p);
    return p;
  }
  const stop = async () => {
    for (const p of pages) { try { p.close(); } catch {} }
    econSrv.close(); year.close(); await srv.stop();
    rmSync(dataDir, { recursive: true, force: true });
  };
  return { srv, year, econSrv, page, pages, stop };
}

test('real stack, #360: a replaced tab\'s ECON goes quiet; the newest gets the full state; "Play here" takes it back fresh', async () => {
  const { srv, year, econSrv, page, pages, stop } = await stack('econ-int1-');
  const econFrames = (p, since) => p.sent.filter((m) => m.at >= since && m.t.startsWith('econ_'));
  try {
    // tab A: signs in, has 5000 WB
    const A = page('A');
    A.link.connect();
    await waitFor(() => A.link.state === 'online' && A.econ.state !== null, 5000, 'A guest');
    let code = null; A.link.on('auth', (m) => { if (m.code) code = m.code; });
    A.link.auth.start('alice@unr.edu', CONSENT);
    await waitFor(() => code, 5000, 'code');
    A.link.auth.code('alice@unr.edu', code, CONSENT);
    await waitFor(() => A.link.auth.signedIn && A.yc.getState().holderKind === 'account' && A.econ.state !== null, 5000, 'A signed in');
    const holder = year.store.account(A.link.auth.account.pid).id;
    assert.ok(econSrv.store.grant(holder, 'chest.book', 1, { ledgerKind: 'admin', system: true, silver: 5000 }).ok);
    A.link.send({ t: 'econ_hello' });
    await waitFor(() => A.econ.state?.silver >= 5000, 5000, 'A 5000 WB');
    const full = { silver: A.econ.state.silver, pages: A.econ.state.pages, items: A.econ.state.items.length };
    // A buys a page; the request is lost on the way (never reaches the server): it stays pending, its key busy
    A.block = (m) => m.t === 'econ_page_buy';
    assert.ok(A.client.pageBuy({ page: 1 }));
    assert.equal(A.client.pending.length, 1);

    // tab B opens (same browser: the saved session token; its own tabId): the server replaces A
    const tB = Date.now();
    const B = page('B');
    B.link.connect();
    await waitFor(() => A.link.stopped === 'session_replaced', 5000, 'A replaced');
    const tA = Date.now();
    // (1) A's ECON is torn down with its socket
    assert.equal(A.link.state, 'off');
    assert.ok(A.got.some((f) => f.t === 'session_replaced'), 'the server said session_replaced to A');
    assert.equal(A.econ.state, null, 'A shows nothing of the account');
    assert.equal(A.client.pending.length, 0, 'A\'s pending request is dropped');
    assert.equal(A.client.isBusy('page'), false);
    assert.equal(A.client.canAct, false);
    assert.equal(A.client.pageBuy({ page: 1 }), null, 'A can send nothing');
    // (2) B, the newest, gets the account's full econ_state on its join
    await waitFor(() => B.link.auth.signedIn && B.econ.state !== null && B.client.canAct, 5000, 'B joined with its state');
    assert.deepEqual({ silver: B.econ.state.silver, pages: B.econ.state.pages, items: B.econ.state.items.length }, full, 'B: the account\'s full state');
    assert.ok(B.got.some((f) => f.t === 'econ_state' && f.at >= tB));
    // A stays quiet past the fallback and past BUSY_MS: no hello (fallback, settle or lock), its lost buy never resent
    await sleep(BUSY_MS + 1000);
    assert.deepEqual(econFrames(A, tA), [], 'no ECON frame from A after the replace');
    assert.equal(A.sent.filter((m) => m.t === 'econ_page_buy').length, 1, 'the buy was tried once, never again');
    assert.equal(A.states.filter((s) => s.at >= tA).length, 0, 'no econ_state applied on A after the replace');
    assert.equal(A.econ.state, null);
    assert.equal(econSrv.store.stateOf(holder).pages, 1, 'the lost buy never happened on the server');
    assert.equal(econSrv.store.stateOf(holder).silver, full.silver, 'nothing charged');

    // (3) "Play here" on A: a page reload (a new link and a new ECON client; A's old ones are gone with the page)
    A.close();
    const tP = Date.now();
    const A2 = page('A2');
    A2.link.connect();
    await waitFor(() => B.link.stopped === 'session_replaced', 5000, 'B replaced now');
    assert.equal(B.econ.state, null, 'B shows nothing now');
    assert.equal(B.client.pending.length, 0);
    assert.equal(B.client.canAct, false);
    await waitFor(() => A2.link.auth.signedIn && A2.econ.state !== null && A2.client.canAct, 5000, 'A2 joined with its state');
    assert.deepEqual({ silver: A2.econ.state.silver, pages: A2.econ.state.pages, items: A2.econ.state.items.length }, full, 'A2: a full, fresh state');
    assert.equal(A2.client.pending.length, 0, 'nothing carried over');
    assert.ok(A2.got.some((f) => f.t === 'econ_state' && f.at >= tP));
    const tB2 = Date.now();
    await sleep(2500); // past the fallback: B sends nothing
    assert.deepEqual(econFrames(B, tB2), [], 'no ECON frame from B after its replace');
    // A2 acts normally, once
    assert.ok(A2.client.pageBuy({ page: 1 }));
    await waitFor(() => A2.econ.state?.pages === 2 && !A2.client.isBusy('page'), 5000, 'A2 bought page II');
    assert.equal(econSrv.store.stateOf(holder).silver, full.silver - 2000, 'charged once');
  } finally { await stop(); }
});

test('real stack, #360: the same-tab reconnect (the server retires the old socket with 1000 "reconnect") ends the wait', async () => {
  const { year, econSrv, page, stop } = await stack('econ-int1-rc-');
  try {
    const A = page('A');
    A.link.connect();
    await waitFor(() => A.link.state === 'online' && A.econ.state !== null, 5000, 'guest');
    let code = null; A.link.on('auth', (m) => { if (m.code) code = m.code; });
    A.link.auth.start('alice@unr.edu', CONSENT);
    await waitFor(() => code, 5000, 'code');
    A.link.auth.code('alice@unr.edu', code, CONSENT);
    await waitFor(() => A.link.auth.signedIn && A.yc.getState().holderKind === 'account' && A.econ.state !== null, 5000, 'A signed in');
    const holder = year.store.account(A.link.auth.account.pid).id;
    assert.ok(econSrv.store.grant(holder, 'chest.book', 1, { ledgerKind: 'admin', system: true, silver: 5000 }).ok);
    A.link.send({ t: 'econ_hello' });
    await waitFor(() => A.econ.state?.silver >= 5000, 5000, '5000 WB');
    const silver = A.econ.state.silver;
    let auths = [];
    A.link.on('auth', (m) => { if (m.state === 'signed_in' || m.state === 'signed_out') auths.push({ ...m, at: Date.now() }); });
    // the page loses its socket; the server still holds it (half open). The link reconnects with the same tabId and
    // the saved session: the server retires the old socket quietly (1000 'reconnect'), no session_replaced
    const old = A.sockets[A.sockets.length - 1];
    old.lose();
    assert.equal(A.econ.state, null, 'the drop clears ECON');
    await waitFor(() => A.link.state === 'online' && A.sockets.length >= 2, 8000, 'reconnected');
    await waitFor(() => old.closed, 5000, 'the server closed the old socket');
    assert.deepEqual(old.closed, { code: 1000, reason: 'reconnect' }, 'the same-tab path: 1000 reconnect');
    assert.equal(A.link.stopped, null, 'not stopped');
    assert.ok(!A.got.some((f) => f.t === 'session_replaced'), 'no session_replaced to this tab');
    assert.ok(auths.some((m) => m.state === 'signed_in'), 'the reconnect\'s auth frame started the wait');
    const tAuth = auths[auths.length - 1].at;
    // the wait ends (YEAR's re-bind, else the fallback) and the account's state comes back on the new socket
    await waitFor(() => A.econ.state !== null && A.client.canAct, REBIND_FALLBACK_MS + 2000, 'the wait ended');
    assert.ok(Date.now() - tAuth <= REBIND_FALLBACK_MS + 2000, 'within the fallback');
    assert.equal(A.econ.state.silver, silver, 'the account\'s state');
    assert.equal(A.yc.getState().holderKind, 'account');
    // the old socket's retirement on the server (its leave hooks) does not undo the new socket's ECON: an action works
    await sleep(500);
    assert.ok(A.client.pageBuy({ page: 1 }));
    await waitFor(() => A.econ.state?.pages === 2 && !A.client.isBusy('page'), 5000, 'page II bought on the new socket');
    assert.equal(econSrv.store.stateOf(holder).silver, silver - 2000);
  } finally { await stop(); }
});
