// A tiny CSS reader for the ECON layout tests: rules with their @media, a cascade for one property on the fake DOM
// (descendant and `+` combinators, class / tag / attribute compounds), and a calc() evaluator. Not part of any build.

/** Rules (selector -> body) of a stylesheet, flat, with the @media they sit in; @keyframes / @property skipped. */
export function cssRules(css, inMedia = null) {
  const out = [];
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const sel = src.slice(i, open).trim();
    if (sel.startsWith('@')) {
      let depth = 1, j = open + 1;
      while (depth && j < src.length) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
      if (sel.startsWith('@media')) out.push(...cssRules(src.slice(open + 1, j - 1), sel));
      i = j;
      continue;
    }
    const close = src.indexOf('}', open);
    out.push({ media: inMedia, sel, body: src.slice(open + 1, close) });
    i = close + 1;
  }
  return out;
}

/** The value of `prop` in a rule body, or null. */
export function decl(body, prop) {
  const m = new RegExp(`(?:^|;)\\s*${prop.replace(/[-]/g, '\\-')}\\s*:\\s*([^;]+)`).exec(body);
  return m ? m[1].trim() : null;
}

function compound(s) {
  const c = { tag: null, classes: [], attrs: [] };
  const re = /(^[a-zA-Z][\w-]*)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g;
  let m;
  while ((m = re.exec(s))) {
    if (m[1]) c.tag = m[1].toUpperCase();
    else if (m[2]) c.classes.push(m[2]);
    else if (m[3]) c.attrs.push([m[3], m[4]]);
  }
  return c;
}
function hit(el, c) {
  if (!el || !el.tagName || el.tagName === '#TEXT') return false;
  if (c.tag && el.tagName !== c.tag) return false;
  if (!c.classes.every((k) => el.classList.contains(k))) return false;
  return c.attrs.every(([k, v]) => { const g = el.getAttribute(k); return g != null && (v === undefined || g === v); });
}
const prevSibling = (el) => { const kids = el.parentNode?.children || []; const i = kids.indexOf(el); return i > 0 ? kids[i - 1] : null; };

/** Does one selector (no commas; descendant and `+` only) match el? */
function matchOne(el, sel) {
  const toks = sel.replace(/\s*\+\s*/g, ' + ').trim().split(/\s+/);
  const parts = []; // [{ c, comb }] right to left; comb = how it joins the part on its left
  for (let i = toks.length - 1; i >= 0; i--) {
    if (toks[i] === '+') continue;
    parts.push({ c: compound(toks[i]), comb: toks[i - 1] === '+' ? '+' : ' ' });
  }
  const walk = (node, k) => {
    if (!hit(node, parts[k].c)) return false;
    if (k === parts.length - 1) return true;
    if (parts[k].comb === '+') return walk(prevSibling(node), k + 1);
    for (let a = node.parentNode; a; a = a.parentNode) if (walk(a, k + 1)) return true;
    return false;
  };
  return walk(el, 0);
}
const specificity = (sel) => { const c = (sel.match(/[.[]/g) || []).length; const t = (sel.match(/(^|[\s+])[a-zA-Z]/g) || []).length; return c * 100 + t; };

/**
 * The cascaded value of `prop` for el from `rules` (in source order), ignoring @media rules unless `media(sel)` says
 * they apply and skipping selectors with pseudo-classes. null when nothing sets it.
 */
export function cascade(el, rules, prop, { media = () => false } = {}) {
  let best = null;
  rules.forEach((r, order) => {
    if (r.media && !media(r.media)) return;
    const v = decl(r.body, prop);
    if (v == null) return;
    for (const sel of r.sel.split(',').map((s) => s.trim())) {
      if (sel.includes(':')) continue;
      if (!matchOne(el, sel)) continue;
      const key = [specificity(sel), order];
      if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && key[1] >= best.key[1])) best = { key, v };
    }
  });
  return best ? best.v : null;
}

/** Evaluate a CSS length (calc / min / max / var / px / vw / vh) to px. vars: { '--name': '12px' | 'calc(...)' }. */
export function evalLength(expr, { vars = {}, vw, vh }) {
  let s = String(expr);
  for (let guard = 0; guard < 20 && /var\(/.test(s); guard++) {
    s = s.replace(/var\((--[\w-]+)(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_, name, fb) => `(${vars[name] ?? fb ?? '0px'})`);
  }
  s = s.replace(/calc\(/g, '(').replace(/min\(/g, 'Math.min(').replace(/max\(/g, 'Math.max(')
    .replace(/(-?[\d.]+)vw/g, (_, n) => `(${n}*${vw}/100)`).replace(/(-?[\d.]+)vh/g, (_, n) => `(${n}*${vh}/100)`)
    .replace(/(-?[\d.]+)px/g, '$1');
  if (!/^[\d\s.+\-*/(),]*$/.test(s.replace(/Math\.(min|max)/g, ''))) throw new Error('cannot evaluate ' + expr + ' -> ' + s);
  return Function(`return (${s});`)();
}
