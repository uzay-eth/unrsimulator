// Validates every registered lesson pack in server/year/lessons/index.js for schema safety,
// source citations, multi-type variety, safe SVG primitives, and mathematical simulation solvability.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LESSONS, LESSONS_BASE } from './index.js';
import { BASE_COURSES, COURSES, DEFAULT_CREDITS_120, SESSIONS_PER_COURSE } from '../../../shared/academics.js';

test('all 36 UNR courses (144 lessons) are registered with unique titles and pass strict validation', () => {
  const baseIds = LESSONS_BASE.listLessonCourseIds();
  assert.equal(baseIds.length, BASE_COURSES.length);
  assert.equal(BASE_COURSES.length, 36);
  const courseIds = LESSONS.listLessonCourseIds();
  assert.equal(courseIds.length, COURSES.length, `expected all ${COURSES.length} catalog courses, got ${courseIds.length}`);
  assert.equal(COURSES.length, DEFAULT_CREDITS_120 ? 56 : 36);
  const errors = LESSONS.validateAll();
  assert.deepEqual(errors, [], `Lesson validation errors:\n${errors.join('\n')}`);
  assert.equal(LESSONS.count, COURSES.length * SESSIONS_PER_COURSE);

  const titles = new Set();
  for (const course of COURSES) {
    assert.ok(LESSONS.hasCourseLessons(course.id), `missing lesson pack for catalog course ${course.id}`);
    const pack = LESSONS.getCourseLessons(course.id);
    assert.equal(pack.length, SESSIONS_PER_COURSE, `${course.id} must have ${SESSIONS_PER_COURSE} sessions`);
    for (let s = 1; s <= SESSIONS_PER_COURSE; s++) {
      const lesson = LESSONS.getLesson(course.id, s);
      assert.ok(lesson, `missing ${course.id} session ${s}`);
      assert.ok(lesson.source.length >= 15, `${course.id}:s${s} must cite a real source`);
      const normTitle = lesson.title.trim().toLowerCase();
      assert.ok(!titles.has(normTitle), `duplicate lesson title: "${lesson.title}"`);
      titles.add(normTitle);
    }
  }
  assert.equal(titles.size, COURSES.length * SESSIONS_PER_COURSE);
});
