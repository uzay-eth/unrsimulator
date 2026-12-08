// Strict structural & mathematical validator for server/year/lessons/courses/*.js.
// Used by unit tests and startup checks to guarantee every lesson is safe, sourced, varied, and solvable.
import { courseById, SESSIONS_PER_COURSE } from '../../../shared/academics.js';
import {
  CLASS_GAME_TYPES, CLASS_STEPS_PER_SESSION, SIM_FORMULA_IDS,
  checkSimMetrics, evaluateSim, isSafeSvgShape, parseViewBox,
} from '../../../shared/class-games.js';

const TYPE_SET = new Set(CLASS_GAME_TYPES);
const FORMULA_SET = new Set(SIM_FORMULA_IDS);
const PLACEHOLDER_RE = /\b(?:TODO|TBD|FIXME|LOREM IPSUM|PLACEHOLDER)\b/i;

function isCleanText(s, minLen = 4, maxLen = 900) {
  return typeof s === 'string' && s.trim().length >= minLen && s.trim().length <= maxLen && !PLACEHOLDER_RE.test(s);
}

function isOnGrid(val, min, max, step) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return false;
  if (val < min - 1e-9 || val > max + 1e-9) return false;
  const steps = (val - min) / step;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

export function validateStep(step, loc) {
  const errors = [];
  if (!step || typeof step !== 'object' || Array.isArray(step)) {
    return [`${loc}: step must be an object`];
  }
  if (!TYPE_SET.has(step.type)) {
    return [`${loc}: invalid type "${step.type}" (expected one of ${CLASS_GAME_TYPES.join(', ')})`];
  }
  if (!isCleanText(step.prompt, 12, 420)) errors.push(`${loc}: prompt must be 12..420 chars`);
  if (!isCleanText(step.hint, 10, 320)) errors.push(`${loc}: hint must be 10..320 chars`);
  if (!isCleanText(step.explanation, 20, 480)) errors.push(`${loc}: explanation must be 20..480 chars`);

  if (step.type === 'quiz') {
    if (!Array.isArray(step.choices) || step.choices.length !== 4) {
      errors.push(`${loc}: quiz must have exactly 4 choices`);
    } else {
      const seen = new Set();
      for (let i = 0; i < step.choices.length; i++) {
        const c = step.choices[i];
        if (!isCleanText(c, 1, 180)) errors.push(`${loc}: choice[${i}] invalid`);
        const norm = typeof c === 'string' ? c.trim().toLowerCase() : '';
        if (seen.has(norm)) errors.push(`${loc}: duplicate choice "${c}"`);
        seen.add(norm);
      }
      if (!Number.isInteger(step.answer) || step.answer < 0 || step.answer >= step.choices.length) {
        errors.push(`${loc}: quiz answer index out of range`);
      }
    }
  } else if (step.type === 'sort') {
    if (!Array.isArray(step.buckets) || step.buckets.length < 2 || step.buckets.length > 3) {
      errors.push(`${loc}: sort must have 2..3 buckets`);
    }
    if (!Array.isArray(step.items) || step.items.length < 4 || step.items.length > 6) {
      errors.push(`${loc}: sort must have 4..6 items`);
    }
    if (Array.isArray(step.buckets) && Array.isArray(step.items)) {
      const bIds = new Set();
      for (const b of step.buckets) {
        if (!b || !isCleanText(b.id, 1, 32) || !isCleanText(b.label, 2, 64)) {
          errors.push(`${loc}: invalid bucket`);
        } else {
          if (bIds.has(b.id)) errors.push(`${loc}: duplicate bucket id "${b.id}"`);
          bIds.add(b.id);
        }
      }
      const itemIds = new Set();
      const usedBuckets = new Set();
      for (const it of step.items) {
        if (!it || !isCleanText(it.id, 1, 32) || !isCleanText(it.text, 2, 120)) {
          errors.push(`${loc}: invalid sort item`);
        } else {
          if (itemIds.has(it.id)) errors.push(`${loc}: duplicate item id "${it.id}"`);
          itemIds.add(it.id);
        }
        if (!bIds.has(it?.bucket)) {
          errors.push(`${loc}: item "${it?.id}" references unknown bucket "${it?.bucket}"`);
        } else {
          usedBuckets.add(it.bucket);
        }
      }
      if (usedBuckets.size < Math.min(2, bIds.size)) {
        errors.push(`${loc}: sort items must use at least 2 buckets`);
      }
    }
  } else if (step.type === 'diagram') {
    const vb = parseViewBox(step.svg?.viewBox);
    if (!vb) errors.push(`${loc}: diagram svg.viewBox invalid`);
    if (!Array.isArray(step.svg?.shapes) || step.svg.shapes.length < 2 || step.svg.shapes.length > 48) {
      errors.push(`${loc}: diagram svg.shapes must have 2..48 safe primitives`);
    } else {
      for (let i = 0; i < step.svg.shapes.length; i++) {
        if (!isSafeSvgShape(step.svg.shapes[i])) {
          errors.push(`${loc}: diagram svg.shapes[${i}] failed SVG safety allow-list`);
        }
      }
    }
    if (!Array.isArray(step.hotspots) || step.hotspots.length < 3 || step.hotspots.length > 5) {
      errors.push(`${loc}: diagram must have 3..5 hotspots`);
    } else {
      const hIds = new Set();
      const labels = new Set();
      for (const hs of step.hotspots) {
        if (!hs || !isCleanText(hs.id, 1, 24) || !isCleanText(hs.label, 2, 64)) {
          errors.push(`${loc}: invalid hotspot`);
        } else {
          if (hIds.has(hs.id)) errors.push(`${loc}: duplicate hotspot id "${hs.id}"`);
          if (labels.has(hs.label.toLowerCase())) errors.push(`${loc}: duplicate hotspot label "${hs.label}"`);
          hIds.add(hs.id);
          labels.add(hs.label.toLowerCase());
        }
        if (vb && (typeof hs?.x !== 'number' || typeof hs?.y !== 'number'
          || hs.x < vb.x || hs.x > vb.x + vb.w || hs.y < vb.y || hs.y > vb.y + vb.h)) {
          errors.push(`${loc}: hotspot "${hs?.id}" coords out of viewBox`);
        }
      }
      if (step.distractors != null) {
        if (!Array.isArray(step.distractors) || step.distractors.length > 2) {
          errors.push(`${loc}: diagram distractors must be an array of at most 2 strings`);
        } else {
          for (const d of step.distractors) {
            if (!isCleanText(d, 2, 64)) errors.push(`${loc}: invalid distractor "${d}"`);
            else if (labels.has(d.toLowerCase())) errors.push(`${loc}: distractor "${d}" duplicates a hotspot label`);
            else labels.add(d.toLowerCase());
          }
        }
      }
    }
  } else if (step.type === 'sim') {
    if (!FORMULA_SET.has(step.formula)) {
      errors.push(`${loc}: unknown sim formula "${step.formula}"`);
    }
    if (!isCleanText(step.goalText, 10, 240)) errors.push(`${loc}: sim goalText invalid`);
    if (!Array.isArray(step.controls) || step.controls.length < 1 || step.controls.length > 8) {
      errors.push(`${loc}: sim controls must have 1..8 entries`);
    }
    if (!step.check || typeof step.check !== 'object' || Object.keys(step.check).length < 1) {
      errors.push(`${loc}: sim check object missing`);
    }
    if (!step.solution || typeof step.solution !== 'object') {
      errors.push(`${loc}: sim solution witness missing`);
    }
    if (FORMULA_SET.has(step.formula) && Array.isArray(step.controls) && step.check && step.solution) {
      const cIds = new Set();
      const initVals = {};
      const solVals = {};
      for (const c of step.controls) {
        if (!c || !isCleanText(c.id, 1, 24) || !isCleanText(c.label, 1, 64)) {
          errors.push(`${loc}: invalid sim control`);
          continue;
        }
        if (cIds.has(c.id)) errors.push(`${loc}: duplicate sim control "${c.id}"`);
        cIds.add(c.id);
        if (typeof c.min !== 'number' || typeof c.max !== 'number' || typeof c.step !== 'number'
          || !Number.isFinite(c.min) || !Number.isFinite(c.max) || !Number.isFinite(c.step)
          || c.max <= c.min || c.step <= 0) {
          errors.push(`${loc}: sim control "${c.id}" has invalid min/max/step`);
          continue;
        }
        if (!isOnGrid(c.initial, c.min, c.max, c.step)) {
          errors.push(`${loc}: sim control "${c.id}" initial=${c.initial} is not on [${c.min}..${c.max}] step ${c.step}`);
        }
        const sv = step.solution[c.id];
        if (!isOnGrid(sv, c.min, c.max, c.step)) {
          errors.push(`${loc}: sim control "${c.id}" solution=${sv} is not on [${c.min}..${c.max}] step ${c.step}`);
        }
        initVals[c.id] = c.initial;
        solVals[c.id] = sv;
      }
      const initEval = evaluateSim(step.formula, initVals, step.params);
      const solEval = evaluateSim(step.formula, solVals, step.params);
      if (!initEval || !solEval) {
        errors.push(`${loc}: sim evaluateSim returned null`);
      } else {
        const initCheck = checkSimMetrics(initEval, step.check);
        if (initCheck.ok) {
          errors.push(`${loc}: sim initial values already satisfy check (must require student action)`);
        }
        const solCheck = checkSimMetrics(solEval, step.check);
        if (!solCheck.ok) {
          errors.push(`${loc}: sim solution witness FAILS check: ${solCheck.feedback.join('; ')}`);
        }
      }
    }
  }
  return errors;
}

