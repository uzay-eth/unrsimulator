// Tests for About privacy summary + full Privacy/Terms inline reader, and alignment of player-visible copy
// (Visitor chip, chat empty states, sign-in modal footer, academic visitor prompts) between VITE_OPEN_SIGNUP=1 and 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { El, make, setup } from './fakedom.js';
import {
  ENROLL_LABEL, OPEN_ENROLL_LABEL, VISITOR_LABEL, VISITOR_TITLE, OPEN_VISITOR_TITLE,
  createVisitorChip, enrollLabel, visitorTitle, _setOpenSignupForTests, _setStudentGateForTests,
} from './student.js';
import { TERMS_VERSION } from '../../../shared/chat-terms.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

function withTextNode(fn) {
  return async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    try {
      await fn();
    } finally {
      _setOpenSignupForTests(false);
      _setStudentGateForTests(false);
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  };
}

function makeFakeDoc() {
  const ctx = setup({ features: { auth: true, chat: true, pm: true, stream: true, openSignup: true } });
  globalThis.document.createTextNode = (t) => Object.assign(new El('#text'), { _text: String(t) });
  return ctx;
}

test('About dialog (VITE_OPEN_SIGNUP=1): matches PRIVACY.md v2, never says "No accounts", and opens full Privacy & Terms inline', withTextNode(async () => {
  const { createAboutModal, PRIVACY_OPEN_LEAD, PRIVACY_OPEN_SUB } = await import('../about.js');
  const termsMd = readFileSync(new URL('../../../docs/chat/TERMS.md', import.meta.url), 'utf8');
  const privacyMd = readFileSync(new URL('../../../docs/chat/PRIVACY.md', import.meta.url), 'utf8');
  _setOpenSignupForTests(true);

  const ctx = makeFakeDoc();
  const modal = createAboutModal(ctx.api, () => {}, {
    loadTexts: async () => ({ terms: termsMd, privacy: privacyMd }),
  });
  modal.open();

  const text = modal.body.textContent;
  assert.ok(text.includes(PRIVACY_OPEN_LEAD), 'renders open-signup 18+ privacy lead');
  assert.ok(text.includes(PRIVACY_OPEN_SUB), 'renders open-signup privacy detail');
  assert.doesNotMatch(text, /no accounts/i, 'never falsely claims No accounts');
  assert.doesNotMatch(text, /keeps your random guest name/i, 'never shows guest-only SERVER_KEEPS when open signup is on');
  assert.match(text, /18 or older/i, 'states 18 or older');
  assert.match(text, /60 days/i, 'discloses 60-day anonymous treasure-hunt bag');

  const legalRow = modal.body.all('about-legal-links')[0];
  assert.equal(legalRow.hidden, false, 'Privacy notice and Terms of use links are visible');
  const btns = legalRow.all('about-link-btn');
  assert.deepEqual(btns.map((b) => b.textContent), ['Privacy notice', 'Terms of use']);

  const legalBox = modal.body.all('about-legal-box')[0];
  assert.equal(legalBox.hidden, true, 'legal doc reader starts collapsed');

  // Click Privacy notice -> loads and displays full PRIVACY.md
  btns[0].click();
  await tick(); await tick();
  assert.equal(legalBox.hidden, false);
  assert.equal(btns[0].getAttribute('aria-expanded'), 'true');
  assert.equal(btns[1].getAttribute('aria-expanded'), 'false');
  const privDocText = legalBox.all('si-doc')[0].textContent;
  assert.match(privDocText, new RegExp(`Version: ${TERMS_VERSION}`));
  assert.match(privDocText, /treasure-hunt finds.*60 days/i);
  assert.match(privDocText, /kept indefinitely while the game runs/i);

  // Click Terms of use -> switches to full TERMS.md
  btns[1].click();
  await tick(); await tick();
  assert.equal(legalBox.hidden, false);
  assert.equal(btns[0].getAttribute('aria-expanded'), 'false');
  assert.equal(btns[1].getAttribute('aria-expanded'), 'true');
  const termsDocText = legalBox.all('si-doc')[0].textContent;
  assert.match(termsDocText, new RegExp(`Version: ${TERMS_VERSION}`));
  assert.match(termsDocText, /You must be 18 or older\./);

  // Click Terms of use again -> collapses cleanly
  btns[1].click();
  assert.equal(legalBox.hidden, true);
  assert.equal(btns[1].getAttribute('aria-expanded'), 'false');
}));

test('About dialog pre-connect (VITE_OPEN_SIGNUP=1, connecting) still shows open-signup 18+ privacy text, never "No accounts"', withTextNode(async () => {
  const { createAboutModal, PRIVACY_OPEN_LEAD } = await import('../about.js');
  _setOpenSignupForTests(true);
  const ctx = makeFakeDoc();
  ctx.net.state = 'connecting';
  ctx.net.features = { chat: false, pm: false, stream: false, auth: false };
  const modal = createAboutModal(ctx.api, () => {}, { loadTexts: async () => ({ terms: '', privacy: '' }) });
  modal.open();
  assert.ok(modal.body.textContent.includes(PRIVACY_OPEN_LEAD));
  assert.doesNotMatch(modal.body.textContent, /no accounts/i);
}));

