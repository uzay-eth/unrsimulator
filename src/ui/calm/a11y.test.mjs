// node --test src/ui/calm/a11y.test.mjs : the calm HUD's accessibility details (issue #105, point 4)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { clockLabel, menuFocusOnEsc, escFocusKind, T_CLOCK } from './hud.js';
import { buttonKeepsKey, keptKeyNeedsClick, keepButtonKeys, KEY_SURFACES } from '../keys.js';

test('clock: its accessible name is the time, the weather and the temperature it shows', () => {
  assert.equal(clockLabel('9:48 PM', 'Overcast', '33°F'), '9:48 PM, Overcast, 33°F');
  assert.equal(clockLabel('12:00 PM', '', ''), '12:00 PM');
  assert.equal(clockLabel('', '', ''), '', 'nothing shown yet: no aria-label, the title is the name');
});

test('clock: what it does is said once: the title (the description) is not repeated in the name', () => {
  assert.equal(T_CLOCK, 'Reno time. Tap to change time and weather.');
  assert.ok(!clockLabel('9:48 PM', 'Overcast', '33°F').includes('Tap to change'));
  // the wiring: the button's title stays the sentence, and the name is set from clockLabel (or removed when empty)
  const src = fs.readFileSync(new URL('./hud.js', import.meta.url), 'utf8');
  assert.match(src, /clock\.title = T_CLOCK;/);
  assert.ok(!/setAttribute\('aria-label', T_CLOCK\)/.test(src), 'the name is never the title\'s sentence');
  assert.match(src, /if \(name\) clock\.setAttribute\('aria-label', name\); else clock\.removeAttribute\('aria-label'\);/);
});

test('Esc on the menu list: the focus goes to Menu only after a keyboard open, and never away from a field', () => {
  assert.equal(menuFocusOnEsc({ openedBy: 'key', focus: 'menu' }), true, 'keyboard open, focus in the list: back to Menu');
  assert.equal(menuFocusOnEsc({ openedBy: 'key', focus: 'none' }), true, 'keyboard open ("All tools" by Enter), focus nowhere');
  assert.equal(menuFocusOnEsc({ openedBy: 'pointer', focus: 'menu' }), false, 'mouse open: no focus ring left on Menu');
  assert.equal(menuFocusOnEsc({ openedBy: 'pointer', focus: 'none' }), false, 'a tap: nothing focused afterwards');
  assert.equal(menuFocusOnEsc({ openedBy: 'key', focus: 'other' }), false, 'a field a shortcut focused keeps the focus');
});

// a keydown on an element: which selectors it matches itself, and which of its ancestors' it is inside
const key = (k, { tag = 'button', inside = [], disabled = false, mod = {} } = {}) => ({
  key: k === 'Space' ? ' ' : k, code: k === 'Space' ? 'Space' : k, ...mod,
  target: { disabled, matches: (sel) => sel.split(',').map((x) => x.trim()).includes(tag), closest: (sel) => (sel.split(',').map((x) => x.trim()).some((x) => inside.includes(x)) ? {} : null) },
});

test('Enter and Space press a focused button of an MMO window or of the open menu list', () => {
  for (const k of ['Enter', 'Space']) {
    assert.equal(buttonKeepsKey(key(k, { inside: ['.mmo-win'] })), true, k + ' in the System window');
    assert.equal(buttonKeepsKey(key(k, { inside: ['.calm-menu-open .hud-tools'] })), true, k + ' on a row of the open list');
    assert.equal(buttonKeepsKey(key(k, { inside: ['.calm-menu-open .calm-menu-head'] })), true, k + ' on a chip in the list\'s head');
    assert.equal(buttonKeepsKey(key(k, { tag: 'a[href]', inside: ['.mmo-win'] })), true, k + ' on a link in a window');
  }
});

test('everywhere else Enter stays the chat key and Space the jump, as on main', () => {
  for (const k of ['Enter', 'Space']) {
    assert.equal(buttonKeepsKey(key(k)), false, k + ' on a HUD button outside a window (the Menu button, a touch button)');
    assert.equal(buttonKeepsKey(key(k, { tag: 'div', inside: ['.mmo-win'] })), false, k + ' on a window\'s text, not a button');
    assert.equal(buttonKeepsKey(key(k, { inside: ['.mmo-win'], disabled: true })), false, k + ' on a disabled button');
    assert.equal(buttonKeepsKey(key(k, { inside: ['.mmo-win'], mod: { ctrlKey: true } })), false, k + ' with Ctrl');
    assert.equal(buttonKeepsKey({ key: k === 'Space' ? ' ' : k, code: k, target: null }), false);
  }
  assert.equal(buttonKeepsKey(key('KeyE', { inside: ['.mmo-win'] })), false, 'other keys are not kept');
  assert.equal(buttonKeepsKey(key('Escape', { inside: ['.mmo-win'] })), false);
  // the closed list's toolbar (the old HUD shows .hud-tools always) is not a keyboard surface
  assert.ok(!KEY_SURFACES.split(',').map((x) => x.trim()).includes('.hud-tools'));
});

