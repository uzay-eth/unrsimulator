// Hosted Market stall and 3D board wiring: HUB_MARKET dual-spot integration with release 77's player Market.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { quadOutline, hubMarketPlace, hubSpots } from '../../shared/quad-hub.js';
import { MARKET_PLACE, atMarketPlace } from '../../shared/econ.js';
import { hasNpcAction, registerNpcAction, runNpcAction } from '../npcdialog/actions.js';
import { wireHostedBoard } from './board-wire.js';
import { installEcon } from '../econ/install.js';
import { fakeNet, fakeYear, econState } from '../econ/testkit.mjs';
import { setupDom } from '../econ/testdom.mjs';
import { loadYearCampus } from '../../server/year/campus.js';
import { attachYear } from '../../server/year/index.js';
import { attachEcon } from '../../server/econ/index.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const ring = quadOutline(world);
const HUB_MKT = hubMarketPlace(ring);
const ROSA = hubSpots(ring).get('hub-market');
// Standing 3.5 m in front of Rosa (tree side): inside talk reach, 14.21 m from MARKET_PLACE (outside r=14),
// but only ~5 m from HUB_MARKET (strictly inside HUB_MARKET.radius = 14).
const ROSA_FRONT_FAR = (() => {
  const fx = Math.cos(ROSA.heading), fz = -Math.sin(ROSA.heading);
  return { x: ROSA.x + fx * 3.5, z: ROSA.z + fz * 3.5 };
})();

test('wireHostedBoard sets api.econ.setMarketSpot, wires openMarket (buy/sell), and restores cleanly on dispose', () => {
  const spots = [];
  const tabs = [];
  const api = {
    econ: {
      setMarketSpot(s) { spots.push(s); },
      openMarket(tab) { tabs.push(tab); return true; },
    },
  };

  const w = wireHostedBoard(api, HUB_MKT);
  assert.equal(spots.length, 1);
  assert.deepEqual(spots[0], { x: HUB_MKT.x, z: HUB_MKT.z, r: HUB_MKT.radius });
  assert.equal(hasNpcAction('openMarket'), true);

  assert.equal(runNpcAction('openMarket', { tab: 'buy' }), true);
  assert.equal(runNpcAction('openMarket', { tab: 'sell' }), true);
  assert.equal(runNpcAction('openMarket', {}), true);
  assert.deepEqual(tabs, ['buy', 'sell', 'buy']);

  w.dispose();
  assert.equal(hasNpcAction('openMarket'), false);
  assert.equal(spots.at(-1), null);
  // Idempotent second dispose does not call setMarketSpot again.
  w.dispose();
  assert.equal(spots.length, 2);
});

test('wireHostedBoard preserves a pre-registered openMarket handler and tolerates absent api.econ', () => {
  let externalCalls = 0;
  const offExt = registerNpcAction('openMarket', () => { externalCalls++; return true; });

  const w = wireHostedBoard({}, HUB_MKT);
  assert.equal(runNpcAction('openMarket', { tab: 'buy' }), true);
  assert.equal(externalCalls, 1);
  w.dispose();
  assert.equal(hasNpcAction('openMarket'), true, 'external handler stays registered after dispose');
  offExt();
  assert.equal(hasNpcAction('openMarket'), false);
});

