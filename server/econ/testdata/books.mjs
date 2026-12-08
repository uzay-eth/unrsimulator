// Test helper: books read for a course, written the way a merge or the launch pass writes them (an econ_progress row
// plus its `progress` ledger row), so the invariants stay clean. Tests that need a course to complete through YEAR with
// ECON's book rule give the books before the completing action.
import { BOOKS_PER_COURSE } from '../../../shared/academics.js';

/**
 * Set `holder`'s books read for `courseId` to `books` (default BOOKS_PER_COURSE). Runs inside the caller's transaction
 * when one is open, else in its own statement pair. -> the delta written
 */
export function giveBooks(db, holder, courseId, books = BOOKS_PER_COURSE, at = 0) {
  const prev = Number(db.prepare('SELECT books FROM econ_progress WHERE holder = ? AND course_id = ?').get(holder, courseId)?.books || 0);
  const delta = books - prev;
  if (!delta) return 0;
  db.prepare(`INSERT INTO econ_progress (holder, course_id, books) VALUES (?, ?, ?)
    ON CONFLICT (holder, course_id) DO UPDATE SET books = excluded.books`).run(holder, courseId, books);
  db.prepare(`INSERT INTO econ_ledger (holder, at, kind, qty_delta, silver_delta, pass_delta, note)
    VALUES (?, ?, 'progress', 0, 0, 0, ?)`).run(holder, at, `${courseId} ${delta} test`);
  return delta;
}

/** Books read for a course (0 without a row). */
export function booksOf(db, holder, courseId) {
  return Number(db.prepare('SELECT books FROM econ_progress WHERE holder = ? AND course_id = ?').get(holder, courseId)?.books || 0);
}

/**
 * The completing action of the book rule: one Skill Book of the course's department read for `courseId` through the
 * store's read (the path econ_read runs), the course's completion inside that read's transaction. A book already in the
 * bag is used (a lesson's bound books); only without one is a book granted first. -> the read's result
 */
export function readLastBook(econStore, holder, courseId, at) {
  const deptId = String(courseId).replace(/-\d+$/, '');
  const kind = 'book.' + deptId;
  if (!econStore.stateOf(holder).items.some((i) => i.kind === kind && i.place === 'bag')) {
    const g = econStore.grant(holder, kind, 1, { ledgerKind: 'admin', system: true });
    if (!g.ok) throw new Error(`book grant refused: ${g.code}`);
  }
  return econStore.read(holder, { kind, courseId }, at);
}
