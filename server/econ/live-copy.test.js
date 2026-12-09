// The new code booted on a copy of a live database (skipped unless ECON_BOOKS_LIVE_COPY names one). The test copies
// that file into its own temporary folder, boots YEAR and ECON on the copy twice with the release switches, and
// deletes the folder afterwards; the named file is only read. It prints counts and agreement only, never a row that
// identifies a holder. Shown: the invariants are clean; wallets, items, books read and course completions are the
// same before the first boot, after it and after the second; department books are still held.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEPARTMENT_IDS } from '../../shared/academics.js';
import { startServer } from './testdata/kit.mjs';

const SOURCE = process.env.ECON_BOOKS_LIVE_COPY || '';
const LIVE = { ECON_ENABLED: '1', CLASS_GAMES: '1', NO_DAILY_CAP: '1', CREDITS_120: '1', ONBOARD_ENABLED: '1' };
const DEPT_BOOKS = DEPARTMENT_IDS.map((d) => `book.${d}`);

/** Digests and counts of the kept data (no row leaves this function). */
function snapshot(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const digest = (sql) => {
      const rows = db.prepare(sql).all();
      return { n: rows.length, hash: createHash('sha256').update(JSON.stringify(rows)).digest('hex') };
    };
    const has = (name) => !!db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
    const marks = DEPT_BOOKS.map(() => '?').join(',');
    return {
      wallets: has('econ_wallet') ? digest('SELECT holder, silver, bag_pages, tasks_done FROM econ_wallet ORDER BY holder') : null,
      items: has('econ_items') ? digest('SELECT id, holder, kind, qty, bound, bind_contents, place, slot, wear_slot, listing FROM econ_items ORDER BY id') : null,
      progress: has('econ_progress') ? digest('SELECT holder, course_id, books FROM econ_progress ORDER BY holder, course_id') : null,
      completions: digest('SELECT holder, course_id FROM course_completions ORDER BY holder, course_id'),
      deptBooks: has('econ_items')
        ? Number(db.prepare(`SELECT COALESCE(SUM(qty), 0) AS n FROM econ_items WHERE kind IN (${marks})`).get(...DEPT_BOOKS).n)
        : 0,
      deptBookHolders: has('econ_items')
        ? Number(db.prepare(`SELECT COUNT(DISTINCT holder) AS n FROM econ_items WHERE kind IN (${marks})`).get(...DEPT_BOOKS).n)
        : 0,
      courseBooks: has('econ_items')
        ? Number(db.prepare(`SELECT COUNT(*) AS n FROM econ_items WHERE kind LIKE 'book.%' AND kind NOT IN (${marks})`).get(...DEPT_BOOKS).n)
        : 0,
    };
  } finally { db.close(); }
}

async function bootOnce(file) {
  const ctx = await startServer({ env: LIVE, yearOpts: { dbFile: file } });
  try {
    assert.ok(ctx.econ, 'ECON attached');
    assert.equal(ctx.hub.econHeld ?? null, null, 'not held');
    const problems = ctx.econ.store.checkInvariants();
    return { problems: problems.length, types: [...new Set(problems.map((p) => p.type))].sort() };
  } finally { await ctx.stop(); }
}

test('live copy: the new code boots on a copy of live data with clean invariants; wallets, items, books read and completions unchanged; department books still held; a second boot changes nothing', { skip: !SOURCE && 'ECON_BOOKS_LIVE_COPY not set', timeout: 600000 }, async (t) => {
  assert.ok(existsSync(SOURCE), 'the named copy exists');
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-live-copy-'));
  try {
    const file = path.join(dir, 'year.sqlite');
    copyFileSync(SOURCE, file);
    for (const ext of ['-wal', '-shm']) if (existsSync(SOURCE + ext)) copyFileSync(SOURCE + ext, file + ext);
    const before = snapshot(file);
    const first = await bootOnce(file);
    const after1 = snapshot(file);
    const second = await bootOnce(file);
    const after2 = snapshot(file);
    const counts = (s) => ({
      wallets: s.wallets?.n ?? 0, items: s.items?.n ?? 0, progress: s.progress?.n ?? 0, completions: s.completions.n,
      deptBooks: s.deptBooks, deptBookHolders: s.deptBookHolders, courseBooks: s.courseBooks,
    });
    t.diagnostic(JSON.stringify({ before: counts(before), first, second, after2: counts(after2) }));
    assert.deepEqual(first, { problems: 0, types: [] }, 'invariants clean after the first boot');
    assert.deepEqual(second, { problems: 0, types: [] }, 'invariants clean after the second boot');
    for (const k of ['wallets', 'items', 'progress', 'completions']) {
      // A copy made before the books tables existed has no books-read rows: its first boot's launch pass writes them
      // from YEAR's record (the release this builds on does the same); every other copy keeps them as they are.
      if (k === 'progress' && before.progress === null) t.diagnostic(`no books tables in the copy: the launch pass wrote ${after1.progress?.n ?? 0} books-read rows`);
      else assert.deepEqual(after1[k], before[k], `${k} unchanged by the first boot`);
      assert.deepEqual(after2[k], after1[k], `${k} unchanged by the second boot`);
    }
    if (process.env.ECON_BOOKS_LIVE_DIGEST) console.log(JSON.stringify({ digest: after1 }));
    assert.equal(after2.deptBooks, before.deptBooks, 'department books still held');
    assert.equal(after2.courseBooks, 0, 'no course book appears from a boot');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false, 'the copy is deleted');
  }
});
