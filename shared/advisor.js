// Shared Academic Advisor NPC metadata, PSAC plaza placement math, and 9-major advising summaries (ACADEMICS 2, PR 1).
// Pure ES module with zero DOM or THREE dependencies, imported by server/year/index.js and lazily by
// src/year/academics/advisor/** (compiled into the client bundle ONLY when VITE_ADVISOR=1).
// Advising location verified 2026-12-06 against https://www.unr.edu/exploratory-professional and
// https://www.unr.edu/building-directory/william-n-pennington-student-achievement-center.
import { DEPARTMENTS, GRADUATION_CREDITS, coursesForDepartment, departmentById, hexColor } from './academics.js';

export const ADVISOR_TRACKER_TEXT = 'Declare your major: see your academic advisor';
export const ADVISOR_DECLARE_RADIUS_M = 18;
export const ADVISOR_TALK_RANGE_M = 3.5;

export const ADVISOR_NPC = Object.freeze({
  id: 'psac-academic-advisor',
  name: 'Miriam',
  role: 'academic advisor',
  level: 40,
  landmark: 'Pennington Student Achievement Center',
  buildingId: 'w404106339',
  place: 'William N Pennington Student Achievement Center',
  fallbackPos: Object.freeze([57.0, 366.0]),
  heading: -0.22, // facing ESE across the PSAC front plaza toward approaching students
  look: Object.freeze({
    skin: 0xd9a882,
    hair: 0x2c1e16,
    hairStyle: 'bun',
    top: 0x1e3a5f, // UNR navy blazer tone
    bottom: 0x2c3038,
    shoes: 0x242830,
    hat: 'none',
  }),
  lines: Object.freeze([
    'Welcome to Advising at the William N. Pennington Student Achievement Center.',
    'Browse all nine UNR majors, review each degree plan, and declare or switch your major whenever you are ready.',
  ]),
});

/** True when a talkable id or display name refers to the Academic Advisor NPC. */
export function isAdvisorNpcId(idOrName) {
  if (typeof idOrName !== 'string' || !idOrName) return false;
  const s = idOrName.trim().toLowerCase();
  return s === ADVISOR_NPC.id || s === ADVISOR_NPC.name.toLowerCase();
}

/**
 * Deterministic PSAC east-plaza anchor for the Academic Advisor NPC (14.7 m south-east of Maya the peer tutor,
 * 11.6 m clear of PSAC's facade, >= 4.9 m clear of every lidar tree canopy, and directly reachable by GUIDE).
 * Accepts a building object with `.fp`, a `world` object containing `.buildings`, or null (uses verified fallback).
 */
export function resolveAdvisorPos(buildingOrWorld = null) {
  let b = buildingOrWorld;
  if (b && Array.isArray(b.buildings)) {
    b = b.buildings.find((x) => x?.id === ADVISOR_NPC.buildingId) || null;
  }
  if (b && Array.isArray(b.fp) && b.fp.length >= 3) {
    let maxx = -Infinity;
    let cz = 0;
    for (const [x, z] of b.fp) {
      if (x > maxx) maxx = x;
      cz += z;
    }
    cz /= b.fp.length;
    if (Number.isFinite(maxx) && Number.isFinite(cz)) {
      return [Number((maxx + 11.55).toFixed(2)), Number((cz + 12.125).toFixed(2))];
    }
  }
  return [ADVISOR_NPC.fallbackPos[0], ADVISOR_NPC.fallbackPos[1]];
}

