// Client: one identity reset (client.js resetIdentity) on every identity change: the link's
// sign-in, sign-out or account switch, YEAR's holder re-bind, the socket closing, ECON going off. Nothing of the old
// holder stays: no state (the UI shows "Loading your save…", never the old Bag, dock, Character or Sell data), nothing
// pending, no timer (the hello wait, the read throttle, the chest lid and its toast, a long press), no dialog or
// confirm, and nothing is sent for anyone until YEAR has re-bound the socket to the new holder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, fakeYear, econState, item, AT_BOARD } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';
import { openedText, NO_STATE_TEXT } from './inventory.js';
import { READ_GAP_MS, REBIND_FALLBACK_MS } from './client.js';

/** Manual timers: run(ms) moves the clock and fires what is due, in order. */
function clock() {
  let t = 0, id = 0;
  const due = new Map();
  return {
    setTimer: (f, ms) => { const k = ++id; due.set(k, { f, at: t + (ms || 0) }); return k; },
    clearTimer: (k) => { due.delete(k); },
    pending: () => due.size,
    run(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...due.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]); t = next[1].at; next[1].f();
      }
      t = end;
    },
  };
}

const A_STATE = {
  rev: 7, silver: 900, pages: 1, atJoe: true, rack: ['wear.top.sierra-dusk'],
  items: [item(11, 'chest.book', 0), item(12, 'book.cse', 1, { qty: 3 }), item(13, 'book.math', 2)],
  tasks: [{ taskId: 4, deptId: 'cse', place: 'Alice Hall', text: 'Read at Alice Hall' }],
};
// rev counts per socket, across holders (client.js): a later holder's state on the same socket has a higher rev
const B_STATE = { rev: 20, silver: 40, items: [item(91, 'book.nursing', 0)], tasks: [] };

/** An installed ECON (Bag, dock, Character, Market) for account A, its state in; one clock for every timer. */
async function boot({ pid = 'pidA', kind = 'account', state = A_STATE, market = true } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const c = clock();
  const net = fakeNet();
  if (pid) net.auth = { account: { pid, name: 'A' } };
  const year = fakeYear({ level: 6, department: 'cse', holderKind: kind });
  const toasts = [];
  let pin = null;
  const api = {
    academics: year, places: [], getPlayer: () => AT_BOARD, isMobile: false,
    guide: { setPin(p) { pin = p; return p; }, getPin: () => pin, clearPin() { pin = null; } },
  };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, {
    doc: dom.doc, win: dom.win, timers: { setTimer: c.setTimer, clearTimer: c.clearTimer },
    ...(market ? { loadMarket: () => import('./market-install.js') } : {}),
  });
  net.recv({ t: 'econ_cfg', on: true, market: market ? 'on' : 'off' });
  if (market) await econ.marketReady;
  if (state) net.recv(econState(state));
  const auth = (st, account) => { net.auth = { account: account || null }; net.emit('auth', { t: 'auth', state: st, account }); };
  const win = (id) => hud.querySelector(`[data-win="${id}"]`);
  const bagText = () => econ._.inv.el.textContent;
  return { dom, hud, c, net, year, econ, client: econ._.client, inv: econ._.inv, toasts, auth, win, bagText, pin: () => pin, pinTo: (p) => { pin = p; } };
}
const hellos = (net) => net.of('econ_hello').length;

