// Server-authoritative integration, migration, and anti-abuse tests for ACADEMICS 2 PR 2 (NO_DAILY_CAP=1, off by default).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import {
  CLASS_COOLDOWN_MS, MAX_DAILY_SESSIONS, NO_DAILY_CAP_COOLDOWN_MS, SESSIONS_PER_COURSE,
  renoDayKey, totalXpForLevel,
} from '../../shared/academics.js';
import { attachYear, isNoDailyCapEnabled } from './index.js';
import { MAX_UNDECLARED_XP, openYearStore } from './store.js';
import { createLessonRegistry } from './lessons/index.js';
import { loadYearCampus } from './campus.js';

const yearCampus = loadYearCampus();
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a,
  shoes: 0xebe8e0, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeLessonsFor(courseIds) {
  const map = {};
  for (const cid of courseIds) {
    map[cid] = [1, 2, 3, 4].map((session) => ({
      courseId: cid,
      session,
      title: `${cid} Session ${session}`,
      skill: 'Practice course concepts.',
      brief: 'Short verified concept brief for test session.',
      source: 'OpenStax',
      steps: [
        {
          type: 'quiz',
          prompt: `Q1 for ${cid} s${session}`,
          choices: ['RightA', 'WrongB', 'WrongC', 'WrongD'],
          answer: 0,
          hint: 'Pick RightA.',
          explanation: 'RightA is correct.',
        },
        {
          type: 'quiz',
          prompt: `Q2 for ${cid} s${session}`,
          choices: ['RightB', 'WrongX', 'WrongY', 'WrongZ'],
          answer: 0,
          hint: 'Pick RightB.',
          explanation: 'RightB is correct.',
        },
        {
          type: 'quiz',
          prompt: `Q3 for ${cid} s${session}`,
          choices: ['RightC', 'Wrong1', 'Wrong2', 'Wrong3'],
          answer: 0,
          hint: 'Pick RightC.',
          explanation: 'RightC is correct.',
        },
      ],
    }));
  }
  return createLessonRegistry(map);
}

async function startServer({
  noDailyCap = true,
  classGames = true,
  advisor = false,
  classCooldownMs = undefined,
  minSubmitGapMs = 600,
  challengeTimeoutMs = 60_000,
  clockStart = Date.UTC(2026, 8, 15, 18, 0, 0),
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
  const env = {
    YEAR_ENABLED: '1',
    NO_DAILY_CAP: noDailyCap ? '1' : '0',
    CLASS_GAMES: classGames ? '1' : '0',
    ADVISOR_ENABLED: advisor ? '1' : '0',
  };
  const lessonRegistry = makeLessonsFor(['geology-1', 'geology-2', 'cse-1']);
  const opts = {
    force: true,
    dbFile: ':memory:',
    campus: yearCampus,
    now: () => clock,
    classDurationMs: 200,
    lessonRegistry,
    minSubmitGapMs,
    challengeTimeoutMs,
  };
  if (classCooldownMs !== undefined) opts.classCooldownMs = classCooldownMs;
  const year = attachYear(srv.hub, env, opts);
  return {
    srv,
    year,
    url: srv.url,
    now: () => clock,
    advance: (ms) => { clock += ms; },
    async close() {
      year.close();
      await srv.stop();
    },
  };
}

function connect(url, name = 'Tester') {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    let lastState = null;
    let id = null;
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const m = JSON.parse(raw.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') id = m.id;
      if (m.t === 'year_state') lastState = m;
    });
    ws.on('error', reject);
    ws.on('open', async () => {
      ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, look: LOOK }));
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (id != null && inbox.some((m) => m.t === 'year_cfg')) {
          return resolve({
            ws,
            id,
            inbox,
            get lastState() { return lastState; },
            send: (o) => ws.send(JSON.stringify(o)),
            find: (fn) => inbox.find(fn),
            clear: () => { inbox.length = 0; },
            async waitFor(fn, ms = 5000, label = 'msg') {
              const t0 = Date.now();
              while (Date.now() - t0 < ms) {
                const hit = fn();
                if (hit) return hit;
                await sleep(10);
              }
              throw new Error(`timeout waiting for ${label}`);
            },
            close: () => new Promise((r) => { ws.once('close', r); ws.close(); }),
          });
        }
        await sleep(10);
      }
      reject(new Error('timeout waiting for welcome+year_cfg'));
    });
  });
}

