// The money is called Wolf Bucks: no player-visible ECON text says "Silver", and one of it is
// "1 Wolf Buck". Internal names stay (state.silver, not_enough_silver / silver_cap, .econ-silver). Two guards:
//   1. the source: every string and template literal in the non-test src/econ/*.js files and shared/econ.js (a
//      template's ${'literal'} is read into its text; 'a' + 'b' of two literals is read as one), and every CSS
//      content: value, is free of the word silver in any case. The only exceptions are an explicit list of internal
//      names (NAMES below); the result field 'silver' only as install.js reads it, amt('silver'). Strings built at run
//      time from other variables are out of scope here: the screen guard is the check for those.
//   2. the screen: inventory (with Joe's, pages, dialogs), Market (all four tabs, buy / cancel dialogs, Sell lines),
//      dock, Character sections, live toasts and every error sentence, rendered on the test DOM. Each node's own text
//      is read on its own line (never glued to its neighbour's), with its aria-label, title, placeholder and alt, as
//      attributes and as properties.
// No client file but money.js formats money: none imports formatSilver / formatMoney from shared/econ.js.
// The short label WB is painted by CSS in two places only (market.css), from data-money-short; checked here too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { MONEY_SHORT, OWNER_ANSWERS, formatMoney, formatSilver } from '../../shared/econ.js';
import { amount, fillMoney, money, moneyEl, moneyName, moneyNameOne, moneyRange, moneyShort, moneyUnit } from './money.js';
import { ERROR_TEXT, NO_USE_REASON, errorText } from './errors.js';
import { MARKET_ERROR_TEXT, MARKET_WHY_TEXT, marketErrorText, marketWhyText } from './market-errors.js';
import { soldText, awayText, WALK_TEXT, READONLY_TEXT } from './market.js';
import { marketOkText } from './market-install.js';
import { installEcon, okText, SESSION_CHEST_TEXT } from './install.js';
import { fakeNet, fakeYear, econState, item, AT_BOARD } from './testkit.mjs';
import { setupDom } from './testdom.mjs';

const SILVER = /\bsilver\b(?!\s+core\b)/i;
// "1 Wolf Bucks", and a mass-noun leftover ("that much Wolf Bucks", "less of your Wolf Bucks")
const WRONG_FORM = /\b1 Wolf Bucks\b|\b(much|less|little)\s+(of\s+)?(your\s+)?Wolf Bucks/;
const DIR = new URL('./', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, DIR), 'utf8');

/**
 * The text of every string and template literal in JS source (comments skipped, ${...} scanned as code, regex
 * literals skipped). A small scanner, enough for this code base's style.
 */
