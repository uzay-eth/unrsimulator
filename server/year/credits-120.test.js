// Server integration & end-to-end tests for ACADEMICS 2 PR 3 (CREDITS_120=1: 56-course / 224-lesson catalog,
// all 9 UNR majors reaching 120+ credits through real store/prereq/WS flows, legacy save upgrade, and OFF parity).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { WebSocket } from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { attachYear, isCredits120Enabled } from './index.js';
import { attachEcon } from '../econ/index.js';
import { giveBooks } from '../econ/testdata/books.mjs';
import { openYearStore } from './store.js';
import { loadYearCampus } from './campus.js';
import { LESSONS_BASE, LESSONS_120 } from './lessons/index.js';
import {
  BASE_COURSES, BASE_MAX_CREDITS, COURSE_CREDITS, DEPARTMENTS, DEPARTMENT_IDS,
  EXPANDED_COURSES, GRADUATION_CREDITS, MAX_CREDITS_120, QUEST_REWARDS,
  SESSIONS_PER_COURSE, courseById, degreePlanForDepartment, evaluateDegreePlan, totalXpForLevel,
} from '../../shared/academics.js';

const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a,
  shoes: 0xebe8e0, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const msgs = [];
    const waiters = [];
    ws.on('message', (buf, isBinary) => {
      if (isBinary) return;
      let m;
      try { m = JSON.parse(buf.toString('utf8')); } catch { return; }
      msgs.push(m);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred(m)) {
          const w = waiters.splice(i, 1)[0];
          clearTimeout(w.timer);
          w.resolve(m);
        }
      }
    });
    ws.once('open', () => resolve({
      ws,
      msgs,
      send(obj) { ws.send(JSON.stringify(obj)); },
      waitFor(pred, timeout = 3000) {
        const idx = msgs.findIndex(pred);
        if (idx >= 0) return Promise.resolve(msgs[idx]);
        return new Promise((res, rej) => {
          const w = {
            pred,
            resolve: res,
            timer: setTimeout(() => {
              const j = waiters.indexOf(w);
              if (j >= 0) waiters.splice(j, 1);
              rej(new Error('timeout waiting for ws message'));
            }, timeout),
          };
          waiters.push(w);
        });
      },
      waitNext(pred, timeout = 3000) {
        return new Promise((res, rej) => {
          const w = {
            pred,
            resolve: res,
            timer: setTimeout(() => {
              const j = waiters.indexOf(w);
              if (j >= 0) waiters.splice(j, 1);
              rej(new Error('timeout waiting for next ws message'));
            }, timeout),
          };
          waiters.push(w);
        });
      },
      close() { try { ws.close(); } catch {} },
    }));
    ws.once('error', reject);
  });
}

function solveStepAnswer(oracleStep, clientStep) {
  if (oracleStep.type === 'quiz') {
    const want = oracleStep.choices[oracleStep.answer];
    return clientStep.choices.indexOf(want);
  }
  if (oracleStep.type === 'sort') {
    const bucketIdByLabel = new Map(clientStep.buckets.map((b) => [b.label, b.id]));
    const origLabelById = new Map(oracleStep.buckets.map((b) => [b.id, b.label]));
    const out = {};
    for (const ci of clientStep.items) {
      const oi = oracleStep.items.find((x) => x.text === ci.text);
      out[ci.id] = bucketIdByLabel.get(origLabelById.get(oi.bucket));
    }
    return out;
  }
  if (oracleStep.type === 'diagram') {
    const out = {};
    for (const cp of clientStep.hotspots) {
      const oh = oracleStep.hotspots.find((h) => h.x === cp.x && h.y === cp.y);
      out[cp.id] = oh.label;
    }
    return out;
  }
  if (oracleStep.type === 'sim') {
    return { ...oracleStep.solution };
  }
  throw new Error(`unknown step type ${oracleStep.type}`);
}

