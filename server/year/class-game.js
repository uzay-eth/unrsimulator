// Server-authoritative class session mini-game engine (wave 3B CLASS).
// Controlled by CLASS_GAMES=1 (default off, requires YEAR_ENABLED=1).
//
// Invariants:
//   - Answer keys, simulation check bounds, and solution witnesses NEVER leave the server.
//   - Every issued challenge shuffles choices / sort items / diagram labels per attempt via cryptographic randomness.
//   - Steps must be passed strictly in order; rate-limited against rapid-fire guessing; 3 wrong attempts ends the try
//     with an educational explanation so the player learns and retries with a freshly shuffled challenge.
//   - No client-only session grant: store.recordCourseSession() runs only after the server marks the final step passed.
import { randomBytes } from 'node:crypto';
import { hexColor } from '../../shared/academics.js';
import {
  CLASS_CHALLENGE_TIMEOUT_MS, CLASS_MAX_WRONG_ATTEMPTS, CLASS_MIN_SUBMIT_GAP_MS,
  checkSimMetrics, evaluateSim,
} from '../../shared/class-games.js';
import { bool } from '../core/config.js';
import { LESSONS } from './lessons/index.js';

export function isClassGamesEnabled(env = process.env) {
  return bool(env?.CLASS_GAMES, false);
}

function cryptoUnit() {
  return randomBytes(4).readUInt32BE(0) / 4294967296;
}

function shuffleCopy(arr, rng) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isOnControlGrid(val, ctrl) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return false;
  if (val < ctrl.min - 1e-9 || val > ctrl.max + 1e-9) return false;
  const steps = (val - ctrl.min) / ctrl.step;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

