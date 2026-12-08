// Rule CI3-2: an action's key stays busy until its econ_result comes, its socket
// closes, or the identity resets. Time alone never frees it (nor `pending`: both read the same entry). With no answer
// after BUSY_MS the client says econ_hello again (every BUSY_MS while one is still unanswered); the econ_state after the
// econ_cfg of a hello sent after the action frees it. A slow store reply is tested in its exact order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openYearStore } from '../../server/year/store.js';
import { openEconStore } from '../../server/econ/store.js';
import { storeRack } from '../../shared/econ.js';
import { createEconClient, BUSY_MS } from './client.js';
import { createInventory, WAIT_TEXT } from './inventory.js';
import { createLayers } from './layers.js';
import { fakeNet, econState, ready, clock } from './testkit.mjs';

test('exact order: an unanswered store buy keeps Buy busy past BUSY_MS; a second click sends nothing', () => {
  const year = openYearStore({ file: ':memory:' });
  const store = openEconStore({ yearStore: year });
  const holder = year.createGuest('shop-qa').id;
  const week = '2026-11-30';
  const piece = storeRack(week)[0];
  assert.ok(store.grant(holder, 'chest.book', 1, { ledgerKind: 'admin', system: true, silver: 5000 }).ok);
  let time = 0;
  const view = () => ({ ...store.stateOf(holder), atJoe: true, rack: [piece.id] });
  const t = ready({ state: view(), now: () => time });
  const layers = createLayers({ api: {}, doc: t.doc, win: t.win });
  const bag = createInventory({ client: t.client, layers, toast: t.toast, doc: t.doc, win: t.win });
  t.client.on('state', () => bag.render());
  t.client.on('pending', () => bag.render());
  const settle = (msg) => store.withRequest(holder, msg.req, () => store.storeBuyInTx(holder, msg.kind, week));
  try {
    bag.open();
    let buy = t.doc.querySelector('.econ-buy');
    assert.ok(buy && !buy.disabled);
    buy.click();
    const first = t.net.last();
    assert.equal(first.t, 'econ_store_buy');
    const firstResult = settle(first);
    assert.ok(firstResult.ok);
    // the reply and its state are held in transit; the socket stays up and the window still shows 5000 WB
    time = 11_000;
    assert.equal(t.client.state.silver, 5000);
    assert.equal(t.client.pending.length, 1);
    buy = t.doc.querySelector('.econ-buy');
    assert.equal(buy.disabled, true, 'Buy stays disabled while the first buy is unanswered');
    buy.click(); // a disabled button: the click does nothing
    assert.equal(t.client.storeBuy(piece.id), null, 'and the action itself does not go');
    assert.equal(t.net.of('econ_store_buy').length, 1, 'one request only');
    time = 3_600_000; // an hour: still busy, still pending (never by time)
    assert.equal(t.client.isBusy('store:' + piece.id), true);
    assert.equal(t.client.pending.length, 1);
    assert.equal(t.client.storeBuy(piece.id), null);
    // the reply and the state arrive: the key is free, one copy bought, charged once
    t.net.recv({ t: 'econ_result', req: first.req, ...firstResult });
    t.net.recv(econState({ ...view(), rev: 2 }));
    assert.equal(t.client.isBusy('store:' + piece.id), false);
    assert.equal(t.client.pending.length, 0);
    const copies = store.stateOf(holder).items.filter((it) => it.kind === piece.id).reduce((s, it) => s + it.qty, 0);
    assert.equal(copies, 1);
    assert.equal(store.stateOf(holder).silver, 5000 - firstResult.price);
    assert.equal(t.doc.querySelector('.econ-buy').disabled, false, 'Buy works again');
  } finally {
    bag.dispose();
    layers.dispose();
    t.client.dispose();
    year.close();
  }
});

/** A client on a manual clock, online, the connect cfg in, its hello answered with cfg + state (rev 1). */
function online() {
  const c = clock();
  const net = fakeNet();
  const client = createEconClient({ net, setTimer: c.setTimer, clearTimer: c.clearTimer, now: c.now });
  let rev = 0;
  const cfg = () => net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  const state = (patch = {}) => net.recv(econState({ rev: ++rev, ...patch }));
  cfg(); // the socket's connect cfg
  assert.equal(net.of('econ_hello').length, 1);
  cfg(); state(); // the hello's answer
  return { c, net, client, cfg, state, hellos: () => net.of('econ_hello').length };
}

