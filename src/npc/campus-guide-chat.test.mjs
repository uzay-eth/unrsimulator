// Campus Guide in src/ui/chat.js (docs/designs/campus-guide.md sections 3 and 5): the guide line kind in the log, the
// passive feed and the strip, and the desktop "[Enter] to chat" pill. Uses the chat tests' small DOM stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, line, El, texts } from '../ui/social/fakedom.js';
import { readFileSync } from 'node:fs';

// the two DOM calls the reply card uses that the shared stand-in does not have
El.prototype.insertBefore = function insertBefore(n, ref) {
  if (n.parent) n.remove();
  const i = ref ? this.children.indexOf(ref) : -1;
  n.parent = this;
  if (i < 0) this.children.push(n); else this.children.splice(i, 0, n);
  return n;
};
El.prototype.remove = function remove() { const p = this.parent; if (!p) return; const i = p.children.indexOf(this); if (i >= 0) p.children.splice(i, 1); this.parent = null; };
Object.defineProperty(El.prototype, 'parentNode', { get() { return this.parent; } });

async function makeChat({ moba = true, mobile = false, account = { pid: 'me', name: 'Me' } } = {}) {
  let clock = 1000;
  const s = setup({ mobile, account, features: { chat: true, stream: true } });
  const { createChat } = await import('../ui/chat.js');
  const chat = createChat(s.api, { ...s.opts, moba, now: () => clock });
  chat.bind(); chat.update(1); s.flush();
  return { ...s, chat, root: chat.el, advance(ms) { clock += ms; } };
}
const guide = (over = {}) => {
  const runs = [];
  return { runs, line: { ch: 'campus', name: 'Campus Guide', lines: ['Your first class is GEOL 101.', 'Follow the gold pointer.'], action: { label: 'Show me: Paul Laxalt Mineral Engineering', run: () => runs.push(1) }, ...over } };
};
const guideLines = (el) => el.all('is-guide');

test('guide line: in the log with GUIDE tag, name, text and a real button; not tappable for Block/Report', async () => {
  const t = await makeChat();
  t.chat.closeActive?.();
  const g = guide();
  assert.equal(t.chat.addGuideLine(g.line), true);
  t.chat._setActive(true); t.flush();
  const log = t.root.all('chat-log')[0];
  const [d] = guideLines(log);
  assert.ok(d, 'rendered in the log');
  assert.equal(d.tagName, 'DIV');
  assert.equal(d.classList.contains('is-tap'), false);
  assert.equal(d.all('chat-guide-tag')[0].textContent, 'GUIDE');
  assert.equal(d.all('chat-guide-name')[0].textContent, 'Campus Guide');
  assert.equal(d.all('chat-text')[0].textContent, 'Your first class is GEOL 101. Follow the gold pointer.');
  const b = d.all('chat-guide-go')[0];
  assert.equal(b.tagName, 'BUTTON');
  assert.equal(b.textContent, 'Show me: Paul Laxalt Mineral Engineering');
  assert.equal(b._html, undefined, 'textContent only');
  b.click();
  assert.equal(g.runs.length, 1);
  assert.equal(t.root.all('chat-actions').filter((a) => !a.hidden && a.children.length).length, 0, 'no Block/Report/Message bar');
  assert.equal(t.sent.length, 0, 'nothing is sent');
});

test('guide line: survives a re-render and history; cap of 6 per channel; bad input refused', async () => {
  const t = await makeChat();
  for (let i = 0; i < 8; i++) t.chat.addGuideLine(guide({ lines: ['n' + i, 'x'] }).line);
  t.chat.addGuideLine(guide({ ch: 'near', lines: ['near', 'x'] }).line);
  t.emit('history', { ch: 'campus', items: [line(1, 'campus', 'Ana', 'hello')] });
  t.chat._setActive(true); t.flush();
  t.chat._setActive(false); t.chat._setActive(true); t.flush();
  const texts = guideLines(t.root.all('chat-log')[0]).map((d) => d.all('chat-text')[0].textContent);
  assert.deepEqual(texts, ['n2 x', 'n3 x', 'n4 x', 'n5 x', 'n6 x', 'n7 x', 'near x'], 'oldest campus ones dropped, near kept');
  assert.equal(t.chat.addGuideLine({ ch: 'pm', lines: ['a'] }), false);
  assert.equal(t.chat.addGuideLine({ ch: 'campus', lines: [] }), false);
  assert.equal(t.chat.addGuideLine(null), false);
  // a block of a real player leaves the guide lines alone
  t.emit('blocked', { ids: ['p1'] });
  t.flush();
  assert.equal(guideLines(t.root.all('chat-log')[0]).length, 7);
});

