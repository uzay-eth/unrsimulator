// ECON v3 study tasks against the real server, end to end: the server (YEAR + ECON, in-memory, its own port, a test
// clock) as the server's integration tests start it, and the real ECON client (installEcon: the dock, the Next dialogue, the
// toasts) on the ECON test DOM, talking over a real WebSocket. Not part of npm test (a real port, about a minute of
// real time for the 20 s gaps). Prints each step and exits 1 on the first check that fails.
// With ADVISOR_ENABLED=1 (#347, as the public build runs) the major is declared through the real Academic Advisor
// dialogue (src/year/academics/advisor/dialogue.js) on foot beside the Advisor: refused away from it, then the starter
// (2 Book Chests, 100 Wolf Bucks) shows in the Bag and the one toast is the Advisor's own, once.
//   node tools/econ-live.mjs [--port=19339]
//   ADVISOR_ENABLED=1 node tools/econ-live.mjs
// With NO_DAILY_CAP=1 (#349) the server has no daily class cap: the same course twice on one day gives two
// "+1 Book Chest for your class session." toasts, one for each session.
//   NO_DAILY_CAP=1 node tools/econ-live.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { createPresenceServer } from '../server/core/server.js';
import { loadConfig } from '../server/core/config.js';
import { loadYearCampus } from '../server/year/campus.js';
import { attachYear } from '../server/year/index.js';
import { attachEcon } from '../server/econ/index.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../shared/protocol.js';
import { courseById, totalXpForLevel, DECLARE_MIN_LEVEL } from '../shared/academics.js';
import { setupDom } from '../src/econ/testdom.mjs';
import { STARTER_GRANT } from '../shared/econ.js';
import { mountAdvisorDialogue } from '../src/year/academics/advisor/dialogue.js';
import { installEcon, SESSION_CHEST_TEXT } from '../src/econ/install.js';

const ADVISOR = process.env.ADVISOR_ENABLED === '1';
const NOCAP = process.env.NO_DAILY_CAP === '1'; // #349: no daily class cap, so one course twice on one day
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '--port=0').slice(7));
const DAY = 86_400_000;
const LOOK = { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x1e5288, bottom: 0x465a73, shoes: 0x242830, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(...a);
async function until(fn, ms = 20000, what = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(10); }
  throw new Error('timeout waiting for ' + what);
}

// ---- the server, as server/econ/integration.test.js starts it (timed classes, 200 ms long; book gate off)
let clock = Date.UTC(2026, 8, 10, 18, 0, 0);
const campus = loadYearCampus();
const srv = await createPresenceServer(loadConfig({ PORT: String(PORT), HOST: '127.0.0.1', QUIET: '1' }), {
  chatModule: false, huntModule: false, ambientModule: false, simModule: false, now: () => clock,
});
const yearSrv = attachYear(srv.hub, { YEAR_ENABLED: '1', CLASS_GAMES: '0', ADVISOR_ENABLED: ADVISOR ? '1' : '0', NO_DAILY_CAP: NOCAP ? '1' : '0' }, { force: true, dbFile: ':memory:', campus, now: () => clock, classCooldownMs: 0, classDurationMs: 200 });
const econSrv = attachEcon(srv.hub, { ECON_ENABLED: '1', CLASS_GAMES: '0' }, { now: () => clock });
const advance = (ms) => { clock += ms; for (const c of srv.hub.conns.values()) c.lastMsgAt = clock; };
say('server', srv.url, '(YEAR + ECON from this tree, in-memory)');

