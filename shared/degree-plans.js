// Degree plans over the course catalogue in shared/academics.js (36 courses by default; 56 courses / 120+ credits
// when CREDITS_120=1 / VITE_CREDITS_120=1, spec D6).
// - When CREDITS_120 is OFF: each major is 11 plan slots (4 major + 5 core choices + 2 supporting).
// - When CREDITS_120 is ON: ONE unified degree-plan model derived directly from DEGREE_PLANS_120 / evaluateDegreePlan
//   in shared/academics.js (Major + Silver Core + Supporting = 24 plan courses + 16 Electives = 40 courses / 120 cr).
// NevadaFIT's 1 credit stays in YEAR and is not counted here. A course fills at most one block; a finished course no
// plan lists (for example a future/synthetic course) is an elective; a plan never breaks on an unknown id.
import {
  DEFAULT_CREDITS_120, DEGREE_PLANS_120, DEPARTMENT_IDS,
  courseById, coursesForCatalog, evaluateDegreePlan,
} from './academics.js';

export const BASE_PLAN_COURSE_COUNT = 11;
export const PLAN_COURSE_COUNT_120 = 24;
export const PLAN_COURSE_COUNT = DEFAULT_CREDITS_120 ? PLAN_COURSE_COUNT_120 : BASE_PLAN_COURSE_COUNT;
export const GRADUATION_CREDITS_TARGET = 120;
const COURSE_CREDITS_EACH = 3;

function allBlock(id, label, courses) {
  return Object.freeze({
    id,
    label,
    kind: 'all',
    courses: Object.freeze(courses.slice()),
  });
}

function oneBlock(id, label, options) {
  return Object.freeze({
    id,
    label,
    kind: 'one',
    options: Object.freeze(options.slice()),
  });
}

function majorIds(deptId) {
  return [1, 2, 3, 4].map((tier) => `${deptId}-${tier}`);
}

function makePlan(deptId, writing, quant, natsci, socsci, comm, support) {
  return Object.freeze({
    deptId,
    blocks: Object.freeze([
      allBlock('major', 'Major', majorIds(deptId)),
      oneBlock('writing', 'Writing', writing),
      oneBlock('quant', 'Quantitative', quant),
      oneBlock('natsci', 'Natural Science', natsci),
      oneBlock('socsci', 'Social Science', socsci),
      oneBlock('comm', 'Communication', comm),
      allBlock('support', 'Supporting', support),
    ]),
  });
}

export const BASE_PLANS = Object.freeze({
  cse: makePlan(
    'cse',
    ['english-1'],
    ['math-1'],
    ['geology-1', 'nres-1'],
    ['econ-1', 'ed-studies-1'],
    ['journalism-1', 'english-2'],
    ['math-2', 'math-3'],
  ),
  math: makePlan(
    'math',
    ['english-1'],
    ['cse-1'],
    ['geology-1', 'nres-1'],
    ['econ-1', 'ed-studies-1'],
    ['journalism-1', 'english-2'],
    ['cse-2', 'cse-3'],
  ),
  geology: makePlan(
    'geology',
    ['english-1'],
    ['math-1'],
    ['nres-1'],
    ['econ-1', 'ed-studies-1'],
    ['journalism-1', 'english-2'],
    ['math-2', 'nres-2'],
  ),
  econ: makePlan(
    'econ',
    ['english-1'],
    ['math-1'],
    ['geology-1', 'nres-1'],
    ['ed-studies-1'],
    ['journalism-1', 'english-2'],
    ['math-2', 'cse-1'],
  ),
  english: makePlan(
    'english',
    ['journalism-1'],
    ['math-1'],
    ['geology-1', 'nres-1'],
    ['ed-studies-1'],
    ['journalism-2'],
    ['ed-studies-2', 'journalism-3'],
  ),
  nres: makePlan(
    'nres',
    ['english-1'],
    ['math-1'],
    ['geology-1'],
    ['econ-1', 'ed-studies-1'],
    ['journalism-1', 'english-2'],
    ['math-2', 'geology-2'],
  ),
  'ed-studies': makePlan(
    'ed-studies',
    ['english-1'],
    ['math-1'],
    ['geology-1', 'nres-1'],
    ['econ-1'],
    ['english-2'],
    ['journalism-1', 'math-2'],
  ),
  nursing: makePlan(
    'nursing',
    ['english-1'],
    ['math-1'],
    ['nres-1'],
    ['ed-studies-1'],
    ['journalism-1', 'english-2'],
    ['math-2', 'nres-2'],
  ),
  journalism: makePlan(
    'journalism',
    ['english-1'],
    ['math-1'],
    ['geology-1', 'nres-1'],
    ['econ-1'],
    ['english-2'],
    ['english-3', 'econ-2'],
  ),
});

/** 120-credit plans built directly from shared/academics.js DEGREE_PLANS_120 (single source of truth). */
export const PLANS_120 = Object.freeze(
  Object.fromEntries(
    DEPARTMENT_IDS.map((deptId) => {
      const dp = DEGREE_PLANS_120[deptId];
      const planCourseCount = dp.majorIds.length + dp.coreIds.length + dp.supportingIds.length;
      return [
        deptId,
        Object.freeze({
          deptId,
          credits120: true,
          planCourseCount,
          electiveNeed: dp.electiveCount,
          totalCourseCount: planCourseCount + dp.electiveCount,
          totalCredits: dp.totalCredits,
          blocks: Object.freeze([
            allBlock('major', 'Major', dp.majorIds),
            allBlock('core', 'Silver Core', dp.coreIds),
            allBlock('support', 'Supporting', dp.supportingIds),
          ]),
        }),
      ];
    }),
  ),
);

