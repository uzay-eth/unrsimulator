// A sign-out must leave nothing of the account on screen, as a test in its exact event order: the real presence server
// (YEAR + ECON through bootYearEcon, ECON_MARKET unset), the real link (src/net/link.js), YEAR's client and the real
// ECON install with no market. Account A (200 Wolf Bucks and a Book Chest) has the Bag open and an action in flight,
// then signs out. link.auth.logout() tells the client at once, before the server has handled it, so a state of A's may
// still arrive: none may show after the sign-out, and at YEAR's re-bind to the new guest nothing of A's is on screen.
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

class WS extends RawWS { constructor(u) { super(u, { headers: { Origin: 'http://127.0.0.1:5173' } }); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (p, ms = 5000, what = 'condition') => { const e = Date.now() + ms; while (Date.now() < e) { if (p()) return; await sleep(10); } throw new Error('timeout: ' + what); };
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };

test('sign-out with an action in flight: no state of the signed-out account shows after the sign-out, and none at the re-bind to the new guest', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'econ-e-'));
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', TICK_HZ: '20', DATA_DIR: dataDir, AMBIENT: '0', AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', YEAR_ENABLED: '1', NO_DAILY_CAP: '1', ECON_ENABLED: '1', QUIET: '1' });
  const srv = await createPresenceServer(cfg);
  const { year, econ: econSrv } = bootYearEcon(srv.hub, cfg.env);
  const dom = setupDom(); const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const mem = new Map(); const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const link = createLink({ url: srv.url, WS, storage, getLook: () => LOOK });
  const net = { get state() { return link.state; }, get url() { return srv.url; }, get auth() { return link.auth; }, on: (e, c) => link.on(e, c), sendExt: (o) => link.state === 'online' && !!link.send(o) };
  const yearClient = createAcademicClient({ net, storage, useLocks: false });
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: yearClient, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {}, getPin: () => null, clearPin() {} }, isMobile: false }, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win, loadMarket: null });
  try {
    link.connect();
    await waitFor(() => link.state === 'online' && yearClient.isServerAuthoritative && econ.state !== null, 5000, 'guest online');
    let code = null; link.on('auth', (m) => { if (m.code) code = m.code; });
    link.auth.start('alice@unr.edu', { terms: 'v1', age: true });
    await waitFor(() => code, 5000, 'code');
    link.auth.code('alice@unr.edu', code, { terms: 'v1', age: true });
    await waitFor(() => link.auth.signedIn && yearClient.getState().holderKind === 'account' && econ.state !== null, 5000, 'signed in');
    econSrv.store.starter(year.store.account(link.auth.account.pid).id);
    link.send({ t: 'econ_hello' });
    await waitFor(() => econ.state?.silver >= 200 && econ.state.items.some((i) => i.kind === 'chest.book'), 5000, "A's 200 WB");
    econ.openInventory();
    assert.match(econ._.inv.el.textContent, /200 Wolf Bucks/, "A's money is in the Bag before the sign-out");
    let leakAfterLogout = null, leakAtGuestRebind = null, rebound = false;
    yearClient.on('change', ({ reason }) => { if (reason === 'signed_out') { rebound = true; leakAtGuestRebind = { silver: econ.state?.silver, bag: econ._.inv.el.textContent }; } });
    econ._.client.on('state', (st) => { if (!link.auth.signedIn && !rebound) leakAfterLogout = { silver: st.silver, bag: econ._.inv.el.textContent }; });
    econ._.client.move(econ.state.items[0].id, 10);
    link.auth.logout();
    await waitFor(() => rebound, 5000, 'the re-bind to the guest');
    assert.equal(leakAfterLogout, null, 'no state shows between the sign-out and the re-bind');
    assert.equal(leakAtGuestRebind.silver, undefined, 'no state at the re-bind');
    assert.doesNotMatch(leakAtGuestRebind.bag, /200 Wolf Bucks/, "A's money is not in the Bag at the re-bind");
    // the new guest's own state follows its hello: the guest's, never A's
    await waitFor(() => econ.state !== null, 5000, "the guest's state");
    assert.equal(yearClient.getState().holderKind, 'guest');
    assert.notEqual(econ.state.silver, 200);
    assert.doesNotMatch(econ._.inv.el.textContent, /200 Wolf Bucks/);
  } finally {
    econ.dispose(); yearClient.dispose(); link.close(); econSrv.close(); year.close(); await srv.stop(); rmSync(dataDir, { recursive: true, force: true });
  }
});
