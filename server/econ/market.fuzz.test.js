// Randomized market run over server/econ/store.js (its market part): list, buy (partial, wrong price, self, too many), cancel,
// expiry, ban removal, request replays, two "tabs" racing the same listing, account forgets and guest merges, mixed
// with grants, moves, sorts, destroys and claims. Invariants (including the per-listing trade identity) are checked
// every 200 actions and at the end; per-step checks compare each answer with the state it changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openYearStore } from '../year/store.js';
import { openEconStore } from './store.js';
import { renoDayKey } from '../../shared/academics.js';
import { ITEMS, MARKET, listingFee, salesTax } from '../../shared/econ.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KNOWN_CODES = new Set([
  'retired', 'bad_args', 'no_item', 'worn', 'bound', 'not_tradeable', 'price_band', 'listing_cap', 'not_enough_silver',
  'listing_gone', 'self_buy', 'price_changed', 'silver_cap', 'bag_full', 'bad_slot', 'pending_full', 'no_use',
  // A reused req whose stored result is older than REQUEST_TTL_MS (the clock jumps up to 30 h a step) answers
  // stale_req at lookup, before the hourly prune.
  'stale_req',
]);
const TRADEABLE = ITEMS.filter((i) => i.tradeable).map((i) => i.id);
const BOOKS = TRADEABLE.filter((k) => k.startsWith('book.')).slice(0, 4);
const WEAR = TRADEABLE.filter((k) => k.startsWith('wear.')).slice(0, 4);

