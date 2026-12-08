// A small DOM stand-in for the ECON tests (no browser on the test machine): elements with classes, attributes,
// bubbling events, simple selectors (tag, .class, [attr], [attr="v"], descendant, comma lists), focus and timers.
// Only what src/econ uses. Not part of any build (nothing in the game imports it).
class ClassList {
  constructor(el) { this.el = el; }
  get set() { return new Set(String(this.el.className || '').split(/\s+/).filter(Boolean)); }
  write(s) { this.el.className = [...s].join(' '); }
  add(...c) { const s = this.set; c.forEach((x) => s.add(x)); this.write(s); }
  remove(...c) { const s = this.set; c.forEach((x) => s.delete(x)); this.write(s); }
  contains(c) { return this.set.has(c); }
  toggle(c, on) { const s = this.set; const v = on === undefined ? !s.has(c) : !!on; if (v) s.add(c); else s.delete(c); this.write(s); return v; }
}

function parseCompound(sel) {
  const out = { tag: null, classes: [], attrs: [] };
  const re = /(^[a-zA-Z][\w-]*)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g;
  let m;
  while ((m = re.exec(sel))) {
    if (m[1]) out.tag = m[1].toUpperCase();
    else if (m[2]) out.classes.push(m[2]);
    else if (m[3]) out.attrs.push([m[3], m[4]]);
  }
  return out;
}
function matchCompound(el, c) {
  if (!el || !el.tagName || el.tagName === '#TEXT') return false;
  if (c.tag && el.tagName !== c.tag) return false;
  for (const k of c.classes) if (!el.classList.contains(k)) return false;
  for (const [k, v] of c.attrs) {
    const got = el.getAttribute(k);
    if (got == null) return false;
    if (v !== undefined && got !== v) return false;
  }
  return true;
}
function matches(el, selector) {
  return selector.split(',').some((part) => {
    const chain = part.trim().split(/\s+/).map(parseCompound);
    if (!matchCompound(el, chain[chain.length - 1])) return false;
    let node = el.parentNode;
    for (let i = chain.length - 2; i >= 0; i--) {
      while (node && !matchCompound(node, chain[i])) node = node.parentNode;
      if (!node) return false;
      node = node.parentNode;
    }
    return true;
  });
}

