import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CREDITS_120, DEGREE_PLANS_120, DEPARTMENT_IDS, EXPANDED_COURSES,
  courseById, evaluateDegreePlan,
} from './academics.js';
import {
  BASE_PLANS,
  BASE_PLAN_COURSE_COUNT,
  PLANS,
  PLANS_120,
  PLAN_COURSE_COUNT,
  PLAN_COURSE_COUNT_120,
  GRADUATION_CREDITS_TARGET,
  planFor,
  planCourseIds,
  planProgress,
  planIssues,
} from './degree-plans.js';

function combinations(plan) {
  let combos = [[]];
  for (const block of plan.blocks) {
    const choices = block.kind === 'all' ? [block.courses] : block.options.map((id) => [id]);
    const next = [];
    for (const combo of combos) {
      for (const choice of choices) next.push(combo.concat(choice));
    }
    combos = next;
  }
  return combos;
}

function completionOrder(ids, opts) {
  const remaining = new Set(ids);
  const done = [];
  while (remaining.size) {
    let picked = null;
    for (const id of remaining) {
      const prereq = courseById(id, opts).prereq;
      if (!prereq || done.includes(prereq)) {
        picked = id;
        break;
      }
    }
    assert.ok(picked, `not completable in order: ${[...remaining].join(', ')}`);
    remaining.delete(picked);
    done.push(picked);
  }
  return done;
}

test('nine base plans (CREDITS_120=0), each choice set is 11 distinct courses with prerequisites inside', () => {
  assert.equal(Object.keys(BASE_PLANS).length, 9);
  assert.equal(BASE_PLAN_COURSE_COUNT, 11);
  assert.equal(PLAN_COURSE_COUNT, DEFAULT_CREDITS_120 ? PLAN_COURSE_COUNT_120 : BASE_PLAN_COURSE_COUNT);
  assert.equal(PLANS, DEFAULT_CREDITS_120 ? PLANS_120 : BASE_PLANS);
  assert.equal(GRADUATION_CREDITS_TARGET, 120);
  assert.deepEqual(Object.keys(BASE_PLANS), [...DEPARTMENT_IDS]);
  for (const deptId of DEPARTMENT_IDS) {
    assert.equal(planFor(deptId, { credits120: false }), BASE_PLANS[deptId]);
    const plan = planFor(deptId, { credits120: false });
    assert.equal(plan.deptId, deptId);
    assert.deepEqual(plan.blocks.map((block) => block.id), [
      'major', 'writing', 'quant', 'natsci', 'socsci', 'comm', 'support',
    ]);
    assert.deepEqual(plan.blocks.map((block) => block.kind), [
      'all', 'one', 'one', 'one', 'one', 'one', 'all',
    ]);
    const combos = combinations(plan);
    assert.ok(combos.length >= 1);
    for (const ids of combos) {
      assert.equal(ids.length, 11, `${deptId} ${ids.join(',')}`);
      assert.equal(new Set(ids).size, 11, `${deptId} duplicate`);
      for (const id of ids) {
        const course = courseById(id, { credits120: false });
        assert.ok(course, id);
        if (course.prereq) {
          assert.equal(ids.includes(course.prereq), true, `${deptId}: ${id} needs ${course.prereq}`);
        }
      }
      const order = completionOrder(ids, { credits120: false });
      const progress = planProgress(plan, order);
      assert.equal(progress.planDone, true, deptId);
      assert.equal(progress.planCompleted, 11);
      assert.deepEqual(progress.electives, []);
      assert.equal(progress.credits, 33);
      assert.ok(progress.blocks.every((block) => block.done));
    }
  }
  assert.equal(planFor('biology'), null);
  assert.equal(planFor(null), null);
  const cseIds = planCourseIds(planFor('cse', { credits120: false }));
  assert.equal(cseIds.includes('geology-1'), true);
  assert.equal(cseIds.includes('nres-1'), true);
});

