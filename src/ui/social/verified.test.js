// "UNR verified" badge on the client (wave 3B CHATON, VITE_VERIFIED=1): only shows what the server said, as a sibling
// of the name (the name's own text never changes), and nothing at all while the build switch is off.
// Chat lines (campus, nearby, whisper, the passive feed, the phone strip) never draw it: only signed-in players can
// type, so a missing check there would mark every other line as a simulated person. The name plate, the person menu
// and the Character page still draw it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, El } from './fakedom.js';
import { isVerified, badgeEl, addBadge, drawMark, VERIFIED, VERIFIED_LABEL, _setVerifiedForTests } from './verified.js';

const badgesIn = (el) => el.all('vbadge');
const chatLine = (id, name, text, pid, verified, ch = 'campus') => ({ id, ch, text, ts: Date.now() + id, from: { id: 100 + id, pid, name, ...(verified ? { verified: true } : {}) } });

async function makeChat(o = {}) {
  const s = setup({ features: { chat: true, pm: true, stream: true }, account: { pid: 'me0000000001', name: 'Me Myself 01', terms: 'x' }, ...o });
  const { createChat } = await import('../chat.js');
  const chat = createChat(s.api, { ...s.opts, moba: o.moba ?? false });
  chat.bind(); chat.update(1); s.flush();
  return { ...s, chat, root: chat.el };
}

test('helpers: off by default in node; isVerified needs the switch and verified === true', () => {
  assert.equal(VERIFIED, false, 'no VITE_VERIFIED in node: the build switch is off');
  assert.equal(isVerified({ verified: true }), false);
  assert.equal(isVerified({ verified: true }, true), true);
  assert.equal(isVerified({ verified: 'yes' }, true), false);
  assert.equal(isVerified(null, true), false);
  globalThis.document = { createElement: (t) => new El(t) };
  const b = badgeEl();
  assert.equal(b.className, 'vbadge'); assert.equal(b.getAttribute('role'), 'img'); assert.equal(b.getAttribute('aria-label'), VERIFIED_LABEL);
  assert.match(b._html, /<svg/); assert.ok(!/@/.test(b._html));
  const parent = new El('div'), name = new El('strong'); name.textContent = 'Quiet Heron 42'; parent.append(name, new El('span'));
  assert.equal(addBadge(name, { verified: true }, false), false);
  assert.equal(parent.children.length, 2);
  assert.equal(addBadge(name, { verified: true }, true), true);
  assert.equal(parent.children[1].className, 'vbadge', 'right after the name');
  assert.equal(name.textContent, 'Quiet Heron 42', 'the name text is unchanged');
  const calls = [];
  const g = new Proxy({}, { get: (_, k) => (k in _ ? _[k] : (...a) => calls.push([k, ...a])), set: (o, k, v) => { o[k] = v; return true; } });
  drawMark(g, 10, 10, 6);
  assert.ok(calls.some((c) => c[0] === 'arc') && calls.some((c) => c[0] === 'stroke'));
});

test('chat lines: a verified sender gets no check (campus, nearby, the feed, the phone strip); switch off shows none', async (t) => {
  t.after(() => _setVerifiedForTests(false));
  for (const moba of [false, true]) {
    _setVerifiedForTests(true);
    const k = await makeChat({ moba });
    k.emit('chat', chatLine(1, 'Quiet Heron 42', 'from a verified student', 'acct00000001', true));
    k.emit('chat', chatLine(2, 'Amber Fox 12', 'from someone else', 'botpid000001', false, 'near'));
    if (moba) {
      const feed = k.root.all('chat-feed')[0];
      const fed = feed.all('chat-line').filter((l) => /from a verified|from someone/.test(l.textContent));
      assert.ok(fed.length >= 2, 'both lines are on the passive feed');
      assert.equal(badgesIn(feed).length, 0, 'the feed draws no check');
    }
    k.chat.open?.(); k.flush();
    const lines = k.root.all('chat-line').filter((l) => /from a verified|from someone/.test(l.textContent));
    assert.ok(lines.length >= 2, `moba=${moba}: both lines rendered`);
    for (const l of lines) {
      const name = l.all('chat-name')[0];
      assert.equal(badgesIn(l).length, 0, `moba=${moba}: no check on a chat line`);
      if (/verified student/.test(l.textContent)) assert.equal(name.textContent, 'Quiet Heron 42');
    }
    _setVerifiedForTests(false);
    const off = await makeChat({ moba });
    off.emit('chat', chatLine(3, 'Quiet Heron 42', 'switch off line', 'acct00000001', true));
    off.chat.open?.(); off.flush();
    assert.equal(badgesIn(off.root).length, 0, `moba=${moba}: switch off`);
  }
  _setVerifiedForTests(true);
  const phone = await makeChat({ mobile: true, moba: false });
  phone.emit('chat', chatLine(4, 'Quiet Heron 42', 'strip verified line', 'acct00000001', true));
  const strip = phone.root.all('chat-strip')[0];
  assert.ok(strip.all('chat-line').some((l) => /strip verified line/.test(l.textContent)), 'the phone strip shows the line');
  assert.equal(badgesIn(strip).length, 0, 'the phone strip draws no check');
});

test('history and whispers draw no check either', async (t) => {
  _setVerifiedForTests(true);
  t.after(() => _setVerifiedForTests(false));
  const k = await makeChat({ moba: true });
  k.emit('history', { ch: 'campus', items: [chatLine(5, 'Bright Elk 07', 'an old verified line', 'acct00000005', true)] });
  k.emit('pm', { id: 9, from: { pid: 'acct00000005', name: 'Bright Elk 07', verified: true }, to: { pid: 'me0000000001', name: 'Me Myself 01', verified: true }, text: 'psst', ts: Date.now() });
  k.chat.open?.(); k.flush();
  const hist = k.root.all('chat-line').find((l) => /an old verified line/.test(l.textContent));
  assert.ok(hist && badgesIn(hist).length === 0, 'history line has no check');
  const pm = k.root.all('chat-line').find((l) => /psst/.test(l.textContent));
  assert.ok(pm && badgesIn(pm).length === 0, 'incoming whisper line has no check');
});

