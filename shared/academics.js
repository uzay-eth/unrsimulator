// Shared academic standing, real UNR colleges & departments, XP vs credit rules, and nameplate formatters.
// Plain ES module with zero DOM dependencies, imported by server/year/** and lazily by src/year/academics/**.
// Every real UNR fact is cited in docs/year/ACADEMICS-SOURCES.md (verified 2026-12-05 against live unr.edu pages).
import { MAX_LEVEL } from './protocol.js';

export const DECLARE_MIN_LEVEL = 5;
export const UNDECLARED_LABEL = 'Undeclared';
export const GRADUATION_CREDITS = 120;
export const MAX_CREDITS = 150;

// Real UNR undergraduate class standing by earned semester credits (30 credits/year across a 120-credit degree).
// Source: docs/year/ACADEMICS-SOURCES.md §1.
export const STANDINGS = Object.freeze([
  Object.freeze({ id: 'freshman', label: 'Freshman', minCredits: 0, nextCredits: 30, nextId: 'sophomore' }),
  Object.freeze({ id: 'sophomore', label: 'Sophomore', minCredits: 30, nextCredits: 60, nextId: 'junior' }),
  Object.freeze({ id: 'junior', label: 'Junior', minCredits: 60, nextCredits: 90, nextId: 'senior' }),
  Object.freeze({ id: 'senior', label: 'Senior', minCredits: 90, nextCredits: 120, nextId: null }),
]);

export const STANDING_IDS = Object.freeze(STANDINGS.map((s) => s.id));
const STANDING_MAP = new Map(STANDINGS.map((s) => [s.id, s]));

// Nine real UNR departments across all eight mapped undergraduate colleges/schools, each paired with a distinct
// building footprint in public/data/world.json. Accent colours come from the game's own palette (shared/protocol.js).
export const DEPARTMENTS = Object.freeze([
  Object.freeze({
    id: 'cse',
    name: 'Computer Science & Engineering',
    short: 'CSE',
    college: 'College of Engineering',
    collegeShort: 'Engineering',
    bannerIndex: 3,
    color: 0xd9622b,
    building: 'William N. Pennington Engineering Building',
    place: 'William Pennington Engineering Building',
    buildingRef: 'w960774288',
    classTitle: 'Computing & Systems Seminar',
    source: 'https://www.unr.edu/cse',
  }),
  Object.freeze({
    id: 'math',
    name: 'Mathematics & Statistics',
    short: 'Math',
    college: 'College of Science',
    collegeShort: 'Science',
    bannerIndex: 5,
    color: 0x2aa6a0,
    building: 'Davidson Mathematics and Science Center',
    place: 'Davidson Mathematics and Science Center',
    buildingRef: 'w354410048',
    classTitle: 'Mathematics & Statistics Lecture',
    source: 'https://www.unr.edu/math',
  }),
  Object.freeze({
    id: 'geology',
    name: 'Geological Sciences & Engineering',
    short: 'Geology',
    college: 'College of Science',
    collegeShort: 'Science',
    bannerIndex: 5,
    color: 0x2aa6a0,
    building: 'Paul Laxalt Mineral Engineering',
    place: 'Paul Laxalt Mineral Engineering',
    buildingRef: 'w354410164',
    classTitle: 'Earth & Mineral Sciences Lab',
    source: 'https://www.unr.edu/geology',
  }),
  Object.freeze({
    id: 'econ',
    name: 'Economics',
    short: 'Econ',
    college: 'College of Business',
    collegeShort: 'Business',
    bannerIndex: 1,
    color: 0x2f6db5,
    building: 'John Tulloch Business Building',
    place: 'John Tulloch Business Building',
    buildingRef: 'w1424521873',
    classTitle: 'Economics Colloquium',
    source: 'https://www.unr.edu/business/departments-and-disciplines/economics',
  }),
  Object.freeze({
    id: 'english',
    name: 'English',
    short: 'English',
    college: 'College of Liberal Arts',
    collegeShort: 'Liberal Arts',
    bannerIndex: 4,
    color: 0x8c4fb8,
    building: 'Frandsen Humanities',
    place: 'Frandsen Humanities',
    buildingRef: 'w354410067',
    classTitle: 'Literature & Writing Seminar',
    source: 'https://www.unr.edu/english',
  }),
  Object.freeze({
    id: 'nres',
    name: 'Natural Resources & Environmental Science',
    short: 'NRES',
    college: 'College of Agriculture, Biotechnology and Natural Resources',
    collegeShort: 'CABNR',
    bannerIndex: 0,
    color: 0x5f9e3a,
    building: 'Max C. Fleischmann Agriculture Building',
    place: 'Fleischmann Agriculture',
    buildingRef: 'w354410065',
    classTitle: 'Environmental Science Lab',
    source: 'https://www.unr.edu/nres',
  }),
  Object.freeze({
    id: 'ed-studies',
    name: 'Educational Studies',
    short: 'Education',
    college: 'College of Education and Human Development',
    collegeShort: 'Education',
    bannerIndex: 2,
    color: 0xe0a32e,
    building: 'William J. Raggio Building',
    place: 'William J. Raggio Building',
    buildingRef: 'w354410238',
    classTitle: 'Educational Studies Workshop',
    source: 'https://www.unr.edu/education/about/faculty-and-staff/department-educational-studies',
  }),
  Object.freeze({
    id: 'nursing',
    name: 'Nursing',
    short: 'Nursing',
    college: 'Orvis School of Nursing',
    collegeShort: 'Nursing',
    bannerIndex: 6,
    color: 0xd9487a,
    building: 'William N. Pennington Health Sciences Building',
    place: 'William N. Pennington Heath Sciences Education',
    buildingRef: 'w354410239',
    classTitle: 'Health Sciences Clinical Lab',
    source: 'https://www.unr.edu/nursing',
  }),
  Object.freeze({
    id: 'journalism',
    name: 'Journalism',
    short: 'Journalism',
    college: 'Reynolds School of Journalism',
    collegeShort: 'Journalism',
    bannerIndex: 8,
    color: 0xc23b3b,
    building: 'Donald W. Reynolds School of Journalism',
    place: 'Reynolds School of Journalism',
    buildingRef: 'w354410184',
    classTitle: 'Newsroom & Media Workshop',
    source: 'https://www.unr.edu/journalism',
  }),
]);