test('CI3-2: a state that does not answer a hello sent after the action never frees it; the hello\'s answer does', () => {
  const t = online();
  const req = t.client.storeBuy('wear.top.x');
  assert.ok(req);
  t.c.run(BUSY_MS - 1);
  assert.equal(t.hellos(), 1, 'no settle hello before BUSY_MS');
  assert.equal(t.client.waiting, false);
  t.state(); // a push the server built before it read the buy: frees nothing
  assert.equal(t.client.isBusy('store:wear.top.x'), true);
  t.c.run(1);
  assert.equal(t.hellos(), 2, 'BUSY_MS without an answer: econ_hello');
  assert.equal(t.client.waiting, true, 'the UI may say it waits');
  t.state(); // still a push from before the hello was handled: frees nothing
  assert.equal(t.client.isBusy('store:wear.top.x'), true);
  assert.equal(t.client.storeBuy('wear.top.x'), null);
  t.cfg(); // the server took that hello (it was read after the buy)
  assert.equal(t.client.isBusy('store:wear.top.x'), true, 'freed by the state, not by the cfg');
  t.state(); // the hello's state: it shows what the buy did
  assert.equal(t.client.isBusy('store:wear.top.x'), false);
  assert.equal(t.client.pending.length, 0, 'pending and busy are freed together');
  assert.ok(t.client.storeBuy('wear.top.x'), 'the next buy may go');
  assert.equal(t.net.of('econ_store_buy').length, 2);
});

test('CI3-2: never by time, for every action kind; pending and isBusy together; the settle hello repeats every BUSY_MS', () => {
  const t = online();
  const acts = [
    ['enrol:nursing-1', () => t.client.enrol('nursing-1')],
    ['task:4', () => t.client.task(4)],
    ['use:1', () => t.client.use(1)],
    ['wear:top', () => t.client.unwear('top')],
    ['move:2', () => t.client.move(2, 5)],
    ['sort', () => t.client.sort()],
    ['destroy:3', () => t.client.destroy(3, 1)],
    ['counter:book.cse', () => t.client.counterSell('book.cse', 1)],
    ['store:wear.hat.x', () => t.client.storeBuy('wear.hat.x')],
    ['page', () => t.client.pageBuy({ page: 1 })],
    ['claim:6', () => t.client.claimPending(6)],
    ['mkt:list:7', () => t.client.mktList(7, 1, 10)],
    ['mkt:buy:8', () => t.client.mktBuy(8, 1, 10)],
    ['mkt:cancel:9', () => t.client.mktCancel(9)],
  ];
  for (const [, go] of acts) assert.ok(go());
  t.c.run(10 * 60_000); // ten minutes, no answer and no state
  for (const [key, go] of acts) {
    assert.equal(t.client.isBusy(key), true, key + ' busy');
    assert.equal(go(), null, key + ' not sent again');
  }
  assert.equal(t.client.pending.length, acts.length, 'all still pending (no FORGET_MS)');
  assert.equal(t.hellos(), 1 + 60, 'a settle hello every BUSY_MS while unanswered (a refused hello never answers)');
  // one hello's answer frees them all (each was sent before it)
  t.cfg(); t.state();
  for (const [key] of acts) assert.equal(t.client.isBusy(key), false, key + ' freed');
  assert.equal(t.client.pending.length, 0);
});

test('CI3-2: its own econ_result, a socket close and an identity reset free the key at once', () => {
  let t = online();
  const r1 = t.client.storeBuy('k');
  t.net.recv({ t: 'econ_result', req: r1, ok: true, price: 1 });
  assert.equal(t.client.isBusy('store:k'), false);
  // the socket closes
  t.client.storeBuy('k');
  t.net.state = 'retrying'; t.net.emit('state', 'retrying');
  assert.equal(t.client.isBusy('store:k'), false);
  assert.equal(t.client.pending.length, 0);
  // the identity resets (a sign-in at the link)
  t = online();
  t.client.storeBuy('k');
  t.net.auth.account = { pid: 'p1', name: 'P' };
  t.net.emit('auth', { state: 'signed_in' });
  assert.equal(t.client.isBusy('store:k'), false);
  assert.equal(t.client.pending.length, 0);
  assert.equal(t.c.pending() >= 0, true);
});

test('CI3-2: the answer to a hello sent before the action (a lock retry) does not free it; a later hello\'s does', () => {
  const t = online();
  // a `retired` answer starts the lock's wait: econ_hello again after HELLO_RETRY_MS[0] (3 s)
  const r0 = t.client.sort();
  t.net.recv({ t: 'econ_result', req: r0, ok: false, code: 'retired' });
  t.c.run(3000);
  assert.equal(t.hellos(), 2, 'the lock retry hello');
  const req = t.client.storeBuy('k'); // after that hello
  assert.ok(req);
  t.c.run(BUSY_MS);
  assert.equal(t.hellos() >= 3, true, 'the settle hello');
  t.cfg(); t.state(); // the lock retry hello's answer: built before the server read the buy
  assert.equal(t.client.isBusy('store:k'), true, 'an older hello\'s answer frees nothing sent after it');
  t.cfg(); t.state(); // the settle hello's answer
  assert.equal(t.client.isBusy('store:k'), false);
});