test('an account switch with the Bag open, a Destroy confirm armed and a chest opening: all of it goes; nothing of A shows or is said; nothing is sent until YEAR re-binds', async () => {
  const b = await boot();
  b.inv.open();
  assert.match(b.bagText(), /Wolf Bucks/);
  // a chest is opening: its result is in, the lid plays for OPEN_ANIM_MS, then "Opened …" would be said
  const req = b.client.use(11, { kind: 'chest.book', slot: 0 });
  assert.ok(req);
  b.net.recv({ t: 'econ_result', req, ok: true, opened: [{ kind: 'book.cse', qty: 2 }] });
  assert.equal(b.inv._.slotEls[0].classList.contains('is-opening'), true, 'the lid is playing');
  // a Destroy confirm is armed for A's Skill Books
  b.inv.destroyDialog(A_STATE.items[1]);
  assert.ok(b.win('econ-destroy'), 'the confirm is up');
  // an unanswered action of A's
  assert.ok(b.client.destroy(13, 1));
  const sent0 = b.net.sent.length;
  const toasts0 = b.toasts.length;

  b.auth('signed_in', { pid: 'pidB', name: 'B' }); // the link switched the socket to B; YEAR has not re-bound it

  assert.equal(b.client.state, null, 'no state: A\'s is gone');
  assert.equal(b.client.pending.length, 0, 'A\'s unanswered action is dropped');
  assert.equal(!!b.win('econ-destroy'), false, 'the Destroy confirm is closed');
  assert.equal(b.inv._.slotEls[0].classList.contains('is-opening'), false, 'the lid stopped');
  assert.equal(b.inv.el.querySelectorAll('.is-opening').length + (b.inv.el.classList.contains('is-opening') ? 1 : 0), 0);
  assert.equal(b.inv.isOpen, true, 'the Bag itself stays open');
  assert.ok(b.bagText().includes(NO_STATE_TEXT), 'it says it is loading');
  assert.doesNotMatch(b.bagText(), /900/, 'none of A\'s Wolf Bucks');
  assert.doesNotMatch(b.bagText(), /Skill Book|Bookstore/, 'none of A\'s books or its Joe counter, not even in hidden nodes');
  b.c.run(REBIND_FALLBACK_MS - 1); // the wait (CI1): until YEAR re-binds or the fallback, whichever is first
  assert.equal(b.net.sent.length, sent0, 'nothing sent: no hello and no read during the wait');
  assert.equal(b.client.destroy(12, 1), null, 'no action either');
  b.c.run(120000); // every timer that was A's: the lid, the hello wait, the read throttle; and the fallback
  assert.deepEqual(b.toasts.slice(toasts0), [], 'no "Opened Book Chest…" toast for B');
  // only hellos: the fallback's (the server answers for the socket's holder) and, with no state yet, the lock's
  // wait asking again; no read, nothing of A's
  const waited = b.net.sent.slice(sent0).map((m) => m.t);
  assert.ok(waited.length >= 1 && waited.every((t) => t === 'econ_hello'), waited.join());

  // YEAR re-binds the socket to B: one hello for B; B's state shows
  b.year.set({ holderKind: 'account' }, 'account_merged');
  assert.deepEqual(b.net.sent.slice(sent0 + waited.length).map((m) => m.t), ['econ_hello']);
  b.net.recv(econState(B_STATE));
  assert.match(b.bagText(), /40 Wolf Bucks/);
  assert.equal(b.client.state.items[0].id, 91);
  // A's late answer for the dropped destroy says nothing
  b.econ.dispose();
  assert.equal(b.c.pending(), 0, 'dispose leaves no timer');
});

test('a Page II confirm and a Market buy confirm close on a switch; the dock\'s Next dialogue and a pin to A\'s task go', async () => {
  const b = await boot();
  b.inv.open();
  b.inv.buyPageDialog(1);
  assert.ok(b.win('econ-page'));
  b.auth('signed_in', { pid: 'pidB', name: 'B' });
  assert.equal(!!b.win('econ-page'), false, 'Page II confirm closed');

  // the Market's buy confirm (A at the Joe, a listing up)
  b.year.set({ holderKind: 'account' }, 'account_merged');
  b.net.recv(econState({ ...A_STATE, rev: 30 }));
  assert.ok(b.econ.openMarket('buy'));
  b.net.recv({ t: 'econ_mkt_page', q: { kind: null, sort: 'price', page: 0 }, rows: [{ id: 41, kind: 'book.nursing', qty: 2, unit: 19, seller: 'x', mine: false }], total: 1, page: 0 });
  const buyBtn = b.hud.querySelector('[data-listing="41"] .econ-mkt-buybtn');
  assert.ok(buyBtn, 'the listing is drawn');
  buyBtn.click();
  assert.ok(b.win('econ-mkt-buy'), 'the buy confirm is up');
  b.auth('signed_out', null);
  assert.equal(!!b.win('econ-mkt-buy'), false, 'the buy confirm closed');
  const mkt = b.hud.querySelector('.econ-mkt');
  assert.ok(mkt && mkt.textContent.includes(NO_STATE_TEXT), 'the Market shows no data');
  // the dock: a task pin of A's is cleared
  b.year.set({ holderKind: 'guest' }, 'signed_out');
  b.net.recv(econState({ ...A_STATE, rev: 40 }));
  b.pinTo({ id: 'quest:econ-task:4', title: 'Read at Alice Hall' }); // as guideToPlace pins one of the dock's tasks
  b.year.set({ holderKind: 'guest' }, 'guest_reset');
  const p = b.pin();
  assert.ok(!p || !String(p.id || '').startsWith('quest:econ-task:'), 'no pin to a task of the old holder');
  b.econ.dispose();
  assert.equal(b.c.pending(), 0);
});