async function startTestServer({ credits120 = false, noDailyCap = true, classGames = true, cooldownMs = 0, classDurationMs = undefined } = {}) {
  const campus = loadYearCampus();
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  let clock = Date.UTC(2026, 11, 7, 18, 0, 0);
  const srv = await createPresenceServer(cfg, {
    chatModule: false,
    huntModule: false,
    ambientModule: false,
    simModule: false,
    now: () => clock,
  });
  const env = {
    YEAR_ENABLED: '1',
    CLASS_GAMES: classGames ? '1' : '0',
    NO_DAILY_CAP: noDailyCap ? '1' : '0',
    CREDITS_120: credits120 ? '1' : '0',
  };
  const year = attachYear(srv.hub, env, {
    force: true,
    dbFile: ':memory:',
    campus,
    now: () => clock,
    classCooldownMs: cooldownMs,
    ...(classDurationMs !== undefined ? { classDurationMs } : {}),
    minSubmitGapMs: 0,
  });
  const wsUrl = srv.url;
  return {
    srv,
    year,
    campus,
    wsUrl,
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    async close() {
      year.close();
      await srv.stop();
    },
  };
}

let posSeq = 1;
function sendPos(cli, x, z) {
  cli.send({ t: 's', p: [x, 0, z, 0, 0, FLAG_GROUNDED], seq: ++posSeq });
}

async function moveOnFootTo(env, cli, targetX, targetZ) {
  cli.send({ t: 'tp', to: [targetX - 10, targetZ] });
  await new Promise((r) => setTimeout(r, 20));
  env.advance(100);
  sendPos(cli, targetX - 10, targetZ);
  await new Promise((r) => setTimeout(r, 30));
  env.srv.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    env.advance(400);
    sendPos(cli, targetX - 10 + i * 2, targetZ);
    await new Promise((r) => setTimeout(r, 25));
    env.srv.hub.tickOnce();
  }
  await new Promise((r) => setTimeout(r, 40));
}

test('all 56 courses (224 lessons) pass strict validation, stay inside 9 departments, and clear diagram text', () => {
  assert.equal(DEPARTMENT_IDS.length, 9);
  assert.equal(BASE_COURSES.length, 36);
  assert.equal(EXPANDED_COURSES.length, 56);
  assert.equal(LESSONS_BASE.listLessonCourseIds().length, 36);
  assert.equal(LESSONS_BASE.count, 144);
  assert.deepEqual(LESSONS_BASE.validateAll(), []);

  assert.equal(LESSONS_120.listLessonCourseIds().length, 56);
  assert.equal(LESSONS_120.count, 224);
  assert.deepEqual(LESSONS_120.validateAll(), []);

  const titles = new Set();
  for (const l of LESSONS_120.listAllLessons()) {
    const k = l.title.trim().toLowerCase();
    assert.ok(!titles.has(k), `duplicate lesson title: ${l.title}`);
    titles.add(k);
  }
  assert.equal(titles.size, 224);

  const baseIds = new Set(BASE_COURSES.map((c) => c.id));
  const newCourses = EXPANDED_COURSES.filter((c) => !baseIds.has(c.id));
  assert.equal(newCourses.length, 20);
  for (const c of newCourses) {
    assert.ok(DEPARTMENT_IDS.includes(c.deptId));
    const pack = LESSONS_120.getCourseLessons(c.id);
    assert.equal(pack.length, SESSIONS_PER_COURSE);
    let diagCount = 0;
    let simCount = 0;
    for (const l of pack) {
      for (const s of l.steps) {
        if (s.type === 'sim') simCount++;
        if (s.type === 'diagram') {
          diagCount++;
          const texts = s.svg.shapes.filter((sh) => sh.tag === 'text');
          for (const h of s.hotspots) {
            for (const t of texts) {
              const fsPx = t.fontSize || 11;
              const w = (t.text || '').length * fsPx * 0.58;
              const x0 = t.textAnchor === 'middle' ? t.x - w / 2 : (t.textAnchor === 'end' ? t.x - w : t.x);
              const x1 = x0 + w;
              const y0 = t.y - fsPx;
              const y1 = t.y + 2;
              const dist = Math.hypot(Math.max(x0 - h.x, 0, h.x - x1), Math.max(y0 - h.y, 0, h.y - y1));
              assert.ok(dist >= 20, `${c.id}:s${l.session} pin ${h.id} overlaps text "${t.text}" (${dist.toFixed(1)}px)`);
            }
          }
        }
      }
    }
    assert.ok(diagCount >= 1, `${c.id} must include at least 1 diagram step`);
    assert.ok(simCount >= 1, `${c.id} must include at least 1 sim step`);
  }
});