export const DEPARTMENT_IDS = Object.freeze(DEPARTMENTS.map((d) => d.id));
const DEPT_MAP = new Map(DEPARTMENTS.map((d) => [d.id, d]));

// XP & course-credit pacing rules (modelled on real UNR semester courses & class years).
// Per-session attendance awards small XP (never credits). A course's 3 credits are awarded ONCE upon completing BOTH:
//   (1) SESSIONS_PER_COURSE (4) attended sessions at the department building, AND
//   (2) the course's class-linked campus quest (verified server-side on foot).
// Default mode (NO_DAILY_CAP off): enforces 1 session/course/Reno day, 4 distinct Reno days, and MAX_DAILY_SESSIONS (2)/day.
// Uncapped mode (NO_DAILY_CAP=1 / VITE_NO_DAILY_CAP=1): removes all daily & distinct-day caps while keeping non-capping
// anti-abuse guards (per-step rate guard, 15-min timeout, on-foot presence, NO_DAILY_CAP_COOLDOWN_MS short breather) so
// an active player can finish a 120-credit degree (~160 mini-game sessions at ~3-4 min each + campus fieldwork) in ~12 h.
export const SESSIONS_PER_COURSE = 4;
export const MAX_DAILY_SESSIONS = 2;
export const COURSE_CREDITS = 3;

export const SERVER_XP_RULES = Object.freeze({
  footMetres: 25,       // 1 XP per 25 m on foot (XP only, never credits)
  mountedMetres: 60,    // 1 XP per 60 m on broom (XP only, never credits)
  building: 15,         // first visit to a named building (XP only)
  landmark: 60,         // first visit to a landmark (XP only)
  npc: 30,              // first conversation with a campus character (XP only)
  perMinute: 2,         // active minute on campus (XP only)
  sessionXp: 25,        // small XP per attended class session (0 credits — credits come from finishing the course)
  courseXp: 60,         // bonus XP on one-time course completion
  courseCredits: COURSE_CREDITS, // 3 academic credits granted ONCE per completed course, never repeatable
  classXp: 25,          // alias for sessionXp
  classCredits: 0,      // single session grants 0 credits
});

