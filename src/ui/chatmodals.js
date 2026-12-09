// Sign-in (email -> six-digit code) and report dialogs for the chat. Everything user-visible is textContent.
import { h, isolateKeys } from './util.js';
import { createModal } from './modal.js';
import { TERMS_VERSION, AGE_LINE } from '../../shared/chat-terms.js';
import { openSignupOn } from './social/student.js';
import { funnelMark } from '../funnel/index.js';

const DEFAULT_DOMAINS = ['unr.edu', 'nevada.unr.edu'];

const mins = (sec) => { const n = Math.max(1, Math.ceil((Number(sec) || 60) / 60)); return n + (n === 1 ? ' minute' : ' minutes'); };
/** msg: the `auth` message with state 'error' ({error, retryS?, attemptsLeft?}) or just a code string */
export function authErrorText(msg, domains) {
  const o = typeof msg === 'object' && msg ? msg : { error: msg };
  const code = String(o.error || o.code || '').toLowerCase();
  const d = (domains && domains.length ? domains : DEFAULT_DOMAINS).map((x) => '@' + x).join(' and ');
  switch (code) {
    case 'domain': return 'Only ' + d + ' addresses can sign in.';
    case 'disposable': return 'Temporary or disposable email addresses are not allowed. Use a personal or university email.';
    case 'unr_in_use': return 'That UNR email is already linked to another account.';
    case 'already_verified': return 'Your account is already UNR verified.';
    case 'auth_required': return 'Sign in first before verifying a UNR email.';
    case 'invalid': case 'invalid_email': return 'That does not look like an email address.';
    case 'cooldown': return 'A code was just sent. Wait ' + (o.retryS ? Math.max(1, Math.ceil(o.retryS)) + ' seconds' : 'a moment') + ' before asking for another.';
    case 'rate': return 'Too many codes asked for. Try again in ' + mins(o.retryS) + '.';
    case 'locked': return 'Too many wrong codes. Try again in ' + mins(o.retryS) + '.';
    case 'bad_code': return 'That code is not right' + (Number.isFinite(o.attemptsLeft) ? ' (' + o.attemptsLeft + (o.attemptsLeft === 1 ? ' try' : ' tries') + ' left)' : '') + '. Check the six digits.';
    case 'expired': return 'That code has expired. Go back and ask for a new one.';
    case 'banned': return 'This account cannot use chat.';
    case 'disabled': return 'Chat is switched off right now.';
    case 'mail': return 'We could not send the email. Try again in a moment.';
    case 'terms': return 'Accept the terms of use and the privacy notice, and confirm your age, to get a code.';
    case 'timeout': return 'No answer from the server. Try again.';
    case 'offline': return 'Not connected to the campus server right now. Try again in a moment.';
    default: return 'Could not sign in' + (code ? ' (' + code.slice(0, 24) + ')' : '') + '. Try again.';
  }
}

/**
 * A markdown text (docs/chat/*.md) as plain elements: headings, list items, table rows, paragraphs. Never innerHTML.
 */
export function docEls(md) {
  const out = [];
  const plain = (t) => t.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
  let para = [];
  const flush = () => { if (para.length) { out.push(h('p', 'si-doc-p', plain(para.join(' ')))); para = []; } };
  for (const raw of String(md || '').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { flush(); continue; }
    let m;
    if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) { flush(); out.push(h(m[1].length === 1 ? 'h3' : 'h4', 'si-doc-h', plain(m[2]))); }
    else if (/^\|\s*-{3}/.test(line)) continue;
    else if (line.startsWith('|')) { flush(); out.push(h('p', 'si-doc-row', line.split('|').slice(1, -1).map(plain).filter(Boolean).join(' · '))); }
    else if ((m = /^\s*-\s+(.*)$/.exec(line))) { flush(); out.push(h('p', 'si-doc-li', '• ' + plain(m[1]))); }
    else para.push(line.trim());
  }
  flush();
  return out;
}