// ---- the client: a net over a real WebSocket, YEAR's state from year_state, the real ECON install
const inbox = [];
const handlers = new Map();
const emit = (ev, d) => { for (const cb of [...(handlers.get(ev) || [])]) cb(d); };
const ws = new WebSocket(srv.url);
const net = {
  state: 'connecting', url: srv.url, players: new Map(), auth: { account: null }, id: null,
  sendExt(o) { if (net.state !== 'online') return false; ws.send(JSON.stringify(o)); return true; },
  on(ev, cb) { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev).add(cb); return () => handlers.get(ev)?.delete(cb); },
};
// YEAR's client as ECON and the Advisor read it: getState / on / declareDepartment, fed from year_state, year_declared
// and year_err (as src/year/academics/client.js)
const yHandlers = new Map();
const yEmit = (ev, d) => { for (const cb of [...(yHandlers.get(ev) || [])]) cb(d); };
let yState = { online: false, serverAuthoritative: false, level: 1, department: null, needsDeclaration: false, coursesCompleted: [], credits: 0 };
const year = {
  getState: () => ({ ...yState }),
  on(ev, cb) { if (!yHandlers.has(ev)) yHandlers.set(ev, new Set()); yHandlers.get(ev).add(cb); return () => yHandlers.get(ev)?.delete(cb); },
  set(patch) { const prev = yState; yState = { ...yState, ...patch }; yEmit('change', { state: yState, prev }); },
  declareDepartment(deptId) { if (net.state !== 'online') return false; advance(1000); ws.send(JSON.stringify({ t: 'year_declare', deptId })); return true; },
};
ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 })));
ws.on('message', (data, bin) => {
  if (bin) return;
  const m = JSON.parse(String(data));
  inbox.push(m);
  if (m.t === 'welcome') { net.id = m.id; net.state = 'online'; emit('state', 'online'); }
  if (m.t === 'year_state') year.set({ online: true, serverAuthoritative: true, holderKind: m.holderKind, level: m.level, department: m.department, needsDeclaration: !!m.needsDeclaration });
  if (m.t === 'year_declared') yEmit('declared', { deptId: m.deptId, prev: m.prev || null, changed: m.changed === true });
  if (m.t === 'year_err') yEmit('error', m);
  emit('message', m);
});
const send = (o) => ws.send(JSON.stringify(o));

const dom = setupDom();
const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
const pos = { x: 0, z: 0 };
const toasts = [];
const ui = { showToast: (t) => { toasts.push(t); say('  toast:', JSON.stringify(t)); }, update() {}, closeMap() {} };
const api = { academics: year, places: [], getPlayer: () => ({ ...pos }), guide: { setPin: (p) => p }, isMobile: false };
const econ = installEcon({ net, world }, api, ui, { doc: dom.doc, win: dom.win });
const { client, dock } = econ._;
const tick = () => ui.update(0.25);
const dockText = () => (dock.el.hidden ? '(dock hidden)' : dock.el.textContent);
const nextBtn = () => (dock.dlg.hidden ? null : dock.dlg.querySelector('.econ-next'));
const lastState = () => inbox.filter((m) => m.t === 'econ_state').at(-1);

await until(() => net.id, 20000, 'welcome');
const conn = () => srv.hub.conns.get(net.id);
send({ t: 'year_hello' });
await until(() => client.state, 20000, 'econ_state after the client\'s own econ_hello');
say('1. connected; the client sent econ_hello itself:', inbox.some((m) => m.t === 'econ_state'));

let seq = 1;
/** Teleport 10 m short of (x, z), then walk there on foot, each frame accepted server-side (as walkTo in the tests). */
async function walk(x, z) {
  const c = conn();
  const near = (a, b) => Math.abs(c.pos.x - a) < 0.01 && Math.abs(c.pos.z - b) < 0.01;
  advance(2500);
  send({ t: 'tp', to: [x - 10, z] });
  await until(() => c.mv.tp && c.mv.tp.x === x - 10 && c.mv.tp.z === z, 20000, 'teleport');
  send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: ++seq });
  await until(() => near(x - 10, z), 20000, 'arrival');
  srv.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    advance(400);
    send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++seq });
    await until(() => near(x - 10 + i * 2, z), 20000, 'step');
    srv.hub.tickOnce();
  }
  pos.x = x; pos.z = z;
  // the 3 s stay at the place before a claim counts (too_soon_at_place), as a player standing there
  // (ECON marks the arrival on its 1 Hz tick, then counts TASK_DWELL_MS from it)
  advance(1100); srv.hub.tickOnce();
  advance(3500); srv.hub.tickOnce();
  tick();
}
const placeOf = (name) => { const p = campus.placeByName.get(name.toLowerCase()); assert.ok(p, 'place ' + name); return p; };
async function result(before) { return until(() => inbox.slice(before).find((m) => m.t === 'econ_result' && typeof m.req === 'string'), 20000, 'econ_result'); }
async function nextState(before) { await until(() => inbox.slice(before).some((m) => m.t === 'econ_state'), 20000, 'econ_state'); await sleep(20); tick(); }
/** Wait real time while the server clock keeps pace (the client counts the 20 s on the real clock). */
async function wait(ms) { const end = Date.now() + ms; while (Date.now() < end) { await sleep(250); advance(250); tick(); } }

