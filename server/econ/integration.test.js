// ECON on main: integration with #334's Declare path and with the #330-#333 class mini-games, over real sockets.
// - Declare: the only declare path is YEAR's year_declare (#334). ECON's onDeclaredInTx fires inside that transaction
//   once per real change (first declaration, a switch of major), never on a refusal or a re-declare of the same major;
//   #334's refusals (must_declare_major, level_required, visitor, not_at_building, ...) are unchanged with ECON on.
// - CLASS_GAMES=1: a passed mini-game counts the session through store.recordCourseSession, so the ECON session gate
//   (useInTx: one pass used) and the course reward (onCourseCompletedInTx) fire once, inside YEAR's transaction; a failed,
//   cancelled or replayed mini-game gives nothing.
// - Session chests (v3 rules, D3): every counted session of a declared holder gives one Book Chest in the same
//   transaction, gate on or off, CLASS_GAMES 0 or 1; a refused session gives none. No test relies on YEAR's daily caps
//   (D8): refusals used are not_enrolled and needs_pass, and sessions are still a Reno day apart. NO_DAILY_CAP from the
//   environment is passed to YEAR (CLASS PR 2, on in the release), so the file runs with the cap on and off.
// - CLASS_GAMES=0: the legacy timed class rewards as before.
// - ADVISOR_ENABLED=1 (#347): the declare frame is accepted only on foot beside the Academic Advisor at PSAC. A test
//   declares through it (D7); every other test runs under both settings: ADVISOR_ENABLED from the environment is passed
//   to YEAR, and each declare walks to the spot the live setting needs (the Advisor, or the department building).
// Every test ends with checkInvariants() empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { COURSE_REWARD, STARTER_GRANT, itemById } from '../../shared/econ.js';
import { DECLARE_MIN_LEVEL, courseById, totalXpForLevel } from '../../shared/academics.js';
import { loadYearCampus } from '../year/campus.js';
import { attachYear } from '../year/index.js';
import { ADVISOR_DECLARE_RADIUS_M } from '../../shared/advisor.js';
import { createLessonRegistry } from '../year/lessons/index.js';
import { attachEcon } from './index.js';

const yearCampus = loadYearCampus();
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 8, 10, 18, 0, 0);
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73,
  shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let reqSeq = 0;
const newReq = () => `iq${String(++reqSeq).padStart(8, '0')}`;

// The deterministic geology-1 lessons of server/year/class-game.test.js (quiz, sort, then sim or diagram).
const LESSONS = {
  'geology-1': [1, 2, 3, 4].map((session) => ({
    courseId: 'geology-1',
    session,
    title: `Mineral Lab Session ${session}`,
    skill: 'Identify rock families, Earth layers, and solution dilutions accurately.',
    brief: 'Earth materials are classified by how they form, and laboratory solutions follow conservation of moles.',
    source: 'USGS Mineral Resources Program & OpenGeology, An Introduction to Geology',
    steps: [
      {
        type: 'quiz',
        prompt: `Session ${session}: Which mineral sits at Mohs hardness 7?`,
        choices: ['Quartz', 'Calcite', 'Gypsum', 'Talc'],
        answer: 0,
        hint: 'Look above 5.5.',
        explanation: 'Quartz has Mohs hardness 7.',
      },
      {
        type: 'sort',
        prompt: 'Classify each sample into its rock family.',
        buckets: [{ id: 'ig', label: 'Igneous' }, { id: 'sed', label: 'Sedimentary' }],
        items: [
          { id: 'granite', text: 'Granite', bucket: 'ig' },
          { id: 'basalt', text: 'Basalt', bucket: 'ig' },
          { id: 'sandstone', text: 'Sandstone', bucket: 'sed' },
          { id: 'shale', text: 'Shale', bucket: 'sed' },
        ],
        hint: 'Magma cools into igneous rocks.',
        explanation: 'Granite and basalt are igneous; sandstone and shale are sedimentary.',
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
            hint: 'C1V1 = C2V2.',
            explanation: '100 mL stock plus 400 mL water.',
          }
        : {
            type: 'diagram',
            prompt: 'Label the three main layers of Earth.',
            svg: {
              viewBox: '0 0 360 220',
              shapes: [
                { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' },
                { tag: 'circle', cx: 180, cy: 200, r: 160, fill: '#6b4c35' },
              ],
            },
            hotspots: [
              { id: 'crust_secret', x: 180, y: 55, label: 'Crust' },
              { id: 'mantle_secret', x: 180, y: 110, label: 'Mantle' },
              { id: 'core_secret', x: 180, y: 170, label: 'Core' },
            ],
            distractors: ['Atmosphere'],
            hint: 'Outside in.',
            explanation: 'Crust, mantle, core.',
          },
    ],
  })),
};

/** The three correct answers of a geology-1 challenge as the client sees it (opaque per-challenge ids). */
function solutionOf(ch) {
  const [quiz, sort, last] = ch.lesson.steps;
  const ig = sort.buckets.find((b) => b.label === 'Igneous').id;
  const sed = sort.buckets.find((b) => b.label === 'Sedimentary').id;
  const sortAns = {};
  for (const it of sort.items) sortAns[it.id] = (it.text === 'Granite' || it.text === 'Basalt') ? ig : sed;
  let lastAns;
  if (last.type === 'sim') lastAns = { stock: 100, water: 400 };
  else {
    lastAns = {};
    for (const hs of last.hotspots) lastAns[hs.id] = hs.y === 55 ? 'Crust' : hs.y === 110 ? 'Mantle' : 'Core';
  }
  return [quiz.choices.indexOf('Quartz'), sortAns, lastAns];
}

// Waits are long (loaded machines run the full suite in parallel) but fail fast on a refusal or a closed socket.
async function until(fn, timeoutMs = 20000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(10);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const client = {
      ws, inbox, id: null, seq: 1, yearState: null, econ: null, closeCode: null,
      send(obj) { ws.send(JSON.stringify(obj)); },
      find(pred) { return inbox.find(pred); },
      all(pred) { return inbox.filter(pred); },
      clear() { inbox.length = 0; },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 })));
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { client.id = m.id; resolve(client); }
      if (m.t === 'year_state') client.yearState = m;
      if (m.t === 'econ_state') client.econ = m;
    });
    ws.on('close', (code) => { client.closeCode = code; });
    ws.on('error', reject);
  });
}

