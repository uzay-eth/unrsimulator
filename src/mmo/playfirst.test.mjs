// PLAY_FIRST in the MMO shell (src/mmo/playfirst.js and its hooks in src/mmo/index.js): the visitor's quest line is the
// normal line filtered to the first chapter, it ends on the soft "next" line, a refused claim puts the page back as it
// was, and with the switch off every gate and string is today's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ERRANDS, COLLECT_QUESTS, buildQuestLine, currentQuest, questProgress, newScrolls } from './quests.js';
import { NEVADAFIT_QUEST, formatCompletion } from './guide/nevadafit.js';
import { playFirstGate, playFirstLine, firstChapterDone, playFirstCompletion, visitorQuestsPanel, watchPlayFirstClaims } from './playfirst.js';
import { PLAY_FIRST_QUEST_IDS } from '../../shared/playfirst.js';
import { setupDom } from '../econ/testdom.mjs';
import { _setStudentGateForTests, _setOpenSignupForTests, ENROLL_LABEL } from '../ui/social/student.js';

const INDEX = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
const fullLine = () => buildQuestLine({ firstQuests: [NEVADAFIT_QUEST], errands: ERRANDS, collectQuests: COLLECT_QUESTS });
const openNet = { selfId: 1, features: { playFirst: true, auth: true, openSignup: true }, student: { gate: true, student: false } };

test('the visitor line is the normal line filtered to the first chapter, in order', () => {
  const line = fullLine();
  const v = playFirstLine(line, true);
  assert.deepEqual(v.map((q) => q.id), PLAY_FIRST_QUEST_IDS.filter((id) => line.some((q) => q.id === id)));
  assert.deepEqual(v.map((q) => q.id), ['nevadafit']);
  assert.equal(v[0], line[0], 'the same quest object as the student\'s (same card, tracker, ring)');
  // a line with the first chapter later in it keeps the line's own order
  const shuffled = [line[3], NEVADAFIT_QUEST, line[4]];
  assert.deepEqual(playFirstLine(shuffled, true).map((q) => q.id), ['nevadafit']);
});

test('switch off: the line is the very same array (today\'s)', () => {
  const line = fullLine();
  assert.equal(playFirstLine(line, false), line);
});

test('the visitor\'s line ends after the first chapter: no current quest, all finished, never the next student quest', () => {
  const v = playFirstLine(fullLine(), true);
  const st = { seen: [], accepted: [], done: [] };
  assert.equal(currentQuest(st, v).id, 'nevadafit');
  assert.deepEqual(newScrolls(1, st, v).map((q) => q.id), ['nevadafit']);
  assert.equal(firstChapterDone(v, st.done), false);
  st.done.push('nevadafit'); st.seen.push('nevadafit');
  assert.equal(currentQuest(st, v), null);
  assert.deepEqual(newScrolls(1, st, v), []);
  const prog = questProgress(st, v);
  assert.equal(prog.current, null);
  assert.equal(prog.doneCount, prog.total);
  assert.equal(firstChapterDone(v, st.done), true);
  // after a sign-up the full line goes on with the next quest, and NevadaFIT is not offered again
  const full = fullLine();
  const next = currentQuest(st, full);
  assert.notEqual(next.id, 'nevadafit');
  assert.equal(next.id, full[1].id);
});

test('a returning visitor whose server has NevadaFIT done is not offered it again', () => {
  const v = playFirstLine(fullLine(), true);
  const st = { seen: [], accepted: [], done: ['nevadafit'] }; // after mergeServerQuestsDone(year_state.questsDone)
  assert.equal(currentQuest(st, v), null);
  assert.deepEqual(newScrolls(1, st, v), []);
});

test('the Quest Complete card at the end of the first chapter: the soft "next", not a student\'s classes line', () => {
  _setOpenSignupForTests(true); _setStudentGateForTests(true);
  try {
    const ann = formatCompletion(NEVADAFIT_QUEST, null, { paid: true, xp: 60 });
    assert.match(ann.nextLine, /Attend classes/);
    const pf = playFirstCompletion(ann, openNet);
    assert.equal(pf.nextLine, 'Next: sign up free for classes, credits and more quests. Your progress comes with you.');
    assert.equal(pf.title, ann.title); assert.equal(pf.xpText, ann.xpText); assert.equal(pf.fact, ann.fact);
  } finally { _setOpenSignupForTests(false); _setStudentGateForTests(false); }
});