// ---- declare a major and enrol: the study tasks come
const h = await until(() => yearSrv.holderIdOf(conn()), 20000, 'holder');
yearSrv.store.grantDeed(h, 'q:live-level', 5000, 0, clock);
assert.equal(yearSrv.store.stateOf(h).totalXp, totalXpForLevel(DECLARE_MIN_LEVEL));
yearSrv.syncHolder(h, 'live');
await until(() => year.getState().level >= DECLARE_MIN_LEVEL, 20000, 'level 5');
let n = inbox.length;
if (!ADVISOR) {
  advance(1000); send({ t: 'year_declare', deptId: 'geology' });
} else {
  // the Advisor's dialogue, as its controller mounts it on #ui (here the test body), its toasts the HUD's
  assert.equal(yearSrv.advisorOn, true, 'ADVISOR_ENABLED=1 reached YEAR');
  const a = yearSrv.advisorPos;
  const adv = mountAdvisorDialogue({ engine: {}, api: { getPlayer: () => ({ ...pos }) }, ui, client: year, deptUI: {}, uiRoot: dom.doc.body, toast: ui.showToast });
  await until(() => year.getState().needsDeclaration, 20000, 'needsDeclaration');
  // away from the Advisor (on foot at the geology building): refused, nothing granted, no toast
  const geo = campus.departments.get('geology');
  await walk(geo.x, geo.z);
  assert.equal(adv.open(), true);
  adv._.select('geology'); adv._.submit();
  await until(() => inbox.slice(n).find((m) => m.t === 'year_err'), 20000, 'the refusal away from the Advisor');
  assert.equal(inbox.slice(n).find((m) => m.t === 'year_err').code, 'not_at_advisor');
  assert.match(adv._.dialog.textContent, /Walk up to Miriam/);
  assert.equal(toasts.length, 0, 'no toast for the refusal');
  assert.equal((lastState()?.items || []).length, 0, 'nothing granted');
  say('2a. away from the Advisor: not_at_advisor, the dialogue says', JSON.stringify(adv._.dialog.querySelector('.yr-adv-status')?.textContent));
  adv.close();
  // on foot beside the Advisor: declare in the dialogue
  await walk(a.x, a.z);
  n = inbox.length;
  assert.equal(adv.open(), true);
  adv._.select('geology'); adv._.submit();
  await until(() => year.getState().department === 'geology', 20000, 'declared at the Advisor');
  await until(() => (lastState()?.items || []).some((it) => it.kind === 'chest.book'), 20000, 'the starter in econ_state');
  await sleep(300); tick();
  assert.equal(adv.isOpen, false, 'the dialogue closed on year_declared');
  const declareToasts = toasts.filter((t) => /Declared .* with Miriam/.test(t));
  assert.equal(declareToasts.length, 1, 'the Advisor\'s toast, once');
  assert.equal(toasts.length, 1, 'and no other toast: ' + JSON.stringify(toasts));
  // the Bag: the starter's Book Chests in the inventory's slots, the Wolf Bucks on the wallet
  assert.equal(econ.toggleInventory(), true, 'the Bag opens');
  const inv = dom.doc.querySelector('.econ-inv');
  const slots = [...inv.querySelectorAll('[data-kind="chest.book"]')];
  const chestQty = (lastState().items || []).filter((it) => it.kind === 'chest.book' && it.place === 'bag').reduce((s, it) => s + it.qty, 0);
  assert.equal(chestQty, STARTER_GRANT.chests, 'the starter chests in the Bag');
  assert.ok(slots.length >= 1 && slots.every((sl) => /^Book Chest/.test(sl.getAttribute('aria-label'))), 'Book Chest slots: ' + slots.map((sl) => sl.getAttribute('aria-label')).join(' | '));
  assert.equal(lastState().silver, STARTER_GRANT.silver, 'the starter Wolf Bucks');
  say('2b. beside the Advisor: declared geology; toast', JSON.stringify(declareToasts[0]), '| Bag:', slots.map((sl) => sl.getAttribute('aria-label').split('.')[0]).join(', '), '| Wolf Bucks', lastState().silver);
  econ.toggleInventory();
  // a second econ_state (an action's) and a re-declare of the same major: no second toast, no second starter
  n = inbox.length;
  assert.equal(adv.open(), true); adv._.select('geology'); adv._.submit(); adv.close();
  await sleep(500); tick();
  assert.equal(toasts.length, 1, 'still one toast');
  assert.equal((lastState().items || []).filter((it) => it.kind === 'chest.book').reduce((s, it) => s + it.qty, 0), STARTER_GRANT.chests, 'no second starter');
  adv.dispose();
  toasts.length = 0; // the study-task checks below count their own toasts
}
await until(() => year.getState().department === 'geology', 20000, 'declared');
n = inbox.length;
assert.ok(client.enrol('geology-1'));
await result(n); await nextState(n);
await until(() => (client.state.tasks || []).length > 0, 20000, 'tasks');
tick();
say('2. declared geology, enrolled geology-1. dock:', JSON.stringify(dockText()));
const t0 = client.state.tasks;
say('   tasks:', JSON.stringify(t0.map((t) => [t.taskId, t.place])), 'caps:', JSON.stringify(lastState().caps), 'now:', lastState().now);
assert.match(dockText(), /Bonus today: 3 of 3/);
assert.doesNotMatch(dockText(), /tomorrow|left today/);

