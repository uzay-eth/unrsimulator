// Every error code of the protocol has plain-English text; the session hint maps YEAR's lesson errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CREDITS_120 } from '../../shared/academics.js';
import { ERROR_TEXT, NO_USE_REASON, errorText } from './errors.js';
import { fakeNet, fakeYear } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';
import { marketErrorText } from './market-errors.js';
import { addErrorText } from './errors.js';

const CODES = ['needs_major', 'not_enrolled', 'prereq_required', 'load_full', 'not_at_place', 'must_walk', 'too_soon_at_place',
  'task_too_soon', 'no_task', 'bag_full', 'pending_full', 'no_use', 'not_tradeable', 'bound', 'worn', 'signed_in_only',
  'level_required', 'not_enough_silver', 'lesson_active', 'needs_pass', 'rate', 'internal', 'visitor'];

test('every protocol error code has its own plain-English text', () => {
  const seen = new Set();
  for (const code of CODES) {
    assert.ok(Object.hasOwn(ERROR_TEXT, code), code + ' has text');
    const t = errorText(code);
    assert.ok(typeof t === 'string' && t.length > 8, code);
    assert.doesNotMatch(t, /_/, code + ' text shows no code');
    if (code !== 'internal') assert.notEqual(t, ERROR_TEXT.internal, code + ' is not the fallback');
    seen.add(t);
  }
  assert.equal(seen.size, CODES.length, 'no two codes share a text');
  assert.equal(errorText('needs_pass', { deptId: 'nursing' }), 'Read a Nursing Skill Book first.');
  assert.equal(errorText('needs_pass', { courseId: 'journalism-2' }), 'Read a Journalism Skill Book first.');
  assert.equal(errorText('not_enrolled'), 'Enrol in this course first.');
  assert.match(errorText('prereq_required', { courseId: 'cse-3', credits120: false }), /Finish CSE 2/);
  assert.match(errorText('prereq_required', { courseId: 'cse-3', credits120: true }), /Finish CS 302/);
  assert.match(errorText('prereq_required', { courseId: 'cse-3' }), DEFAULT_CREDITS_120 ? /Finish CS 302/ : /Finish CSE 2/);
  assert.match(errorText('no_use', { reason: 'enough_passes' }), /enough of these books/);
  assert.equal(errorText('something_new'), ERROR_TEXT.internal);
});

// Every code the server can send, as spec 9 lists it ("Error codes (every `code` the server sends in an econ_result)")
// at c78a97b1 (as at c190f142), checked against a grep of the server there:
//   for f in admin boot index market store; do git show c78a97b1:server/econ/$f.js; done > srv.js
//   grep -oE "(fail|code:)\s*\(?\s*'[a-z_]+'" srv.js | grep -oE "'[a-z_]+'" | sort -u
//   grep -oE "\? *'[a-z_]+' *: *'[a-z_]+'" srv.js        -> must_walk (beside not_at_place); bound, worn (beside no_item)
//   grep -nE "return '[a-z]+(_[a-z]+)+'" srv.js         -> the enrolment and market rules fail(rule) returns
// stale_req is new there (the same req done more than 7 days ago; nothing happened), with spec 9's own sentence.
// The market's codes come from market-errors.js, which the market chunk adds (as install.js does).
const SPEC9 = {
  enrolment: ['needs_major', 'not_enrolled', 'course_already_completed', 'prereq_required', 'dept_enrolled', 'load_full', 'lesson_active'],
  tasks: ['not_at_place', 'must_walk', 'too_soon_at_place', 'task_too_soon', 'no_task'],
  items: ['bag_full', 'pending_full', 'no_item', 'no_use', 'bad_slot', 'not_tradeable', 'bound', 'worn'],
  shops: ['daily_cap', 'not_in_rack', 'page_max', 'silver_cap', 'not_enough_silver'],
  market: ['signed_in_only', 'level_required', 'account_too_new', 'tasks_required', 'price_band', 'listing_cap', 'listing_gone',
    'price_changed', 'self_buy', 'market_readonly', 'needs_pass'],
  anyone: ['visitor', 'retired', 'bad_args', 'rate', 'internal', 'stale_req'],
};
const GREPPED = ['bad_args', 'bad_slot', 'bag_full', 'bound', 'daily_cap', 'internal', 'lesson_active', 'listing_cap', 'listing_gone',
  'market_readonly', 'needs_major', 'needs_pass', 'no_item', 'no_task', 'no_use', 'not_at_place', 'not_enough_silver', 'not_enrolled',
  'not_in_rack', 'not_tradeable', 'page_max', 'pending_full', 'price_band', 'price_changed', 'rate', 'retired', 'self_buy', 'silver_cap',
  'task_too_soon', 'too_soon_at_place', 'visitor', 'worn', 'must_walk', 'signed_in_only', 'level_required', 'account_too_new',
  'tasks_required', 'course_already_completed', 'prereq_required', 'dept_enrolled', 'load_full', 'stale_req'];