/**
 * Wait for a frame matching `pred` from YEAR, failing at once (with the frame) when YEAR refuses (year_err), cancels
 * the class (year_class cancelled), or the socket closes, so a failure names its cause instead of timing out.
 */
function expectFrame(c, pred, what) {
  return until(() => {
    const hit = c.find(pred);
    if (hit) return hit;
    const bad = c.find((m) => m.t === 'year_err' || (m.t === 'year_class' && m.state === 'cancelled'));
    if (bad) throw new Error(`${what}: got ${JSON.stringify(bad)}`);
    if (c.closeCode != null) throw new Error(`${what}: socket closed (${c.closeCode})`);
    return null;
  }, 20000, what);
}

/**
 * Move the test clock by days. The hub's idle sweep runs on a real 1 s timer and compares each connection's lastMsgAt
 * with this clock, so a jump would close every tab as idle if a sweep ran before the next frame arrived (the flake
 * seen under load): refresh lastMsgAt in the same synchronous step.
 */
function jump(ctx, ms) {
  ctx.advance(ms);
  for (const conn of ctx.hub.conns.values()) conn.lastMsgAt = ctx.clock;
}

/**
 * A real presence server with YEAR (in-memory) and, unless econ is false, ECON. The YEAR store hooks ECON registers
 * are wrapped so the test can count each call (the wrapped hook still runs, inside YEAR's transaction).
 */
async function startServer({ env = {}, yearOpts = {}, econ = true, auth = null } = {}) {
  let clock = T0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
  });
  if (auth) srv.hub.auth = auth;
  // ADVISOR_ENABLED and NO_DAILY_CAP from the environment reach YEAR, so the whole file runs with the Advisor on or off
  // and with CLASS PR 2's daily cap on or off (D8); a test's own env wins.
  const fromEnv = {};
  for (const k of ['ADVISOR_ENABLED', 'NO_DAILY_CAP']) if (process.env[k] != null) fromEnv[k] = process.env[k];
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1', ...fromEnv, ...env }, {
    force: true, dbFile: ':memory:', campus: yearCampus, now: () => clock, classCooldownMs: 0,
    lessonRegistry: createLessonRegistry(LESSONS), minSubmitGapMs: 0, ...yearOpts,
  });
  assert.equal(srv.hub.year, year);
  const calls = { declared: [], completed: [], used: [] };
  const origHooks = year.econHooks;
  year.econHooks = (gate, o) => {
    if (gate?.store) {
      const s = gate.store;
      const inTx = () => year.store.db.isTransaction;
      gate = {
        ...gate,
        store: {
          ...s,
          onDeclaredInTx(holderId, deptId, info, at) {
            calls.declared.push({ holderId, deptId, first: info?.first, prev: info?.prev ?? null, inTx: inTx() });
            return s.onDeclaredInTx(holderId, deptId, info, at);
          },
          onCourseCompletedInTx(holderId, course, at) {
            calls.completed.push({ holderId, courseId: course.id, inTx: inTx() });
            return s.onCourseCompletedInTx(holderId, course, at);
          },
          useInTx(holderId, course, at) {
            const ok = s.useInTx(holderId, course, at);
            calls.used.push({ holderId, courseId: course.id, ok, inTx: inTx() });
            return ok;
          },
        },
      };
    }
    return origHooks(gate, o);
  };
  const ctx = {
    srv, hub: srv.hub, year, econ: null, calls, clients: [],
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    async client() { const c = await connectClient(srv.url); ctx.clients.push(c); return c; },
    async stop() {
      for (const c of ctx.clients) await c.close();
      ctx.econ?.close();
      year?.close();
      await srv.stop();
    },
  };
  if (econ) ctx.econ = attachEcon(srv.hub, { ECON_ENABLED: '1', ...env }, { now: () => clock });
  return ctx;
}