test('CREDITS_120=0 (default OFF) preserves 36-course catalog, 150-credit cap, and omits credits120 wire fields', async () => {
  assert.equal(isCredits120Enabled({}), false);
  assert.equal(isCredits120Enabled({ CREDITS_120: '1' }), true);

  const env = await startTestServer({ credits120: false });
  try {
    const cli = await wsConnect(env.wsUrl);
    try {
      cli.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'OffTester', look: LOOK });
      const cfg = await cli.waitFor((m) => m.t === 'year_cfg');
      assert.equal(cfg.credits120, undefined);
      assert.equal(cfg.lessonCourses.length, 36);
      cli.send({ t: 'year_hello' });
      const st = await cli.waitFor((m) => m.t === 'year_state');
      assert.equal(st.credits120, undefined);

      const h = env.year.store.account('off-cap-test');
      env.year.store.addFlow(h.id, { xp: totalXpForLevel(5, 0) });
      env.year.store.declareDepartment(h.id, 'cse');
      const rej = env.year.store.recordCourseSession(h.id, 'english-5', 0);
      assert.equal(rej.ok, false);
      assert.equal(rej.code, 'invalid_course');

      env.year.store.grantDeed(h.id, 'q:cap-check', 0, 200);
      assert.equal(env.year.store.stateOf(h.id).credits, BASE_MAX_CREDITS);
    } finally {
      cli.close();
    }
  } finally {
    await env.close();
  }
});