export function literals(src) {
  const out = [];
  let i = 0;
  const n = src.length;
  let prev = ''; // last significant char, to tell a regex literal from a division
  function str(q) {
    let s = '';
    i++;
    while (i < n && src[i] !== q) { if (src[i] === '\\') { s += src[i + 1]; i += 2; } else s += src[i++]; }
    i++;
    out.push(s);
  }
  function tmpl() {
    let s = '';
    i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        // ${'silver'}: a literal alone in the expression is part of the sentence
        const lit = /^\$\{\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*\}/.exec(src.slice(i, i + 200));
        if (lit) { s += lit[2]; i += lit[0].length; continue; }
        s += '\u0000'; // an expression: the text around it is still one sentence
        i += 2;
        code(1);
        continue;
      }
      s += src[i++];
    }
    i++;
    out.push(s);
  }
  function regex() {
    i++;
    let cls = false;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '[') cls = true; else if (c === ']') cls = false;
      else if (c === '/' && !cls) { i++; break; }
      i++;
    }
    while (/[a-z]/i.test(src[i] || '')) i++;
  }
  // 'Sil' + 'ver': a literal followed by + and another literal is read as one string (the two pushed are merged)
  function join() {
    const m = /^\s*\+\s*(?=['"`])/.exec(src.slice(i, i + 40));
    if (!m) return;
    const before = out.length;
    i += m[0].length;
    if (src[i] === '`') tmpl(); else str(src[i]);
    if (out.length === before + 1) { const b = out.pop(); out[out.length - 1] += b; }
    join();
  }
  function code(depth) {
    while (i < n) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
      if (c === "'" || c === '"') { str(c); prev = 'a'; join(); continue; }
      if (c === '`') { tmpl(); prev = 'a'; join(); continue; }
      if (c === '/' && (prev === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /\b(return|typeof|case)$/.test(src.slice(Math.max(0, i - 8), i).trimEnd()))) { regex(); prev = 'a'; continue; }
      if (depth && c === '{') depth++;
      if (depth && c === '}') { depth--; if (depth === 0) { i++; return; } }
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  code(0);
  return out;
}
/**
 * The internal names that may say silver, exactly (a class, an error code, the old shared helper's name). Nothing else:
 * a lone 'silver' or 'SILVER' string is text. The econ_result field 'silver' is read by install.js as amt('silver'),
 * and only that call is taken out of the source before the scan.
 */
const NAMES = new Set(['econ-silver', 'silver_cap', 'not_enough_silver', 'formatSilver']);
const FIELD_READ = /\bamt\('silver'\)/g;
const said = (s) => SILVER.test(s) && !NAMES.has(s);
/** The CSS content: values of a stylesheet (not justify-content: / align-content:). */
const cssContent = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?<![-\w])content\s*:\s*([^;}]+)/g)].map((m) => m[1]);

test('the scanner finds strings and template text, and skips comments; ${literal} and + joins are read as text', () => {
  const got = literals("// 'Silver' in a comment\nconst a = 'econ-silver'; /* \"Silver\" */ const b = `x ${f('y')} Silver z`; const r = /'/; const c = \"w\";");
  assert.deepEqual(got, ['econ-silver', 'y', 'x \u0000 Silver z', 'w']);
  assert.deepEqual(literals("t = `Total: ${cost} ${'silver'}`;"), ['Total: \u0000 silver']);
  assert.deepEqual(literals("a = 'Sil' + 'ver'; b = 'x' +\n  `y ${z}` + \"w\";"), ['Silver', 'xy \u0000w']);
  assert.equal(said('econ-silver'), false);
  assert.equal(said('silver_cap'), false);
  for (const s of ['silver', 'SILVER', 'Silver', 'Not enough Silver.', 'Total: \u0000 silver']) assert.equal(said(s), true, s);
  assert.deepEqual(cssContent(".a { justify-content: silver; } .b::after { content : 'Silver'; } .c { align-content:x }"), ["'Silver'"]);
});

test('source: no string in src/econ (non-test) or shared/econ.js says Silver; CSS content: neither', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.js') && !f.includes('.test.')).map((f) => './' + f);
  files.push('../../shared/econ.js');
  assert.ok(files.length >= 15, 'all ECON modules scanned: ' + files.length);
  const hits = [];
  for (const f of files) {
    for (const s of literals(read(f).replace(FIELD_READ, 'amt()'))) if (said(s)) hits.push(`${f}: ${JSON.stringify(s)}`);
  }
  assert.deepEqual(hits, [], 'player text says silver');
  for (const css of ['./econ.css', './market.css']) {
    const content = cssContent(read(css));
    assert.ok(content.length > 0, css + ' has content: values');
    assert.ok(content.every((c) => !SILVER.test(c)), css + ' content: ' + content.join(' | '));
  }
});

