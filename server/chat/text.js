// Text hygiene for free-text chat: Unicode normalisation, link and phone stripping, word filter.
// Pure functions, no I/O except loading the list file once (loadFilter).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHAT_MAX_LEN } from '../../shared/protocol.js';

export const DEFAULT_LIST = fileURLToPath(new URL('../lists/blocked-words.txt', import.meta.url));
export const RAW_MAX = 1000; // code units accepted before normalisation (the frame cap is 4096 bytes anyway)

// Invisible "letters" that are not in Cf but render as nothing (Hangul fillers, braille blank, ...).
const INVISIBLE = /[\u115F\u1160\u3164\uFFA0\u2800\u180E\u17B4\u17B5\u034F]/gu;
// Variation selectors (FE00-FE0F, E0100-E01EF, Mongolian 180B-180D/180F) are combining marks that render as
// nothing; left in, they split "x.c\uFE00om" or "7\uFE007\uFE00..." so the link and phone patterns miss them.
const VARIATION = /[\uFE00-\uFE0F\u180B-\u180D\u180F\u{E0100}-\u{E01EF}]/gu;

/**
 * Normalise user text: NFKC, control and format characters removed (zero-width, bidi overrides, tags),
 * line breaks and tabs become spaces, at most 2 combining marks per base character ("zalgo"), whitespace
 * collapsed, trimmed. Returns a string (possibly empty). Never throws.
 */
export function normalizeText(input) {
  if (typeof input !== 'string') return '';
  let s = input.length > RAW_MAX * 2 ? input.slice(0, RAW_MAX * 2) : input;
  s = s.normalize('NFKC');
  s = s.replace(/[\t\n\r\v\f\u0085\u2028\u2029]/gu, ' ');
  s = s.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}]/gu, '');
  s = s.replace(INVISIBLE, '');
  s = s.replace(VARIATION, '');
  s = s.replace(/(\p{M}{2})\p{M}+/gu, '$1');
  s = s.replace(/^\p{M}+/u, '');
  s = s.replace(/\s+/gu, ' ').trim();
  return s;
}

export function codePointLength(s) { let n = 0; for (const _ of s) n++; return n; }

// ---- links, e-mail addresses, phone numbers ----
const TLDS = 'com|net|org|edu|gov|mil|int|io|gg|co|me|tv|app|dev|xyz|info|biz|ly|us|uk|ca|de|fr|ru|cn|jp|in|br|au|nl|it|es|se|no|pl|ch|eu|tk|ml|ga|cf|gq|cc|ws|to|link|site|online|club|live|store|shop|top|fun|chat|social|lol|fm|am|sh|ai|so|vip|win|bio|page|tech|pro|one|cloud|art|zip|mov|onion';
const DOT = String.raw`(?:[.。｡]|\s+[.。｡]\s*)`; // "a.com", "a . com", ideographic full stops; not "lake. Me"
const URL_RE = new RegExp(
  [
    String.raw`\b[a-z][a-z0-9+.-]{1,15}\s*:\s*\/\/\S*`, // scheme://...
    String.raw`\bwww${DOT}\S+`,
    String.raw`[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+`, // e-mail address
    String.raw`\b[\p{L}\p{N}-]+(?:${DOT}[\p{L}\p{N}-]+)*${DOT}(?:${TLDS})\b(?:\/\S*)?`, // name.tld, "x.com", "name . com"
    String.raw`\b[\p{L}\p{N}-]+\s*[(\[]?\s*dot\s*[)\]]?\s*(?:${TLDS})\b(?:\/\S*)?`, // "name dot com"
    String.raw`\b(?:discord|snap(?:chat)?|insta(?:gram)?|telegram|whatsapp|kik)\s*[:\/]\s*\S+`,
  ].join('|'),
  'giu',
);
// 7+ digits with common separators in between = a phone number (or another contact handle).
const PHONE_RE = /(?:\+\s*)?(?:\d[\s().\-]{0,3}){6,}\d/gu;

export const LINK_MARK = '[link removed]';
export const PHONE_MARK = '[number removed]';

export function stripLinks(s) {
  // match on a copy where look-alike letters are folded to ASCII one-for-one ("dоt" with a Cyrillic о), then cut the
  // same ranges out of the original text
  const folded = foldForLinks(s);
  const ranges = [];
  URL_RE.lastIndex = 0;
  for (const m of folded.matchAll(URL_RE)) ranges.push([m.index, m.index + m[0].length]);
  if (!ranges.length) return { text: s, hit: false };
  let out = '', at = 0;
  for (const [a, b] of ranges) { out += s.slice(at, a) + LINK_MARK; at = b; }
  return { text: out + s.slice(at), hit: true };
}
function foldForLinks(s) {
  let out = '';
  for (const ch of s) {
    const c = CONFUSABLE[ch];
    out += c && c.length === 1 && ch.length === 1 ? c : ch; // keep UTF-16 length identical
  }
  return out;
}
export function stripPhones(s) {
  let hit = false;
  const out = s.replace(PHONE_RE, () => { hit = true; return PHONE_MARK; });
  return { text: out, hit };
}

