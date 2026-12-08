// The launch pass that turns the gate-era state into books read: once, inside the attach's final
// transaction, holding ECON when it fails. A generated fixture always runs; a copy of a live database runs when
// ECON_BOOKS_LIVE_COPY names one (on a scratch copy of it; the named file is never written).
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOOKS_PER_COURSE, courseById } from '../../shared/academics.js';
import { DAY, clean, count, declare, hello, qtyOf, itemsOf, send, startServer } from './testdata/kit.mjs';
import { giveBooks } from './testdata/books.mjs';

const meta = (db, k) => db.prepare('SELECT v FROM econ_meta WHERE k = ?').get(k)?.v ?? null;
const progressOf = (db, h) => Object.fromEntries(db.prepare('SELECT course_id, books FROM econ_progress WHERE holder = ? ORDER BY course_id').all(h)
  .map((r) => [r.course_id, Number(r.books)]));
const passesOf = (db, h) => Object.fromEntries(db.prepare('SELECT dept_id, n FROM econ_passes WHERE holder = ? AND n <> 0 ORDER BY dept_id').all(h)
  .map((r) => [r.dept_id, Number(r.n)]));

/** Class passes read the gate's way (each read of a Skill Book with an enrolled course short of passes gives one). */
function passes(ctx, h, deptId, n) {
  const es = ctx.econ.store;
  for (let i = 0; i < n; i++) {
    es.grant(h, 'book.' + deptId, 1, { ledgerKind: 'admin', system: true });
    const book = es.stateOf(h).items.find((it) => it.kind === 'book.' + deptId && it.place === 'bag');
    const r = es.readBook(h, book.id, { enrolled: true, sessionsLeft: 4 });
    assert.equal(r.ok, true, r.code);
  }
}

/**
 * A database as the released gate left it: YEAR's sessions and completions from before ECON, class passes from gate
 * reads (the legacy ticket mode runs no launch pass), then the two added tables dropped (they did not exist then).
 * A: math major, math-1 passed, 2 lessons of math-2, 3 math passes (2 fill math-2 to 20, 1 comes back as a book).
 * B: undeclared, 1 lesson of cse-1, 2 cse passes. C: cse major with nothing enrolled, 2 geology passes (no target).
 * D: 6 lessons of econ-1 counted (capped at 20 books, then passed: its prerequisite-free course reaches 20).
 */
async function gateEraWorld() {
  const ctx = await startServer({ econ: false });
  const ys = ctx.year.store;
  const A = Number(ys.account('launch-a').id), B = Number(ys.account('launch-b').id);
  const C = Number(ys.account('launch-c').id), D = Number(ys.createGuest('launch-d').id);
  declare(ctx, A, 'math'); declare(ctx, C, 'cse');
  let t = ctx.clock;
  for (let d = 0; d < 4; d++) assert.equal(ys.recordCourseSession(A, 'math-1', 0, (t += DAY)).ok, true);
  assert.equal(ys.grantDeed(A, 'q:' + courseById('math-1').questId, 0, 0, (t += DAY), { completeCourses: true }).completedCourses.length, 1);
  for (let d = 0; d < 2; d++) assert.equal(ys.recordCourseSession(A, 'math-2', 0, (t += DAY)).ok, true);
  assert.equal(ys.recordCourseSession(B, 'cse-1', 0, (t += DAY)).ok, true);
  for (let d = 0; d < 4; d++) assert.equal(ys.recordCourseSession(D, 'econ-1', 0, (t += DAY)).ok, true);
  ctx.advance(t + DAY - ctx.clock);
  // The gate's ECON: passes from reads.
  ctx.attach({ ECON_BOOK_GATE: '1' });
  assert.ok(ctx.econ, 'gate attach');
  passes(ctx, A, 'math', 3);
  passes(ctx, B, 'cse', 2);
  passes(ctx, C, 'geology', 2);
  ctx.econ.close(); ctx.econ = null;
  // The legacy ticket mode never runs the launch pass: no marker, no progress row.
  const db = ys.db;
  assert.equal(meta(db, 'progress_launch_at'), null, 'no launch pass under the gate');
  assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_progress'), 0);
  // What the released database did not have.
  db.exec('DROP TABLE econ_progress; DROP TABLE econ_guide');
  return { ctx, ys, db, A, B, C, D };
}