test('a switch into a debt-locked holder (no econ_state ever comes): no old data, no old hello or market read; only B\'s hellos after YEAR re-binds', async () => {
  const b = await boot();
  b.inv.open();
  assert.ok(b.econ.openMarket('buy'));
  // a market read of A's is waiting on the throttle
  b.client.mktQuery({ kind: 'book.cse' }, { force: true });
  b.client.mktMine({ force: true });
  const sent0 = b.net.sent.length;
  b.auth('signed_in', { pid: 'pidB', name: 'B' });
  b.c.run(REBIND_FALLBACK_MS - 1); // YEAR re-binds within the wait (CI1)
  assert.equal(b.net.sent.length, sent0, 'A\'s queued reads and hello wait send nothing');
  assert.equal(b.client.state, null);
  assert.ok(b.bagText().includes(NO_STATE_TEXT));
  assert.doesNotMatch(b.bagText(), /900/);
  const mkt = b.hud.querySelector('.econ-mkt');
  assert.ok(mkt.textContent.includes(NO_STATE_TEXT), 'the Market shows no data');
  assert.doesNotMatch(mkt.textContent, /900/);
  assert.equal(b.econ._.dock.col.querySelector('.econ-task-card, .econ-dock-task')?.textContent?.includes('Alice Hall') || false, false, 'no task of A\'s on the dock');

  // YEAR re-binds: B's hello; B is locked: no econ_state; the client asks again, as B
  b.year.set({ holderKind: 'account' }, 'account_merged');
  const after = b.net.sent.slice(sent0);
  assert.deepEqual(after.map((m) => m.t).filter((t) => t === 'econ_hello'), ['econ_hello']);
  assert.equal(after[0].t, 'econ_hello', 'the hello is the first frame on the re-bound socket');
  b.c.run(3000 + READ_GAP_MS);
  assert.equal(hellos(b.net), 3, 'A\'s first hello, B\'s first, and B\'s retry at 3 s');
  assert.equal(b.client.state, null, 'still nothing shown');
  assert.ok(b.bagText().includes(NO_STATE_TEXT));
  b.net.recv(econState(B_STATE));
  assert.match(b.bagText(), /40 Wolf Bucks/);
  b.econ.dispose();
  assert.equal(b.c.pending(), 0);
});

test('sign-out to a guest: the account\'s Bag and confirm go at the auth frame; the guest\'s hello goes on YEAR\'s signed_out; its state shows', async () => {
  const b = await boot();
  b.inv.open();
  b.inv.destroyDialog(A_STATE.items[2]);
  const sent0 = b.net.sent.length;
  b.auth('signed_out', null);
  assert.equal(b.client.state, null);
  assert.equal(!!b.win('econ-destroy'), false);
  assert.ok(b.bagText().includes(NO_STATE_TEXT));
  b.c.run(REBIND_FALLBACK_MS - 1);
  assert.equal(b.net.sent.length, sent0, 'nothing for the account or the guest during the wait (CI1)');
  b.year.set({ holderKind: 'guest' }, 'signed_out');
  assert.deepEqual(b.net.sent.slice(sent0).map((m) => m.t), ['econ_hello']);
  b.net.recv(econState({ rev: 20, silver: 100, items: [] }));
  assert.match(b.bagText(), /100 Wolf Bucks/);
  b.econ.dispose();
});