export class El {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.className = '';
    this.children = [];
    this.parentNode = null;
    this.hidden = false;
    this.disabled = false;
    this.type = '';
    this.tabIndex = -1;
    this.attrs = {};
    this.listeners = {};
    this.classList = new ClassList(this);
    // el.dataset.fooBar <-> data-foo-bar (YEAR's Declare window sets card.dataset.dept)
    const data = (k) => 'data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
    this.dataset = new Proxy({}, {
      get: (_, k) => (typeof k === 'string' ? this.getAttribute(data(k)) ?? undefined : undefined),
      set: (_, k, v) => { this.setAttribute(data(k), v); return true; },
    });
    this._text = '';
    this._html = '';
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    const props = {};
    this.style = {
      setProperty: (k, v) => { props[k] = String(v); },
      removeProperty: (k) => { delete props[k]; },
      getPropertyValue: (k) => props[k] ?? '',
      _props: props,
    };
    this._rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
  get parentElement() { return this.parentNode; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument?.documentElement; }
  get nextSibling() { const p = this.parentNode; if (!p) return null; const i = p.children.indexOf(this); return p.children[i + 1] || null; }
  get firstChild() { return this.children[0] || null; }
  _adopt(n) {
    const node = typeof n === 'string' ? Object.assign(new El('#text', this.ownerDocument), { _text: n }) : n;
    if (node.parentNode) node.remove();
    node.parentNode = this;
    return node;
  }
  append(...xs) { for (const x of xs) if (x != null) this.children.push(this._adopt(x)); }
  prepend(...xs) { const add = xs.filter((x) => x != null).map((x) => this._adopt(x)); this.children.unshift(...add); }
  insertBefore(n, ref) {
    const node = this._adopt(n);
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(node); else this.children.splice(i, 0, node);
    return node;
  }
  remove() { const p = this.parentNode; if (!p) return; p.children = p.children.filter((c) => c !== this); this.parentNode = null; }
  replaceChildren(...xs) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ''; this.append(...xs); }
  contains(n) { while (n) { if (n === this) return true; n = n.parentNode; } return false; }
  set textContent(v) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = String(v); }
  // innerHTML's text counts too (tags dropped), as a browser's textContent would read the parsed nodes
  get textContent() { return this._text + this._html.replace(/<[^>]*>/g, '') + this.children.map((c) => c.textContent).join(''); }
  set innerHTML(v) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ''; this._html = String(v); }
  get innerHTML() { return this._html; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); }
  getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return Object.hasOwn(this.attrs, k); }
  // reflected properties, as on a real element: el.title = 'x' is the title attribute (src/econ/character.js sets it)
  get title() { return this.getAttribute('title') ?? ''; }
  set title(v) { this.setAttribute('title', v); }
  get placeholder() { return this.getAttribute('placeholder') ?? ''; }
  set placeholder(v) { this.setAttribute('placeholder', v); }
  get ariaLabel() { return this.getAttribute('aria-label'); }
  set ariaLabel(v) { if (v == null) this.removeAttribute('aria-label'); else this.setAttribute('aria-label', v); }
  get alt() { return this.getAttribute('alt') ?? ''; }
  set alt(v) { this.setAttribute('alt', v); }
  matches(sel) { return matches(this, sel); }
  closest(sel) { let n = this; while (n && n.tagName) { if (n.tagName !== '#TEXT' && matches(n, sel)) return n; n = n.parentNode; } return null; }
  querySelectorAll(sel) { const out = []; const walk = (n) => { for (const c of n.children) { if (matches(c, sel)) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  getBoundingClientRect() { return { ...this._rect }; }
  getClientRects() { return this.hidden ? [] : [this._rect]; }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; fire(this, 'focus', { bubbles: false }); }
  blur() { if (this.ownerDocument?.activeElement === this) this.ownerDocument.activeElement = null; fire(this, 'blur', { bubbles: false }); }
  click() { if (!this.disabled) fire(this, 'click'); }
  /** every element in the subtree with this class (visible or not) */
  all(cls) { return this.querySelectorAll('.' + cls); }
}

/** Dispatch an event on el, bubbling to its ancestors (unless bubbles:false). Returns the event. */
export function fire(el, type, props = {}) {
  const { bubbles = true, ...rest } = props;
  let stopped = false, stoppedNow = false;
  const e = {
    type, target: el, defaultPrevented: false, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 0, clientY: 0,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { stopped = true; },
    stopImmediatePropagation() { stopped = true; stoppedNow = true; },
    ...rest,
  };
  let n = el;
  while (n) {
    e.currentTarget = n;
    for (const f of [...(n.listeners?.[type] || [])]) { f(e); if (stoppedNow) break; }
    if (stopped || !bubbles) break;
    n = n.parentNode;
  }
  return e;
}

class Target {
  constructor() { this.listeners = {}; }
  addEventListener(t, f, capture) { (this.listeners[t] ||= []).push({ f, capture: !!capture }); }
  removeEventListener(t, f, capture) { this.listeners[t] = (this.listeners[t] || []).filter((x) => !(x.f === f && x.capture === !!capture)); }
  // capture listeners first, then bubble ones, each in the order added (as on window for a key event); a listener that
  // calls stopImmediatePropagation ends the walk
  dispatch(type, props = {}) {
    let stopped = false;
    const e = {
      type, defaultPrevented: false, immediateStopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
      stopImmediatePropagation() { stopped = true; this.immediateStopped = true; },
      ...props,
    };
    const all = [...(this.listeners[type] || [])];
    for (const { f } of [...all.filter((x) => x.capture), ...all.filter((x) => !x.capture)]) {
      f(e);
      if (stopped) break;
    }
    return e;
  }
}

/** A fresh document + window + timers, installed on globalThis (h() in src/ui/util.js uses globalThis.document). */
export function setupDom() {
  const doc = new Target();
  doc.activeElement = null;
  doc.createElement = (t) => new El(t, doc);
  doc.documentElement = new El('html', doc);
  doc.body = new El('body', doc);
  doc.documentElement.append(doc.body);
  doc.getElementById = (id) => doc.documentElement.querySelectorAll('[id]').find((e) => e.getAttribute('id') === id) || null;
  doc.querySelector = (s) => doc.documentElement.querySelector(s);
  doc.querySelectorAll = (s) => doc.documentElement.querySelectorAll(s);
  doc.pointAt = null;
  doc.elementFromPoint = () => doc.pointAt;
  const win = new Target();
  win.innerHeight = 900;
  win.innerWidth = 1440;
  let reduced = false;
  let media = () => false; // other media queries: false unless a test says otherwise (win.setMedia)
  win.matchMedia = (q) => ({ matches: q.includes('reduced-motion') ? reduced : !!media(q) });
  win.setReducedMotion = (v) => { reduced = !!v; };
  win.setMedia = (f) => { media = typeof f === 'function' ? f : () => false; };
  globalThis.document = doc;
  globalThis.window = win;
  globalThis.getComputedStyle = (el) => ({ visibility: 'visible', display: 'block', getPropertyValue: (k) => el?.style?.getPropertyValue?.(k) || '' });

  // timers we drive by hand
  let clock = 0, seq = 0;
  const timers = new Map();
  const setTimer = (fn, ms) => { const id = ++seq; timers.set(id, { at: clock + (ms || 0), fn }); return id; };
  const clearTimer = (id) => { timers.delete(id); };
  const advance = (ms) => {
    const end = clock + ms;
    for (;;) {
      let next = null;
      for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
      if (!next) break;
      timers.delete(next[0]);
      clock = next[1].at;
      next[1].fn();
    }
    clock = end;
  };
  return { doc, win, setTimer, clearTimer, advance, el: (t) => doc.createElement(t) };
}