export const PLANS = DEFAULT_CREDITS_120 ? PLANS_120 : BASE_PLANS;

function useCredits120(opts) {
  if (opts && typeof opts === 'object' && 'credits120' in opts) return opts.credits120 === true;
  if (typeof opts === 'boolean') return opts;
  return DEFAULT_CREDITS_120;
}

export function planFor(deptId, opts) {
  const map = useCredits120(opts) ? PLANS_120 : BASE_PLANS;
  if (typeof deptId !== 'string' || !Object.hasOwn(map, deptId)) return null;
  return map[deptId];
}

/** Every course id that can fill a slot in this plan, including both sides of a choice. */
export function planCourseIds(plan) {
  if (!plan || !Array.isArray(plan.blocks)) return [];
  const ids = [];
  for (const block of plan.blocks) {
    if (block.kind === 'all') ids.push(...block.courses);
    else ids.push(...block.options);
  }
  return ids;
}

/**
 * @param {object} plan
 * @param {string[]} completedInOrder course ids in the order they were finished
 * @returns {{ blocks: {id: string, label: string, done: boolean, filledBy: string[], need: number}[], planDone: boolean, planCompleted: number, electives: string[], credits: number }}
 */
export function planProgress(plan, completedInOrder) {
  const completed = [];
  const seen = new Set();
  for (const id of Array.isArray(completedInOrder) ? completedInOrder : []) {
    if (typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    completed.push(id);
  }

  // Unified 120-credit path: evaluate directly through shared/academics.js evaluateDegreePlan
  if (plan?.credits120) {
    const credits = completed.reduce((sum, id) => sum + creditsOf(id, { credits120: true }), 0);
    const ev = evaluateDegreePlan(plan.deptId, { coursesCompleted: completed, credits });
    if (ev) {
      const majorSet = new Set(ev.plan.majorIds);
      const coreSet = new Set(ev.plan.coreIds);
      const suppSet = new Set(ev.plan.supportingIds);
      const assigned = new Set([...ev.plan.majorIds, ...ev.plan.coreIds, ...ev.plan.supportingIds]);
      const blocks = [
        { id: 'major', label: 'Major', done: ev.major.complete, filledBy: completed.filter((id) => majorSet.has(id)), need: ev.major.required },
        { id: 'core', label: 'Silver Core', done: ev.core.complete, filledBy: completed.filter((id) => coreSet.has(id)), need: ev.core.required },
        { id: 'support', label: 'Supporting', done: ev.supporting.complete, filledBy: completed.filter((id) => suppSet.has(id)), need: ev.supporting.required },
      ];
      const electives = completed.filter((id) => !assigned.has(id));
      const planCompleted = ev.major.done + ev.core.done + ev.supporting.done;
      return {
        blocks,
        planDone: ev.major.complete && ev.core.complete && ev.supporting.complete,
        planCompleted,
        electives,
        electiveNeed: ev.electives.required,
        degreeComplete: ev.planComplete,
        credits,
        evaluation: ev,
      };
    }
  }

  const states = (plan?.blocks || []).map((block) => ({
    id: block.id,
    label: block.label,
    kind: block.kind,
    need: block.kind === 'all' ? block.courses.length : 1,
    accept: new Set(block.kind === 'all' ? block.courses : block.options),
    filledBy: [],
  }));
  const electives = [];
  for (const id of completed) {
    let placed = false;
    for (const state of states) {
      if (state.kind === 'one' && state.filledBy.length > 0) continue;
      if (!state.accept.has(id)) continue;
      state.filledBy.push(id);
      placed = true;
      break;
    }
    if (!placed) electives.push(id);
  }
  const blocks = states.map((state) => ({
    id: state.id,
    label: state.label,
    done: state.filledBy.length >= state.need,
    filledBy: state.filledBy,
    need: state.need,
  }));
  const planCompleted = states.reduce((sum, state) => sum + state.filledBy.length, 0);
  return {
    blocks,
    planDone: blocks.length > 0 && blocks.every((block) => block.done),
    planCompleted,
    electives,
    credits: completed.reduce((sum, id) => sum + creditsOf(id), 0),
  };
}

function creditsOf(id, opts) {
  const c = Number(courseById(id, opts)?.credits);
  return Number.isInteger(c) && c >= 0 ? c : COURSE_CREDITS_EACH;
}

/**
 * Problems between the plans and the catalogue: a department with no plan, or a plan naming a course the catalogue
 * does not have. Empty = consistent (the tests assert it). Never thrown at load: a catalogue change must not stop
 * the server; planProgress treats an unknown id as an elective.
 */
export function planIssues(opts) {
  const credits120 = useCredits120(opts);
  const map = credits120 ? PLANS_120 : BASE_PLANS;
  const catalog = coursesForCatalog({ credits120 });
  const known = new Set(catalog.map((course) => course.id));
  const issues = [];
  for (const deptId of DEPARTMENT_IDS) {
    const plan = map[deptId];
    if (!plan) { issues.push({ deptId, missing: 'plan' }); continue; }
    for (const id of planCourseIds(plan)) {
      if (!known.has(id) || courseById(id, { credits120 }) == null) issues.push({ deptId, unknownCourse: id });
    }
  }
  return issues;
}
