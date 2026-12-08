// Rule CI1 (the wait after an auth change) on the real stack: the presence server (YEAR + ECON through bootYearEcon,
// ECON_MARKET unset), the real link (src/net/link.js), YEAR's client and the real ECON install with no market.
// Two cases, in their exact event order:
//  (e) a sign-out during a reconnect's handshake: no state of the signed-out account renders;
//  (c) a sign-in then a sign-out before YEAR's tick (YEAR never re-binds): not wedged, the guest's state shows within
//      the fallback.
// And the A -> sign-out -> A round trip ends with A's state.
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
import { REBIND_FALLBACK_MS } from './client.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (p, ms = 5000, w = 'cond') => { const e = Date.now() + ms; while (Date.now() < e) { if (p()) return; await sleep(5); } throw new Error('timeout: ' + w); };
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };
const CONSENT = { terms: 'v1', age: true };

/** The real stack; WS may be a subclass (repro E counts the hellos it sends). */
async function stack(tag, WS) {
  const dataDir = mkdtempSync(join(tmpdir(), tag));
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', TICK_HZ: '20', DATA_DIR: dataDir, AMBIENT: '0', AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', YEAR_ENABLED: '1', NO_DAILY_CAP: '1', ECON_ENABLED: '1', QUIET: '1' });
  const srv = await createPresenceServer(cfg);
  const { year, econ: econSrv } = bootYearEcon(srv.hub, cfg.env);
  const mem = new Map(), storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const dom = setupDom(); const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const link = createLink({ url: srv.url, WS, storage, getLook: () => LOOK });
  const net = { get state() { return link.state; }, get url() { return srv.url; }, get auth() { return link.auth; }, on: (e, c) => link.on(e, c), sendExt: (o) => link.state === 'online' && !!link.send(o) };
  const yc = createAcademicClient({ net, storage, useLocks: false });
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: yc, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false }, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win, loadMarket: null });
  const close = async () => { econ.dispose(); yc.dispose(); link.close(); econSrv.close(); year.close(); await srv.stop(); rmSync(dataDir, { recursive: true, force: true }); };
  return { srv, year, econSrv, link, yc, econ, close };
}
// the Bag's "Loading your save…" line is shown (it stays in the DOM, hidden, once a state has come)
const bagLoading = (econ) => { const e = econ._.inv.el.querySelector('.econ-empty'); return !!e && !e.hidden && /Loading your save/.test(e.textContent); };

test('a sign-out during a reconnect\'s handshake renders no state of the signed-out account', async () => {
  let opens = 0, onReconnectHello = null;
  class WS extends RawWS {
    constructor(u) { super(u, { headers: { Origin: 'http://127.0.0.1:5173' } }); }
    send(d, ...r) { const res = super.send(d, ...r); if (typeof d === 'string' && d.includes('"t":"hello"') && ++opens === 2) onReconnectHello?.(); return res; }
  }
  const { srv, year, econSrv, link, yc, econ, close } = await stack('econ-ci1-e-', WS);
  try {
    link.connect();
    await waitFor(() => link.state === 'online' && yc.isServerAuthoritative && econ.state !== null, 5000, 'guest');
    let code = null; link.on('auth', (m) => { if (m.code) code = m.code; });
    link.auth.start('alice@unr.edu', CONSENT);
    await waitFor(() => code, 5000, 'code');
    link.auth.code('alice@unr.edu', code, CONSENT);
    await waitFor(() => link.auth.signedIn && yc.getState().holderKind === 'account' && econ.state !== null, 5000, 'alice');
    econSrv.store.starter(year.store.account(link.auth.account.pid).id);
    link.send({ t: 'econ_hello' });
    await waitFor(() => econ.state?.silver >= 200, 5000, '200 WB');
    econ.openInventory();
    let loggedOut = false; const leaks = [];
    econ._.client.on('state', (st) => { if (loggedOut && st.silver >= 200) leaks.push({ silver: st.silver, signedIn: link.auth.signedIn, canAct: econ._.client.canAct, bagHas200: /200 Wolf Bucks/.test(econ._.inv.el.textContent) }); });
    onReconnectHello = () => { loggedOut = true; link.auth.logout(); };
    for (const c of srv.hub.conns.values()) c.ws.close(1011);
    // the server took the logout before the reconnect's hello.auth and never answers it: the link replaces the socket
    // after its OUT_WAIT_MS (4 s); the new socket is the guest's (12 s here for a loaded machine)
    await waitFor(() => loggedOut && link.state === 'online' && yc.getState().holderKind === 'guest' && econ.state !== null, 12000, 'guest');
    assert.deepEqual(leaks, [], 'no state of the signed-out account renders');
    assert.equal(link.auth.signedIn, false);
    assert.notEqual(econ.state.silver, 200, 'the guest\'s own state');
    assert.doesNotMatch(econ._.inv.el.textContent, /200 Wolf Bucks/);
    assert.equal(econ._.client.canAct, true, 'the guest can act');
  } finally { await close(); }
});