export const CLASS_DURATION_MS = 6000;
export const CLASS_COOLDOWN_MS = 60_000;        // default mode: minimum gap between sessions on the same day
export const NO_DAILY_CAP_COOLDOWN_MS = 10_000; // NO_DAILY_CAP=1: short anti-script breather between sessions (seconds)

// Server-authoritative quest reward table.
// Academic credits come ONLY from completed courses (+3 cr once each) and NevadaFIT (+1 real UNR credit, once).
// Campus fieldwork errands grant XP and satisfy linked course quest requirements (0 standalone credits).
// Collecting quests grant XP only and NEVER grant credits.
export const QUEST_REWARDS = Object.freeze({
  // Real 1-credit UNR orientation course (www.unr.edu/nevadafit)
  nevadafit: Object.freeze({
    id: 'nevadafit', kind: 'place', place: 'John Mackay', r: 24,
    xp: 80, credits: 1, classLinked: true, title: 'NevadaFIT orientation',
  }),
  'year-august': Object.freeze({
    id: 'year-august', kind: 'place', place: 'Manzanita Lake', r: 60,
    xp: 60, credits: 0, classLinked: true, title: 'First Year · August: Move-in',
  }),
  // Class-linked campus fieldwork quests (XP on completion + satisfy linked department course quest requirement)
  advising: Object.freeze({
    id: 'advising', kind: 'place', place: 'William N Pennington Student Achievement Center', r: 36,
    xp: 40, credits: 0, classLinked: true, title: 'Find the Advising Center',
  }),
  keck: Object.freeze({
    id: 'keck', kind: 'place', place: 'Mackay Mines', r: 28,
    xp: 80, credits: 0, classLinked: true, title: 'Minerals and silver',
  }),
  library: Object.freeze({
    id: 'library', kind: 'place', place: 'Mathewson-IGT Knowledge Center', r: 46,
    xp: 60, credits: 0, classLinked: true, title: 'A library session',
  }),
  planetarium: Object.freeze({
    id: 'planetarium', kind: 'place', place: 'Fleischmann Planetarium', r: 30,
    xp: 100, credits: 0, classLinked: true, title: 'A night under the dome',
  }),
  // Campus errands (XP only, zero credits; also usable as fieldwork for courses)
  'first-building': Object.freeze({
    id: 'first-building', kind: 'place', place: 'Morrill Hall', r: 28,
    xp: 60, credits: 0, classLinked: false, title: 'Where it all began',
  }),
  'first-meal': Object.freeze({
    id: 'first-meal', kind: 'place', place: 'Argenta Hall', r: 38,
    xp: 40, credits: 0, classLinked: false, title: 'A first meal on campus',
  }),
  'the-joe': Object.freeze({
    id: 'the-joe', kind: 'place', place: 'Joe Crowley Student Union', r: 38,
    xp: 80, credits: 0, classLinked: false, title: 'Meet at the Joe',
  }),
  workout: Object.freeze({
    id: 'workout', kind: 'place', place: 'E. L. Wiegand Fitness Center', r: 42,
    xp: 100, credits: 0, classLinked: false, title: 'Laps on the indoor track',
  }),
  lawlor: Object.freeze({
    id: 'lawlor', kind: 'place', place: 'Lawlor Events Center', r: 64,
    xp: 120, credits: 0, classLinked: false, title: 'Game night at Lawlor',
  }),
  stadium: Object.freeze({
    id: 'stadium', kind: 'place', place: 'Mackay Stadium', r: 60,
    xp: 150, credits: 0, classLinked: false, title: 'A game at Mackay Stadium',
  }),
  // Collecting quests: XP only, NEVER academic credits
  'collect-pebbles': Object.freeze({
    id: 'collect-pebbles', kind: 'collect', collectKind: 'pebble', count: 3,
    xp: 60, credits: 0, classLinked: false, title: 'Hector needs three lake pebbles',
  }),
  'collect-cranes': Object.freeze({
    id: 'collect-cranes', kind: 'collect', collectKind: 'crane', count: 3,
    xp: 80, credits: 0, classLinked: false, title: 'Nadia needs three paper cranes',
  }),
  'collect-cones': Object.freeze({
    id: 'collect-cones', kind: 'collect', collectKind: 'cone', count: 3,
    xp: 100, credits: 0, classLinked: false, title: 'Devon needs three pine cones',
  }),
});