// ---- claim the first task at its place through the Next dialogue
async function claimAt(task, label) {
  const p = placeOf(task.place);
  await walk(p.x, p.z);
  assert.ok(nextBtn(), 'the Next dialogue at ' + task.place);
  say(`${label} at ${task.place}: dialogue "${dock.dlg.textContent}", button "${nextBtn().textContent}" disabled=${nextBtn().disabled}`);
  return p;
}
const T1 = t0[0];
await claimAt(T1, '3. task ' + T1.taskId);
assert.equal(nextBtn().textContent, 'Next');
n = inbox.length;
nextBtn().click();
const r1 = await result(n);
say('   econ_result:', JSON.stringify(r1));
await nextState(n);
assert.equal(r1.ok, true);
assert.equal(toasts.at(-1), 'Study task done: +1 Book Chest, +25 Wolf Bucks, +20 XP.');
const t1 = client.state.tasks;
say('   after the claim, tasks:', JSON.stringify(t1.map((t) => [t.taskId, t.place])), 'caps:', JSON.stringify(lastState().caps), 'now:', lastState().now);
assert.ok(!t1.some((t) => t.taskId === T1.taskId), 'the claimed task left');
assert.equal(t1.length, t0.length, 'a new task took its place');
const NEW = t1.find((t) => !t0.some((x) => x.taskId === t.taskId));
say('   the new task:', JSON.stringify(NEW));
assert.ok(NEW && NEW.taskId > Math.max(...t0.map((t) => t.taskId)), 'the new task has a new, larger taskId');
say('   dock:', JSON.stringify(dockText()));
assert.match(dockText(), /Bonus today: 2 of 3/);