test('launch pass: finished courses count 20, courses under way 5 per lesson, passes add 5 to their target, leftovers come back as bound books, and a course at 20 passes once', async () => {
  const w = await gateEraWorld();
  const { ctx, ys, db, A, B, C, D } = w;
  try {
    const credits0 = Object.fromEntries([A, B, C, D].map((h) => [h, ys.stateOf(h).credits]));
    assert.deepEqual([passesOf(db, A), passesOf(db, B), passesOf(db, C)], [{ math: 3 }, { cse: 2 }, { geology: 2 }]);
    ctx.attach();
    assert.ok(ctx.econ, 'attached');
    assert.ok(meta(db, 'progress_launch_at'));
    // A: math-1 passed = 20; math-2: 2 lessons = 10, +5 +5 = 20 (2 passes), 1 pass back as a bound book; math-2 passes.
    assert.deepEqual(progressOf(db, A), { 'math-1': BOOKS_PER_COURSE, 'math-2': BOOKS_PER_COURSE });
    assert.deepEqual(passesOf(db, A), {});
    assert.deepEqual(itemsOf(ctx.econ.store.stateOf(A), 'book.math').map((i) => [i.qty, i.bound]), [[1, true]]);
    assert.ok(ys.stateOf(A).coursesCompleted.includes('math-2'), 'math-2 at 20 with math-1 finished: passed');
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' AND note = 'math-2'", A), 1);
    // B: 1 lesson = 5, +10 = 15; no book back.
    assert.deepEqual(progressOf(db, B), { 'cse-1': 15 });
    assert.deepEqual(passesOf(db, B), {});
    assert.equal(qtyOf(ctx.econ.store.stateOf(B), 'book.cse'), 0);
    // C: no geology target (declared cse, nothing enrolled): both passes back as bound books, no progress.
    assert.deepEqual(progressOf(db, C), {});
    assert.deepEqual(itemsOf(ctx.econ.store.stateOf(C), 'book.geology').map((i) => [i.qty, i.bound]), [[2, true]]);
    // D: 4 lessons = 20 books, econ-1 passes.
    assert.deepEqual(progressOf(db, D), { 'econ-1': BOOKS_PER_COURSE });
    assert.ok(ys.stateOf(D).coursesCompleted.includes('econ-1'));
    // Credits never drop; the guide is done for every holder that read a book.
    for (const h of [A, B, C, D]) assert.ok(ys.stateOf(h).credits >= credits0[h], `credits of ${h}`);
    assert.equal(ys.stateOf(A).credits, credits0[A] + 3);
    for (const h of [A, B, C]) assert.equal(ctx.econ.store.stateOf(h).guideDone, true);
    assert.equal(ctx.econ.store.stateOf(D).guideDone, false);
    clean(ctx);
    // Once: a second attach changes nothing.
    const ledger0 = count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger');
    const comp0 = count(ctx, 'SELECT COUNT(*) AS n FROM course_completions');
    ctx.econ.close(); ctx.econ = null;
    ctx.attach();
    assert.ok(ctx.econ);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger'), ledger0);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM course_completions'), comp0);
    clean(ctx);
  } finally { ctx.hub.econHeld?.stop?.(); await ctx.stop(); }
});

test('launch pass: a failure inside it rolls everything back and holds ECON; the retry migrates once', async () => {
  const { ctx, ys, db, A } = await gateEraWorld();
  try {
    const credits0 = ys.stateOf(A).credits;
    db.exec("CREATE TEMP TRIGGER launch_fault BEFORE INSERT ON econ_ledger WHEN NEW.kind = 'pass_refund' BEGIN SELECT RAISE(ABORT, 'refund write failed'); END");
    ctx.attach();
    assert.equal(ctx.econ, null, 'held');
    assert.ok(ctx.hub.econHeld, 'ECON held, with its retry');
    assert.equal(meta(db, 'progress_launch_at'), null);
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_progress'), 0);
    assert.deepEqual(passesOf(db, A), { math: 3 });
    assert.equal(ys.stateOf(A).credits, credits0);
    db.exec('DROP TRIGGER temp.launch_fault');
    ctx.econ = ctx.hub.econHeld.retry();
    assert.ok(ctx.econ, 'the retry attached');
    assert.equal(ctx.hub.econHeld ?? null, null);
    assert.deepEqual(progressOf(db, A), { 'math-1': BOOKS_PER_COURSE, 'math-2': BOOKS_PER_COURSE });
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' AND note = 'math-2'", A), 1);
    clean(ctx);
  } finally { ctx.hub.econHeld?.stop?.(); await ctx.stop(); }
});

