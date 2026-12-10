// The top lane on an upright phone never drops a toast's words (docs/designs/phone-hud.md, 4): a toast with no room
// above the middle of the screen waits, and once there is room it is shown again, after the banner and in the order
// the toasts came. phone/overlaps.js against a small fake DOM (node has none): boxes are given, not laid out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installOverlaps } from './phone/overlaps.js';

function fakeEl(sel, box, { text = '' } = {}) {
  const cls = new Set(sel.split('.').filter(Boolean));
  const el = {
    sel, box, hidden: false, textContent: text, offsetParent: null, style: {},
    get offsetTop() { return this.box.top; }, get offsetHeight() { return this.box.bottom - this.box.top; }, get offsetWidth() { return this.box.right - this.box.left; },
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
    closest: () => null, querySelector: () => null,
    getClientRects() { return this.hidden ? [] : [1]; },
    getBoundingClientRect() { return { ...this.box, width: this.box.right - this.box.left, height: this.box.bottom - this.box.top }; },
  };
  return el;
}

test('two toasts that wait are both shown later, in order, once Juno\'s bar has gone', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const saved = { window: globalThis.window, document: globalThis.document, gcs: globalThis.getComputedStyle };
  globalThis.window = { innerWidth: 320, innerHeight: 568 };
  globalThis.document = { querySelector: () => null };
  globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1', position: 'fixed' });
  try {
    const card = fakeEl('.mmo-qnote', { left: 12, top: 114, right: 308, bottom: 200 });
    const pill = fakeEl('.qf-busker-pill', { left: 10, top: 178, right: 310, bottom: 232 });
    const toast = fakeEl('.toast', { left: 20, top: 194, right: 300, bottom: 254 }, { text: 'First words' });
    const els = { '.qf-busker-pill': [pill], '.toast': [toast], '.mmo-qnote': [card] };
    const rootCls = new Set(['unr-ui', 'compact']);
    const root = {
      classList: Object.assign([], { contains: (c) => rootCls.has(c), add: (c) => rootCls.add(c), remove: (c) => rootCls.delete(c), toggle: (c, on) => (on ? rootCls.add(c) : rootCls.delete(c)) }),
      style: { setProperty() {}, removeProperty() {} },
      querySelector: (s) => (els[s] || [])[0] || null,
      querySelectorAll: (s) => s.split(',').flatMap((x) => els[x.trim()] || []),
    };
    const part = installOverlaps({ uiRoot: root });
    // near Juno: card to 200, bar 208-262, a toast 60 tall would end at 330 > 284 (the middle): it waits
    part.update(1); assert.ok(rootCls.has('ph-wait-toast'));
    // a second toast in the same element before the first was ever drawn
    toast.textContent = 'Second words'; part.update(1);
    toast.hidden = true; part.update(1); // the owner's timer hides it; still no room
    assert.equal(toast.hidden, true);
    // the player walks away from Juno: the bar goes, the lane has room
    els['.qf-busker-pill'] = []; part.update(1);
    assert.equal(toast.hidden, false); assert.equal(toast.textContent, 'First words');
    part.update(1); // drawn and read
    t.mock.timers.tick(3600); assert.equal(toast.hidden, true); // hidden after a toast's time
    part.update(1);
    assert.equal(toast.hidden, false); assert.equal(toast.textContent, 'Second words');
    part.update(1); t.mock.timers.tick(3600); part.update(1);
    assert.equal(toast.hidden, true); // nothing more to show
  } finally { globalThis.window = saved.window; globalThis.document = saved.document; globalThis.getComputedStyle = saved.gcs; }
});

test('a banner and a toast shown again in the same moment are each hidden by their own timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const saved = { window: globalThis.window, document: globalThis.document, gcs: globalThis.getComputedStyle };
  globalThis.window = { innerWidth: 320, innerHeight: 568 };
  globalThis.document = { querySelector: () => null };
  globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1', position: 'fixed' });
  try {
    const card = fakeEl('.mmo-qnote', { left: 12, top: 114, right: 308, bottom: 200 });
    const pill = fakeEl('.qf-busker-pill', { left: 10, top: 178, right: 310, bottom: 232 });
    const banner = fakeEl('.mmo-banner', { left: 85, top: 150, right: 235, bottom: 215 });
    const n = { textContent: 'Level 2' }, s = { textContent: 'LEVEL UP' };
    banner.querySelector = (q) => (q === '.mmo-banner-n' ? n : q === '.mmo-banner-s' ? s : null);
    const toast = fakeEl('.toast', { left: 20, top: 194, right: 300, bottom: 254 }, { text: 'Quest done' });
    const els = { '.qf-busker-pill': [pill], '.mmo-banner': [banner], '.toast': [toast], '.mmo-qnote': [card] };
    const rootCls = new Set(['unr-ui', 'compact']);
    const root = {
      classList: Object.assign([], { contains: (c) => rootCls.has(c), add: (c) => rootCls.add(c), remove: (c) => rootCls.delete(c), toggle: (c, on) => (on ? rootCls.add(c) : rootCls.delete(c)) }),
      style: { setProperty() {}, removeProperty() {} },
      querySelector: (q) => (els[q] || [])[0] || null,
      querySelectorAll: (q) => q.split(',').flatMap((x) => els[x.trim()] || []),
    };
    const part = installOverlaps({ uiRoot: root });
    part.update(1);
    assert.ok(rootCls.has('ph-wait-banner') && rootCls.has('ph-wait-toast'), 'no room under the card and the bar: both wait');
    banner.hidden = true; toast.hidden = true; part.update(1); // their owners' timers hide them unseen
    els['.qf-busker-pill'] = []; els['.mmo-qnote'] = []; part.update(1); // room for both at once
    assert.equal(banner.hidden, false); assert.equal(toast.hidden, false);
    part.update(1);
    t.mock.timers.tick(3200);
    assert.equal(banner.hidden, true, 'the banner goes after a banner\'s time (one shared timer left it up for good)');
    assert.equal(toast.hidden, false);
    t.mock.timers.tick(400);
    assert.equal(toast.hidden, true);
  } finally { globalThis.window = saved.window; globalThis.document = saved.document; globalThis.getComputedStyle = saved.gcs; }
});
