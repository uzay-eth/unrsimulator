// Two sign-out cases, as tests in their exact event order: the real presence server (YEAR + ECON through bootYearEcon,
// ECON_MARKET unset), the real link, YEAR's client and the real ECON install with no market.
//  (e) A guest signs in; on YEAR's kind change to the account the player signs out. The account_merged re-bind of the
//      account comes after the local sign-out: it may not end the wait, and no state of the account may apply (CI2-1).
//  (c) Socket 2 opens; the player signs out; socket 2 dies before welcome (the link stays 'retrying', no state event).
//      The sent sign-out belongs to socket 2: socket 3 comes online with no wedge, and the guest's state shows (CI2-2).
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
class OriginWS extends RawWS { constructor(u) { super(u, { headers: { Origin: 'http://127.0.0.1:5173' } }); } }
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };
const CONSENT = { terms: 'v1', age: true };
const mkStore = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

async function server(tag) {
  const dataDir = mkdtempSync(join(tmpdir(), tag));
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', TICK_HZ: '20', DATA_DIR: dataDir, AMBIENT: '0', AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', YEAR_ENABLED: '1', NO_DAILY_CAP: '1', ECON_ENABLED: '1', QUIET: '1' });
  const srv = await createPresenceServer(cfg);
  const { year, econ: econSrv } = bootYearEcon(srv.hub, cfg.env);
  return { srv, year, econSrv, stop: async () => { econSrv.close(); year.close(); await srv.stop(); rmSync(dataDir, { recursive: true, force: true }); } };
}
/** alice signs in on a seed link (her starter: 200 WB and a Book Chest), then that link closes. */
async function seedAlice({ srv, year, econSrv }, storage) {
  const seed = createLink({ url: srv.url, WS: OriginWS, storage, getLook: () => LOOK });
  let code = null; seed.on('auth', (m) => { if (m.code) code = m.code; });
  seed.connect(); await waitFor(() => seed.state === 'online');
  seed.auth.start('alice@unr.edu', CONSENT); await waitFor(() => code);
  seed.auth.code('alice@unr.edu', code, CONSENT); await waitFor(() => seed.auth.signedIn);
  econSrv.store.starter(year.store.account(seed.auth.account.pid).id);
  seed.close();
}
function client(srv, WS, storage) {
  const dom = setupDom(); const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const link = createLink({ url: srv.url, WS, storage, getLook: () => LOOK });
  const net = { get state() { return link.state; }, get url() { return srv.url; }, get auth() { return link.auth; }, on: (e, c) => link.on(e, c), sendExt: (o) => link.state === 'online' && !!link.send(o) };
  const yc = createAcademicClient({ net, storage, useLocks: false });
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: yc, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false }, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win, loadMarket: null });
  return { link, yc, econ, close: () => { econ.dispose(); yc.dispose(); link.close(); } };
}
const bagLoading = (econ) => { const e = econ._.inv.el.querySelector('.econ-empty'); return !!e && !e.hidden && /Loading your save/.test(e.textContent); };

test('(e) a sign-out on YEAR\'s kind change to the account: the account_merged re-bind after it applies no state of the account', async () => {
  const s = await server('ci2-e-');
  try {
    await seedAlice(s, mkStore());
    const { link, yc, econ, close } = client(s.srv, OriginWS, mkStore());
    try {
      link.connect();
      await waitFor(() => link.state === 'online' && yc.isServerAuthoritative && econ.state !== null);
      econ.openInventory();
      let code = null; link.on('auth', (m) => { if (m.code) code = m.code; });
      let loggedOut = false; const leaks = [];
      econ._.client.on('state', (st) => {
        if (loggedOut && st.silver >= 200) leaks.push({ silver: st.silver, signedIn: link.auth.signedIn, canAct: econ._.client.canAct, bagHas200: /200 Wolf Bucks/.test(econ._.inv.el.textContent) });
      });
      yc.on('change', ({ state, prev, reason }) => {
        if (!loggedOut && prev?.holderKind === 'guest' && state?.holderKind === 'account' && reason === null) { loggedOut = true; link.auth.logout(); }
      });
      link.auth.start('alice@unr.edu', CONSENT); await waitFor(() => code);
      link.auth.code('alice@unr.edu', code, CONSENT);
      await waitFor(() => loggedOut && yc.getState().holderKind === 'guest' && econ.state !== null);
      assert.deepEqual(leaks, [], 'no state of the account applies after the sign-out');
      assert.equal(link.auth.signedIn, false);
      assert.notEqual(econ.state.silver, 200, 'the guest\'s own state');
      assert.doesNotMatch(econ._.inv.el.textContent, /200 Wolf Bucks/);
      assert.equal(econ._.client.canAct, true);
    } finally { close(); }
  } finally { await s.stop(); }
});

test('(c) a sign-out sent on a socket that dies before welcome does not wedge the next socket', async () => {
  const s = await server('ci2-c-');
  try {
    const storage = mkStore();
    await seedAlice(s, storage); // the same storage: this page's link resumes alice's session on its first hello
    let opens = 0, onSecondHello = null, sock2 = null;
    class WS extends OriginWS {
      send(d, ...r) {
        const res = super.send(d, ...r);
        if (typeof d === 'string' && d.includes('"t":"hello"') && ++opens === 2) { sock2 = this; onSecondHello?.(); }
        return res;
      }
    }
    const { link, yc, econ, close } = client(s.srv, WS, storage);
    try {
      link.connect();
      await waitFor(() => link.state === 'online' && yc.isServerAuthoritative && econ.state !== null, REBIND_FALLBACK_MS + 5000);
      econ.openInventory();
      let loggedOut = false;
      onSecondHello = () => { loggedOut = true; link.auth.logout(); sock2.terminate(); };
      for (const c of s.srv.hub.conns.values()) c.ws.close(1011);
      await waitFor(() => loggedOut && opens >= 3 && link.state === 'online' && yc.isServerAuthoritative, 15000);
      await sleep(REBIND_FALLBACK_MS + 2500);
      assert.equal(link.auth.signedIn, false);
      assert.equal(yc.getState().holderKind, 'guest');
      assert.ok(econ.state, 'not wedged: the guest\'s state is in');
      assert.notEqual(econ.state.silver, 200);
      assert.equal(econ._.client.canAct, true);
      assert.ok(econ._.client.sort(), 'an action goes');
      assert.equal(bagLoading(econ), false, 'the Bag is not stuck on "Loading your save…"');
    } finally { close(); }
  } finally { await s.stop(); }
});