test('CREDITS_120=1: EVERY ONE of the 9 offered UNR majors reaches 120+ credits through its real 120-cr degree plan (and max reaches 169 cr)', () => {
  const store = openYearStore({ file: ':memory:', noDailyCap: true, credits120: true });
  try {
    assert.equal(store.credits120, true);
    const catalogOrder = new Map(EXPANDED_COURSES.map((c, idx) => [c.id, idx]));

    for (const dept of DEPARTMENTS) {
      const holder = store.account(`grad-${dept.id}`);
      store.addFlow(holder.id, { xp: totalXpForLevel(5, 0) });
      const dec = store.declareDepartment(holder.id, dept.id);
      assert.equal(dec.ok, true);

      // Grant NevadaFIT (+1 cr) and all campus fieldwork quests (0 standalone cr each)
      for (const [qid, q] of Object.entries(QUEST_REWARDS)) {
        if (q.kind === 'place') store.grantDeed(holder.id, 'q:' + qid, q.xp, q.classLinked ? q.credits : 0);
      }

      const plan = degreePlanForDepartment(dept.id);
      const assigned = new Set([...plan.coreIds, ...plan.majorIds, ...plan.supportingIds]);
      const electives16 = EXPANDED_COURSES.map((c) => c.id).filter((id) => !assigned.has(id)).slice(0, plan.electiveCount);
      // Include any prerequisite of chosen courses if needed, and sort topologically by catalog order
      const targetSet = new Set([...plan.coreIds, ...plan.majorIds, ...plan.supportingIds, ...electives16]);
      const byId = new Map(EXPANDED_COURSES.map((c) => [c.id, c]));
      let added = true;
      while (added) {
        added = false;
        for (const cid of [...targetSet]) {
          const pre = byId.get(cid)?.prereq;
          if (pre && !targetSet.has(pre)) { targetSet.add(pre); added = true; }
        }
      }
      const ordered = [...targetSet].sort((a, b) => catalogOrder.get(a) - catalogOrder.get(b));
      let t = Date.UTC(2026, 11, 7, 18, 0, 0);
      for (const cid of ordered) {
        for (let s = 1; s <= SESSIONS_PER_COURSE; s++) {
          t += 15_000;
          const r = store.recordCourseSession(holder.id, cid, 0, t);
          assert.equal(r.ok, true, `${dept.id} failed recording ${cid} session ${s}: ${JSON.stringify(r)}`);
        }
      }
      const st = store.stateOf(holder.id);
      const evalPlan = evaluateDegreePlan(dept.id, st);
      assert.ok(st.credits >= GRADUATION_CREDITS, `${dept.id} reached only ${st.credits} cr (need >= 120)`);
      assert.equal(st.credits, ordered.length * COURSE_CREDITS + 1);
      assert.equal(evalPlan.graduated, true);
      assert.equal(evalPlan.planComplete, true);
      assert.equal(evalPlan.core.complete, true);
      assert.equal(evalPlan.major.complete, true);
      assert.equal(evalPlan.supporting.complete, true);
      assert.equal(evalPlan.electives.complete, true);
    }

    // Completing ALL 56 courses + NevadaFIT reaches 169 credits (< MAX_CREDITS_120 = 180, proving cap > 150)
    const allHolder = store.account('grad-all-56');
    store.addFlow(allHolder.id, { xp: totalXpForLevel(5, 0) });
    store.declareDepartment(allHolder.id, 'english');
    for (const [qid, q] of Object.entries(QUEST_REWARDS)) {
      if (q.kind === 'place') store.grantDeed(allHolder.id, 'q:' + qid, q.xp, q.classLinked ? q.credits : 0);
    }
    let t = Date.UTC(2026, 11, 7, 19, 0, 0);
    for (const c of EXPANDED_COURSES) {
      for (let s = 1; s <= SESSIONS_PER_COURSE; s++) {
        t += 15_000;
        const r = store.recordCourseSession(allHolder.id, c.id, 0, t);
        assert.equal(r.ok, true, `all-56 failed on ${c.id}#${s}: ${JSON.stringify(r)}`);
      }
    }
    const maxState = store.stateOf(allHolder.id);
    assert.equal(maxState.coursesCompleted.length, 56);
    assert.equal(maxState.credits, 169);
    assert.ok(maxState.credits > BASE_MAX_CREDITS && maxState.credits <= MAX_CREDITS_120);
  } finally {
    store.close();
  }
});