test('legacy ticket mode (ECON_BOOK_GATE=1): the books rule is inert: a lesson gives a session chest, a read gives a pass, a course completes on sessions and the quest, no progress row, no launch pass, a boot warning', async () => {
  const ctx = await startServer({ econ: false, env: { ECON_BOOK_GATE: '1' } });
  const logs = [];
  const log0 = ctx.hub.log;
  ctx.hub.log = (ev, data) => { logs.push(ev); return log0?.call(ctx.hub, ev, data); };
  try {
    assert.ok(ctx.attach(), 'attached');
    assert.ok(logs.includes('econ_legacy_gate'), 'the boot warning');
    const ys = ctx.year.store, es = ctx.econ.store, db = ys.db;
    // A read gives a pass: econ_use on a book (econ_read is refused as the gate's).
    const c = await ctx.client();
    const h = await hello(ctx, c);
    declare(ctx, h, 'math');
    assert.equal(es.enrol(h, 'math-1').ok, true);
    es.grant(h, 'book.math', 1, { ledgerKind: 'admin', system: true });
    const refused = await send(ctx, c, { t: 'econ_read', kind: 'book.math' });
    assert.deepEqual([refused.code, refused.reason], ['no_use', 'book_gate']);
    const book = itemsOf(es.stateOf(h), 'book.math')[0];
    const used = await send(ctx, c, { t: 'econ_use', itemId: book.id });
    assert.equal(used.ok, true, used.code);
    assert.equal(es.stateOf(h).passes.math, 1);
    // A lesson uses the pass and gives the declared player a session chest, no lesson books.
    const chests0 = qtyOf(es.stateOf(h), 'chest.book');
    assert.equal(ys.recordCourseSession(h, 'math-1', 0, ctx.clock).ok, true);
    assert.equal(es.stateOf(h).passes.math ?? 0, 0);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'session_chest'", h), 1);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE kind = 'lesson_books'"), 0);
    assert.equal(qtyOf(es.stateOf(h), 'chest.book'), chests0 + 1);
    // An undeclared player's tier-1 lessons are free; sessions and the quest complete the course.
    const u = Number(ys.account('legacy-u').id);
    assert.equal(ys.recordCourseSession(u, 'cse-1', 0, ctx.clock).ok, true);
    // Sessions and the quest complete the course.
    for (let d = 2; d <= 4; d++) assert.equal(ys.recordCourseSession(u, 'cse-1', 0, ctx.clock + d * DAY).ok, true);
    const q = ys.grantDeed(u, 'q:' + courseById('cse-1').questId, 0, 0, ctx.clock + 5 * DAY, { completeCourses: true });
    assert.deepEqual(q.completedCourses.map((x) => x.courseId), ['cse-1']);
    // Nothing of the books rule: no progress row, no launch marker, also after another attach.
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_progress'), 0);
    assert.equal(meta(db, 'progress_launch_at'), null);
    ctx.econ.close(); ctx.econ = null;
    assert.ok(ctx.attach(), 're-attached');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_progress'), 0);
    assert.equal(meta(db, 'progress_launch_at'), null);
    assert.equal(es.booksRead(h, 'math-1'), 0);
    clean(ctx);
  } finally { ctx.hub.log = log0; await ctx.stop(); }
});