// 36 non-repeatable 3-credit courses (4 progressive tiers across all 9 real UNR departments = 108 course credits + 1 cr NevadaFIT).
// Titles are plain curriculum descriptions (no invented UNR catalog numbers); each requires 4 distinct Reno-day sessions + 1 linked campus quest.
const DEPT_COURSE_TEMPLATES = Object.freeze({
  cse: [
    ['Computing Foundations', 'advising'],
    ['Systems & Algorithms', 'library'],
    ['Engineering Systems Lab', 'keck'],
    ['Computing Senior Capstone', 'planetarium'],
  ],
  math: [
    ['Mathematical Foundations', 'advising'],
    ['Probability & Data Methods', 'library'],
    ['Applied Modelling Seminar', 'planetarium'],
    ['Mathematics Senior Capstone', 'keck'],
  ],
  geology: [
    ['Earth Sciences Foundations', 'keck'],
    ['Mineralogy & Field Methods', 'library'],
    ['Nevada Basin Field Lab', 'planetarium'],
    ['Geological Sciences Capstone', 'first-building'],
  ],
  econ: [
    ['Economic Principles', 'advising'],
    ['Quantitative Policy Methods', 'library'],
    ['Regional Markets Studio', 'the-joe'],
    ['Economics Senior Capstone', 'first-building'],
  ],
  english: [
    ['Composition & Rhetoric', 'first-building'],
    ['Literary Analysis Seminar', 'library'],
    ['Editorial & Writing Workshop', 'the-joe'],
    ['English Senior Capstone', 'planetarium'],
  ],
  nres: [
    ['Environmental Foundations', 'keck'],
    ['Watershed & Ecology Methods', 'library'],
    ['Sierra Field Research Lab', 'planetarium'],
    ['Natural Resources Capstone', 'first-building'],
  ],
  'ed-studies': [
    ['Foundations of Education', 'advising'],
    ['Curriculum & Learning Lab', 'library'],
    ['Community Teaching Practicum', 'the-joe'],
    ['Educational Studies Capstone', 'first-building'],
  ],
  nursing: [
    ['Health Sciences Foundations', 'advising'],
    ['Clinical Practice Methods', 'workout'],
    ['Community Health Practicum', 'library'],
    ['Nursing Senior Capstone', 'the-joe'],
  ],
  journalism: [
    ['Newsroom Foundations', 'first-building'],
    ['Reporting & Media Methods', 'the-joe'],
    ['Documentary & Audio Studio', 'library'],
    ['Journalism Senior Capstone', 'lawlor'],
  ],
});

export const COURSES = Object.freeze(
  DEPARTMENTS.flatMap((dept) => {
    const specs = DEPT_COURSE_TEMPLATES[dept.id] || [];
    return specs.map(([title, questId], idx) => {
      const tier = idx + 1;
      const id = `${dept.id}-${tier}`;
      return Object.freeze({
        id,
        deptId: dept.id,
        tier,
        title,
        questId,
        prereq: tier > 1 ? `${dept.id}-${tier - 1}` : null,
        sessionsRequired: SESSIONS_PER_COURSE,
        credits: COURSE_CREDITS,
        sessionXp: SERVER_XP_RULES.sessionXp,
        completionXp: SERVER_XP_RULES.courseXp,
      });
    });
  }),
);

export const COURSE_IDS = Object.freeze(COURSES.map((c) => c.id));
const COURSE_MAP = new Map(COURSES.map((c) => [c.id, c]));
const COURSES_BY_DEPT = new Map(
  DEPARTMENTS.map((d) => [d.id, Object.freeze(COURSES.filter((c) => c.deptId === d.id))]),
);