const SERVER_CODES = [...new Set(Object.values(SPEC9).flat())].filter((c) => !SPEC9.market.includes(c) || ERROR_TEXT[c]);
const ALL_CODES = [...new Set([...Object.values(SPEC9).flat(), ...GREPPED])].sort();

test('every code the server can send has its own sentence (spec 9 and the server grep; the market chunk loaded)', () => {
  for (const c of GREPPED) assert.ok(Object.values(SPEC9).flat().includes(c), `${c} (grepped from the server) is in spec 9`);
  const off = addErrorText(marketErrorText);
  try {
    const texts = new Map();
    for (const code of ALL_CODES) {
      const t = errorText(code);
      assert.ok(typeof t === 'string' && t.length > 8, code);
      if (code !== 'internal') assert.notEqual(t, ERROR_TEXT.internal, code + ' has its own sentence, not the fallback');
      assert.doesNotMatch(t, /_/, code + ' shows no code');
      assert.ok(!texts.has(t), `${code} shares its text with ${texts.get(t)}`);
      texts.set(t, code);
    }
    assert.equal(texts.size, ALL_CODES.length);
  } finally { off(); }
});

test('daily_cap: the counter says its limit and how many books it still takes today', () => {
  assert.equal(errorText('daily_cap', { t: 'econ_counter_sell', left: 2 }), 'The counter takes 6 books a day; 2 left today.');
  assert.equal(errorText('daily_cap', { left: 5 }), 'The counter takes 6 books a day; 5 left today.');
  assert.equal(errorText('daily_cap', { left: 0 }), 'The counter takes 6 books a day. Come back tomorrow.');
  assert.equal(errorText('daily_cap'), 'The counter takes 6 books a day. Come back tomorrow.');
  assert.equal(errorText('daily_cap', { left: -1 }), ERROR_TEXT.daily_cap);
  assert.equal(errorText('daily_cap', { left: 'x' }), ERROR_TEXT.daily_cap);
  assert.equal(errorText('stale_req'), 'That was already done earlier, so nothing changed.', 'spec 9\'s client sentence');
});
const SERVER_NO_USE = ['enough_passes', 'grandfathered', 'no_sessions_left', 'not_book', 'not_container', 'not_enrolled',
  'not_wear', 'unknown'];

