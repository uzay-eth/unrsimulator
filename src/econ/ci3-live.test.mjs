// CI3-2 on the real stack: the presence server (YEAR + ECON through bootYearEcon, ECON_MARKET unset), the real link,
// YEAR's client and the real ECON install. A page buy's econ_result is lost on the wire (the socket stays up): its key
// stays busy past BUSY_MS (no second buy can go), the state that follows the buy frees nothing, and the settle path
// (econ_hello, the server's econ_cfg + econ_state for it) frees it, with the player charged once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import RawWS from 'ws';
import { createPresenceServer } from '../../server/core/server.js';
import { loadConfig } from '../../server/core/config.js';
import { bootYearEcon } from '../../server/econ/boot.js';
import { PAGE_PRICES } from '../../shared/econ.js';
import { createLink } from '../net/link.js';
import { createAcademicClient } from '../year/academics/client.js';
import { installEcon } from './install.js';
import { setupDom } from './testdom.mjs';
import { BUSY_MS } from './client.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (p, ms = 5000, w = 'cond') => { const e = Date.now() + ms; while (Date.now() < e) { if (p()) return; await sleep(5); } throw new Error('timeout: ' + w); };
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };

test('real stack: a page buy whose answer is lost stays busy until the settle hello\'s state; charged once', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'econ-ci3-live-'));
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', TICK_HZ: '20', DATA_DIR: dataDir, AMBIENT: '0', AUTH_ENABLED: '1', AUTH_DEV_ECHO: '1', MAIL_MODE: 'dev', YEAR_ENABLED: '1', NO_DAILY_CAP: '1', ECON_ENABLED: '1', QUIET: '1' });
  const srv = await createPresenceServer(cfg);
  const { year, econ: econSrv } = bootYearEcon(srv.hub, cfg.env);
  let lose = null; // the req whose econ_result is lost on the wire
  const seen = []; // the ECON frames the client got, in order (t, req)
  class WS extends RawWS {
    constructor(u) { super(u, { headers: { Origin: 'http://127.0.0.1:5173' } }); }
    set onmessage(fn) {
      super.onmessage = fn && ((ev) => {
        let m = null;
        try { m = typeof ev.data === 'string' ? JSON.parse(ev.data) : null; } catch {}
        if (m?.t?.startsWith?.('econ_')) {
          if (m.t === 'econ_result' && lose && m.req === lose) { seen.push({ t: 'lost', req: m.req }); return; }
          seen.push({ t: m.t, req: m.req, at: Date.now() });
        }
        fn(ev);
      });
    }
    get onmessage() { return super.onmessage; }
  }
  const mem = new Map(), storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const dom = setupDom(); const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const link = createLink({ url: srv.url, WS, storage, getLook: () => LOOK });
  const net = { get state() { return link.state; }, get url() { return srv.url; }, get auth() { return link.auth; }, on: (e, c) => link.on(e, c), sendExt: (o) => link.state === 'online' && !!link.send(o) };
  const yc = createAcademicClient({ net, storage, useLocks: false });
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: yc, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false }, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win, loadMarket: null });
  const client = econ._.client;
  try {
    link.connect();
    await waitFor(() => link.state === 'online' && yc.isServerAuthoritative && econ.state !== null, 5000, 'guest');
    const holder = year.store.db.prepare("SELECT id FROM holders WHERE kind = 'guest'").get().id;
    assert.ok(econSrv.store.grant(holder, 'chest.book', 1, { ledgerKind: 'admin', system: true, silver: 5000 }).ok);
    link.send({ t: 'econ_hello' });
    await waitFor(() => econ.state?.silver >= 5000, 5000, '5000 WB');
    const silver0 = econ.state.silver;
    assert.equal(econ.state.pages, 1);
    // the buy goes; its answer is lost on the wire; the state the server pushes after it still arrives
    const req = client.pageBuy({ page: 1 });
    assert.ok(req);
    lose = req;
    const t0 = Date.now();
    await waitFor(() => econ.state?.pages === 2, 5000, 'the state after the buy');
    assert.ok(seen.some((f) => f.t === 'lost'), 'its econ_result was lost');
    assert.equal(client.isBusy('page'), true, 'a state alone frees nothing');
    assert.equal(client.pageBuy({ page: 2 }), null, 'no second buy');
    assert.equal(client.pending.length, 1);
    // BUSY_MS later: the settle hello; the server answers econ_cfg then econ_state; that state frees the key
    await waitFor(() => !client.isBusy('page'), BUSY_MS + 5000, 'freed by the settle path');
    const took = Date.now() - t0;
    assert.ok(took >= BUSY_MS - 50, `not before BUSY_MS (${took} ms)`);
    assert.equal(client.pending.length, 0);
    const after = seen.filter((f) => f.at >= t0 + BUSY_MS - 50).map((f) => f.t);
    assert.deepEqual(after.slice(0, 2), ['econ_cfg', 'econ_state'], 'the hello\'s answer: econ_cfg, then econ_state');
    assert.equal(econ.state.pages, 2);
    assert.equal(econ.state.silver, silver0 - PAGE_PRICES[1], 'charged once');
    assert.equal(econSrv.store.stateOf(holder).silver, silver0 - PAGE_PRICES[1]);
  } finally {
    econ.dispose(); yc.dispose(); link.close(); econSrv.close(); year.close(); await srv.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