const RENO_DAY_FMT = (() => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return null;
  }
})();

/** Calendar day string (YYYY-MM-DD) in Reno local time (America/Los_Angeles) from a UTC epoch timestamp. */
export function renoDayKey(ms = Date.now()) {
  const t = ms != null && Number.isFinite(Number(ms)) ? Number(ms) : Date.now();
  if (RENO_DAY_FMT) {
    try {
      const s = RENO_DAY_FMT.format(new Date(t));
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    } catch {}
  }
  return new Date(t).toISOString().slice(0, 10);
}

export function courseById(id) {
  return typeof id === 'string' ? COURSE_MAP.get(id) || null : null;
}

export function validCourseId(id) {
  return typeof id === 'string' && COURSE_MAP.has(id) ? id : null;
}

export function coursesForDepartment(deptId) {
  return typeof deptId === 'string' ? COURSES_BY_DEPT.get(deptId) || [] : [];
}

/** Return the player's current next course and session/quest status at a given department building. */
export function activeCourseForDepartment(deptId, state) {
  const list = coursesForDepartment(deptId);
  if (!list.length) return null;
  const noDailyCap = state?.noDailyCap === true;
  const completedSet = new Set(Array.isArray(state?.coursesCompleted) ? state.coursesCompleted : []);
  const questsSet = new Set(Array.isArray(state?.questsDone) ? state.questsDone : []);
  const sessionsMap = state?.courseSessions && typeof state.courseSessions === 'object' ? state.courseSessions : {};
  const todayKey = typeof state?.todayKey === 'string' && state.todayKey ? state.todayKey : renoDayKey();
  const todaySessions = Math.max(0, Number(state?.todaySessions) | 0);
  const completedCount = list.filter((c) => completedSet.has(c.id)).length;
  const next = list.find((c) => !completedSet.has(c.id)) || null;
  if (!next) {
    return {
      course: null,
      completedCount,
      totalForDept: list.length,
      sessionsDone: 0,
      sessionsRequired: SESSIONS_PER_COURSE,
      doneToday: false,
      dailyLimitReached: noDailyCap ? false : todaySessions >= MAX_DAILY_SESSIONS,
      todaySessions,
      maxDailySessions: noDailyCap ? null : MAX_DAILY_SESSIONS,
      noDailyCap,
      questDone: true,
      quest: null,
      canAttend: false,
      blockReason: 'completed_all',
    };
  }
  const prog = sessionsMap[next.id] || null;
  const sessionsDone = Math.max(0, Number(prog?.count ?? prog ?? 0) | 0);
  const doneToday = noDailyCap ? false : prog?.lastDay === todayKey;
  const questDone = questsSet.has(next.questId);
  const quest = Object.hasOwn(QUEST_REWARDS, next.questId) ? QUEST_REWARDS[next.questId] : null;
  const dailyLimitReached = noDailyCap ? false : todaySessions >= MAX_DAILY_SESSIONS;
  let blockReason = null;
  if (sessionsDone >= next.sessionsRequired) blockReason = 'needs_quest_only';
  else if (doneToday) blockReason = 'done_today';
  else if (dailyLimitReached) blockReason = 'daily_limit';
  return {
    course: next,
    completedCount,
    totalForDept: list.length,
    sessionsDone,
    sessionsRequired: next.sessionsRequired,
    doneToday,
    dailyLimitReached,
    todaySessions,
    maxDailySessions: noDailyCap ? null : MAX_DAILY_SESSIONS,
    noDailyCap,
    questDone,
    quest,
    canAttend: blockReason === null,
    blockReason,
  };
}

export function formatDeclareLockLabel(level) {
  const lv = Math.max(1, Number(level) | 0 || 1);
  return `Declare (needs Lv ${DECLARE_MIN_LEVEL} · you Lv ${lv})`;
}

export function departmentById(id) {
  return typeof id === 'string' ? DEPT_MAP.get(id) || null : null;
}

export function validDepartmentId(id) {
  return typeof id === 'string' && DEPT_MAP.has(id) ? id : null;
}

export function standingById(id) {
  return typeof id === 'string' && STANDING_MAP.has(id) ? STANDING_MAP.get(id) : STANDINGS[0];
}