test('a verified sender: no check on the chat line, while the name plate and the person menu draw it', async (t) => {
  _setVerifiedForTests(true);
  t.after(() => _setVerifiedForTests(false));
  const k = await makeChat({ moba: true });
  k.emit('chat', chatLine(8, 'Quiet Heron 42', 'hello from a verified sender', 'acct00000001', true));
  k.chat.open?.(); k.flush();
  const line = k.root.all('chat-line').find((l) => /hello from a verified sender/.test(l.textContent));
  assert.ok(line, 'the chat line rendered');
  assert.equal(line.all('chat-name')[0].textContent, 'Quiet Heron 42');
  assert.equal(badgesIn(line).length, 0, 'the chat line draws no check');

  globalThis.document = { createElement: (tag) => Object.assign(new El(tag), { dataset: {} }), activeElement: null };
  globalThis.window = { innerWidth: 1440, innerHeight: 900 };
  const { personMenu } = await import('../../mmo/ui.js');
  const menu = personMenu({ name: 'Quiet Heron 42', level: 3, raw: { verified: true } }, [{ id: 'whisper', label: 'Whisper', enabled: true }], 10, 10, () => {});
  assert.equal(badgesIn(menu).length, 1, 'the person menu draws the check');
  const plain = personMenu({ name: 'Amber Fox 12', level: 3, raw: {} }, [{ id: 'whisper', label: 'Whisper', enabled: true }], 10, 10, () => {});
  assert.equal(badgesIn(plain).length, 0, 'an unverified menu draws none');

  const arcs = await plateArcs(true);
  assert.equal(arcs, 1, 'the name plate draws the check');
  assert.equal(await plateArcs(false), 0, 'an unverified plate draws none');
});

/** How many circle arcs a name plate paints. The check is the only arc on a plain plate. */
async function plateArcs(verified) {
  const calls = [];
  const g = new Proxy({ measureText: () => ({ width: 90 }) }, {
    get(t, k) { if (k in t) return t[k]; return (...a) => { calls.push(k); }; },
    set(t, k, v) { t[k] = v; return true; },
  });
  const canvas = { clientWidth: 1440, clientHeight: 900, width: 0, height: 0, getContext: () => g };
  globalThis.document = { getElementById: (id) => (id === 'net-overlay' ? canvas : null), createElement: (t) => new El(t) };
  globalThis.window = { devicePixelRatio: 1, innerWidth: 1440, innerHeight: 900 };
  const { createOverlay } = await import('../../net/overlay.js');
  const THREE = {
    Vector3: class { set() { return this; } project() { this.x = 0; this.y = 0.2; this.z = 0; return this; } },
    Color: class { getHexString() { return 'ffffff'; } },
  };
  const player = { x: 0, y: 0, z: 10, dist2: 100, mode: 'walk', name: 'Quiet Heron 42', level: 3, verified: verified === true, look: null };
  const overlay = createOverlay({ THREE, palette: {} }, { self: { bubble: null }, level: 1 }, { showOwnTag: false });
  assert.ok(overlay, 'the overlay canvas is there');
  overlay.draw({ position: { x: 0, z: 0 }, updateMatrixWorld() {} }, 0, [player]);
  return calls.filter((c) => c === 'arc').length;
}

test('MMO person menu: badge for a verified player (from the server join frame), none for others', async (t) => {
  _setVerifiedForTests(true);
  t.after(() => _setVerifiedForTests(false));
  globalThis.document = { createElement: (tag) => Object.assign(new El(tag), { dataset: {} }), activeElement: null };
  globalThis.window = { innerWidth: 1440, innerHeight: 900 };
  const { personMenu } = await import('../../mmo/ui.js');
  const rows = [{ id: 'whisper', label: 'Whisper', enabled: true }];
  const yes = personMenu({ name: 'Quiet Heron 42', level: 3, raw: { verified: true } }, rows, 10, 10, () => {});
  assert.equal(badgesIn(yes).length, 1);
  const no = personMenu({ name: 'Amber Fox 12', level: 3, raw: { verified: false } }, rows, 10, 10, () => {});
  assert.equal(badgesIn(no).length, 0);
  const npc = personMenu({ name: 'Clara', level: 9, role: 'Librarian', raw: {} }, rows, 10, 10, () => {});
  assert.equal(badgesIn(npc).length, 0);
});

test('appendBadge: inside a block or grid name (Character, sheet), the name text stays the name', async () => {
  const { appendBadge } = await import('./verified.js');
  globalThis.document = { createElement: (t) => new El(t) };
  const name = new El('strong'); name.textContent = 'Quiet Heron 42';
  assert.equal(appendBadge(name, { verified: true }, false), false, 'switch off: nothing');
  assert.equal(appendBadge(name, { verified: false }, true), false);
  assert.equal(appendBadge(name, { verified: true }, true), true);
  assert.equal(name.children.at(-1).className, 'vbadge');
  assert.equal(name.textContent, 'Quiet Heron 42', 'the SVG adds no text');
  name.textContent = 'Quiet Heron 42';
  assert.equal(name.all ? name.all('vbadge').length : name.children.filter((c) => c.className === 'vbadge').length, 0, 'a new text drops the old badge');
});