async function hello(ctx, c) {
  c.send({ t: 'year_hello' });
  await until(() => c.yearState, 20000, 'year_state');
  const conn = ctx.hub.conns.get(c.id);
  const holderId = await until(() => ctx.year.holderIdOf(conn), 20000, 'holder');
  if (ctx.econ) {
    const before = c.econ;
    c.send({ t: 'econ_hello' });
    await until(() => c.econ && c.econ !== before, 20000, 'econ_state after hello');
  }
  return holderId;
}

/** One YEAR action: move the clock 1 s so the per-connection YEAR bucket (2/s) refills, then send. */
function act(ctx, c, msg) {
  ctx.advance(1000);
  c.send(msg);
}

async function econAct(ctx, c, msg) {
  ctx.advance(250);
  const req = newReq();
  c.send({ ...msg, req });
  return until(() => c.find((m) => m.t === 'econ_result' && m.req === req), 20000, `econ_result ${msg.t}`);
}

/** Bring the holder to exactly Level DECLARE_MIN_LEVEL (the undeclared XP cap) and push the new state. */
async function toLevel5(ctx, c, holderId) {
  ctx.year.store.grantDeed(holderId, 'q:test-level', 5000, 0, ctx.clock);
  assert.equal(ctx.year.store.stateOf(holderId).totalXp, totalXpForLevel(DECLARE_MIN_LEVEL));
  c.yearState = null;
  ctx.year.syncHolder(holderId, 'test');
  await until(() => c.yearState?.needsDeclaration === true, 20000, 'needsDeclaration');
}

/**
 * Teleport next to a department, then walk 10 m on foot. Each frame is waited for on the server side (the pending
 * teleport, then each accepted position) before the clock moves or the hub ticks, so no step races its frame.
 */
async function walkTo(ctx, c, deptId) {
  const d = yearCampus.departments.get(deptId);
  return walkToXZ(ctx, c, d, deptId);
}

/** walkTo for a point: teleport 10 m west of `d` (x, z), then walk 10 m east on foot to it. */
async function walkToXZ(ctx, c, d, deptId) {
  const conn = ctx.hub.conns.get(c.id);
  assert.ok(conn, 'live connection');
  const near = (x, z) => Math.abs(conn.pos.x - x) < 0.01 && Math.abs(conn.pos.z - z) < 0.01;
  const serverSide = (fn, what) => until(() => {
    if (fn()) return true;
    const e = c.find((m) => m.t === 'err');
    if (e) throw new Error(`${what}: got ${JSON.stringify(e)}`);
    if (c.closeCode != null) throw new Error(`${what}: socket closed (${c.closeCode})`);
    return false;
  }, 20000, `${what} (server pos ${JSON.stringify(conn.pos)})`);
  ctx.advance(2500);
  c.send({ t: 'tp', to: [d.x - 10, d.z] });
  await serverSide(() => conn.mv.tp && conn.mv.tp.x === d.x - 10 && conn.mv.tp.z === d.z, `teleport to ${deptId}`);
  c.send({ t: 's', p: [d.x - 10, 0, d.z, 0, 0, FLAG_GROUNDED], seq: ++c.seq });
  await serverSide(() => near(d.x - 10, d.z), `arrival at ${deptId}`);
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    c.send({ t: 's', p: [d.x - 10 + i * 2, 0, d.z, 0, 3.6, FLAG_GROUNDED], seq: ++c.seq });
    await serverSide(() => near(d.x - 10 + i * 2, d.z), `step ${i} at ${deptId}`);
    ctx.hub.tickOnce();
  }
}

/** Where a declare is accepted: beside the Advisor when ADVISOR_ENABLED=1 (#347), else the department building
 * (a first declaration is accepted anywhere then, a switch only at the new major's building). */
async function walkToDeclare(ctx, c, deptId) {
  if (!ctx.year.advisorOn) return walkTo(ctx, c, deptId);
  const a = ctx.year.advisorPos;
  await walkToXZ(ctx, c, a, 'the Advisor');
  const conn = ctx.hub.conns.get(c.id);
  assert.ok(Math.hypot(conn.pos.x - a.x, conn.pos.z - a.z) <= ADVISOR_DECLARE_RADIUS_M, 'on foot beside the Advisor');
}

/** The refusal for a declare away from the accepted spot. */
const awayCode = (ctx) => (ctx.year.advisorOn ? 'not_at_advisor' : 'not_at_building');

async function yearErr(c, what) {
  return until(() => c.find((m) => m.t === 'year_err'), 20000, what);
}

/** Start a geology mini-game and solve it; returns the completing feedback frame. */
async function passLesson(ctx, c) {
  c.clear();
  act(ctx, c, { t: 'year_class_start', deptId: 'geology' });
  const ch = await expectFrame(c, (m) => m.t === 'year_class_challenge', 'challenge');
  const answers = solutionOf(ch);
  for (let step = 0; step < answers.length; step++) {
    act(ctx, c, { t: 'year_class_answer', cid: ch.cid, step, answer: answers[step] });
    await expectFrame(c, (m) => m.t === 'year_class_feedback' && m.step === step, `feedback ${step}`);
  }
  const fb = c.find((m) => m.t === 'year_class_feedback' && m.step === answers.length - 1);
  return { ch, fb, answers };
}