let posSeq = 1;
async function teleportAndWalkTo(ctx, c, targetX, targetZ) {
  const sx = targetX - 10;
  const sz = targetZ;
  c.send({ t: 'tp', to: [sx, sz] });
  await sleep(15);
  c.send({ t: 's', p: [sx, 0, sz, 0, 0, FLAG_GROUNDED], seq: ++posSeq });
  await c.waitFor(() => {
    const conn = ctx.srv.hub.conns.get(c.id);
    return conn && Math.hypot(conn.pos.x - sx, conn.pos.z - sz) < 0.5;
  }, 5000, 'tp landed');
  ctx.srv.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    const x = sx + (targetX - sx) * (i / 5);
    const z = sz + (targetZ - sz) * (i / 5);
    c.send({ t: 's', p: [x, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++posSeq });
    await sleep(15);
    ctx.srv.hub.tickOnce();
  }
  await c.waitFor(() => {
    const conn = ctx.srv.hub.conns.get(c.id);
    return conn && Math.hypot(conn.pos.x - targetX, conn.pos.z - targetZ) < 0.5;
  }, 5000, 'walked to target');
}

async function passQuizLesson(ctx, c, deptId) {
  c.clear();
  c.send({ t: 'year_class_start', deptId });
  const ch = await c.waitFor(() => c.find((m) => m.t === 'year_class_challenge'), 5000, 'challenge');
  const expectedTexts = ['RightA', 'RightB', 'RightC'];
  let lastFb = null;
  for (let i = 0; i < 3; i++) {
    ctx.advance(1000);
    const step = ch.lesson.steps[i];
    const idx = step.choices.indexOf(expectedTexts[i]);
    assert.ok(idx >= 0, `expected choice present for step ${i}`);
    c.send({ t: 'year_class_answer', cid: ch.cid, step: i, answer: idx });
    lastFb = await c.waitFor(
      () => c.find((m) => m.t === 'year_class_feedback' && m.cid === ch.cid && m.step === i),
      5000,
      `feedback step ${i}`,
    );
    assert.equal(lastFb.correct, true);
  }
  assert.equal(lastFb.completed, true);
  assert.equal(lastFb.sessionGranted, true);
  const doneState = await c.waitFor(
    () => c.find((m) => m.t === 'year_state' && m.reason === 'class'),
    5000,
    'post-class year_state',
  );
  return { ch, fb: lastFb, state: doneState };
}