export function createSignIn(api, { onChange, onDone, loadTexts = () => import('./chatterms.js').then((m) => m.TEXTS) }) {
  const modal = createModal('Sign in to chat', 'modal-signin', onChange);
  const b = modal.body;
  // consent step (before any code is asked for): the terms of use, the privacy notice and the age line
  const consentBox = h('div', 'si-consent');
  const doc = h('div', 'si-doc allow-scroll'); doc.tabIndex = 0; doc.setAttribute('aria-label', 'Terms of use and privacy notice');
  const ageBox = h('input', 'si-check'); ageBox.type = 'checkbox';
  const termsBox = h('input', 'si-check'); termsBox.type = 'checkbox';
  const ageLabel = h('label', 'si-checkrow'); ageLabel.append(ageBox, h('span', null, AGE_LINE));
  const termsLabel = h('label', 'si-checkrow'); termsLabel.append(termsBox, h('span', null, 'I accept the terms of use and the privacy notice above.'));
  const consentErr = h('div', 'si-err'); consentErr.setAttribute('role', 'alert');
  const consentRow = h('div', 'si-row');
  const consentGo = h('button', 'btn btn-primary', 'Continue'); consentGo.type = 'button';
  const consentBack = h('button', 'btn btn-ghost btn-sm', 'Not now'); consentBack.type = 'button';
  consentRow.append(consentGo, consentBack);
  consentBox.append(doc, ageLabel, termsLabel, consentErr, consentRow);
  const intro = h('p', 'si-intro');
  // Real mail only. The first live code was delivered and landed in Junk (2026-12-06). Hidden when no mail is sent.
  const junk = h('p', 'si-junk', 'No code after a minute? Check your Junk or Spam folder.');
  junk.hidden = true;
  const form = h('form', 'si-form'); form.noValidate = true;
  const label = h('label', 'si-label');
  const input = h('input', 'si-input'); input.autocomplete = 'off';
  isolateKeys(input);
  label.append(input);
  const err = h('div', 'si-err'); err.setAttribute('role', 'alert');
  const row = h('div', 'si-row');
  const go = h('button', 'btn btn-primary', 'Send code'); go.type = 'submit';
  const alt = h('button', 'btn btn-ghost btn-sm'); alt.type = 'button';
  row.append(go, alt);
  form.append(label, err, row);
  const fine = h('p', 'si-fine', 'Chat is logged. Abuse gets you banned. Chat is only for signed-in players: signing in lets you read and write.');
  const fineOn = () => {
    const f = api.net && api.net.features;
    fine.hidden = !(f && (f.chat || f.pm));
    if (!fine.hidden) {
      fine.textContent = f.stream
        ? 'Chat is logged. Abuse gets you banned. Signing in lets you write in chat and send whispers.'
        : 'Chat is logged. Abuse gets you banned. Chat is only for signed-in players: signing in lets you read and write.';
    }
  };
  b.append(intro, junk, consentBox, form, fine);

  // consent: what this dialog sends with the code request and the code (null until both boxes are ticked)
  let step = 'consent', email = '', busy = false, timer = 0, consent = null, textsShown = false, acceptOnly = null;
  const consentReady = () => textsShown && ageBox.checked && termsBox.checked;
  const syncConsent = () => { consentGo.disabled = !consentReady(); };
  ageBox.addEventListener('change', syncConsent); termsBox.addEventListener('change', syncConsent);
  function loadDoc() {
    if (textsShown) return;
    doc.textContent = ''; doc.append(h('p', 'si-doc-p', 'Loading the terms of use and the privacy notice...'));
    Promise.resolve().then(loadTexts).then((t) => {
      doc.textContent = '';
      for (const el of [...docEls(t.terms), ...docEls(t.privacy)]) doc.append(el);
      textsShown = true; syncConsent();
    }).catch(() => { doc.textContent = ''; doc.append(h('p', 'si-doc-p', 'Could not load the texts. Close this and try again.')); }).catch(() => { /* the dialog is gone */ });
  }
  consentGo.addEventListener('click', () => {
    if (!consentReady()) { consentErr.textContent = authErrorText('terms'); return; }
    consent = { terms: TERMS_VERSION, age: true };
    if (acceptOnly) { const fn = acceptOnly; acceptOnly = null; modal.close(); fn(consent); return; }
    step = 'email'; render(); setTimeout(() => input.focus(), 30);
  });
  consentBack.addEventListener('click', () => modal.close());
  const domains = () => (api.net && api.net.auth && Array.isArray(api.net.auth.domains) && api.net.auth.domains.length ? api.net.auth.domains : DEFAULT_DOMAINS);

  function setBusy(v) {
    busy = v; go.disabled = v; input.disabled = v;
    go.textContent = v ? (step === 'email' ? 'Sending...' : 'Checking...') : (step === 'email' ? 'Send code' : 'Sign in');
    clearTimeout(timer);
    // the server may take up to 20 s to send the mail (SMTP retries, server/chat/mail.js): wait a little longer
    if (v) timer = setTimeout(() => { if (busy) { setBusy(false); showErr('timeout'); } }, 25000);
  }
  function showErr(m) { err.textContent = m ? authErrorText(m, domains()) : ''; }
  function render() {
    err.textContent = ''; consentErr.textContent = '';
    junk.hidden = true;
    consentBox.hidden = step !== 'consent'; form.hidden = step === 'consent';
    if (step === 'consent') {
      const open = openSignupOn(api.net);
      modal.titleEl.textContent = acceptOnly ? 'New chat rules' : 'Before you sign in';
      intro.textContent = acceptOnly
        ? 'The terms of use or the privacy notice changed. Read them and accept to keep writing.'
        : (open
          ? 'Accounts and chat are for people 18 or older. Read the terms of use and the privacy notice, then tick both boxes.'
          : 'Chat is for people 18 or older with a UNR address. Read the terms of use and the privacy notice, then tick both boxes.');
      fineOn(); syncConsent(); loadDoc();
      return;
    }
    if (step === 'email') {
      const open = openSignupOn(api.net);
      const chatOn = !!(api.net && api.net.features && (api.net.features.chat || api.net.features.pm || api.net.features.stream));
      modal.titleEl.textContent = open ? 'Sign up / sign in' : (chatOn ? 'Sign in to chat' : 'Sign in');
      intro.textContent = open
        ? 'Use your email address — we send you a six-digit code. Sign in with @unr.edu or @nevada.unr.edu for the UNR Verified badge, an exclusive UNR outfit, and welcome Wolf Bucks.'
        : 'Use your UNR email. Only ' + domains().map((d) => '@' + d).join(' and ') + ' addresses can sign in. We send you a six-digit code.';
      input.type = 'email'; input.placeholder = open ? 'you@example.com' : 'you@nevada.unr.edu'; input.setAttribute('inputmode', 'email'); input.autocomplete = 'email'; input.removeAttribute('maxlength');
      input.setAttribute('aria-label', open ? 'Email address' : 'UNR email address'); input.value = email;
      go.textContent = 'Send code'; alt.hidden = true;
    } else {
      modal.titleEl.textContent = 'Enter your code';
      intro.textContent = 'We sent a six-digit code to ' + email + '. It can take a minute to arrive.';
      junk.hidden = false;
      input.type = 'text'; input.placeholder = '123456'; input.setAttribute('inputmode', 'numeric'); input.autocomplete = 'one-time-code'; input.maxLength = 6;
      input.setAttribute('aria-label', 'Six-digit code'); input.value = '';
      go.textContent = 'Sign in'; alt.hidden = false; alt.textContent = 'Use a different email';
    }
    input.classList.toggle('is-code', step === 'code');
    fineOn();
    setBusy(false);
  }
  alt.addEventListener('click', () => { step = 'email'; render(); setTimeout(() => input.focus(), 30); });
  input.addEventListener('input', () => {
    if (step === 'code') { input.value = input.value.replace(/\D/g, '').slice(0, 6); if (input.value.length === 6) form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true })); }
    err.textContent = '';
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const net = api.net;
    if (!net || !net.auth) { showErr('disabled'); return; }
    if (step === 'email') {
      const v = input.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || v.length > 120) { showErr('invalid_email'); return; }
      if (!consent) { step = 'consent'; render(); return; }
      email = v; setBusy(true);
      try { handleResult(net.auth.start(email, consent)); } catch { setBusy(false); showErr('mail'); }
    } else {
      const c = input.value.replace(/\D/g, '');
      if (c.length !== 6) { showErr('bad_code'); return; }
      setBusy(true);
      try { handleResult(net.auth.code(email, c, consent)); } catch { setBusy(false); showErr('bad_code'); }
    }
  });
  function handleResult(r) { if (r === false) { setBusy(false); showErr('offline'); return; } if (r && typeof r.then === 'function') r.then((res) => { if (res && typeof res === 'object' && res.state) onAuth(res); }).catch(() => { if (busy) { setBusy(false); showErr('timeout'); } }); }

  /** feed 'auth' events from the net here */
  function onAuth(msg) {
    if (!msg) return;
    if (msg.state === 'code_sent') {
      if (!modal.isOpen) return;
      step = 'code'; render();
      if (typeof msg.code === 'string' && /^\d{6}$/.test(msg.code)) {
        intro.textContent = 'Test server — no mail was sent. Your code is ' + msg.code + '.';
        junk.hidden = true; // nothing was mailed, so there is no junk folder to check
        input.value = msg.code;
      }
      setTimeout(() => input.focus(), 30);
    } else if (msg.state === 'signed_in') { clearTimeout(timer); busy = false; if (modal.isOpen) { modal.close(); } step = 'email'; if (onDone) onDone(msg); }
    else if (msg.state === 'error') { if (modal.isOpen) { setBusy(false); if (msg.error === 'terms') { consent = null; ageBox.checked = termsBox.checked = false; step = 'consent'; render(); consentErr.textContent = authErrorText('terms'); return; } showErr(msg); if (step === 'code' && msg.error !== 'expired' && msg.error !== 'locked' && msg.error !== 'banned') { input.value = ''; input.focus(); } } }
  }
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    // every sign-in starts at the consent step (nothing about it is remembered on the device)
    open() { funnelMark('signup_prompt'); acceptOnly = null; consent = null; ageBox.checked = termsBox.checked = false; step = 'consent'; render(); modal.open(); },
    /** a signed-in account must accept the current terms before it writes (server: terms_required) */
    openAccept(fn) { acceptOnly = fn; consent = null; ageBox.checked = termsBox.checked = false; step = 'consent'; render(); modal.open(); },
    get step() { return step; },
    close() { clearTimeout(timer); modal.close(); },
    onAuth,
  };
}