test('integration with real installEcon + installMarket: Rosa far talk spot counts at market, map entry moves and restores, and openMarket opens sell tab', async () => {
  assert.equal(atMarketPlace(ROSA_FRONT_FAR.x, ROSA_FRONT_FAR.z), false, 'sanity: 3.5 m in front of Rosa is just outside MARKET_PLACE r=14');
  assert.equal(atMarketPlace(ROSA_FRONT_FAR.x, ROSA_FRONT_FAR.z, { x: HUB_MKT.x, z: HUB_MKT.z, r: HUB_MKT.radius }), true);

  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet(); net.auth.account = { pid: 'pidA', name: 'A' };
  const year = fakeYear({ holderKind: 'account', level: 6, department: 'cse' });
  const mktPlaceEntry = { name: MARKET_PLACE.name, kind: 'poi', x: MARKET_PLACE.x, z: MARKET_PLACE.z };
  let playerPos = ROSA_FRONT_FAR;
  const api = {
    academics: year,
    places: [mktPlaceEntry],
    getPlayer: () => playerPos,
    guide: { setPin() {}, getPin: () => null, clearPin() {} },
    isMobile: false,
  };
  const ui = { showToast() {}, update() {}, closeMap() {} };

  const econ = installEcon(
    { net, world: { places: [mktPlaceEntry], buildings: [] } },
    api,
    ui,
    { doc: dom.doc, win: dom.win, loadMarket: () => import('../econ/market-install.js') },
  );
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({ atJoe: false, items: [] }));
  await econ.marketReady;
  assert.ok(econ._.market, 'market installed');

  // Before Quad Hub wires the board: 3.5 m in front of Rosa is outside MARKET_PLACE and map entry is at (140, 524).
  assert.equal(econ._.market.atMarket(), false);
  assert.equal(mktPlaceEntry.x, MARKET_PLACE.x);
  assert.equal(mktPlaceEntry.z, MARKET_PLACE.z);

  const w = wireHostedBoard(api, HUB_MKT);
  assert.equal(econ._.market.atMarket(), true, 'atMarket() covers Rosa far talk spot');
  assert.equal(mktPlaceEntry.x, HUB_MKT.x, 'map entry moved to HUB_MARKET.x');
  assert.equal(mktPlaceEntry.z, HUB_MKT.z, 'map entry moved to HUB_MARKET.z');

  // Legacy MARKET_PLACE by the snowmen still counts too.
  playerPos = { x: MARKET_PLACE.x, z: MARKET_PLACE.z };
  assert.equal(econ._.market.atMarket(), true, 'legacy MARKET_PLACE by the snowmen stays valid');

  // Opening via Rosa's conversation action opens the real Market window on the requested tab.
  playerPos = ROSA_FRONT_FAR;
  assert.equal(runNpcAction('openMarket', { tab: 'sell' }), true);
  assert.equal(econ._.market.market.isOpen, true);

  // Dispose restores map entry and removes the extra zone.
  w.dispose();
  assert.equal(mktPlaceEntry.x, MARKET_PLACE.x, 'map entry restored on dispose');
  assert.equal(mktPlaceEntry.z, MARKET_PLACE.z, 'map entry restored on dispose');
  assert.equal(econ._.market.atMarket(), false, 'extra zone cleared on dispose');

  econ.dispose();
});

test('async boot order: wireHostedBoard called before lazy market chunk resolves still applies HUB_MARKET spot and map entry', async () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet(); net.auth.account = { pid: 'pidB', name: 'B' };
  const year = fakeYear({ holderKind: 'account', level: 6, department: 'cse' });
  const mktPlaceEntry = { name: MARKET_PLACE.name, kind: 'poi', x: MARKET_PLACE.x, z: MARKET_PLACE.z };
  const api = {
    academics: year,
    places: [mktPlaceEntry],
    getPlayer: () => ROSA_FRONT_FAR,
    guide: { setPin() {}, getPin: () => null, clearPin() {} },
    isMobile: false,
  };
  const ui = { showToast() {}, update() {}, closeMap() {} };

  const econ = installEcon(
    { net, world: { places: [mktPlaceEntry], buildings: [] } },
    api,
    ui,
    { doc: dom.doc, win: dom.win, loadMarket: () => import('../econ/market-install.js') },
  );
  // Quad Hub wires BEFORE econ_cfg arrives and BEFORE market chunk loads.
  const w = wireHostedBoard(api, HUB_MKT);
  assert.equal(econ._.market, null);

  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({ atJoe: false, items: [] }));
  await econ.marketReady;

  assert.equal(econ._.market.atMarket(), true);
  assert.equal(mktPlaceEntry.x, HUB_MKT.x);
  assert.equal(mktPlaceEntry.z, HUB_MKT.z);

  w.dispose();
  assert.equal(mktPlaceEntry.x, MARKET_PLACE.x);
  assert.equal(mktPlaceEntry.z, MARKET_PLACE.z);
  econ.dispose();
});