// One-line advising description + degree-plan summary per UNR major (aligned with shared/academics.js and ECON's
// 11-slot degree plan blocks: 4 Major + 5 Core choices + 2 Supporting + electives toward 120 graduation credits).
const MAJOR_ADVISING = Object.freeze({
  cse: Object.freeze({
    blurb: 'Design software, algorithms, computer architecture, and networked engineering systems.',
    core: 'Writing, Calculus/Math, Geology or NRES Science, Social Science, Communication',
    supporting: 'Probability & Data Methods, Applied Modelling Seminar',
  }),
  math: Object.freeze({
    blurb: 'Study proof, probability, statistical inference, and mathematical modelling across science.',
    core: 'Writing, Computing Foundations, Geology or NRES Science, Social Science, Communication',
    supporting: 'Systems & Algorithms, Engineering Systems Lab',
  }),
  geology: Object.freeze({
    blurb: 'Investigate Nevada tectonics, minerals, field mapping, and Great Basin Earth systems.',
    core: 'Writing, Quantitative Math, Environmental Foundations, Social Science, Communication',
    supporting: 'Probability & Data Methods, Watershed & Ecology Methods',
  }),
  econ: Object.freeze({
    blurb: 'Analyze markets, econometrics, monetary policy, and regional economic decisions.',
    core: 'Writing, Quantitative Math, Natural Science, Foundations of Education, Communication',
    supporting: 'Probability & Data Methods, Computing Foundations',
  }),
  english: Object.freeze({
    blurb: 'Develop rhetorical analysis, literary interpretation, editing, and critical writing.',
    core: 'Newsroom Foundations, Quantitative Math, Natural Science, Foundations of Education, Reporting & Media',
    supporting: 'Curriculum & Learning Lab, Documentary & Audio Studio',
  }),
  nres: Object.freeze({
    blurb: 'Examine Sierra watersheds, wildlife ecology, wildfire science, and land stewardship.',
    core: 'Writing, Quantitative Math, Earth Sciences Foundations, Social Science, Communication',
    supporting: 'Probability & Data Methods, Mineralogy & Field Methods',
  }),
  'ed-studies': Object.freeze({
    blurb: 'Explore learning theory, curriculum design, assessment, and community teaching practice.',
    core: 'Writing, Quantitative Math, Natural Science, Economic Principles, Literary Analysis',
    supporting: 'Newsroom Foundations, Probability & Data Methods',
  }),
  nursing: Object.freeze({
    blurb: 'Prepare for evidence-based clinical assessment, patient safety, and community health care.',
    core: 'Writing, Quantitative Math, Environmental Foundations, Foundations of Education, Communication',
    supporting: 'Probability & Data Methods, Watershed & Ecology Methods',
  }),
  journalism: Object.freeze({
    blurb: 'Practice verified reporting, media law, audio/documentary production, and public-interest journalism.',
    core: 'Writing, Quantitative Math, Natural Science, Economic Principles, Literary Analysis',
    supporting: 'Editorial & Writing Workshop, Quantitative Policy Methods',
  }),
});

/** View model for one UNR major in the Academic Advisor dialogue (1-line blurb + degree plan summary). */
export function advisorMajorSummary(deptOrId) {
  const d = typeof deptOrId === 'string' ? departmentById(deptOrId) : deptOrId;
  if (!d) return null;
  const adv = MAJOR_ADVISING[d.id] || {
    blurb: `${d.name} in the ${d.college}.`,
    core: 'Writing, Quantitative, Natural Science, Social Science, Communication',
    supporting: 'Two supporting courses',
  };
  const courses = coursesForDepartment(d.id);
  const majorCredits = courses.reduce((sum, c) => sum + (c.credits || 3), 0);
  const courseTitles = courses.map((c) => c.title);
  return {
    id: d.id,
    name: d.name,
    short: d.short,
    college: d.college,
    collegeShort: d.collegeShort,
    building: d.building,
    color: hexColor(d.color),
    blurb: adv.blurb,
    planHeadline: `${courses.length} Major (${majorCredits} cr) · 5 Core · 2 Supporting + Electives → ${GRADUATION_CREDITS} cr`,
    planCore: adv.core,
    planSupporting: adv.supporting,
    courses: courseTitles,
    starter: courseTitles[0] || null,
  };
}

/** Ordered advising summaries for all 9 UNR majors. */
export function allAdvisorMajors() {
  return DEPARTMENTS.map((d) => advisorMajorSummary(d));
}