test('CREDITS_120=1 + CLASS_GAMES=1 WS end-to-end: finish ENG 102 (english-5) on foot and advance to CH 201 (english-6)', async () => {
  const env = await startTestServer({ credits120: true, noDailyCap: true, classGames: true, cooldownMs: 0 });
  try {
    const cli = await wsConnect(env.wsUrl);
    try {
      cli.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'SilverCoreStudent', look: LOOK });
      const cfg = await cli.waitFor((m) => m.t === 'year_cfg');
      assert.equal(cfg.credits120, true);
      assert.equal(cfg.lessonCourses.length, 56);
      assert.ok(cfg.lessonCourses.includes('english-5'));
      assert.ok(cfg.lessonCourses.includes('english-6'));

      cli.send({ t: 'year_hello' });
      const st0 = await cli.waitFor((m) => m.t === 'year_state');
      assert.equal(st0.credits120, true);

      // Declare english + mark english-1 (ENG 101) complete on the holder so Frandsen serves ENG 102 next
      const holderId = env.year.store.db.prepare('SELECT id FROM holders ORDER BY id DESC LIMIT 1').get().id;
      env.year.store.addFlow(holderId, { xp: totalXpForLevel(5, 0) });
      env.year.store.declareDepartment(holderId, 'english');
      env.year.store.grantDeed(holderId, 'q:first-building', 60, 0);
      for (let s = 1; s <= SESSIONS_PER_COURSE; s++) {
        assert.equal(env.year.store.recordCourseSession(holderId, 'english-1', 0, env.clock).ok, true);
        env.advance(1000);
      }
      // Re-hello so runtime picks up latest holder state
      const pSync = cli.waitNext((m) => m.t === 'year_state' && m.coursesCompleted.includes('english-1'));
      cli.send({ t: 'year_hello', token: st0.token });
      await pSync;

      // Walk on foot to Frandsen Humanities (english)
      const engLoc = env.campus.departments.get('english');
      await moveOnFootTo(env, cli, engLoc.box.cx, engLoc.box.cz);

      // Pass all 4 sessions of brand-new ENG 102 (english-5) via real interactive class challenges
      for (let sess = 1; sess <= SESSIONS_PER_COURSE; sess++) {
        const pChal = cli.waitNext((m) => m.t === 'year_class_challenge');
        cli.send({ t: 'year_class_start', deptId: 'english' });
        const chal = await pChal;
        assert.equal(chal.courseId, 'english-5');
        assert.equal(chal.courseCode, 'ENG 102');
        assert.equal(chal.courseTitle, 'ENG 102 · Composition II: Research & Argument');
        assert.equal(chal.sessionNum, sess);
        // Zero answer keys leaked in challenge payload
        for (const st of chal.lesson.steps) {
          assert.equal(st.answer, undefined);
          assert.equal(st.solution, undefined);
          assert.equal(st.check, undefined);
        }
        const oracle = LESSONS_120.getLesson('english-5', sess);
        for (let stepIdx = 0; stepIdx < oracle.steps.length; stepIdx++) {
          const ans = solveStepAnswer(oracle.steps[stepIdx], chal.lesson.steps[stepIdx]);
          const pFb = cli.waitNext((m) => m.t === 'year_class_feedback' && m.cid === chal.cid && m.step === stepIdx);
          cli.send({ t: 'year_class_answer', cid: chal.cid, step: stepIdx, answer: ans });
          const fb = await pFb;
          assert.equal(fb.correct, true);
        }
        env.advance(5000);
      }

      // Walk to Mathewson-IGT Knowledge Center (library) to complete ENG 102's linked quest -> +3 cr!
      const libPlace = env.campus.placeByName.get('mathewson-igt knowledge center');
      await moveOnFootTo(env, cli, libPlace.x, libPlace.z);
      const pComp = cli.waitNext((m) => m.t === 'year_course' && m.courseId === 'english-5');
      cli.send({ t: 'year_quest', id: 'library' });
      const comp = await pComp;
      assert.equal(comp.credits, COURSE_CREDITS);
      assert.equal(comp.title, 'Composition II: Research & Argument');

      // Walk back to Frandsen Humanities -> next course offered is CH 201 (english-6)!
      await moveOnFootTo(env, cli, engLoc.box.cx, engLoc.box.cz);
      const pCh201 = cli.waitNext((m) => m.t === 'year_class_challenge');
      cli.send({ t: 'year_class_start', deptId: 'english' });
      const ch201 = await pCh201;
      assert.equal(ch201.courseId, 'english-6');
      assert.equal(ch201.courseCode, 'CH 201');
      assert.equal(ch201.courseTitle, 'CH 201 · Ancient & Medieval Cultures');
    } finally {
      cli.close();
    }
  } finally {
    await env.close();
  }
});