/** Late UNR e-mail verification dialog for already signed-in non-UNR accounts (unlocks UNR badge, outfit & Wolf Bucks flag). */
export function createUnrVerifyModal(api, { onChange, onDone } = {}) {
  const modal = createModal('Verify your UNR email', 'modal-signin modal-unr-verify', onChange);
  const b = modal.body;
  const intro = h('p', 'si-intro');
  const junk = h('p', 'si-junk', 'No code after a minute? Check your Junk or Spam folder.');
  junk.hidden = true;
  const form = h('form', 'si-form'); form.noValidate = true;
  const label = h('label', 'si-label');
  const input = h('input', 'si-input'); input.autocomplete = 'off';
  isolateKeys(input);
  label.append(input);
  const err = h('div', 'si-err'); err.setAttribute('role', 'alert');
  const row = h('div', 'si-row');
  const go = h('button', 'btn btn-primary', 'Send code'); go.type = 'submit';
  const alt = h('button', 'btn btn-ghost btn-sm'); alt.type = 'button';
  row.append(go, alt);
  form.append(label, err, row);
  const fine = h('p', 'si-fine', 'Your UNR address is never shown or stored in plain text. Verification unlocks the UNR Verified badge, the Nevada Navy & Silver outfit, and your one-time Wolf Bucks welcome perk.');
  b.append(intro, junk, form, fine);

  let step = 'email', email = '', busy = false, timer = 0;
  function setBusy(v) {
    busy = v; go.disabled = v; input.disabled = v;
    go.textContent = v ? (step === 'email' ? 'Sending...' : 'Checking...') : (step === 'email' ? 'Send code' : 'Verify');
    clearTimeout(timer);
    if (v) timer = setTimeout(() => { if (busy) { setBusy(false); showErr('timeout'); } }, 25000);
  }
  function showErr(m) { err.textContent = m ? authErrorText(m, DEFAULT_DOMAINS) : ''; }
  function render() {
    err.textContent = '';
    junk.hidden = step !== 'code';
    if (step === 'email') {
      modal.titleEl.textContent = 'Verify your UNR email';
      intro.textContent = 'Enter your @unr.edu or @nevada.unr.edu address. We send you a six-digit code.';
      input.type = 'email'; input.placeholder = 'you@nevada.unr.edu'; input.setAttribute('inputmode', 'email'); input.autocomplete = 'email'; input.removeAttribute('maxlength');
      input.setAttribute('aria-label', 'UNR email address'); input.value = email;
      go.textContent = 'Send code'; alt.hidden = true;
    } else {
      modal.titleEl.textContent = 'Enter your UNR code';
      intro.textContent = 'We sent a six-digit code to ' + email + '. It can take a minute to arrive.';
      input.type = 'text'; input.placeholder = '123456'; input.setAttribute('inputmode', 'numeric'); input.autocomplete = 'one-time-code'; input.maxLength = 6;
      input.setAttribute('aria-label', 'Six-digit code'); input.value = '';
      go.textContent = 'Verify'; alt.hidden = false; alt.textContent = 'Use a different email';
    }
    input.classList.toggle('is-code', step === 'code');
    setBusy(false);
  }
  alt.addEventListener('click', () => { step = 'email'; render(); setTimeout(() => input.focus(), 30); });
  input.addEventListener('input', () => {
    if (step === 'code') { input.value = input.value.replace(/\D/g, '').slice(0, 6); if (input.value.length === 6) form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true })); }
    err.textContent = '';
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const net = api.net;
    if (!net || !net.auth || typeof net.auth.startUnrVerify !== 'function') { showErr('disabled'); return; }
    if (step === 'email') {
      const v = input.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || v.length > 120) { showErr('invalid_email'); return; }
      email = v; setBusy(true);
      try { if (net.auth.startUnrVerify(email) === false) { setBusy(false); showErr('offline'); } } catch { setBusy(false); showErr('mail'); }
    } else {
      const c = input.value.replace(/\D/g, '');
      if (c.length !== 6) { showErr('bad_code'); return; }
      setBusy(true);
      try { if (net.auth.codeUnrVerify(email, c) === false) { setBusy(false); showErr('offline'); } } catch { setBusy(false); showErr('bad_code'); }
    }
  });
  function onUnrVerify(msg) {
    if (!msg) return;
    if (msg.state === 'code_sent') {
      if (!modal.isOpen) return;
      step = 'code'; render();
      if (typeof msg.code === 'string' && /^\d{6}$/.test(msg.code)) {
        intro.textContent = 'Test server — no mail was sent. Your code is ' + msg.code + '.';
        junk.hidden = true;
        input.value = msg.code;
      }
      setTimeout(() => input.focus(), 30);
    } else if (msg.state === 'verified') {
      clearTimeout(timer); busy = false;
      if (modal.isOpen) modal.close();
      step = 'email'; email = '';
      if (onDone) onDone(msg);
    } else if (msg.state === 'error') {
      if (modal.isOpen) {
        setBusy(false); showErr(msg);
        if (step === 'code' && msg.error !== 'expired' && msg.error !== 'locked' && msg.error !== 'banned') { input.value = ''; input.focus(); }
      }
    }
  }
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    open() { step = 'email'; email = ''; render(); modal.open(); setTimeout(() => input.focus(), 30); },
    close() { clearTimeout(timer); modal.close(); },
    onUnrVerify,
  };
}

