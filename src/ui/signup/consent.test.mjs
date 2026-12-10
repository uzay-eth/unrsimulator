// The consent step with the switch off (today's, element for element) and on (SIGNUP_COMPACT: the three-bullet
// summary, the same full-text box one tap away, one checkbox). docs/designs/signup-compact.md Part B.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dialog, deferred, flush, shape, CONSENT, TEXTS } from './testkit.mjs';
import { SUMMARY_LEAD, SUMMARY_BULLETS, SUMMARY_CHECK, SUMMARY_OPEN_LABEL, SUMMARY_CLOSE_LABEL } from './summary.js';

const REAL = {
  terms: readFileSync(new URL('../../../docs/chat/TERMS.md', import.meta.url), 'utf8'),
  privacy: readFileSync(new URL('../../../docs/chat/PRIVACY.md', import.meta.url), 'utf8'),
};

// release 88's consent step, pinned
const TODAY = [
  'DIV.si-consent',
  ['DIV.si-doc.allow-scroll'],
  ['LABEL.si-checkrow', ['INPUT.si-check', ''], ['SPAN', 'I am 18 or older.']],
  ['LABEL.si-checkrow', ['INPUT.si-check', ''], ['SPAN', 'I accept the terms of use and the privacy notice above.']],
  ['DIV.si-err', ''],
  ['DIV.si-row', ['BUTTON.btn.btn-primary', 'Continue'], ['BUTTON.btn.btn-ghost.btn-sm', 'Not now']],
];
const TODAY_INTRO = 'Chat is for people 18 or older with a UNR address. Read the terms of use and the privacy notice, then tick both boxes.';
const TODAY_FINE = 'Chat is logged. Abuse gets you banned. Signing in lets you write in chat and send whispers.';

function assertToday(d, msg) {
  assert.deepEqual(shape(d.consentBox), TODAY, msg);
  assert.deepEqual(d.doc.attrs, { 'aria-label': 'Terms of use and privacy notice' }, 'no id, nothing added: ' + msg);
  assert.equal(d.doc.hidden, false); assert.equal(d.doc.tabIndex, 0);
  assert.deepEqual(d.boxes.map((b) => b.type), ['checkbox', 'checkbox']);
  assert.equal(d.consentErr.getAttribute('role'), 'alert');
  assert.equal(d.m.all('si-sum-lead').length + d.m.all('si-sum-list').length + d.m.all('si-sum-toggle').length, 0, 'no summary node anywhere');
  assert.equal(d.title.textContent, 'Before you sign in');
  assert.equal(d.intro.textContent, TODAY_INTRO); assert.equal(d.intro.hidden, false);
  assert.equal(d.fine.textContent, TODAY_FINE); assert.equal(d.fine.hidden, false);
  assert.equal(d.consentBox.hidden, false); assert.equal(d.form.hidden, true);
  // the whole body, not only the consent box: what release 88 showed on this step and nothing else (chat is on here)
  const body = d.consentBox.parent;
  assert.deepEqual(body.children.filter((c) => !c.hidden).map((c) => c.className), ['si-intro', 'si-consent', 'si-fine'], 'visible: ' + msg);
  assert.deepEqual(body.children.filter((c) => c.hidden).map((c) => c.className).sort(), ['si-code-addr', 'si-code-editbox', 'si-form', 'si-junk'], 'hidden: ' + msg);
}

test('switch off: the consent step is release 88\'s, element for element, with today\'s Continue rule', async () => {
  for (const features of [{}, { signupCompact: false }, { signupCompact: 1 }, { signupCompact: 'true' }]) {
    const d = await dialog({ features });
    assertToday(d, JSON.stringify(features));
    const [age, terms] = d.boxes;
    assert.equal(d.cont.disabled, true, 'nothing ticked');
    age.checked = true; age.dispatch('change');
    assert.equal(d.cont.disabled, true, 'the age line alone');
    terms.checked = true; terms.dispatch('change');
    assert.equal(d.cont.disabled, false, 'both boxes, texts shown');
    age.checked = false; age.dispatch('change');
    assert.equal(d.cont.disabled, true);
    age.checked = true; age.dispatch('change');
    d.cont.click();
    assert.equal(d.s.step, 'email');
    d.submit('me@example.com');
    assert.deepEqual(d.calls, [['start', 'me@example.com', CONSENT]]);
    d.s.onAuth({ state: 'code_sent' });
    d.input.value = '123456'; d.form.dispatch('submit');
    assert.deepEqual(d.calls[1], ['code', 'me@example.com', '123456', CONSENT]);
    d.s.onAuth({ state: 'signed_in', account: { pid: 'p' } });
  }
});