test('legacy save upgrade & guest merge under CREDITS_120=1: zero deadlock and clean expanded-course merge', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'year-c120-'));
  const dbPath = path.join(tmpDir, 'year.sqlite');
  try {
    // 1. Legacy DB (credits120: false): complete cse-1 + 2/4 sessions of cse-2
    let store = openYearStore({ file: dbPath, noDailyCap: true, credits120: false });
    const acct = store.account('legacy-player');
    store.addFlow(acct.id, { xp: totalXpForLevel(5, 0) });
    store.declareDepartment(acct.id, 'cse');
    store.grantDeed(acct.id, 'q:advising', 40, 0);
    store.grantDeed(acct.id, 'q:library', 60, 0);
    for (let s = 1; s <= 4; s++) assert.equal(store.recordCourseSession(acct.id, 'cse-1', 0).ok, true);
    for (let s = 1; s <= 2; s++) assert.equal(store.recordCourseSession(acct.id, 'cse-2', 0).ok, true);
    store.close();

    // 2. Re-open same DB with credits120: true -> finishes in-progress cse-2 first, then seamlessly unlocks cse-5 (CS 202)!
    store = openYearStore({ file: dbPath, noDailyCap: true, credits120: true });
    const next1 = store.canStartSession(acct.id, 'cse', 0);
    assert.equal(next1.ok, true);
    assert.equal(next1.course.id, 'cse-2');
    assert.equal(store.recordCourseSession(acct.id, 'cse-2', 0).ok, true);
    const fin = store.recordCourseSession(acct.id, 'cse-2', 0);
    assert.equal(fin.ok, true);
    assert.equal(fin.completedCourses[0].courseId, 'cse-2');

    const next2 = store.canStartSession(acct.id, 'cse', 0);
    assert.equal(next2.ok, true);
    assert.equal(next2.course.id, 'cse-5');
    assert.equal(next2.course.code, 'CS 202');

    // 3. Guest merge transfers expanded course sessions (cse-5) cleanly without exceeding caps
    const guest = store.createGuest('guest-hash-c120');
    store.grantDeed(guest.id, 'q:advising', 40, 0);
    store.grantDeed(guest.id, 'q:library', 60, 0);
    for (let s = 1; s <= 4; s++) assert.equal(store.recordCourseSession(guest.id, 'cse-1', 0).ok, true);
    for (let s = 1; s <= 4; s++) assert.equal(store.recordCourseSession(guest.id, 'cse-5', 0).ok, true);
    const merged = store.mergeGuestToAccount(guest.id, acct.id);
    assert.equal(merged.merged, true);
    assert.ok(merged.state.coursesCompleted.includes('cse-5'));
    assert.equal(merged.state.credits, 9, 'cse-1 (3) + cse-2 (3) + cse-5 (3) = 9 cr with zero double-counting');
    store.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ECON + YEAR with CREDITS_120=1: server enrol/drop works on 120-credit course (english-5) even when process.env.CREDITS_120 is unset', async () => {
  const env = await startTestServer({ credits120: true, noDailyCap: true, classGames: true, cooldownMs: 0 });
  const econ = attachEcon(env.srv.hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: '0', ECON_MARKET: '0', CREDITS_120: '1' }, { year: env.year, force: true });
  try {
    assert.ok(econ, 'attachEcon attached cleanly');
    const cli = await wsConnect(env.wsUrl);
    try {
      cli.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Econ120Student', look: LOOK });
      await cli.waitFor((m) => m.t === 'year_cfg');
      await cli.waitFor((m) => m.t === 'econ_cfg' && m.on === true);
      cli.send({ t: 'year_hello' });
      const ys = await cli.waitFor((m) => m.t === 'year_state');
      const h = env.year.store.guest(createHash('sha256').update(ys.token).digest('hex'));
      env.year.store.addFlow(h.id, { xp: totalXpForLevel(5, 0) });
      env.year.store.declareDepartment(h.id, 'cse');
      env.year.store.grantDeed(h.id, 'q:' + courseById('english-1').questId, 40, 0);
      // With ECON on a course passes on books read: 19 for english-1 before its last lesson, the 20th read below.
      for (let s = 1; s <= 4; s++) {
        if (s === 4) giveBooks(env.year.store.db, h.id, 'english-1', 19);
        assert.equal(env.year.store.recordCourseSession(h.id, 'english-1', 0).ok, true);
      }
      assert.ok(!env.year.store.stateOf(h.id).coursesCompleted.includes('english-1'), 'lessons alone pass nothing');

      cli.send({ t: 'econ_hello' });
      await cli.waitFor((m) => m.t === 'econ_state');
      // A cse major reads for an enrolled course: enrol english-1, then read a lesson book for it (the 20th).
      cli.send({ t: 'econ_enrol', courseId: 'english-1', req: 'c120en01' });
      assert.equal((await cli.waitFor((m) => m.t === 'econ_result' && m.req === 'c120en01')).ok, true);
      cli.send({ t: 'econ_read', kind: 'book.english-1', courseId: 'english-1', req: 'c120rd01' });
      const read = await cli.waitFor((m) => m.t === 'econ_result' && m.req === 'c120rd01');
      assert.deepEqual([read.ok, read.books, read.completed.map((c) => c.courseId)], [true, 20, ['english-1']]);
      assert.ok(env.year.store.stateOf(h.id).coursesCompleted.includes('english-1'));

      // Enrol in brand-new 120-credit course english-5 (ENG 102)
      cli.send({ t: 'econ_enrol', courseId: 'english-5', req: 'enr-eng5' });
      const enrRes = await cli.waitFor((m) => m.t === 'econ_result' && m.req === 'enr-eng5');
      assert.equal(enrRes.ok, true, `expected enrol english-5 ok, got ${JSON.stringify(enrRes)}`);
      const stAfterEnr = await cli.waitFor((m) => m.t === 'econ_state' && m.enrol.some((e) => e.courseId === 'english-5'));
      assert.equal(stAfterEnr.enrol.find((e) => e.courseId === 'english-5').sessionsLeft, 4);

      // Drop english-5 cleanly
      cli.send({ t: 'econ_unenrol', courseId: 'english-5', req: 'drp-eng5' });
      const drpRes = await cli.waitFor((m) => m.t === 'econ_result' && m.req === 'drp-eng5');
      assert.equal(drpRes.ok, true, `expected unenrol english-5 ok, got ${JSON.stringify(drpRes)}`);
      const stAfterDrp = await cli.waitFor((m) => m.t === 'econ_state' && !m.enrol.some((e) => e.courseId === 'english-5'));
      assert.equal(stAfterDrp.enrol.length, 0);
    } finally {
      cli.close();
    }
  } finally {
    try { econ?.close(); } catch {}
    await env.close();
  }
});