function runMarketFuzz(seed, steps) {
  const rand = mulberry32(seed);
  const ri = (n) => Math.floor(rand() * n);
  const pickOf = (arr) => arr[ri(arr.length)];
  let clock = Date.UTC(2026, 11, 1, 18);
  const now = () => clock;
  const year = openYearStore({ file: ':memory:', now });
  const econ = openEconStore({ yearStore: year, now, rng: (n) => ri(n) });
  const db = year.db;

  let acctSeq = 0;
  const accounts = [];
  const newAccount = () => { accounts.push(Number(year.account(`mfz-${seed}-${acctSeq++}`).id)); };
  for (let i = 0; i < 5; i++) newAccount();
  let guestSeq = 0;
  const guests = [];
  const newGuest = () => { guests.push(Number(year.createGuest(`mfz-g-${seed}-${guestSeq++}`).id)); };
  for (let i = 0; i < 2; i++) newGuest();
  const tally = {
    ok: 0, refused: 0, codes: {}, listed: 0, bought: 0, partial: 0, sold: 0, cancelled: 0, expired: 0, removed: 0,
    replays: 0, races: 0, forgets: 0, merges: 0,
  };
  const reqId = () => `mf${String(ri(1e9)).padStart(9, '0')}`;
  const recent = [];

  const items = (h, place) => econ.stateOf(h).items.filter((i) => !place || i.place === place);
  const openListings = () => db.prepare("SELECT id FROM econ_listings WHERE state = 'open'").all().map((r) => Number(r.id));
  const anyListing = () => {
    const open = openListings();
    if (open.length && rand() < 0.9) return pickOf(open);
    return 1 + ri(Math.max(5, Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM econ_listings').get().m) + 3));
  };
  const unitFor = (kind) => {
    const band = ITEMS.find((i) => i.id === kind)?.band || { min: 10, max: 400 };
    const r = ri(20);
    if (r === 0) return band.min - 1;
    if (r === 1) return band.max + 1;
    if (r === 2) return band.min;
    if (r === 3) return band.max;
    return band.min + ri(Math.min(200, band.max - band.min));
  };

  function list(h) {
    const bag = items(h, 'bag');
    const row = bag.length && rand() < 0.95 ? pickOf(bag) : { id: 1 + ri(400), qty: 1, kind: pickOf(BOOKS) };
    const qty = rand() < 0.9 ? 1 + ri(row.qty) : row.qty + 1;
    const unit = unitFor(row.kind);
    const before = econ.stateOf(h).silver;
    const r = econ.list(h, row.id, qty, unit, { sellerName: `S${h}`, at: clock });
    if (r.ok) {
      tally.listed++;
      assert.equal(r.fee, listingFee(qty, unit));
      assert.equal(econ.stateOf(h).silver, before - r.fee);
      const l = econ.listingById(r.listingId);
      assert.equal(l.qtyLeft, qty);
      assert.equal(l.expires, clock + MARKET.expiryMs);
    }
    return r;
  }

  function buy(h, { req = null } = {}) {
    const id = anyListing();
    const l = econ.listingById(id);
    const qty = l && rand() < 0.85 ? 1 + ri(l.qtyLeft) : 1 + ri(60);
    const expect = l && rand() < 0.92 ? l.unit : (l?.unit || 10) + 1;
    let ran = false;
    const flag = rand() < 0.1;
    const run = () => { ran = true; return econ.buyInTx(h, id, qty, expect, { ipShared: flag, at: clock }); };
    const sb = l ? econ.stateOf(l.seller).silver : 0;
    const bb = econ.stateOf(h).silver;
    const r = req ? econ.withRequest(h, req, run) : year.tx(run);
    if (r.ok && ran) {
      tally.bought++;
      const after = econ.listingById(id);
      if (after.state === 'sold') tally.sold++; else tally.partial++;
      assert.equal(r.gross, r.bought.qty * l.unit);
      assert.equal(econ.stateOf(l.seller).silver, sb + r.gross - salesTax(r.bought.qty, l.unit), 'seller nets gross - tax');
      assert.equal(econ.stateOf(h).silver, bb - r.gross, 'buyer pays gross');
      assert.equal(after.qtyLeft, l.qtyLeft - r.bought.qty);
    }
    return r;
  }

  function cancel(h) {
    const own = db.prepare("SELECT id FROM econ_listings WHERE seller = ? AND state = 'open'").all(h).map((r) => Number(r.id));
    const id = own.length && rand() < 0.8 ? pickOf(own) : anyListing();
    const r = econ.cancel(h, id, { at: clock });
    if (r.ok) tally.cancelled++;
    return r;
  }

  const ops = [
    [6, (h) => econ.grant(h, pickOf(rand() < 0.7 ? BOOKS : WEAR), 1 + ri(20), {
      ledgerKind: 'admin', system: true, bound: rand() < 0.1, silver: ri(600),
    })],
    [1, (h) => econ.grant(h, 'chest.book', 1, { ledgerKind: 'admin', system: true })],
    [14, list],
    [16, (h) => buy(h)],
    [5, cancel],
    [4, (h) => econ.move(h, items(h, 'bag').length ? pickOf(items(h, 'bag')).id : 1, ri(50), rand() < 0.5 ? undefined : 1 + ri(5))],
    [1, (h) => econ.sort(h)],
    [2, (h) => { const it = items(h); return econ.destroy(h, it.length ? pickOf(it).id : 1, 1 + ri(3)); }],
    [3, (h) => { const p = items(h, 'pending'); return econ.claimPending(h, p.length ? pickOf(p).id : 1); }],
    [2, (h) => { const w = items(h, 'bag').filter((i) => i.kind.startsWith('wear.')); return econ.wear(h, w.length ? pickOf(w).id : 1); }],
    // Replays: a buy or a list under a req, sometimes resent; the resend returns the stored result and does nothing.
    [5, (h) => {
      const reuse = recent.length > 0 && rand() < 0.4;
      const req = reuse ? pickOf(recent) : reqId();
      recent.push(req);
      if (recent.length > 40) recent.shift();
      const r1 = rand() < 0.5 ? buy(h, { req }) : econ.withRequest(h, req, () => {
        const bag = items(h, 'bag');
        if (!bag.length) return { ok: false, code: 'no_item' };
        const row = pickOf(bag);
        return econ.listInTx(h, row.id, 1, unitFor(row.kind), { sellerName: `S${h}`, at: clock });
      });
      if (r1.ok) {
        const before = econ.stateOf(h);
        const listings = db.prepare('SELECT COUNT(*) AS n FROM econ_listings').get().n;
        const r2 = econ.withRequest(h, req, () => { throw new Error('a stored req must not run again'); });
        tally.replays++;
        assert.deepEqual(r2, r1);
        assert.deepEqual(econ.stateOf(h), before);
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM econ_listings').get().n, listings);
      }
      return r1;
    }],
    // Two buyers (or two tabs) on one listing back to back, each asking for more than half of what is left.
    [3, (h) => {
      const open = openListings();
      if (!open.length) return { ok: false, code: 'listing_gone' };
      const id = pickOf(open);
      const l = econ.listingById(id);
      const others = accounts.filter((a) => a !== l.seller);
      const a = pickOf(others);
      const b = rand() < 0.3 ? a : pickOf(others);
      const want = Math.floor(l.qtyLeft / 2) + 1;
      const x = year.tx(() => econ.buyInTx(a, id, want, l.unit, { at: clock }));
      const y = year.tx(() => econ.buyInTx(b, id, want, l.unit, { at: clock }));
      tally.races++;
      assert.ok(!(x.ok && y.ok), 'two buys of more than half cannot both succeed');
      if (x.ok) assert.equal(y.code === 'listing_gone' || y.code === 'not_enough_silver', true, `second buy: ${y.code}`);
      if (x.ok) tally.bought++;
      if (y.ok) tally.bought++;
      return x.ok ? x : y;
    }],
  ];
  const totalWeight = ops.reduce((s, [w]) => s + w, 0);
  const pickOp = () => {
    let roll = ri(totalWeight);
    for (const [w, fn] of ops) {
      if (roll < w) return fn;
      roll -= w;
    }
    return ops[0][1];
  };

  for (let step = 0; step < steps; step++) {
    clock += ri(6) === 0 ? ri(30 * 3600000) : ri(4000);
    const special = ri(1000);
    if (special < 25) {
      const r = econ.expireDue(clock);
      assert.equal(r.ok, true);
      tally.expired += r.expired.length;
      for (const e of r.expired) assert.equal(econ.listingById(e.listingId).state, 'expired');
      continue;
    }
    if (special < 30) {
      const h = pickOf(accounts);
      const r = econ.removeSellerListings(h, 'ban', { at: clock });
      assert.equal(r.ok, true);
      tally.removed += r.removed.length;
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM econ_listings WHERE seller = ? AND state = 'open'").get(h).n, 0);
      continue;
    }
    if (special < 34) {
      // Account deletion: listings removed, items deleted, counterparties keep their rows; a new account joins.
      const h = accounts.splice(ri(accounts.length), 1)[0];
      assert.equal(econ.forget(h).ok, true);
      db.prepare('DELETE FROM holders WHERE id = ?').run(h);
      tally.forgets++;
      newAccount();
      continue;
    }
    if (special < 37 && guests.length) {
      const g = guests.splice(ri(guests.length), 1)[0];
      const a = pickOf(accounts);
      econ.grant(g, pickOf(BOOKS), 1 + ri(5), { ledgerKind: 'admin', system: true, silver: ri(300) });
      const r = year.tx(() => {
        db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, clock, g);
        return econ.mergeInTx(g, a, clock);
      });
      assert.equal(r.ok, true);
      tally.merges++;
      newGuest();
      continue;
    }
    const h = rand() < 0.98 ? pickOf(accounts) : 99999;
    const r = pickOp()(h);
    assert.equal(typeof r, 'object');
    if (r.ok) tally.ok++;
    else {
      assert.ok(KNOWN_CODES.has(r.code), `unexpected code ${r.code}`);
      tally.refused++;
      tally.codes[r.code] = (tally.codes[r.code] || 0) + 1;
    }
    if (step % 200 === 199) assert.deepEqual(econ.checkInvariants(), [], `invariants at step ${step}`);
  }
  // Close the books: expire everything, then the invariants once more.
  clock += MARKET.expiryMs + 1;
  tally.expired += econ.expireDue(clock).expired.length;
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM econ_listings WHERE state = 'open'").get().n, 0);
  assert.deepEqual(econ.checkInvariants(), []);
  // Daily cap respected per holder and Reno day.
  const perDay = db.prepare("SELECT holder, note, COUNT(*) AS n FROM econ_ledger WHERE kind = 'list' GROUP BY holder, note HAVING n > ?").all(MARKET.maxNewPerDay);
  assert.deepEqual(perDay, []);
  assert.ok(renoDayKey(clock));
  return tally;
}

test('randomized market: 4,000 actions over several holders keep every invariant (seed 1)', (t) => {
  const tally = runMarketFuzz(20261205, 4000);
  t.diagnostic(JSON.stringify(tally));
  for (const k of ['listed', 'bought', 'partial', 'sold', 'cancelled', 'expired', 'removed', 'replays', 'races', 'forgets', 'merges']) {
    assert.ok(tally[k] >= 3, `${k}: ${JSON.stringify(tally)}`);
  }
  for (const c of ['listing_gone', 'price_changed', 'self_buy', 'price_band', 'not_enough_silver']) {
    assert.ok(tally.codes[c] >= 1, `${c}: ${JSON.stringify(tally)}`);
  }
});

test('randomized market, second seed (3,000 actions)', (t) => {
  const tally = runMarketFuzz(7, 3000);
  t.diagnostic(JSON.stringify(tally));
  assert.ok(tally.bought >= 20, JSON.stringify(tally));
});