export function createClassGameEngine({
  registry = LESSONS,
  minSubmitGapMs = CLASS_MIN_SUBMIT_GAP_MS,
  challengeTimeoutMs = CLASS_CHALLENGE_TIMEOUT_MS,
  maxWrongAttempts = CLASS_MAX_WRONG_ATTEMPTS,
  rng = cryptoUnit,
} = {}) {
  const submitGap = Math.max(0, Number(minSubmitGapMs) || 0);
  const timeoutMs = Math.max(5_000, Number(challengeTimeoutMs) || CLASS_CHALLENGE_TIMEOUT_MS);
  const maxWrong = Math.max(1, Math.min(10, Math.floor(Number(maxWrongAttempts) || CLASS_MAX_WRONG_ATTEMPTS)));

  function sanitizeStep(step, rngFn) {
    if (step.type === 'quiz') {
      const perm = shuffleCopy(step.choices.map((_, idx) => idx), rngFn);
      return {
        meta: { perm },
        clientStep: {
          type: 'quiz',
          prompt: step.prompt,
          choices: perm.map((origIdx) => step.choices[origIdx]),
        },
      };
    }
    if (step.type === 'sort') {
      const itemsShuffled = shuffleCopy(step.items, rngFn);
      const bucketMap = new Map();
      const clientBuckets = step.buckets.map((b, i) => {
        const bid = `b${i + 1}`;
        bucketMap.set(bid, b.id);
        return { id: bid, label: b.label };
      });
      const itemMap = new Map();
      const clientItems = itemsShuffled.map((it, i) => {
        const iid = `c${i + 1}`;
        itemMap.set(iid, it);
        return { id: iid, text: it.text };
      });
      return {
        meta: { itemMap, bucketMap },
        clientStep: {
          type: 'sort',
          prompt: step.prompt,
          buckets: clientBuckets,
          items: clientItems,
        },
      };
    }
    if (step.type === 'diagram') {
      const hotspotsShuffled = shuffleCopy(step.hotspots, rngFn);
      const hotspotMap = new Map();
      const clientHotspots = hotspotsShuffled.map((h, i) => {
        const pid = `p${i + 1}`;
        hotspotMap.set(pid, h);
        return { id: pid, x: h.x, y: h.y, n: i + 1 };
      });
      const labels = shuffleCopy([
        ...step.hotspots.map((h) => h.label),
        ...(Array.isArray(step.distractors) ? step.distractors : []),
      ], rngFn);
      return {
        meta: { hotspotMap },
        clientStep: {
          type: 'diagram',
          prompt: step.prompt,
          svg: {
            viewBox: step.svg.viewBox,
            shapes: step.svg.shapes.map((s) => ({ ...s })),
          },
          hotspots: clientHotspots,
          labels,
        },
      };
    }
    if (step.type === 'sim') {
      return {
        meta: null,
        clientStep: {
          type: 'sim',
          prompt: step.prompt,
          formula: step.formula,
          params: step.params ? JSON.parse(JSON.stringify(step.params)) : {},
          controls: step.controls.map((c) => ({
            id: c.id,
            label: c.label,
            unit: c.unit || '',
            min: c.min,
            max: c.max,
            step: c.step,
            initial: c.initial,
          })),
          goalText: step.goalText,
        },
      };
    }
    return null;
  }

  return {
    registry,

    lessonCourseIds() {
      return registry.listLessonCourseIds();
    },

    hasLesson(courseId, sessionNum) {
      return !!registry.getLesson(courseId, sessionNum);
    },

    /** Issue a fresh server-authoritative challenge for (course, sessionNum). Returns `{ activeClass, payload }` or `null`. */
    issueChallenge({ connId, dept, course, sessionNum, at }) {
      const lesson = registry.getLesson(course.id, sessionNum);
      if (!lesson) return null;

      const cid = randomBytes(8).toString('hex');
      const stepMetas = [];
      const clientSteps = [];
      for (const step of lesson.steps) {
        const built = sanitizeStep(step, rng);
        if (!built) return null;
        stepMetas.push(built.meta);
        clientSteps.push(built.clientStep);
      }

      const expiresAt = at + timeoutMs;
      const accent = hexColor(dept.color);
      const courseDisplayTitle = course.code ? `${course.code} · ${course.title}` : course.title;
      const activeClass = {
        mode: 'game',
        cid,
        deptId: dept.id,
        deptName: dept.name,
        college: dept.college,
        accent,
        courseId: course.id,
        courseCode: course.code || null,
        title: course.title,
        lessonTitle: lesson.title,
        sessionNum,
        sessionsRequired: course.sessionsRequired,
        startedAt: at,
        endsAt: expiresAt,
        expiresAt,
        connId,
        lesson,
        stepMetas,
        stepIndex: 0,
        stepsPassed: Array(lesson.steps.length).fill(false),
        wrongAttempts: 0,
        maxWrongAttempts: maxWrong,
        lastSubmitAt: 0,
      };

      const payload = {
        t: 'year_class_challenge',
        cid,
        deptId: dept.id,
        deptName: dept.name,
        college: dept.college,
        accent,
        courseId: course.id,
        ...(course.code ? { courseCode: course.code } : {}),
        courseTitle: courseDisplayTitle,
        sessionNum,
        sessionsRequired: course.sessionsRequired,
        stepIndex: 0,
        totalSteps: lesson.steps.length,
        wrongAttempts: 0,
        maxWrongAttempts: maxWrong,
        expiresAt,
        lesson: {
          title: lesson.title,
          skill: lesson.skill,
          brief: lesson.brief,
          source: lesson.source,
          steps: clientSteps,
        },
      };

      return { activeClass, payload };
    },

    /** Safe public summary for year_state sync (NEVER exposes answers, check bounds, or permutations). */
    publicSummary(ac, at) {
      if (!ac || ac.mode !== 'game') return null;
      return {
        mode: 'game',
        cid: ac.cid,
        deptId: ac.deptId,
        courseId: ac.courseId,
        title: ac.title,
        lessonTitle: ac.lessonTitle,
        sessionNum: ac.sessionNum,
        stepIndex: ac.stepIndex,
        totalSteps: ac.lesson.steps.length,
        startedAt: ac.startedAt,
        endsAt: ac.expiresAt,
        remainingMs: Math.max(0, ac.expiresAt - at),
        durationMs: Math.max(0, ac.expiresAt - ac.startedAt),
      };
    },

    /** Grade a client-submitted step answer strictly on the server. */
    gradeAnswer(ac, { cid, step, answer, at }) {
      if (!ac || ac.mode !== 'game') return { ok: false, code: 'no_active_challenge' };
      if (typeof cid !== 'string' || cid !== ac.cid) return { ok: false, code: 'invalid_challenge' };
      if (at >= ac.expiresAt) return { ok: false, code: 'challenge_expired' };
      if (!Number.isInteger(step) || step !== ac.stepIndex) {
        return { ok: false, code: 'wrong_step', expectedStep: ac.stepIndex };
      }
      if (submitGap > 0 && ac.lastSubmitAt > 0 && at - ac.lastSubmitAt < submitGap) {
        return { ok: false, code: 'too_fast', retryMs: submitGap - (at - ac.lastSubmitAt) };
      }

      const s = ac.lesson.steps[step];
      if (!s) return { ok: false, code: 'invalid_step' };

      let correct = false;
      let wrongIds = null;
      let feedback = null;

      const meta = ac.stepMetas[step];
      if (s.type === 'quiz') {
        const perm = meta?.perm;
        if (!perm || !Number.isInteger(answer) || answer < 0 || answer >= perm.length) {
          return { ok: false, code: 'invalid_answer' };
        }
        correct = perm[answer] === s.answer;
      } else if (s.type === 'sort') {
        const itemMap = meta?.itemMap;
        const bucketMap = meta?.bucketMap;
        if (!itemMap || !bucketMap || !isPlainObject(answer) || Object.keys(answer).length > itemMap.size) {
          return { ok: false, code: 'invalid_answer' };
        }
        const wrong = [];
        for (const [clientItemId, origItem] of itemMap.entries()) {
          if (!Object.hasOwn(answer, clientItemId)) return { ok: false, code: 'incomplete_answer' };
          const pickedClientBucket = answer[clientItemId];
          if (typeof pickedClientBucket !== 'string' || !bucketMap.has(pickedClientBucket)) {
            return { ok: false, code: 'invalid_answer' };
          }
          if (bucketMap.get(pickedClientBucket) !== origItem.bucket) wrong.push(clientItemId);
        }
        correct = wrong.length === 0;
        if (!correct) wrongIds = wrong;
      } else if (s.type === 'diagram') {
        const hotspotMap = meta?.hotspotMap;
        if (!hotspotMap || !isPlainObject(answer) || Object.keys(answer).length > hotspotMap.size) {
          return { ok: false, code: 'invalid_answer' };
        }
        const validLabels = new Set([
          ...s.hotspots.map((h) => h.label),
          ...(Array.isArray(s.distractors) ? s.distractors : []),
        ]);
        const wrong = [];
        for (const [clientPinId, origHs] of hotspotMap.entries()) {
          if (!Object.hasOwn(answer, clientPinId)) return { ok: false, code: 'incomplete_answer' };
          const picked = answer[clientPinId];
          if (typeof picked !== 'string' || !validLabels.has(picked)) {
            return { ok: false, code: 'invalid_answer' };
          }
          if (picked !== origHs.label) wrong.push(clientPinId);
        }
        correct = wrong.length === 0;
        if (!correct) wrongIds = wrong;
      } else if (s.type === 'sim') {
        if (!isPlainObject(answer) || Object.keys(answer).length > s.controls.length) return { ok: false, code: 'invalid_answer' };
        const cleanVals = {};
        for (const ctrl of s.controls) {
          if (!Object.hasOwn(answer, ctrl.id)) return { ok: false, code: 'incomplete_answer' };
          const v = answer[ctrl.id];
          if (typeof v !== 'number' || !isOnControlGrid(v, ctrl)) return { ok: false, code: 'invalid_answer' };
          cleanVals[ctrl.id] = v;
        }
        const evalRes = evaluateSim(s.formula, cleanVals, s.params);
        if (!evalRes) return { ok: false, code: 'internal' };
        const chk = checkSimMetrics(evalRes, s.check);
        correct = chk.ok;
        if (!correct) feedback = chk.feedback;
      } else {
        return { ok: false, code: 'invalid_step' };
      }

      ac.lastSubmitAt = at;

      if (correct) {
        ac.stepsPassed[step] = true;
        ac.stepIndex = step + 1;
        const completed = ac.stepIndex >= ac.lesson.steps.length;
        return {
          ok: true,
          correct: true,
          completed,
          failed: false,
          cid: ac.cid,
          step,
          nextStep: completed ? null : ac.stepIndex,
          totalSteps: ac.lesson.steps.length,
          explanation: s.explanation,
          wrongAttempts: ac.wrongAttempts,
          maxWrongAttempts: ac.maxWrongAttempts,
        };
      }

      ac.wrongAttempts++;
      const failed = ac.wrongAttempts >= ac.maxWrongAttempts;
      return {
        ok: true,
        correct: false,
        completed: false,
        failed,
        cid: ac.cid,
        step,
        nextStep: failed ? null : ac.stepIndex,
        totalSteps: ac.lesson.steps.length,
        hint: s.hint,
        feedback,
        wrongIds,
        explanation: failed ? s.explanation : null,
        wrongAttempts: ac.wrongAttempts,
        maxWrongAttempts: ac.maxWrongAttempts,
      };
    },
  };
}