test('reply card: one stable card above the pill with the two lines, a Show me button and x; 25 s; replaced by newer', async () => {
  for (const mobile of [false, true]) {
    const t = await makeChat({ mobile });
    const kids = () => t.root.children.map((c) => c.className.split(' ')[0]);
    assert.equal(t.root.all('chat-guide-card').length, 0, 'not in the page before a reply');
    const g = guide();
    t.chat.addGuideLine(g.line);
    t.chat._renderFeed();
    const card = t.chat.guideCard;
    assert.ok(card && !card.hidden);
    assert.deepEqual(kids().slice(0, 3), ['chat-feed', 'chat-guide-card', 'chat-moba-btn'], 'between the passive feed and the pill');
    assert.equal(guideLines(t.root.all('chat-feed')[0]).length, 0, 'the fading feed does not repeat it');
    assert.equal(card.all('chat-guide-tag')[0].textContent, 'GUIDE');
    assert.equal(card.all('chat-guide-name')[0].textContent, 'Campus Guide');
    assert.deepEqual(card.all('chat-guide-card-l').map((l) => l.textContent), ['Your first class is GEOL 101.', 'Follow the gold pointer.']);
    const go = card.all('chat-guide-go')[0];
    assert.equal(go.tagName, 'BUTTON');
    // the feed re-renders: the same card element stays
    t.advance(5000); t.chat.update(0.2); t.chat._renderFeed();
    assert.equal(t.chat.guideCard, card);
    go.click();
    assert.equal(g.runs.length, 1, 'Show me runs the pointer');
    assert.equal(t.chat.guideCard, null, 'and the card goes');
    assert.equal(t.root.all('chat-guide-card').length, 0);
    t.chat._setActive(true); t.flush();
    assert.equal(guideLines(t.root.all('chat-log')[0]).length, 1, 'the log line stays');
    t.chat._setActive(false); t.flush();

    // x dismisses; a newer reply replaces; 25 s ends it
    t.chat.addGuideLine(guide().line);
    t.chat.guideCard.all('chat-guide-x')[0].click();
    assert.equal(t.chat.guideCard, null);
    t.chat.addGuideLine(guide({ lines: ['one', 'a'] }).line);
    const first = t.chat.guideCard;
    t.chat.addGuideLine(guide({ lines: ['two', 'b'] }).line);
    assert.equal(t.root.all('chat-guide-card').length, 1, 'one card');
    assert.equal(t.chat.guideCard.all('chat-guide-card-l')[0].textContent, 'two');
    assert.equal(first, t.chat.guideCard, 'the same element, refilled');
    t.advance(24000); t.chat.update(0.1);
    assert.ok(t.chat.guideCard);
    t.advance(1001); t.chat.update(0.1);
    assert.equal(t.chat.guideCard, null, 'gone after 25 s');
    // the switch goes off
    t.chat.addGuideLine(guide().line);
    t.chat.hideGuideCard();
    assert.equal(t.root.all('chat-guide-card').length, 0);
  }
});

test('reply card: shown the same way with the chat box off (strip build)', async () => {
  const t = await makeChat({ moba: false, mobile: true });
  t.chat.addGuideLine(guide().line);
  assert.ok(t.chat.guideCard && !t.chat.guideCard.hidden);
  assert.equal(t.chat.guideCard.all('chat-guide-go')[0].tagName, 'BUTTON');
});

test('guide line: the strip (chat box off, phone) shows it without an action', async () => {
  const t = await makeChat({ moba: false, mobile: true });
  t.chat.addGuideLine(guide().line);
  t.chat.update(1); t.flush();
  const strip = t.root.all('chat-strip')[0];
  const [sl] = guideLines(strip);
  assert.ok(sl, 'in the strip');
  assert.equal(sl.tagName, 'SPAN');
  assert.equal(sl.all('chat-guide-go').length, 0);
});

