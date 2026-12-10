// Shared player display-name constants and shape validation (plain ES module, no Node/DOM dependencies).
// The server (server/core/names.js) is authoritative: it runs these shape checks PLUS blocked-words, real-people,
// homoglyph/confusable impersonation checks, and online uniqueness/suffixing. Never trust client-side checks alone.
import {
  STARTER_NAMES,
  STARTER_NAMES_WOMEN,
  STARTER_NAMES_MEN,
  studentName,
  isStudentPoolName,
  studentNameGender,
} from './student-names.js';

export {
  STARTER_NAMES,
  STARTER_NAMES_WOMEN,
  STARTER_NAMES_MEN,
  studentName,
  isStudentPoolName,
  studentNameGender,
};

export const NAME_MIN = 2;
export const NAME_MAX = 20;
export const NAME_RAW_MAX = 64;

// Scripted campus talkables (src/npc/talkables.js): players cannot impersonate them.
export const NPC_NAMES = Object.freeze([
  'Clara', 'Devon', 'Hector', 'Maya', 'Nadia', 'Sam', 'Jordan', 'Tessa', 'Kenji', 'Marcus',
]);

// Campus NPC role titles and staff/system words that cannot be impersonated.
export const NPC_ROLES = Object.freeze([
  'tour guide', 'geology student', 'groundskeeper', 'peer tutor', 'librarian',
  'barista', 'fitness instructor', 'ticket taker', 'astronomy volunteer', 'coach',
  'campus guide',
]);

// Note: bare 'dev' is intentionally omitted so real names like "Dev Patel" pass; compound forms ('unrdev', 'developer') stay reserved.
export const STAFF_RESERVED_WORDS = Object.freeze([
  'admin', 'administrator', 'mod', 'moderator', 'staff', 'official', 'system', 'server',
  'owner', 'founder', 'developer', 'gamemaster', 'gm', 'support', 'security',
  'helpdesk', 'unr', 'wolfpack', 'alphie', 'vezir', 'bot', 'npc', 'deleted', 'guest',
  'visitor', 'anonymous', 'everyone', 'you',
]);

export const STAFF_SUBSTRINGS = Object.freeze([
  'admin', 'moderator', 'official', 'gamemaster', 'wolfpack', 'alphie', 'unrstaff', 'sysadmin',
  'supermod', 'unrmod', 'headstaff', 'campusstaff', 'staffmember', 'unrdev',
  'campusguide',
]);

// Friendly starter names for Quick start / "Random" button are re-exported from ./student-names.js
// (realistic US college-student "First Last" names, grouped to match the Women / Men person tabs).

// Invisible/zero-width/variation characters stripped before shape checks (mirrors server/chat/text.js).
const INVISIBLE = /[\u115F\u1160\u3164\uFFA0\u2800\u180E\u17B4\u17B5\u034F]/gu;
const VARIATION = /[\uFE00-\uFE0F\u180B-\u180D\u180F\u{E0100}-\u{E01EF}]/gu;

/** Normalize a raw user-typed display name: NFKC -> NFC, strip control/invisible chars, collapse whitespace, trim. */
export function normalizeNameInput(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.length > NAME_RAW_MAX * 2 ? raw.slice(0, NAME_RAW_MAX * 2) : raw;
  s = s.normalize('NFKC').normalize('NFC');
  s = s.replace(/[\t\n\r\v\f\u0085\u2028\u2029]/gu, ' ');
  s = s.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}]/gu, '');
  s = s.replace(INVISIBLE, '');
  s = s.replace(VARIATION, '');
  s = s.replace(/\s+/gu, ' ').trim();
  return s;
}

