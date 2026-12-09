import test from 'node:test';
import assert from 'node:assert/strict';
import { createDialogModel, normalizePage, isPage, MAX_CHOICES, LEAVE_FROM_START_M, LEAVE_FROM_PERSON_M } from './model.js';
import { registerNpcAction, runNpcAction, hasNpcAction } from './actions.js';

const bye = { label: 'Goodbye' };
const conv = (page, extra = {}) => ({ id: 'who', name: 'Rosa', title: 'Market keeper', page, ...extra });

test('a page keeps at most nine labelled choices and always has a way out', () => {
  const many = { text: 'x', choices: Array.from({ length: 12 }, (_, i) => ({ label: `c${i}` })) };
  assert.equal(normalizePage(many).choices.length, MAX_CHOICES);
  assert.deepEqual(normalizePage({ text: 'x', choices: [{ label: '' }, { label: '   ' }, null, 'no', { sub: 'only' }] }).choices.map((c) => c.label), ['Goodbye']);
  assert.deepEqual(normalizePage({ text: 'x' }).choices.map((c) => c.label), ['Goodbye']);
  assert.equal(normalizePage(null), null);
  assert.equal(normalizePage({}), null);
  assert.equal(normalizePage(Promise.resolve({ text: 'x' })), null);
  assert.equal(isPage({ choices: [] }), true);
  assert.equal(isPage(true), false);
});

test('a card keeps only well-formed rows and clamps its stars', () => {
  const p = normalizePage({ text: 'x', card: { title: 'T', stars: 9.4, rows: [['Where', 'Hall'], ['bad'], 'no', ['', 'x'], ['N', 3]] } });
  assert.deepEqual(p.card.rows, [['Where', 'Hall'], ['N', '3']]);
  assert.equal(p.card.stars, 5);
  assert.equal(normalizePage({ text: 'x', card: {} }).card, null);
  assert.equal(normalizePage({ text: 'x', card: { stars: 0 } }).card.stars, 0);
});

test('open shows the first page; a choice shows the next page, closes, or is refused', () => {
  let changes = 0;
  const m = createDialogModel({ onChange: () => { changes++; } });
  assert.equal(m.open(null), false);
  assert.equal(m.open({ name: 'x' }), false);
  assert.equal(m.isOpen, false);
  const second = { text: 'second', choices: [bye] };
  assert.equal(m.open(conv({ text: 'first', choices: [{ label: 'Go on', run: () => second }, { label: 'Stay', run: () => null }, bye] })), true);
  assert.equal(m.isOpen, true);
  assert.equal(m.page.text, 'first');
  assert.equal(m.conversation.name, 'Rosa');
  assert.equal(m.choose(7), false);
  assert.equal(m.choose(0), true);
  assert.equal(m.page.text, 'second');
  assert.equal(m.choose(0), true); // no run: close
  assert.equal(m.isOpen, false);
  assert.equal(m.choose(0), false);
  assert.ok(changes >= 3);
});

test('a choice that returns something that is not a page closes the box', () => {
  for (const ret of [null, undefined, true, 0, 'text', []]) {
    const m = createDialogModel();
    m.open(conv({ text: 'a', choices: [{ label: 'x', run: () => ret }] }));
    m.choose(0);
    assert.equal(m.isOpen, false, `returned ${JSON.stringify(ret)}`);
  }
});

test('a choice that throws leaves the page as it is and reports the error', () => {
  const errors = [];
  const m = createDialogModel({ onError: (e) => errors.push(e) });
  m.open(conv({ text: 'a', choices: [{ label: 'x', run: () => { throw new Error('boom'); } }] }));
  assert.equal(m.choose(0), true);
  assert.equal(m.isOpen, true);
  assert.equal(m.page.text, 'a');
  assert.equal(errors.length, 1);
});

test('a choice may answer later; a late answer never touches a box that moved on', async () => {
  const m = createDialogModel();
  let release;
  m.open(conv({ text: 'a', choices: [{ label: 'x', run: () => new Promise((r) => { release = r; }) }] }));
  m.choose(0);
  assert.equal(m.page.text, 'a'); // the page stays while the promise is pending
  release({ text: 'later', choices: [bye] });
  await new Promise((r) => setImmediate(r));
  assert.equal(m.page.text, 'later');

  // the box is opened on someone else before the answer arrives: the answer is dropped
  let release2;
  m.open(conv({ text: 'b', choices: [{ label: 'x', run: () => new Promise((r) => { release2 = r; }) }] }));
  m.choose(0);
  m.open(conv({ text: 'other', choices: [bye] }, { id: 'other' }));
  release2(null);
  await new Promise((r) => setImmediate(r));
  assert.equal(m.isOpen, true);
  assert.equal(m.page.text, 'other');

  // a rejection leaves the page and is reported
  const errors = [];
  const m2 = createDialogModel({ onError: (e) => errors.push(e) });
  m2.open(conv({ text: 'c', choices: [{ label: 'x', run: () => Promise.reject(new Error('no')) }] }));
  m2.choose(0);
  await new Promise((r) => setImmediate(r));
  assert.equal(m2.page.text, 'c');
  assert.equal(errors.length, 1);
});