test('the visitor\'s Quests window: the quest and its state, then the soft "next" and the sign-up button', () => {
  const dom = setupDom();
  _setOpenSignupForTests(true); _setStudentGateForTests(true);
  try {
    const v = playFirstLine(fullLine(), true);
    let saved = 0, opened = null;
    const active = visitorQuestsPanel({ net: openNet, line: v, done: [], actionFor: () => 'Go to the John Mackay statue', onOpen: (q) => { opened = q.id; }, onSave: () => { saved++; } });
    dom.doc.body.append(active);
    const row = active.querySelector('.mmo-qrow');
    assert.ok(row.classList.contains('is-current'));
    assert.equal(row.querySelector('strong').textContent, 'NevadaFIT');
    assert.match(row.querySelector('span').textContent, /Go to the John Mackay statue/);
    row.click(); assert.equal(opened, 'nevadafit');
    assert.equal(active.querySelector('.mmo-qmore p').textContent, 'Next: classes, credits and more quests. Sign up free to keep going. Your progress comes with you.');
    const save = active.querySelector('.mmo-pf-save');
    assert.equal(save.textContent, 'Save my progress');
    save.click(); assert.equal(saved, 1);
    assert.doesNotMatch(JSON.stringify(active.textContent || ''), /for signed-in students|Quests are for/);

    const done = visitorQuestsPanel({ net: openNet, line: v, done: ['nevadafit'] });
    const drow = done.querySelector('.mmo-qrow');
    assert.ok(drow.classList.contains('is-done'));
    assert.equal(drow.querySelector('strong').textContent, 'NevadaFIT orientation: done');
    assert.equal(drow.querySelector('span').textContent, '+80 XP · +1 credit · +30 Wolf Bucks');

    const closedNet = { ...openNet, features: { ...openNet.features, openSignup: false } };
    const closed = visitorQuestsPanel({ net: closedNet, line: v, done: ['nevadafit'] });
    assert.equal(closed.querySelector('.mmo-qmore p').textContent, 'Next: classes, credits and more quests. Sign in with your UNR email to keep going. Your progress comes with you.');
    assert.equal(closed.querySelector('.mmo-pf-save').textContent, ENROLL_LABEL);
  } finally { _setOpenSignupForTests(false); _setStudentGateForTests(false); }
});

function fakeAcad() {
  const hs = {};
  return { on: (ev, f) => { (hs[ev] ||= []).push(f); }, emit: (ev, m) => { for (const f of hs[ev] || []) f(m); } };
}

test('a refused first-chapter claim (year_err visitor) puts the page back as before, once', () => {
  const acad = fakeAcad();
  const events = new EventTarget();
  let clock = 0, refused = 0;
  const w = watchPlayFirstClaims({ acad, events, isOn: () => true, onRefused: () => { refused++; }, now: () => clock });
  // a visitor refusal with no claim waiting (a talk claim): nothing
  acad.emit('error', { code: 'visitor' });
  assert.equal(refused, 0);
  // the claim, then the refusal
  events.dispatchEvent(new CustomEvent('quest', { detail: { id: 'nevadafit', state: 'done' } }));
  assert.equal(w.waiting.id, 'nevadafit');
  clock = 500;
  acad.emit('error', { code: 'visitor' });
  assert.equal(refused, 1);
  assert.equal(w.refused, true);
  acad.emit('error', { code: 'visitor' });
  assert.equal(refused, 1, 'once');
});