test('a sign-in then a sign-out before YEAR\'s tick is not wedged; the guest\'s state shows within the fallback', async () => {
  const { year, link, yc, econ, close } = await stack('econ-ci1-c-', class extends RawWS { constructor(u) { super(u, { headers: { Origin: 'http://127.0.0.1:5173' } }); } });
  try {
    link.connect();
    await waitFor(() => link.state === 'online' && yc.isServerAuthoritative && econ.state !== null, 5000, 'guest');
    const guestSilver = econ.state.silver;
    let code = null, lastAuth = 0;
    link.on('auth', (m) => { if (m.code) code = m.code; if (m.state === 'signed_in' || m.state === 'signed_out') lastAuth = Date.now(); if (m.state === 'signed_in') link.auth.logout(); });
    link.auth.start('alice@unr.edu', CONSENT);
    await waitFor(() => code, 5000, 'code');
    link.auth.code('alice@unr.edu', code, CONSENT);
    await sleep(400);
    const guestId = year.store.db.prepare("SELECT id FROM holders WHERE kind = 'guest'").get().id;
    year.syncHolder(guestId, 'npc');
    link.send({ t: 'econ_hello' });
    await sleep(200);
    econ.openInventory();
    assert.ok(lastAuth > 0, 'the sign-in and the sign-out happened');
    // the old client stayed at state null, canAct false, "Loading your save…" here for good; now the wait ends at the
    // latest REBIND_FALLBACK_MS after the last auth change, and the hello brings the guest's state
    await waitFor(() => econ.state !== null, REBIND_FALLBACK_MS + 1500, 'the guest\'s state after the fallback');
    assert.ok(Date.now() - lastAuth <= REBIND_FALLBACK_MS + 1500, 'within the fallback');
    assert.equal(link.auth.signedIn, false);
    assert.equal(yc.getState().holderKind, 'guest');
    assert.equal(econ.state.silver, guestSilver, 'the guest\'s own state');
    assert.equal(econ._.client.canAct, true, 'not wedged: the guest can act');
    assert.ok(econ._.client.sort(), 'an action goes');
    assert.equal(bagLoading(econ), false, 'the Bag is not stuck on "Loading your save…"');
  } finally { await close(); }
});

test('A -> sign-out -> A: the round trip ends with A\'s state', async () => {
  const { year, econSrv, link, yc, econ, close } = await stack('econ-ci1-aa-', class extends RawWS { constructor(u) { super(u, { headers: { Origin: 'http://127.0.0.1:5173' } }); } });
  try {
    link.connect();
    await waitFor(() => link.state === 'online' && yc.isServerAuthoritative && econ.state !== null, 5000, 'guest');
    let code = null; link.on('auth', (m) => { if (m.code) code = m.code; });
    const signIn = async () => {
      code = null;
      link.auth.start('alice@unr.edu', CONSENT);
      await waitFor(() => code, 5000, 'code');
      link.auth.code('alice@unr.edu', code, CONSENT);
    };
    await signIn();
    await waitFor(() => link.auth.signedIn && yc.getState().holderKind === 'account' && econ.state !== null, 5000, 'alice');
    const pid = link.auth.account.pid;
    econSrv.store.starter(year.store.account(pid).id);
    link.send({ t: 'econ_hello' });
    await waitFor(() => econ.state?.silver >= 200, 5000, '200 WB');
    econ.openInventory();
    const aSilver = econ.state.silver;
    // sign out and straight back in as A (the code round trip is a few ms: YEAR's tick may or may not come between)
    link.auth.logout();
    assert.equal(econ.state, null, 'the sign-out clears ECON at once');
    await signIn();
    await waitFor(() => link.auth.signedIn && link.auth.account?.pid === pid, 5000, 'alice again');
    await waitFor(() => econ.state !== null && yc.getState().holderKind === 'account', REBIND_FALLBACK_MS + 3000, 'A\'s state again');
    // stays A's: a later state of another holder would replace it, so look once more after the fallback has passed
    await sleep(REBIND_FALLBACK_MS + 300);
    assert.equal(yc.getState().holderKind, 'account');
    assert.ok(econ.state, 'not wedged');
    assert.equal(econ.state.silver, aSilver, 'A\'s Wolf Bucks');
    assert.ok(econ.state.items.some((i) => i.kind === 'chest.book'), 'A\'s Book Chest');
    assert.match(econ._.inv.el.textContent, new RegExp(`${aSilver} Wolf Bucks`));
    assert.equal(econ._.client.canAct, true);
  } finally { await close(); }
});