test('About dialog (VITE_OPEN_SIGNUP=0): UNR-only mode shows UNR privacy text; guest-only mode keeps legacy text', withTextNode(async () => {
  const { createAboutModal, PRIVACY_UNR_LEAD, SERVER_KEEPS } = await import('../about.js');
  _setOpenSignupForTests(false);

  // UNR-only auth enabled
  const ctxUnr = makeFakeDoc();
  ctxUnr.net.features = { auth: true, chat: true, pm: true, stream: true, openSignup: false };
  const mUnr = createAboutModal(ctxUnr.api, () => {}, { loadTexts: async () => ({ terms: '', privacy: '' }) });
  mUnr.open();
  assert.ok(mUnr.body.textContent.includes(PRIVACY_UNR_LEAD));
  assert.equal(mUnr.body.all('about-legal-links')[0].hidden, false);

  // Sign-in completely off (guest-only)
  const ctxGuest = makeFakeDoc();
  ctxGuest.net.features = { auth: false, chat: false, pm: false, stream: false };
  const mGuest = createAboutModal(ctxGuest.api, () => {}, { loadTexts: async () => ({ terms: '', privacy: '' }) });
  mGuest.open();
  assert.match(mGuest.body.textContent, /No accounts, no cookies, no tracking\./);
  assert.ok(mGuest.body.textContent.includes(SERVER_KEEPS));
  assert.equal(mGuest.body.all('about-legal-links')[0].hidden, true);
}));

test('Visitor chip & student helpers align copy with VITE_OPEN_SIGNUP=1 and keep UNR-only copy when 0', withTextNode(async () => {
  const ctx = makeFakeDoc();
  _setStudentGateForTests(true);
  ctx.net.student = { gate: true, student: false };
  ctx.net.features = { auth: true, openSignup: true };

  // When VITE_OPEN_SIGNUP=0: keeps old UNR-only text even if server sends openSignup
  _setOpenSignupForTests(false);
  assert.equal(enrollLabel(ctx.net), ENROLL_LABEL);
  assert.equal(visitorTitle(ctx.net), VISITOR_TITLE);
  const chipOff = createVisitorChip(ctx.api, {});
  assert.equal(chipOff.el.textContent, VISITOR_LABEL + ENROLL_LABEL);
  assert.equal(chipOff.el.title, VISITOR_TITLE);

  // When VITE_OPEN_SIGNUP=1 + server openSignup: uses open sign-up label & tooltip
  _setOpenSignupForTests(true);
  assert.equal(enrollLabel(ctx.net), OPEN_ENROLL_LABEL);
  assert.equal(visitorTitle(ctx.net), OPEN_VISITOR_TITLE);
  const chipOn = createVisitorChip(ctx.api, {});
  assert.equal(chipOn.el.textContent, VISITOR_LABEL + OPEN_ENROLL_LABEL);
  assert.equal(chipOn.el.title, OPEN_VISITOR_TITLE);
  assert.doesNotMatch(chipOn.el.textContent, /Enroll with your UNR/i);
}));

test('Chat empty states and sign-in modal footer align with VITE_OPEN_SIGNUP=1 vs 0 and stream feature', withTextNode(async () => {
  const { createSignIn } = await import('../chatmodals.js');

  // Open signup ON: guest Whispers and stream-off Campus empty states say "your email", not "your UNR email"
  _setOpenSignupForTests(true);
  const tOpen = await make({ features: { chat: true, pm: true, stream: false, openSignup: true } });
  tOpen.root.all('chat-tab')[2].click(); tOpen.flush();
  assert.match(tOpen.root.all('chat-log')[0].textContent, /Sign in with your email to send and receive messages\./);
  assert.doesNotMatch(tOpen.root.all('chat-log')[0].textContent, /UNR email/i);
  tOpen.root.all('chat-tab')[0].click(); tOpen.flush();
  assert.match(tOpen.root.all('chat-log')[0].textContent, /Sign in with your email to read and write\./);
  assert.doesNotMatch(tOpen.root.all('chat-log')[0].textContent, /UNR email/i);

  // Open signup OFF: keeps original "UNR email" text
  _setOpenSignupForTests(false);
  const tClosed = await make({ features: { chat: true, pm: true, stream: false, openSignup: false } });
  tClosed.root.all('chat-tab')[2].click(); tClosed.flush();
  assert.match(tClosed.root.all('chat-log')[0].textContent, /Sign in with your UNR email to send and receive messages\./);
  tClosed.root.all('chat-tab')[0].click(); tClosed.flush();
  assert.match(tClosed.root.all('chat-log')[0].textContent, /Sign in with your UNR email to read and write\./);

  // Sign-in modal fine print matches stream on vs off
  const tStream = await make({ features: { chat: true, pm: true, stream: true, openSignup: true } });
  const sStream = createSignIn(tStream.api, { onChange() {}, onDone() {}, loadTexts: async () => ({ terms: '', privacy: '' }) });
  sStream.open();
  assert.match(sStream.el.all('si-fine')[0].textContent, /Signing in lets you write in chat and send whispers\./);
  sStream.close();

  const tNoStream = await make({ features: { chat: true, pm: true, stream: false } });
  const sNoStream = createSignIn(tNoStream.api, { onChange() {}, onDone() {}, loadTexts: async () => ({ terms: '', privacy: '' }) });
  sNoStream.open();
  assert.match(sNoStream.el.all('si-fine')[0].textContent, /Chat is only for signed-in players: signing in lets you read and write\./);
  sNoStream.close();
}));