test('server attachEcon accepts on-foot market listing at Rosa talk spot (HUB_MARKET) and refuses outside both zones', () => {
  const campus = loadYearCampus(world);
  assert.ok(campus.hubMarket, 'campus exposes hubMarket');
  assert.ok(Math.hypot(campus.hubMarket.x - HUB_MKT.x, campus.hubMarket.z - HUB_MKT.z) < 1e-9);
  assert.equal(campus.hubMarket.r, HUB_MKT.radius);

  const joins = new Set();
  const leaves = new Set();
  const ticks = new Set();
  let t = 1_700_000_000_000;
  const hub = {
    conns: new Map(),
    stats: { msgsIn: 0, bytesIn: 0 },
    now: () => t,
    log() {},
    onJoin(fn) { joins.add(fn); return () => joins.delete(fn); },
    onLeave(fn) { leaves.add(fn); return () => leaves.delete(fn); },
    onTick(fn) { ticks.add(fn); return () => ticks.delete(fn); },
    send(conn, msg) { conn.inbox.push(msg); return true; },
    broadcast() {},
    setLook() {},
  };
  const year = attachYear(hub, { YEAR_ENABLED: '1' }, { force: true, dbFile: ':memory:', campus, now: () => t });
  const econ = attachEcon(hub, { ECON_ENABLED: '1', ECON_MARKET: '1' }, { now: () => t });
  try {
    const HOUR = 3_600_000;
    const h = Number(year.store.account('seller1').id);
    year.store.db.prepare("UPDATE econ_meta SET v = ? WHERE k = 'econ_launch_at'").run(String(t - 100 * HOUR));
    year.store.grantDeed(h, 'xp-lv6', 5000, 0, t);
    year.store.declareDepartment(h, 'math', 5);
    year.store.db.prepare('UPDATE holders SET created = ? WHERE id = ?').run(t - 72 * HOUR, h);
    const grantRes = econ.store.grant(h, 'book.math-1', 1, { ledgerKind: 'admin', silver: 500, system: true });
    assert.equal(grantRes.ok, true, grantRes.code);
    year.store.db.prepare('UPDATE econ_wallet SET tasks_done = 12 WHERE holder = ?').run(h);
    const itemId = econ.store.stateOf(h).items.find((it) => it.kind === 'book.math-1')?.id;
    assert.ok(itemId);

    const ws = new EventEmitter();
    ws.readyState = 1;
    const c = {
      id: 'c1', ws, inbox: [], account: { id: 'seller1', pid: 'seller1', displayName: 'Seller' }, name: 'Seller',
      meta: {}, phase: 'live', ready: true, level: 6, mv: {},
      pos: { x: ROSA_FRONT_FAR.x, y: 0, z: ROSA_FRONT_FAR.z },
      buckets: { '*': { take: () => true } }, known: new Set(), onMsg() {},
    };
    ws.on('message', (data, isBin) => c.onMsg(data, isBin));
    hub.conns.set(c.id, c);
    for (const fn of joins) fn(c);
    const frame = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
    frame({ t: 'year_hello' });
    frame({ t: 'econ_hello' });

    const walkTo = (x, z) => {
      c.pos = { x: x - 10, y: 0, z };
      c.mv = { grounded: true, onFoot: true };
      t += 2500;
      for (const fn of ticks) fn(t);
      for (let i = 1; i <= 5; i++) {
        t += 400;
        c.pos = { x: x - 10 + i * 2, y: 0, z };
        for (const fn of ticks) fn(t);
      }
      t += 1100;
      for (const fn of ticks) fn(t);
    };

    // Outside both MARKET_PLACE and HUB_MARKET: refused with not_at_place.
    walkTo(MARKET_PLACE.x + MARKET_PLACE.r + 3, MARKET_PLACE.z);
    frame({ t: 'econ_mkt_list', req: 'quadmktout01', itemId, qty: 1, unit: 40 });
    const outRes = c.inbox.find((m) => m.t === 'econ_result' && m.req === 'quadmktout01');
    assert.equal(outRes?.ok, false, JSON.stringify(outRes));
    assert.equal(outRes?.code, 'not_at_place', JSON.stringify(outRes));

    // Walk on foot to 3.5 m in front of Rosa (outside MARKET_PLACE r=14, inside HUB_MARKET r=14): accepted!
    walkTo(ROSA_FRONT_FAR.x, ROSA_FRONT_FAR.z);
    frame({ t: 'econ_mkt_list', req: 'quadmktrosa1', itemId, qty: 1, unit: 40 });
    const rosaRes = c.inbox.find((m) => m.t === 'econ_result' && m.req === 'quadmktrosa1');
    assert.equal(rosaRes?.ok, true, JSON.stringify(rosaRes));
    assert.deepEqual(econ.store.checkInvariants(), [], 'invariants clean');
  } finally {
    econ?.close();
    year?.close();
  }
});

test('board-wire.js imports nothing from src/econ and contains no market-off forbidden strings', () => {
  const src = readFileSync(new URL('./board-wire.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from\s+['"][^'"]*econ/, 'no import from src/econ');
  assert.doesNotMatch(src, /Open the Market|quad-market|Market board/, 'no market-off forbidden strings');
});
