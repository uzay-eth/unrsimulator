// Test helpers for the sign-in dialog (src/ui/chatmodals.js createSignIn), driven through the DOM stand-in
// (src/ui/social/fakedom.js) with a fake net, an injected clock and injected intervals. Not a test file itself.
import { setup } from '../social/fakedom.js';
import { TERMS_VERSION } from '../../../shared/chat-terms.js';
import * as pending from './pending.js';

export const flush = () => new Promise((r) => setTimeout(r, 0));
export const TEXTS = { terms: '# Terms\n- no hate\n| What | Why |\n| --- | --- |\n| a | b |', privacy: '# Privacy\nwhat we store' };
export const CONSENT = { terms: TERMS_VERSION, age: true };

/** a clock the test moves by hand; intervals run when it moves */
export function makeClock(t0 = 1_700_000_000_000) {
  let T = t0;
  const ivs = new Set();
  return {
    now: () => T,
    advance(ms) { T += ms; for (const id of [...ivs]) id.f(); },
    setInterval: (f) => { const id = { f }; ivs.add(id); return id; },
    clearInterval: (id) => { ivs.delete(id); },
    get running() { return ivs.size; },
  };
}

/** a deferred promise: texts that load when the test says so */
export function deferred() {
  let resolve, reject;
  const p = new Promise((a, b) => { resolve = a; reject = b; });
  return { p, resolve, reject };
}

/** share: another dialog made here: this one sits on the same page and net (the in-game and the Welcome dialogs) */
export async function dialog({ compact = false, features = {}, keepPlaying, toast = true, loadTexts = async () => TEXTS, start = () => true, code = () => true, clock = makeClock(), keepPending = false, open = true, share = null, onLater } = {}) {
  const { createSignIn } = await import('../chatmodals.js');
  if (!keepPending && !share) pending.clear();
  const t = share ? share.t : setup({ features: { chat: true, stream: true, ...(compact ? { signupCompact: true } : {}), ...features } });
  const calls = share ? share.calls : [], done = [], toasts = [], toastOpts = [];
  if (!share) t.net.auth = { account: null, start: (...a) => { calls.push(['start', ...a]); return start(...a); }, code: (...a) => { calls.push(['code', ...a]); return code(...a); } };
  const s = createSignIn(t.api, {
    onChange() {}, onDone: (m) => done.push(m), loadTexts, keepPlaying,
    onToast: toast ? (x, o) => { toasts.push(x); toastOpts.push(o); } : undefined, onLater,
    now: clock.now, setInterval: clock.setInterval, clearInterval: clock.clearInterval,
  });
  const m = s.el;
  const one = (cls) => m.all(cls)[0];
  const btn = (re) => m.all('btn').find((b) => re.test(b.textContent));
  const d = {
    s, t, m, calls, done, toasts, toastOpts, clock, one, btn,
    get title() { return one('modal-title'); }, get intro() { return one('si-intro'); }, get fine() { return one('si-fine'); }, get junk() { return one('si-junk'); },
    get consentBox() { return one('si-consent'); }, get doc() { return one('si-doc'); }, get consentErr() { return d.consentBox.all('si-err')[0]; },
    get cont() { return btn(/^continue$/i); }, get boxes() { return d.consentBox.all('si-check'); },
    get toggle() { return one('si-sum-toggle'); },
    get form() { return one('si-form'); }, get input() { return one('si-input'); }, get err() { return d.form.all('si-err')[0]; }, get go() { return d.form.all('btn').find((b) => b.type === 'submit'); },
    get addr() { return one('si-code-addr'); }, get addrEmail() { return one('si-code-email'); }, get edit() { return one('si-code-edit'); },
    get editBox() { return one('si-code-editbox'); }, get editInput() { return one('si-code-field'); }, get editErr() { return one('si-code-err'); },
    get editSend() { return one('si-code-send'); }, get editCancel() { return one('si-code-cancel'); },
    get resend() { return one('si-code-resend'); }, get later() { return one('si-code-later'); },
    get closeX() { return one('icon-btn'); }, get scrim() { return one('modal-scrim'); },
    tickAll() { d.boxes.forEach((b) => { b.checked = true; b.dispatch('change'); }); },
    accept() { d.tickAll(); d.cont.click(); },
    submit(v) { d.input.value = v; d.form.dispatch('submit'); },
    /** consent -> email -> code_sent (the server's answer) */
    async toCode(addr = 'me@example.com', sent = {}) { d.accept(); d.submit(addr); s.onAuth({ state: 'code_sent', ...sent }); },
  };
  if (open) { s.open(); await flush(); await flush(); }
  return d;
}

/** the element tree as [tag.classes, ...children | text]; the text box's own content is left out (it is the texts) */
export function shape(el) {
  const head = el.tagName + (el.className ? '.' + String(el.className).split(/\s+/).filter(Boolean).join('.') : '');
  if (el.classList && el.classList.contains('si-doc')) return [head];
  return el.children.length ? [head, ...el.children.map(shape)] : [head, el._text];
}
