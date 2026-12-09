// WARDROBE server part over real sockets (docs/designs/wardrobe-christmas.md sections 3.3, 3.4, 5 and 12): the season's
// stall (econ_wd_buy) and look.acc. The harness is the economy module's (server/econ/econ.test.js): a presence server
// with a test clock, YEAR in memory, ECON attached with WARDROBE_ENABLED=1. Every money test ends with the store's own
// invariant check empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { OWNER_ANSWERS, SLOTS_PER_PAGE, itemById } from '../../shared/econ.js';
import { SEASON_SHOP, SEASON_WEAR, seasonRack } from '../../shared/econ-season.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { attachEcon } from '../econ/index.js';
import { LEDGER_KINDS } from '../econ/store.js';
import { report as econReport } from '../econ/admin.js';
import { attachWardrobe, isSaleStopped, isWardrobeEnabled } from './index.js';

const yearCampus = loadYearCampus();
const T0 = 1_700_000_000_000;
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73,
  shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
const HAT = 'wear.hat.santa-hat';
const BEANIE = 'wear.hat.snowflake-beanie';
const GLOVES = 'wear.hands.red-wool-gloves';
const SWEATER = 'wear.top.ugly-sweater';
const ELF = 'wear.shoes.elf-shoes';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let reqSeq = 0;
const newReq = () => `wd${String(++reqSeq).padStart(8, '0')}`;

async function until(fn, timeoutMs = 8000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(10);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

function connectClient(url, look = LOOK) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const client = {
      ws, inbox, id: null, seq: 1, yearState: null, yearToken: null, econ: null,
      send(obj) { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); },
      find(pred) { return inbox.find(pred); },
      all(pred) { return inbox.filter(pred); },
      result(req) { return until(() => inbox.find((m) => m.t === 'econ_result' && m.req === req), 8000, `econ_result ${req}`); },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look, level: 1 })));
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { client.id = m.id; resolve(client); }
      if (m.t === 'year_state') { client.yearState = m; if (typeof m.token === 'string') client.yearToken = m.token; }
      if (m.t === 'econ_state') client.econ = m;
    });
    ws.on('error', reject);
  });
}

let sendCtx = null;
/** env: the economy module's switches. The default has the wardrobe on; { WARDROBE_ENABLED: '0' } is the off case. */
async function startServer({ env = {}, t0 = T0 } = {}) {
  let clock = t0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
  });
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1' }, {
    force: true, dbFile: ':memory:', campus: yearCampus, now: () => clock, classDurationMs: 0, classCooldownMs: 0,
  });
  const ctx = {
    srv, hub: srv.hub, year, clients: [],
    econ: attachEcon(srv.hub, { ECON_ENABLED: '1', WARDROBE_ENABLED: '1', ...env }, { now: () => clock }),
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    /** Move the clock far: the hub's idle sweep compares lastMsgAt with this clock, so refresh it in the same step. */
    jumpTo(t) { clock = t; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; },
    async client(look) { const c = await connectClient(srv.url, look); ctx.clients.push(c); return c; },
    conn(c) { return srv.hub.conns.get(c.id); },
    async stop() {
      for (const c of ctx.clients) await c.close();
      srv.hub.econHeld?.stop?.();
      ctx.econ?.close();
      year?.close();
      await srv.stop();
    },
  };
  sendCtx = ctx;
  return ctx;
}

/** year_hello (optionally with a guest token) then econ_hello; returns the holder id. */
async function hello(ctx, c, token) {
  c.send(token ? { t: 'year_hello', token } : { t: 'year_hello' });
  await until(() => c.yearState, 8000, 'year_state');
  const holderId = await until(() => ctx.year.holderIdOf(ctx.conn(c)), 8000, 'holder');
  const before = c.econ;
  c.send({ t: 'econ_hello' });
  await until(() => c.econ && c.econ !== before, 8000, 'econ_state after hello');
  return holderId;
}

// The test clock is frozen between steps; each action moves it 250 ms so the per-holder bucket (6/s) refills.
async function send(c, msg) {
  sendCtx?.advance(250);
  const req = msg.req || newReq();
  // A request id sent again: only the answer to this send counts, so the earlier ones leave the inbox first.
  for (let i = c.inbox.length - 1; i >= 0; i--) if (c.inbox[i].t === 'econ_result' && c.inbox[i].req === req) c.inbox.splice(i, 1);
  c.send({ ...msg, req });
  return c.result(req);
}