// ---- the 20 s gap: at the next task's place Next counts down
const T2 = t1.find((t) => t.taskId !== NEW.taskId) || NEW;
await claimAt(T2, '4. task ' + T2.taskId);
assert.match(nextBtn().textContent, /^Next in (19|20) s$/);
assert.equal(nextBtn().disabled, true);
// claimed task again: no_task (checked before the gap)
n = inbox.length;
client.task(T1.taskId);
const rNo = await result(n);
say('5. econ_task for the claimed task', T1.taskId, '->', JSON.stringify(rNo));
assert.equal(rNo.code, 'no_task');
assert.equal(toasts.at(-1), 'That study task is already done. Pick another one from the list.');
// a claim inside the gap (the button is disabled; sent straight from the client as a second tab would): task_too_soon
advance(5000);
n = inbox.length;
client.task(T2.taskId);
const rSoon = await result(n);
tick();
say('6. econ_task inside the gap ->', JSON.stringify(rSoon), '| button now', JSON.stringify(nextBtn().textContent));
assert.equal(rSoon.code, 'task_too_soon');
assert.ok(rSoon.retryMs > 0 && rSoon.retryMs < 20000);
assert.equal(toasts.at(-1), `One study task at a time: the next one opens in ${Math.ceil(rSoon.retryMs / 1000)} s.`);
assert.equal(nextBtn().textContent, `Next in ${Math.ceil(rSoon.retryMs / 1000)} s`);
const seen = new Set();
const end = Date.now() + rSoon.retryMs + 1500;
while (Date.now() < end && nextBtn().textContent !== 'Next') { await wait(1000); seen.add(nextBtn().textContent); }
say('7. the countdown, sampled each second:', [...seen].join(' | '));
assert.equal(nextBtn().textContent, 'Next');
assert.equal(nextBtn().disabled, false);
n = inbox.length;
nextBtn().click();
const r2 = await result(n);
await nextState(n);
say('   second claim ->', JSON.stringify(r2), '| dock:', JSON.stringify(dockText()));
assert.equal(r2.ok, true);
assert.match(dockText(), /Bonus today: 1 of 3/);

// ---- the third (last paid) and a fourth claim (chest only)
for (const [i, want, bonus] of [[3, 'Study task done: +1 Book Chest, +25 Wolf Bucks, +20 XP.', 0], [4, 'Study task done: +1 Book Chest.', 0]]) {
  const t = client.state.tasks[0];
  await claimAt(t, `8.${i} task ${t.taskId}`);
  if (nextBtn().disabled) await wait(client.taskWaitMs() + 500);
  n = inbox.length;
  nextBtn().click();
  const r = await result(n);
  await nextState(n);
  say(`   claim ${i} ->`, JSON.stringify(r), '| toast', JSON.stringify(toasts.at(-1)), '| bonus line', JSON.stringify(dock.el.querySelector('.econ-tasks-bonus')?.textContent));
  assert.equal(r.ok, true);
  assert.equal(toasts.at(-1), want);
  assert.match(dockText(), new RegExp(`Bonus today: ${bonus} of 3`));
}