// ---- word filter ----
// Look-alike letters (homoglyphs) that NFKC does not fold. Map to ASCII.
const CONFUSABLE = {
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'з': '3', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't',
  'у': 'y', 'х': 'x', 'ѕ': 's', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ԁ': 'd', 'ӏ': 'l', 'ɡ': 'g', 'ԛ': 'q', 'ԝ': 'w', 'ү': 'y',
  'ս': 'u', 'օ': 'o', 'ց': 'g', 'հ': 'h', 'ո': 'n',
  'α': 'a', 'β': 'b', 'γ': 'y', 'δ': 'd', 'ε': 'e', 'η': 'n', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't',
  'υ': 'u', 'χ': 'x', 'ω': 'w', 'ς': 's', 'σ': 'o', 'μ': 'u', 'λ': 'a',
  'ı': 'i', 'ł': 'l', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'þ': 'p', 'ŋ': 'n', 'ɑ': 'a',
  'ɩ': 'i', 'ʀ': 'r', 'ʏ': 'y', 'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ɢ': 'g', 'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j',
  'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p', 'ꞯ': 'q', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w',
  'ᴢ': 'z',
};
const LEET_I = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g', '@': 'a', '$': 's', '!': 'i', '|': 'i', '+': 't', '€': 'e', '£': 'l', '¡': 'i' };
const LEET_L = { ...LEET_I, '1': 'l', '|': 'l', '!': 'l' };

/** Fold one token to a-z only. variant 'i' or 'l' decides how 1 | ! are read. */
export function skeleton(token, variant = 'i') {
  const leet = variant === 'l' ? LEET_L : LEET_I;
  let out = '';
  const base = token.toLowerCase().normalize('NFKD');
  for (const ch of base) {
    if (/\p{M}/u.test(ch)) continue;
    let c = CONFUSABLE[ch] ?? ch;
    if (c.length === 1 && leet[c] !== undefined) c = leet[c];
    else if (c === '3') c = 'e';
    for (const x of c) if (x >= 'a' && x <= 'z') out += x;
  }
  return out;
}

/**
 * Each letter may repeat: "boobs" -> b+o{2,}b+s+ (matches "booobs", not "bobs"). Runs of the same letter are
 * collapsed into one quantifier, so consecutive groups never match the same character: the pattern is
 * unambiguous and a backtracking engine stays linear on it (no "o+o+" ReDoS).
 */
export function termPattern(term) {
  let out = '';
  for (let i = 0; i < term.length;) {
    let j = i; while (j < term.length && term[j] === term[i]) j++;
    out += j - i === 1 ? `${term[i]}+` : `${term[i]}{${j - i},}`;
    i = j;
  }
  return out;
}

// Inflections for whole-word entries. Each is one optional group (never a repeated alternation: the old
// "(?:s|z|ed|er|ers|ing)*" let "ers" match as "er"+"s", 2^k ways for k copies -> catastrophic backtracking).
const SHORT_SUFFIX = 's*';
const LONG_SUFFIX = '(?:s|z|ed|ers?|ings?)?';
/** term + suffix; a term already ending in s+ takes no extra s* (s+s* would be ambiguous again). */
function wholePattern(term, suffix) {
  const p = termPattern(term);
  if (suffix === SHORT_SUFFIX) return term.endsWith('s') ? p : p + suffix;
  return p + suffix;
}