export function standingForCredits(credits) {
  const c = Number.isFinite(Number(credits)) ? Math.max(0, Math.floor(Number(credits))) : 0;
  let cur = STANDINGS[0];
  for (const s of STANDINGS) {
    if (c >= s.minCredits) cur = s;
  }
  return cur;
}

export function xpToNext(level) {
  const lv = Math.min(MAX_LEVEL, Math.max(1, Number(level) | 0 || 1));
  return 40 + 20 * lv;
}

export function totalXpForLevel(level, xp = 0) {
  const lv = Math.min(MAX_LEVEL, Math.max(1, Number(level) | 0 || 1));
  let total = Math.max(0, Math.floor(Number(xp) || 0));
  for (let l = 1; l < lv; l++) total += xpToNext(l);
  return total;
}

export function levelOfXp(totalXp) {
  let rem = Number.isFinite(Number(totalXp)) && Number(totalXp) > 0 ? Math.floor(Number(totalXp)) : 0;
  let level = 1;
  while (level < MAX_LEVEL && rem >= xpToNext(level)) {
    rem -= xpToNext(level);
    level++;
  }
  const need = xpToNext(level);
  if (level >= MAX_LEVEL) rem = Math.min(rem, need);
  return { level, xp: rem, xpToNext: need, totalXp: Math.floor(Math.max(0, Number(totalXp) || 0)) };
}

export function hexColor(n, fallback = '#ffffff') {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffff) return fallback;
  return '#' + n.toString(16).padStart(6, '0');
}