// the server accepts exactly these reason keys (docs/SAFETY.md §3.1)
const REASONS = [
  ['harassment', 'Harassment or bullying'],
  ['hate', 'Hate or slurs'],
  ['sexual', 'Sexual content'],
  ['self_harm', 'Self-harm or threats'],
  ['spam', 'Spam, scams or links'],
  ['cheating', 'Cheating or exploits'],
  ['other', 'Something else'],
];

export function createReport(api, { onChange, onSent }) {
  const modal = createModal('Report', 'modal-report', onChange);
  const b = modal.body;
  const who = h('p', 'rp-who');
  const quote = h('blockquote', 'rp-quote');
  const what = h('div', 'rp-what');
  const reasons = h('div', 'rp-reasons'); reasons.setAttribute('role', 'radiogroup');
  const note = h('input', 'si-input rp-note'); note.type = 'text'; note.maxLength = 120; note.placeholder = 'Anything we should know? (optional)'; note.setAttribute('aria-label', 'Optional note'); isolateKeys(note);
  const err = h('div', 'si-err');
  const row = h('div', 'si-row');
  const send = h('button', 'btn btn-primary', 'Send report'); send.type = 'button';
  const cancel = h('button', 'btn btn-ghost', 'Cancel'); cancel.type = 'button';
  row.append(send, cancel);
  b.append(who, quote, what, reasons, note, err, row, h('p', 'si-fine', 'A moderator sees your report with the last lines of chat as context.'));

  let target = null, reason = 'harassment', scope = 'msg';
  function renderReasons() {
    reasons.textContent = '';
    for (const [k, t] of REASONS) {
      const lb = h('label', 'rp-opt'); const r = h('input'); r.type = 'radio'; r.name = 'rp-reason'; r.value = k; r.checked = k === reason;
      r.addEventListener('change', () => { reason = k; });
      lb.append(r, h('span', null, t)); reasons.append(lb);
    }
  }
  function renderWhat() {
    what.textContent = '';
    what.hidden = !(target && target.msgId != null && (target.playerId != null || target.pid != null));
    if (what.hidden) return;
    for (const [k, t] of [['msg', 'This message'], ['player', 'This player']]) {
      const lb = h('label', 'rp-opt rp-scope'); const r = h('input'); r.type = 'radio'; r.name = 'rp-scope'; r.value = k; r.checked = k === scope;
      r.addEventListener('change', () => { scope = k; });
      lb.append(r, h('span', null, t)); what.append(lb);
    }
  }
  send.addEventListener('click', () => {
    const net = api.net;
    if (!target || !net || !net.chat || typeof net.chat.report !== 'function') { err.textContent = 'Reporting is not available right now.'; return; }
    const extra = note.value.trim();
    const payload = { reason };
    if (extra) payload.note = extra.slice(0, 300);
    if (scope === 'msg' && target.msgId != null) payload.msgId = target.msgId;
    else if (target.pid != null) payload.pid = target.pid; // an account: its pid alone (works after it logs out or leaves)
    else if (target.playerId != null) payload.playerId = target.playerId; // a guest: the live player id
    if (payload.msgId == null && payload.playerId == null && payload.pid == null) { err.textContent = 'Nothing to report.'; return; }
    let ok = true; try { ok = net.chat.report(payload) !== false; } catch { ok = false; }
    if (!ok) { err.textContent = 'Could not send the report. Try again in a moment.'; return; }
    modal.close(); if (onSent) onSent();
  });
  cancel.addEventListener('click', () => modal.close());
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    /** t: { name, text?, msgId?, playerId? (online player id), pid? (account id) } */
    open(t) {
      target = t; reason = 'harassment'; scope = t.msgId != null ? 'msg' : 'player'; note.value = ''; err.textContent = '';
      who.textContent = 'Report ' + (t.name || 'this player') + '?';
      quote.textContent = t.text ? '"' + String(t.text).slice(0, 200) + '"' : ''; quote.hidden = !t.text;
      renderReasons(); renderWhat(); modal.open();
    },
    close() { modal.close(); },
    /** close and forget what it showed (sign-out: nothing of the account stays on screen) */
    reset() { modal.close(); target = null; who.textContent = ''; quote.textContent = ''; quote.hidden = true; note.value = ''; err.textContent = ''; },
  };
}