test('SQLite v2 -> v3 migration preserves existing rows; switch OFF keeps legacy daily caps while switch ON unlocks same-day multi-sessions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unr-nocap-mig-'));
  const dbPath = join(dir, 'year.sqlite');
  const day1 = Date.UTC(2026, 8, 15, 19, 0, 0);
  const dayKey = renoDayKey(day1);
  try {
    // 1. Seed a genuine v2 database on disk with PRIMARY KEY (holder, course_id, day_key)
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE holders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('account', 'guest')),
        pid TEXT UNIQUE,
        token_hash TEXT UNIQUE,
        department TEXT,
        total_xp INTEGER NOT NULL DEFAULT 0,
        credits INTEGER NOT NULL DEFAULT 0,
        metres REAL NOT NULL DEFAULT 0,
        minutes INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        merged_into INTEGER,
        merged_at INTEGER,
        CHECK (
          (kind = 'account' AND pid IS NOT NULL AND token_hash IS NULL) OR
          (kind = 'guest' AND pid IS NULL AND token_hash IS NOT NULL)
        )
      );
      CREATE TABLE deeds (
        holder INTEGER NOT NULL,
        deed_key TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        credits INTEGER NOT NULL DEFAULT 0,
        at INTEGER NOT NULL,
        PRIMARY KEY (holder, deed_key)
      );
      CREATE TABLE classes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        holder INTEGER NOT NULL,
        dept_id TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        credits INTEGER NOT NULL DEFAULT 0,
        at INTEGER NOT NULL
      );
      CREATE TABLE course_sessions (
        holder INTEGER NOT NULL,
        course_id TEXT NOT NULL,
        dept_id TEXT NOT NULL,
        day_key TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        at INTEGER NOT NULL,
        PRIMARY KEY (holder, course_id, day_key)
      );
      CREATE INDEX course_sessions_day ON course_sessions(holder, day_key);
      CREATE INDEX course_sessions_at ON course_sessions(holder, at);
      CREATE TABLE course_completions (
        holder INTEGER NOT NULL,
        course_id TEXT NOT NULL,
        dept_id TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        credits INTEGER NOT NULL DEFAULT 0,
        at INTEGER NOT NULL,
        PRIMARY KEY (holder, course_id)
      );
      PRAGMA user_version = 2;
    `);
    raw.prepare("INSERT INTO holders (kind, pid, department, total_xp, credits, created, last_seen) VALUES ('account', 'p-v2', 'cse', 500, 0, ?, ?)")
      .run(day1, day1);
    raw.prepare('INSERT INTO course_sessions (holder, course_id, dept_id, day_key, xp, at) VALUES (1, ?, ?, ?, 25, ?)')
      .run('cse-1', 'cse', dayKey, day1);
    raw.close();

    // 2. Open with NO_DAILY_CAP OFF (default): upgrades cleanly to v3, preserves row, STILL enforces daily caps!
    let t = day1 + 120_000;
    const storeOff = openYearStore({ file: dbPath, now: () => t, noDailyCap: false });
    assert.equal(Number(storeOff.db.prepare('PRAGMA user_version').get().user_version), 3);
    const stOff = storeOff.stateOf(1);
    assert.equal(stOff.courseSessions['cse-1'].count, 1);
    assert.equal(stOff.todaySessions, 1);
    assert.equal(stOff.maxDailySessions, MAX_DAILY_SESSIONS);
    assert.equal(stOff.noDailyCap, false);

    // Same course on same day still refused with course_done_today when OFF
    assert.equal(storeOff.canStartSession(1, 'cse', 0, t).code, 'course_done_today');
    assert.equal(storeOff.recordCourseSession(1, 'cse-1', 0, t).code, 'course_done_today');

    // Second session on different course hits MAX_DAILY_SESSIONS = 2; third refused with daily_session_limit
    const rMath = storeOff.recordCourseSession(1, 'math-1', 0, t);
    assert.equal(rMath.ok, true);
    assert.equal(storeOff.canStartSession(1, 'geology', 0, t + 1000).code, 'daily_session_limit');

    // Guest-to-account merge with NO_DAILY_CAP OFF STILL enforces 1/course/day & 2/day!
    const g = storeOff.createGuest('guest-off-same-day');
    storeOff.recordCourseSession(g.id, 'cse-1', 0, day1 + 1000);
    storeOff.recordCourseSession(g.id, 'english-1', 0, day1 + 2000);
    storeOff.mergeGuestToAccount(g.id, 1, t + 5000);
    assert.equal(storeOff.stateOf(1).todaySessions, MAX_DAILY_SESSIONS, 'merge with NO_DAILY_CAP off keeps daily cap');
    assert.equal(storeOff.stateOf(1).courseSessions['cse-1'].count, 1, 'merge with NO_DAILY_CAP off keeps 1/course/day');
    storeOff.close();

    // 3. Re-open same upgraded DB with NO_DAILY_CAP ON -> sessions 2, 3, 4 of cse-1 succeed on the SAME Reno day!
    const storeOn = openYearStore({ file: dbPath, now: () => t, noDailyCap: true });
    assert.equal(storeOn.noDailyCap, true);
    assert.equal(storeOn.stateOf(1).maxDailySessions, null);
    assert.equal(storeOn.stateOf(1).noDailyCap, true);

    storeOn.grantDeed(1, 'q:advising', 40, 0, t);
    for (let s = 2; s <= SESSIONS_PER_COURSE; s++) {
      t += NO_DAILY_CAP_COOLDOWN_MS;
      const chk = storeOn.canStartSession(1, 'cse', NO_DAILY_CAP_COOLDOWN_MS, t);
      assert.equal(chk.ok, true, `session ${s} unlocked same day`);
      const rec = storeOn.recordCourseSession(1, 'cse-1', NO_DAILY_CAP_COOLDOWN_MS, t);
      assert.equal(rec.ok, true);
      assert.ok(Number.isInteger(rec.sessionId) && rec.sessionId > 0);
      assert.equal(rec.sessionsDone, s);
      if (s === SESSIONS_PER_COURSE) {
        assert.equal(rec.completedCourses.length, 1);
        assert.equal(rec.completedCourses[0].courseId, 'cse-1');
        assert.equal(rec.completedCourses[0].credits, 3);
      }
    }
    const finalState = storeOn.stateOf(1);
    assert.equal(finalState.todaySessions, 5); // 1 cse-1 + 1 math-1 + 3 more cse-1 all on same day!
    assert.equal(finalState.coursesCompleted.includes('cse-1'), true);
    assert.equal(finalState.credits, 3);
    storeOn.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('NO_DAILY_CAP=0 (default) keeps year_cfg, year_state, 60s cooldown, and daily caps identical', async () => {
  assert.equal(isNoDailyCapEnabled({}), false);
  assert.equal(isNoDailyCapEnabled({ NO_DAILY_CAP: '0' }), false);
  assert.equal(isNoDailyCapEnabled({ NO_DAILY_CAP: '1' }), true);

  const ctx = await startServer({ noDailyCap: false, classGames: false });
  try {
    assert.equal(ctx.year.noDailyCapOn, false);
    assert.equal(ctx.year.classCooldownMs, CLASS_COOLDOWN_MS);
    const c = await connect(ctx.url, 'LegacyPlayer');
    const cfg = c.find((m) => m.t === 'year_cfg');
    assert.equal(cfg.noDailyCap, undefined);
    assert.equal(cfg.classCooldownMs, CLASS_COOLDOWN_MS);

    c.send({ t: 'year_hello' });
    const st = await c.waitFor(() => c.find((m) => m.t === 'year_state'), 5000, 'year_state');
    assert.equal(st.maxDailySessions, MAX_DAILY_SESSIONS);
    assert.equal(st.noDailyCap, undefined);
    assert.equal(st.cooldownLeftMs, undefined);
    await c.close();
  } finally {
    await ctx.close();
  }
});

test('NO_DAILY_CAP=1 + CLASS_GAMES=1: finish 2 full courses (8 sessions) on one Reno day while preserving cooldown, rate-guard, timeout, and on-foot presence', async () => {
  const ctx = await startServer({
    noDailyCap: true,
    classGames: true,
    minSubmitGapMs: 600,
    challengeTimeoutMs: 12_000,
  });
  try {
    assert.equal(ctx.year.noDailyCapOn, true);
    assert.equal(ctx.year.classCooldownMs, NO_DAILY_CAP_COOLDOWN_MS);

    const c = await connect(ctx.url, 'MarathonWolf');
    const cfg = c.find((m) => m.t === 'year_cfg');
    assert.equal(cfg.noDailyCap, true);
    assert.equal(cfg.classCooldownMs, NO_DAILY_CAP_COOLDOWN_MS);

    c.send({ t: 'year_hello' });
    const helloSt = await c.waitFor(() => c.find((m) => m.t === 'year_state'), 5000, 'hello year_state');
    assert.equal(helloSt.noDailyCap, true);
    assert.equal(helloSt.maxDailySessions, null);
    assert.equal(helloSt.cooldownLeftMs, 0);

    // Seed Lv 5 & declared major (geology) + linked fieldwork quests for geology-1 (keck) and geology-2 (library)
    const holderId = ctx.year.holderOf(c.id).holderId;
    ctx.year.store.addFlow(holderId, { xp: totalXpForLevel(5, 0), at: ctx.now() });
    ctx.year.store.declareDepartment(holderId, 'geology', 5, ctx.now());
    ctx.year.store.grantDeed(holderId, 'q:keck', 80, 0, ctx.now());
    ctx.year.store.grantDeed(holderId, 'q:library', 60, 0, ctx.now());

    const geoDept = yearCampus.departments.get('geology');
    await teleportAndWalkTo(ctx, c, geoDept.x, geoDept.z);

    // Anti-abuse check 1: per-step rate guard (< 600 ms -> too_fast) still enforced
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const ch1 = await c.waitFor(() => c.find((m) => m.t === 'year_class_challenge'), 5000, 'ch1');
    const q1Idx = ch1.lesson.steps[0].choices.indexOf('RightA');
    c.send({ t: 'year_class_answer', cid: ch1.cid, step: 0, answer: q1Idx });
    await c.waitFor(() => c.find((m) => m.t === 'year_class_feedback' && m.step === 0), 5000, 'fb0');
    ctx.advance(200); // too fast (< 600 ms)!
    const q2Idx = ch1.lesson.steps[1].choices.indexOf('RightB');
    c.send({ t: 'year_class_answer', cid: ch1.cid, step: 1, answer: q2Idx });
    const fastErr = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'too_fast'), 5000, 'too_fast');
    assert.ok(fastErr.retryMs > 0);

    // Anti-abuse check 2: challenge timeout still enforced (expires after 12s)
    ctx.advance(13_000);
    c.send({ t: 'year_class_answer', cid: ch1.cid, step: 1, answer: q2Idx });
    await c.waitFor(() => c.find((m) => m.t === 'year_class' && m.state === 'cancelled' && m.reason === 'timed_out'), 5000, 'timed_out');

    const startDayKey = renoDayKey(ctx.now());

    // Complete Session 1/4 of geology-1
    const s1 = await passQuizLesson(ctx, c, 'geology');
    assert.equal(s1.fb.sessionsDone, 1);
    assert.equal(s1.state.todaySessions, 1);
    assert.ok(s1.state.cooldownLeftMs > 0 && s1.state.cooldownLeftMs <= NO_DAILY_CAP_COOLDOWN_MS);

    // Anti-abuse check 3: short 10s between-session cooldown is enforced!
    c.clear();
    ctx.advance(2_000);
    c.send({ t: 'year_class_start', deptId: 'geology' });
    const cdErr = await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'cooldown'), 5000, 'cooldown');
    assert.ok(cdErr.retryMs > 0 && cdErr.retryMs <= NO_DAILY_CAP_COOLDOWN_MS);

    // Advance remaining 8s (STILL the exact same Reno calendar day!) -> Sessions 2, 3, 4 complete geology-1!
    for (let s = 2; s <= 4; s++) {
      ctx.advance(NO_DAILY_CAP_COOLDOWN_MS);
      const res = await passQuizLesson(ctx, c, 'geology');
      assert.equal(res.fb.sessionsDone, s);
      if (s === 4) {
        assert.equal(res.fb.completedCourses.length, 1);
        assert.equal(res.fb.completedCourses[0].courseId, 'geology-1');
        assert.equal(res.state.credits, 3);
      }
    }

    // Anti-abuse check 4: teleporting away without walking 8 m still blocked even with NO_DAILY_CAP=1
    ctx.advance(NO_DAILY_CAP_COOLDOWN_MS);
    c.clear();
    c.send({ t: 'tp', to: [geoDept.x, geoDept.z] });
    await sleep(20);
    c.send({ t: 's', p: [geoDept.x, 0, geoDept.z, 0, 0, FLAG_GROUNDED], seq: ++posSeq });
    await sleep(25);
    ctx.srv.hub.tickOnce();
    c.send({ t: 'year_class_start', deptId: 'geology' });
    await c.waitFor(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_building'), 5000, 'must_walk_to_building');

    // Walk back legitimately and complete ALL 4 sessions of geology-2 on the EXACT SAME Reno day!
    await teleportAndWalkTo(ctx, c, geoDept.x, geoDept.z);
    for (let s = 1; s <= 4; s++) {
      ctx.advance(NO_DAILY_CAP_COOLDOWN_MS);
      const res = await passQuizLesson(ctx, c, 'geology');
      assert.equal(res.fb.sessionsDone, s);
      if (s === 4) {
        assert.equal(res.fb.completedCourses.length, 1);
        assert.equal(res.fb.completedCourses[0].courseId, 'geology-2');
      }
    }

    // Verify all 8 sessions & 2 courses (+6 cr) completed on the SAME Reno day!
    assert.equal(renoDayKey(ctx.now()), startDayKey, 'all 8 sessions completed on the same Reno day');
    const stEnd = ctx.year.store.stateOf(holderId);
    assert.equal(stEnd.todaySessions, 8);
    assert.equal(stEnd.credits, 6);
    assert.deepEqual(stEnd.coursesCompleted, ['geology-1', 'geology-2']);

    // Non-repeatability & prereq still strictly enforced
    assert.equal(ctx.year.store.recordCourseSession(holderId, 'geology-1', 0, ctx.now()).code, 'course_already_completed');
    assert.equal(ctx.year.store.recordCourseSession(holderId, 'geology-4', 0, ctx.now()).code, 'prereq_required');

    await c.close();
  } finally {
    await ctx.close();
  }
});

test('NO_DAILY_CAP=1: guest merge combines same-day sessions up to sessionsRequired without exceeding cap, and undeclared Lv-5 XP cap stays enforced', () => {
  let t = Date.UTC(2026, 8, 15, 20, 0, 0);
  const store = openYearStore({ file: ':memory:', now: () => t, noDailyCap: true });
  try {
    // Account (undeclared) has 1 cse-1 session + 300 XP; Guest (undeclared) has 3 same-day cse-1 sessions + advising quest
    const acct = store.account('pid-nocap-merge');
    store.addFlow(acct.id, { xp: 200, at: t });
    store.recordCourseSession(acct.id, 'cse-1', 0, t);
    t += 15_000;

    const guest = store.createGuest('tok-nocap-guest-123456');
    store.grantDeed(guest.id, 'q:advising', 40, 0, t);
    for (let i = 0; i < 4; i++) {
      t += 15_000;
      store.recordCourseSession(guest.id, 'cse-1', 0, t);
    }

    // Merge guest into account on same Reno day: account should reach exactly 4 sessions, complete cse-1 ONCE (+3 cr),
    // and never bypass MAX_UNDECLARED_XP (360) since neither side was declared!
    const m = store.mergeGuestToAccount(guest.id, acct.id, t + 1000);
    assert.equal(m.merged, true);
    assert.equal(m.completedCourses.length, 1);
    assert.equal(m.completedCourses[0].courseId, 'cse-1');
    assert.equal(m.state.credits, 3);
    assert.equal(m.state.totalXp, MAX_UNDECLARED_XP, 'undeclared XP cap still enforced under NO_DAILY_CAP=1');
    const sessRows = store.db.prepare('SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ? AND course_id = ?').get(acct.id, 'cse-1');
    assert.equal(Number(sessRows.n), SESSIONS_PER_COURSE, 'never exceeds sessionsRequired on merge');
  } finally {
    store.close();
  }
});
