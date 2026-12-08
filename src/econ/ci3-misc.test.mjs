// CI3, the smaller items: the receipt's lifetime on the HUD (ECON takes its own last toast down on an identity reset,
// never another part's toast; src/ui/dialogue.js unchanged) and the malformed-number frames (normalizeState and every
// other reader of a server frame never throws).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, El } from './testdom.mjs';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { createDialogue } from '../ui/dialogue.js';
import { installEcon } from './install.js';
import { createEconClient, normalizeState, normPage, normMine, normHist, num } from './client.js';
import { errorText } from './errors.js';

function hud() {
  // the ECON test DOM has append(); the game's HUD code calls appendChild() too
  El.prototype.appendChild ??= function (child) { this.append(child); return child; };
  const dom = setupDom();
  const root = dom.el('div');
  root.className = 'ui-hud';
  dom.doc.body.append(root);
  const net = fakeNet();
  net.auth.account = { pid: 'fixture', name: 'Fixture' };
  const year = fakeYear({ holderKind: 'account' });
  const api = { academics: year, places: [], isMobile: false };
  const dialogue = createDialogue(api, { onChange() {} });
  root.append(...dialogue.els);
  const ui = { showToast: dialogue.showToast, update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket: null });
  return { dom, root, net, year, dialogue, econ };
}

test('exact order: the sale receipt goes with its Bag on the sign-out', () => {
  const { root, net, year, econ } = hud();
  try {
    net.recv({ t: 'econ_cfg', on: true, market: false });
    net.recv(econState({ atJoe: true, items: [item(1, 'book.nursing', 0)] }));
    econ.openInventory();
    root.querySelector('.econ-sell-1').click();
    const sale = net.last();
    assert.equal(sale.t, 'econ_counter_sell');
    net.recv({ t: 'econ_result', req: sale.req, ok: true, kind: sale.kind, qty: 1, silver: 8 });
    net.recv(econState({ rev: 2, items: [], silver: 1248 }));
    const status = root.querySelector('.toast');
    assert.match(status.textContent, /Sold 1 Nursing Skill Book for 8 Wolf Bucks/);
    assert.equal(status.hidden, false);
    net.auth.account = null;
    net.emit('auth', { state: 'signed_out', local: true, sent: true });
    net.emit('auth', { state: 'signed_out' });
    year.set({ holderKind: 'guest' }, 'signed_out');
    net.recv(econState({ rev: 3, items: [], silver: 0 }));
    assert.equal(econ.state.silver, 0);
    assert.equal(root.querySelector('.econ-silver').getAttribute('aria-label'), 'You have 0 Wolf Bucks');
    assert.ok(status.hidden || !status.textContent.includes('Nursing Skill Book'), 'the previous receipt cleared with its Bag');
  } finally { econ.dispose(); }
});

test('CI3: a toast another part of the game said after ECON\'s is never touched by the reset', () => {
  const { root, net, dialogue, econ } = hud();
  try {
    net.recv({ t: 'econ_cfg', on: true, market: false });
    net.recv(econState({ atJoe: true, items: [item(1, 'book.nursing', 0)] }));
    econ.openInventory();
    root.querySelector('.econ-sell-1').click();
    net.recv({ t: 'econ_result', req: net.last().req, ok: true, kind: 'book.nursing', qty: 1, silver: 8 });
    dialogue.showToast('Signed out.'); // the game's own word, after ECON's
    net.auth.account = null;
    net.emit('auth', { state: 'signed_out' });
    const status = root.querySelector('.toast');
    assert.equal(status.hidden, false);
    assert.equal(status.textContent, 'Signed out.');
  } finally { econ.dispose(); }
});

// JSON.parse makes this object; Number() of it throws a TypeError (no callable valueOf or toString)
const HOSTILE = () => JSON.parse('{"valueOf":1,"toString":1}');
const BAD = [HOSTILE(), [HOSTILE()], { a: HOSTILE() }, 'x', '', null, true, -1, 1e308, -Infinity, NaN, 2 ** 60];