test('a paid claim, another quest, a late refusal or another code: nothing falls back', () => {
  const acad = fakeAcad();
  const events = new EventTarget();
  let clock = 0, refused = 0;
  const w = watchPlayFirstClaims({ acad, events, isOn: () => true, onRefused: () => { refused++; }, now: () => clock, windowMs: 15000 });
  const claim = (id) => events.dispatchEvent(new CustomEvent('quest', { detail: { id, state: 'done' } }));
  claim('nevadafit');
  acad.emit('reward', { kind: 'quest', id: 'nevadafit', xp: 80, credits: 1, silver: 30 });
  acad.emit('error', { code: 'visitor' });
  assert.equal(refused, 0, 'paid: a later visitor refusal is a talk claim\'s');
  claim('first-building');
  assert.equal(w.waiting, null, 'not a first-chapter quest');
  claim('nevadafit'); clock = 20000;
  acad.emit('error', { code: 'visitor' });
  assert.equal(refused, 0, 'too late to be this claim\'s answer');
  claim('nevadafit');
  acad.emit('error', { code: 'must_walk_to_quest', id: 'nevadafit' });
  assert.equal(refused, 0);
  const off = watchPlayFirstClaims({ acad: fakeAcad(), events: new EventTarget(), isOn: () => false });
  assert.equal(off.waiting, null);
});

// ---- the hooks in src/mmo/index.js: off = today ----

test('index.js: the play-first gate is visitorPlays(net) and nothing else; today\'s wall and tracker words are kept', () => {
  assert.match(INDEX, /const pfGate = playFirstGate\(\(\) => engine\.net\);/);
  assert.match(INDEX, /const firstChapter = \(\) => !pfOff && pfGate\(\);/);
  assert.match(INDEX, /const mayQuest = \(\) => canStudy\(engine\.net\) \|\| firstChapter\(\);/);
  // today's wall, unchanged, reached when the switch is off
  assert.ok(INDEX.includes("'Quests are for signed-in students. Sign up with any email to start classes and quests.'"));
  assert.ok(INDEX.includes("'Quests are for students signed in with a UNR e-mail.'"));
  assert.ok(INDEX.includes("firstChapter() ? trackerLine(engine.net) : 'More quests coming'"));
  // year chapters, hunt pickups, the year tick and the year engine's samples stay closed to visitors
  assert.match(INDEX, /engine\._visitorNoQuests = \(\) => !canStudy\(engine\.net\);/);
  assert.match(INDEX, /engine\._visitorNoQuests = \(\) => !canStudy\(engine\.net\) \|\| augustAwayHold\(\);/);
  assert.match(INDEX, /if \(!engine\.playing \|\| !canStudy\(engine\.net\) \|\| pendingNext \|\| !guideReady\) return false;/, 'ensureActiveYearChapter');
  assert.match(INDEX, /if \(!canStudy\(engine\.net\)\) \{\n\s+if \(m\.seq != null\)/, 'onPickup');
  assert.match(INDEX, /if \(!detail\) return;\n\s+if \(!canStudy\(engine\.net\)\) return;/, 'the year tick');
  assert.match(INDEX, /const runningYearNow = \(\) => \(firstChapter\(\) \? null : /, 'no running year chapter for a visitor');
});

test('the gate is visitorPlays(net), kept only over a reconnect\'s welcome clear', () => {
  _setOpenSignupForTests(true); _setStudentGateForTests(true);
  try {
    const net = { selfId: 1, features: { playFirst: true, auth: true, openSignup: true }, student: null };
    const gate = playFirstGate(() => net);
    assert.equal(gate(), false, 'unknown at first: as today');
    net.student = { gate: true, student: false };
    assert.equal(gate(), true);
    net.student = null; // the welcome clear
    assert.equal(gate(), true, 'kept over the gap');
    net.features = { auth: true, openSignup: true }; // the server now says no PLAY_FIRST
    assert.equal(gate(), false);
    net.features = { playFirst: true, auth: true, openSignup: true };
    net.student = { gate: true, student: false };
    assert.equal(gate(), true);
    net.student = { gate: true, student: true }; // signed up
    assert.equal(gate(), false);
    net.student = null;
    assert.equal(gate(), false, 'a student is never kept as a visitor');
  } finally { _setOpenSignupForTests(false); _setStudentGateForTests(false); }
});
