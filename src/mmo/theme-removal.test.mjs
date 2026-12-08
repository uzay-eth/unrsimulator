// Unit tests verifying the single flat dark theme:
// - Ornate theme (.mmo-theme-a) and theme switching (.mmo-theme-b) are removed from DOM, CSS, and Options
// - Stored localStorage prefs with { theme: 'a' } are ignored silently without throwing or re-persisting theme
// - No backdrop-filter declarations remain in non-econ CSS over the 3D canvas
// - Shared flat-panel CSS tokens are defined on .unr-ui in src/ui/ui.css
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

register(
  'data:text/javascript,' +
    encodeURIComponent(
      "export async function load(url, ctx, next) { if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }; return next(url, ctx); }",
    ),
);

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walkSrcFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'econ') continue; // src/econ is owned by a separate PR
      walkSrcFiles(full, out);
    } else if (entry.isFile() && /\.(css|html|js)$/.test(entry.name) && !entry.name.includes('.test.')) {
      out.push(full);
    }
  }
  return out;
}

function stripCssComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '');
}

function makeFakeDom() {
  const makeText = (t) => ({ nodeType: 3, parentNode: null, _t: String(t), get textContent() { return this._t; }, set textContent(v) { this._t = String(v); } });
  const matchSimple = (el, tok) => {
    if (!el || el.nodeType !== 1) return false;
    if (tok.startsWith('.')) return el.classList.contains(tok.slice(1));
    const m = tok.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    if (m) return el.getAttribute(m[1]) === m[2] || el[m[1]] === m[2] || el.dataset[m[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase())] === m[2];
    return el.tagName === tok.toUpperCase();
  };
  const matchCompound = (el, part) => {
    const toks = part.match(/\[[^\]]+\]|\.[A-Za-z0-9_-]+|[A-Za-z0-9_-]+/g) || [];
    return toks.length > 0 && toks.every((t) => matchSimple(el, t));
  };
  const matchesOne = (el, sel) => {
    const parts = sel.trim().split(/\s+/);
    if (!matchCompound(el, parts.at(-1))) return false;
    let idx = parts.length - 2;
    let p = el.parentNode;
    while (idx >= 0 && p) {
      if (matchCompound(p, parts[idx])) idx--;
      p = p.parentNode;
    }
    return idx < 0;
  };
  const matches = (el, sel) => sel.split(',').some((s) => matchesOne(el, s));
  const walk = (root, fn) => {
    for (const c of root.childNodes) {
      if (c && c.nodeType === 1) {
        if (fn(c) === true) return true;
        if (walk(c, fn) === true) return true;
      }
    }
    return false;
  };
  const makeEl = (tag) => {
    const cls = new Set();
    const attrs = {};
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      parentNode: null,
      hidden: false,
      disabled: false,
      checked: false,
      type: '',
      title: '',
      _text: '',
      _html: '',
      dataset: {},
      style: {},
      childNodes: [],
      get children() { return el.childNodes.filter((c) => c && c.nodeType === 1); },
      get parentElement() { return el.parentNode; },
      get firstChild() { return el.childNodes[0] || null; },
      getContext: () => ({
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        fillRect() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
        save() {}, restore() {}, translate() {}, scale() {},
      }),
      get isConnected() { return true; },
      get textContent() { return el.childNodes.length ? el.childNodes.map((c) => c?.textContent || '').join('') : el._text; },
      set textContent(v) { el.childNodes.length = 0; el._text = String(v ?? ''); },
      get innerHTML() { return el._html; },
      set innerHTML(v) { el.childNodes.length = 0; el._html = String(v ?? ''); },
      classList: {
        add: (...a) => a.forEach((x) => String(x).split(/\s+/).filter(Boolean).forEach((k) => cls.add(k))),
        remove: (...a) => a.forEach((x) => cls.delete(x)),
        contains: (k) => cls.has(k),
        toggle: (k, on) => { const next = on === undefined ? !cls.has(k) : !!on; if (next) cls.add(k); else cls.delete(k); return next; },
      },
      get className() { return [...cls].join(' '); },
      set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((k) => cls.add(k)); },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      removeAttribute: (k) => { delete attrs[k]; },
      append: (...nodes) => {
        for (const n of nodes) {
          if (n == null) continue;
          const node = typeof n === 'string' ? makeText(n) : n;
          if (node.parentNode) node.remove?.();
          node.parentNode = el;
          el.childNodes.push(node);
        }
      },
      appendChild: (n) => { el.append(n); return n; },
      insertBefore: (n, ref) => {
        if (n.parentNode) n.remove?.();
        n.parentNode = el;
        const i = ref ? el.childNodes.indexOf(ref) : -1;
        if (i >= 0) el.childNodes.splice(i, 0, n); else el.childNodes.push(n);
        return n;
      },
      replaceChildren: (...nodes) => { el.childNodes.length = 0; el.append(...nodes); },
      remove: () => {
        const p = el.parentNode;
        if (!p) return;
        const i = p.childNodes.indexOf(el);
        if (i >= 0) p.childNodes.splice(i, 1);
        el.parentNode = null;
      },
      addEventListener: (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener: (t, fn) => { listeners.get(t)?.delete(fn); },
      dispatchEvent: (ev) => { for (const fn of listeners.get(ev.type) || []) fn(ev); return true; },
      click: () => { for (const fn of listeners.get('click') || []) fn({ target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} }); },
      focus: () => {},
      matches: (sel) => matches(el, sel),
      closest: (sel) => { let cur = el; while (cur) { if (cur.nodeType === 1 && matches(cur, sel)) return cur; cur = cur.parentNode; } return null; },
      querySelector: (sel) => { let found = null; walk(el, (c) => { if (matches(c, sel)) { found = c; return true; } }); return found; },
      querySelectorAll: (sel) => { const res = []; walk(el, (c) => { if (matches(c, sel)) res.push(c); }); return res; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    };
    return el;
  };
  const body = makeEl('body');
  const docListeners = new Map();
  return {
    body,
    documentElement: makeEl('html'),
    createElement: makeEl,
    createTextNode: makeText,
    addEventListener: (t, fn) => { if (!docListeners.has(t)) docListeners.set(t, new Set()); docListeners.get(t).add(fn); },
    removeEventListener: (t, fn) => { docListeners.get(t)?.delete(fn); },
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };
}

