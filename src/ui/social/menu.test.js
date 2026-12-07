import test from 'node:test';
import assert from 'node:assert/strict';
import { command } from './whispers.js';
import { createSignIn } from '../chatmodals.js';

test('whisper command matches the complete person name and keeps text literal', () => {
  const peer = { name: 'River Wolf', pid: '2' };
  const peers = [{ name: 'River', pid: '1' }, peer];
  assert.deepEqual(command('/w river wolf <b>hi</b>', peers), { peer, text: '<b>hi</b>' });
  assert.equal(command('/w River Wolf hi', [...peers, { ...peer, pid: '3' }]), null);
  assert.equal(command('/w Stranger hi', peers), null);
});

test('only the dev server echo adds a test notice and prefills the code', () => {
  const nodes = [];
  class Element {
    constructor() { this.classList = { toggle() {} }; }
    addEventListener() {} append() {} setAttribute() {} removeAttribute() {} focus() {}
  }
  const original = globalThis.document;
  globalThis.document = { createElement() { const e = new Element(); nodes.push(e); return e; } };
  try {
    const modal = createSignIn({ net: { features: { chat: true } } }, {});
    const intro = nodes.find(e => e.className === 'si-intro');
    const input = nodes.find(e => e.className === 'si-input');
    modal.open();
    modal.onAuth({ state: 'code_sent', code: '001234' });
    assert.match(intro.textContent, /test server/i);
    assert.match(intro.textContent, /001234/);
    assert.equal(input.value, '001234');
    modal.close(); modal.open();
    modal.onAuth({ state: 'code_sent' });
    assert.doesNotMatch(intro.textContent, /test server|001234/i);
    assert.equal(input.value, '');
  } finally { globalThis.document = original; }
});

test('ambient stream messages never establish whisper eligibility', async () => {
  const { whispers } = await import('./whispers.js');
  const handlers = new Map();
  const net = {
    auth: { account: { pid: 'me' } }, selfId: 10,
    chat: { blocked: new Set() }, features: { pm: true, stream: true },
    on: (type, handler) => handlers.set(type, handler),
  };
  const notices = [];
  const ui = whispers(net, { replaceChildren() {} }, msg => notices.push(msg), () => {});
  const from = { id: 1, pid: 'unknown', name: '<b>Visitor</b>' };
  assert.equal(ui.presencePeer(from), null);
  net.features.stream = false;
  assert.equal(ui.presencePeer(from), null);
  const marked = { ...from, whisperTarget: 'w_' + 'a'.repeat(24) };
  assert.equal(ui.presencePeer(marked).whisperTarget, marked.whisperTarget);
  handlers.get('err')({ ref: 'pm', code: 'pm_refused' });
  assert.deepEqual(notices, ['Whisper: pm_refused']);
  handlers.get('blocked')({ ids: [from.pid] });
  assert.equal(ui.accounts.size, 0);
  net.chat.blocked.add(from.pid);
  assert.equal(ui.open(from), null);
  handlers.get('state')('offline');
  assert.equal(ui.accounts.size, 0);
});