test('Enter pill: "[Enter] to chat" with a key cap while on, back to exactly "Enter" when off; phones keep "Chat"', async () => {
  const t = await makeChat();
  const btn = t.root.all('chat-moba-btn')[0];
  const lbl = t.root.all('chat-moba-lbl')[0];
  assert.equal(lbl.textContent, 'Enter');
  assert.equal(lbl.children.length, 0);
  t.chat.setGuideHint(true, { pulse: true });
  assert.ok(t.root.classList.contains('cg-on') && t.root.classList.contains('cg-pulse'));
  assert.equal(lbl.textContent, 'Enter to chat');
  assert.equal(lbl.all('chat-moba-kbd')[0].tagName, 'KBD');
  t.chat.setGuideHint(true, { pulse: false });
  assert.equal(t.root.classList.contains('cg-pulse'), false);
  t.chat.setGuideHint(false);
  assert.equal(t.root.classList.contains('cg-on'), false);
  assert.equal(lbl.textContent, 'Enter');
  assert.equal(lbl.children.length, 0);
  assert.ok(btn);

  const p = await makeChat({ mobile: true });
  const pl = p.root.all('chat-moba-lbl')[0];
  p.chat.setGuideHint(true, { pulse: true });
  assert.equal(pl.textContent, 'Chat');
  p.chat.setGuideHint(false);
  assert.equal(pl.textContent, 'Chat');
});

test('passive feed: a guide line takes no slot from real lines and never leaves an empty feed box', async () => {
  const t = await makeChat();
  const feed = t.root.all('chat-feed')[0];
  t.chat.addGuideLine(guide().line);
  t.chat._renderFeed();
  assert.equal(feed.hidden, true, 'a guide line alone: no empty feed box (the card shows it)');
  for (let i = 1; i <= 3; i++) t.emit('chat', line(i, 'campus', 'P' + i, 'line ' + i, 'pid' + i + 'abcdefgh'));
  t.chat.addGuideLine(guide().line);
  for (let i = 4; i <= 6; i++) t.emit('chat', line(i, 'campus', 'P' + i, 'line ' + i, 'pid' + i + 'abcdefgh'));
  t.chat._renderFeed();
  assert.equal(feed.hidden, false);
  assert.deepEqual(texts(feed), ['line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6'], 'all six desktop slots are real lines');
});

test('reply card: sign-out and account deletion take the previous account\'s card away', async () => {
  for (const reason of [undefined, 'deleted']) {
    const t = await makeChat();
    t.chat.addGuideLine(guide().line);
    assert.ok(t.chat.guideCard);
    t.net.auth.account = null;
    t.emit('auth', reason ? { state: 'signed_out', reason } : { state: 'signed_out' });
    assert.equal(t.chat.guideCard, null);
    assert.equal(t.root.all('chat-guide-card').length, 0, 'not in the page for the guest');
  }
});

test('reply card css: hidden over any open chat panel (moba active, or a non-moba chat that is not folded)', () => {
  const css = readFileSync(new URL('../ui/social.css', import.meta.url), 'utf8');
  const rule = css.split('\n').find((l) => l.includes('.chat-guide-card[hidden]'));
  assert.ok(rule && /display:\s*none/.test(rule));
  assert.ok(rule.includes('.chat.is-moba.is-active > .chat-guide-card'));
  assert.ok(rule.includes('.chat:not(.is-moba):not(.is-collapsed) > .chat-guide-card'), 'non-moba open = not .is-collapsed (chat.js isOpen)');
});

test('reply card css: the pointer button wraps a long place name instead of cutting it off', () => {
  const css = readFileSync(new URL('../ui/social.css', import.meta.url), 'utf8');
  const rule = css.split('\n').find((l) => l.startsWith('.unr-ui .chat-guide-card .chat-guide-go {'));
  assert.ok(rule, 'card button rule');
  assert.ok(/white-space:\s*normal/.test(rule) && /overflow:\s*visible/.test(rule) && /text-overflow:\s*clip/.test(rule));
  // the phone rule keeps the 44 px press height and must not turn the cut-off back on
  const phone = css.split('\n').find((l) => l.startsWith('.unr-ui.is-mobile .chat-guide-card .chat-guide-go {'));
  assert.ok(phone && /min-height:\s*44px/.test(phone) && !/nowrap|ellipsis/.test(phone));
});