test('the HUD asks before the chat key and before an open dialogue, and stops nothing on the way down', () => {
  const hud = fs.readFileSync(new URL('../hud.js', import.meta.url), 'utf8');
  const at = hud.indexOf('if (buttonKeepsKey(e)) return;'), chatAt = hud.indexOf("if (e.key === 'Enter' && chat.isVisible"), dlgAt = hud.indexOf('if (dlg.isOpen && !anyOpen() && (e.code ===');
  assert.ok(at > 0 && chatAt > at, 'before the Enter-opens-chat line');
  assert.ok(dlgAt > at, 'before the line that gives Enter to an open dialogue (a window opened over it has the focus)');
  assert.ok(hud.includes('keepButtonKeys();'), 'the bubble-phase stop is installed');
  assert.match(fs.readFileSync(new URL('../../mmo/ui.js', import.meta.url), 'utf8'), /h\('section', 'mmo-win'/);
  assert.match(fs.readFileSync(new URL('../../mmo/ui.js', import.meta.url), 'utf8'), /'mmo-invite'/);
  assert.match(fs.readFileSync(new URL('./hud.js', import.meta.url), 'utf8'), /classList\.toggle\('calm-menu-open'/);
});

// ---- after the review of PR #235 ----

test('Esc with a field focused: the field counts as "other" although the HUD has already blurred it', () => {
  const menuBtn = { nodeType: 1 }, inList = { nodeType: 1 }, inHead = { nodeType: 1 }, field = { nodeType: 1, tagName: 'INPUT' }, body = { nodeType: 1 }, root = { nodeType: 1 };
  const parts = { body, root, menuBtn, tools: { contains: (x) => x === inList }, head: { contains: (x) => x === inHead } };
  assert.equal(escFocusKind(field, parts), 'other', 'the event\'s target, whatever document.activeElement is by now');
  assert.equal(menuFocusOnEsc({ openedBy: 'key', focus: escFocusKind(field, parts) }), false, 'Menu does not take the focus');
  assert.equal(escFocusKind(body, parts), 'none');
  assert.equal(escFocusKind(root, parts), 'none');
  assert.equal(escFocusKind(null, parts), 'none');
  assert.equal(escFocusKind({ nodeType: 9 }, parts), 'none', 'the document itself');
  for (const el of [menuBtn, inList, inHead]) assert.equal(escFocusKind(el, parts), 'menu');
  // the calm HUD reads the event's target, not document.activeElement
  const src = fs.readFileSync(new URL('./hud.js', import.meta.url), 'utf8');
  assert.match(src, /escFocusKind\(e\.target,/);
});

test('a button by role only (the people chip in the menu head) is clicked by the HUD; a real button is left to the browser', () => {
  const chip = key('Enter', { tag: '[role="button"]', inside: ['.calm-menu-open .calm-menu-head'] });
  assert.equal(buttonKeepsKey(chip), true);
  assert.equal(keptKeyNeedsClick(chip), true);
  assert.equal(keptKeyNeedsClick({ ...chip, repeat: true }), false, 'a held key presses once');
  assert.equal(keptKeyNeedsClick({ ...chip, defaultPrevented: true }), false, 'its own key handler has already pressed it');
  assert.equal(keptKeyNeedsClick(key('Enter', { inside: ['.mmo-win'] })), false, 'a real button: the browser presses it');
  assert.equal(keptKeyNeedsClick(key('Space', { tag: 'a[href]', inside: ['.mmo-win'] })), false);
  // the listener: on document, as the event comes back up; it clicks a role button, and stops the key there
  const calls = []; let handler = null;
  keepButtonKeys({ addEventListener: (type, fn, opts) => { calls.push([type, opts]); handler = fn; } });
  assert.deepEqual(calls, [['keydown', undefined]], 'one keydown listener in the bubble phase');
  const ev = (base) => { const log = []; return { log, e: { ...base, preventDefault: () => log.push('prevent'), stopPropagation: () => log.push('stop'), target: { ...base.target, click: () => log.push('click') } } }; };
  let r = ev(chip); handler(r.e); assert.deepEqual(r.log, ['prevent', 'click', 'stop']);
  r = ev(key('Enter', { inside: ['.mmo-win'] })); handler(r.e); assert.deepEqual(r.log, ['stop'], 'a real button: only stopped before the game hears it');
  r = ev(key('Enter', { inside: [] })); handler(r.e); assert.deepEqual(r.log, [], 'a button anywhere else: untouched, Enter is the chat key');
  r = ev(key('a', { inside: ['.mmo-win'] })); handler(r.e); assert.deepEqual(r.log, [], 'another key: untouched');
});

test('a duel invite keeps Enter and Space for its Accept and Decline buttons; aria-disabled counts as disabled', () => {
  assert.ok(KEY_SURFACES.split(',').map((x) => x.trim()).includes('.mmo-invite'));
  assert.equal(buttonKeepsKey(key('Enter', { inside: ['.mmo-invite'] })), true);
  assert.equal(buttonKeepsKey(key('Space', { inside: ['.mmo-invite'] })), true);
  const off = key('Enter', { inside: ['.mmo-win'] }); off.target.getAttribute = (n) => (n === 'aria-disabled' ? 'true' : null);
  assert.equal(buttonKeepsKey(off), false);
});