test('ECON_BOOK_GATE=1 + CREDITS_120=1: enrolling in later branching sibling (CS 302 / cse-2) starts & counts cse-2 at CSE building', async () => {
  const env = await startTestServer({ credits120: true, noDailyCap: true, classGames: false, cooldownMs: 0, classDurationMs: 0 });
  const econ = attachEcon(env.srv.hub, { ECON_ENABLED: '1', ECON_BOOK_GATE: '1', ECON_MARKET: '0', CREDITS_120: '1' }, { year: env.year, force: true });
  try {
    assert.ok(econ, 'attachEcon attached cleanly with ECON_BOOK_GATE=1');
    const cli = await wsConnect(env.wsUrl);
    try {
      cli.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'BranchEnrolStudent', look: LOOK });
      await cli.waitFor((m) => m.t === 'year_cfg');
      await cli.waitFor((m) => m.t === 'econ_cfg' && m.on === true && m.book === true);
      cli.send({ t: 'year_hello' });
      const ys = await cli.waitFor((m) => m.t === 'year_state');
      const h = env.year.store.guest(createHash('sha256').update(ys.token).digest('hex'));
      // Complete tier-1 CS 135 (cse-1) while undeclared (free before declaring), then declare CSE at Level 5
      env.year.store.grantDeed(h.id, 'q:' + courseById('cse-1').questId, 40, 0);
      for (let s = 1; s <= 4; s++) assert.equal(env.year.store.recordCourseSession(h.id, 'cse-1', 0).ok, true);
      assert.ok(env.year.store.stateOf(h.id).coursesCompleted.includes('cse-1'));
      env.year.store.addFlow(h.id, { xp: totalXpForLevel(5, 0) });
      env.year.store.declareDepartment(h.id, 'cse');

      // Before enrolling, YEAR's default next unlocked CSE course is the earlier sibling cse-5 (CS 202)
      const beforeEnrol = env.year.store.canStartSession(h.id, 'cse', 0);
      assert.equal(beforeEnrol.ok, true);
      assert.equal(beforeEnrol.course.id, 'cse-5');

      cli.send({ t: 'econ_hello' });
      await cli.waitFor((m) => m.t === 'econ_state');

      // Enrol in later sibling cse-2 (CS 302) and grant a CSE Skill Book pass
      cli.send({ t: 'econ_enrol', courseId: 'cse-2', req: 'enr-cse2' });
      const enrRes = await cli.waitFor((m) => m.t === 'econ_result' && m.req === 'enr-cse2');
      assert.equal(enrRes.ok, true, `expected enrol cse-2 ok, got ${JSON.stringify(enrRes)}`);
      await cli.waitFor((m) => m.t === 'econ_state' && m.enrol.some((e) => e.courseId === 'cse-2'));

      // YEAR store must now prefer the ECON-enrolled sibling cse-2 (CS 302), AND ECON needInputs/pity must see it as attendable
      const afterEnrol = env.year.store.canStartSession(h.id, 'cse', 0);
      assert.equal(afterEnrol.ok, true);
      assert.equal(afterEnrol.course.id, 'cse-2');
      const needBeforeBook = econ._internals.needInputs(h.id);
      assert.equal(needBeforeBook.need?.cse, 4);
      assert.equal(needBeforeBook.pity?.cse, 4, 'enrolled branching sibling cse-2 must count in attendable pity');

      // Grant a CSE skill book & read it to earn a pass
      const grant = econ.store.grant(h.id, 'book.cse', 1, { ledgerKind: 'admin', system: true });
      assert.equal(grant.ok, true);
      const bookItem = econ.store.stateOf(h.id).items.find((i) => i.kind === 'book.cse');
      assert.ok(bookItem, 'book.cse granted');
      cli.send({ t: 'econ_use', itemId: bookItem.id, req: 'use-cse-book' });
      const useRes = await cli.waitFor((m) => m.t === 'econ_result' && m.req === 'use-cse-book');
      assert.equal(useRes.ok, true, `expected reading book.cse ok, got ${JSON.stringify(useRes)}`);

      // Walk on foot to CSE building and start a class session via live WS frame
      const cseLoc = env.campus.departments.get('cse');
      await moveOnFootTo(env, cli, cseLoc.box.cx, cseLoc.box.cz);
      const clsDoneP = cli.waitNext((m) => m.t === 'year_class' && m.state === 'completed');
      const econAfterClsP = cli.waitNext((m) => m.t === 'econ_state' && m.enrol.some((e) => e.courseId === 'cse-2' && e.sessionsLeft === 3));
      cli.send({ t: 'year_class_start', deptId: 'cse', gameCapable: false });
      const clsDone = await clsDoneP;
      assert.equal(clsDone.courseId, 'cse-2', 'class session must attend enrolled cse-2 (CS 302), not cse-5');
      assert.equal(clsDone.sessionsDone, 1);
      const econAfterCls = await econAfterClsP;
      assert.equal(econAfterCls.enrol.find((e) => e.courseId === 'cse-2').sessionsLeft, 3);
      assert.equal(env.year.store.stateOf(h.id).courseSessions['cse-5'], undefined, 'cse-5 must remain untouched');

      // Dropping cse-2 restores topological selection (cse-5)
      cli.send({ t: 'econ_unenrol', courseId: 'cse-2', req: 'drp-cse2' });
      const drpRes = await cli.waitFor((m) => m.t === 'econ_result' && m.req === 'drp-cse2');
      assert.equal(drpRes.ok, true);
      const afterDrop = env.year.store.canStartSession(h.id, 'cse', 0);
      assert.equal(afterDrop.ok, true);
      assert.equal(afterDrop.course.id, 'cse-2', 'in-progress cse-2 (1/4) finishes before fresh cse-5 after drop');
    } finally {
      cli.close();
    }
  } finally {
    try { econ?.close(); } catch {}
    await env.close();
  }
});