test('switch off: Continue waits for the texts, and a failed load keeps it off', async () => {
  const late = deferred();
  const d = await dialog({ loadTexts: () => late.p });
  d.tickAll();
  assert.equal(d.cont.disabled, true, 'ticked, texts not shown yet');
  late.resolve(TEXTS); await flush(); await flush();
  assert.equal(d.cont.disabled, false);
  d.s.close();
  const f = await dialog({ loadTexts: async () => { throw new Error('offline'); } });
  assert.match(f.doc.textContent, /could not load the texts/i);
  f.tickAll();
  assert.equal(f.cont.disabled, true);
  assertToday(f, 'failed load');
  f.s.close();
});

test('switch on: lead-in, three bullets, the full text behind one button, one checkbox; intro and small print hidden', async () => {
  const late = deferred();
  const d = await dialog({ compact: true, loadTexts: () => late.p });
  assert.equal(d.title.textContent, 'Before you sign in');
  assert.equal(d.intro.hidden, true, 'the lead-in replaces the intro');
  assert.equal(d.fine.hidden, true, 'the second bullet says what the small print says');
  const box = d.consentBox;
  assert.deepEqual(box.children.map((c) => c.className), ['si-sum-lead', 'si-sum-list', 'btn btn-ghost si-sum-toggle', 'si-doc allow-scroll', 'si-checkrow si-sum-check', 'si-err', 'si-row']);
  assert.equal(d.one('si-sum-lead').textContent, SUMMARY_LEAD);
  const list = d.one('si-sum-list');
  assert.equal(list.tagName, 'UL');
  assert.deepEqual(list.children.map((li) => [li.tagName, li.textContent]), SUMMARY_BULLETS.map((t) => ['LI', t]));
  assert.equal(d.boxes.length, 1, 'one checkbox');
  assert.equal(d.boxes[0].type, 'checkbox');
  assert.equal(d.one('si-sum-check').textContent, SUMMARY_CHECK);
  assert.equal(d.m.all('si-checkrow').length, 1);
  // the toggle: collapsed, then open, then closed
  const tg = d.toggle;
  assert.equal(tg.textContent, SUMMARY_OPEN_LABEL);
  assert.equal(tg.getAttribute('aria-expanded'), 'false');
  assert.ok(tg.getAttribute('aria-controls'));
  assert.equal(tg.getAttribute('aria-controls'), d.doc.getAttribute('id'));
  assert.equal(d.doc.hidden, true);
  // the texts are asked for when the step opens (not on the tap): Continue waits for both the box and the texts
  assert.equal(d.cont.disabled, true);
  d.tickAll();
  assert.equal(d.cont.disabled, true, 'ticked, texts not loaded yet');
  late.resolve(TEXTS); await flush(); await flush();
  assert.equal(d.cont.disabled, false, 'ticked and loaded, without ever opening the box');
  d.boxes[0].checked = false; d.boxes[0].dispatch('change');
  assert.equal(d.cont.disabled, true);
  tg.click();
  assert.equal(tg.getAttribute('aria-expanded'), 'true');
  assert.equal(tg.textContent, SUMMARY_CLOSE_LABEL);
  assert.equal(d.doc.hidden, false);
  assert.match(d.doc.textContent, /Terms.*no hate.*Privacy/s);
  tg.click();
  assert.equal(tg.getAttribute('aria-expanded'), 'false'); assert.equal(d.doc.hidden, true); assert.equal(tg.textContent, SUMMARY_OPEN_LABEL);
  // Continue: the same consent as today, then the email step with the small print back
  d.tickAll(); d.cont.click();
  assert.equal(d.s.step, 'email');
  assert.equal(d.fine.hidden, false); assert.equal(d.intro.hidden, false);
  d.submit('me@example.com');
  assert.deepEqual(d.calls, [['start', 'me@example.com', CONSENT]]);
  d.s.onAuth({ state: 'code_sent' });
  assert.equal(d.fine.hidden, false, 'the small print shows on the code step');
  d.input.value = '654321'; d.form.dispatch('submit');
  assert.deepEqual(d.calls[1], ['code', 'me@example.com', '654321', CONSENT]);
  d.s.onAuth({ state: 'signed_in', account: { pid: 'p' } });
});

