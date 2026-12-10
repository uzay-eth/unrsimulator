// Sign-in (email -> six-digit code) and report dialogs for the chat. Everything user-visible is textContent.
import { h, isolateKeys } from './util.js';
import { createModal } from './modal.js';
import { TERMS_VERSION, AGE_LINE } from '../../shared/chat-terms.js';
import { openSignupOn } from './social/student.js';
import { funnelMark } from '../funnel/index.js';
import { SUMMARY_LEAD, SUMMARY_BULLETS, SUMMARY_CHECK, SUMMARY_OPEN_LABEL, SUMMARY_CLOSE_LABEL, signupCompactOn } from './signup/summary.js';
import * as pending from './signup/pending.js';
import { secondsLeft, resendLabel, positiveS } from './signup/resend.js';
import { codeSentToast, CODE_SENT_TOAST_OPTS } from './signup/codesent.js';

const DEFAULT_DOMAINS = ['unr.edu', 'nevada.unr.edu'];
// the consent a code request and a code must carry: the current terms and the age line, nothing less
const consentOk = (c) => !!(c && c.terms === TERMS_VERSION && c.age === true);

const mins = (sec) => { const n = Math.max(1, Math.ceil((Number(sec) || 60) / 60)); return n + (n === 1 ? ' minute' : ' minutes'); };
/**
 * msg: the `auth` message with state 'error' ({error, retryS?, attemptsLeft?}) or just a code string. opts.resend: the
 * sign-in dialog's code step, which has a Resend code button (changes only the `expired` and `mail` lines)
 */
