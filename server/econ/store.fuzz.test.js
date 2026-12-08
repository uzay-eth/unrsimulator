// Randomized run over server/econ/store.js: 5,000 mixed operations over a few holders, including request replays,
// listed items (raw, standing in for the market PR), guest merges and forgets. checkInvariants() stays empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openYearStore } from '../year/store.js';
import { openEconStore } from './store.js';
import { COURSES, DEPARTMENT_IDS, renoDayKey } from '../../shared/academics.js';
import { ITEMS, renoWeekKey, storeRack, wearItems } from '../../shared/econ.js';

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

// stale_req: a guest's request older than the 7-day window moves to its account as a tombstone (spec 9) and the
// account resends it.
const KNOWN_CODES = new Set([
  'stale_req', 'retired', 'bad_args', 'no_item', 'no_use', 'worn', 'bag_full', 'pending_full', 'bad_slot', 'daily_cap', 'bound',
  'silver_cap', 'not_in_rack', 'not_enough_silver', 'page_max', 'load_full', 'not_enrolled', 'no_task', 'task_too_soon',
  'too_soon_at_place', 'needs_major', 'prereq_required', 'course_already_completed', 'dept_enrolled',
]);

function runFuzz(seed, steps) {
  const rand = mulberry32(seed);
  const ri = (n) => Math.floor(rand() * n);
  const pickOf = (arr) => arr[ri(arr.length)];
  let clock = Date.UTC(2026, 11, 1, 18);
  const now = () => clock;
  const year = openYearStore({ file: ':memory:', now });
  const econ = openEconStore({ yearStore: year, now, rng: (n) => ri(n) });
  const db = year.db;

  const declare = (id) => { db.prepare('UPDATE holders SET department = ? WHERE id = ?').run(pickOf(DEPARTMENT_IDS), id); return id; };
  const accounts = [declare(Number(year.account('fz-a').id)), declare(Number(year.account('fz-b').id))];
  let guestSeq = 0;
  const guests = [];
  const newGuest = () => { guests.push(declare(Number(year.createGuest(`fz-guest-${guestSeq++}`).id))); };
  for (let i = 0; i < 3; i++) newGuest();
  const live = () => [...accounts, ...guests];
  const kinds = ITEMS.map((i) => i.id);
  const tally = { ok: 0, refused: 0, codes: {}, completions: 0, merges: 0, drops: 0, forgets: 0, replays: 0, listed: 0, sessions: 0 };

  const itemsOf = (h, place) => econ.stateOf(h).items.filter((i) => !place || i.place === place);
  const anyItem = (h, place) => {
    const items = itemsOf(h, place);
    return items.length ? pickOf(items).id : 1 + ri(50);
  };
  const reqId = () => `fz${String(ri(1e9)).padStart(9, '0')}`;
  const recentReqs = [];

  function listRaw(h) {
    const bag = itemsOf(h, 'bag').filter((i) => !i.bound && (i.kind.startsWith('book.') || i.kind.startsWith('wear.')));
    if (!bag.length) return { ok: false, code: 'no_item' };
    const item = pickOf(bag);
    const st = econ.stateOf(h);
    if (st.silver < 5) return { ok: false, code: 'not_enough_silver' };
    const qty = 1 + ri(item.qty);
    return year.tx(() => {
      const row = db.prepare('SELECT * FROM econ_items WHERE id = ?').get(item.id);
      const lid = Number(db.prepare(`INSERT INTO econ_listings (seller, seller_name, kind, qty_start, qty_left,
        unit_price, fee, created, expires, state) VALUES (?, 'x', ?, ?, ?, 20, 1, ?, ?, 'open')`)
        .run(h, row.kind, qty, qty, clock, clock + 1000).lastInsertRowid);
      if (qty === Number(row.qty)) {
        db.prepare("UPDATE econ_items SET place = 'listed', slot = NULL, listing = ? WHERE id = ?").run(lid, row.id);
      } else {
        db.prepare('UPDATE econ_items SET qty = qty - ? WHERE id = ?').run(qty, row.id);
        db.prepare(`INSERT INTO econ_items (holder, kind, qty, bound, bind_contents, place, listing, created, origin)
          VALUES (?, ?, ?, 0, 0, 'listed', ?, ?, ?)`).run(h, row.kind, qty, lid, clock, row.origin);
      }
      db.prepare("INSERT INTO econ_ledger (holder, at, kind, item_kind, listing) VALUES (?, ?, 'list', ?, ?)").run(h, clock, row.kind, lid);
      db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, listing) VALUES (?, ?, 'list_fee', -1, ?)").run(h, clock, lid);
      db.prepare('UPDATE econ_wallet SET silver = silver - 1 WHERE holder = ?').run(h);
      tally.listed++;
      return { ok: true };
    });
  }

  const ops = [
    [8, (h) => econ.grant(h, pickOf(kinds), 1 + ri(30), {
      ledgerKind: 'admin', system: rand() < 0.5, bound: rand() < 0.3, bindContents: rand() < 0.2, silver: ri(400),
    })],
    [8, (h) => econ.openContainer(h, anyItem(h, 'bag'), rand() < 0.5 ? {} : { need: { [pickOf(DEPARTMENT_IDS)]: 3 }, pity: { [pickOf(DEPARTMENT_IDS)]: 1 } })],
    [6, (h) => econ.readBook(h, anyItem(h, 'bag'), { enrolled: rand() < 0.8, grandfathered: rand() < 0.1, sessionsLeft: ri(5) })],
    [3, (h) => econ.usePass(h, pickOf(DEPARTMENT_IDS))],
    [5, (h) => econ.wear(h, anyItem(h, 'bag'))],
    [3, (h) => econ.unwear(h, pickOf(['top', 'bottom', 'shoes', 'hat']))],
    [8, (h) => econ.move(h, anyItem(h, 'bag'), ri(140) - 2, rand() < 0.5 ? undefined : 1 + ri(25))],
    [2, (h) => econ.sort(h)],
    [3, (h) => econ.destroy(h, anyItem(h), 1 + ri(10))],
    [4, (h) => econ.claimPending(h, anyItem(h, 'pending'))],
    [4, (h) => econ.counterSell(h, pickOf(kinds), 1 + ri(4), renoDayKey(clock))],
    [3, (h) => econ.storeBuy(h, rand() < 0.8 ? pickOf(storeRack(renoWeekKey(clock))).id : pickOf(wearItems()).id, renoWeekKey(clock))],
    [1, (h) => econ.pageBuy(h)],
    [3, (h) => econ.enrol(h, pickOf(COURSES).id, { grandfathered: rand() < 0.1 })],
    [2, (h) => econ.unenrol(h, pickOf(COURSES).id)],
    [3, (h) => econ.fillTasks(h, clock)],
    [3, (h) => econ.markArrived(h, 1 + ri(Math.max(1, econ.openTasks(h).at(-1)?.seq || 3)), clock - ri(6000))],
    [4, (h) => econ.claimTask(h, 1 + ri(Math.max(1, econ.openTasks(h).at(-1)?.seq || 3)), clock)],
    [4, (h) => {
      // Arrive at every open task a dwell ago, then claim one: two of these within 20 s hit the claim gap.
      const open = econ.openTasks(h);
      for (const t of open) econ.markArrived(h, t.seq, Math.max(t.created, clock - 3000 - ri(3000)));
      return econ.claimTask(h, open.length ? pickOf(open).seq : 1, clock);
    }],
    [3, (h) => year.tx(() => {
      // A counted YEAR session: the hook's chest, then the session row (spec D3), in one transaction.
      const course = pickOf(COURSES);
      const r = econ.sessionChestInTx(h, course.id, clock);
      db.prepare(`INSERT INTO course_sessions (holder, course_id, dept_id, day_key, xp, at) VALUES (?, ?, ?, ?, 0, ?)`)
        .run(h, course.id, course.deptId, `fz-${++tally.sessions}`, clock);
      return r;
    })],
    [1, (h) => econ.starter(h)],
    [1, (h) => econ.welcome(h)],
    [2, (h) => econ.courseReward(h, pickOf(COURSES).id)],
    [5, (h) => {
      const reuse = recentReqs.length > 0 && rand() < 0.4;
      const req = reuse ? pickOf(recentReqs) : reqId();
      if (reuse) tally.replays++;
      recentReqs.push(req);
      if (recentReqs.length > 30) recentReqs.shift();
      // A req id is unique across holders (spec 9): one another holder holds runs nothing and answers retired.
      const owner = db.prepare('SELECT holder FROM econ_requests WHERE req_id = ?').get(req);
      const foreign = owner && Number(owner.holder) !== h;
      const was = foreign ? econ.stateOf(h) : null;
      const r1 = econ.withRequest(h, req, () => econ.openContainerInTx(h, anyItem(h, 'bag'), {}));
      if (foreign) {
        tally.foreignReqs = (tally.foreignReqs || 0) + 1;
        assert.equal(r1.code, 'retired', 'a receipt of another holder: nothing runs');
        assert.deepEqual(econ.stateOf(h), was, 'a receipt of another holder: nothing changes');
      }
      if (r1.ok) {
        const before = econ.stateOf(h);
        const r2 = econ.withRequest(h, req, () => econ.openContainerInTx(h, anyItem(h, 'bag'), {}));
        tally.replays++;
        assert.deepEqual(r2, r1, 'replay returns the stored result');
        assert.deepEqual(econ.stateOf(h), before, 'replay does nothing');
      }
      return r1;
    }],
    [2, (h) => listRaw(h)],
    [2, (h) => {
      // YEAR completes a course (stands in for course_completions written by YEAR), then the reward hook runs.
      const course = pickOf(COURSES);
      if (course.prereq && !db.prepare('SELECT 1 FROM course_completions WHERE holder = ? AND course_id = ?').get(h, course.prereq)) {
        return { ok: false, code: 'prereq_required' };
      }
      db.prepare(`INSERT OR IGNORE INTO course_completions (holder, course_id, dept_id, xp, credits, at)
        VALUES (?, ?, ?, 0, 3, ?)`).run(h, course.id, course.deptId, clock);
      tally.completions++;
      return econ.courseReward(h, course.id);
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
    clock += ri(4) === 0 ? ri(3 * 3600000) : ri(5000);
    const special = ri(1000);
    if (special < 6 && guests.length > 0) {
      // Guest -> account merge, inside a YEAR-style transaction that first retires the guest.
      const g = guests.splice(ri(guests.length), 1)[0];
      const a = pickOf(accounts);
      const r = year.tx(() => {
        db.prepare('UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ?').run(a, clock, g);
        return econ.mergeInTx(g, a, clock);
      });
      assert.equal(r.ok, true);
      if (r.carried) tally.merges++;
      if (r.dropped) tally.drops++;
      const gs = econ.stateOf(g);
      assert.equal(gs.silver, 0);
      assert.deepEqual(gs.items, []);
      assert.deepEqual(gs.passes, {});
      newGuest();
      continue;
    }
    if (special < 8 && guests.length > 0) {
      const g = guests.splice(ri(guests.length), 1)[0];
      assert.equal(econ.forget(g).ok, true);
      tally.forgets++;
      newGuest();
      continue;
    }
    const h = rand() < 0.97 ? pickOf(live()) : 9999;
    const r = pickOp()(h);
    if (typeof r === 'boolean') {
      tally[r ? 'ok' : 'refused']++;
    } else {
      assert.equal(typeof r, 'object');
      if (r.ok) tally.ok++;
      else {
        assert.ok(KNOWN_CODES.has(r.code), `unexpected code ${r.code}`);
        tally.refused++;
        tally.codes[r.code] = (tally.codes[r.code] || 0) + 1;
      }
    }
    if (step % 250 === 249) assert.deepEqual(econ.checkInvariants(), [], `invariants at step ${step}`);
  }
  assert.deepEqual(econ.checkInvariants(), []);
  return tally;
}

test('randomized 5,000 mixed operations (incl. merges, forgets, replays, listed rows) keep invariants clean', (t) => {
  // Seed 20261210: request ids became unique across holders, which changed the random stream; this seed
  // exercises every path asserted below (20261205 no longer reached the claim gap).
  const tally = runFuzz(20261210, 5000);
  t.diagnostic(JSON.stringify(tally));
  // The run must actually exercise the paths it claims to.
  assert.ok(tally.ok > 1000, JSON.stringify(tally));
  assert.ok(tally.merges >= 1, JSON.stringify(tally));
  assert.ok(tally.forgets >= 1, JSON.stringify(tally));
  assert.ok(tally.listed >= 5, JSON.stringify(tally));
  assert.ok(tally.codes.task_too_soon >= 1, `the 20 s claim gap is exercised: ${JSON.stringify(tally.codes)}`);
});

test('randomized run, second seed', (t) => {
  const tally = runFuzz(7, 2000);
  t.diagnostic(JSON.stringify(tally));
  assert.ok(tally.ok > 500, JSON.stringify(tally));
});