export function formatStaffRole(role) {
  if (typeof role !== 'string' || !role.trim()) return 'Campus Staff';
  return role.trim().replace(/(^|[\s-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

export function shortTagForAcademic(acad) {
  const dept = departmentById(acad?.dept ?? acad?.department);
  return dept ? dept.short : UNDECLARED_LABEL;
}

export function accentColorForAcademic(acad) {
  const dept = departmentById(acad?.dept ?? acad?.department);
  return dept ? hexColor(dept.color) : null;
}

// Compact nearby nameplate model used by src/net/overlay.js when VITE_YEAR_LABELS=1.
// Players & simulated students show the exact same name + short college/department tag and accent
// (no badge, no different colour: a simulated person is not told apart from a real player on screen);
// campus staff (e.g. Hector) show their role.
export function formatNearbyPlate({ name, level, role, academic, kind = 'player' }) {
  const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : (kind === 'npc' ? 'Staff' : 'Student');
  if (kind === 'npc') {
    const cleanRole = formatStaffRole(role);
    return {
      kind: 'staff',
      text: `${cleanName} · ${cleanRole}`,
      accent: '#f1dfa4',
    };
  }
  const sim = academic?.sim === true; // code identifier only; never shown
  const lv = Number.isInteger(level) && level > 0 ? level : 0;
  const tag = shortTagForAcademic(academic);
  const dept = departmentById(academic?.dept ?? academic?.department);
  return {
    kind: sim ? 'bot' : 'player',
    text: `${lv > 0 ? `Lv ${lv} ` : ''}${cleanName} · ${tag}`,
    accent: dept ? hexColor(dept.color) : '#ffffff',
  };
}

// Full hover / select / profile card view model: full college + department + class year (or staff role).
export function formatAcademicDetail({ name, level, role, landmark, academic, kind = 'player' }) {
  const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : (kind === 'npc' ? 'Campus Staff' : 'Student');
  const lv = Number.isInteger(level) && level > 0 ? level : 1;
  if (kind === 'npc') {
    const cleanRole = formatStaffRole(role);
    const isStudentChar = typeof role === 'string' && /\bstudent\b/i.test(role);
    return {
      kind: 'staff',
      name: cleanName,
      level: lv,
      kindLabel: isStudentChar ? 'Campus character (scripted)' : 'Campus staff (scripted)',
      role: cleanRole,
      landmark: typeof landmark === 'string' && landmark ? landmark : null,
      standing: null,
      college: null,
      department: null,
      shortTag: cleanRole,
      accent: '#f1dfa4',
    };
  }
  const sim = academic?.sim === true; // code identifier only; never shown
  const dept = departmentById(academic?.dept ?? academic?.department);
  const standing = standingById(academic?.standing);
  return {
    kind: sim ? 'bot' : 'player',
    name: cleanName,
    level: lv,
    kindLabel: 'Student',
    role: null,
    landmark: null,
    standing: standing.label,
    standingId: standing.id,
    college: dept ? dept.college : null,
    collegeShort: dept ? dept.collegeShort : null,
    department: dept ? dept.name : UNDECLARED_LABEL,
    departmentId: dept ? dept.id : null,
    shortTag: dept ? dept.short : UNDECLARED_LABEL,
    accent: dept ? hexColor(dept.color) : '#8fb8ee',
  };
}

// Character sheet slot data matching the MENU ↔ YEAR seam (board/MENU.md & board/YEAR.md).
export function formatCharacterSlotData(state) {
  const credits = Math.max(0, Math.floor(Number(state?.credits) || 0));
  const standing = standingForCredits(credits);
  const nextStanding = standing.nextId ? standingById(standing.nextId) : null;
  const dept = departmentById(state?.department);
  const lvInfo = levelOfXp(state?.totalXp ?? totalXpForLevel(state?.level ?? 1, state?.xp ?? 0));
  const canDeclare = lvInfo.level >= DECLARE_MIN_LEVEL;
  const creditsToNext = nextStanding ? Math.max(0, standing.nextCredits - credits) : 0;
  const coursesCompleted = Array.isArray(state?.coursesCompleted) ? state.coursesCompleted.length : 0;
  const todaySessions = Math.max(0, Number(state?.todaySessions) | 0);
  const noDailyCap = state?.noDailyCap === true;
  let note = '';
  if (!dept && !canDeclare) {
    note = noDailyCap
      ? `Complete department courses (${SESSIONS_PER_COURSE} sessions + linked quest = +${COURSE_CREDITS} cr once each). Reach Level ${DECLARE_MIN_LEVEL} to declare a department.`
      : `Complete ${SESSIONS_PER_COURSE}-day department courses + linked quests (+${COURSE_CREDITS} cr once each, max ${MAX_DAILY_SESSIONS} sessions/day). Reach Level ${DECLARE_MIN_LEVEL} to declare a department.`;
  } else if (!dept && canDeclare) {
    note = 'You can declare a department now: walk to its building on campus (changing later never wipes progress).';
  } else {
    note = nextStanding
      ? (noDailyCap
        ? `Complete department courses (${SESSIONS_PER_COURSE} sessions + linked quest = +${COURSE_CREDITS} cr each) for ${creditsToNext} more credit${creditsToNext === 1 ? '' : 's'} to reach ${nextStanding.label}.`
        : `Complete department courses (${SESSIONS_PER_COURSE} real days + linked quest = +${COURSE_CREDITS} cr each) for ${creditsToNext} more credit${creditsToNext === 1 ? '' : 's'} to reach ${nextStanding.label}.`)
      : 'Senior standing reached (90+ credits). Switching departments at another building never wipes progress.';
  }
  return {
    standing: standing.label,
    standingId: standing.id,
    college: dept ? dept.college : '—',
    collegeShort: dept ? dept.collegeShort : null,
    department: dept ? dept.name : UNDECLARED_LABEL,
    departmentId: dept ? dept.id : null,
    shortTag: dept ? dept.short : UNDECLARED_LABEL,
    credits,
    creditsMin: standing.minCredits,
    creditsNextThreshold: standing.nextCredits,
    creditsToNext,
    nextStanding: nextStanding ? nextStanding.label : null,
    coursesCompleted,
    coursesTotal: COURSES.length,
    todaySessions,
    maxDailySessions: noDailyCap ? null : MAX_DAILY_SESSIONS,
    noDailyCap,
    level: lvInfo.level,
    xp: lvInfo.xp,
    xpToNext: lvInfo.xpToNext,
    totalXp: lvInfo.totalXp,
    canDeclare,
    declareMinLevel: DECLARE_MIN_LEVEL,
    online: state?.online === true,
    note,
  };
}