test('a choice that opens another conversation and returns null does not close the new one', () => {
  const m = createDialogModel();
  m.open(conv({ text: 'a', choices: [{ label: 'x', run: () => { m.open(conv({ text: 'new', choices: [bye] }, { id: 'n' })); return null; } }] }));
  m.choose(0);
  assert.equal(m.isOpen, true);
  assert.equal(m.page.text, 'new');
});

test('keys: numbers choose, arrows move the focus, Enter and Space run the focus, Esc closes, E is kept', () => {
  const ran = [];
  const page = () => ({ text: 'a', choices: [{ label: 'one', run: () => { ran.push(1); return page(); } }, { label: 'two', run: () => { ran.push(2); return page(); } }, bye] });
  const m = createDialogModel();
  assert.equal(m.key({ key: '1' }), false); // closed: nothing is taken
  m.open(conv(page()));
  assert.equal(m.key({ key: '2' }), true);
  assert.deepEqual(ran, [2]);
  assert.equal(m.key({ key: '4' }), false); // the page has three choices: 4 is left to the game
  assert.equal(m.key({ key: '0' }), false);
  assert.equal(m.key({ key: 'Enter' }), true); // no focus yet: kept (no chat line, no jump), and nothing runs
  assert.equal(m.key({ key: ' ' }), true);
  assert.deepEqual(ran, [2]);
  assert.equal(m.page.text, 'a');
  assert.equal(m.key({ key: 'ArrowUp' }), true);
  assert.equal(m.focus, 2); // Up from no focus lands on the last choice
  assert.equal(m.key({ key: 'ArrowDown' }), true);
  assert.equal(m.focus, 0); // and wraps
  assert.equal(m.key({ key: 'ArrowDown' }), true);
  assert.equal(m.focus, 1);
  assert.equal(m.key({ key: 'Enter' }), true);
  assert.deepEqual(ran, [2, 2]);
  assert.equal(m.focus, -1); // a new page starts without a focus
  assert.equal(m.key({ key: 'e', code: 'KeyE' }), true);
  assert.equal(m.isOpen, true);
  assert.equal(m.key({ key: 'w', code: 'KeyW' }), false); // walking is the game's
  assert.equal(m.key({ key: '1', ctrlKey: true }), false);
  assert.equal(m.key({ key: '1', metaKey: true }), false);
  assert.equal(m.key({ key: '1', altKey: true }), false);
  assert.equal(m.key({ key: '1', inField: true }), false);
  assert.equal(m.key({ key: 'Escape', inField: true }), false);
  assert.deepEqual(ran, [2, 2]);
  assert.equal(m.key({ key: 'Escape' }), true);
  assert.equal(m.isOpen, false);
});

test('walking away closes the box: from where the player stood, or from the person', () => {
  const m = createDialogModel();
  m.open(conv({ text: 'a', choices: [bye] }, { at: { x: 2, z: 0 } }), { x: 0, z: 0 });
  assert.equal(m.moved({ x: LEAVE_FROM_START_M - 0.1, z: 0 }), false);
  assert.equal(m.moved(null), false);
  assert.equal(m.moved({ x: NaN, z: 0 }), false);
  assert.equal(m.isOpen, true);
  assert.equal(m.moved({ x: -(LEAVE_FROM_START_M + 0.1), z: 0 }), true);
  assert.equal(m.isOpen, false);

  // no start position known (opened before the player existed): the person's place still closes it
  m.open(conv({ text: 'a', choices: [bye] }, { at: { x: 0, z: 0 } }), null);
  assert.equal(m.moved({ x: LEAVE_FROM_PERSON_M - 0.1, z: 0 }), false);
  assert.equal(m.moved({ x: LEAVE_FROM_PERSON_M + 0.1, z: 0 }), true);

  // neither known: the box stays until it is closed
  m.open(conv({ text: 'a', choices: [bye] }), null);
  assert.equal(m.moved({ x: 500, z: 500 }), false);
  assert.equal(m.isOpen, true);
});

test('named actions: one handler per name, false without one, errors are contained', async () => {
  assert.equal(hasNpcAction('t-open'), false);
  assert.equal(runNpcAction('t-open', {}), false);
  const seen = [];
  const off1 = registerNpcAction('t-open', (ctx) => { seen.push(ctx.tab); return true; });
  assert.equal(hasNpcAction('t-open'), true);
  assert.equal(runNpcAction('t-open', { tab: 'buy' }), true);
  const off2 = registerNpcAction('t-open', () => false); // replaces the first
  assert.equal(runNpcAction('t-open', { tab: 'sell' }), false);
  assert.deepEqual(seen, ['buy']);
  off1(); // the first handler is no longer registered: removing it must not remove the second
  assert.equal(hasNpcAction('t-open'), true);
  off2();
  assert.equal(hasNpcAction('t-open'), false);

  const origError = console.error; const errs = []; console.error = (...a) => errs.push(a);
  try {
    const off3 = registerNpcAction('t-throw', () => { throw new Error('boom'); });
    assert.equal(runNpcAction('t-throw'), false);
    off3();
    const off4 = registerNpcAction('t-later', () => Promise.reject(new Error('late')));
    assert.equal(runNpcAction('t-later'), true); // a promise means the feature took over
    await new Promise((r) => setImmediate(r));
    off4();
    assert.equal(errs.length, 2);
  } finally { console.error = origError; }

  assert.throws(() => registerNpcAction('', () => true), TypeError);
  assert.throws(() => registerNpcAction('9lives', () => true), TypeError);
  assert.throws(() => registerNpcAction('has space', () => true), TypeError);
  assert.throws(() => registerNpcAction('ok', 'not a function'), TypeError);
});