/** Parse the list file into matchers. */
export function compileList(textOrLines) {
  const lines = Array.isArray(textOrLines) ? textOrLines : String(textOrLines).split(/\r?\n/);
  const shortWhole = [], longWhole = [], contains = [], phrases = [];
  for (let raw of lines) {
    const line = raw.replace(/#.*/, '').trim().toLowerCase();
    if (!line) continue;
    if (/\s/.test(line)) {
      const words = line.split(/\s+/).map((w) => skeleton(w)).filter(Boolean);
      if (words.length) phrases.push(words.map((w) => new RegExp(`^${wholePattern(w, SHORT_SUFFIX)}$`)));
      continue;
    }
    if (line.endsWith('*')) { const w = skeleton(line.slice(0, -1)); if (w) contains.push(termPattern(w)); continue; }
    const w = skeleton(line);
    if (!w) continue;
    (w.length >= 5 ? longWhole : shortWhole).push(wholePattern(w, w.length >= 5 ? LONG_SUFFIX : SHORT_SUFFIX));
  }
  const alt = (a) => a.join('|');
  return {
    whole: shortWhole.length + longWhole.length ? new RegExp(`^(?:${alt([...shortWhole, ...longWhole])})$`) : /(?!)/,
    contains: contains.length ? new RegExp(alt(contains)) : /(?!)/,
    containsG: contains.length ? new RegExp(alt(contains), 'g') : /(?!)/g,
    phrases,
    size: shortWhole.length + longWhole.length + contains.length + phrases.length,
  };
}

let cached = null;
export function loadFilter(path = DEFAULT_LIST) {
  if (cached && cached.path === path) return cached.m;
  const m = compileList(readFileSync(path, 'utf8'));
  cached = { path, m };
  return m;
}

function tokenHit(m, sk) { return sk.length > 0 && (m.whole.test(sk) || m.contains.test(sk)); }

/**
 * Mask filtered words with '*' (same number of code points). Returns {text, hits}.
 * Tokens are split on whitespace; each token is checked under both leet readings, runs of single letters
 * ("f u c k") and adjacent pairs ("ni gger") are joined and checked, phrases are matched on token sequences.
 */
export function filterWords(text, m = loadFilter()) {
  const parts = text.split(/(\s+)/u); // keeps separators at odd indexes
  const idx = []; // indexes of tokens in parts
  for (let i = 0; i < parts.length; i += 2) if (parts[i]) idx.push(i);
  if (!idx.length) return { text, hits: 0 };
  const sk = { i: idx.map((p) => skeleton(parts[p], 'i')), l: idx.map((p) => skeleton(parts[p], 'l')) };
  const mask = new Set();
  for (const v of ['i', 'l']) {
    const s = sk[v];
    for (let k = 0; k < idx.length; k++) if (tokenHit(m, s[k])) mask.add(k);
    // adjacent pairs joined: "ni gger", "kill yourself" is a phrase (below)
    for (let k = 0; k + 1 < idx.length; k++) {
      if (!s[k] || !s[k + 1] || tokenHit(m, s[k]) || tokenHit(m, s[k + 1])) continue;
      const j = s[k] + s[k + 1];
      if (m.whole.test(j) || spans(m.containsG, j, s[k].length)) { mask.add(k); mask.add(k + 1); }
    }
    // runs of single characters: "f u c k", "n.i.g" already one token
    for (let k = 0; k < idx.length;) {
      if (s[k].length !== 1) { k++; continue; }
      let e = k; let joined = '';
      while (e < idx.length && s[e].length === 1) joined += s[e++];
      if (e - k >= 3 && (m.whole.test(joined) || m.contains.test(joined) || hasWholeInside(m, joined))) for (let q = k; q < e; q++) mask.add(q);
      k = e;
    }
    // phrases
    for (const ph of m.phrases) {
      const toks = s.map((x, k) => ({ x, k })).filter((o) => o.x.length > 0);
      for (let a = 0; a + ph.length <= toks.length; a++) {
        let ok = true;
        for (let b = 0; b < ph.length; b++) if (!ph[b].test(toks[a + b].x)) { ok = false; break; }
        if (ok) for (let b = 0; b < ph.length; b++) mask.add(toks[a + b].k);
      }
    }
  }
  if (!mask.size) return { text, hits: 0 };
  for (const k of mask) parts[idx[k]] = '*'.repeat(codePointLength(parts[idx[k]]));
  return { text: parts.join(''), hits: mask.size };
}

function spans(reG, j, cut) {
  reG.lastIndex = 0;
  for (let r; (r = reG.exec(j));) { if (r.index < cut && r.index + r[0].length > cut) return true; if (!r[0].length) reG.lastIndex++; }
  return false;
}

function hasWholeInside(m, joined) {
  // windows of 3..32 letters (no entry is longer; repeats allowed up to that length)
  for (let a = 0; a < joined.length; a++) for (let b = Math.min(joined.length, a + 32); b > a + 2; b--) if (m.whole.test(joined.slice(a, b))) return true;
  return false;
}

/**
 * Full pipeline for a chat line. Returns {ok:true, text, flags} or {ok:false, code}.
 * code: 'invalid' (not a string / too long raw), 'empty', 'too_long'.
 */
export function cleanChatText(input, { filter = loadFilter(), maxLen = CHAT_MAX_LEN } = {}) {
  if (typeof input !== 'string') return { ok: false, code: 'invalid' };
  if (input.length > RAW_MAX) return { ok: false, code: 'too_long' };
  let text = normalizeText(input);
  if (!text) return { ok: false, code: 'empty' };
  if (codePointLength(text) > maxLen) return { ok: false, code: 'too_long' };
  const flags = [];
  const l = stripLinks(text); if (l.hit) { flags.push('link'); text = l.text; }
  const p = stripPhones(text); if (p.hit) { flags.push('phone'); text = p.text; }
  const f = filterWords(text, filter); if (f.hits) { flags.push('filter'); text = f.text; }
  text = text.replace(/\s+/gu, ' ').trim();
  if (!text) return { ok: false, code: 'empty' };
  return { ok: true, text, flags };
}

/** Key used for duplicate detection: skeleton of the whole line. */
export function dupKey(text) {
  return text.split(/\s+/u).map((t) => skeleton(t)).join(' ').trim() || text.toLowerCase();
}

/** Remove terminal control sequences before printing stored text to an admin terminal. */
export function safeForTerminal(s) {
  return String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '?');
}