test('planProgress (CREDITS_120=0) fills the first finished option and treats the rest as electives', () => {
  const plan = planFor('cse', { credits120: false });
  const choice = planProgress(plan, ['geology-1', 'nres-1', 'nursing-1']);
  const natsci = choice.blocks.find((block) => block.id === 'natsci');
  assert.equal(natsci.label, 'Natural Science');
  assert.equal(natsci.need, 1);
  assert.equal(natsci.done, true);
  assert.deepEqual(natsci.filledBy, ['geology-1']);
  assert.deepEqual(choice.electives, ['nres-1', 'nursing-1']);
  assert.equal(choice.planCompleted, 1);
  assert.equal(choice.planDone, false);
  assert.equal(choice.credits, 9);

  const swapped = planProgress(plan, ['nres-1', 'geology-1']);
  assert.deepEqual(swapped.blocks.find((block) => block.id === 'natsci').filledBy, ['nres-1']);
  assert.deepEqual(swapped.electives, ['geology-1']);

  const major = planProgress(plan, ['cse-2', 'cse-1']);
  const majorBlock = major.blocks.find((block) => block.id === 'major');
  assert.deepEqual(majorBlock.filledBy, ['cse-2', 'cse-1']);
  assert.equal(majorBlock.done, false);
  assert.equal(majorBlock.need, 4);
  assert.deepEqual(major.electives, []);

  const finished = ['english-1', 'math-1', 'geology-1', 'econ-1', 'journalism-1', 'cse-1', 'cse-2', 'cse-3', 'cse-4', 'math-2', 'math-3', 'nres-1'];
  const done = planProgress(plan, finished);
  assert.equal(done.planDone, true);
  assert.equal(done.planCompleted, 11);
  assert.deepEqual(done.electives, ['nres-1']);
  assert.equal(done.credits, 36);
  assert.equal(done.blocks.find((block) => block.id === 'support').need, 2);
});

test('ONE unified 120-credit degree-plan model (CREDITS_120=1) derives PLANS_120 and planProgress directly from DEGREE_PLANS_120 / evaluateDegreePlan', () => {
  assert.equal(Object.keys(PLANS_120).length, 9);
  assert.equal(PLAN_COURSE_COUNT_120, 24);
  assert.deepEqual(planIssues({ credits120: true }), []);
  assert.deepEqual(planIssues({ credits120: false }), []);
  for (const deptId of DEPARTMENT_IDS) {
    const plan = planFor(deptId, { credits120: true });
    const src = DEGREE_PLANS_120[deptId];
    assert.equal(plan, PLANS_120[deptId]);
    assert.equal(plan.credits120, true);
    assert.equal(plan.planCourseCount, 24);
    assert.equal(plan.electiveNeed, 16);
    assert.deepEqual(plan.blocks.map((b) => b.id), ['major', 'core', 'support']);
    assert.deepEqual(plan.blocks[0].courses, src.majorIds);
    assert.deepEqual(plan.blocks[1].courses, src.coreIds);
    assert.deepEqual(plan.blocks[2].courses, src.supportingIds);
    const ids = planCourseIds(plan);
    assert.equal(ids.length, 24);
    assert.equal(new Set(ids).size, 24);
    for (const id of ids) {
      const c = courseById(id, { credits120: true });
      assert.ok(c, `${deptId}: ${id}`);
      if (c.prereq) assert.equal(ids.includes(c.prereq), true, `${deptId}: ${id} needs ${c.prereq}`);
    }
    const order = completionOrder(ids, { credits120: true });
    const p24 = planProgress(plan, order);
    const ev24 = evaluateDegreePlan(deptId, { coursesCompleted: order, credits: 72 });
    assert.equal(p24.planDone, true);
    assert.equal(p24.planCompleted, 24);
    assert.equal(p24.credits, 72);
    assert.deepEqual(p24.electives, []);
    assert.equal(p24.degreeComplete, ev24.planComplete);
    assert.equal(p24.degreeComplete, false);
    const electivePool = EXPANDED_COURSES.map((c) => c.id).filter((id) => !ids.includes(id));
    const full40 = [...order, ...electivePool.slice(0, 16)];
    const p40 = planProgress(plan, full40);
    assert.equal(p40.planDone, true);
    assert.equal(p40.electives.length, 16);
    assert.equal(p40.credits, 120);
    assert.equal(p40.degreeComplete, true);
  }
  const unknown = planProgress(planFor('geology', { credits120: true }), ['geology-1', 'geology-99', 'nope-1']);
  assert.deepEqual(unknown.blocks.find((b) => b.id === 'major').filledBy, ['geology-1']);
  assert.deepEqual(unknown.electives, ['geology-99', 'nope-1']);
  assert.equal(unknown.credits, 9);
});

test('spec D6: plans match the catalogue, and a course no plan lists is an elective (never a throw)', () => {
  assert.deepEqual(planIssues(), []);
  const plan = planFor('geology');
  const p = planProgress(plan, ['geology-1', 'geology-9', 'nope-1', 42, null]);
  assert.deepEqual(p.electives, ['geology-9', 'nope-1']);
  assert.equal(p.credits, 3 * 3, 'unknown ids count the default 3 credits');
});