test('CI3: no frame throws: every number field of every reader takes a hostile value', () => {
  assert.ok(Number.isNaN(num(HOSTILE())));
  assert.throws(() => Number(HOSTILE()), TypeError, 'the test value really is hostile');
  const fields = ['rev', 'now', 'silver', 'pages', 'lastSessionChest', 'student', 'atJoe'];
  const itemFields = ['id', 'qty', 'slot', 'bound', 'place', 'wearSlot', 'kind'];
  for (const v of BAD) {
    for (const f of fields) assert.doesNotThrow(() => normalizeState({ ...econState({ items: [item(1, 'book.cse', 0)] }), [f]: v }), `state.${f}`);
    for (const f of itemFields) assert.doesNotThrow(() => normalizeState(econState({ items: [{ ...item(1, 'book.cse', 0), [f]: v }] })), `item.${f}`);
    assert.doesNotThrow(() => normalizeState(econState({ caps: { bonusLeft: v, counterLeft: v, taskReadyAt: v, listingsLeft: v } })));
    assert.doesNotThrow(() => normalizeState(econState({ passes: { nursing: v, cse: v }, enrol: [{ courseId: 'nursing-1', sessionsLeft: v }, v], tasks: [{ taskId: v }, { taskId: 2, deptId: v, place: v, text: v }, v] })));
    assert.doesNotThrow(() => normalizeState(econState({ soldWhileAway: [{ listingId: 1, kind: 'book.cse', qty: v, gross: v, tax: v, at: v }, v], rack: v, mkt: v, items: v })));
    assert.doesNotThrow(() => normPage({ page: v, total: v, median: { 'book.cse': v }, rows: [{ id: 1, kind: 'book.cse', qty: v, unit: v, expires: v }, v] }));
    assert.doesNotThrow(() => normMine({ open: [{ id: 1, kind: 'k', qtyLeft: v, qty: v, unit: v, created: v, expires: v }], recent: [{ id: 2, kind: 'k', closedAt: v, qty: v }] }));
    assert.doesNotThrow(() => normHist({ page: v, total: v, rows: [{ kind: 'k', at: v, qty: v, unit: v, tax: v }] }));
    for (const code of ['task_too_soon', 'daily_cap', 'not_at_place', 'prereq_required', 'too_poor', 'retired']) {
      assert.doesNotThrow(() => errorText(code, { retryMs: v, left: v, place: v, prereq: v, kind: v, need: v, have: v }), `errorText ${code}`);
    }
  }
});

test('CI3: through the client: hostile frames of every ECON type are taken without a throw', () => {
  const net = fakeNet();
  const client = createEconClient({ net });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({ rev: 1 }));
  for (const v of BAD) {
    const req = client.task(1);
    assert.ok(req, 'the task went (its answer is below)');
    const frames = [
      { ...econState({ rev: 100 + BAD.indexOf(v) }), silver: v, pages: v, now: v, lastSessionChest: v, caps: { taskReadyAt: v } },
      { t: 'econ_result', req, ok: false, code: 'task_too_soon', retryMs: v },
      { t: 'econ_result', req: v, ok: v, code: v },
      { t: 'econ_mkt_page', page: v, total: v, rows: v, cat: v },
      { t: 'econ_mkt_mine', open: v, recent: v },
      { t: 'econ_mkt_hist', page: v, rows: v },
      { t: 'econ_mkt_sold', listingId: 1, kind: 'book.cse', qty: v, gross: v, tax: v, at: v },
      { t: 'econ_cfg', on: v, book: v, market: v }, // last: a cfg that is not on:true turns ECON off
    ];
    for (const f of frames) assert.doesNotThrow(() => client._onMessage(f), f.t);
    assert.equal(client.state === null || typeof client.state.silver === 'number', true);
    net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  }
  client.dispose();
});