const ledgerCount = (ctx, holderId, kind) => Number(ctx.year.store.db
  .prepare('SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ? AND kind = ?').get(holderId, kind).n);
const sessionsOf = (ctx, holderId, courseId) => ctx.year.store.stateOf(holderId).courseSessions[courseId]?.count || 0;
const clean = (ctx) => assert.deepEqual(ctx.econ.store.checkInvariants(), [], 'invariants');

/** Grant n department books and read each one into a pass through econ_use (the player's own path). */
async function givePasses(ctx, c, holderId, deptId, n) {
  for (let i = 0; i < n; i++) {
    ctx.econ.store.grant(holderId, `book.${deptId}`, 1, { ledgerKind: 'admin', system: true });
    const book = ctx.econ.store.stateOf(holderId).items.find((it) => it.kind === `book.${deptId}`);
    const r = await econAct(ctx, c, { t: 'econ_use', itemId: book.id });
    assert.equal(r.ok, true, `read book ${i + 1}: ${r.code} ${r.reason || ''}`);
  }
  assert.equal(ctx.econ.store.stateOf(holderId).passes[deptId], n);
}

// ---- Declare (#334's path) ----

test('declare via year_declare (#334): onDeclaredInTx once on the first declaration, again on a real switch, never on a refusal or a re-declare', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1', CLASS_GAMES: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);

    // Level 1: #334's level_required refusal, no hook.
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    assert.deepEqual(await yearErr(c, 'level_required'),
      { t: 'year_err', code: 'level_required', need: DECLARE_MIN_LEVEL, level: 1 });
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'not-a-dept' });
    assert.equal((await yearErr(c, 'invalid_department')).code, 'invalid_department');
    assert.equal(ctx.calls.declared.length, 0);

    // Level 5 undeclared: #334's must_declare_major refuses study, with ECON and its book gate on (no ECON code
    // replaces it); ECON's own actions answer needs_major.
    await toLevel5(ctx, c, h);
    await walkTo(ctx, c, 'geology');
    c.clear();
    act(ctx, c, { t: 'year_class_start', deptId: 'geology' });
    assert.deepEqual(await yearErr(c, 'must_declare_major'),
      { t: 'year_err', code: 'must_declare_major', need: DECLARE_MIN_LEVEL, level: DECLARE_MIN_LEVEL });
    assert.equal(c.find((m) => m.t === 'year_class_challenge'), undefined);
    assert.equal((await econAct(ctx, c, { t: 'econ_enrol', courseId: 'geology-1' })).code, 'needs_major');
    assert.equal((await econAct(ctx, c, { t: 'econ_task', taskId: 1 })).code, 'needs_major');
    // ECON has no declare message of its own: an econ_declare frame is an unknown type.
    assert.equal((await econAct(ctx, c, { t: 'econ_declare', deptId: 'geology' })).code, 'bad_args');
    assert.equal(ctx.year.store.stateOf(h).department, null);
    assert.equal(ctx.calls.declared.length, 0);

    // First declaration (allowed from anywhere with the Advisor off, #334; beside the Advisor with it on, #347): one
    // hook call inside the declare transaction, one starter.
    if (ctx.year.advisorOn) await walkToDeclare(ctx, c, 'geology');
    else await walkTo(ctx, c, 'cse');
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    await expectFrame(c, (m) => m.t === 'year_declared', 'year_declared');
    assert.deepEqual(ctx.calls.declared, [{ holderId: h, deptId: 'geology', first: true, prev: null, inTx: true }]);
    assert.equal(ledgerCount(ctx, h, 'starter'), 1);
    await until(() => c.econ && c.econ.silver >= STARTER_GRANT.silver, 20000, 'econ_state after the starter');

    // Re-declaring the same major at its building (or the Advisor): #334 answers ok (changed false), ECON hears nothing.
    await walkToDeclare(ctx, c, 'geology');
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    const same = await expectFrame(c, (m) => m.t === 'year_declared', 'year_declared (same)');
    assert.equal(same.changed, false);
    assert.equal(ctx.calls.declared.length, 1);

    // A switch refused by #334 (not at the new building; with the Advisor on, away from it) fires nothing.
    await walkTo(ctx, c, 'geology');
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'math' });
    assert.equal((await yearErr(c, awayCode(ctx))).code, awayCode(ctx));
    assert.equal(ctx.calls.declared.length, 1);
    assert.equal(ctx.year.store.stateOf(h).department, 'geology');

    // A real switch at the new building (or the Advisor): the hook again with first false and prev; no second starter.
    await walkToDeclare(ctx, c, 'math');
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'math' });
    const sw = await expectFrame(c, (m) => m.t === 'year_declared', 'year_declared (switch)');
    assert.equal(sw.changed, true);
    assert.deepEqual(ctx.calls.declared[1], { holderId: h, deptId: 'math', first: false, prev: 'geology', inTx: true });
    assert.equal(ctx.calls.declared.length, 2);
    assert.equal(ledgerCount(ctx, h, 'starter'), 1);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('declare through the Academic Advisor (#347, D7): ECON_ENABLED=1 + ADVISOR_ENABLED=1, the starter lands once; a re-declare and a switch at the Advisor add nothing', async () => {
  const ctx = await startServer({ env: { ADVISOR_ENABLED: '1', CLASS_GAMES: '1' } });
  try {
    assert.equal(ctx.year.advisorOn, true);
    const c = await ctx.client();
    const h = await hello(ctx, c);
    await toLevel5(ctx, c, h);
    const chests = () => ctx.econ.store.stateOf(h).items.filter((it) => it.kind === 'chest.book').reduce((n, it) => n + it.qty, 0);
    const silver = () => ctx.econ.store.stateOf(h).silver;
    const starterRows = () => ctx.year.store.db
      .prepare("SELECT silver_delta AS s FROM econ_ledger WHERE holder = ? AND kind = 'starter'").all(h).map((r) => ({ s: Number(r.s) }));
    const before = { chests: chests(), silver: silver() };

    // Away from the Advisor (on foot at CSE): #347 refuses, ECON hears nothing, no starter.
    await walkTo(ctx, c, 'cse');
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    assert.equal((await yearErr(c, 'not_at_advisor')).code, 'not_at_advisor');
    assert.equal(ctx.calls.declared.length, 0);
    assert.equal(ledgerCount(ctx, h, 'starter'), 0);
    assert.equal(ctx.year.store.stateOf(h).department, null);

    // On foot beside the Advisor: the first declaration, one hook call inside YEAR's transaction, the starter once.
    await walkToDeclare(ctx, c, 'geology');
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    const d1 = await expectFrame(c, (m) => m.t === 'year_declared', 'year_declared');
    assert.deepEqual(d1, { t: 'year_declared', deptId: 'geology', prev: null, changed: true });
    assert.deepEqual(ctx.calls.declared, [{ holderId: h, deptId: 'geology', first: true, prev: null, inTx: true }]);
    assert.equal(ledgerCount(ctx, h, 'starter'), 1);
    assert.equal(chests() - before.chests, STARTER_GRANT.chests, '2 Book Chests');
    assert.equal(silver() - before.silver, STARTER_GRANT.silver, '100 Wolf Bucks');
    await until(() => c.econ && c.econ.silver === before.silver + STARTER_GRANT.silver, 20000, 'econ_state after the starter');
    const after = { chests: chests(), silver: silver() };

    // The same major again at the Advisor: ok, changed false, nothing more.
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    assert.equal((await expectFrame(c, (m) => m.t === 'year_declared', 'year_declared (same)')).changed, false);
    assert.equal(ctx.calls.declared.length, 1);

    // A switch at the Advisor: the hook again (first false, prev), and still no second starter.
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'math' });
    const sw = await expectFrame(c, (m) => m.t === 'year_declared', 'year_declared (switch)');
    assert.deepEqual(sw, { t: 'year_declared', deptId: 'math', prev: 'geology', changed: true });
    assert.deepEqual(ctx.calls.declared[1], { holderId: h, deptId: 'math', first: false, prev: 'geology', inTx: true });
    assert.equal(ctx.calls.declared.length, 2);

    // And back to the first major: a real change, still nothing granted.
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    assert.equal((await expectFrame(c, (m) => m.t === 'year_declared', 'year_declared (back)')).changed, true);
    assert.equal(ctx.calls.declared.length, 3);

    assert.deepEqual(starterRows(), [{ s: STARTER_GRANT.silver }], 'one starter ledger row');
    assert.deepEqual({ chests: chests(), silver: silver() }, after, 'no grant after the first declaration');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('declare with STUDENT_GATE=1: a visitor is refused by #334 (visitor) and ECON hears nothing; ECON refuses visitors the same way', async () => {
  const students = new Set();
  const auth = { gate: true, isStudent: (c) => students.has(c?.id), canStudy: (c) => students.has(c?.id), onChange: () => () => {} };
  const ctx = await startServer({ env: { STUDENT_GATE: '1', CLASS_GAMES: '1' }, auth });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    ctx.year.store.grantDeed(h, 'q:test-level', 5000, 0, ctx.clock);
    ctx.year.syncHolder(h, 'test');
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    assert.equal((await yearErr(c, 'visitor')).code, 'visitor');
    assert.equal((await econAct(ctx, c, { t: 'econ_enrol', courseId: 'geology-1' })).code, 'visitor');
    assert.equal(ctx.calls.declared.length, 0);
    assert.equal(ledgerCount(ctx, h, 'starter'), 0);
    // Promoted to student: the first declaration fires the hook once.
    students.add(c.id);
    if (ctx.year.advisorOn) await walkToDeclare(ctx, c, 'geology');
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    await expectFrame(c, (m) => m.t === 'year_declared', 'year_declared');
    assert.equal(ctx.calls.declared.length, 1);
    assert.equal(ledgerCount(ctx, h, 'starter'), 1);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('ECON visitor rule follows YEAR with no auth module: STUDENT_GATE=1 makes everyone a visitor for both', async () => {
  const ctx = await startServer({ env: { STUDENT_GATE: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    assert.equal(c.yearState.canStudy, false);
    assert.equal(c.econ.student, false);
    ctx.year.store.grantDeed(h, 'q:test-level', 5000, 0, ctx.clock);
    c.clear();
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    assert.equal((await yearErr(c, 'visitor')).code, 'visitor');
    assert.equal((await econAct(ctx, c, { t: 'econ_enrol', courseId: 'geology-1' })).code, 'visitor');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

// ---- Class mini-games (CLASS_GAMES=1) ----

test('CLASS_GAMES=1 + book gate: a passed mini-game uses one pass; failed, cancelled and replayed games give nothing; the course reward comes once', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1', CLASS_GAMES: '1' } });
  try {
    assert.equal(ctx.year.classGamesOn, true);
    const c = await ctx.client();
    const h = await hello(ctx, c);
    await toLevel5(ctx, c, h);
    if (ctx.year.advisorOn) await walkToDeclare(ctx, c, 'geology');
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    await expectFrame(c, (m) => m.t === 'year_declared', 'declared');
    assert.equal((await econAct(ctx, c, { t: 'econ_enrol', courseId: 'geology-1' })).ok, true);
    const silver0 = ctx.econ.store.stateOf(h).silver;

    // No pass yet: the ECON gate refuses at the start, before any challenge.
    await walkTo(ctx, c, 'geology');
    c.clear();
    act(ctx, c, { t: 'year_class_start', deptId: 'geology' });
    assert.deepEqual(await yearErr(c, 'needs_pass'), { t: 'year_err', code: 'needs_pass', deptId: 'geology', courseId: 'geology-1' });
    assert.equal(c.find((m) => m.t === 'year_class_challenge'), undefined);

    await givePasses(ctx, c, h, 'geology', 4);

    // A failed mini-game (3 wrong answers) keeps the pass and counts no session.
    c.clear();
    act(ctx, c, { t: 'year_class_start', deptId: 'geology' });
    const chF = await expectFrame(c, (m) => m.t === 'year_class_challenge', 'challenge (fail)');
    const wrong = chF.lesson.steps[0].choices.findIndex((x) => x !== 'Quartz');
    for (let i = 0; i < 3; i++) {
      act(ctx, c, { t: 'year_class_answer', cid: chF.cid, step: 0, answer: wrong });
      await until(() => c.all((m) => m.t === 'year_class_feedback').length === i + 1, 20000, `miss ${i + 1}`);
    }
    assert.equal(c.all((m) => m.t === 'year_class_feedback').at(-1).failed, true);
    // A cancelled (abandoned) mini-game keeps it too.
    c.clear();
    act(ctx, c, { t: 'year_class_start', deptId: 'geology' });
    const chC = await expectFrame(c, (m) => m.t === 'year_class_challenge', 'challenge (cancel)');
    act(ctx, c, { t: 'year_class_cancel', cid: chC.cid });
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'cancelled'), 20000, 'cancelled');
    assert.equal(ctx.econ.store.stateOf(h).passes.geology, 4);
    assert.equal(sessionsOf(ctx, h, 'geology-1'), 0);
    assert.equal(ledgerCount(ctx, h, 'pass_use'), 0);
    assert.equal(ctx.calls.used.length, 0, 'useInTx is never asked for a failed or cancelled game');
    assert.equal(ledgerCount(ctx, h, 'session_chest'), 0, 'no session chest for a refused, failed or cancelled game (D3)');

    // Session 1 passes: one pass used inside the session transaction.
    const s1 = await passLesson(ctx, c);
    assert.equal(s1.fb.completed, true);
    assert.equal(s1.fb.sessionGranted, true);
    assert.equal(sessionsOf(ctx, h, 'geology-1'), 1);
    assert.equal(ledgerCount(ctx, h, 'pass_use'), 1);
    assert.equal(ctx.econ.store.stateOf(h).passes.geology, 3);
    assert.deepEqual(ctx.calls.used, [{ holderId: h, courseId: 'geology-1', ok: true, inTx: true }]);
    // The counted session gave one Book Chest in the same transaction; the next econ_state names it once.
    assert.equal(ledgerCount(ctx, h, 'session_chest'), 1);
    const chestId = ctx.econ.store.lastSessionChest(h);
    await until(() => c.econ?.lastSessionChest === chestId, 20000, 'econ_state.lastSessionChest');

    // Replaying the final answer of the passed game: no active challenge, nothing more.
    c.clear();
    act(ctx, c, { t: 'year_class_answer', cid: s1.ch.cid, step: 2, answer: s1.answers[2] });
    assert.equal((await yearErr(c, 'replay')).code, 'no_active_challenge');
    // A refused start (a rule that stays after CLASS PR 2: not_enrolled) touches no pass and gives no chest.
    await walkTo(ctx, c, 'cse');
    c.clear();
    act(ctx, c, { t: 'year_class_start', deptId: 'cse' });
    assert.deepEqual(await yearErr(c, 'not_enrolled'), { t: 'year_err', code: 'not_enrolled', deptId: 'cse', courseId: 'cse-1' });
    assert.equal(ledgerCount(ctx, h, 'pass_use'), 1);
    assert.equal(ledgerCount(ctx, h, 'session_chest'), 1);
    assert.equal(ctx.calls.used.length, 1);
    assert.equal(sessionsOf(ctx, h, 'geology-1'), 1);

    // Sessions 2-4 a Reno day apart (works with and without YEAR's day rules, D8); the quest is done before the last.
    for (let day = 1; day <= 3; day++) {
      jump(ctx, DAY);
      if (day === 3) ctx.year.store.grantDeed(h, 'q:' + courseById('geology-1').questId, 0, 0, ctx.clock);
      await walkTo(ctx, c, 'geology');
      const s = await passLesson(ctx, c);
      assert.equal(s.fb.sessionGranted, true, `session ${day + 1}`);
    }
    assert.equal(ledgerCount(ctx, h, 'pass_use'), 4);
    assert.equal(ledgerCount(ctx, h, 'session_chest'), 4, 'one Book Chest per counted session');
    assert.equal(ctx.econ.store.stateOf(h).passes.geology || 0, 0);
    assert.ok(ctx.year.store.stateOf(h).coursesCompleted.includes('geology-1'));
    assert.deepEqual(ctx.calls.completed, [{ holderId: h, courseId: 'geology-1', inTx: true }]);
    assert.equal(ledgerCount(ctx, h, 'course_reward'), 1);
    const st = ctx.econ.store.stateOf(h);
    assert.equal(st.silver, silver0 + COURSE_REWARD.silver);
    assert.equal(st.items.filter((i) => i.kind === 'box.wear').reduce((s, i) => s + i.qty, 0), COURSE_REWARD.boxes);
    assert.ok(itemById('box.wear'));
    assert.deepEqual(st.enrol, [], 'the finished course leaves the enrolment');

    // The finished course cannot be attended again: no more passes used, no second reward.
    jump(ctx, DAY);
    await walkTo(ctx, c, 'geology');
    c.clear();
    act(ctx, c, { t: 'year_class_start', deptId: 'geology' });
    // The next course of the department is not enrolled: the book gate refuses before any challenge.
    assert.deepEqual(await yearErr(c, 'next start'), { t: 'year_err', code: 'not_enrolled', deptId: 'geology', courseId: 'geology-2' });
    assert.equal(c.find((m) => m.t === 'year_class_challenge'), undefined);
    assert.equal(ledgerCount(ctx, h, 'course_reward'), 1);
    assert.equal(ledgerCount(ctx, h, 'session_chest'), 4);
    assert.equal(ctx.calls.completed.length, 1);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('CLASS_GAMES=1, book gate off: the mini-game course completes through ECON once (reward, no pass used)', async () => {
  const ctx = await startServer({ env: { CLASS_GAMES: '1' } });
  try {
    const c = await ctx.client();
    const h = await hello(ctx, c);
    await toLevel5(ctx, c, h);
    if (ctx.year.advisorOn) await walkToDeclare(ctx, c, 'geology');
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    await expectFrame(c, (m) => m.t === 'year_declared', 'declared');
    ctx.year.store.grantDeed(h, 'q:' + courseById('geology-1').questId, 0, 0, ctx.clock);
    for (let day = 0; day < 4; day++) {
      if (day) jump(ctx, DAY);
      await walkTo(ctx, c, 'geology');
      const s = await passLesson(ctx, c);
      assert.equal(s.fb.sessionGranted, true, `session ${day + 1}`);
    }
    assert.equal(ledgerCount(ctx, h, 'pass_use'), 0);
    assert.equal(ledgerCount(ctx, h, 'course_reward'), 1);
    assert.deepEqual(ctx.calls.completed.map((x) => [x.courseId, x.inTx]), [['geology-1', true]]);
    assert.equal(ctx.calls.used.length, 4, 'the gate is asked once per counted session');
    assert.ok(ctx.calls.used.every((u) => u.ok && u.inTx));
    assert.equal(ledgerCount(ctx, h, 'session_chest'), 4, 'session chests with the book gate off too (D3)');
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

// ---- Legacy timed class (CLASS_GAMES=0) ----

test('CLASS_GAMES=0 + book gate: the timed class uses one pass per session and pays the course reward once', async () => {
  const ctx = await startServer({ env: { ECON_BOOK_GATE: '1', CLASS_GAMES: '0' }, yearOpts: { classDurationMs: 200 } });
  try {
    assert.equal(ctx.year.classGamesOn, false);
    const c = await ctx.client();
    const h = await hello(ctx, c);
    await toLevel5(ctx, c, h);
    if (ctx.year.advisorOn) await walkToDeclare(ctx, c, 'geology');
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    await expectFrame(c, (m) => m.t === 'year_declared', 'declared');
    assert.equal((await econAct(ctx, c, { t: 'econ_enrol', courseId: 'geology-1' })).ok, true);
    await givePasses(ctx, c, h, 'geology', 4);
    const silver0 = ctx.econ.store.stateOf(h).silver;
    ctx.year.store.grantDeed(h, 'q:' + courseById('geology-1').questId, 0, 0, ctx.clock);
    for (let day = 0; day < 4; day++) {
      if (day) jump(ctx, DAY);
      await walkTo(ctx, c, 'geology');
      c.clear();
      act(ctx, c, { t: 'year_class_start', deptId: 'geology' });
      await expectFrame(c, (m) => m.t === 'year_class' && m.state === 'started', `started ${day + 1}`);
      ctx.advance(300);
      ctx.hub.tickOnce();
      await expectFrame(c, (m) => m.t === 'year_class' && m.state === 'completed', `completed ${day + 1}`);
      assert.equal(ledgerCount(ctx, h, 'pass_use'), day + 1);
      assert.equal(ledgerCount(ctx, h, 'session_chest'), day + 1, 'one chest per finished timed class (CLASS_GAMES=0)');
    }
    assert.ok(ctx.year.store.stateOf(h).coursesCompleted.includes('geology-1'));
    assert.equal(ledgerCount(ctx, h, 'course_reward'), 1);
    assert.equal(ctx.econ.store.stateOf(h).silver, silver0 + COURSE_REWARD.silver);
    assert.deepEqual(ctx.calls.completed.map((x) => [x.courseId, x.inTx]), [['geology-1', true]]);
    clean(ctx);
  } finally {
    await ctx.stop();
  }
});

test('session chest (D3): none for an undeclared holder\'s free tier-1 sessions (gate on and off); declared ones get one each', async () => {
  for (const gate of ['1', '0']) {
    const ctx = await startServer({ env: { ECON_BOOK_GATE: gate, CLASS_GAMES: '1' } });
    try {
      const c = await ctx.client();
      const h = await hello(ctx, c);
      assert.equal(ctx.year.store.stateOf(h).department, null);
      await walkTo(ctx, c, 'geology');
      const s = await passLesson(ctx, c);
      assert.equal(s.fb.sessionGranted, true, `gate ${gate}: an undeclared holder attends tier 1`);
      assert.equal(sessionsOf(ctx, h, 'geology-1'), 1);
      assert.equal(ledgerCount(ctx, h, 'session_chest'), 0, `gate ${gate}: no chest without a plan`);
      assert.equal(ctx.econ.store.lastSessionChest(h), null);
      // Declared later: the next counted session gives one, named after the course's session count.
      await toLevel5(ctx, c, h);
      if (ctx.year.advisorOn) await walkToDeclare(ctx, c, 'geology');
      act(ctx, c, { t: 'year_declare', deptId: 'geology' });
      await expectFrame(c, (m) => m.t === 'year_declared', 'declared');
      if (gate === '1') {
        assert.equal((await econAct(ctx, c, { t: 'econ_enrol', courseId: 'geology-1' })).ok, true);
        await givePasses(ctx, c, h, 'geology', 1);
      }
      jump(ctx, DAY);
      await walkTo(ctx, c, 'geology');
      const s2 = await passLesson(ctx, c);
      assert.equal(s2.fb.sessionGranted, true);
      const rows = ctx.year.store.db.prepare("SELECT note FROM econ_ledger WHERE holder = ? AND kind = 'session_chest'").all(h);
      assert.deepEqual(rows.map((r) => r.note), ['geology-1#2']);
      clean(ctx);
    } finally {
      await ctx.stop();
    }
  }
});

// ---- ECON off ----

test('ECON off: no hooks registered, no ECON tables; declare and a passed mini-game behave as on main', async () => {
  const ctx = await startServer({ env: { CLASS_GAMES: '1' }, econ: false });
  try {
    assert.equal(attachEcon(ctx.hub, { CLASS_GAMES: '1' }, {}), null);
    const c = await ctx.client();
    const h = await hello(ctx, c);
    await toLevel5(ctx, c, h);
    if (ctx.year.advisorOn) await walkToDeclare(ctx, c, 'geology');
    act(ctx, c, { t: 'year_declare', deptId: 'geology' });
    const d = await expectFrame(c, (m) => m.t === 'year_declared', 'declared');
    assert.deepEqual(d, { t: 'year_declared', deptId: 'geology', prev: null, changed: true });
    await walkTo(ctx, c, 'geology');
    const s = await passLesson(ctx, c);
    assert.equal(s.fb.sessionGranted, true);
    assert.equal(sessionsOf(ctx, h, 'geology-1'), 1);
    assert.equal(Number(ctx.year.store.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'econ_%'").get().n), 0);
    assert.deepEqual(ctx.calls, { declared: [], completed: [], used: [] });
    assert.equal(c.find((m) => typeof m.t === 'string' && m.t.startsWith('econ_')), undefined);
  } finally {
    await ctx.stop();
  }
});