test('CI3-2: the connect cfg is never a hello\'s answer, also when the hello went before it arrived', () => {
  const c = clock();
  const net = fakeNet();
  const client = createEconClient({ net, setTimer: c.setTimer, clearTimer: c.clearTimer, now: c.now });
  client.hello(); // cfg.on not told yet: the hello goes at once
  assert.equal(net.of('econ_hello').length, 1);
  net.recv({ t: 'econ_cfg', on: true, book: false, market: false }); // connect cfg
  net.recv(econState({ rev: 1 })); // the adoption push at connect
  const req = client.storeBuy('k');
  assert.ok(req);
  c.run(BUSY_MS);
  assert.equal(net.of('econ_hello').length, 2, 'settle hello');
  net.recv({ t: 'econ_cfg', on: true, book: false, market: false }); // the FIRST hello's answer (before the buy)
  net.recv(econState({ rev: 2 }));
  assert.equal(client.isBusy('store:k'), true, 'that answer is older than the buy');
  net.recv({ t: 'econ_cfg', on: true, book: false, market: false }); // the settle hello's answer
  net.recv(econState({ rev: 3 }));
  assert.equal(client.isBusy('store:k'), false);
});

test('CI3-2: cannot wedge: a refused settle hello is followed by another; a dropped socket frees everything', () => {
  const t = online();
  t.client.storeBuy('k');
  t.c.run(BUSY_MS);
  assert.equal(t.hellos(), 2);
  // the server refused that hello (the lock, a rate): nothing comes; another one BUSY_MS later
  t.c.run(BUSY_MS);
  assert.equal(t.hellos(), 3);
  t.cfg(); t.state(); // the third hello's answer, matched to the refused second (older): still after the buy
  assert.equal(t.client.isBusy('store:k'), false, 'freed: the matched hello was sent after the buy');
  // that match left the third hello in the queue (its cfg was taken for the second's): an older entry, so for the next
  // action it only delays, by one settle round, and never frees early
  t.client.sort();
  t.c.run(BUSY_MS); // H4
  t.cfg(); t.state(); // H4's answer, matched to H3 (sent before sort)
  assert.equal(t.client.isBusy('sort'), true, 'delayed, never early');
  t.c.run(BUSY_MS); // H5
  t.cfg(); t.state(); // matched to H4 (sent after sort)
  assert.equal(t.client.isBusy('sort'), false);
  // the socket drops with the key busy: freed, and nothing goes again on the new socket by itself
  t.client.storeBuy('k2');
  t.net.state = 'retrying'; t.net.emit('state', 'retrying');
  t.net.emit('socket', { open: false, code: 1006 });
  assert.equal(t.client.isBusy('store:k2'), false);
  t.net.state = 'online'; t.net.emit('state', 'online');
  assert.equal(t.net.of('econ_store_buy').filter((m) => m.kind === 'k2').length, 1, 'never resent');
});

test('CI3-2: a result for a later action shows a hello before it was refused (drained); no early release', () => {
  const t = online();
  const a = t.client.storeBuy('a');
  t.c.run(BUSY_MS); // settle hello H2 (after a)
  const b = t.client.sort(); // after H2
  t.net.recv({ t: 'econ_result', req: b, ok: true }); // b's answer: every frame before b was handled; H2 got no cfg
  assert.equal(t.client.isBusy('store:a'), true, 'a result of another action frees nothing else');
  t.c.run(BUSY_MS); // H3
  t.cfg(); t.state(); // H3's answer (H2 was dropped from the queue by b's result, so this cfg is H3's)
  assert.equal(t.client.isBusy('store:a'), false);
  assert.ok(a);
});

test('CI3-2: a click on a busy action says the client is waiting (the Bag, once past BUSY_MS)', () => {
  let time = 0;
  const t = ready({ state: { silver: 5000, atJoe: true, rack: [] }, now: () => time });
  const layers = createLayers({ api: {}, doc: t.doc, win: t.win });
  const bag = createInventory({ client: t.client, layers, toast: t.toast, doc: t.doc, win: t.win, autoFocus: () => false });
  t.client.on('state', () => bag.render());
  bag.open();
  t.inv = bag;
  bag._.sortBtn.click();
  assert.equal(t.net.of('econ_sort').length, 1);
  bag._.sortBtn.click();
  assert.deepEqual(t.toasts, [], 'not yet waiting: no word');
  time = BUSY_MS;
  bag._.sortBtn.click();
  assert.equal(t.net.of('econ_sort').length, 1);
  assert.deepEqual(t.toasts, [WAIT_TEXT]);
  bag.dispose(); layers.dispose(); t.client.dispose();
});