test('money.js is the one formatter: no other client file imports formatSilver / formatMoney', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.js') && !f.includes('.test.') && f !== 'money.js');
  for (const f of files) {
    const src = read('./' + f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(src, /\bformat(Silver|Money)\b/, f + ' formats money itself');
  }
  const own = read('./money.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(own, /\bformat(Silver|Money)\b/, 'money.js has its own plural rule, not shared formatMoney (always plural)');
});

test('one Wolf Buck: |n| = 1 is singular, 0 and every other amount plural; ranges stay plural', () => {
  assert.equal(moneyNameOne, 'Wolf Buck');
  assert.equal(money(1), '1 Wolf Buck');
  assert.equal(money(-1), '-1 Wolf Buck');
  assert.equal(money(0), '0 Wolf Bucks');
  assert.equal(money(2), '2 Wolf Bucks');
  assert.equal(money(11), '11 Wolf Bucks');
  assert.equal(money(100000000), '100,000,000 Wolf Bucks');
  assert.equal(moneyUnit(1), 'Wolf Buck');
  assert.equal(moneyRange(1, 400), '1–400 Wolf Bucks');
  assert.equal(moneyRange(1, 1), '1–1 Wolf Bucks');
  // the minimum fee and tax are 1: the toast, the Sell lines and the why line
  assert.equal(marketOkText({ ok: true, action: { t: 'econ_mkt_list', qty: 2, unit: 19 }, meta: { kind: 'book.cse' }, fee: 1 }), 'Listed 2× CSE Skill Book. Fee: 1 Wolf Buck.');
  assert.equal(okText({ t: 'econ_task', taskId: 5 }, null, { ok: true, taskId: 5, chest: 1, silver: 1, xp: 0, pending: 0 }), 'Study task done: +1 Book Chest, +1 Wolf Buck.');
  assert.equal(soldText({ kind: 'book.nursing', qty: 1, gross: 1, tax: 1 }), 'Sold 1× Nursing Skill Book for 1 Wolf Buck (tax 1)');
  // every other sentence that carries an amount, at 1
  assert.equal(marketOkText({ ok: true, action: { t: 'econ_mkt_buy', qty: 1, expectUnit: 1 }, bought: { kind: 'book.cse', qty: 1, total: 1 } }), 'Bought 1× CSE Skill Book for 1 Wolf Buck.');
  assert.equal(okText({ t: 'econ_counter_sell', kind: 'book.cse', qty: 1 }, null, { ok: true, kind: 'book.cse', qty: 1, silver: 1 }), 'Sold 1 CSE Skill Book for 1 Wolf Buck.');
  assert.equal(okText({ t: 'econ_store_buy', kind: 'wear.top.sierra-dusk' }, null, { ok: true, price: 1 }), 'Bought Sierra Dusk Hoodie for 1 Wolf Buck.');
  assert.equal(awayText([{ kind: 'book.nursing', qty: 1, gross: 1, tax: 1 }]), 'While you were away you sold 1× Nursing Skill Book for 1 Wolf Buck (tax 1).');
  assert.equal(awayText([{ kind: 'book.nursing', qty: 2, gross: 2, tax: 1 }, { kind: 'book.cse', qty: 1, gross: 1, tax: 1 }]),
    'While you were away you sold 2× Nursing Skill Book for 2 Wolf Bucks (tax 1); 1× CSE Skill Book for 1 Wolf Buck (tax 1).');
  // no mass-noun leftovers ("that much Wolf Bucks")
  assert.equal(marketErrorText('silver_cap', { action: { t: 'econ_mkt_buy' } }), 'The seller cannot hold any more Wolf Bucks right now. Buy fewer, or another listing.');
});

test('moneyEl and fillMoney at 1, 0 and -1: the painted text, the aria-label and the title agree on the form', () => {
  setupDom();
  const cases = [[1, '1 Wolf Buck'], [0, '0 Wolf Bucks'], [-1, '-1 Wolf Buck'], [2, '2 Wolf Bucks']];
  for (const [n, want] of cases) {
    const a = moneyEl('econ-mkt-price', n);
    const b = fillMoney(document.createElement('span'), n);
    for (const el of [a, b]) {
      assert.equal(el.textContent, want, `text at ${n}`);
      assert.equal(el.querySelector('.econ-money-u').textContent, want.replace(/^-?\d+ /, ''), `unit span at ${n}`);
      assert.equal(el.getAttribute('aria-label'), want, `aria-label at ${n}`);
      assert.equal(el.getAttribute('title'), want, `title at ${n}`);
      assert.equal(el.getAttribute('data-money-short'), 'WB');
    }
  }
  // a label of its own replaces the aria-label only; the title keeps the amount
  const l = moneyEl('econ-silver', 1, { label: 'You have 1 Wolf Buck' });
  assert.equal(l.getAttribute('aria-label'), 'You have 1 Wolf Buck');
  assert.equal(l.getAttribute('title'), '1 Wolf Buck');
  // refilled in place (the inventory footer): the form follows the new amount
  fillMoney(l, 2);
  assert.equal(l.textContent, '2 Wolf Bucks');
  fillMoney(l, 1);
  assert.equal(l.textContent, '1 Wolf Buck');
});

test('the name comes from shared/econ.js: Wolf Bucks, short WB, and amounts never keep half the name', () => {
  assert.equal(OWNER_ANSWERS.moneyName, 'Wolf Bucks');
  assert.equal(moneyName, 'Wolf Bucks');
  assert.equal(moneyShort, 'WB');
  assert.equal(MONEY_SHORT, moneyShort);
  assert.equal(formatSilver(1240), '1,240 Wolf Bucks');
  assert.equal(formatMoney(1240), formatSilver(1240));
  assert.equal(amount(1240) + ' ' + moneyName, formatMoney(1240), 'amount() groups as formatMoney does');
  assert.equal(amount(1240), '1,240');
  assert.equal(amount(-20000), '-20,000');
  // a two-word name: the market's "10–400 Wolf Bucks each" is not "10 Wolf–400 Wolf Bucks"
  assert.equal(marketErrorText('price_band', { min: 10, max: 400 }), 'The price must be 10–400 Wolf Bucks each.');
  assert.equal(ERROR_TEXT.not_enough_silver, 'Not enough Wolf Bucks.');
  assert.equal(ERROR_TEXT.silver_cap, 'You hold the most Wolf Bucks allowed. Spend some first.');
});

test('every sentence: errors, why texts, toasts, sold and away texts', () => {
  const texts = [
    ...Object.values(ERROR_TEXT), ...Object.values(NO_USE_REASON), ...Object.values(MARKET_ERROR_TEXT), ...Object.values(MARKET_WHY_TEXT),
    WALK_TEXT, READONLY_TEXT,
  ];
  for (const code of [...Object.keys(ERROR_TEXT), ...Object.keys(MARKET_ERROR_TEXT)]) {
    for (const ctx of [{}, { kind: 'book.cse', min: 10, max: 400, unit: 21 }, { action: { t: 'econ_mkt_buy' }, kind: 'book.cse' },
      { action: { t: 'econ_task', taskId: 4 }, retryMs: 12_000, place: 'Mathewson-IGT Knowledge Center' }]) {
      texts.push(errorText(code, ctx), marketErrorText(code, ctx) || '');
    }
  }
  for (const why of Object.keys(MARKET_WHY_TEXT)) texts.push(marketWhyText(why, { kind: 'book.cse' }) || '');
  texts.push(
    okText({ t: 'econ_task', taskId: 5 }, null, { ok: true, taskId: 5, chest: 1, silver: 25, xp: 20, pending: 0 }),
    okText({ t: 'econ_task', taskId: 5 }, null, { ok: true, taskId: 5, chest: 1, silver: 0, xp: 0, pending: 1 }),
    okText({ t: 'econ_task', taskId: 5 }, null, { ok: true, taskId: 5, chest: 1, silver: 1, xp: 20, pending: 1 }),
    SESSION_CHEST_TEXT,
    okText({ t: 'econ_counter_sell', kind: 'book.cse', qty: 3 }, null, { ok: true, kind: 'book.cse', qty: 3, silver: 24 }),
    okText({ t: 'econ_store_buy', kind: 'wear.top.sierra-dusk' }, null, { ok: true, price: 120 }),
    okText({ t: 'econ_page_buy' }, { page: 1 }),
    marketOkText({ ok: true, action: { t: 'econ_mkt_list', qty: 2, unit: 19 }, meta: { kind: 'book.cse' }, fee: 1 }),
    marketOkText({ ok: true, action: { t: 'econ_mkt_buy', qty: 2, expectUnit: 19 }, bought: { kind: 'book.cse', qty: 2, total: 38 } }),
    soldText({ kind: 'book.nursing', qty: 2, gross: 38, tax: 4 }),
    awayText([{ kind: 'book.nursing', qty: 2, gross: 38, tax: 4 }, { kind: 'book.cse', qty: 1, gross: 20, tax: 2 }]),
  );
  const bad = texts.filter((t) => SILVER.test(t) || WRONG_FORM.test(t));
  assert.deepEqual(bad, []);
  assert.match(okText({ t: 'econ_task', taskId: 5 }, null, { ok: true, taskId: 5, chest: 1, silver: 25, xp: 20, pending: 0 }), /\+25 Wolf Bucks/);
  assert.match(soldText({ kind: 'book.nursing', qty: 2, gross: 38, tax: 4 }), /for 38 Wolf Bucks \(tax 4\)/);
});

/**
 * Every visible text and label in a subtree, one line each: each node's own text (an element's text, a text node, its
 * innerHTML without tags), never glued to a sibling's, then its aria-label, title, placeholder and alt, read as
 * attributes and as properties; root included.
 */
export function seen(root) {
  const out = [];
  const visit = (n) => {
    const own = `${n._text || ''}${n._html ? ' ' + n._html.replace(/<[^>]*>/g, ' ') : ''}`;
    if (own.trim()) out.push(own);
    const labels = new Set();
    for (const a of ['aria-label', 'title', 'placeholder', 'alt']) { const v = n.getAttribute?.(a); if (v) labels.add(v); }
    for (const p of ['ariaLabel', 'title', 'placeholder', 'alt']) { const v = n[p]; if (typeof v === 'string' && v) labels.add(v); }
    out.push(...labels);
    for (const c of n.children || []) visit(c);
  };
  visit(root);
  return out.join('\n');
}

test('seen(): each node on its own line, root labels and properties too', () => {
  const dom = setupDom();
  const root = dom.el('div'); root.setAttribute('aria-label', 'root label');
  const a = dom.el('span'); a.textContent = '19 silver';
  const b = dom.el('button'); b.textContent = 'Buy'; b.title = 'a title';
  const c = dom.el('i'); c.innerHTML = '<b>in html</b>';
  root.append(a, b, c);
  assert.deepEqual(seen(root).split('\n'), ['root label', '19 silver', 'Buy', 'a title', '  in html ']);
  assert.match(seen(root), /\bsilver\b/, 'the word is not glued to Buy');
});

test('screen: inventory, Joe, pages, dialogs, Market tabs and dialogs, dock, Character sections and toasts say Wolf Bucks', async () => {
  const dom = setupDom();
  const root = dom.el('div'); root.className = 'unr-ui';
  const hud = dom.el('div'); hud.className = 'ui-hud';
  const charWin = dom.el('section'); charWin.setAttribute('data-win', 'character');
  const charBody = dom.el('div'); charBody.className = 'mmo-win-body'; charWin.append(charBody);
  root.append(hud, charWin); dom.doc.body.append(root);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const api = { academics: year, places: [], getPlayer: () => AT_BOARD, guide: { setPin() {} }, isMobile: false };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({
    silver: 1240, atJoe: true, rack: ['wear.top.sierra-dusk'], caps: { bonusLeft: 3, counterLeft: 6, listingsLeft: 7 }, mkt: { canList: true },
    items: [item(1, 'book.cse', 0, { qty: 3 }), item(2, 'chest.book', 1, { bound: true }), item(3, 'book.nursing', 0, { place: 'pending', slot: null }),
      item(4, 'wear.shoes.sagebrush', null, { place: 'worn', wearSlot: 'shoes' })], // a worn piece: its slot's title
    enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }],
    tasks: [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }],
  }));
  await econ.marketReady;
  const { inv, dock, layers, sections } = econ._;
  const mkt = econ._.market;
  const views = [];
  // seen() reads each node on its own, so "1 " and a "Wolf Bucks" span never meet there: the money elements are also
  // read whole (their joined textContent), the balance, every price and every moneyEl / fillMoney figure
  const joined = [];
  const money1 = (root) => { for (const n of root.querySelectorAll('[data-money-short], .econ-silver, .econ-mkt-price')) joined.push(n.textContent); };
  // the client paces its Market reads (client.js READ_GAP_MS): a reply is kept only once its read has really gone out
  // (takeRead), so each tab's reply waits for its read, as the server's would
  const paced = async (t, from, reply) => {
    for (let i = 0; i < 120 && !net.sent.slice(from).some((m) => m.t === t); i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(net.sent.slice(from).some((m) => m.t === t), 'the client sent ' + t);
    net.recv(reply);
  };
  // inventory with Joe's, page II locked, the page-buy and destroy confirms
  econ.toggleInventory();
  views.push(seen(inv.el));
  money1(inv.el);
  assert.match(inv._.silver.textContent, /^1,240 Wolf Bucks$/);
  assert.equal(inv._.silver.getAttribute('aria-label'), 'You have 1,240 Wolf Bucks');
  assert.equal(inv._.silver.getAttribute('data-money-short'), 'WB');
  inv.buyPageDialog?.();
  inv.destroyDialog?.(econ.state.items[0]);
  views.push(...hud.querySelectorAll('.econ-confirm').map(seen));
  for (const id of ['econ-page', 'econ-destroy']) layers.close(id);
  // the dock and the Next dialogue
  dock.update(1);
  dock.showDlg({ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' });
  views.push(seen(dock.el), seen(dock.dlg));
  // Character page sections (fallback injection)
  sections.refresh();
  views.push(seen(charWin));
  assert.ok(charWin.querySelector('.econ-wear-slot.is-worn')?.title, 'a worn slot with its title is on screen');
  // Market: Buy (a row and the buy dialog), Sell (a pick and its lines), My listings (cancel dialog), History
  econ.openMarket('buy');
  net.recv({ t: 'econ_mkt_page', page: 0, total: 2, median: {}, rows: [
    { id: 41, kind: 'book.nursing', qty: 3, unit: 19, sellerName: 'Ada', expires: Date.now() + 3600_000, own: false },
    { id: 42, kind: 'book.cse', qty: 1, unit: 1500, sellerName: 'Me', expires: Date.now() + 3600_000, own: true },
    { id: 43, kind: 'book.cse', qty: 1, unit: 1, sellerName: 'Bo', expires: Date.now() + 3600_000, own: false },
  ] });
  views.push(seen(mkt.market.el));
  money1(mkt.market.el);
  const price = mkt.market.el.querySelector('.econ-mkt-price');
  assert.equal(price.textContent, '19 Wolf Bucks');
  assert.equal(price.getAttribute('aria-label'), '19 Wolf Bucks each');
  assert.equal(price.getAttribute('data-money-short'), 'WB');
  mkt.market.el.querySelector('.econ-mkt-buybtn').click();
  views.push(...hud.querySelectorAll('.econ-confirm').map(seen));
  layers.close('econ-mkt-buy');
  mkt.market.setTab('sell');
  mkt.market.el.querySelector('[data-item="1"]')?.click();
  views.push(seen(mkt.market.el));
  assert.match(mkt.market.el.querySelector('.econ-mkt-unit-m').textContent, /^Wolf Bucks$/);
  let from = net.sent.length;
  mkt.market.setTab('mine');
  await paced('econ_mkt_mine', from, { t: 'econ_mkt_mine',
    open: [{ id: 9, kind: 'book.cse', qtyLeft: 2, qty: 2, unit: 20, created: 1, expires: Date.now() + 3600_000 },
      { id: 10, kind: 'book.nursing', qtyLeft: 1, qty: 1, unit: 1, created: 2, expires: Date.now() + 3600_000 }],
    recent: [{ id: 8, kind: 'book.cse', qty: 1, qtyLeft: 0, unit: 1, state: 'sold', closedAt: Date.now() - 60_000 }] });
  const cancel = mkt.market.el.querySelector('.econ-mkt-cancel');
  assert.ok(cancel, 'My listings drew its rows, with a Cancel button');
  views.push(seen(mkt.market.el));
  money1(mkt.market.el);
  cancel.click();
  const cancelDlg = hud.querySelectorAll('.econ-confirm');
  assert.ok(cancelDlg.length >= 1, 'the Cancel dialog mounted');
  views.push(...cancelDlg.map(seen));
  for (const d of cancelDlg) money1(d);
  layers.close('econ-mkt-cancel');
  from = net.sent.length;
  mkt.market.setTab('hist');
  await paced('econ_mkt_history', from, { t: 'econ_mkt_hist', page: 0, total: 3, rows: [
    { at: 1, kind: 'book.cse', qty: 1, unit: 10, side: 'buy', tax: 0 }, { at: 2, kind: 'book.cse', qty: 2, unit: 19, side: 'sale', tax: 4 },
    { at: 3, kind: 'book.nursing', qty: 1, unit: 1, side: 'sale', tax: 1 }] });
  const histRows = mkt.market.el.querySelectorAll('.econ-mkt-hist .econ-mkt-row');
  assert.ok(histRows.length >= 2, 'History drew its rows: ' + histRows.length);
  assert.ok(histRows.some((r) => /Sold at 1 Wolf Buck each/.test(seen(r))), 'a History row at 1');
  views.push(seen(mkt.market.el), seen(mkt.prompt));
  money1(mkt.market.el);
  // live toasts, each from a real econ_result / econ_mkt_sold through installEcon: a study task (1 Wolf Buck), a counter
  // sale, a store buy, a chest, a book and a wear piece used (inventory closed: the chest toasts at once), an error, a
  // market list (fee 1) and buy, and a sale on the market
  const { client } = econ._;
  econ.toggleInventory(); // closed
  layers.close('econ-mkt');
  const answer = (extra) => net.recv({ t: 'econ_result', req: net.last().req, ok: true, ...extra });
  const before = toasts.length;
  client.task(5); answer({ taskId: 5, chest: 1, silver: 1, xp: 20, pending: 0 });
  client.counterSell('book.cse', 1); answer({ kind: 'book.cse', qty: 1, silver: 8 });
  client.storeBuy('wear.top.sierra-dusk'); answer({ kind: 'wear.top.sierra-dusk', price: 120 });
  client.use(2, { kind: 'chest.book', slot: 1 }); answer({ opened: [{ kind: 'book.cse', qty: 1 }] });
  client.use(1, { kind: 'book.cse', slot: 0 }); answer({});
  client.use(9, { kind: 'wear.top.sierra-dusk' }); answer({});
  client.storeBuy('wear.top.sierra-dusk'); net.recv({ t: 'econ_result', req: net.last().req, ok: false, code: 'not_enough_silver' });
  client.mktList(1, 2, 19, { kind: 'book.cse' }); answer({ fee: 1 });
  client.mktBuy(41, 1, 19, { kind: 'book.nursing' }); answer({ bought: { kind: 'book.nursing', qty: 1, total: 19 } });
  net.recv({ t: 'econ_mkt_sold', listingId: 9, kind: 'book.cse', qty: 1, gross: 1, tax: 1 });
  const live = toasts.slice(before);
  assert.ok(live.length >= 10, 'every live toast fired: ' + JSON.stringify(live));
  assert.ok(live.includes('Study task done: +1 Book Chest, +1 Wolf Buck, +20 XP.'), JSON.stringify(live));
  assert.ok(live.some((t) => /^Opened .*: 1× CSE Skill Book/.test(t)), 'chest toast');
  assert.ok(live.some((t) => /Skill Book read\./.test(t)), 'book toast');
  assert.ok(live.some((t) => /^Wearing /.test(t)), 'wear toast');
  assert.ok(live.includes('Not enough Wolf Bucks.'), 'error toast');
  assert.ok(live.includes('Listed 2× CSE Skill Book. Fee: 1 Wolf Buck.'), 'list toast');
  assert.ok(live.includes('Sold 1× CSE Skill Book for 1 Wolf Buck (tax 1)'), 'sale toast');
  views.push(...toasts);
  // the balance at 1, in the inventory footer
  net.recv(econState({ rev: 99, silver: 1, atJoe: true, rack: ['wear.top.sierra-dusk'], caps: { bonusLeft: 3, counterLeft: 6, listingsLeft: 7 }, mkt: { canList: true },
    items: [item(1, 'book.cse', 0, { qty: 3 })] }));
  econ.toggleInventory();
  views.push(seen(inv.el));
  money1(inv.el);
  assert.equal(inv._.silver.getAttribute('title'), '1 Wolf Buck');
  const all = views.join('\n');
  assert.ok(views.length >= 24, 'every view rendered: ' + views.length);
  assert.match(all, /Wolf Bucks/);
  const bad = all.split('\n').filter((l) => SILVER.test(l) || WRONG_FORM.test(l));
  assert.deepEqual(bad, [], 'a view says silver, "1 Wolf Bucks" or "much Wolf Bucks"');
  // the money elements read whole: one at 1 on each screen that has one (balance, Buy row, My listings, recent sale)
  assert.ok(joined.filter((t) => /^1 Wolf Buck$/.test(t)).length >= 3, 'amount-1 money elements on screen: ' + JSON.stringify(joined));
  assert.deepEqual(joined.filter((t) => SILVER.test(t) || WRONG_FORM.test(t)), [], 'a money element reads "1 Wolf Bucks"');
  econ.dispose();
});

test('WB is painted only by CSS, in the two places market.css names (the second with its no-container-query fallback); JS text keeps the full name', () => {
  const mcss = read('./market.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const ecss = read('./econ.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const uses = [...mcss.matchAll(/([^{}]+)\{[^}]*content:\s*attr\(data-money-short\)/g)].map((m) => m[1].trim());
  assert.deepEqual(uses, [
    '.unr-ui:not(.compact) .econ-foot:has(.econ-mkt-open:not([hidden])) .econ-silver::after',
    '.econ-mkt-row .econ-mkt-price::after',
    '.compact .econ-mkt-row .econ-mkt-price::after',
  ]);
  // the second follows the market list's own width (a container query), not the viewport; a browser without container
  // queries falls back to the phone class (every phone list is 400 px wide or less)
  assert.match(mcss, /\.econ-mkt-list \{[^}]*container: econ-mkt-list \/ inline-size;/);
  assert.match(mcss, /@container econ-mkt-list \(max-width: 400px\) \{\s*\.econ-mkt-row \.econ-mkt-price \.econ-money-u \{ display: none; \}/);
  assert.match(mcss, /@supports not \(container-type: inline-size\) \{\s*\.compact \.econ-mkt-row \.econ-mkt-price \.econ-money-u \{ display: none; \}\s*\.compact \.econ-mkt-row \.econ-mkt-price::after \{ content: attr\(data-money-short\); \}\s*\}/);
  assert.doesNotMatch(mcss, /@media \(max-width: 520px\)/);
  assert.doesNotMatch(ecss, /data-money-short|\bWB\b/, 'econ.css paints no short label');
  // no content: value spells the money itself (a hard-coded "WB" or the name): the short label comes only from the
  // data-money-short attribute above (the guard's gap)
  for (const [name, css] of [['market.css', mcss], ['econ.css', ecss]]) {
    for (const c of cssContent(css)) assert.doesNotMatch(c, /\bWB\b|wolf|bucks?\b/i, `${name} content: ${c}`);
  }
  assert.throws(() => { for (const c of cssContent('.x::after { content: "WB"; }')) assert.doesNotMatch(c, /\bWB\b|wolf|bucks?\b/i); }, 'the check catches a hard-coded "WB"');
  // no JS string in src/econ says WB on its own: the short label is MONEY_SHORT from shared/econ.js
  const files = readdirSync(DIR).filter((f) => f.endsWith('.js') && !f.includes('.test.'));
  for (const f of files) for (const s of literals(read('./' + f))) assert.doesNotMatch(s, /\bWB\b/, f);
});