test('independent threads fold, preserve literal messages and clear on account change', async () => {
  class Node {
    children = [];
    append(...nodes) { this.children.push(...nodes); for (const n of nodes) n.parent = this; }
    replaceChildren() { this.children = []; }
    addEventListener() {}
    setAttribute() {}
    remove() { this.parent.children = this.parent.children.filter(n => n !== this); }
    set innerHTML(_) { throw new Error('Private text must never enter an HTML sink'); }
  }
  const original = globalThis.document;
  globalThis.document = { createElement: () => new Node() };
  try {
    const { whispers } = await import('./whispers.js');
    const deck = new Node();
    const events = new Map();
    const me = { pid: 'self', name: 'Me' };
    const net = { auth: {account: me}, features: {pm:true}, chat: {blocked:new Set()}, on:(k,f)=>events.set(k,f) };
    const menu = whispers(net, deck, () => {}, () => {});
    const peers = [{ pid:'p1', name:'<b>A</b>' }, { pid:'p2', name:'B' }];
    peers.forEach((peer, i) => events.get('pm')({id:i + 1, from:peer, to:me, text:'<em>hi</em>'}));
    assert.equal(deck.children.length, 2);
    for (const [i, el] of deck.children.entries()) {
      const [head, log] = el.children;
      assert.equal(log.hidden, true);
      assert.match(head.children[0].textContent, /\(1\)$/);
      assert.equal(log.children[0].textContent, peers[i].name + ' · <em>hi</em>');
    }
    menu.open(peers[0]); assert.equal(deck.children[0].children[1].hidden, false);
    assert.equal(deck.children[1].children[1].hidden, true);
    events.get('blocked')({ids:['p2']}); assert.equal(deck.children.length, 1);
    net.auth.account = null;
    events.get('auth')({state:'signed_out'});
    assert.equal(deck.children.length, 0); assert.equal(menu.accounts.size, 0);
  } finally { globalThis.document = original; }
});

test('a silent presence target and its delivered PM use one thread and one /w recipient', async () => {
  class Node {
    children = [];
    append(...nodes) { this.children.push(...nodes); }
    setAttribute() {} addEventListener() {} replaceChildren() { this.children = []; }
  }
  const original = globalThis.document;
  globalThis.document = { createElement: () => new Node() };
  try {
    const { whispers } = await import('./whispers.js');
    const address = 'w_' + 'a'.repeat(24);
    const player = { id: 3, name: 'Blue Owl', whisperTarget: address };
    const me = { pid: 'own', name: 'Self' }, peer = { pid: 'correspondent', name: player.name };
    const events = new Map(), deck = new Node();
    const net = { auth: { account: me }, features: { pm: true }, chat: { blocked: new Set() },
      players: new Map([[player.id, player]]), on: (name, fn) => events.set(name, fn) };
    const pm = whispers(net, deck, () => {}, () => {});
    const first = command('/w Blue Owl hi', pm.recipients());
    assert.equal(first.peer.whisperTarget, address);
    const thread = pm.open(first.peer);
    events.get('pm')({ id: 1, from: me, to: peer, text: first.text, whisperTarget: address });
    assert.equal(thread.key, peer.pid);
    events.get('pm')({ id: 2, from: peer, to: me, text: 'Reply', whisperTarget: address });
    assert.equal(deck.children.length, 1);
    assert.equal(command('/w Blue Owl again', pm.recipients()).peer.pid, peer.pid);
    assert.equal(pm.open(pm.presencePeer(player)), thread);
    // A later address on the same player object must never inherit the earlier socket identity.
    player.whisperTarget = 'w_' + 'b'.repeat(24);
    assert.ok(!pm.presencePeer(player).pid);
    delete player.whisperTarget; assert.equal(pm.presencePeer(player), null);
    assert.equal(command('/w Blue Owl after withdrawal', pm.recipients()), null);
  } finally { globalThis.document = original; }
});

test('the shared chat action uses the current player ID for a social block', async () => {
  const { createChat } = await import('../chat.js');
  const original = globalThis.document, oldWindow = globalThis.window;
  globalThis.window = new EventTarget();
  class Element {
    classList = { toggle() {}, add() {} };
    append() {} addEventListener() {} setAttribute() {}
  }
  globalThis.document = { createElement: () => new Element() };
  try {
    const requests = [];
    const net = { players: new Map([[11, { id: 11, pid: 'previous-user' }]]),
      chat: { block: target => { requests.push(target); return true; } } };
    const chat = createChat({ net }, {});
    assert.equal(chat.blockPlayer(11, 'Student', true), true);
    assert.deepEqual(requests, [{ playerId: 11 }]);
    assert.equal(chat.blockPlayer(11, 'Student'), true);
    assert.deepEqual(requests[1], 'previous-user');
  } finally { globalThis.document = original; globalThis.window = oldWindow; }
});