// ---- a counted class session: the session chest toast, once
const chestsBefore = toasts.filter((t) => t === SESSION_CHEST_TEXT).length;
say('9. lastSessionChest before the class:', JSON.stringify(lastState().lastSessionChest), '| session-chest toasts so far:', chestsBefore);
yearSrv.store.grantDeed(h, 'q:' + courseById('geology-1').questId, 0, 0, clock);
const g = campus.departments.get('geology');
await walk(g.x, g.z);
n = inbox.length;
advance(1000); send({ t: 'year_class_start', deptId: 'geology' });
await until(() => inbox.slice(n).find((m) => (m.t === 'year_class' && m.state === 'started') || m.t === 'year_err'), 20000, 'class start');
assert.ok(!inbox.slice(n).some((m) => m.t === 'year_err'), JSON.stringify(inbox.slice(n).find((m) => m.t === 'year_err')));
advance(300); srv.hub.tickOnce();
await until(() => inbox.slice(n).find((m) => m.t === 'year_class' && m.state === 'completed'), 20000, 'class completed');
await until(() => toasts.filter((t) => t === SESSION_CHEST_TEXT).length > chestsBefore, 20000, 'the session chest toast');
await sleep(300);
say('   class completed; lastSessionChest now', lastState().lastSessionChest, '| session-chest toasts:', toasts.filter((t) => t === SESSION_CHEST_TEXT).length);
assert.equal(toasts.filter((t) => t === SESSION_CHEST_TEXT).length, chestsBefore + 1, 'told once');
// another action's econ_state carries the same lastSessionChest: no second toast
n = inbox.length;
client.task(client.state.tasks[0].taskId);
await result(n); await sleep(200);
assert.equal(toasts.filter((t) => t === SESSION_CHEST_TEXT).length, chestsBefore + 1, 'not told again');
// NO_DAILY_CAP=1: the same course again on the same day; one more toast, for that session only
if (NOCAP) {
  const day0 = Math.floor(clock / DAY);
  await walk(g.x, g.z);
  n = inbox.length;
  advance(1000); send({ t: 'year_class_start', deptId: 'geology' });
  await until(() => inbox.slice(n).find((m) => (m.t === 'year_class' && m.state === 'started') || m.t === 'year_err'), 20000, 'same-day class start');
  assert.ok(!inbox.slice(n).some((m) => m.t === 'year_err'), JSON.stringify(inbox.slice(n).find((m) => m.t === 'year_err')));
  advance(300); srv.hub.tickOnce();
  await until(() => inbox.slice(n).find((m) => m.t === 'year_class' && m.state === 'completed'), 20000, 'same-day class completed');
  await until(() => toasts.filter((t) => t === SESSION_CHEST_TEXT).length > chestsBefore + 1, 20000, 'the same-day second session chest toast');
  await sleep(300);
  assert.equal(Math.floor(clock / DAY), day0, 'one day');
  say('   NO_DAILY_CAP: the same course again on the same day; lastSessionChest', lastState().lastSessionChest, '| session-chest toasts:', toasts.filter((t) => t === SESSION_CHEST_TEXT).length);
  assert.equal(toasts.filter((t) => t === SESSION_CHEST_TEXT).length, chestsBefore + 2, 'two sessions, two toasts');
  n = inbox.length;
  client.task(client.state.tasks[0].taskId);
  await result(n); await sleep(200);
  assert.equal(toasts.filter((t) => t === SESSION_CHEST_TEXT).length, chestsBefore + 2, 'not told again');
}
const chestsSeen = toasts.filter((t) => t === SESSION_CHEST_TEXT).length;
// the next day's session: one more
advance(DAY);
await walk(g.x, g.z);
n = inbox.length;
advance(1000); send({ t: 'year_class_start', deptId: 'geology' });
await until(() => inbox.slice(n).find((m) => m.t === 'year_class' && m.state === 'started'), 20000, 'class 2 start');
advance(300); srv.hub.tickOnce();
await until(() => toasts.filter((t) => t === SESSION_CHEST_TEXT).length > chestsSeen, 20000, 'the next day\'s session chest toast');
await sleep(300);
assert.equal(toasts.filter((t) => t === SESSION_CHEST_TEXT).length, chestsSeen + 1, 'one more');
say('   the next day\'s session: lastSessionChest', lastState().lastSessionChest, '| session-chest toasts:', toasts.filter((t) => t === SESSION_CHEST_TEXT).length);

const day = toasts.filter((t) => /tomorrow|left today|come back/i.test(t));
assert.deepEqual(day, []);
say('\nall toasts:', JSON.stringify(toasts, null, 1));
say('\necon-live: every check passed');
econ.dispose();
ws.close();
econSrv.close(); yearSrv.close(); await srv.stop();
process.exit(0);