test('CSS & inline style audit: zero .mmo-theme-a/.mmo-theme-b rules and zero backdrop-filter declarations under src/ outside src/econ', () => {
  const files = walkSrcFiles(SRC_DIR);
  const cssFiles = files.filter((f) => f.endsWith('.css'));
  assert.ok(cssFiles.length >= 10, `expected >= 10 non-econ CSS files, got ${cssFiles.length}`);
  const themeHits = [];
  const blurHits = [];
  for (const file of files) {
    const clean = stripCssComments(fs.readFileSync(file, 'utf8'));
    const rel = path.relative(SRC_DIR, file);
    if (/\.mmo-theme-[ab]\b/.test(clean)) themeHits.push(rel);
    if (/(?:-webkit-)?backdrop-filter\s*:/.test(clean)) blurHits.push(rel);
  }
  assert.deepEqual(themeHits, [], `found removed theme selector in src/: ${themeHits.join(', ')}`);
  assert.deepEqual(blurHits, [], `found backdrop-filter in src/: ${blurHits.join(', ')}`);

  // Shared flat-panel variables must be defined on .unr-ui in src/ui/ui.css
  const uiCss = fs.readFileSync(path.join(SRC_DIR, 'ui/ui.css'), 'utf8');
  for (const token of ['--panel-bg', '--panel-bg-hi', '--panel-border', '--panel-radius', '--panel-radius-sm', '--panel-shadow']) {
    assert.match(uiCss, new RegExp(`${token}\\s*:`), `src/ui/ui.css must define shared ${token}`);
  }

  // Snow WebSocket hook must be installed BEFORE engine.load() creates the presence link
  const mainSrc = fs.readFileSync(path.join(SRC_DIR, 'main.js'), 'utf8');
  const hookIdx = mainSrc.indexOf('installSnowSocketHook()');
  const loadIdx = mainSrc.indexOf('await engine.load(');
  assert.ok(hookIdx > 0 && loadIdx > 0 && hookIdx < loadIdx, 'installSnowSocketHook() must run before engine.load()');
});