// Teleport near (x, z), then walk 10 m on foot so the server-accepted position and >= 8 m since the teleport hold.
async function moveAndWalk(client, ctx, x, z) {
  ctx.advance(2500);
  client.send({ t: 'tp', to: [x - 10, z] });
  await sleep(25);
  client.send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: ++client.seq });
  await sleep(25);
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    client.send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++client.seq });
    await sleep(15);
    ctx.hub.tickOnce();
  }
}

/** Walk to the stall (the Joe) and wait until the server's state says so. */
async function toStall(ctx, c) {
  const joe = yearCampus.placeByName.get(String(OWNER_ANSWERS.marketPlace).toLowerCase());
  await moveAndWalk(c, ctx, joe.x, joe.z);
  ctx.advance(1100);
  ctx.hub.tickOnce();
  await until(() => c.econ?.atJoe === true, 8000, 'at the stall');
}

const store = (ctx) => ctx.econ.store;
const give = (ctx, h, kind, n = 1, silver = 0) => store(ctx).grant(h, kind, n, { ledgerKind: 'admin', silver, system: true });
const itemsOf = (ctx, h, kind) => store(ctx).stateOf(h).items.filter((i) => i.kind === kind);
const silverOf = (ctx, h) => store(ctx).stateOf(h).silver;
const clean = (ctx) => assert.deepEqual(store(ctx).checkInvariants(), [], 'invariants');
const seasonRows = (ctx, h) => ctx.year.store.db
  .prepare("SELECT item_kind AS kind, qty_delta AS qty, silver_delta AS silver FROM econ_ledger WHERE holder = ? AND kind = 'season_buy' ORDER BY id").all(h)
  .map((r) => ({ kind: r.kind, qty: Number(r.qty), silver: Number(r.silver) }));
/** Every row of the money tables, for "a refusal changes nothing". */
function tables(ctx) {
  const db = ctx.year.store.db;
  const all = (t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? String(v) : v)));
  return { wallet: all('econ_wallet'), items: all('econ_items'), ledger: all('econ_ledger'), requests: all('econ_requests') };
}
async function wearKind(ctx, c, h, kind) {
  const piece = itemsOf(ctx, h, kind).find((i) => i.place === 'bag');
  assert.ok(piece, `${kind} in the Bag`);
  const r = await send(c, { t: 'econ_use', itemId: piece.id });
  assert.equal(r.ok, true, `wear ${kind}: ${r.code}`);
  return r;
}
const accOfConn = (ctx, c) => ctx.conn(c).look.acc;

test('switches: WARDROBE_ENABLED is off unless set; WARDROBE_SALE=0 stops the sale and nothing else', () => {
  assert.equal(isWardrobeEnabled({}), false);
  assert.equal(isWardrobeEnabled({ WARDROBE_ENABLED: '1' }), true);
  assert.equal(isWardrobeEnabled({ WARDROBE_ENABLED: '0' }), false);
  assert.equal(isSaleStopped({}), false);
  assert.equal(isSaleStopped({ WARDROBE_SALE: '1' }), false);
  assert.equal(isSaleStopped({ WARDROBE_SALE: '0' }), true);
  assert.ok(LEDGER_KINDS.includes('season_buy'));
  const open = SEASON_SHOP.endsAt - 1;
  const deps = { hub: {}, store: {}, year: {}, act() {}, fail: (code) => ({ ok: false, code }) };
  assert.deepEqual(attachWardrobe({ ...deps, env: {} }).cfg(open), {}, 'off: econ_cfg carries nothing');
  assert.equal(attachWardrobe({ ...deps, env: {} }).saleOpen(open), false);
  assert.deepEqual(attachWardrobe({ ...deps, env: { WARDROBE_ENABLED: '1' } }).cfg(open), { wardrobe: { sale: true, endsAt: SEASON_SHOP.endsAt, now: open } });
  assert.equal(attachWardrobe({ ...deps, env: { WARDROBE_ENABLED: '1' } }).saleOpen(SEASON_SHOP.endsAt), false, 'the end is exclusive');
  assert.deepEqual(attachWardrobe({ ...deps, env: { WARDROBE_ENABLED: '1', WARDROBE_SALE: '0' } }).cfg(open), { wardrobe: { sale: false, endsAt: SEASON_SHOP.endsAt, now: open } });
});

