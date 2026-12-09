// Child process for server/econ/catalogue.test.js, run with the catalogue-plus-one loader hook (spec D6). It drives a real
// YEAR + ECON server attach through the extra unplanned course geology-99 and prints one JSON line of facts for the parent.
import { createPresenceServer } from '../../core/server.js';
import { loadConfig } from '../../core/config.js';
import { COURSES, DEPARTMENTS, courseById } from '../../../shared/academics.js';
import { BOOK_KIND_COUNT, COURSE_BOOK_COUNT, ITEMS, PASS_CAP, courseBookId } from '../../../shared/econ.js';
import { planFor, planIssues, planProgress } from '../../../shared/degree-plans.js';
import { loadYearCampus } from '../../year/campus.js';
import { attachYear } from '../../year/index.js';
import { attachEcon } from '../index.js';
import { report } from '../admin.js';

const EXTRA_ID = 'geology-99';
const DAY = 86_400_000;
let clock = Date.UTC(2026, 8, 10, 18, 0, 0);
const out = {};
const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
const srv = await createPresenceServer(cfg, {
  chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
});
const yearEnv = {
  YEAR_ENABLED: '1',
  CLASS_GAMES: '0',
  ...(process.env.CREDITS_120 ? { CREDITS_120: process.env.CREDITS_120 } : {}),
};
const year = attachYear(srv.hub, yearEnv, {
  force: true, dbFile: ':memory:', campus: loadYearCampus(), now: () => clock, classCooldownMs: 0,
});
const econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: '1' }, { now: () => clock, rng: (n) => n - 1 });
const ys = year.store;
const es = econ.store;
try {
  const extra = courseById(EXTRA_ID);
  out.courses = COURSES.length;
  out.extra = extra && { id: extra.id, tier: extra.tier, prereq: extra.prereq, sessionsRequired: extra.sessionsRequired, deptId: extra.deptId };
  out.bookKinds = ITEMS.filter((i) => i.category === 'book' && !i.courseId).length;
  out.courseBookKinds = COURSE_BOOK_COUNT;
  out.extraBook = courseBookId(EXTRA_ID);
  out.bookKindCount = BOOK_KIND_COUNT;
  out.departments = DEPARTMENTS.length;
  out.passCap = PASS_CAP;
  out.planIssues = planIssues();

  const h = Number(ys.account('pid-d6').id);
  ys.grantDeed(h, 'q:test-level', 5000, 0, clock);
  if (!ys.declareDepartment(h, 'geology', 5, clock).ok) throw new Error('declare');
  out.enrolBefore = es.enrol(h, EXTRA_ID).code;
  // Finish all planned Geology major courses through YEAR (sessions a day apart, quest deeds), paying with passes.
  const finish = (courseId) => {
    const c = courseById(courseId);
    ys.grantDeed(h, 'q:' + c.questId, 0, 0, clock);
    if (!es.enrol(h, courseId).ok) throw new Error(`enrol ${courseId}`);
    for (let i = 0; i < c.sessionsRequired; i++) {
      es.grant(h, 'book.geology', 1, { ledgerKind: 'admin', system: true });
      const book = es.stateOf(h).items.find((it) => it.kind === 'book.geology' && it.place === 'bag');
      const read = es.readBook(h, book.id, { enrolled: true, sessionsLeft: c.sessionsRequired - i });
      if (!read.ok) throw new Error(`read ${courseId}: ${read.code}`);
      clock += DAY;
      const r = ys.recordCourseSession(h, courseId, 0, clock);
      if (!r.ok) throw new Error(`session ${courseId}: ${r.code}`);
    }
  };
  const geoMajorIds = planFor('geology').blocks.find((b) => b.id === 'major').courses;
  out.majorCount = geoMajorIds.length;
  for (const id of geoMajorIds) finish(id);
  out.enrolAfter = es.enrol(h, EXTRA_ID).ok;
  const ni = econ._internals.needInputs(h);
  out.need = ni.need;
  out.pity = ni.pity;
  es.grant(h, 'chest.book', 1, { ledgerKind: 'admin', system: true });
  const chest = es.stateOf(h).items.find((it) => it.kind === 'chest.book');
  const opened = es.openContainer(h, chest.id, ni);
  out.chestOpened = opened.ok ? opened.opened : opened.code;
  // Extra course through YEAR: a session chest per session, the course reward once.
  const ec = courseById(EXTRA_ID);
  ys.grantDeed(h, 'q:' + ec.questId, 0, 0, clock);
  for (let i = 0; i < ec.sessionsRequired; i++) {
    es.grant(h, 'book.geology', 1, { ledgerKind: 'admin', system: true });
    const book = es.stateOf(h).items.find((it) => it.kind === 'book.geology' && it.place === 'bag');
    es.readBook(h, book.id, { enrolled: true, sessionsLeft: ec.sessionsRequired - i });
    clock += DAY;
    const r = ys.recordCourseSession(h, EXTRA_ID, 0, clock);
    if (!r.ok) throw new Error(`session ${EXTRA_ID}: ${r.code}`);
  }
  const rows = (kind) => ys.db.prepare('SELECT note FROM econ_ledger WHERE holder = ? AND kind = ? ORDER BY id').all(h, kind)
    .map((r) => r.note);
  out.sessionChests = rows('session_chest').filter((n) => n.startsWith(`${EXTRA_ID}#`));
  out.courseRewards = rows('course_reward');
  out.completed = ys.stateOf(h).coursesCompleted;
  const prog = planProgress(planFor('geology'), out.completed);
  out.plan = { electives: prog.electives, credits: prog.credits, major: prog.blocks.find((b) => b.id === 'major').done };
  const rep = report(ys, es, { now: clock, days: 30 });
  out.catalogueLine = rep.lines.find((l) => l.startsWith('catalogue:'));
  out.problems = es.checkInvariants();
} finally {
  econ.close();
  year.close();
  await srv.stop();
}
process.stdout.write(JSON.stringify(out) + '\n');