test('switch on: the box holds the switch-off text byte for byte (the real Terms and Privacy)', async () => {
  const off = await dialog({ loadTexts: async () => REAL });
  const offText = off.doc.textContent;
  off.s.close();
  const on = await dialog({ compact: true, loadTexts: async () => REAL });
  on.toggle.click();
  assert.equal(on.doc.textContent, offText);
  assert.ok(offText.length > 2000);
  on.s.close();
});

test('switch on: the texts did not load, so the box opens by itself and Continue stays off', async () => {
  const d = await dialog({ compact: true, loadTexts: async () => { throw new Error('offline'); } });
  assert.equal(d.doc.hidden, false);
  assert.equal(d.toggle.getAttribute('aria-expanded'), 'true');
  assert.match(d.doc.textContent, /could not load the texts/i);
  d.tickAll();
  assert.equal(d.cont.disabled, true);
  d.cont.click();
  assert.equal(d.s.step, 'consent');
  assert.match(d.consentErr.textContent, /accept the terms/i);
  assert.deepEqual(d.calls, []);
  d.s.close();
});

test('switch on: a terms refusal comes back to the compact step, unticked, collapsed, with today\'s line', async () => {
  const d = await dialog({ compact: true });
  d.toggle.click();
  await d.toCode('me@example.com');
  d.s.onAuth({ state: 'error', error: 'terms' });
  assert.equal(d.s.step, 'consent');
  assert.equal(d.boxes.length, 1); assert.equal(d.boxes[0].checked, false);
  assert.equal(d.doc.hidden, true); assert.equal(d.toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(d.consentErr.textContent, 'Accept the terms of use and the privacy notice, and confirm your age, to get a code.');
  assert.equal(d.cont.disabled, true);
  assert.equal(d.intro.hidden, true); assert.equal(d.fine.hidden, true);
  d.s.close();
});

test('switch on: "New chat rules" (openAccept) keeps the full presentation; turning the switch off restores today\'s step', async () => {
  const d = await dialog({ compact: true, open: false });
  const got = [];
  d.s.openAccept((c) => got.push(c)); await flush(); await flush();
  assert.equal(d.title.textContent, 'New chat rules');
  assert.equal(d.intro.textContent, 'The terms of use or the privacy notice changed. Read them and accept to keep writing.');
  assert.equal(d.intro.hidden, false);
  assert.equal(shape(d.consentBox)[0], 'DIV.si-consent');
  assert.deepEqual(shape(d.consentBox).slice(2), TODAY.slice(2));
  assert.equal(d.m.all('si-sum-list').length, 0);
  d.tickAll(); d.cont.click();
  assert.deepEqual(got, [CONSENT]);
  // the compact step once shown, then the server turns the switch off: today's step again
  d.s.open(); await flush();
  assert.equal(d.m.all('si-sum-list').length, 1);
  d.s.close();
  d.s.openAccept(() => {}); await flush();
  assert.deepEqual(d.doc.attrs, { 'aria-label': 'Terms of use and privacy notice' }, 'the id the toggle pointed at is gone');
  d.s.close();
  d.t.net.features.signupCompact = false;
  d.s.open(); await flush();
  assertToday(d, 'after the switch went off');
  d.s.close();
});