test('a late answer never touches a later page of the same conversation', async () => {
  for (const late of [null, { text: 'stale', choices: [bye] }]) {
    const m = createDialogModel();
    let release;
    const slow = new Promise((r) => { release = r; });
    m.open(conv({ text: 'page 1', choices: [{ label: 'slow', run: () => slow }, { label: 'next', run: () => ({ text: 'page 2', choices: [{ label: 'stay', run: () => ({ text: 'page 3', choices: [bye] }) }] }) }] }));
    m.choose(0);
    assert.equal(m.page.text, 'page 1', 'the page stays while the answer is awaited');
    m.choose(1);
    assert.equal(m.page.text, 'page 2');
    release(late);
    await new Promise((r) => setImmediate(r));
    assert.equal(m.isOpen, true, 'the late answer must not close the later page');
    assert.equal(m.page.text, 'page 2');
  }
  // the same slow choice pressed twice: only the second answer counts
  const m = createDialogModel();
  const gates = [];
  m.open(conv({ text: 'a', choices: [{ label: 'slow', run: () => new Promise((r) => gates.push(r)) }] }));
  m.choose(0); m.choose(0);
  gates[0]({ text: 'first', choices: [bye] });
  await new Promise((r) => setImmediate(r));
  assert.equal(m.page.text, 'a');
  gates[1]({ text: 'second', choices: [bye] });
  await new Promise((r) => setImmediate(r));
  assert.equal(m.page.text, 'second');
});

test('a choice that returns something no page can be made of leaves the page and reports it', () => {
  const errors = [];
  const m = createDialogModel({ onError: (e) => errors.push(e) });
  const evilThen = {}; Object.defineProperty(evilThen, 'then', { get() { throw new Error('getter'); } });
  m.open(conv({ text: 'a', choices: [
    { label: 'bad card', run: () => ({ text: 'p2', card: { rows: [['k', Object.create(null)]] }, choices: [bye] }) },
    { label: 'bad then', run: () => evilThen },
  ] }));
  assert.doesNotThrow(() => m.choose(0));
  assert.doesNotThrow(() => m.choose(1));
  assert.equal(m.isOpen, true);
  assert.equal(m.page.text, 'a');
  assert.equal(errors.length, 2);
});

test('keys: a held key chooses once; E is read by its place on the keyboard', () => {
  const ran = [];
  const m = createDialogModel();
  const p2 = { text: 'two', choices: [{ label: 'again', run: () => { ran.push('p2'); return null; } }] };
  m.open(conv({ text: 'one', choices: [{ label: 'go', run: () => { ran.push('p1'); return p2; } }] }));
  assert.equal(m.key({ key: '1', code: 'Digit1' }), true);
  assert.equal(m.key({ key: '1', code: 'Digit1', repeat: true }), true, 'the repeat is kept from the game');
  assert.deepEqual(ran, ['p1'], 'and chooses nothing on the next page');
  assert.equal(m.page.text, 'two');
  m.key({ key: 'ArrowDown' });
  assert.equal(m.key({ key: 'Enter', repeat: true }), true);
  assert.equal(m.key({ key: ' ', code: 'Space', repeat: true }), true);
  assert.deepEqual(ran, ['p1']);
  assert.equal(m.key({ key: 'Enter' }), true);
  assert.deepEqual(ran, ['p1', 'p2']);

  m.open(conv({ text: 'one', choices: [bye] }));
  assert.equal(m.key({ key: 'e', code: 'KeyE' }), true);
  assert.equal(m.key({ key: '.', code: 'KeyE' }), true, 'another layout: the Talk key is still the key at that place');
  assert.equal(m.key({ key: 'e', code: 'KeyD' }), false, 'another layout: the letter e on a walk key is left to the game');
  assert.equal(m.key({ key: 'E' }), true, 'no code at all: the letter decides');
  assert.equal(m.isOpen, true);
});

test('named actions: the same function registered twice is two registrations', () => {
  const fn = () => true;
  const off1 = registerNpcAction('t-twice', fn);
  const off2 = registerNpcAction('t-twice', fn);
  off1();
  assert.equal(hasNpcAction('t-twice'), true, 'the earlier remover must not remove the later registration');
  assert.equal(runNpcAction('t-twice'), true);
  off2();
  assert.equal(hasNpcAction('t-twice'), false);
});
