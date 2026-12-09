// Server-authoritative class mini-game integration & security tests (wave 3B CLASS).
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { attachYear } from './index.js';
import { createLessonRegistry } from './lessons/index.js';
import { loadYearCampus } from './campus.js';

const yearCampus = loadYearCampus();
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a,
  shoes: 0xebe8e0, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// How long a test waits for something that must happen; only a failing test waits this long. A loaded machine (load 45
// to 90 on 16 cores, many test files at once) delivers frames seconds late, so the old 2.5 s went red with nothing wrong
// (issue #44; server/core/testkit.js WAIT_MS is the same 15 s).
const WAIT_MS = 15_000;
// wait for a condition, not a fixed time ("sleep 25 ms, then the server has it" is a race on a loaded machine)
async function until(fn, what = 'condition', ms = WAIT_MS) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for ${what}`);
    await sleep(10);
  }
}

// Deterministic test lesson covering all 4 reusable game types for geology-1 (4 sessions).
const TEST_LESSONS = {
  'geology-1': [1, 2, 3, 4].map((session) => ({
    courseId: 'geology-1',
    session,
    title: `Mineral Lab Session ${session}`,
    skill: 'Identify rock families, Earth layers, and solution dilutions accurately.',
    brief: 'Earth materials are classified by how they form, and laboratory solutions follow conservation of moles C1V1 = C2V2.',
    source: 'USGS Mineral Resources Program & OpenGeology, An Introduction to Geology',
    steps: [
      {
        type: 'quiz',
        prompt: `Session ${session}: Which mineral sits at Mohs hardness 7 and scratches a steel knife blade?`,
        choices: ['Quartz', 'Calcite', 'Gypsum', 'Talc'],
        answer: 0,
        hint: 'A steel knife blade is around Mohs 5.5, so look above 5.5.',
        explanation: 'Quartz has Mohs hardness 7, harder than glass and steel (~5.5).',
      },
      {
        type: 'sort',
        prompt: 'Classify each sample into its rock family.',
        buckets: [
          { id: 'ig', label: 'Igneous' },
          { id: 'sed', label: 'Sedimentary' },
        ],
        items: [
          { id: 'granite', text: 'Granite', bucket: 'ig' },
          { id: 'basalt', text: 'Basalt', bucket: 'ig' },
          { id: 'sandstone', text: 'Sandstone', bucket: 'sed' },
          { id: 'shale', text: 'Shale', bucket: 'sed' },
        ],
        hint: 'Magma cools into igneous rocks; compacted grains form sedimentary rocks.',
        explanation: 'Granite and basalt crystallize from magma/lava; sandstone and shale are clastic sedimentary rocks.',
      },
      session % 2 === 1
        ? {
            type: 'sim',
            prompt: 'Prepare 500 mL of 0.20 M solution from 1.00 M stock.',
            formula: 'dilution',
            params: { cStock: 1.0, stockUnit: 'M', volUnit: 'mL', maxVol: 600 },
            controls: [
              { id: 'stock', label: 'Stock (1.0 M)', unit: 'mL', min: 0, max: 500, step: 25, initial: 250 },
              { id: 'water', label: 'Water', unit: 'mL', min: 0, max: 500, step: 25, initial: 250 },
            ],
            goalText: 'Total volume 500 mL and final concentration 0.20 M.',
            check: { totalVol: { min: 495, max: 505 }, concentration: { min: 0.19, max: 0.21 } },
            solution: { stock: 100, water: 400 },
            hint: 'Use C1V1 = C2V2: 1.0 * V1 = 0.20 * 500.',
            explanation: '100 mL of 1.0 M stock plus 400 mL of water gives 500 mL at 0.20 M.',
          }
        : {
            type: 'diagram',
            prompt: 'Label the three main layers of Earth.',
            svg: {
              viewBox: '0 0 360 220',
              shapes: [
                { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' },
                { tag: 'circle', cx: 180, cy: 200, r: 160, fill: '#6b4c35' },
                { tag: 'circle', cx: 180, cy: 200, r: 120, fill: '#c4512c' },
                { tag: 'circle', cx: 180, cy: 200, r: 60, fill: '#f5b041' },
              ],
            },
            hotspots: [
              { id: 'crust_secret', x: 180, y: 55, label: 'Crust' },
              { id: 'mantle_secret', x: 180, y: 110, label: 'Mantle' },
              { id: 'core_secret', x: 180, y: 170, label: 'Core' },
            ],
            distractors: ['Atmosphere'],
            hint: 'Move from the thin rocky exterior inward to the dense center.',
            explanation: 'Earth consists of the rocky crust, silicate mantle, and metallic core.',
          },
    ],
  })),
};

async function startTestServer({
  classGames = true,
  classDurationMs = 200,
  minSubmitGapMs = 0,
  challengeTimeoutMs = 60_000,
  clockStart = Date.UTC(2026, 8, 10, 18, 0, 0),
  extraEnv = {},
} = {}) {
  let clock = clockStart;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false,
    huntModule: false,
    ambientModule: false,
    simModule: false,
    now: () => clock,
  });
  const lessonRegistry = createLessonRegistry(TEST_LESSONS);
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1', CLASS_GAMES: classGames ? '1' : '0', ...extraEnv }, {
    force: true,
    dbFile: ':memory:',
    campus: yearCampus,
    now: () => clock,
    classDurationMs,
    classCooldownMs: 0,
    lessonRegistry,
    minSubmitGapMs,
    challengeTimeoutMs,
  });
  return {
    srv,
    hub: srv.hub,
    year,
    url: srv.url,
    now: () => clock,
    advance(ms) { clock += ms; },
    async close() {
      year?.close?.();
      await srv.stop();
    },
  };
}

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    const client = {
      ws,
      id: null,
      inbox,
      send(obj) { ws.send(JSON.stringify(obj)); },
      waitFor(pred, timeoutMs = WAIT_MS) {
        const idx = inbox.findIndex(pred);
        if (idx >= 0) return Promise.resolve(inbox.splice(idx, 1)[0]);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('timeout waiting for ws frame')), timeoutMs);
          waiters.push({ pred, res, timer });
        });
      },
      clearInbox() { inbox.length = 0; },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      if (m.t === 'welcome') client.id = m.id;
      const wi = waiters.findIndex((w) => w.pred(m));
      if (wi >= 0) {
        const [w] = waiters.splice(wi, 1);
        clearTimeout(w.timer);
        w.res(m);
        return;
      }
      inbox.push(m);
    });
    ws.on('open', () => {
      client.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 });
      client.waitFor((m) => m.t === 'welcome').then(() => resolve(client), reject);
    });
    ws.on('error', reject);
  });
}

async function walkToDept(c, env, deptId) {
  const d = yearCampus.departments.get(deptId);
  assert.ok(d, `dept ${deptId} exists`);
  let seq = 1;
  // each step waits until the server holds what was sent (as server/year/year.test.js moveAndWalk does), not 15-25 ms
  const at = (x, z) => { const e = env.hub.entity(c.id); return e && e.ready && Math.hypot(e.pos.x - x, e.pos.z - z) < 0.25; };
  const x0 = d.x - 10;
  c.send({ t: 'tp', to: [x0, d.z] });
  await until(() => { const e = env.hub.entity(c.id); return e?.mv?.tp && Math.hypot(e.mv.tp.x - x0, e.mv.tp.z - d.z) < 0.25; }, 'the teleport intent');
  c.send({ t: 's', p: [x0, 0, d.z, 0, 0, FLAG_GROUNDED], seq: ++seq });
  await until(() => at(x0, d.z), 'the teleported position');
  env.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    env.advance(400);
    c.send({ t: 's', p: [x0 + i * 2, 0, d.z, 0, 3.6, FLAG_GROUNDED], seq: ++seq });
    await until(() => at(x0 + i * 2, d.z), `walk step ${i}`);
    env.hub.tickOnce();
  }
}

test('CLASS_GAMES=0 (default) keeps exact timed class behavior and rejects answer frames', async () => {
  const env = await startTestServer({ classGames: false, classDurationMs: 120 });
  const c = await connectClient(env.url);
  try {
    const cfg = await c.waitFor((m) => m.t === 'year_cfg');
    assert.equal(cfg.on, true);
    assert.equal(cfg.classGames, undefined);
    c.send({ t: 'year_hello' });
    await c.waitFor((m) => m.t === 'year_state');

    await walkToDept(c, env, 'geology');
    c.clearInbox();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const started = await c.waitFor((m) => m.t === 'year_class' && m.state === 'started');
    assert.equal(started.mode, undefined);

    env.advance(500);
    env.hub.tickOnce();
    const done = await c.waitFor((m) => m.t === 'year_class' && m.state === 'completed');
    assert.equal(done.xp, 25);

    const prevRej = env.year.stats.rejected;
    c.send({ t: 'year_class_answer', cid: 'abc', step: 0, answer: 0 });
    await until(() => env.year.stats.rejected > prevRej, 'the answer frame rejected'); // not a fixed 60 ms
    assert.equal(env.year.stats.rejected, prevRej + 1);
  } finally {
    await c.close();
    await env.close();
  }
});

test('CLASS_GAMES=1: sanitized challenge (no answer keys), no timer auto-grant, full authoritative pass + daily cap + 4-day rule', async () => {
  const env = await startTestServer({ classGames: true, classDurationMs: 50, minSubmitGapMs: 0 });
  const c = await connectClient(env.url);
  try {
    const cfg = await c.waitFor((m) => m.t === 'year_cfg');
    assert.equal(cfg.classGames, true);
    assert.deepEqual(cfg.lessonCourses, ['geology-1']);
    c.send({ t: 'year_hello' });
    await c.waitFor((m) => m.t === 'year_state');

    await walkToDept(c, env, 'geology');
    const xpBeforeClass = env.year.holderOf(c.id).totalXp;
    c.clearInbox();
    c.send({ t: 'year_class_start', deptId: 'geology' });

    const ch = await c.waitFor((m) => m.t === 'year_class_challenge');
    assert.equal(ch.courseId, 'geology-1');
    assert.equal(ch.sessionNum, 1);
    assert.equal(ch.lesson.steps.length, 3);

    // Security check: ZERO answer keys, check bounds, solution witnesses, or semantic item/bucket/hotspot IDs leaked!
    const raw = JSON.stringify(ch);
    assert.ok(!raw.includes('"answer"'), 'quiz answer must not be leaked');
    assert.ok(!raw.includes('"bucket"'), 'sort bucket must not be leaked');
    assert.ok(!raw.includes('"check"'), 'sim check bounds must not be leaked');
    assert.ok(!raw.includes('"solution"'), 'sim solution witness must not be leaked');
    assert.ok(!raw.includes('"explanation"'), 'explanation must not be pre-leaked');
    assert.ok(!raw.includes('"granite"'), 'semantic sort item id must not be leaked');
    assert.ok(!raw.includes('"ig"'), 'semantic sort bucket id must not be leaked');

    // Standing at building past classDurationMs NEVER auto-grants session
    env.advance(10_000);
    env.hub.tickOnce();
    assert.equal(env.year.stats.classesCompleted, 0);

    // Step skip attempt rejected
    c.send({ t: 'year_class_answer', cid: ch.cid, step: 2, answer: { stock: 100, water: 400 } });
    const skipErr = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(skipErr.code, 'wrong_step');

    // Step 0 (quiz): submit WRONG choice first, verify hint + heart loss + no explanation leak
    const quizStep = ch.lesson.steps[0];
    const wrongIdx = quizStep.choices.findIndex((txt) => txt !== 'Quartz');
    const rightIdx = quizStep.choices.indexOf('Quartz');
    assert.ok(rightIdx >= 0 && wrongIdx >= 0);

    c.send({ t: 'year_class_answer', cid: ch.cid, step: 0, answer: wrongIdx });
    const fbWrong = await c.waitFor((m) => m.t === 'year_class_feedback');
    assert.equal(fbWrong.correct, false);
    assert.equal(fbWrong.wrongAttempts, 1);
    assert.equal(fbWrong.explanation, null);
    assert.ok(fbWrong.hint.length > 10);

    // Step 0 correct
    c.send({ t: 'year_class_answer', cid: ch.cid, step: 0, answer: rightIdx });
    const fb0 = await c.waitFor((m) => m.t === 'year_class_feedback');
    assert.equal(fb0.correct, true);
    assert.equal(fb0.completed, false);
    assert.ok(fb0.explanation.includes('Mohs hardness 7'));

    // Step 1 (sort): resolve opaque client IDs by visible text/label, submit one misplaced item -> returns opaque wrongIds
    const sortStep = ch.lesson.steps[1];
    const igBid = sortStep.buckets.find((b) => b.label === 'Igneous').id;
    const sedBid = sortStep.buckets.find((b) => b.label === 'Sedimentary').id;
    const cidByText = Object.fromEntries(sortStep.items.map((it) => [it.text, it.id]));
    c.send({
      t: 'year_class_answer',
      cid: ch.cid,
      step: 1,
      answer: {
        [cidByText.Granite]: igBid,
        [cidByText.Basalt]: sedBid,
        [cidByText.Sandstone]: sedBid,
        [cidByText.Shale]: sedBid,
      },
    });
    const fb1Wrong = await c.waitFor((m) => m.t === 'year_class_feedback');
    assert.equal(fb1Wrong.correct, false);
    assert.deepEqual(fb1Wrong.wrongIds, [cidByText.Basalt]);
    assert.equal(fb1Wrong.wrongAttempts, 2);

    // Step 1 correct
    c.send({
      t: 'year_class_answer',
      cid: ch.cid,
      step: 1,
      answer: {
        [cidByText.Granite]: igBid,
        [cidByText.Basalt]: igBid,
        [cidByText.Sandstone]: sedBid,
        [cidByText.Shale]: sedBid,
      },
    });
    const fb1 = await c.waitFor((m) => m.t === 'year_class_feedback');
    assert.equal(fb1.correct, true);

    // Step 2 (sim): forged off-grid value, non-numeric coercion, and extra keys rejected without burning heart
    env.advance(2_000);
    c.send({ t: 'year_class_answer', cid: ch.cid, step: 2, answer: { stock: 101.5, water: 398.5 } });
    const gridErr = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(gridErr.code, 'invalid_answer');
    c.send({ t: 'year_class_answer', cid: ch.cid, step: 2, answer: { stock: null, water: '' } });
    const typeErr = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(typeErr.code, 'invalid_answer');
    c.send({ t: 'year_class_answer', cid: ch.cid, step: 2, answer: { stock: 100, water: 400, extra: 1 } });
    const extraErr = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(extraErr.code, 'invalid_answer');

    // Step 2 correct -> grants session!
    env.advance(2_000);
    c.send({ t: 'year_class_answer', cid: ch.cid, step: 2, answer: { stock: 100, water: 400 } });
    const fb2 = await c.waitFor((m) => m.t === 'year_class_feedback');
    assert.equal(fb2.correct, true);
    assert.equal(fb2.completed, true);
    assert.equal(fb2.sessionGranted, true);
    assert.equal(fb2.xp, 25);
    assert.equal(fb2.sessionsDone, 1);

    const stateAfter = await c.waitFor((m) => m.t === 'year_state' && m.reason === 'class');
    assert.equal(stateAfter.totalXp, xpBeforeClass + 25);
    assert.equal(stateAfter.credits, 0);
    assert.equal(stateAfter.courseSessions['geology-1'].count, 1);
    assert.equal(stateAfter.todaySessions, 1);

    // Same-day repeat blocked by 4-separate-days rule
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const dayErr = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(dayErr.code, 'course_done_today');

    // Advance 1 Reno day -> Session 2 (with diagram step) unlocked!
    env.advance(86_400_000);
    env.hub.tickOnce();
    c.clearInbox();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const ch2 = await c.waitFor((m) => m.t === 'year_class_challenge');
    assert.equal(ch2.sessionNum, 2);
    assert.equal(ch2.lesson.steps[2].type, 'diagram');
    assert.equal(ch2.lesson.steps[2].hotspots[0].label, undefined);
    const raw2 = JSON.stringify(ch2);
    assert.ok(!raw2.includes('crust_secret'), 'semantic diagram hotspot id must not be leaked');
    assert.ok(!raw2.includes('mantle_secret'), 'semantic diagram hotspot id must not be leaked');
    assert.ok(!raw2.includes('core_secret'), 'semantic diagram hotspot id must not be leaked');

    const r2 = ch2.lesson.steps[0].choices.indexOf('Quartz');
    c.send({ t: 'year_class_answer', cid: ch2.cid, step: 0, answer: r2 });
    await c.waitFor((m) => m.t === 'year_class_feedback' && m.correct);

    const s2Sort = ch2.lesson.steps[1];
    const igBid2 = s2Sort.buckets.find((b) => b.label === 'Igneous').id;
    const sedBid2 = s2Sort.buckets.find((b) => b.label === 'Sedimentary').id;
    const cidByText2 = Object.fromEntries(s2Sort.items.map((it) => [it.text, it.id]));
    c.send({
      t: 'year_class_answer',
      cid: ch2.cid,
      step: 1,
      answer: {
        [cidByText2.Granite]: igBid2,
        [cidByText2.Basalt]: igBid2,
        [cidByText2.Sandstone]: sedBid2,
        [cidByText2.Shale]: sedBid2,
      },
    });
    await c.waitFor((m) => m.t === 'year_class_feedback' && m.correct);

    const diagStep = ch2.lesson.steps[2];
    const diagAns = {};
    for (const hs of diagStep.hotspots) {
      if (hs.y === 55) diagAns[hs.id] = 'Crust';
      else if (hs.y === 110) diagAns[hs.id] = 'Mantle';
      else if (hs.y === 170) diagAns[hs.id] = 'Core';
    }
    c.send({ t: 'year_class_answer', cid: ch2.cid, step: 2, answer: diagAns });
    const fbS2 = await c.waitFor((m) => m.t === 'year_class_feedback' && m.completed);
    assert.equal(fbS2.sessionGranted, true);
    assert.equal(fbS2.sessionsDone, 2);
  } finally {
    await c.close();
    await env.close();
  }
});

test('CLASS_GAMES=1: 3 misses fails attempt without using daily slot; rate-guard, two-tab isolation, cancel, and timeout enforced', async () => {
  const env = await startTestServer({ classGames: true, minSubmitGapMs: 500, challengeTimeoutMs: 5_000 });
  const c1 = await connectClient(env.url);
  const c2 = await connectClient(env.url);
  try {
    await c1.waitFor((m) => m.t === 'year_cfg');
    await c2.waitFor((m) => m.t === 'year_cfg');

    c1.send({ t: 'year_hello' });
    const st1 = await c1.waitFor((m) => m.t === 'year_state' && typeof m.token === 'string');
    c2.send({ t: 'year_hello', token: st1.token });
    await c2.waitFor((m) => m.t === 'year_state');

    await walkToDept(c1, env, 'geology');
    c1.clearInbox();
    c2.clearInbox();

    c1.send({ t: 'year_class_start', deptId: 'geology' });
    const ch = await c1.waitFor((m) => m.t === 'year_class_challenge');

    // Sibling tab cannot submit answer for tab 1's challenge
    c2.send({ t: 'year_class_answer', cid: ch.cid, step: 0, answer: 0 });
    const tabErr = await c2.waitFor((m) => m.t === 'year_err');
    assert.equal(tabErr.code, 'wrong_tab');

    // Rapid-fire submit blocked by minSubmitGapMs
    const wrongIdx = ch.lesson.steps[0].choices.findIndex((txt) => txt !== 'Quartz');
    c1.send({ t: 'year_class_answer', cid: ch.cid, step: 0, answer: wrongIdx });
    const miss1 = await c1.waitFor((m) => m.t === 'year_class_feedback');
    assert.equal(miss1.wrongAttempts, 1);

    c1.send({ t: 'year_class_answer', cid: ch.cid, step: 0, answer: wrongIdx });
    const fastErr = await c1.waitFor((m) => m.t === 'year_err');
    assert.equal(fastErr.code, 'too_fast');

    // Two more spaced wrong attempts end the try with full explanation and 0 daily sessions burned
    env.advance(600);
    c1.send({ t: 'year_class_answer', cid: ch.cid, step: 0, answer: wrongIdx });
    const miss2 = await c1.waitFor((m) => m.t === 'year_class_feedback');
    assert.equal(miss2.wrongAttempts, 2);

    env.advance(600);
    c1.send({ t: 'year_class_answer', cid: ch.cid, step: 0, answer: wrongIdx });
    const miss3 = await c1.waitFor((m) => m.t === 'year_class_feedback');
    assert.equal(miss3.failed, true);
    assert.equal(miss3.sessionGranted, false);
    assert.ok(miss3.explanation.includes('Quartz'));

    // Player can immediately retry (daily slot was NOT burned) and cancel cleanly
    c1.clearInbox();
    c1.send({ t: 'year_class_start', deptId: 'geology' });
    const retryCh = await c1.waitFor((m) => m.t === 'year_class_challenge');
    assert.notEqual(retryCh.cid, ch.cid);
    c1.send({ t: 'year_class_cancel', cid: retryCh.cid });
    const cancelled = await c1.waitFor((m) => m.t === 'year_class' && m.state === 'cancelled');
    assert.equal(cancelled.reason, 'player_left');

    // Timeout cancels challenge without granting session
    c1.clearInbox();
    c1.send({ t: 'year_class_start', deptId: 'geology' });
    await c1.waitFor((m) => m.t === 'year_class_challenge');
    env.advance(6_000);
    env.hub.tickOnce();
    const timedOut = await c1.waitFor((m) => m.t === 'year_class' && m.state === 'cancelled');
    assert.equal(timedOut.reason, 'timed_out');
    assert.equal(env.year.stats.classesCompleted, 0);

    // Pending teleport before answer cancels as left_building and NEVER grades or grants session
    env.advance(2_000);
    c1.clearInbox();
    c1.send({ t: 'year_class_start', deptId: 'geology' });
    const tpCh = await c1.waitFor((m) => m.t === 'year_class_challenge');
    const tpAnsIdx = tpCh.lesson.steps[0].choices.indexOf('Quartz');
    c1.send({ t: 'tp', to: [0, 0] });
    c1.send({ t: 'year_class_answer', cid: tpCh.cid, step: 0, answer: tpAnsIdx });
    const tpCancelled = await c1.waitFor((m) => m.t === 'year_class' && m.state === 'cancelled');
    assert.equal(tpCancelled.reason, 'left_building');
    assert.equal(env.year.stats.classesCompleted, 0);
  } finally {
    await c1.close();
    await c2.close();
    await env.close();
  }
});

test('CLASS_GAMES=1 honors #334 mandatory Level-5 declare gate, undeclared 360 XP cap, and STUDENT_GATE=1 visitor refusal/cancel', async () => {
  const env = await startTestServer({ classGames: true, minSubmitGapMs: 0, extraEnv: { STUDENT_GATE: '1' } });
  const students = new Set();
  const hooks = [];
  env.hub.auth = {
    gate: true,
    isStudent: (c) => students.has(c?.id),
    canStudy: (c) => students.has(c?.id),
    onChange(fn) {
      hooks.push(fn);
      return () => { const i = hooks.indexOf(fn); if (i >= 0) hooks.splice(i, 1); };
    },
  };
  const setStudent = (id, on) => {
    if (on) students.add(id); else students.delete(id);
    const conn = env.hub.conns.get(id);
    for (const fn of [...hooks]) fn(conn, { student: on });
  };
  const c = await connectClient(env.url);
  try {
    await c.waitFor((m) => m.t === 'year_cfg' && m.classGames === true);
    c.send({ t: 'year_hello' });
    const st0 = await c.waitFor((m) => m.t === 'year_state');
    assert.equal(st0.canStudy, false);
    await walkToDept(c, env, 'geology');

    // 1. Visitor cannot start a class mini-game under STUDENT_GATE=1
    c.clearInbox();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const vErr = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(vErr.code, 'visitor');
    assert.equal(c.inbox.some((m) => m.t === 'year_class_challenge'), false);

    // 2. Promote to student -> starts mini-game; losing student status mid-game cancels with reason 'visitor' and blocks answers
    setStudent(c.id, true);
    const stStudent = await c.waitFor((m) => m.t === 'year_state' && m.canStudy === true);
    assert.equal(stStudent.canStudy, true);
    c.clearInbox();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const ch1 = await c.waitFor((m) => m.t === 'year_class_challenge');

    setStudent(c.id, false);
    const vCancel = await c.waitFor((m) => m.t === 'year_class' && m.state === 'cancelled');
    assert.equal(vCancel.mode, 'game');
    assert.equal(vCancel.reason, 'visitor');
    c.clearInbox();
    c.send({ t: 'year_class_answer', cid: ch1.cid, step: 0, answer: 0 });
    const afterLoss = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(afterLoss.code, 'no_active_challenge');
    assert.equal(env.year.stats.classesCompleted, 0);

    // 3. Re-promote to student at 350 XP (Lv 4, Undeclared): passing mini-game caps XP at exact 360 (Lv 5) & sets needsDeclaration
    setStudent(c.id, true);
    await c.waitFor((m) => m.t === 'year_state' && m.canStudy === true);
    const holderId = env.year.store.db.prepare('SELECT id FROM holders LIMIT 1').get().id;
    env.year.store.db.prepare('UPDATE holders SET total_xp = 350 WHERE id = ?').run(holderId);
    c.clearInbox();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const ch2 = await c.waitFor((m) => m.t === 'year_class_challenge');
    // Solve all 3 steps of TEST_LESSONS geology-1 session 1 (quiz -> sort -> sim)
    const qIdx = ch2.lesson.steps[0].choices.indexOf('Quartz');
    c.send({ t: 'year_class_answer', cid: ch2.cid, step: 0, answer: qIdx });
    await c.waitFor((m) => m.t === 'year_class_feedback' && m.step === 0 && m.correct === true);
    const sortStep = ch2.lesson.steps[1];
    const igB = sortStep.buckets.find((b) => b.label === 'Igneous').id;
    const sedB = sortStep.buckets.find((b) => b.label === 'Sedimentary').id;
    const sortAns = {};
    for (const it of sortStep.items) sortAns[it.id] = (it.text === 'Granite' || it.text === 'Basalt') ? igB : sedB;
    c.send({ t: 'year_class_answer', cid: ch2.cid, step: 1, answer: sortAns });
    await c.waitFor((m) => m.t === 'year_class_feedback' && m.step === 1 && m.correct === true);
    c.send({ t: 'year_class_answer', cid: ch2.cid, step: 2, answer: { stock: 100, water: 400 } });
    const fbDone = await c.waitFor((m) => m.t === 'year_class_feedback' && m.step === 2 && m.completed === true);
    assert.equal(fbDone.sessionGranted, true);
    assert.equal(fbDone.xp, 10, 'Lv-4 -> Lv-5 undeclared crossing caps session XP at exact 360');
    const stLv5 = await c.waitFor((m) => m.t === 'year_state' && m.needsDeclaration === true);
    assert.equal(stLv5.totalXp, 360);
    assert.equal(stLv5.level, 5);
    assert.equal(stLv5.needsDeclaration, true);

    // 4. Now at Lv 5 Undeclared on next day: year_class_start is refused with must_declare_major (no challenge issued!)
    env.advance(86_400_000);
    c.clearInbox();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const decErr = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(decErr.code, 'must_declare_major');
    assert.equal(c.inbox.some((m) => m.t === 'year_class_challenge'), false);

    // 5. Declaring a major lifts the gate and allows starting Session 2 mini-game immediately
    c.clearInbox();
    c.send({ t: 'year_declare', deptId: 'geology' });
    await c.waitFor((m) => m.t === 'year_declared' && m.deptId === 'geology');
    await c.waitFor((m) => m.t === 'year_state' && m.needsDeclaration === false);
    c.clearInbox();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const chNext = await c.waitFor((m) => m.t === 'year_class_challenge');
    assert.equal(chNext.sessionNum, 2);
  } finally {
    await c.close();
    await env.close();
  }
});