export function authErrorText(msg, domains, opts) {
  const resend = !!(opts && opts.resend);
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
    case 'expired': return resend ? 'That code has expired. Tap Resend code for a new one.' : 'That code has expired. Go back and ask for a new one.';
    case 'banned': return 'This account cannot use chat.';
    case 'disabled': return 'Chat is switched off right now.';
    case 'mail': return resend ? 'We could not send the email. Check the address or try again in a moment.' : 'We could not send the email. Try again in a moment.';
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

let docSeq = 0;

export function createSignIn(api, { onChange, onDone, loadTexts = () => import('./chatterms.js').then((m) => m.TEXTS), keepPlaying = false, onToast = null, onLater = null, now = () => Date.now(), setInterval: setIv = (f, ms) => setInterval(f, ms), clearInterval: clearIv = (id) => clearInterval(id) }) {
  // every open and close passes here: the resend countdown runs only while the code step is on screen, and closing
  // the code step keeps the pending sign-up (and says where to come back)
  const modal = createModal('Sign in to chat', 'modal-signin', () => { visChanged(); if (onChange) onChange(); });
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
  // code step: the address the code went to, with Edit; Edit swaps it for a field in place
  const addr = h('p', 'si-code-addr'); addr.hidden = true;
  const addrEmail = h('b', 'si-code-email');
  const editBtn = h('button', 'btn btn-ghost btn-sm si-code-edit', 'Edit'); editBtn.type = 'button'; editBtn.setAttribute('aria-label', 'Edit email address');
  addr.append(h('span', null, 'We sent a six-digit code to '), addrEmail, editBtn);
  const editBox = h('div', 'si-code-editbox'); editBox.hidden = true;
  const editInput = h('input', 'si-code-field'); editInput.type = 'email'; editInput.autocomplete = 'email'; editInput.setAttribute('inputmode', 'email'); editInput.setAttribute('aria-label', 'Email address');
  isolateKeys(editInput);
  const editErr = h('div', 'si-code-err'); editErr.setAttribute('role', 'alert');
  const editRow = h('div', 'si-code-row');
  const editSend = h('button', 'btn btn-primary si-code-send', 'Send new code'); editSend.type = 'button';
  const editCancel = h('button', 'btn btn-ghost btn-sm si-code-cancel', 'Cancel'); editCancel.type = 'button';
  editRow.append(editSend, editCancel);
  editBox.append(editInput, editErr, editRow);
  const form = h('form', 'si-form'); form.noValidate = true;
  const label = h('label', 'si-label');
  const input = h('input', 'si-input'); input.autocomplete = 'off';
  isolateKeys(input);
  label.append(input);
  const err = h('div', 'si-err'); err.setAttribute('role', 'alert');
  const row = h('div', 'si-row');
  const go = h('button', 'btn btn-primary', 'Send code'); go.type = 'submit';
  const resend = h('button', 'btn btn-ghost btn-sm si-code-resend', 'Resend code'); resend.type = 'button'; resend.hidden = true;
  const later = h('button', 'btn btn-ghost btn-sm si-code-later', keepPlaying ? 'Keep playing' : 'Enter it later'); later.type = 'button'; later.hidden = true;
  row.append(go, resend, later);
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
  b.append(addr, editBox, intro, junk, consentBox, form, fine);

  // consent: what this dialog sends with the code request and the code (null until both boxes are ticked)
  let step = 'consent', email = '', busy = false, timer = 0, consent = null, textsShown = false, acceptOnly = null;
  // code step: the request in flight ('start' | 'code'), the code request of Resend or Send new code ('resend' | 'edit',
  // which leaves the code field and Sign in usable), the address asked for, the clock deadlines. reqEmail is set only
  // while this dialog's own code request (Send code, Resend, Send new code) is on its way: a code_sent is this
  // dialog's only then (the other sign-in dialog on the page gets every auth event too)
  let req = null, mailReq = null, mailTimer = 0, reqEmail = '', resendAt = 0, expiresAt = 0, rateUntil = 0, codeLocked = false, expiredNoted = false, editing = false, iv = null;
  // compact consent (SIGNUP_COMPACT): its own elements are made the first time it is shown, so with the switch off the
  // consent step holds exactly the elements above
  let sum = null, layout = 'full', expanded = false;
  const docId = 'si-doc-' + (++docSeq);
  const compactNow = () => !acceptOnly && signupCompactOn(api.net);
  const consentReady = () => textsShown && (layout === 'compact' ? sum.box.checked : ageBox.checked && termsBox.checked);
  const syncConsent = () => { consentGo.disabled = !consentReady(); };
  const untick = () => { ageBox.checked = termsBox.checked = false; if (sum) sum.box.checked = false; };
  ageBox.addEventListener('change', syncConsent); termsBox.addEventListener('change', syncConsent);
  function sumEls() {
    if (sum) return sum;
    const lead = h('p', 'si-sum-lead', SUMMARY_LEAD);
    const list = h('ul', 'si-sum-list');
    for (const t of SUMMARY_BULLETS) list.append(h('li', 'si-sum-li', t));
    const toggle = h('button', 'btn btn-ghost si-sum-toggle', SUMMARY_OPEN_LABEL); toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-controls', docId);
    toggle.addEventListener('click', () => setExpanded(!expanded));
    const box = h('input', 'si-check'); box.type = 'checkbox';
    box.addEventListener('change', syncConsent);
    const check = h('label', 'si-checkrow si-sum-check'); check.append(box, h('span', null, SUMMARY_CHECK));
    sum = { lead, list, toggle, box, check };
    return sum;
  }
  function setLayout(compact) {
    const want = compact ? 'compact' : 'full';
    if (layout === want) return;
    layout = want;
    consentBox.textContent = '';
    if (compact) {
      const s = sumEls();
      doc.setAttribute('id', docId);
      consentBox.append(s.lead, s.list, s.toggle, doc, s.check, consentErr, consentRow);
    } else {
      doc.removeAttribute('id'); doc.hidden = false;
      consentBox.append(doc, ageLabel, termsLabel, consentErr, consentRow);
    }
  }
  function setExpanded(v) {
    expanded = !!v;
    if (layout !== 'compact') return;
    doc.hidden = !expanded;
    sum.toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    sum.toggle.textContent = expanded ? SUMMARY_CLOSE_LABEL : SUMMARY_OPEN_LABEL;
  }
  function loadDoc() {
    if (textsShown) return;
    doc.textContent = ''; doc.append(h('p', 'si-doc-p', 'Loading the terms of use and the privacy notice...'));
    Promise.resolve().then(loadTexts).then((t) => {
      doc.textContent = '';
      for (const el of [...docEls(t.terms), ...docEls(t.privacy)]) doc.append(el);
      textsShown = true; syncConsent();
    }).catch(() => {
      doc.textContent = ''; doc.append(h('p', 'si-doc-p', 'Could not load the texts. Close this and try again.'));
      // compact: the box opens by itself so the player sees why Continue stays off
      if (layout === 'compact') setExpanded(true);
    }).catch(() => { /* the dialog is gone */ });
  }
  consentGo.addEventListener('click', () => {
    if (!consentReady()) { consentErr.textContent = authErrorText('terms'); return; }
    consent = { terms: TERMS_VERSION, age: true };
    if (acceptOnly) { const fn = acceptOnly; acceptOnly = null; modal.close(); fn(consent); return; }
    step = 'email'; render(); setTimeout(() => { if (modal.isOpen) input.focus(); }, 30);
  });
  consentBack.addEventListener('click', () => modal.close());
  const domains = () => (api.net && api.net.auth && Array.isArray(api.net.auth.domains) && api.net.auth.domains.length ? api.net.auth.domains : DEFAULT_DOMAINS);
  const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 120;

  function setBusy(v, kind) {
    busy = v; req = v ? (kind || null) : null; go.disabled = v; input.disabled = v;
    go.textContent = v ? (step === 'email' ? 'Sending...' : 'Checking...') : (step === 'email' ? 'Send code' : 'Sign in');
    if (step === 'code' && codeLocked) { go.disabled = true; input.disabled = true; }
    clearTimeout(timer);
    // the server may take up to 20 s to send the mail (SMTP retries, server/chat/mail.js): wait a little longer
    // closed meanwhile: end it without a word, so a reopen never shows a stale timeout
    if (v) {
      timer = setTimeout(() => {
        if (!busy) return;
        const k = req; setBusy(false);
        if (k !== 'code') reqEmail = '';
        if (modal.isOpen) showErrFor(k, 'timeout');
      }, 25000);
      if (timer && typeof timer.unref === 'function') timer.unref();
    }
  }
  function setMailBusy(kind) {
    mailReq = kind || null;
    editSend.disabled = !!mailReq; editSend.textContent = mailReq === 'edit' ? 'Sending...' : 'Send new code';
    // a new code for another address cannot be cancelled or retyped on its way
    editCancel.disabled = editInput.disabled = mailReq === 'edit';
    syncResend();
    clearTimeout(mailTimer);
    if (mailReq) {
      mailTimer = setTimeout(() => {
        if (!mailReq) return;
        const k = mailReq; setMailBusy(null); reqEmail = '';
        if (modal.isOpen) showErrFor(k, 'timeout');
      }, 25000);
      if (mailTimer && typeof mailTimer.unref === 'function') mailTimer.unref(); // runs on after a close; never holds a test process
    }
  }
  function showErr(m) { err.textContent = m ? authErrorText(m, domains(), step === 'code' ? { resend: true } : undefined) : ''; }
  // an answer to "Send new code" shows under the edit field while it is open; everything else in the dialog's line
  function showErrFor(kind, m) {
    if (kind === 'edit' && editing && step === 'code') { editErr.textContent = authErrorText(m, domains(), { resend: true }); return; }
    showErr(m);
  }
  function setResendAt(t) {
    resendAt = t;
    const p = pending.get(now());
    if (p && p.email === email) pending.set({ ...p, resendAt: t });
  }
  function syncResend(n = now()) {
    const blocked = rateUntil > n, left = blocked ? 0 : secondsLeft(resendAt, n);
    resend.disabled = !!mailReq || blocked || left > 0;
    resend.textContent = mailReq === 'resend' ? 'Sending...' : resendLabel(left);
  }
  function tick() {
    if (step !== 'code') return;
    const n = now();
    if (expiresAt && n >= expiresAt && !expiredNoted) {
      // the code died while the dialog was open: the sign-up is no longer pending, but Resend asks for a new one
      expiredNoted = true; pending.clear(); resendAt = Math.min(resendAt, n);
      err.textContent = authErrorText('expired', domains(), { resend: true });
    }
    syncResend(n);
  }
  function syncTick() {
    const want = modal.isOpen && step === 'code';
    if (want && iv == null) { iv = setIv(tick, 250); if (iv && typeof iv.unref === 'function') iv.unref(); }
    else if (!want && iv != null) { clearIv(iv); iv = null; }
    if (want) tick();
  }
  function visChanged() {
    syncTick();
    if (modal.isOpen || step !== 'code') return;
    // closed on the code step (Keep playing, X, the scrim): the pending sign-up stays; say where to come back. Forced
    // past the first-visit tutorial's toast gate: it is the only word on where the code went
    const p = pending.get(now());
    if (p && onToast) onToast(codeSentToast(p.email), CODE_SENT_TOAST_OPTS);
  }
  function setEditing(v) {
    editing = !!v && step === 'code';
    addr.hidden = step !== 'code' || editing; editBox.hidden = !editing;
    editErr.textContent = '';
    if (editing) {
      // a new code still on its way keeps the address it was asked for
      if (mailReq !== 'edit') editInput.value = email;
      editInput.placeholder = openSignupOn(api.net) ? 'you@example.com' : 'you@nevada.unr.edu';
      setTimeout(() => { if (modal.isOpen && editing && !editInput.disabled) editInput.focus(); }, 30);
    }
  }
  function render() {
    err.textContent = ''; consentErr.textContent = '';
    junk.hidden = true; intro.hidden = false;
    consentBox.hidden = step !== 'consent'; form.hidden = step === 'consent';
    if (step !== 'code') editing = false;
    addr.hidden = step !== 'code' || editing; editBox.hidden = step !== 'code' || !editing;
    resend.hidden = later.hidden = step !== 'code';
    if (step === 'consent') {
      const compact = compactNow();
      setLayout(compact);
      const open = openSignupOn(api.net);
      modal.titleEl.textContent = acceptOnly ? 'New chat rules' : 'Before you sign in';
      intro.textContent = acceptOnly
        ? 'The terms of use or the privacy notice changed. Read them and accept to keep writing.'
        : (open
          ? 'Accounts and chat are for people 18 or older. Read the terms of use and the privacy notice, then tick both boxes.'
          : 'Chat is for people 18 or older with a UNR address. Read the terms of use and the privacy notice, then tick both boxes.');
      fineOn();
      // compact: the lead-in line stands for the intro, and the second bullet says what the small print says
      if (compact) { intro.hidden = true; fine.hidden = true; setExpanded(expanded); }
      syncConsent(); loadDoc(); syncTick();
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
      go.textContent = 'Send code';
    } else {
      modal.titleEl.textContent = 'Enter your code';
      // the address line (with Edit) says where the code went; the intro carries only the test server's line
      addrEmail.textContent = email;
      intro.textContent = ''; intro.hidden = true;
      junk.hidden = false;
      input.type = 'text'; input.placeholder = '123456'; input.setAttribute('inputmode', 'numeric'); input.autocomplete = 'one-time-code'; input.maxLength = 6;
      input.setAttribute('aria-label', 'Six-digit code'); input.value = '';
      go.textContent = 'Sign in';
    }
    input.classList.toggle('is-code', step === 'code');
    fineOn();
    setBusy(false);
    syncTick();
  }
  editBtn.addEventListener('click', () => setEditing(true));
  editCancel.addEventListener('click', () => { if (mailReq !== 'edit') setEditing(false); });
  // the consent is missing or stale: back to the consent step, nothing sent
  function needConsent() {
    if (consentOk(consent)) return false;
    step = 'consent'; render();
    return true;
  }
  function sendEdit() {
    if (mailReq) return;
    const v = editInput.value.trim().toLowerCase();
    if (!validEmail(v)) { editErr.textContent = authErrorText('invalid_email', domains()); return; }
    const net = api.net;
    if (!net || !net.auth) { editErr.textContent = authErrorText('disabled', domains()); return; }
    if (needConsent()) return;
    editErr.textContent = ''; reqEmail = v; setMailBusy('edit');
    // the address on screen, the pending sign-up and the countdown change only when the server says the code was sent
    try { handleResult(net.auth.start(v, consent), 'edit'); } catch { setMailBusy(null); reqEmail = ''; showErrFor('edit', 'mail'); }
  }
  editSend.addEventListener('click', sendEdit);
  editInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendEdit(); } });
  editInput.addEventListener('input', () => { editErr.textContent = ''; });
  resend.addEventListener('click', () => {
    if (mailReq || resend.disabled || step !== 'code') return;
    const net = api.net;
    if (!net || !net.auth) { showErr('disabled'); return; }
    if (needConsent()) return;
    err.textContent = ''; reqEmail = email; setMailBusy('resend');
    try { handleResult(net.auth.start(email, consent), 'resend'); } catch { setMailBusy(null); reqEmail = ''; showErrFor('resend', 'mail'); }
  });
  // the pending sign-up stays; onLater (the Welcome screen: enter the game) runs after the close, only for this button
  later.addEventListener('click', () => {
    modal.close();
    if (typeof onLater === 'function') { const p = pending.get(now()); onLater({ email: p ? p.email : '' }); }
  });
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
      if (!validEmail(v)) { showErr('invalid_email'); return; }
      if (needConsent()) return;
      email = v; reqEmail = v; setBusy(true, 'start');
      try { handleResult(net.auth.start(email, consent), 'start'); } catch { setBusy(false); reqEmail = ''; showErr('mail'); }
    } else {
      if (codeLocked) return;
      const c = input.value.replace(/\D/g, '');
      if (c.length !== 6) { showErr('bad_code'); return; }
      if (needConsent()) return;
      setBusy(true, 'code');
      try { handleResult(net.auth.code(email, c, consent), 'code'); } catch { setBusy(false); showErr('bad_code'); }
    }
  });
  function handleResult(r, kind) {
    const mail = kind === 'resend' || kind === 'edit';
    // a code request that ends gives up its address too; a code check never had one
    const done = () => { if (mail) setMailBusy(null); else setBusy(false); if (kind !== 'code') reqEmail = ''; };
    if (r === false) { done(); showErrFor(kind, 'offline'); return; }
    if (r && typeof r.then === 'function') r.then((res) => { if (res && typeof res === 'object' && res.state) onAuth(res); }).catch(() => { if (mail ? mailReq === kind : busy && req === kind) { done(); if (modal.isOpen) showErrFor(kind, 'timeout'); } });
  }
  // a refusal of the code check: the line says what to do next, and the code field follows it
  function codeErr(msg) {
    const e = String(msg.error || ''), n = now();
    err.textContent = authErrorText(msg, domains(), { resend: true });
    if (e === 'expired') setResendAt(n);
    else if (e === 'locked' || e === 'banned') { codeLocked = true; input.disabled = true; go.disabled = true; }
    else { input.value = ''; if (modal.isOpen) input.focus(); }
    syncResend(n);
  }
  // a refusal of Resend or Send new code (target: the address it asked for): never touches the code field
  function mailErr(kind, target, msg) {
    const e = String(msg.error || ''), n = now();
    const text = authErrorText(msg, domains(), { resend: true });
    if (kind === 'edit' && editing && step === 'code') editErr.textContent = text; else err.textContent = text;
    // a cooldown for another address says nothing about this one's countdown
    if (e === 'cooldown' && positiveS(msg.retryS, 0) && target === email) setResendAt(n + positiveS(msg.retryS, 0) * 1000);
    if (e === 'rate') rateUntil = n + positiveS(msg.retryS, 600) * 1000;
    syncResend(n);
  }

  // a code was sent: to the address asked for, with the server's resend window and lifetime (60 s and 600 s when absent)
  function adoptCode(msg) {
    const n = now();
    if (reqEmail) email = reqEmail;
    reqEmail = ''; codeLocked = false; expiredNoted = false; rateUntil = 0;
    resendAt = n + positiveS(msg.resendS, 60) * 1000; expiresAt = n + positiveS(msg.ttlS, 600) * 1000;
    pending.set({ email, consent, sentAt: n, resendAt, expiresAt });
    setMailBusy(null);
  }
  // server/chat/auth.js: these come only from the code check, these only from a code request; locked and invalid
  // from either
  const CODE_ONLY = ['bad_code', 'expired', 'banned'];
  const MAIL_ONLY = ['cooldown', 'rate', 'disposable', 'domain', 'mail'];

  /** feed 'auth' events from the net here */
  function onAuth(msg) {
    if (!msg) return;
    if (msg.state === 'code_sent') {
      // this dialog's only while its own code request is on its way, with a valid consent; anything else (the other
      // dialog's request, a late answer after a reopen, the terms dialog) changes nothing here
      if (!reqEmail || !consentOk(consent) || acceptOnly) return;
      const first = busy && req === 'start'; // the email step's Send code: the sign-up's first code
      adoptCode(msg);
      if (first) { setBusy(false); funnelMark('signup_code_sent'); }
      // closed meanwhile: the pending sign-up holds the code, and opening comes back on the code step
      if (!modal.isOpen) return;
      editing = false; step = 'code'; render();
      if (typeof msg.code === 'string' && /^\d{6}$/.test(msg.code)) {
        intro.textContent = 'Test server — no mail was sent. Your code is ' + msg.code + '.'; intro.hidden = false;
        junk.hidden = true; // nothing was mailed, so there is no junk folder to check
        input.value = msg.code;
      }
      setTimeout(() => { if (modal.isOpen) input.focus(); }, 30);
    } else if (msg.state === 'signed_in') {
      reqEmail = ''; rateUntil = 0; codeLocked = false; editing = false; pending.clear();
      if (modal.isOpen) { modal.close(); }
      step = 'email'; setBusy(false); setMailBusy(null); syncTick();
      if (onDone) onDone(msg);
    }
    // signed_out says this page is a guest (after a hello with a session the server no longer accepts, or after a
    // sign-out): a pending sign-up exists only on a guest page and is cleared at signed_in, so there is nothing here for
    // it to clear, and a late one must not wipe a sign-up the guest has just started
    else if (msg.state === 'signed_out') { /* nothing */ }
    else if (msg.state === 'error') authError(msg);
  }
  // a refusal: to the code check, to Resend / Send new code, or to the email step's Send code
  function authError(msg) {
    const e = String(msg.error || '');
    if (e === 'terms') {
      pending.clear(); reqEmail = ''; setBusy(false); setMailBusy(null);
      consent = null; untick(); expanded = false; step = 'consent';
      if (modal.isOpen) { render(); consentErr.textContent = authErrorText('terms'); }
      return;
    }
    const codeBusy = busy && req === 'code';
    let to;
    if (CODE_ONLY.includes(e)) to = 'code';
    else if (MAIL_ONLY.includes(e)) to = mailReq ? 'mail' : 'form';
    else to = codeBusy ? 'code' : (mailReq ? 'mail' : 'form'); // locked, invalid, and anything unknown
    if (to === 'code') {
      // whatever form request is waiting ends here too: no answer leaves the form on Checking... / Sending...
      if (busy) { if (req === 'start') reqEmail = ''; setBusy(false); }
      if (!modal.isOpen) return;
      if (step === 'code') codeErr(msg); else showErr(msg);
      return;
    }
    if (to === 'mail') {
      const kind = mailReq, target = reqEmail;
      setMailBusy(null); reqEmail = '';
      if (modal.isOpen) mailErr(kind, target, msg);
      return;
    }
    if (busy && req === 'start') setBusy(false);
    reqEmail = '';
    if (!modal.isOpen) return;
    if (step !== 'code') showErr(msg);
    else if (MAIL_ONLY.includes(e)) showErr(msg); // no request of its own: the words only, the code field untouched
    else codeErr(msg);
  }
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    // a sign-up waiting for its code comes back on the code step; otherwise every sign-in starts at the consent step
    // (nothing about it is remembered on the device: the pending sign-up lives in the page's memory only)
    open() {
      funnelMark('signup_prompt'); acceptOnly = null;
      const p = pending.get(now());
      if (p && p.email && consentOk(p.consent)) {
        // a Resend or Send new code asked for before the close may still answer: its request stays this dialog's
        email = p.email; consent = p.consent; resendAt = p.resendAt; expiresAt = p.expiresAt;
        if (!mailReq) reqEmail = ''; // render() ends any form request, and with it the address it asked for
        editing = false; codeLocked = false; expiredNoted = false;
        step = 'code'; render(); modal.open(); setTimeout(() => { if (modal.isOpen) input.focus(); }, 30);
        return;
      }
      consent = null; reqEmail = ''; untick(); expanded = false; step = 'consent';
      setBusy(false); setMailBusy(null); render(); modal.open();
    },
    /** a signed-in account must accept the current terms before it writes (server: terms_required) */
    openAccept(fn) {
      acceptOnly = fn; consent = null; reqEmail = ''; untick(); expanded = false; step = 'consent';
      setBusy(false); setMailBusy(null); render(); modal.open();
    },
    get step() { return step; },
    close() { modal.close(); },
    onAuth,
    /** tests: run the countdown once, as the interval would */
    _tick: tick,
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
