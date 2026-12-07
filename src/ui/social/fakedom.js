// A small DOM stand-in for the chat tests (no browser on the test machine): elements, classes, attributes, events,
// focus. Only what src/ui/chat.js and src/ui/chatmodals.js use.
class ClassList {
  constructor(el) { this.el = el; }
  get set() { return new Set(String(this.el.className || '').split(/\s+/).filter(Boolean)); }
  write(s) { this.el.className = [...s].join(' '); }
  add(...c) { const s = this.set; c.forEach((x) => s.add(x)); this.write(s); }
  remove(...c) { const s = this.set; c.forEach((x) => s.delete(x)); this.write(s); }
  contains(c) { return this.set.has(c); }
  toggle(c, on) { const s = this.set; const v = on === undefined ? !s.has(c) : !!on; if (v) s.add(c); else s.delete(c); this.write(s); return v; }
}
export class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.className = ''; this.children = []; this.parent = null; this.hidden = false; this.attrs = {};
    this.listeners = {}; this.style = { setProperty() {} }; this.classList = new ClassList(this); this._text = '';
    this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; this.disabled = false; this.value = '';
  }
  append(...xs) { for (const x of xs) { if (x == null) continue; const n = typeof x === 'string' ? Object.assign(new El('#text'), { _text: x }) : x; n.parent = this; this.children.push(n); } }
  get firstChild() { return this.children[0] || null; }
  // insert siblings right after this element (DOM ChildNode.after)
  after(...xs) { const p = this.parent; if (!p) return; const i = p.children.indexOf(this); const ns = xs.map((x) => (typeof x === 'string' ? Object.assign(new El('#text'), { _text: x }) : x)); for (const n of ns) n.parent = p; p.children.splice(i + 1, 0, ...ns); }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  set textContent(v) { this.children = []; this._text = String(v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set innerHTML(v) { this.children = []; this._text = ''; this._html = v; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener() {}
  dispatch(t, extra = {}) {
    let stopped = false;
    const e = { type: t, target: this, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, ...extra };
    for (const f of this.listeners[t] || []) f(e);
    return { e, stopped };
  }
  click() { this.dispatch('click'); }
  focus() { globalThis.document.activeElement = this; this.dispatch('focus'); }
  blur() { if (globalThis.document.activeElement === this) globalThis.document.activeElement = null; this.dispatch('blur'); }
  // every element in the subtree with this class (visible or not)
  all(cls) { const out = []; const walk = (n) => { for (const c of n.children) { if (c.classList && c.classList.contains(cls)) out.push(c); walk(c); } }; walk(this); return out; }
}


export function setup({ mobile = false, features = { stream: true }, account = null, stored = null } = {}) {
  const store = new Map(stored ? [['unr-sim-chat-v1', stored]] : []);
  const writes = [];
  let raf = [];
  globalThis.document = { createElement: (t) => new El(t), activeElement: null };
  globalThis.window = { localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { writes.push([k, v]); store.set(k, v); } }, innerHeight: 844 };
  globalThis.requestAnimationFrame = (f) => { raf.push(f); return raf.length; };
  const flush = () => { for (let i = 0; i < 5 && raf.length; i++) { const q = raf; raf = []; q.forEach((f) => f()); } };
  const handlers = new Map();
  const sent = [];
  const net = {
    state: 'online', selfId: 1, features: { chat: false, pm: false, stream: false, ...features },
    auth: { account }, players: new Map(),
    chat: { blocked: new Set(), send: (ch, t) => { sent.push([ch, t]); return true; }, history() {}, block() { return true; } },
    on: (ev, f) => { (handlers.get(ev) || handlers.set(ev, []).get(ev)).push(f); return () => {}; },
  };
  const emit = (ev, d) => { for (const f of handlers.get(ev) || []) f(d); flush(); };
  const typingCalls = [];
  const toasts = [];
  return { net, emit, flush, writes, sent, typingCalls, toasts, api: { net, isMobile: mobile, phrases: ['Hi!'], emotes: ['wave'] }, opts: { onTyping: (v) => typingCalls.push(v), onModalChange() {}, onToast: (t) => toasts.push(t) } };
}
export async function make(o) {
  const s = setup(o);
  const { createChat } = await import('../chat.js');
  const chat = createChat(s.api, s.opts);
  chat.bind(); chat.update(1); s.flush();
  return { ...s, chat, root: chat.el, log: chat.el.all('chat-log')[0], strip: chat.el.all('chat-strip')[0], bar: chat.el.all('chat-bar')[0] };
}
export const line = (id, ch, name, text, pid) => ({ id, ch, text, ts: Date.now(), from: { id: 100 + id, pid: pid || 'p' + id, name } });
export const texts = (el) => el.all('chat-line').map((l) => l.all('chat-text').map((t) => t.textContent).join(''));