test('off: no wardrobe in econ_cfg, econ_wd_buy answers season_off and changes nothing, a worn seasonal hat sets no look.acc', async () => {
  const ctx = await startServer({ env: { WARDROBE_ENABLED: '0' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    for (const cfg of c.all((m) => m.t === 'econ_cfg')) assert.equal('wardrobe' in cfg, false);
    give(ctx, h, HAT, 1, 5000);
    await toStall(ctx, c);
    const before = tables(ctx);
    const r = await send(c, { t: 'econ_wd_buy', kind: HAT });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'season_off');
    assert.deepEqual(tables(ctx), before);
    await wearKind(ctx, c, h, HAT);
    assert.equal(accOfConn(ctx, c), undefined, 'the switch is off: nothing is shown');
    assert.equal(itemsOf(ctx, h, HAT)[0].place, 'worn', 'the generic wear rule still wears it');
    assert.equal((await send(c, { t: 'econ_unwear', wearSlot: 'hat' })).ok, true, 'and takes it off');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('buy: one season_buy row, the unbound piece and the balance; a repeated request charges once, also from a second tab', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const cfg = c.all((m) => m.t === 'econ_cfg').at(-1);
    assert.deepEqual(Object.keys(cfg.wardrobe).sort(), ['endsAt', 'now', 'sale']);
    assert.equal(cfg.wardrobe.sale, true);
    assert.equal(cfg.wardrobe.endsAt, SEASON_SHOP.endsAt);
    assert.ok(Math.abs(cfg.wardrobe.now - ctx.clock) < 60_000, 'the server clock');

    give(ctx, h, 'book.nursing', 1, 5000);
    const silver0 = silverOf(ctx, h);
    await toStall(ctx, c);
    const price = itemById(HAT).seasonPrice;
    const req = newReq();
    const r = await send(c, { t: 'econ_wd_buy', kind: HAT, req });
    assert.deepEqual({ ok: r.ok, kind: r.kind, price: r.price }, { ok: true, kind: HAT, price });
    assert.equal(silverOf(ctx, h), silver0 - price);
    assert.deepEqual(seasonRows(ctx, h), [{ kind: HAT, qty: 1, silver: -price }]);
    // the owner's weekly figure: `econ report` (server/admin/cli.js) lists the burn under its own ledger kind
    const rep = econReport(ctx.year.store, store(ctx), { days: 7, now: ctx.clock });
    assert.ok(rep.lines.some((l) => l.startsWith('by ledger kind') && l.includes(`season_buy=+0/-${price}`)), rep.lines.join('\n'));
    const got = itemsOf(ctx, h, HAT);
    assert.equal(got.length, 1);
    assert.equal(got[0].place, 'bag');
    assert.equal(got[0].bound, false, 'bought pieces can be traded');
    await until(() => c.econ.silver === silver0 - price && c.econ.items.some((i) => i.kind === HAT), 8000, 'the state push');

    // The same request again (a resend), and from a second tab of the same holder: the stored answer, no second charge.
    const after = tables(ctx);
    assert.deepEqual(await send(c, { t: 'econ_wd_buy', kind: HAT, req }), r);
    const b = await ctx.client();
    assert.equal(await hello(ctx, b, c.yearToken), h);
    b.send({ t: 'econ_wd_buy', kind: HAT, req });
    assert.deepEqual(await b.result(req), r);
    assert.deepEqual(tables(ctx), after, 'nothing written by the repeats');

    // A second piece is a second purchase; every piece of the set can be bought at its catalogue price.
    assert.deepEqual(seasonRack().map((p) => p.id), SEASON_WEAR.map((p) => p.id));
    for (const { id: kind } of seasonRack()) {
      give(ctx, h, 'book.nursing', 1, itemById(kind).seasonPrice);
      const s = silverOf(ctx, h);
      const x = await send(c, { t: 'econ_wd_buy', kind });
      assert.equal(x.ok, true, `${kind}: ${x.code}`);
      assert.equal(x.price, itemById(kind).seasonPrice);
      assert.equal(silverOf(ctx, h), s - itemById(kind).seasonPrice);
    }
    assert.equal(seasonRows(ctx, h).length, 1 + SEASON_WEAR.length);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('refusals leave every table unchanged: not_for_sale, not_at_place, not_enough_silver, bag_full; a refused request passes once its cause is gone', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    // Wolf Bucks for the gloves, the hat and the sweater, less one.
    const total = itemById(GLOVES).seasonPrice + itemById(HAT).seasonPrice + itemById(SWEATER).seasonPrice;
    give(ctx, h, 'book.nursing', 1, total - 1 - silverOf(ctx, h));
    assert.equal(silverOf(ctx, h), total - 1);
    const refuse = async (msg, code) => {
      const before = tables(ctx);
      const r = await send(c, msg);
      assert.equal(r.ok, false, JSON.stringify(msg));
      assert.equal(r.code, code, JSON.stringify(msg));
      assert.deepEqual(tables(ctx), before, `${code} wrote nothing`);
      return r;
    };
    // Away from the stall. A kind that is not the season's is refused before the place is looked at.
    for (const kind of ['wear.top.sierra-dusk', 'book.nursing', 'wear.hat.nope', '', 7, null, ['wear.hat.santa-hat'], { kind: HAT }]) {
      await refuse({ t: 'econ_wd_buy', kind }, 'not_for_sale');
    }
    await refuse({ t: 'econ_wd_buy' }, 'not_for_sale');
    const req = newReq();
    const far = await refuse({ t: 'econ_wd_buy', kind: HAT, req }, 'not_at_place');
    assert.equal(far.place, SEASON_SHOP.places[0].label);
    // A price sent by the client is not read.
    await toStall(ctx, c);
    const cheap = await send(c, { t: 'econ_wd_buy', kind: GLOVES, price: 1, seasonPrice: 1, silver: 1 });
    assert.equal(cheap.ok, true, cheap.code);
    assert.equal(cheap.price, itemById(GLOVES).seasonPrice);
    // The request refused for the place is sent again at the stall: it runs now (a refusal is never stored).
    const ok = await send(c, { t: 'econ_wd_buy', kind: HAT, req });
    assert.equal(ok.ok, true, ok.code);
    assert.equal(seasonRows(ctx, h).length, 2);

    // Not enough Wolf Bucks: one short of the price.
    const price = itemById(SWEATER).seasonPrice;
    const db = ctx.year.store.db;
    assert.equal(silverOf(ctx, h), price - 1);
    await refuse({ t: 'econ_wd_buy', kind: SWEATER }, 'not_enough_silver');
    give(ctx, h, 'book.nursing', 1, 1);
    // A full Bag: the piece never goes to Pending.
    const free = SLOTS_PER_PAGE * store(ctx).stateOf(h).pages - store(ctx).stateOf(h).items.filter((i) => i.place === 'bag').length;
    give(ctx, h, 'wear.top.sierra-dusk', free);
    assert.equal(store(ctx).stateOf(h).items.filter((i) => i.place === 'bag').length, SLOTS_PER_PAGE * store(ctx).stateOf(h).pages, 'the Bag is full');
    const fullReq = newReq();
    await refuse({ t: 'econ_wd_buy', kind: SWEATER, req: fullReq }, 'bag_full');
    assert.equal(store(ctx).stateOf(h).items.some((i) => i.place === 'pending' && i.kind === SWEATER), false);
    const filler = itemsOf(ctx, h, 'wear.top.sierra-dusk')[0];
    assert.equal((await send(c, { t: 'econ_destroy', itemId: filler.id, qty: 1 })).ok, true);
    const fits = await send(c, { t: 'econ_wd_buy', kind: SWEATER, req: fullReq });
    assert.equal(fits.ok, true, fits.code);
    assert.equal(silverOf(ctx, h), 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'season_buy'").get(h).n, 3);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('sale window: WARDROBE_SALE=0 answers season_closed before anything else, and says so in econ_cfg', async () => {
  const ctx = await startServer({ env: { WARDROBE_SALE: '0' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(c.all((m) => m.t === 'econ_cfg').at(-1).wardrobe.sale, false);
    give(ctx, h, HAT, 1, 5000);
    const before = tables(ctx);
    assert.equal((await send(c, { t: 'econ_wd_buy', kind: 'wear.hat.nope' })).code, 'season_closed', 'closed comes before the kind');
    assert.equal((await send(c, { t: 'econ_wd_buy', kind: HAT })).code, 'season_closed', 'and before the place');
    await toStall(ctx, c);
    assert.equal((await send(c, { t: 'econ_wd_buy', kind: HAT })).code, 'season_closed');
    assert.deepEqual(tables(ctx), before);
    // Stopping the sale changes nothing else: pieces are still worn and shown.
    await wearKind(ctx, c, h, HAT);
    assert.deepEqual(accOfConn(ctx, c), ['santa-hat']);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('sale window: the server clock decides; the last millisecond sells, the end does not, and a client time is not read', async () => {
  const ctx = await startServer({ t0: SEASON_SHOP.endsAt - 3_600_000 });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    give(ctx, h, 'book.nursing', 1, 5000);
    await toStall(ctx, c);
    ctx.jumpTo(SEASON_SHOP.endsAt - 251); // send() adds 250 ms: the action runs at endsAt - 1
    const last = await send(c, { t: 'econ_wd_buy', kind: GLOVES });
    assert.equal(last.ok, true, last.code);
    ctx.jumpTo(SEASON_SHOP.endsAt - 250); // the action runs at endsAt
    const before = tables(ctx);
    const req = newReq();
    const late = await send(c, { t: 'econ_wd_buy', kind: HAT, req, now: SEASON_SHOP.endsAt - 5000, t0: 1, at: 1 });
    assert.equal(late.code, 'season_closed');
    assert.equal((await send(c, { t: 'econ_wd_buy', kind: HAT, req })).code, 'season_closed', 'the same request later is still refused');
    assert.deepEqual(tables(ctx), before);
    c.send({ t: 'econ_hello' });
    await until(() => c.all((m) => m.t === 'econ_cfg').at(-1).wardrobe.sale === false, 8000, 'econ_cfg says the sale is over');
    // What was bought stays, is worn and is shown after the season.
    await wearKind(ctx, c, h, GLOVES);
    assert.deepEqual(accOfConn(ctx, c), ['gloves-red']);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('two tabs with Wolf Bucks for one piece: one buys, the other is refused, one ledger row', async () => {
  const ctx = await startServer();
  try {
    const a = await ctx.client();
    const h = await hello(ctx, a);
    const b = await ctx.client();
    assert.equal(await hello(ctx, b, a.yearToken), h);
    const price = itemById(HAT).seasonPrice;
    const have = silverOf(ctx, h);
    give(ctx, h, 'book.nursing', 1, price - have + 10);
    assert.equal(silverOf(ctx, h), price + 10);
    await toStall(ctx, a);
    await toStall(ctx, b);
    ctx.advance(2000);
    const [ra, rb] = [newReq(), newReq()];
    a.send({ t: 'econ_wd_buy', kind: HAT, req: ra });
    b.send({ t: 'econ_wd_buy', kind: HAT, req: rb });
    const out = [await a.result(ra), await b.result(rb)];
    assert.deepEqual(out.map((r) => r.ok).sort(), [false, true]);
    assert.equal(out.find((r) => !r.ok).code, 'not_enough_silver');
    assert.equal(silverOf(ctx, h), 10);
    assert.equal(seasonRows(ctx, h).length, 1);
    assert.equal(itemsOf(ctx, h, HAT).length, 1);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('a guest buys, then signs in: the piece arrives bound on the account, and the worn one stays worn and shown', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const g = await hello(ctx, c);
    give(ctx, g, 'book.nursing', 1, 5000);
    await toStall(ctx, c);
    assert.equal((await send(c, { t: 'econ_wd_buy', kind: HAT })).ok, true);
    assert.equal((await send(c, { t: 'econ_wd_buy', kind: GLOVES })).ok, true);
    assert.equal(itemsOf(ctx, g, HAT)[0].bound, false);
    await wearKind(ctx, c, g, HAT);
    assert.deepEqual(accOfConn(ctx, c), ['santa-hat']);

    ctx.conn(c).account = { pid: 'pid_wd_merge1', name: 'Heron' };
    ctx.hub.tickOnce();
    const acct = await until(() => { const id = ctx.year.holderIdOf(ctx.conn(c)); return id !== g && id; }, 8000, 'account');
    const hat = itemsOf(ctx, acct, HAT);
    const gloves = itemsOf(ctx, acct, GLOVES);
    assert.equal(hat.length, 1);
    assert.equal(gloves.length, 1);
    assert.equal(hat[0].bound, true, 'a guest cannot feed an account pieces to trade');
    assert.equal(gloves[0].bound, true);
    assert.equal(hat[0].place, 'worn');
    assert.deepEqual(accOfConn(ctx, c), ['santa-hat']);
    assert.equal(seasonRows(ctx, acct).length, 0, 'the purchase rows stay the guest\'s');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('look.acc follows the worn rows: wear, swap, take off, every tab of the holder, a new tab, and what a viewer is sent', async () => {
  const ctx = await startServer();
  try {
    const a = await ctx.client();
    const h = await hello(ctx, a);
    const viewer = await ctx.client();
    await hello(ctx, viewer);
    // Two players see each other once both have a position (the hub's interest pass).
    a.send({ t: 's', p: [140, 0, 507, 0, 0, FLAG_GROUNDED], seq: ++a.seq });
    viewer.send({ t: 's', p: [146, 0, 507, 0, 0, FLAG_GROUNDED], seq: ++viewer.seq });
    for (let i = 0; i < 3; i++) { await sleep(25); ctx.advance(100); ctx.hub.tickOnce(); }
    await until(() => viewer.find((m) => m.t === 'join' && m.id === a.id), 8000, 'the viewer knows the wearer');
    const lastJoin = () => viewer.all((m) => m.t === 'join' && m.id === a.id).at(-1);
    assert.equal('acc' in lastJoin().look, false);

    for (const kind of [HAT, BEANIE, GLOVES, SWEATER, ELF]) give(ctx, h, kind);
    const b = await ctx.client({ ...LOOK, top: 0x225511 });
    assert.equal(await hello(ctx, b, a.yearToken), h);

    await wearKind(ctx, a, h, HAT);
    assert.deepEqual(accOfConn(ctx, a), ['santa-hat']);
    assert.deepEqual(accOfConn(ctx, b), ['santa-hat'], 'the holder\'s other tab too');
    assert.equal(ctx.conn(a).look.hat, 'none', 'the old hat field is not used');
    await until(() => lastJoin().look.acc?.length === 1, 8000, 'the viewer is sent the look');
    assert.deepEqual(lastJoin().look.acc, ['santa-hat']);

    await wearKind(ctx, a, h, BEANIE); // a swap: the Santa hat goes back to the Bag
    assert.deepEqual(accOfConn(ctx, a), ['snow-beanie']);
    assert.equal(itemsOf(ctx, h, HAT)[0].place, 'bag');
    await wearKind(ctx, b, h, GLOVES);
    await wearKind(ctx, a, h, ELF);
    await wearKind(ctx, a, h, SWEATER);
    const all = ['elf-shoes', 'gloves-red', 'snow-beanie', 'sweater-ugly'];
    assert.deepEqual(accOfConn(ctx, a), all, 'sorted ids');
    assert.deepEqual(accOfConn(ctx, b), all);
    await until(() => lastJoin().look.acc?.length === 4, 8000, 'the viewer is sent all four');
    assert.equal(ctx.conn(a).look.top, itemById(SWEATER).color, 'a top still sets its colour');

    // A tab that joins later gets the list with its holder.
    const late = await ctx.client();
    assert.equal(accOfConn(ctx, late), undefined);
    assert.equal(await hello(ctx, late, a.yearToken), h);
    await until(() => accOfConn(ctx, late)?.length === 4, 8000, 'the late tab');

    const joins = viewer.all((m) => m.t === 'join' && m.id === a.id).length;
    assert.equal((await send(a, { t: 'econ_unwear', wearSlot: 'hat' })).ok, true);
    assert.deepEqual(accOfConn(ctx, a), ['elf-shoes', 'gloves-red', 'sweater-ugly']);
    assert.deepEqual(accOfConn(ctx, b), ['elf-shoes', 'gloves-red', 'sweater-ugly']);
    for (const slot of ['hands', 'shoes', 'top']) assert.equal((await send(a, { t: 'econ_unwear', wearSlot: slot })).ok, true);
    for (const c of [a, b, late]) assert.equal('acc' in ctx.conn(c).look, false, 'nothing worn: no field');
    assert.equal(ctx.conn(a).look.top, LOOK.top);
    await until(() => !('acc' in lastJoin().look), 8000, 'the viewer sees them gone');
    assert.ok(viewer.all((m) => m.t === 'join' && m.id === a.id).length > joins);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('look.acc is never a client\'s: a forged list at connect and in a look edit is dropped, and an edit keeps the server\'s', async () => {
  const ctx = await startServer();
  try {
    const forged = await ctx.client({ ...LOOK, acc: ['antlers', 'santa-hat'] });
    assert.equal('acc' in ctx.conn(forged).look, false, 'dropped at connect');
    const h = await hello(ctx, forged);
    assert.equal('acc' in ctx.conn(forged).look, false, 'and still nothing after the holder is known');

    // A malformed list is not a reason to close the socket; it is just not there.
    const odd = await ctx.client({ ...LOOK, acc: 'santa-hat' });
    assert.equal('acc' in ctx.conn(odd).look, false);

    ctx.advance(5000);
    forged.send({ t: 'look', look: { ...LOOK, top: 0x334455, acc: ['antlers'] } });
    await until(() => ctx.conn(forged).look.top === 0x334455, 8000, 'the look edit');
    assert.equal('acc' in ctx.conn(forged).look, false, 'dropped in a look edit');

    give(ctx, h, HAT);
    await wearKind(ctx, forged, h, HAT);
    assert.deepEqual(accOfConn(ctx, forged), ['santa-hat']);
    ctx.advance(5000);
    forged.send({ t: 'look', look: { ...LOOK, top: 0x556677, acc: ['antlers', 'gloves-red'] } });
    await until(() => ctx.conn(forged).look.top === 0x556677, 8000, 'the second look edit');
    assert.deepEqual(accOfConn(ctx, forged), ['santa-hat'], 'the server\'s list, not the client\'s');
    ctx.advance(5000);
    forged.send({ t: 'look', look: { ...LOOK, top: 0x778899 } });
    await until(() => ctx.conn(forged).look.top === 0x778899, 8000, 'the third look edit');
    assert.deepEqual(accOfConn(ctx, forged), ['santa-hat'], 'an edit without the field keeps it');
    assert.equal(ctx.hub.conns.has(forged.id), true);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('look.acc follows the holder: sign-in keeps the guest\'s, sign-out clears it, another account never shows it', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const g = await hello(ctx, c);
    give(ctx, g, HAT);
    give(ctx, g, GLOVES);
    await wearKind(ctx, c, g, HAT);
    await wearKind(ctx, c, g, GLOVES);
    assert.deepEqual(accOfConn(ctx, c), ['gloves-red', 'santa-hat']);

    const conn = ctx.conn(c);
    conn.account = { pid: 'pid_wd_look1', name: 'Heron' };
    ctx.hub.tickOnce();
    const acct = await until(() => { const id = ctx.year.holderIdOf(conn); return id !== g && id; }, 8000, 'account');
    assert.deepEqual(accOfConn(ctx, c), ['gloves-red', 'santa-hat'], 'the merge keeps what was worn');

    conn.account = null;
    ctx.hub.tickOnce();
    await until(() => ctx.year.holderIdOf(conn) !== acct, 8000, 'signed out');
    await until(() => !('acc' in conn.look), 8000, 'a signed-out tab shows none of the account\'s pieces');

    conn.account = { pid: 'pid_wd_look2', name: 'Otter' };
    ctx.hub.tickOnce();
    const other = await until(() => { const id = ctx.year.holderIdOf(conn); return id !== acct && Number.isInteger(id) && store(ctx).stateOf(id).items.every((i) => i.place !== 'worn') && id; }, 8000, 'the other account');
    assert.notEqual(other, acct);
    assert.equal('acc' in conn.look, false, 'another account wears nothing');

    conn.account = { pid: 'pid_wd_look1', name: 'Heron' };
    ctx.hub.tickOnce();
    await until(() => ctx.year.holderIdOf(conn) === acct, 8000, 'back on the first account');
    await until(() => conn.look.acc?.length === 2, 8000, 'its pieces are shown again');
    assert.deepEqual(accOfConn(ctx, c), ['gloves-red', 'santa-hat']);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});