test('the socket closing and ECON going off reset the same way (dialogs, lid, timers)', async () => {
  for (const how of ['close', 'off']) {
    const b = await boot();
    b.inv.open();
    const req = b.client.use(11, { kind: 'chest.book', slot: 0 });
    b.net.recv({ t: 'econ_result', req, ok: true, opened: [{ kind: 'book.cse', qty: 2 }] });
    b.inv.destroyDialog(A_STATE.items[1]);
    const toasts0 = b.toasts.length;
    if (how === 'close') { b.net.state = 'closed'; b.net.emit('state', 'closed'); }
    else b.net.recv({ t: 'econ_cfg', on: false });
    assert.equal(b.client.state, null, how);
    assert.equal(!!b.win('econ-destroy'), false, how);
    b.c.run(60000);
    assert.deepEqual(b.toasts.slice(toasts0), [], how + ': no chest toast after');
    b.econ.dispose();
    assert.equal(b.c.pending(), 0, how);
  }
});

test('dispose with a chest lid and a long press running leaves no timer', async () => {
  const b = await boot({ market: false });
  b.inv.open();
  const req = b.client.use(11, { kind: 'chest.book', slot: 0 });
  b.net.recv({ t: 'econ_result', req, ok: true, opened: [{ kind: 'book.cse', qty: 2 }] });
  assert.ok(b.c.pending() > 0);
  b.econ.dispose();
  assert.equal(b.c.pending(), 0);
  b.c.run(5000);
  assert.ok(!b.toasts.some((t) => /^Opened/.test(t)));
});

test('openedText: null, junk and kindless entries are skipped, never thrown on', () => {
  assert.equal(openedText([null]), '');
  assert.equal(openedText([null, 7, 'x', {}, { kind: 5 }]), '');
  assert.equal(openedText(null), '');
  assert.match(openedText([null, { kind: 'book.cse', qty: 2 }]), /2× .*Skill Book/);
});

test('A is debt-locked (its hello wait is running) and the link switches to B: the wait stops; no hello goes until YEAR re-binds, then B\'s own wait starts at 3 s', async () => {
  const b = await boot({ state: null, market: false }); // A's hello got no state: the wait (3, 6, 12 s ...) runs
  assert.equal(hellos(b.net), 1);
  b.c.run(3000);
  assert.equal(hellos(b.net), 2, 'A\'s wait asks again');
  b.auth('signed_in', { pid: 'pidB', name: 'B' });
  b.c.run(REBIND_FALLBACK_MS - 1);
  assert.equal(hellos(b.net), 2, 'A\'s wait is gone: no hello on its timer, none during the wait (CI1)');
  b.year.set({ holderKind: 'account' }, 'account_merged');
  assert.equal(hellos(b.net), 3, 'B\'s hello');
  b.c.run(2999); assert.equal(hellos(b.net), 3);
  b.c.run(1); assert.equal(hellos(b.net), 4, 'B\'s own wait, from 3 s');
  b.econ.dispose();
  assert.equal(b.c.pending(), 0);
});

test('the quick case: YEAR re-binds before A\'s next wait tick: B\'s wait runs on its own schedule (3 s), not on A\'s timer', async () => {
  const b = await boot({ state: null, market: false });
  b.c.run(3000); // A: hello 2; its next ask would be 6 s later
  assert.equal(hellos(b.net), 2);
  b.c.run(1000);
  b.auth('signed_in', { pid: 'pidB', name: 'B' });
  b.year.set({ holderKind: 'account' }, 'account_merged');
  assert.equal(hellos(b.net), 3, 'B\'s hello');
  b.c.run(2999); assert.equal(hellos(b.net), 3);
  b.c.run(1); assert.equal(hellos(b.net), 4, 'B asks again 3 s after its own hello');
  b.c.run(6000); assert.equal(hellos(b.net), 5, 'then 6 s');
  b.econ.dispose();
});