test('books rule, then the legacy ticket mode, then the books rule again: the passes read meanwhile are converted at the next attach (+5 to the target, leftovers as bound books), passes 0; another attach changes nothing', async () => {
  const ctx = await startServer();
  try {
    const ys = ctx.year.store, db = ys.db;
    assert.ok(meta(db, 'progress_launch_at'), 'launched');
    const h = Number(ys.account('gap-a').id);
    declare(ctx, h, 'math');
    assert.equal(ctx.econ.store.enrol(h, 'math-1').ok, true);
    giveBooks(db, h, 'math-1', 18, ctx.clock);
    // The legacy ticket mode: two reads give two math passes.
    ctx.econ.close(); ctx.econ = null;
    assert.ok(ctx.attach({ ECON_BOOK_GATE: '1' }));
    passes(ctx, h, 'math', 2);
    assert.equal(ctx.econ.store.stateOf(h).passes.math, 2);
    assert.equal(ctx.econ.store.booksRead(h, 'math-1'), 18, 'the gate writes no progress');
    // The books rule again: one pass fills math-1 to 20 (it passes), the other comes back as a bound book.
    ctx.econ.close(); ctx.econ = null;
    const credits0 = ys.stateOf(h).credits;
    assert.ok(ctx.attach());
    const es = ctx.econ.store;
    assert.deepEqual(passesOf(db, h), {});
    assert.ok(ys.stateOf(h).coursesCompleted.includes('math-1'));
    assert.equal(ys.stateOf(h).credits, credits0 + 3);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'course_reward' AND note = 'math-1'", h), 1);
    assert.deepEqual(itemsOf(es.stateOf(h), 'book.math').map((i) => [i.qty, i.bound]), [[1, true]]);
    assert.equal(count(ctx, "SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = 'progress' AND note = 'math-1 2 passes'", h), 1);
    clean(ctx);
    const ledger0 = count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger');
    ctx.econ.close(); ctx.econ = null;
    assert.ok(ctx.attach());
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger'), ledger0, 'nothing more');
    clean(ctx);
  } finally { await ctx.stop(); }
});

test('launch pass on a copy of a live database (ECON_BOOKS_LIVE_COPY): credits never drop, passes all go, invariants clean, a second attach changes nothing', async (t) => {
  const file = process.env.ECON_BOOKS_LIVE_COPY;
  if (!file) { t.skip('ECON_BOOKS_LIVE_COPY is not set: no live copy to migrate'); return; }
  assert.ok(existsSync(file), `ECON_BOOKS_LIVE_COPY names no file: ${file}`);
  // Work on a scratch copy: the named file is never opened for writing.
  const dir = mkdtempSync(join(tmpdir(), 'books-launch-'));
  const copy = join(dir, 'year.sqlite');
  copyFileSync(file, copy);
  const ctx = await startServer({ econ: false, yearOpts: { dbFile: copy } });
  try {
    const db = ctx.year.store.db;
    const credits = () => new Map(db.prepare('SELECT id, credits FROM holders WHERE merged_into IS NULL').all().map((r) => [Number(r.id), Number(r.credits)]));
    const before = credits();
    const completions0 = count(ctx, 'SELECT COUNT(*) AS n FROM course_completions');
    const hadMarker = meta(db, 'progress_launch_at');
    ctx.attach();
    assert.ok(ctx.econ, 'attached');
    assert.ok(meta(db, 'progress_launch_at'));
    const after = credits();
    let dropped = 0;
    for (const [h, c] of before) if ((after.get(h) ?? c) < c) dropped++;
    assert.equal(dropped, 0, 'no holder lost credits');
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_passes WHERE n > 0'), 0, 'every pass converted or refunded');
    assert.ok(count(ctx, 'SELECT COUNT(*) AS n FROM course_completions') >= completions0);
    clean(ctx);
    const ledger0 = count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger');
    ctx.econ.close(); ctx.econ = null;
    ctx.attach();
    assert.equal(count(ctx, 'SELECT COUNT(*) AS n FROM econ_ledger'), ledger0, 'once');
    t.diagnostic(`holders ${before.size}, marker before ${hadMarker ? 'set' : 'unset'}, progress rows ${count(ctx, 'SELECT COUNT(*) AS n FROM econ_progress')}, ` +
      `completions ${completions0} -> ${count(ctx, 'SELECT COUNT(*) AS n FROM course_completions')}`);
  } finally { ctx.hub.econHeld?.stop?.(); await ctx.stop(); rmSync(dir, { recursive: true, force: true }); }
});