export function validateLesson(lesson) {
  const errors = [];
  const tag = `${lesson?.courseId || '?'}:s${lesson?.session || '?'}`;
  if (!lesson || typeof lesson !== 'object') return [`${tag}: lesson must be an object`];
  if (!courseById(lesson.courseId, { credits120: true })) errors.push(`${tag}: unknown courseId "${lesson.courseId}"`);
  if (!Number.isInteger(lesson.session) || lesson.session < 1 || lesson.session > SESSIONS_PER_COURSE) {
    errors.push(`${tag}: session must be 1..${SESSIONS_PER_COURSE}`);
  }
  if (!isCleanText(lesson.title, 6, 90)) errors.push(`${tag}: title must be 6..90 chars`);
  if (!isCleanText(lesson.skill, 12, 180)) errors.push(`${tag}: skill must be 12..180 chars`);
  if (!isCleanText(lesson.brief, 60, 650)) errors.push(`${tag}: brief must be 60..650 chars`);
  if (!isCleanText(lesson.source, 15, 220)) errors.push(`${tag}: source citation must be 15..220 chars`);
  if (!Array.isArray(lesson.steps) || lesson.steps.length !== CLASS_STEPS_PER_SESSION) {
    errors.push(`${tag}: must have exactly ${CLASS_STEPS_PER_SESSION} steps`);
  } else {
    const types = new Set();
    for (let i = 0; i < lesson.steps.length; i++) {
      const s = lesson.steps[i];
      if (s?.type) types.add(s.type);
      errors.push(...validateStep(s, `${tag}#step${i + 1}`));
    }
    if (types.size < 2) {
      errors.push(`${tag}: lesson must use at least 2 distinct mini-game types (got ${[...types].join(', ')})`);
    }
  }
  return errors;
}

