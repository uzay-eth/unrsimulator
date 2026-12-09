import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDialogModel, normalizePage, isPage, MAX_CHOICES, LEAVE_FROM_START_M, LEAVE_FROM_PERSON_M } from './model.js';
import { registerNpcAction, runNpcAction, hasNpcAction, npcActionHandler } from './actions.js';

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
  assert.equal(typeof npcActionHandler('t-open'), 'function');
  off2();
  assert.equal(hasNpcAction('t-open'), false);
  assert.equal(npcActionHandler('t-open'), null);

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
  // the space bar is the space bar whatever text the browser reports for it (an input method may report "Process")
  assert.equal(m.key({ key: 'Process', code: 'Space' }), true, 'kept: the game reads Space by its place and would jump');
  assert.equal(m.key({ key: 'Process', code: 'KeyA' }), false);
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

test('phone dialog margins read .unr-ui touch-footprint variables and stay clear of stick and buttons', () => {
  const ui = readFileSync(new URL('../ui/ui.css', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./npcdialog.css', import.meta.url), 'utf8');
  const vars = (block) => Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const px = (expr, v) => {
    const e = expr
      .replace(/var\((--[\w-]+)(?:,\s*([^)]+))?\)/g, (_, n, fb) => `(${px(v[n] ?? fb, v)})`)
      .replace(/\bmax\(/g, 'Math.max(')
      .replace(/calc/g, '')
      .replace(/px/g, '');
    assert.match(e, /^[\d\s+*(),.Mathmax]+$/, `unexpected token in ${e}`);
    return Function(`"use strict"; return (${e});`)();
  };
  const base = vars(ui.match(/\/\* -+ touch controls -+ \*\/[\s\S]*?\n\.unr-ui \{([\s\S]*?)\n\}/)[1]);
  const narrow = { ...base, ...vars(ui.match(/@media \(max-width: 340px\) and \(orientation: portrait\) \{ \.unr-ui \{([^}]*)\}/)[1]) };
  const short = { ...base, ...vars(ui.match(/@media \(max-height: 420px\) \{\s*\.unr-ui \{([^}]*)\}/)[1]) };

  const bottomExpr = css.match(/\.unr-ui\.compact \.npcdlg,\s*\.npcdlg\.is-touch\s*\{[\s\S]*?--npcdlg-bottom:\s*([^;]+);/)[1];
  const landBlock = css.match(/@media \(orientation: landscape\) and \(max-height: 520px\) and \(min-width: 740px\)\s*\{[\s\S]*?\.unr-ui\.compact \.npcdlg,\s*\.npcdlg\.is-touch\s*\{([\s\S]*?)\}/)[1];
  const leftExpr = landBlock.match(/left:\s*([^;]+);/)[1];
  const rightExpr = landBlock.match(/right:\s*([^;]+);/)[1];

  assert.match(bottomExpr, /var\(--touch-stick-h/, 'upright bottom reads --touch-stick-h');
  assert.match(bottomExpr, /var\(--touch-btns-h/, 'upright bottom reads --touch-btns-h');
  assert.match(leftExpr, /var\(--touch-stick-w/, 'landscape left reads --touch-stick-w');
  assert.match(rightExpr, /var\(--touch-btns-w/, 'landscape right reads --touch-btns-w');

  for (const [name, v] of [['full', base], ['narrow', narrow], ['short', short]]) {
    const env = { ...v, '--sal': '0px', '--sar': '0px' };
    const stickH = px(v['--touch-stick-h'], v);
    const btnsH = px(v['--touch-btns-h'], v);
    const stickW = px(v['--touch-stick-w'], v);
    const btnsW = px(v['--touch-btns-w'], v);
    const bottom = px(bottomExpr, env);
    const left = px(leftExpr, env);
    const right = px(rightExpr, env);
    assert.ok(bottom > Math.max(stickH, btnsH), `${name}: bottom ${bottom} clears touch heights (${stickH}, ${btnsH})`);
    assert.ok(left >= stickW + 12, `${name}: landscape left ${left} clears stick width ${stickW}`);
    assert.ok(right >= btnsW + 12, `${name}: landscape right ${right} clears buttons width ${btnsW}`);
    assert.ok(740 - left - right >= 250, `${name}: landscape box width ${740 - left - right} at 740 px is readable`);
  }
});

test('dialog CSS keeps the panel opaque, hides the building course bar while open, and leaves room for phone detail cards', () => {
  const css = readFileSync(new URL('./npcdialog.css', import.meta.url), 'utf8');
  assert.match(css, /\.npcdlg\s*\{[\s\S]*?background:\s*#0b121e;/, 'desktop dialog background is opaque');
  assert.match(css, /\.unr-ui\.compact \.npcdlg,\s*\.npcdlg\.is-touch\s*\{[\s\S]*?background:\s*#0b121e;/, 'phone dialog background is opaque');
  assert.match(css, /\.npcdlg-open[^{]*\.yr-bldg-bar[^{]*\{[^}]*visibility:\s*hidden/, 'building course card is hidden while dialog is open');
  assert.match(css, /:has\(\.npcdlg-card:not\(\[hidden\]\)\)\s+\.npcdlg-choices\s*\{[\s\S]*?max-height:/, 'phone choices cap height when a card is visible');
});
