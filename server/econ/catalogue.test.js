// Spec D6: every ECON count comes from the course catalogue, never from 36. A child process loads the server with
// one extra course injected into shared/academics.js (a fifth Geology course: an existing department, the next tier)
// and checks need, pity, enrol prerequisites, the chest roll, plan progress, the session chest and the course reward.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { COURSES, DEFAULT_CREDITS_120 } from '../../shared/academics.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { openYearStore } from '../year/store.js';
import { openEconStore } from './store.js';

const here = path.dirname(fileURLToPath(import.meta.url));

test('D6: one extra catalogue course flows through need, pity, enrol, chests, plan, session chest and course reward', () => {
  const stdout = execFileSync(process.execPath, [
    '--import', path.join(here, 'testdata/catalogue-plus-one.mjs'), path.join(here, 'testdata/catalogue-child.mjs'),
  ], { encoding: 'utf8', timeout: 120000 });
  const r = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.equal(r.courses, COURSES.length + 1, 'the hook added one course');
  assert.deepEqual(r.extra, {
    id: 'geology-99',
    tier: DEFAULT_CREDITS_120 ? 7 : 5,
    prereq: 'geology-4',
    sessionsRequired: 4,
    deptId: 'geology',
  });
  // Exactly one department book kind per department, whatever the course count; one course book per course, the
  // extra course included.
  assert.equal(r.bookKinds, 9);
  assert.equal(r.courseBookKinds, 57);
  assert.equal(r.extraBook, 'book.geology-99');
  assert.equal(r.bookKindCount, r.departments);
  assert.equal(r.passCap, 4);
  assert.deepEqual(r.planIssues, [], 'plans list only real courses; the new one is simply unplanned');
  assert.equal(r.enrolBefore, 'prereq_required');
  assert.equal(r.enrolAfter, true);
  assert.deepEqual(r.need, { geology: 4 });
  assert.deepEqual(r.pity, { geology: 4 });
  assert.ok(Array.isArray(r.chestOpened) && r.chestOpened.some((o) => o.kind === 'book.geology'), JSON.stringify(r.chestOpened));
  assert.deepEqual(r.sessionChests, ['geology-99#1', 'geology-99#2', 'geology-99#3', 'geology-99#4']);
  assert.deepEqual(r.courseRewards.filter((n) => n === 'geology-99'), ['geology-99'], 'the course reward once');
  assert.ok(r.completed.includes('geology-99'));
  assert.deepEqual(r.plan.electives, ['geology-99'], 'an unplanned course counts as an elective');
  assert.equal(r.plan.major, true);
  assert.equal(r.plan.credits, (r.majorCount + 1) * 3);
  assert.equal(r.catalogueLine, `catalogue: ${COURSES.length + 1} courses in 9 departments, pass cap 4, lifetime course money ${100 * (COURSES.length + 1)} WB per holder`);
  assert.deepEqual(r.problems, []);
});

test('D6: an ECON database made under PASS_CAP 4 takes a catalogue with a 5-session course with no schema change: the 5th pass is read and used', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-passcap-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'year.sqlite');
  {
    // The released schema, made under today's catalogue (PASS_CAP 4): econ_passes is bounded by PASS_SCHEMA_MAX (100),
    // not by PASS_CAP, so a later catalogue needs no schema change (there is no upgrade chain, spec 8 / 10).
    const ys = openYearStore({ file });
    const es = openEconStore({ yearStore: ys });
    assert.equal(es.schemaVersion(), 1);
    assert.match(ys.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'econ_passes'").get().sql, /n <= 100\b/);
    const a = Number(ys.account('PASSCAP00001').id);
    ys.grantDeed(a, 'q:test-level', 5000);
    assert.equal(ys.declareDepartment(a, 'geology').ok, true);
    ys.close();
  }
  const stdout = execFileSync(process.execPath, [
    '--import', path.join(here, 'testdata/catalogue-five-sessions.mjs'), path.join(here, 'testdata/pass-cap-child.mjs'), file,
  ], { encoding: 'utf8', timeout: 120000 });
  const r = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.equal(r.error, null);
  assert.deepEqual([r.passCap, r.sessions, r.schema], [5, 5, 1], 'the hook made PASS_CAP 5; the same released schema (1) serves it');
  assert.deepEqual(r.reads, [true, true, true, true, true]);
  assert.equal(r.passes, 5);
  assert.deepEqual(r.sixth, { ok: false, code: 'no_use', reason: 'enough_passes' }, 'the real cap is enforced in code');
  assert.deepEqual([r.use1, r.use2, r.use3, r.use4, r.use5, r.after], [true, true, true, true, true, 0], 'the 5th pass is used');
  assert.deepEqual(r.problems, []);
});
