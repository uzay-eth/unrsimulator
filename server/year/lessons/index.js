// Server-only lesson registry for wave 3B CLASS mini-games (loaded ONLY on server, never bundled into client).
// Course packs live in server/year/lessons/courses/<courseId>.js and are registered here as PR batches land.
import { DEFAULT_CREDITS_120 } from '../../../shared/academics.js';
import { validateCoursePack } from './validate.js';
import cse1 from './courses/cse-1.js';
import geology1 from './courses/geology-1.js';
import econ1 from './courses/econ-1.js';
import english1 from './courses/english-1.js';
import nres1 from './courses/nres-1.js';
import nursing1 from './courses/nursing-1.js';
import math1 from './courses/math-1.js';
import edStudies1 from './courses/ed-studies-1.js';
import journalism1 from './courses/journalism-1.js';
import cse2 from './courses/cse-2.js';
import math2 from './courses/math-2.js';
import geology2 from './courses/geology-2.js';
import econ2 from './courses/econ-2.js';
import english2 from './courses/english-2.js';
import nres2 from './courses/nres-2.js';
import nursing2 from './courses/nursing-2.js';
import edStudies2 from './courses/ed-studies-2.js';
import journalism2 from './courses/journalism-2.js';
import cse3 from './courses/cse-3.js';
import math3 from './courses/math-3.js';
import geology3 from './courses/geology-3.js';
import econ3 from './courses/econ-3.js';
import english3 from './courses/english-3.js';
import nres3 from './courses/nres-3.js';
import edStudies3 from './courses/ed-studies-3.js';
import nursing3 from './courses/nursing-3.js';
import journalism3 from './courses/journalism-3.js';
import cse4 from './courses/cse-4.js';
import math4 from './courses/math-4.js';
import geology4 from './courses/geology-4.js';
import econ4 from './courses/econ-4.js';
import english4 from './courses/english-4.js';
import nres4 from './courses/nres-4.js';
import edStudies4 from './courses/ed-studies-4.js';
import nursing4 from './courses/nursing-4.js';
import journalism4 from './courses/journalism-4.js';
import cse5 from './courses/cse-5.js';
import cse6 from './courses/cse-6.js';
import math5 from './courses/math-5.js';
import math6 from './courses/math-6.js';
import geology5 from './courses/geology-5.js';
import geology6 from './courses/geology-6.js';
import econ5 from './courses/econ-5.js';
import econ6 from './courses/econ-6.js';
import english5 from './courses/english-5.js';
import english6 from './courses/english-6.js';
import english7 from './courses/english-7.js';
import english8 from './courses/english-8.js';
import nres5 from './courses/nres-5.js';
import nres6 from './courses/nres-6.js';
import edStudies5 from './courses/ed-studies-5.js';
import edStudies6 from './courses/ed-studies-6.js';
import nursing5 from './courses/nursing-5.js';
import nursing6 from './courses/nursing-6.js';
import journalism5 from './courses/journalism-5.js';
import journalism6 from './courses/journalism-6.js';

export function createLessonRegistry(packs = {}) {
  const byKey = new Map();       // `${courseId}:${session}` -> frozen lesson
  const byCourse = new Map();    // courseId -> frozen array of 4 lessons
  const all = [];

  for (const [courseId, lessons] of Object.entries(packs)) {
    if (!Array.isArray(lessons)) continue;
    const sorted = [...lessons].sort((a, b) => (a.session || 0) - (b.session || 0));
    byCourse.set(courseId, Object.freeze(sorted));
    for (const lesson of sorted) {
      byKey.set(`${courseId}:${lesson.session}`, lesson);
      all.push(lesson);
    }
  }

  const courseIds = Object.freeze([...byCourse.keys()]);
  const allFrozen = Object.freeze(all);

  return {
    getLesson(courseId, sessionNum) {
      if (typeof courseId !== 'string' || !Number.isInteger(sessionNum)) return null;
      return byKey.get(`${courseId}:${sessionNum}`) || null;
    },
    getCourseLessons(courseId) {
      return byCourse.get(courseId) || null;
    },
    hasCourseLessons(courseId) {
      return byCourse.has(courseId);
    },
    listLessonCourseIds() {
      return courseIds;
    },
    listAllLessons() {
      return allFrozen;
    },
    validateAll() {
      const errors = [];
      for (const [courseId, lessons] of byCourse) {
        errors.push(...validateCoursePack(courseId, lessons));
      }
      return errors;
    },
    get count() {
      return allFrozen.length;
    },
  };
}

// Complete catalog: all 36 courses across all 9 starter UNR departments (144 interactive lessons).
export const DEFAULT_COURSE_PACKS = Object.freeze({
  'cse-1': cse1,
  'geology-1': geology1,
  'econ-1': econ1,
  'english-1': english1,
  'nres-1': nres1,
  'nursing-1': nursing1,
  'math-1': math1,
  'ed-studies-1': edStudies1,
  'journalism-1': journalism1,
  'cse-2': cse2,
  'math-2': math2,
  'geology-2': geology2,
  'econ-2': econ2,
  'english-2': english2,
  'nres-2': nres2,
  'nursing-2': nursing2,
  'ed-studies-2': edStudies2,
  'journalism-2': journalism2,
  'cse-3': cse3,
  'math-3': math3,
  'geology-3': geology3,
  'econ-3': econ3,
  'english-3': english3,
  'nres-3': nres3,
  'ed-studies-3': edStudies3,
  'nursing-3': nursing3,
  'journalism-3': journalism3,
  'cse-4': cse4,
  'math-4': math4,
  'geology-4': geology4,
  'econ-4': econ4,
  'english-4': english4,
  'nres-4': nres4,
  'ed-studies-4': edStudies4,
  'nursing-4': nursing4,
  'journalism-4': journalism4,
});
export const EXPANDED_COURSE_PACKS = Object.freeze({
  ...DEFAULT_COURSE_PACKS,
  'cse-5': cse5,
  'cse-6': cse6,
  'math-5': math5,
  'math-6': math6,
  'geology-5': geology5,
  'geology-6': geology6,
  'econ-5': econ5,
  'econ-6': econ6,
  'english-5': english5,
  'english-6': english6,
  'english-7': english7,
  'english-8': english8,
  'nres-5': nres5,
  'nres-6': nres6,
  'ed-studies-5': edStudies5,
  'ed-studies-6': edStudies6,
  'nursing-5': nursing5,
  'nursing-6': nursing6,
  'journalism-5': journalism5,
  'journalism-6': journalism6,
});

export const LESSONS_BASE = createLessonRegistry(DEFAULT_COURSE_PACKS);
export const LESSONS_120 = createLessonRegistry(EXPANDED_COURSE_PACKS);
export const LESSONS = DEFAULT_CREDITS_120 ? LESSONS_120 : LESSONS_BASE;

export function lessonRegistryFor({ credits120 } = {}) {
  return credits120 ? LESSONS_120 : LESSONS_BASE;
}