export function nameCodePointLength(s) {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

// Allowed natural display-name scripts (UTS #39 moderately restrictive):
// Rejects modifier letters (\p{Lm}), IPA/hook/click/small-caps spoofs (ɗ, ɡ, ǀ, ᴀ), and Latin-lookalike scripts (Cherokee, Lisu).
const SAFE_LATIN_RE = /^[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\u1E00-\u1EFF]$/u;
const SCRIPT_CHECKS = [
  ['latin', SAFE_LATIN_RE],
  ['greek', /^\p{Script=Greek}$/u],
  ['cyrillic', /^\p{Script=Cyrillic}$/u],
  ['arabic', /^\p{Script=Arabic}$/u],
  ['hebrew', /^\p{Script=Hebrew}$/u],
  ['devanagari', /^\p{Script=Devanagari}$/u],
  ['thai', /^\p{Script=Thai}$/u],
  ['hangul', /^\p{Script=Hangul}$/u],
  ['han', /^\p{Script=Han}$/u],
  ['hiragana', /^\p{Script=Hiragana}$/u],
  ['katakana', /^\p{Script=Katakana}$/u],
];
const MARK_SCRIPTS = new Set(['arabic', 'hebrew', 'devanagari', 'thai']);
const MODIFIER_LETTER_RE = /^\p{Lm}$/u;
const LETTER_RE = /^\p{L}$/u;
const MARK_RE = /^[\p{Mn}\p{Mc}]$/u;
const DIGIT_RE = /^[0-9]$/;
const SEP_RE = /^[ _'-]$/;

function scriptOfLetter(ch) {
  if (MODIFIER_LETTER_RE.test(ch) || !LETTER_RE.test(ch)) return null;
  for (const [name, re] of SCRIPT_CHECKS) if (re.test(ch)) return name;
  return null;
}

function allowedScriptSet(scripts) {
  if (scripts.size === 0) return false;
  if (scripts.size === 1) return true;
  let allJp = true;
  let allKr = true;
  for (const s of scripts) {
    if (s !== 'han' && s !== 'hiragana' && s !== 'katakana') allJp = false;
    if (s !== 'hangul' && s !== 'han') allKr = false;
  }
  return allJp || allKr;
}

/**
 * Pure shape validation shared by client UX and server gate:
 * - 2..20 code points after normalization
 * - Allowed natural scripts only; no mixed scripts (e.g. Latin+Greek/Cyrillic) and no Cherokee/Lisu/IPA/modifier-letter spoofs
 * - Optional single combining mark (\p{Mn}) after base letters in scripts that require them (Arabic, Hebrew, Devanagari, Thai)
 * - ASCII digits, single spaces, '-', '_', "'"; starts with letter/digit and ends with letter/digit (or allowed combining mark)
 * - At least 2 base letters and no consecutive separators
 */
export function checkNameShape(raw) {
  if (typeof raw !== 'string') return { ok: false, code: 'invalid' };
  if (raw.length > NAME_RAW_MAX) return { ok: false, code: 'too_long' };
  const name = normalizeNameInput(raw);
  const chars = [...name];
  if (chars.length < NAME_MIN) return { ok: false, code: 'too_short' };
  if (chars.length > NAME_MAX) return { ok: false, code: 'too_long' };

  const scripts = new Set();
  let letterCount = 0;
  let prevKind = 'start'; // 'start' | 'letter' | 'mark' | 'digit' | 'sep'
  let prevScript = null;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (DIGIT_RE.test(ch)) {
      prevKind = 'digit';
      prevScript = null;
      continue;
    }
    if (SEP_RE.test(ch)) {
      if (i === 0 || i === chars.length - 1 || prevKind === 'sep') return { ok: false, code: 'chars' };
      prevKind = 'sep';
      prevScript = null;
      continue;
    }
    if (MARK_RE.test(ch)) {
      if (prevKind !== 'letter' || !prevScript || !MARK_SCRIPTS.has(prevScript)) return { ok: false, code: 'chars' };
      prevKind = 'mark';
      continue;
    }
    const sc = scriptOfLetter(ch);
    if (!sc) return { ok: false, code: 'chars' };
    scripts.add(sc);
    letterCount++;
    prevKind = 'letter';
    prevScript = sc;
  }

  if (letterCount < 2) return { ok: false, code: 'letters' };
  if (!allowedScriptSet(scripts)) return { ok: false, code: 'chars' };
  return { ok: true, name };
}

/** Pick a starter student name for Quick start or the dice button, optionally matched to body gender ('f' | 'm'). */
export function starterName(rand = Math.random, gender = null) {
  const pool = gender === 'f' ? STARTER_NAMES_WOMEN
    : gender === 'm' ? STARTER_NAMES_MEN
    : STARTER_NAMES;
  const r = Number(rand());
  const idx = Number.isFinite(r) ? Math.min(pool.length - 1, Math.max(0, Math.floor(r * pool.length))) : 0;
  return pool[idx];
}

/** Short plain-English explanation for a name validation / server rejection code. */
export function clientNameHint(code) {
  switch (code) {
    case 'too_short': return `Use at least ${NAME_MIN} characters.`;
    case 'too_long': return `Keep names under ${NAME_MAX} characters.`;
    case 'chars': return "Use letters from one alphabet, numbers, spaces, '-', '_' or apostrophes.";
    case 'letters': return 'Include at least two letters.';
    case 'blocked': return 'That name is not allowed.';
    case 'reserved': return 'That name is reserved for campus staff or system use.';
    case 'npc': return 'That name belongs to a campus character.';
    case 'bot': return 'Choose your own name rather than a guest tag.';
    case 'rate': return 'Wait a moment before changing your name again.';
    case 'disabled': return 'Custom names are not enabled on this server.';
    default: return 'Choose a different name.';
  }
}