test('panel opacity, WCAG AA small-text contrast, and centered window safe-corridor layout', () => {
  const uiCss = fs.readFileSync(path.join(SRC_DIR, 'ui/ui.css'), 'utf8');
  const socialCss = fs.readFileSync(path.join(SRC_DIR, 'ui/social.css'), 'utf8');
  const mmoCss = fs.readFileSync(path.join(SRC_DIR, 'mmo/mmo.css'), 'utf8');
  const storyCss = fs.readFileSync(path.join(SRC_DIR, 'mmo/story/story.css'), 'utf8');
  const acadCss = fs.readFileSync(path.join(SRC_DIR, 'year/academics/academics.css'), 'utf8');

  // 1. --panel-bg and --panel-bg-hi must be opaque enough (>= 0.92 / >= 0.95) to stop 3D labels ghosting through
  const parseRgba = (css, name) => {
    const m = css.match(new RegExp(`${name}\\s*:\\s*rgba\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*([0-9.]+)\\s*\\)`));
    assert.ok(m, `${name} must be defined as rgba(...)`);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: Number(m[4]) };
  };
  const bg = parseRgba(uiCss, '--panel-bg');
  const bgHi = parseRgba(uiCss, '--panel-bg-hi');
  assert.ok(bg.a >= 0.92 && bg.a <= 0.98, `--panel-bg alpha ${bg.a} must be in [0.92, 0.98]`);
  assert.ok(bgHi.a >= 0.95 && bgHi.a <= 1.0, `--panel-bg-hi alpha ${bgHi.a} must be in [0.95, 1.0]`);

  // 2. WCAG AA contrast (>= 4.5:1) for small grey/dim text against panel & elevated button surfaces
  const relLum = (r, g, b) => {
    const c = [r, g, b].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const parseHex = (hex) => {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  };
  const contrast = (fg, surf) => {
    const l1 = relLum(...fg), l2 = relLum(...surf);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const panelSurf = [bg.r, bg.g, bg.b];
  // Button/card surface: rgba(255,255,255,0.08) composited over panelSurf
  const btnSurf = panelSurf.map((c) => Math.round(c * 0.92 + 255 * 0.08));
  const checkHex = (css, re, label) => {
    const m = css.match(re);
    assert.ok(m, `expected ${label} hex color`);
    const rgb = parseHex(m[1]);
    const crPanel = contrast(rgb, panelSurf);
    const crBtn = contrast(rgb, btnSurf);
    assert.ok(crPanel >= 4.5, `${label} (${m[1]}) contrast on panel is ${crPanel.toFixed(2)} (< 4.5)`);
    assert.ok(crBtn >= 4.5, `${label} (${m[1]}) contrast on button is ${crBtn.toFixed(2)} (< 4.5)`);
  };
  checkHex(uiCss, /--c-dim\s*:\s*(#[0-9a-fA-F]{6})/, '--c-dim');
  checkHex(mmoCss, /--m-dim\s*:\s*(#[0-9a-fA-F]{6})/, '--m-dim');
  checkHex(mmoCss, /\.mmo-syskbd\s*\{[^}]*color\s*:\s*(#[0-9a-fA-F]{6})/, '.mmo-syskbd');
  checkHex(mmoCss, /\.mmo-sysbadge\s*\{[^}]*color\s*:\s*(#[0-9a-fA-F]{6})/, '.mmo-sysbadge');
  checkHex(acadCss, /\.yr-standing-steps\s*\{[^}]*color\s*:\s*(#[0-9a-fA-F]{6})/, '.yr-standing-steps');
  checkHex(acadCss, /\.yr-acad-k\s*\{[^}]*color\s*:\s*(#[0-9a-fA-F]{6})/, '.yr-acad-k');

  // 2b. Parchment secondary / muted text (composited ink over --m-paper) must also meet WCAG AA (>= 4.5:1)
  const paperHex = mmoCss.match(/--m-paper\s*:\s*(#[0-9a-fA-F]{6})/);
  const paperInkHex = mmoCss.match(/--m-paper-ink\s*:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(paperHex && paperInkHex, '--m-paper and --m-paper-ink hex tokens must be defined');
  const paperRgb = parseHex(paperHex[1]);
  const paperInkRgb = parseHex(paperInkHex[1]);
  const checkParchmentOpacity = (css, re, label) => {
    const m = css.match(re);
    assert.ok(m, `expected ${label} opacity`);
    const alpha = Number(m[1]);
    const comp = paperInkRgb.map((c, i) => Math.round(c * alpha + paperRgb[i] * (1 - alpha)));
    const cr = contrast(comp, paperRgb);
    assert.ok(cr >= 4.5, `${label} (opacity ${alpha}) composited contrast on parchment is ${cr.toFixed(2)} (< 4.5)`);
  };
  checkParchmentOpacity(mmoCss, /\.mmo-steps\s+\.is-done\s*\{[^}]*opacity\s*:\s*([0-9.]+)/, '.mmo-steps .is-done');
  checkParchmentOpacity(storyCss, /\.story-talk-key\s*\{[^}]*opacity\s*:\s*([0-9.]+)/, '.story-talk-key');

  // 2b2. Parchment "Complete quest" button (.story-talk-next.is-final) must meet WCAG AA (>= 4.5:1) at rest and on hover
  const talkInkM = storyCss.match(/\.story-talk-next\s*\{[^}]*color\s*:\s*(#[0-9a-fA-F]{6})/);
  const talkFinalRestM = storyCss.match(/\.story-talk-next\.is-final\s*\{[^}]*background\s*:\s*(#[0-9a-fA-F]{6})/);
  const talkFinalHoverM = storyCss.match(/\.story-talk-next\.is-final:hover\s*\{[^}]*background\s*:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(talkInkM && talkFinalRestM && talkFinalHoverM, 'expected .story-talk-next ink and .is-final rest/hover hex backgrounds');
  for (const [state, bgHex] of [['rest', talkFinalRestM[1]], ['hover', talkFinalHoverM[1]]]) {
    const cr = contrast(parseHex(talkInkM[1]), parseHex(bgHex));
    assert.ok(cr >= 4.5, `.story-talk-next.is-final (${state} ${bgHex}) contrast vs ${talkInkM[1]} is ${cr.toFixed(2)} (< 4.5)`);
  }

  // 2c. Keyboard hints (.play-key, .search-key, .wheel-key) must meet WCAG AA (>= 4.5:1) against their own composited backings
  const compositeOver = (fgRgba, bgRgb) => bgRgb.map((c, i) => Math.round(fgRgba[i] * fgRgba[3] + c * (1 - fgRgba[3])));
  const parseRgbaLit = (str) => {
    const m = str.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null;
  };
  const playKeyBlock = uiCss.match(/\.btn-play\s+\.play-key\s*\{([^}]*)\}/);
  assert.ok(playKeyBlock, 'expected .btn-play .play-key rule');
  const pkOpM = playKeyBlock[1].match(/opacity\s*:\s*([0-9.]+)/);
  const pkFgM = playKeyBlock[1].match(/color\s*:\s*(#[0-9a-fA-F]{6})/);
  const pkBgHex = playKeyBlock[1].match(/background\s*:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(pkOpM && Number(pkOpM[1]) === 1, '.btn-play .play-key must have opacity: 1');
  assert.ok(pkFgM && pkBgHex, '.btn-play .play-key must define opaque hex color and background');
  const btnRestM = uiCss.match(/\.btn-primary\s*\{[^}]*background\s*:\s*(#[0-9a-fA-F]{6})/);
  const btnHoverM = uiCss.match(/\.btn-primary:hover\s*\{[^}]*background\s*:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(btnRestM && btnHoverM, 'expected .btn-primary rest and hover backgrounds');
  for (const [state, btnHex] of [['rest', btnRestM[1]], ['hover', btnHoverM[1]]]) {
    const cr = contrast(parseHex(pkFgM[1]), parseHex(pkBgHex[1]));
    const crBtnBorder = contrast(parseHex(pkFgM[1]), parseHex(btnHex));
    assert.ok(cr >= 4.5, `.play-key contrast on its backing (${state}) is ${cr.toFixed(2)} (< 4.5)`);
    assert.ok(crBtnBorder >= 3.0, `.play-key ink vs .btn-primary ${state} is ${crBtnBorder.toFixed(2)}`);
  }

  // .search-key (kbd inside .search-field on --c-bg, composited over a bright white 3D backdrop)
  const brightScene = [255, 255, 255];
  const searchFieldBgM = uiCss.match(/\.unr-ui\s+\.search-field\s*\{[^}]*background\s*:\s*([^;]+)/);
  const kbdBgM = uiCss.match(/\.unr-ui\s+kbd\s*\{[^}]*background\s*:\s*(rgba\([^)]+\))/);
  const searchKeyBlock = uiCss.match(/\.unr-ui\s+\.search-key\s*\{([^}]*)\}/);
  assert.ok(searchFieldBgM && kbdBgM && searchKeyBlock, 'expected .search-field, .unr-ui kbd, and .search-key rules');
  const resolveSurfRgba = (expr) => {
    const t = expr.trim();
    if (t === 'var(--c-bg)' || t === 'var(--panel-bg)') return [bg.r, bg.g, bg.b, bg.a];
    if (t === 'var(--panel-bg-hi)') return [bgHi.r, bgHi.g, bgHi.b, bgHi.a];
    const lit = parseRgbaLit(t);
    assert.ok(lit, `expected rgba/var surface, got ${t}`);
    return lit;
  };
  const searchFieldSurf = compositeOver(resolveSurfRgba(searchFieldBgM[1]), brightScene);
  const skOpM = searchKeyBlock[1].match(/opacity\s*:\s*([0-9.]+)/);
  const skColM = searchKeyBlock[1].match(/color\s*:\s*(#[0-9a-fA-F]{6}|var\(--c-dim\))/);
  assert.ok(skOpM && skColM, '.search-key must specify opacity and color');
  const skOp = Number(skOpM[1]);
  const skFgRgb = skColM[1] === 'var(--c-dim)' ? parseHex(uiCss.match(/--c-dim\s*:\s*(#[0-9a-fA-F]{6})/)[1]) : parseHex(skColM[1]);
  const kbdSurf = compositeOver(parseRgbaLit(kbdBgM[1]), searchFieldSurf);
  const skFgComp = compositeOver([...skFgRgb, skOp], kbdSurf);
  const skCr = contrast(skFgComp, kbdSurf);
  assert.ok(skCr >= 4.5, `.search-key composited contrast over bright scene is ${skCr.toFixed(2)} (< 4.5)`);

  // .wheel-key (kbd inside .wheel-item inside .wheel-card, composited over a bright white 3D backdrop)
  const wheelCardBgM = socialCss.match(/\.unr-ui\s+\.wheel-card\s*\{[^}]*background\s*:\s*([^;]+)/);
  const wheelKeyBlock = socialCss.match(/\.unr-ui\s+\.wheel-key\s*\{([^}]*)\}/);
  const wheelItemBgM = socialCss.match(/\.unr-ui\s+\.wheel-item\s*\{[^}]*background\s*:\s*(rgba\([^)]+\))/);
  const wheelHoverBgM = socialCss.match(/\.unr-ui\s+\.wheel-item:hover[^{]*\{[^}]*background\s*:\s*(rgba\([^)]+\))/);
  assert.ok(wheelCardBgM && wheelKeyBlock && wheelItemBgM && wheelHoverBgM, 'expected .wheel-card, .wheel-key, and .wheel-item rest/hover backgrounds');
  const wheelCardSurf = compositeOver(resolveSurfRgba(wheelCardBgM[1]), brightScene);
  const wkOpM = wheelKeyBlock[1].match(/opacity\s*:\s*([0-9.]+)/);
  const wkFgM = wheelKeyBlock[1].match(/color\s*:\s*(#[0-9a-fA-F]{6})/);
  const wkBgRgba = parseRgbaLit(wheelKeyBlock[1]);
  assert.ok(wkOpM && wkFgM && wkBgRgba, '.wheel-key must specify opacity, hex color, and rgba background');
  const wkOp = Number(wkOpM[1]);
  const wkFgRgb = parseHex(wkFgM[1]);
  for (const [state, itemRgba] of [['rest', parseRgbaLit(wheelItemBgM[1])], ['hover', parseRgbaLit(wheelHoverBgM[1])]]) {
    const itemSurf = compositeOver(itemRgba, wheelCardSurf);
    const keySurf = compositeOver(wkBgRgba, itemSurf);
    const fgComp = compositeOver([...wkFgRgb, wkOp], keySurf);
    const cr = contrast(fgComp, keySurf);
    assert.ok(cr >= 4.5, `.wheel-key (${state}) composited contrast over bright scene is ${cr.toFixed(2)} (< 4.5)`);
  }

  // 3. Centered windows must fit within the top/bottom safe corridor above .hud-hint and scroll internally
  assert.match(mmoCss, /\.mmo-win\s*\{[^}]*top:\s*calc\(\(100%\s*\+\s*var\(--mmo-win-top\)\s*-\s*var\(--mmo-win-bottom\)\)\s*\/\s*2\)/);
  assert.match(mmoCss, /\.mmo-win\s*\{[^}]*max-height:\s*calc\(100%\s*-\s*var\(--mmo-win-top\)\s*-\s*var\(--mmo-win-bottom\)\)/);
  assert.match(mmoCss, /\.mmo-win-body\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/);
  assert.doesNotMatch(mmoCss, /\.mmo-win\[data-win="system"\]\s*\{\s*max-height:\s*min\(86vh/);
  // Desktop market & confirm windows + portrait phone confirm windows obey the safe corridor without touching src/econ/
  assert.match(mmoCss, /\.unr-ui:not\(\.compact\)\s+\.mmo-on\s+\.mmo-win\.econ-mkt,\s*\.unr-ui:not\(\.compact\)\s+\.mmo-on\s+\.mmo-win\.econ-confirm\s*\{[^}]*max-height:\s*calc\(100%\s*-\s*var\(--mmo-win-top\)\s*-\s*var\(--mmo-win-bottom\)\)/);
  assert.match(mmoCss, /@media\s*\(orientation:\s*portrait\),\s*\(min-height:\s*521px\)\s*\{\s*\.unr-ui\.compact\s+\.mmo-on\s+\.mmo-win\.econ-confirm\s*\{[^}]*top:\s*calc\(\(100%\s*\+\s*var\(--mmo-win-top\)\s*-\s*var\(--mmo-win-bottom\)\)\s*\/\s*2\)/);
  // Inventory window keeps overflow: visible so item tooltips (.econ-tip) aren't clipped at the left edge
  assert.match(mmoCss, /\.mmo-win\.econ-inv\s*\{\s*overflow:\s*visible;\s*\}/);
  // Landscape phones must reserve >= 64 px top clearance for .calm-clock (bottom 56 px) and not override system window max-height
  const landTop = mmoCss.match(/@media\s*\(max-height:\s*520px\)\s*and\s*\(orientation:\s*landscape\)\s*\{[\s\S]*?--mmo-win-top:\s*calc\(var\(--sat,\s*0px\)\s*\+\s*(\d+)px\)/);
  assert.ok(landTop && Number(landTop[1]) >= 64, `landscape --mmo-win-top must clear clock (>= 64 px), got ${landTop?.[1]}`);
  const landSys = mmoCss.match(/@media\s*\(max-height:\s*520px\)\s*and\s*\(orientation:\s*landscape\)\s*\{[\s\S]*?\.compact\s+\.mmo-esc-on\s+\.mmo-win\[data-win="system"\]\s*\{([^}]*)\}/);
  assert.ok(landSys && !/max-height\s*:/.test(landSys[1]), 'landscape system window must inherit corridor max-height instead of overriding it');
});

test('installMmo: ignores stored theme="a" silently, never applies .mmo-theme-a/.mmo-theme-b, and omits theme picker from Options', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevAddEvent = globalThis.addEventListener;
  const prevRemEvent = globalThis.removeEventListener;
  const prevInnerW = globalThis.innerWidth;
  const prevInnerH = globalThis.innerHeight;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevMO = globalThis.MutationObserver;
  const prevMatchMedia = globalThis.matchMedia;

  const store = new Map([['unr.mmo.prefs.v1', JSON.stringify({ theme: 'a', sound: false })]]);
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const doc = makeFakeDom();
  const winListeners = new Map();
  const addWin = (t, fn) => { if (!winListeners.has(t)) winListeners.set(t, new Set()); winListeners.get(t).add(fn); };
  const remWin = (t, fn) => { winListeners.get(t)?.delete(fn); };

  globalThis.document = doc;
  globalThis.localStorage = storage;
  globalThis.addEventListener = addWin;
  globalThis.removeEventListener = remWin;
  globalThis.innerWidth = 1440;
  globalThis.innerHeight = 900;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.window = { addEventListener: addWin, removeEventListener: remWin, innerWidth: 1440, innerHeight: 900, matchMedia: globalThis.matchMedia };

  let mmo = null;
  try {
    const { installMmo } = await import('./index.js');
    const root = doc.createElement('div');
    root.className = 'unr-ui';
    const hudEl = doc.createElement('div');
    hudEl.className = 'hud mmo-theme-a'; // even if a stale class somehow existed, attach() cleans it
    const tools = doc.createElement('div');
    tools.className = 'hud-tools';
    hudEl.append(tools);
    root.append(hudEl);
    doc.body.append(root);

    const hud = {
      el: hudEl,
      isVisible: false,
      closeAll() {},
      update() {},
      openMap() {},
      openBanner() {},
    };
    const events = new EventTarget();
    const engine = {
      events,
      net: null,
      progress: { level: 3, xp: 40, xpToNext: 120, next: 120, found: new Set(), discovered: new Set(), places: [], on() {} },
      world: { places: [], buildings: [] },
      player: { x: 0, y: 0, z: 0, heading: 0, mode: 'walk' },
      npcs: { talkables: () => [] },
      quality: 'high',
      settings: { clickToMove: true, classicCamera: false, targetSelect: true },
      renderer: { domElement: doc.createElement('canvas') },
      camera: null,
      playing: true,
      step() {},
    };
    const api = {
      progress: engine.progress,
      places: [],
      setSetting() {},
    };
    const ui = {
      hud,
      update() {},
      showToast() {},
    };

    mmo = installMmo(engine, api, ui);
    assert.ok(mmo, 'installMmo returns handle');

    // Old stored theme: 'a' is silently ignored and never exposed on prefs
    assert.equal('theme' in mmo._.prefs, false, 'prefs must not have a theme property');
    assert.equal(mmo._.prefs.sound, false, 'legacy sound:false preserved while theme:"a" ignored');

    // Old stored theme: 'a' must never produce .mmo-theme-a or .mmo-theme-b on HUD or descendants
    assert.equal(hudEl.classList.contains('mmo-theme-a'), false, 'hud.el must not have .mmo-theme-a');
    assert.equal(hudEl.classList.contains('mmo-theme-b'), false, 'hud.el must not have .mmo-theme-b');
    assert.equal(doc.querySelector('.mmo-theme-a'), null, 'no .mmo-theme-a anywhere in DOM');
    assert.equal(doc.querySelector('.mmo-theme-b'), null, 'no .mmo-theme-b anywhere in DOM');

    // Open System -> Options and verify no Interface / Ornate / Calm theme selector exists
    mmo._.openSystem();
    const sysBtns = [...doc.querySelectorAll('.mmo-sysbtn')];
    const optBtn = sysBtns.find((b) => /Options/i.test(b.textContent));
    assert.ok(optBtn, 'System menu has Options button');
    optBtn.click();

    const optWin = doc.querySelector('[data-win="options"]');
    assert.ok(optWin, 'Options window opens');
    const optText = optWin.textContent;
    assert.doesNotMatch(optText, /Ornate|Carved|Calm \(glass\)|Interface/i, `Options must not mention removed themes: ${optText}`);
    assert.match(optText, /Sound/i);
    assert.match(optText, /Graphics quality/i);

    // Preserved sound: false from legacy prefs, and toggling writes prefs WITHOUT any theme key
    const soundCheck = optWin.querySelector('input[type="checkbox"]');
    assert.ok(soundCheck, 'Sound checkbox rendered');
    assert.equal(soundCheck.checked, false, 'legacy sound:false preserved while theme:"a" ignored');
    soundCheck.checked = true;
    soundCheck.dispatchEvent({ type: 'change' });
    const saved = JSON.parse(storage.getItem('unr.mmo.prefs.v1'));
    assert.deepEqual(saved, { sound: true }, 're-saved prefs must contain only sound, never theme');
  } finally {
    try { mmo?.dispose?.(); } catch { /* ignore */ }
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.localStorage = prevStorage;
    globalThis.addEventListener = prevAddEvent;
    globalThis.removeEventListener = prevRemEvent;
    globalThis.innerWidth = prevInnerW;
    globalThis.innerHeight = prevInnerH;
    globalThis.requestAnimationFrame = prevRAF;
    globalThis.cancelAnimationFrame = prevCAF;
    globalThis.MutationObserver = prevMO;
    globalThis.matchMedia = prevMatchMedia;
  }
});