test('every server code and no_use reason has its own sentence; the internal one only for unknown codes', () => {
  const texts = new Map();
  for (const code of new Set([...SERVER_CODES, ...CODES].filter((c) => Object.hasOwn(ERROR_TEXT, c)))) {
    assert.ok(Object.hasOwn(ERROR_TEXT, code), code + ' has its own entry');
    const t = errorText(code);
    if (code !== 'internal') assert.notEqual(t, ERROR_TEXT.internal, code + ' does not fall back to the internal text');
    assert.doesNotMatch(t, /_/, code);
    assert.ok(!texts.has(t), `${code} shares its text with ${texts.get(t)}`);
    texts.set(t, code);
  }
  assert.equal(errorText('retired'), 'Still loading your save, try again in a moment.');
  assert.equal(errorText('dept_enrolled'), 'You already have a course in this department. Drop it before enrolling in another.');
  assert.equal(errorText('dept_enrolled', { courseId: 'cse-2' }), 'You already have a CSE course. Drop it before enrolling in another CSE course.');
  assert.equal(errorText('dept_enrolled', { courseId: 'english-5', credits120: true }), 'You already have a English course. Drop it before enrolling in another English course.');
  assert.equal(errorText('needs_pass', { courseId: 'english-5', credits120: true }), 'Read a English Skill Book first.');
  assert.match(errorText('not_enrolled', { courseId: 'english-5', credits120: true }), /Enrol in ENG 102 \(/);
  const reasons = new Map();
  for (const reason of SERVER_NO_USE) {
    assert.ok(Object.hasOwn(NO_USE_REASON, reason), reason);
    const t = errorText('no_use', { reason });
    assert.notEqual(t, ERROR_TEXT.no_use, reason + ' has its own sentence');
    assert.ok(!reasons.has(t) && !texts.has(t), reason + ' text is unique');
    reasons.set(t, reason);
  }
  assert.equal(errorText('no_use', { reason: 'not_wear' }), 'Only clothes can be worn.');
  assert.equal(errorText('no_use'), ERROR_TEXT.no_use);
  assert.equal(errorText('brand_new_code'), ERROR_TEXT.internal);
  assert.equal(errorText(undefined), ERROR_TEXT.internal);
});

test('every econ_task refusal (spec 9, v3) has a sentence that names no day limit', () => {
  const TASK_REFUSALS = ['task_too_soon', 'no_task', 'not_at_place', 'must_walk', 'too_soon_at_place', 'needs_major', 'pending_full',
    'visitor', 'bad_args', 'rate'];
  for (const code of TASK_REFUSALS) {
    assert.ok(Object.hasOwn(ERROR_TEXT, code), code);
    const t = errorText(code, { t: 'econ_task', taskId: 4 });
    assert.notEqual(t, ERROR_TEXT.internal, code);
    assert.doesNotMatch(t, /today|tomorrow|left today|daily|come back/i, code);
  }
  assert.equal(Object.hasOwn(ERROR_TEXT, 'task_done'), false);
  assert.equal(errorText('task_too_soon', { retryMs: 11_200 }), 'One study task at a time: the next one opens in 12 s.');
  assert.equal(errorText('task_too_soon', { retryMs: 0 }), 'One study task at a time: the next one opens in a few seconds.');
  assert.equal(errorText('task_too_soon'), 'One study task at a time: the next one opens in a few seconds.');
  assert.equal(errorText('not_at_place', { place: 'Mathewson-IGT Knowledge Center' }), 'Walk to Mathewson-IGT Knowledge Center first.');
  assert.equal(errorText('not_at_place'), 'Walk to the task place first.');
  assert.equal(errorText('no_task'), 'That study task is already done. Pick another one from the list.');
  assert.equal(errorText('needs_major'), 'Declare your major first (from Level 5).');
});

test('session hint: YEAR lesson start answers needs_pass / not_enrolled with the ECON text', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'nursing' });
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: year, places: [], getPlayer: () => null }, ui, { doc: dom.doc, win: dom.win });
  year.error({ t: 'year_err', code: 'needs_pass', deptId: 'nursing' });
  assert.deepEqual(toasts, [], 'nothing while ECON is not on');
  net.recv({ t: 'econ_cfg', on: true });
  year.error({ t: 'year_err', code: 'needs_pass', deptId: 'nursing' });
  year.error({ t: 'year_err', code: 'not_enrolled' });
  year.error({ t: 'year_err', code: 'cooldown' });
  assert.deepEqual(toasts, ['Read a Nursing Skill Book first.', 'Enrol in this course first.']);
  econ.dispose();
});