export function validateCoursePack(courseId, lessons) {
  const errors = [];
  if (!courseById(courseId, { credits120: true })) errors.push(`${courseId}: unknown courseId`);
  if (!Array.isArray(lessons) || lessons.length !== SESSIONS_PER_COURSE) {
    errors.push(`${courseId}: expected ${SESSIONS_PER_COURSE} sessions, got ${Array.isArray(lessons) ? lessons.length : 0}`);
    return errors;
  }
  const seenSessions = new Set();
  const seenTitles = new Set();
  for (const lesson of lessons) {
    if (lesson?.courseId !== courseId) {
      errors.push(`${courseId}: lesson has mismatched courseId "${lesson?.courseId}"`);
    }
    if (seenSessions.has(lesson?.session)) {
      errors.push(`${courseId}: duplicate session ${lesson?.session}`);
    }
    seenSessions.add(lesson?.session);
    const t = String(lesson?.title || '').trim().toLowerCase();
    if (seenTitles.has(t)) errors.push(`${courseId}: duplicate lesson title "${lesson?.title}"`);
    seenTitles.add(t);
    errors.push(...validateLesson(lesson));
  }
  for (let s = 1; s <= SESSIONS_PER_COURSE; s++) {
    if (!seenSessions.has(s)) errors.push(`${courseId}: missing session ${s}`);
  }
  return errors;
}
