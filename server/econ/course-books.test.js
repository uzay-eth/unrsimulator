// Course Skill Books over real sockets: a course book reads only for its own course when that course is readable now,
// with a reason when it is not (passed, prerequisite, not on the plan, plan full, not offered); department books keep
// their wildcard read; the read is replayed by request id and rate limited like every ECON action; a pass carries its
// reward; Book Chests drop course books of the server's catalogue only (never department books); the counter buys any
// unbound Skill Book; with ECON_MARKET unset the market (and its browse filter) does not exist. Every test ends with
// checkInvariants() empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKS_PER_COURSE, coursesForCatalog } from '../../shared/academics.js';
import { COUNTER, COURSE_REWARD, OWNER_ANSWERS, courseOfBook, isCourseBook, itemById } from '../../shared/econ.js';
import { giveBooks } from './testdata/books.mjs';
import { clean, declare, hello, itemsOf, moveAndWalk, qtyOf, send, startServer, until, yearCampus } from './testdata/kit.mjs';

const grant = (ctx, h, kind, qty = 1, extra = {}) => {
  const r = ctx.econ.store.grant(h, kind, qty, { ledgerKind: 'admin', system: true, ...extra });
  assert.equal(r.ok, true, r.code);
};

test('a course book counts for its own course only: undeclared reads any unlocked unfinished course without a plan; a read never enrols', async () => {
  const ctx = await startServer({ env: { CREDITS_120: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    grant(ctx, h, 'book.math-1', 2);
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' });
    assert.deepEqual({ ...r, req: undefined }, {
      t: 'econ_result', req: undefined, ok: true, kind: 'book.math-1', deptId: 'math', courseId: 'math-1', books: 1, booksPerCourse: BOOKS_PER_COURSE, bound: false, completed: [],
    });
    // A courseId other than the book's own course is refused; the book's own course is accepted.
    const other = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1', courseId: 'math-5' });
    assert.deepEqual([other.ok, other.code, other.courseId, other.kind], [false, 'not_target', 'math-5', 'book.math-1']);
    const own = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1', courseId: 'math-1' });
    assert.deepEqual([own.ok, own.courseId, own.books], [true, 'math-1', 2]);
    // Its own course is locked: the prerequisite reason, and nothing changes.
    grant(ctx, h, 'book.math-5', 1);
    const locked = await send(ctx, c, { t: 'econ_read', kind: 'book.math-5' });
    assert.deepEqual([locked.ok, locked.code, locked.reason, locked.courseId, locked.deptId, locked.kind], [false, 'not_readable', 'prereq', 'math-5', 'math', 'book.math-5']);
    assert.equal(ctx.econ.store.booksRead(h, 'math-5'), 0);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'book.math-5'), 1, 'the refused book is kept');
    assert.deepEqual(ctx.econ.store.enrolled(h), [], 'no enrolment from a read');
    // econ_use on a course book is the same read.
    const item = itemsOf(ctx.econ.store.stateOf(h), 'book.math-5')[0];
    const viaUse = await send(ctx, c, { t: 'econ_use', itemId: item.id });
    assert.deepEqual([viaUse.code, viaUse.reason], ['not_readable', 'prereq']);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('course book refusals: passed, not on the plan, plan full (declared), and not offered in the base catalogue', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const es = ctx.econ.store;
    declare(ctx, h, 'math');
    grant(ctx, h, 'book.math-1', 3);
    const off = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' });
    assert.deepEqual([off.code, off.reason, off.courseId], ['not_readable', 'not_on_plan', 'math-1']);
    for (const id of ['cse-1', 'econ-1', 'english-1', 'nres-1']) assert.equal(es.enrol(h, id).ok, true, id);
    const full = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' });
    assert.deepEqual([full.code, full.reason], ['not_readable', 'plan_full']);
    assert.equal(es.booksRead(h, 'math-1'), 0);
    assert.equal(es.unenrol(h, 'nres-1').ok, true);
    assert.equal(es.enrol(h, 'math-1').ok, true);
    giveBooks(ctx.year.store.db, h, 'math-1', BOOKS_PER_COURSE - 1, ctx.clock);
    const pass = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' });
    assert.equal(pass.ok, true, pass.code);
    assert.deepEqual(pass.completed.map((x) => [x.courseId, x.reward]), [['math-1', { silver: COURSE_REWARD.silver, boxes: COURSE_REWARD.boxes }]], 'the pass carries its reward');
    const passed = await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' });
    assert.deepEqual([passed.code, passed.reason, passed.courseId], ['not_readable', 'passed', 'math-1']);
    // The server runs the base catalogue: math-5 (MATH 181) is only in the 120-credit catalogue.
    grant(ctx, h, 'book.math-5', 1);
    const notOffered = await send(ctx, c, { t: 'econ_read', kind: 'book.math-5' });
    assert.deepEqual([notOffered.code, notOffered.reason, notOffered.courseId], ['not_readable', 'not_offered', 'math-5']);
    assert.equal(qtyOf(es.stateOf(h), 'book.math-1'), 2, 'refused books are kept');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('department books keep their wildcard read with a course choice; course books do not count for another course of the department', async () => {
  const ctx = await startServer({ env: { CREDITS_120: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    giveBooks(ctx.year.store.db, h, 'math-1', BOOKS_PER_COURSE - 1, ctx.clock);
    grant(ctx, h, 'book.math-1', 1);
    assert.equal((await send(ctx, c, { t: 'econ_read', kind: 'book.math-1' })).completed.length, 1, 'math-1 passes');
    grant(ctx, h, 'book.math', 2);
    const choose = await send(ctx, c, { t: 'econ_read', kind: 'book.math', courseId: 'math-2' });
    assert.deepEqual([choose.ok, choose.courseId, choose.books], [true, 'math-2', 1]);
    const dflt = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([dflt.ok, dflt.courseId], [true, 'math-2'], 'the default pick: most books read');
    grant(ctx, h, 'book.math-5', 1);
    const r = await send(ctx, c, { t: 'econ_read', kind: 'book.math-5' });
    assert.deepEqual([r.ok, r.courseId, r.books], [true, 'math-5', 1], 'its own course, not the most-read one');
    assert.equal(ctx.econ.store.booksRead(h, 'math-2'), 2);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('a course-book read is replayed by request id (one book, one count) and shares the per-holder rate limit', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    grant(ctx, h, 'book.cse-1', 3);
    const first = await send(ctx, c, { t: 'econ_read', kind: 'book.cse-1', req: 'cbReplay0001' });
    assert.equal(first.ok, true, first.code);
    c.clear();
    c.send({ t: 'econ_read', kind: 'book.cse-1', req: 'cbReplay0001' });
    const again = await c.result('cbReplay0001');
    assert.deepEqual({ ...again }, { ...first }, 'the stored answer');
    assert.equal(ctx.econ.store.booksRead(h, 'cse-1'), 1);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'book.cse-1'), 2);
    // A burst with no clock movement runs out of the shared bucket: some answers are `rate`, and each counted read
    // took exactly one book.
    const reqs = Array.from({ length: 20 }, (_, i) => `cbBurst${String(i).padStart(5, '0')}`);
    grant(ctx, h, 'book.cse-1', 30);
    for (const req of reqs) c.send({ t: 'econ_read', kind: 'book.cse-1', req });
    const answers = await Promise.all(reqs.map((req) => c.result(req)));
    const ok = answers.filter((a) => a.ok).length;
    assert.ok(answers.some((a) => a.code === 'rate'), 'rate limited');
    assert.equal(ctx.econ.store.booksRead(h, 'cse-1'), 1 + ok);
    assert.equal(qtyOf(ctx.econ.store.stateOf(h), 'book.cse-1'), 32 - ok);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('Book Chests drop course books of the server\'s catalogue only, mostly for the holder\'s courses, never department books; the clothing bonus stays', async () => {
  let seed = 99;
  const rng = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  const ctx = await startServer({ rng });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const es = ctx.econ.store;
    declare(ctx, h, 'geology');
    for (const id of ['geology-1', 'math-1']) assert.equal(es.enrol(h, id).ok, true);
    // A held geology department book can be read for geology-1: no pity, so every pick goes through the buckets.
    grant(ctx, h, 'book.geology', 1);
    const catalogue = new Set(coursesForCatalog({ credits120: false }).map((x) => x.id));
    const tally = { on: 0, major: 0, other: 0, wear: 0, books: 0 };
    for (let i = 0; i < 150; i++) {
      grant(ctx, h, 'chest.book', 1);
      const chest = itemsOf(es.stateOf(h), 'chest.book')[0];
      const r = await send(ctx, c, { t: 'econ_use', itemId: chest.id });
      assert.equal(r.ok, true, r.code);
      for (const d of r.opened) {
        const item = itemById(d.kind);
        if (item.category === 'wear') { tally.wear += d.qty; continue; }
        assert.ok(isCourseBook(d.kind), `a course book: ${d.kind}`);
        const cid = courseOfBook(d.kind);
        assert.ok(catalogue.has(cid), `in the server's catalogue: ${cid}`);
        tally.books += d.qty;
        if (cid === 'geology-1' || cid === 'math-1') tally.on += d.qty;
        else if (cid.startsWith('geology-')) tally.major += d.qty;
        else tally.other += d.qty;
      }
      // Clear the drops so the held books do not change the weights.
      for (const it of es.stateOf(h).items.filter((x) => x.place === 'bag' && x.kind !== 'chest.book' && x.kind !== 'book.geology')) es.destroy(h, it.id, it.qty);
    }
    // Expected about 0.80 + 0.07 x 2/36 (any course of the catalogue may also be one of the two).
    const share = tally.on / tally.books;
    assert.ok(share > 0.74 && share < 0.87, `on-course share ${share}`);
    assert.ok(tally.major > 0 && tally.other > 0, JSON.stringify(tally));
    const deptDrops = Number(ctx.year.store.db.prepare(`SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'chest_open'
      AND item_kind IN (${['cse', 'math', 'geology', 'econ', 'english', 'nres', 'ed-studies', 'nursing', 'journalism'].map((d) => `'book.${d}'`).join(',')})`).get(h).n);
    assert.equal(deptDrops, 0, 'no department book drops');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('the counter buys any unbound Skill Book (course or department) at 8 Wolf Bucks, at most 6 a day, at the Joe only; bound ones are refused', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    const es = ctx.econ.store;
    grant(ctx, h, 'book.math-3', 5);
    grant(ctx, h, 'book.math', 3);
    grant(ctx, h, 'book.cse-2', 2, { bound: true });
    const away = await send(ctx, c, { t: 'econ_counter_sell', kind: 'book.math-3', qty: 1 });
    assert.deepEqual([away.ok, away.code, away.place], [false, 'not_at_place', OWNER_ANSWERS.marketPlace]);
    const joe = yearCampus.placeByName.get(OWNER_ANSWERS.marketPlace.toLowerCase());
    await moveAndWalk(ctx, c, joe.x, joe.z);
    ctx.advance(1100); ctx.hub.tickOnce();
    await until(() => c.econ?.atJoe === true, 8000, 'atJoe');
    const silver0 = es.stateOf(h).silver;
    const a = await send(ctx, c, { t: 'econ_counter_sell', kind: 'book.math-3', qty: 4 });
    assert.deepEqual([a.ok, a.silver, a.soldToday], [true, 4 * COUNTER.bookPrice, 4]);
    const b = await send(ctx, c, { t: 'econ_counter_sell', kind: 'book.math', qty: 2 });
    assert.deepEqual([b.ok, b.silver, b.soldToday], [true, 2 * COUNTER.bookPrice, 6]);
    const cap = await send(ctx, c, { t: 'econ_counter_sell', kind: 'book.math-3', qty: 1 });
    assert.deepEqual([cap.code, cap.left], ['daily_cap', 0]);
    assert.equal(es.stateOf(h).silver, silver0 + 6 * COUNTER.bookPrice);
    ctx.advance(86_400_000);
    await moveAndWalk(ctx, c, joe.x, joe.z);
    const bound = await send(ctx, c, { t: 'econ_counter_sell', kind: 'book.cse-2', qty: 1 });
    assert.equal(bound.code, 'bound');
    assert.equal(COUNTER.bookPrice, 8);
    assert.equal(COUNTER.dailyBooks, 6);
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('with ECON_MARKET unset nothing of the market exists: browse (with or without kinds), list and buy answer bad_args; econ_cfg says market false', async () => {
  const ctx = await startServer();
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    grant(ctx, h, 'book.math-1', 1);
    assert.equal(ctx.econ.api?.market ?? ctx.econ.market ?? null, null);
    for (const msg of [{ t: 'econ_mkt_query', kinds: ['book.math-1'] }, { t: 'econ_mkt_query' }, { t: 'econ_mkt_list', itemId: 1, qty: 1, unit: 20 }, { t: 'econ_mkt_buy', listingId: 1, qty: 1, expectUnit: 20 }]) {
      const r = await send(ctx, c, msg);
      assert.deepEqual([r.ok, r.code], [false, 'bad_args'], msg.t);
    }
    const cfg = c.inbox.filter((m) => m.t === 'econ_cfg').at(-1);
    assert.equal(cfg?.market, false);
    assert.equal(c.inbox.some((m) => m.t === 'econ_mkt_page'), false);
    clean(ctx);
  } finally { await ctx.stop(); }
});
