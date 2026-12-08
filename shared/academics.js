// Shared academic standing, real UNR colleges & departments, XP vs credit rules, and nameplate formatters.
// Plain ES module with zero DOM dependencies, imported by server/year/** and lazily by src/year/academics/**.
// Every real UNR fact is cited in docs/year/ACADEMICS-SOURCES.md (verified 2026-12-05 against live unr.edu pages).
import { MAX_LEVEL } from './protocol.js';

export const DECLARE_MIN_LEVEL = 5;
export const UNDECLARED_LABEL = 'Undeclared';
export const GRADUATION_CREDITS = 120;
export const BASE_MAX_CREDITS = 150;
export const MAX_CREDITS_120 = 180;
export const DEFAULT_CREDITS_120 = (
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_CREDITS_120 === '1')
  || (typeof process !== 'undefined' && /^(?:1|true|yes|on)$/i.test(String(process.env?.CREDITS_120 ?? '').trim()))
);
export const MAX_CREDITS = DEFAULT_CREDITS_120 ? MAX_CREDITS_120 : BASE_MAX_CREDITS;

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
// Per-session attendance awards small XP (never credits). A course's 3 credits are awarded ONCE when it is completed:
//   - with the economy on (ECON_ENABLED=1): its prerequisite is finished and BOOKS_PER_COURSE (20) Skill Books of its
//     department have been read for it. Lessons (at most SESSIONS_PER_COURSE per course) and study tasks give the books;
//     the course's campus quest is an optional bonus (its own quest XP) and no longer gates the course.
//   - with the economy off: SESSIONS_PER_COURSE (4) attended sessions at the department building AND the course's
//     class-linked campus quest (verified server-side on foot).
// Default mode (NO_DAILY_CAP off): enforces 1 session/course/Reno day, 4 distinct Reno days, and MAX_DAILY_SESSIONS (2)/day.
// Uncapped mode (NO_DAILY_CAP=1 / VITE_NO_DAILY_CAP=1): removes all daily & distinct-day caps while keeping non-capping
// anti-abuse guards (per-step rate guard, 15-min timeout, on-foot presence, NO_DAILY_CAP_COOLDOWN_MS short breather) so
// an active player can finish a 120-credit degree (~160 mini-game sessions at ~3-4 min each + campus fieldwork) in ~12 h.
export const SESSIONS_PER_COURSE = 4;
/** Skill Books read for a course that complete it (economy on; see the rule above). */
export const BOOKS_PER_COURSE = 20;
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
  // Wave 3B STORY (STORY_ENABLED=1 on the server, VITE_STORY=1 in the page): "The Thousandth Crane". Each is handed in
  // talking to a campus character, so it counts beside that character (`npc`: a server/year/campus.js talkable id).
  // XP only, NEVER academic credits. The XP is src/mmo/story/data.js's.
  'story-fireside': Object.freeze({
    id: 'story-fireside', kind: 'npc', npc: 'jcsu-barista',
    xp: 60, credits: 0, classLinked: false, title: 'Tuesdays by the fire',
  }),
  'story-stairs': Object.freeze({
    id: 'story-stairs', kind: 'npc', npc: 'wiegand-fitness-instructor',
    xp: 70, credits: 0, classLinked: false, title: 'Race you to the top',
  }),
  'story-ducks': Object.freeze({
    id: 'story-ducks', kind: 'npc', npc: 'lake-groundskeeper',
    xp: 70, credits: 0, classLinked: false, title: 'What the ducks saw',
  }),
  'story-firsttour': Object.freeze({
    id: 'story-firsttour', kind: 'npc', npc: 'morrill-tour-guide',
    xp: 80, credits: 0, classLinked: false, title: 'Where it began for them',
  }),
  'story-trail': Object.freeze({
    id: 'story-trail', kind: 'npc', npc: 'lawlor-ticket-taker',
    xp: 90, credits: 0, classLinked: false, title: 'Saving the trail',
  }),
  'story-box': Object.freeze({
    id: 'story-box', kind: 'npc', npc: 'lawlor-ticket-taker',
    xp: 150, credits: 0, classLinked: false, title: 'A box of cranes',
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

export const BASE_COURSES = Object.freeze(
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

// Expanded 56-course catalog behind CREDITS_120=1 / VITE_CREDITS_120=1 (168 course credits + 1 cr NevadaFIT = 169 cr).
// Preserves all 36 legacy course IDs & prerequisite chains while adding 20 Silver Core (ENG 102, CH 201-203, math,
// natural/social science, media, health) and upper-division 300/400 courses across the same 9 departments (9 skill books).
// Catalog numbers & topics follow UNR's Silver Core & degree framework (docs/year/ACADEMICS-SOURCES.md §5); all lesson text is original.
const EXPANDED_DEPT_SPECS = Object.freeze({
  cse: [
    { id: 'cse-1', code: 'CS 135', levelBand: 100, coreObjective: 'CO9', title: 'Computing Foundations', questId: 'advising', prereq: null },
    { id: 'cse-5', code: 'CS 202', levelBand: 200, coreObjective: null, title: 'Object-Oriented Design & Data Structures', questId: 'library', prereq: 'cse-1' },
    { id: 'cse-2', code: 'CS 302', levelBand: 300, coreObjective: null, title: 'Systems & Algorithms', questId: 'library', prereq: 'cse-1' },
    { id: 'cse-3', code: 'CPE 301', levelBand: 300, coreObjective: null, title: 'Engineering Systems Lab', questId: 'keck', prereq: 'cse-2' },
    { id: 'cse-6', code: 'CS 446', levelBand: 400, coreObjective: null, title: 'Operating Systems & Virtual Memory', questId: 'the-joe', prereq: 'cse-2' },
    { id: 'cse-4', code: 'CS 425', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Computing Senior Capstone', questId: 'planetarium', prereq: 'cse-3' },
  ],
  math: [
    { id: 'math-1', code: 'MATH 126', levelBand: 100, coreObjective: 'CO2', title: 'Mathematical Foundations', questId: 'advising', prereq: null },
    { id: 'math-5', code: 'MATH 181', levelBand: 100, coreObjective: 'CO2', title: 'Calculus I: Limits & Derivatives', questId: 'library', prereq: 'math-1' },
    { id: 'math-2', code: 'STAT 152', levelBand: 100, coreObjective: 'CO2', title: 'Probability & Data Methods', questId: 'library', prereq: 'math-1' },
    { id: 'math-3', code: 'MATH 285', levelBand: 200, coreObjective: null, title: 'Applied Modelling Seminar', questId: 'planetarium', prereq: 'math-2' },
    { id: 'math-6', code: 'MATH 330', levelBand: 300, coreObjective: null, title: 'Linear Algebra & Vector Spaces', questId: 'keck', prereq: 'math-2' },
    { id: 'math-4', code: 'MATH 489', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Mathematics Senior Capstone', questId: 'keck', prereq: 'math-3' },
  ],
  geology: [
    { id: 'geology-1', code: 'GEOL 101', levelBand: 100, coreObjective: 'CO4L', title: 'Earth Sciences Foundations', questId: 'keck', prereq: null },
    { id: 'geology-5', code: 'GEOL 102', levelBand: 100, coreObjective: 'CO4', title: 'Historical Geology & Earth Time', questId: 'planetarium', prereq: 'geology-1' },
    { id: 'geology-2', code: 'GEOL 211', levelBand: 200, coreObjective: null, title: 'Mineralogy & Field Methods', questId: 'library', prereq: 'geology-1' },
    { id: 'geology-3', code: 'GEOL 332', levelBand: 300, coreObjective: null, title: 'Nevada Basin Field Lab', questId: 'planetarium', prereq: 'geology-2' },
    { id: 'geology-6', code: 'GEOL 333', levelBand: 300, coreObjective: null, title: 'Structural Geology & Tectonics', questId: 'keck', prereq: 'geology-2' },
    { id: 'geology-4', code: 'GEOL 451', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Geological Sciences Capstone', questId: 'first-building', prereq: 'geology-3' },
  ],
  econ: [
    { id: 'econ-1', code: 'ECON 102', levelBand: 100, coreObjective: 'CO6', title: 'Economic Principles', questId: 'advising', prereq: null },
    { id: 'econ-5', code: 'ECON 103', levelBand: 100, coreObjective: 'CO6', title: 'Principles of Macroeconomics', questId: 'the-joe', prereq: 'econ-1' },
    { id: 'econ-2', code: 'ECON 261', levelBand: 200, coreObjective: null, title: 'Quantitative Policy Methods', questId: 'library', prereq: 'econ-1' },
    { id: 'econ-3', code: 'ECON 305', levelBand: 300, coreObjective: null, title: 'Regional Markets Studio', questId: 'the-joe', prereq: 'econ-2' },
    { id: 'econ-6', code: 'ECON 441', levelBand: 400, coreObjective: null, title: 'Econometrics & Regression Analysis', questId: 'library', prereq: 'econ-2' },
    { id: 'econ-4', code: 'ECON 495', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Economics Senior Capstone', questId: 'first-building', prereq: 'econ-3' },
  ],
  english: [
    { id: 'english-1', code: 'ENG 101', levelBand: 100, coreObjective: 'CO1', title: 'Composition & Rhetoric', questId: 'first-building', prereq: null },
    { id: 'english-5', code: 'ENG 102', levelBand: 100, coreObjective: 'CO1/CO3', title: 'Composition II: Research & Argument', questId: 'library', prereq: 'english-1' },
    { id: 'english-6', code: 'CH 201', levelBand: 200, coreObjective: 'CO5', title: 'Ancient & Medieval Cultures', questId: 'first-building', prereq: 'english-1' },
    { id: 'english-8', code: 'CH 203', levelBand: 200, coreObjective: 'CO5/CO8', title: 'American Experiences & Constitutional Change', questId: 'advising', prereq: 'english-1' },
    { id: 'english-7', code: 'CH 202', levelBand: 200, coreObjective: 'CO5', title: 'The Modern World', questId: 'library', prereq: 'english-6' },
    { id: 'english-2', code: 'ENG 298', levelBand: 200, coreObjective: 'CO7', title: 'Literary Analysis Seminar', questId: 'library', prereq: 'english-1' },
    { id: 'english-3', code: 'ENG 321', levelBand: 300, coreObjective: null, title: 'Editorial & Writing Workshop', questId: 'the-joe', prereq: 'english-2' },
    { id: 'english-4', code: 'ENG 495', levelBand: 400, coreObjective: 'CO13/CO14', title: 'English Senior Capstone', questId: 'planetarium', prereq: 'english-3' },
  ],
  nres: [
    { id: 'nres-1', code: 'NRES 100', levelBand: 100, coreObjective: 'CO4', title: 'Environmental Foundations', questId: 'keck', prereq: null },
    { id: 'nres-5', code: 'NRES 210', levelBand: 200, coreObjective: 'CO4/CO9', title: 'Environmental Pollution & Water Quality', questId: 'year-august', prereq: 'nres-1' },
    { id: 'nres-2', code: 'NRES 217', levelBand: 200, coreObjective: null, title: 'Watershed & Ecology Methods', questId: 'library', prereq: 'nres-1' },
    { id: 'nres-3', code: 'NRES 345', levelBand: 300, coreObjective: null, title: 'Sierra Field Research Lab', questId: 'planetarium', prereq: 'nres-2' },
    { id: 'nres-6', code: 'NRES 410', levelBand: 400, coreObjective: null, title: 'Forestry, Rangelands & Wildlife Habitat', questId: 'first-building', prereq: 'nres-2' },
    { id: 'nres-4', code: 'NRES 495', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Natural Resources Capstone', questId: 'first-building', prereq: 'nres-3' },
  ],
  'ed-studies': [
    { id: 'ed-studies-1', code: 'EDU 110', levelBand: 100, coreObjective: 'CO6/CO10', title: 'Foundations of Education', questId: 'advising', prereq: null },
    { id: 'ed-studies-5', code: 'HDFS 201', levelBand: 200, coreObjective: 'CO6', title: 'Human Development & Lifespan Learning', questId: 'the-joe', prereq: 'ed-studies-1' },
    { id: 'ed-studies-2', code: 'EDU 201', levelBand: 200, coreObjective: null, title: 'Curriculum & Learning Lab', questId: 'library', prereq: 'ed-studies-1' },
    { id: 'ed-studies-3', code: 'EDU 310', levelBand: 300, coreObjective: null, title: 'Community Teaching Practicum', questId: 'the-joe', prereq: 'ed-studies-2' },
    { id: 'ed-studies-6', code: 'EDU 415', levelBand: 400, coreObjective: 'CO10', title: 'Assessment Design & Inclusive Pedagogy', questId: 'advising', prereq: 'ed-studies-2' },
    { id: 'ed-studies-4', code: 'EDU 490', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Educational Studies Capstone', questId: 'first-building', prereq: 'ed-studies-3' },
  ],
  nursing: [
    { id: 'nursing-1', code: 'CHS 101', levelBand: 100, coreObjective: 'CO4/CO6', title: 'Health Sciences Foundations', questId: 'advising', prereq: null },
    { id: 'nursing-5', code: 'NUTR 121', levelBand: 100, coreObjective: 'CO4', title: 'Human Nutrition & Preventive Health', questId: 'first-meal', prereq: 'nursing-1' },
    { id: 'nursing-2', code: 'NURS 300', levelBand: 300, coreObjective: null, title: 'Clinical Practice Methods', questId: 'workout', prereq: 'nursing-1' },
    { id: 'nursing-6', code: 'NURS 364', levelBand: 300, coreObjective: null, title: 'Pathophysiology & Pharmacology Foundations', questId: 'workout', prereq: 'nursing-2' },
    { id: 'nursing-3', code: 'NURS 412', levelBand: 400, coreObjective: null, title: 'Community Health Practicum', questId: 'library', prereq: 'nursing-2' },
    { id: 'nursing-4', code: 'NURS 490', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Nursing Senior Capstone', questId: 'the-joe', prereq: 'nursing-3' },
  ],
  journalism: [
    { id: 'journalism-1', code: 'JOUR 103', levelBand: 100, coreObjective: 'CO7', title: 'Newsroom Foundations', questId: 'first-building', prereq: null },
    { id: 'journalism-5', code: 'JOUR 107', levelBand: 100, coreObjective: 'CO7', title: 'Visual & Digital Media Storytelling', questId: 'the-joe', prereq: 'journalism-1' },
    { id: 'journalism-2', code: 'JOUR 207', levelBand: 200, coreObjective: 'CO3/CO7', title: 'Reporting & Media Methods', questId: 'the-joe', prereq: 'journalism-1' },
    { id: 'journalism-3', code: 'JOUR 312', levelBand: 300, coreObjective: null, title: 'Documentary & Audio Studio', questId: 'library', prereq: 'journalism-2' },
    { id: 'journalism-6', code: 'JOUR 402', levelBand: 400, coreObjective: 'CO12', title: 'Media Law, Ethics & Public Records', questId: 'first-building', prereq: 'journalism-2' },
    { id: 'journalism-4', code: 'JOUR 495', levelBand: 400, coreObjective: 'CO13/CO14', title: 'Journalism Senior Capstone', questId: 'lawlor', prereq: 'journalism-3' },
  ],
});

export const EXPANDED_COURSES = Object.freeze(
  DEPARTMENTS.flatMap((dept) => {
    const specs = EXPANDED_DEPT_SPECS[dept.id] || [];
    return specs.map((spec, idx) => Object.freeze({
      id: spec.id,
      deptId: dept.id,
      tier: idx + 1,
      code: spec.code,
      levelBand: spec.levelBand,
      coreObjective: spec.coreObjective,
      title: spec.title,
      questId: spec.questId,
      prereq: spec.prereq,
      sessionsRequired: SESSIONS_PER_COURSE,
      credits: COURSE_CREDITS,
      sessionXp: SERVER_XP_RULES.sessionXp,
      completionXp: SERVER_XP_RULES.courseXp,
    }));
  }),
);

export const COURSES = DEFAULT_CREDITS_120 ? EXPANDED_COURSES : BASE_COURSES;
export const BASE_COURSE_IDS = Object.freeze(BASE_COURSES.map((c) => c.id));
export const EXPANDED_COURSE_IDS = Object.freeze(EXPANDED_COURSES.map((c) => c.id));
export const COURSE_IDS = Object.freeze(COURSES.map((c) => c.id));

const BASE_COURSE_MAP = new Map(BASE_COURSES.map((c) => [c.id, c]));
const EXPANDED_COURSE_MAP = new Map(EXPANDED_COURSES.map((c) => [c.id, c]));
const BASE_COURSES_BY_DEPT = new Map(
  DEPARTMENTS.map((d) => [d.id, Object.freeze(BASE_COURSES.filter((c) => c.deptId === d.id))]),
);
const EXPANDED_COURSES_BY_DEPT = new Map(
  DEPARTMENTS.map((d) => [d.id, Object.freeze(EXPANDED_COURSES.filter((c) => c.deptId === d.id))]),
);

// 120-credit degree plans for every one of the 9 offered UNR majors (Silver Core + Major + Supporting + Electives = 120 cr).
// Every plan has pairwise-disjoint Core / Major / Supporting blocks (24 courses = 72 cr) plus 16 University Electives (48 cr)
// chosen from the remaining 32 courses (96 cr available), guaranteeing every major can reach 120+ credits.
const DEGREE_PLAN_SPECS_120 = Object.freeze({
  cse: {
    coreIds: ['english-1', 'english-5', 'english-6', 'english-7', 'english-8', 'math-1', 'geology-1', 'nres-1', 'econ-1', 'journalism-1'],
    majorIds: ['cse-1', 'cse-5', 'cse-2', 'cse-3', 'cse-6', 'cse-4'],
    supportingIds: ['math-5', 'math-2', 'math-3', 'math-6', 'econ-5', 'econ-2', 'journalism-5', 'geology-5'],
    electiveCount: 16,
  },
  math: {
    coreIds: ['english-1', 'english-5', 'english-6', 'english-7', 'english-8', 'cse-1', 'geology-1', 'nres-1', 'econ-1', 'journalism-1'],
    majorIds: ['math-1', 'math-5', 'math-2', 'math-3', 'math-6', 'math-4'],
    supportingIds: ['cse-5', 'cse-2', 'cse-3', 'cse-6', 'econ-5', 'econ-2', 'econ-6', 'geology-5'],
    electiveCount: 16,
  },
  geology: {
    coreIds: ['english-1', 'english-5', 'english-6', 'english-7', 'english-8', 'math-1', 'nres-1', 'econ-1', 'journalism-1', 'cse-1'],
    majorIds: ['geology-1', 'geology-5', 'geology-2', 'geology-3', 'geology-6', 'geology-4'],
    supportingIds: ['math-5', 'math-2', 'math-3', 'nres-5', 'nres-2', 'nres-3', 'nres-6', 'econ-5'],
    electiveCount: 16,
  },
  econ: {
    coreIds: ['english-1', 'english-5', 'english-6', 'english-7', 'english-8', 'math-1', 'geology-1', 'nres-1', 'ed-studies-1', 'journalism-1'],
    majorIds: ['econ-1', 'econ-5', 'econ-2', 'econ-3', 'econ-6', 'econ-4'],
    supportingIds: ['math-5', 'math-2', 'math-3', 'math-6', 'cse-1', 'cse-5', 'journalism-2', 'journalism-6'],
    electiveCount: 16,
  },
  english: {
    coreIds: ['english-6', 'english-7', 'english-8', 'math-1', 'geology-1', 'nres-1', 'econ-1', 'ed-studies-1', 'nursing-1', 'journalism-1'],
    majorIds: ['english-1', 'english-5', 'english-2', 'english-3', 'english-4'],
    supportingIds: ['journalism-5', 'journalism-2', 'journalism-3', 'journalism-6', 'ed-studies-5', 'ed-studies-2', 'econ-5', 'cse-1', 'math-2'],
    electiveCount: 16,
  },
  nres: {
    coreIds: ['english-1', 'english-5', 'english-6', 'english-7', 'english-8', 'math-1', 'geology-1', 'econ-1', 'journalism-1', 'nursing-1'],
    majorIds: ['nres-1', 'nres-5', 'nres-2', 'nres-3', 'nres-6', 'nres-4'],
    supportingIds: ['geology-5', 'geology-2', 'geology-3', 'geology-6', 'math-5', 'math-2', 'econ-5', 'nursing-5'],
    electiveCount: 16,
  },
  'ed-studies': {
    coreIds: ['english-1', 'english-5', 'english-6', 'english-7', 'english-8', 'math-1', 'geology-1', 'nres-1', 'econ-1', 'journalism-1'],
    majorIds: ['ed-studies-1', 'ed-studies-5', 'ed-studies-2', 'ed-studies-3', 'ed-studies-6', 'ed-studies-4'],
    supportingIds: ['english-2', 'english-3', 'math-2', 'nursing-1', 'nursing-5', 'journalism-5', 'journalism-2', 'cse-1'],
    electiveCount: 16,
  },
  nursing: {
    coreIds: ['english-1', 'english-5', 'english-6', 'english-7', 'english-8', 'math-1', 'nres-1', 'ed-studies-1', 'econ-1', 'journalism-1'],
    majorIds: ['nursing-1', 'nursing-5', 'nursing-2', 'nursing-6', 'nursing-3', 'nursing-4'],
    supportingIds: ['math-2', 'ed-studies-5', 'ed-studies-2', 'nres-5', 'nres-2', 'geology-1', 'cse-1', 'journalism-5'],
    electiveCount: 16,
  },
  journalism: {
    coreIds: ['english-1', 'english-5', 'english-6', 'english-7', 'english-8', 'math-1', 'geology-1', 'nres-1', 'econ-1', 'ed-studies-1'],
    majorIds: ['journalism-1', 'journalism-5', 'journalism-2', 'journalism-3', 'journalism-6', 'journalism-4'],
    supportingIds: ['english-2', 'english-3', 'econ-5', 'econ-2', 'math-2', 'cse-1', 'cse-5', 'ed-studies-5'],
    electiveCount: 16,
  },
});

export const DEGREE_PLANS_120 = Object.freeze(
  Object.fromEntries(
    DEPARTMENTS.map((dept) => {
      const spec = DEGREE_PLAN_SPECS_120[dept.id];
      const coreIds = Object.freeze([...spec.coreIds]);
      const majorIds = Object.freeze([...spec.majorIds]);
      const supportingIds = Object.freeze([...spec.supportingIds]);
      const electiveCount = spec.electiveCount;
      const coreCredits = coreIds.length * COURSE_CREDITS;
      const majorCredits = majorIds.length * COURSE_CREDITS;
      const supportingCredits = supportingIds.length * COURSE_CREDITS;
      const electiveCredits = electiveCount * COURSE_CREDITS;
      return [dept.id, Object.freeze({
        deptId: dept.id,
        coreIds,
        majorIds,
        supportingIds,
        electiveCount,
        coreCredits,
        majorCredits,
        supportingCredits,
        electiveCredits,
        totalCredits: coreCredits + majorCredits + supportingCredits + electiveCredits,
      })];
    }),
  ),
);

function useExpandedCatalog(opts) {
  if (opts && typeof opts === 'object' && 'credits120' in opts) return opts.credits120 === true;
  if (typeof opts === 'boolean') return opts;
  return DEFAULT_CREDITS_120;
}

export function coursesForCatalog(opts) {
  return useExpandedCatalog(opts) ? EXPANDED_COURSES : BASE_COURSES;
}

export function formatCourseLabel(course, opts) {
  if (!course) return '';
  const showCode = opts && typeof opts === 'object' && 'credits120' in opts ? opts.credits120 === true : Boolean(course.code);
  return showCode && course.code ? `${course.code} · ${course.title}` : course.title;
}

export function degreePlanForDepartment(deptId) {
  return typeof deptId === 'string' && Object.hasOwn(DEGREE_PLANS_120, deptId) ? DEGREE_PLANS_120[deptId] : null;
}

/** Evaluate live 120-credit degree-plan progress (Silver Core / Major / Supporting / Electives) for a major. */
export function evaluateDegreePlan(deptId, state = null) {
  const plan = degreePlanForDepartment(deptId);
  if (!plan) return null;
  const completedIds = Array.isArray(state?.coursesCompleted) ? state.coursesCompleted : [];
  const completedSet = new Set(completedIds.filter((id) => EXPANDED_COURSE_MAP.has(id)));
  const assigned = new Set([...plan.coreIds, ...plan.majorIds, ...plan.supportingIds]);
  const blockProgress = (ids) => {
    let done = 0;
    for (const id of ids) if (completedSet.has(id)) done++;
    return {
      done,
      required: ids.length,
      credits: done * COURSE_CREDITS,
      requiredCredits: ids.length * COURSE_CREDITS,
      complete: done >= ids.length,
    };
  };
  const core = blockProgress(plan.coreIds);
  const major = blockProgress(plan.majorIds);
  const supporting = blockProgress(plan.supportingIds);
  let electiveDoneAll = 0;
  for (const id of completedSet) {
    if (!assigned.has(id)) electiveDoneAll++;
  }
  const electiveDone = Math.min(plan.electiveCount, electiveDoneAll);
  const electives = {
    done: electiveDone,
    totalCompleted: electiveDoneAll,
    required: plan.electiveCount,
    credits: electiveDone * COURSE_CREDITS,
    requiredCredits: plan.electiveCredits,
    complete: electiveDone >= plan.electiveCount,
  };
  const courseCredits = completedSet.size * COURSE_CREDITS;
  const totalCredits = Number.isFinite(Number(state?.credits))
    ? Math.max(0, Math.floor(Number(state.credits)))
    : courseCredits;
  return {
    deptId: plan.deptId,
    graduationCredits: GRADUATION_CREDITS,
    totalCredits,
    courseCredits,
    creditsRemaining: Math.max(0, GRADUATION_CREDITS - totalCredits),
    graduated: totalCredits >= GRADUATION_CREDITS,
    planComplete: core.complete && major.complete && supporting.complete && electives.complete && totalCredits >= GRADUATION_CREDITS,
    core,
    major,
    supporting,
    electives,
    plan,
  };
}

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

export function courseById(id, opts) {
  if (typeof id !== 'string') return null;
  const map = useExpandedCatalog(opts) ? EXPANDED_COURSE_MAP : BASE_COURSE_MAP;
  return map.get(id) || null;
}

export function validCourseId(id, opts) {
  if (typeof id !== 'string') return null;
  const map = useExpandedCatalog(opts) ? EXPANDED_COURSE_MAP : BASE_COURSE_MAP;
  return map.has(id) ? id : null;
}

export function coursesForDepartment(deptId, opts) {
  if (typeof deptId !== 'string') return [];
  const map = useExpandedCatalog(opts) ? EXPANDED_COURSES_BY_DEPT : BASE_COURSES_BY_DEPT;
  return map.get(deptId) || [];
}

/** Pick the next unlocked course in a department (preferring an enrolled unlocked course, then in-progress, then topological order). */
export function selectNextDepartmentCourse(list, completedSet, sessionCountFn = null, preferredCourseId = null) {
  if (!Array.isArray(list) || !list.length) return null;
  const isUnlocked = (c) => !completedSet.has(c.id) && (!c.prereq || completedSet.has(c.prereq));
  if (typeof preferredCourseId === 'string' && preferredCourseId) {
    const preferred = list.find((c) => c.id === preferredCourseId && isUnlocked(c));
    if (preferred) return preferred;
  }
  if (typeof sessionCountFn === 'function') {
    const inProgress = list.find((c) => isUnlocked(c) && (Number(sessionCountFn(c.id)) || 0) > 0);
    if (inProgress) return inProgress;
  }
  return list.find(isUnlocked) || list.find((c) => !completedSet.has(c.id)) || null;
}

/** Return the player's current next course and session/quest status at a given department building. */
export function activeCourseForDepartment(deptId, state, opts = null) {
  const credits120 = state && typeof state === 'object' && 'credits120' in state
    ? state.credits120 === true
    : DEFAULT_CREDITS_120;
  const list = coursesForDepartment(deptId, { credits120 });
  if (!list.length) return null;
  const noDailyCap = state?.noDailyCap === true;
  const completedSet = new Set(Array.isArray(state?.coursesCompleted) ? state.coursesCompleted : []);
  const questsSet = new Set(Array.isArray(state?.questsDone) ? state.questsDone : []);
  const sessionsMap = state?.courseSessions && typeof state.courseSessions === 'object' ? state.courseSessions : {};
  const todayKey = typeof state?.todayKey === 'string' && state.todayKey ? state.todayKey : renoDayKey();
  const todaySessions = Math.max(0, Number(state?.todaySessions) | 0);
  const completedCount = list.filter((c) => completedSet.has(c.id)).length;
  const sessionCountOf = (cid) => {
    const p = sessionsMap[cid];
    return Math.max(0, Number(p?.count ?? p ?? 0) | 0);
  };
  const enrolledIds = Array.isArray(opts?.enrolledCourseIds) ? opts.enrolledCourseIds : null;
  const preferredCourseId = typeof opts?.preferredCourseId === 'string' && opts.preferredCourseId
    ? opts.preferredCourseId
    : (enrolledIds ? (list.find((c) => enrolledIds.includes(c.id))?.id || null) : null);
  const next = selectNextDepartmentCourse(list, completedSet, sessionCountOf, preferredCourseId);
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
  const credits120 = state && typeof state === 'object' && 'credits120' in state
    ? state.credits120 === true
    : DEFAULT_CREDITS_120;
  const catalog = coursesForCatalog({ credits120 });
  const graduated = credits120 && credits >= GRADUATION_CREDITS;
  const creditsToNext = nextStanding
    ? Math.max(0, standing.nextCredits - credits)
    : (credits120 ? Math.max(0, GRADUATION_CREDITS - credits) : 0);
  const coursesCompleted = Array.isArray(state?.coursesCompleted) ? state.coursesCompleted.length : 0;
  const todaySessions = Math.max(0, Number(state?.todaySessions) | 0);
  const noDailyCap = state?.noDailyCap === true;
  const degreePlan = credits120 && dept ? evaluateDegreePlan(dept.id, state) : null;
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
      : (credits120
        ? (graduated
          ? `Graduation milestone reached (${credits} / ${GRADUATION_CREDITS} credits)! Switching departments never wipes progress.`
          : `Senior standing reached (90+ credits) — earn ${creditsToNext} more credit${creditsToNext === 1 ? '' : 's'} to reach ${GRADUATION_CREDITS}-credit Graduation.`)
        : 'Senior standing reached (90+ credits). Switching departments at another building never wipes progress.');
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
    graduationCredits: GRADUATION_CREDITS,
    graduated,
    credits120,
    degreePlan,
    coursesCompleted,
    coursesTotal: catalog.length,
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
