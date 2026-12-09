// Guest & simulated student names (shared/student-names.js), server-validated custom display names,
// confusable-folded uniqueness/suffixing (dual I/l keys), and reconnect resume tokens.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { guestName, NAME_ADJECTIVES, NAME_ANIMALS } from '../../shared/protocol.js';
import { isStudentPoolName, allStudentNames } from '../../shared/student-names.js';
import {
  NAME_MAX, NPC_NAMES, NPC_ROLES, STAFF_RESERVED_WORDS, STAFF_SUBSTRINGS,
  checkNameShape, normalizeNameInput,
} from '../../shared/names.js';
import { loadFilter, compileList, filterWords, skeleton, stripLinks, stripPhones } from '../chat/text.js';

export const RESUME_TTL_MS = 10 * 60 * 1000;
const MAX_HELD = 5000;
const REAL_PEOPLE_FILE = fileURLToPath(new URL('../lists/real-people.txt', import.meta.url));
const BLOCKED_WORDS_FILE = fileURLToPath(new URL('../lists/blocked-words.txt', import.meta.url));

// Basic display-name blocklist additions on top of server/lists/blocked-words.txt (which covers slurs, sexual
// content and self-harm for chat without blocking mild profanity). Display names float permanently above every
// avatar, so obvious vulgar/abusive handle terms are blocked here too without touching chat's list.
const NAME_EXTRA_LINES = [
  'fuck*', 'fuk', 'fvck*', 'phuk*', 'phuck*', 'shit*', 'bitch*', 'asshole*', 'cunt*', 'bastard',
  'whore*', 'slut*', 'slvt*', 'nigg*', 'dickhead*', 'motherfuck*', 'bullshit*', 'nazi*', 'hitler*',
];
const NAME_EXTRA_FILTER = compileList(NAME_EXTRA_LINES);

const ADJ = new Set(NAME_ADJECTIVES), ANI = new Set(NAME_ANIMALS);
const ADJ_LOWER = new Set(NAME_ADJECTIVES.map((w) => w.toLowerCase()));
const ANI_LOWER = new Set(NAME_ANIMALS.map((w) => w.toLowerCase()));
const ADJ_IL = new Set(NAME_ADJECTIVES.map((w) => ilCollapse(w.toLowerCase())));
const ANI_IL = new Set(NAME_ANIMALS.map((w) => ilCollapse(w.toLowerCase())));
const ADJ_ANI_JOINED = new Set();
const ADJ_ANI_JOINED_IL = new Set();
for (const a of ADJ_LOWER) {
  for (const b of ANI_LOWER) {
    ADJ_ANI_JOINED.add(a + b);
    ADJ_ANI_JOINED_IL.add(ilCollapse(a + b));
  }
}

// Legacy "<adjective> <animal> <10..99>" format (still accepted for pre-existing accounts; never generated for new ones).
export function isLegacyGuestName(name) {
  if (typeof name !== 'string' || name.length > 40) return false;
  const m = /^([A-Za-z]+) ([A-Za-z]+) ([1-9][0-9])$/.exec(name);
  return !!m && ADJ.has(m[1]) && ANI.has(m[2]);
}

// true for any server-generated student pool name OR a legacy "<adjective> <animal> <10..99>" account name
export function validName(name) {
  return isStudentPoolName(name) || isLegacyGuestName(name);
}

// Uppercase visual homoglyphs MUST be mapped BEFORE .toLowerCase() so Greek Η/Μ/Ν/Ζ/Β/Ρ/Τ/Υ/Χ and Cyrillic
// capitals fold to their visual Latin counterparts rather than lowercase Greek η->n / μ->u / ν->v / ζ.
// Accents are stripped from Greek/Cyrillic/Latin capitals first so pre-NFKD forms like Ή -> Η -> h fold cleanly.
const UPPER_CONFUSABLE = {
  'Α': 'a', 'Β': 'b', 'Ε': 'e', 'Ζ': 'z', 'Η': 'h', 'Ι': 'i', 'Κ': 'k', 'Μ': 'm', 'Ν': 'n', 'Ο': 'o',
  'Ρ': 'p', 'Τ': 't', 'Υ': 'y', 'Χ': 'x', 'Ϳ': 'j',
  'А': 'a', 'В': 'b', 'Е': 'e', 'Ё': 'e', 'З': '3', 'К': 'k', 'М': 'm', 'Н': 'h', 'О': 'o', 'Р': 'p',
  'С': 'c', 'Т': 't', 'У': 'y', 'Х': 'x', 'Ѕ': 's', 'І': 'i', 'Ї': 'i', 'Ј': 'j', 'Ү': 'y',
  'Һ': 'h', 'Ԍ': 'g', 'Ө': 'o', 'Д': 'd', 'И': 'i',
  'Ħ': 'h', 'Ŧ': 't', 'Ł': 'l', 'Ø': 'o', 'Đ': 'd', 'Ð': 'd', 'Þ': 'p', 'Æ': 'ae', 'Œ': 'oe',
  'Ỻ': 'll', 'Ỽ': 'v', 'Ỿ': 'y',
};

// Lowercase look-alike homoglyphs (covering all non-NFKD SAFE_LATIN_RE letters + Cyrillic/Greek look-alikes).
const CONFUSABLE = {
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'з': '3', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't',
  'у': 'y', 'х': 'x', 'ѕ': 's', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ԁ': 'd', 'ӏ': 'l', 'ɡ': 'g', 'ԛ': 'q', 'ԝ': 'w', 'ү': 'y',
  'һ': 'h', 'ԍ': 'g', 'ө': 'o', 'д': 'd', 'и': 'i',
  'ս': 'u', 'օ': 'o', 'ց': 'g', 'հ': 'h', 'ո': 'n',
  'α': 'a', 'β': 'b', 'γ': 'y', 'δ': 'd', 'ε': 'e', 'η': 'n', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't',
  'υ': 'u', 'χ': 'x', 'ω': 'w', 'ς': 's', 'σ': 'o', 'μ': 'u', 'λ': 'a', 'ϳ': 'j',
  'ı': 'i', 'ł': 'l', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'þ': 'p', 'ŋ': 'n', 'ɑ': 'a',
  'ħ': 'h', 'ĸ': 'k', 'ŧ': 't', 'ẜ': 's', 'ẝ': 's', 'ẟ': 'd', 'ỻ': 'll', 'ỽ': 'v', 'ỿ': 'y',
  'ɗ': 'd', 'ɖ': 'd', 'ɓ': 'b', 'ɠ': 'g', 'ɦ': 'h', 'ƙ': 'k', 'ɱ': 'm', 'ɲ': 'n', 'ɳ': 'n', 'ƥ': 'p', 'ɾ': 'r',
  'ʂ': 's', 'ƭ': 't', 'ʋ': 'v', 'ʐ': 'z', 'ſ': 's',
  'ɩ': 'i', 'ʀ': 'r', 'ʏ': 'y', 'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ɢ': 'g', 'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j',
  'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p', 'ꞯ': 'q', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w',
  'ᴢ': 'z',
};

const STRIP_MARK_BASE_RE = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]$/u;

/**
 * Pure visual homoglyph pre-fold that preserves ASCII case (especially 'I' and 'l') so callers can evaluate
 * BOTH exact case-folded readings AND visual I<->l readings without discarding the original spelling.
 * Strips combining marks on Latin/Greek/Cyrillic before uppercase lookup so accented Greek capitals (e.g. Ή -> h) fold cleanly.
 */
function homoglyphFold(s) {
  const nfkd = String(s || '').normalize('NFKD');
  let out = '';
  let stripFollowingMarks = false;
  for (const ch of nfkd) {
    if (/\p{M}/u.test(ch)) {
      if (stripFollowingMarks) continue;
      out += ch;
      continue;
    }
    stripFollowingMarks = STRIP_MARK_BASE_RE.test(ch);
    if (UPPER_CONFUSABLE[ch]) {
      out += UPPER_CONFUSABLE[ch];
      continue;
    }
    if (CONFUSABLE[ch]) {
      out += CONFUSABLE[ch];
      continue;
    }
    out += ch;
  }
  return out;
}

// Phonetic Cyrillic -> Latin transliteration (used ONLY alongside visual homoglyph folding for staff/blocklist checks
// so Cyrillic spellings like "Админ" / "адмін" / "Модератор" cannot impersonate staff).
const CYRILLIC_PHONETIC = {
  'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e', 'ж': 'zh', 'з': 'z',
  'и': 'i', 'і': 'i', 'ї': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o',
  'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'f', 'х': 'h', 'ц': 'c', 'ч': 'ch',
  'ш': 'sh', 'щ': 'sh', 'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
};
function cyrillicPhoneticFold(s) {
  if (!/\p{Script=Cyrillic}/u.test(s)) return null;
  let out = '';
  for (const ch of s.toLowerCase()) out += CYRILLIC_PHONETIC[ch] ?? ch;
  return out;
}
function ilCollapse(s) {
  return String(s || '').replace(/[il]/g, 'i');
}

function stripKeyChars(s) {
  let out = '';
  for (const ch of s) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || /\p{L}/u.test(ch)) out += ch;
  }
  return out;
}

/**
 * Canonical uniqueness key for a display name: homoglyph-folded, diacritics removed on Latin/Greek/Cyrillic,
 * spaces/separators dropped, and uppercase 'I' collapsed with lowercase 'l' so visual look-alikes
 * ("Isla"/"lsla", "Ian"/"lan", "Alex"/"AIex", "Bill"/"BiII", "Hannah"/"Hannaħ") share one key while
 * "Ciara" (lowercase i) stays distinct from "Clara".
 */
export function canonicalNameKey(name) {
  if (typeof name !== 'string') return '';
  const folded = homoglyphFold(normalizeNameInput(name));
  const visual = folded.replace(/I/g, 'l').toLowerCase();
  return stripKeyChars(visual);
}

/**
 * All canonical uniqueness keys a name occupies in `Names` (1 or 2 keys):
 * - visual key (`I` -> `l`): catches "Isla"/"lsla", "Alex"/"AIex", "Bill"/"BiII"
 * - plain case-folded key (`I` -> `i`): catches "Olivia"/"OlivIa", "Liam"/"LIam"
 * "Ciara" (no `I` or `l`) only occupies `['ciara']`, so "Ciara" and "Clara" never collide.
 */
function canonicalNameKeys(name) {
  if (typeof name !== 'string') return [];
  const folded = homoglyphFold(normalizeNameInput(name));
  const visual = stripKeyChars(folded.replace(/I/g, 'l').toLowerCase());
  const plain = stripKeyChars(folded.toLowerCase());
  if (!visual && !plain) return [];
  if (!plain || plain === visual) return [visual];
  if (!visual) return [plain];
  return [visual, plain];
}

/** Letters-only fold (digits stripped, not leet-mapped) from an already-homoglyph-folded lowercase string. */
function alphaOnly(foldedLower) {
  let out = '';
  for (const ch of foldedLower) if (ch >= 'a' && ch <= 'z') out += ch;
  return out;
}

const STAFF_WORDS_SET = new Set(STAFF_RESERVED_WORDS.map((w) => alphaOnly(homoglyphFold(w).toLowerCase())));
const STAFF_WORDS_IL = new Set([...STAFF_WORDS_SET].map(ilCollapse));
const STAFF_SUBSTRINGS_IL = STAFF_SUBSTRINGS.map(ilCollapse);

const NPC_NAMES_SET = new Set(NPC_NAMES.map((w) => alphaOnly(homoglyphFold(w).toLowerCase())));
const NPC_ROLES_SET = new Set(NPC_ROLES.map((w) => alphaOnly(homoglyphFold(w).toLowerCase())));
const NPC_ROLES_IL = new Set([...NPC_ROLES_SET].map(ilCollapse));
const NPC_ROLE_JOINED = NPC_ROLES.map((r) => r.split(/\s+/).map((w) => alphaOnly(homoglyphFold(w).toLowerCase())).filter(Boolean))
  .filter((p) => p.length >= 2)
  .map((p) => p.join(''));
const NPC_ROLE_JOINED_IL = NPC_ROLE_JOINED.map(ilCollapse);

// Pre-compile I/l-collapsed blocklist + squashed multi-word phrases from blocked-words.txt + NAME_EXTRA_LINES.
function buildIlFilter(rawLines) {
  const ilLines = [];
  const phraseExact = [];
  const phraseIl = [];
  for (const raw of rawLines) {
    const line = raw.replace(/#.*/, '').trim().toLowerCase();
    if (!line) continue;
    if (/\s/.test(line)) {
      const words = line.split(/\s+/).map((w) => skeleton(w)).filter(Boolean);
      if (words.length >= 2) {
        const joined = words.join('');
        phraseExact.push(joined);
        phraseIl.push(ilCollapse(joined));
      }
      continue;
    }
    const star = line.endsWith('*');
    const core = star ? line.slice(0, -1) : line;
    const folded = ilCollapse(skeleton(core));
    if (folded) ilLines.push(star ? `${folded}*` : folded);
  }
  return {
    ilFilter: compileList(ilLines),
    phraseExact,
    phraseIl,
  };
}

let cachedExtra = null;
function loadBlockedExtra(file = BLOCKED_WORDS_FILE) {
  if (cachedExtra && cachedExtra.file === file) return cachedExtra.data;
  let fileLines = [];
  try { fileLines = readFileSync(file, 'utf8').split(/\r?\n/); } catch { /* absent: empty */ }
  const data = buildIlFilter([...fileLines, ...NAME_EXTRA_LINES]);
  cachedExtra = { file, data };
  return data;
}

let cachedRealPeople = null;
function loadRealPeople(file = REAL_PEOPLE_FILE) {
  if (cachedRealPeople && cachedRealPeople.file === file) return cachedRealPeople.set;
  const phrases = new Set();
  const phrasesIl = new Set();
  const phraseList = [];
  const phraseListIl = [];
  const singles = new Set();
  const singlesIl = new Set();
  try {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.replace(/#.*/, '').trim();
      if (!line) continue;
      const parts = line.split(/\s+/).map((w) => alphaOnly(homoglyphFold(w).toLowerCase())).filter(Boolean);
      if (!parts.length) continue;
      if (parts.length === 1) {
        singles.add(parts[0]);
        singlesIl.add(ilCollapse(parts[0]));
      } else {
        const joined = parts.join('');
        const joinedIl = ilCollapse(joined);
        phrases.add(joined);
        phrasesIl.add(joinedIl);
        phraseList.push(joined);
        phraseListIl.push(joinedIl);
      }
    }
  } catch { /* list absent: empty sets */ }
  const set = { phrases, phrasesIl, phraseList, phraseListIl, singles, singlesIl };
  cachedRealPeople = { file, set };
  return set;
}

const SPACED_LINK_RE = /(?:^|\s)(?:www\s+\S+|https?\s+\S+|discord\s+gg(?:\s+\S+)?|\S+\s+(?:com|net|org|gg|xyz))(?:\s|$)/iu;

function hitsFilter(str, flt) {
  return !!str && (flt.whole.test(str) || flt.contains.test(str) || NAME_EXTRA_FILTER.whole.test(str) || NAME_EXTRA_FILTER.contains.test(str));
}

function hitsIlFilter(str, ilFlt) {
  const s = ilCollapse(str);
  return !!s && (ilFlt.whole.test(s) || ilFlt.contains.test(s));
}

function hitsSquashedPhrase(str, phraseList) {
  if (!str) return false;
  for (const ph of phraseList) {
    if (ph.length >= 6) {
      if (str.includes(ph)) return true;
    } else if (str === ph) {
      return true;
    }
  }
  return false;
}

function matchesGuestTag(rawTokens, foldedReadings) {
  for (const reading of foldedReadings) {
    const toks = reading.split(/[\s_'-]+/u).filter(Boolean);
    const wordToks = toks.map((t) => (/^\d+$/.test(t) ? t : alphaOnly(t)));
    const skIToks = toks.map((t) => (/^\d+$/.test(t) ? t : skeleton(t, 'i')));
    const skLToks = toks.map((t) => (/^\d+$/.test(t) ? t : skeleton(t, 'l')));
    for (const arr of [wordToks, skIToks, skLToks]) {
      if (arr.length >= 2 && arr.length <= 3) {
        const a = arr[0], b = arr[1];
        const tailOk = arr.length === 2 || /^\d+$/.test(arr[2]) || arr[2] === '';
        if (tailOk && ((ADJ_LOWER.has(a) && ANI_LOWER.has(b)) || (ADJ_IL.has(ilCollapse(a)) && ANI_IL.has(ilCollapse(b))))) {
          return true;
        }
      }
    }
    // Joined compound guest tag (e.g. "BraveOtter12", "SilverFox99")
    const joinedAlpha = alphaOnly(reading);
    if (ADJ_ANI_JOINED.has(joinedAlpha) || ADJ_ANI_JOINED_IL.has(ilCollapse(joinedAlpha))) return true;
    const skI = skeleton(reading, 'i'), skL = skeleton(reading, 'l');
    if (ADJ_ANI_JOINED.has(skI) || ADJ_ANI_JOINED.has(skL)) return true;
  }
  void rawTokens;
  return false;
}

/**
 * Authoritative server-side validation for a player-chosen display name.
 * Checks shape & script policy, links/phones (raw & separator-split & spaced), guest/bot tags (incl. joined/case/leet),
 * blocked words & squashed phrases, staff/system/NPC roles, talkable NPCs, and real-people across BOTH
 * exact homoglyph-folded AND visual I<->l readings (while keeping real names like Ciara, Iris, Ian, Dev Patel passing).
 */
export function validateCustomName(raw, { filter = null, realPeople = null, allowGuestTag = false } = {}) {
  const shape = checkNameShape(raw);
  if (!shape.ok) return shape;
  const name = shape.name;

  // Homoglyph-folded preserving ASCII I/l case, plus exact lowercase, visual I->l, visual l->i, and Cyrillic phonetic readings.
  const homo = homoglyphFold(name);
  const rOrig = homo.toLowerCase();
  const rItoL = homo.replace(/I/g, 'l').toLowerCase();
  const rLtoI = homo.replace(/l/g, 'i').toLowerCase();
  const rCyr = cyrillicPhoneticFold(name);
  const readings = [...new Set([rOrig, rItoL, rLtoI, ...(rCyr ? [rCyr] : [])])];
  const spacedOrig = name.replace(/[_'-]+/gu, ' ');

  if (
    stripLinks(name).hit || stripLinks(spacedOrig).hit || SPACED_LINK_RE.test(spacedOrig) ||
    stripPhones(name).hit || stripPhones(spacedOrig).hit
  ) {
    return { ok: false, code: 'chars' };
  }
  if (!allowGuestTag && isLegacyGuestName(name)) return { ok: false, code: 'bot' };

  const flt = filter || loadFilter();
  const extra = loadBlockedExtra();
  for (const r of readings) {
    const rSpaced = r.replace(/[_'-]+/gu, ' ');
    if (
      filterWords(r, flt).hits > 0 || filterWords(rSpaced, flt).hits > 0 ||
      filterWords(r, NAME_EXTRA_FILTER).hits > 0 || filterWords(rSpaced, NAME_EXTRA_FILTER).hits > 0
    ) {
      return { ok: false, code: 'blocked' };
    }
  }
  // Also run filterWords on the raw original + raw spaced strings for default chat-filter parity
  if (filterWords(name, flt).hits > 0 || filterWords(spacedOrig, flt).hits > 0) {
    return { ok: false, code: 'blocked' };
  }

  const rawTokens = name.split(/[\s_'-]+/u).filter(Boolean);
  if (!allowGuestTag && matchesGuestTag(rawTokens, readings)) return { ok: false, code: 'bot' };

  // Build joined variants and token lists across all readings (exact, I->l, l->i) + leet skeletons
  const joinedSet = new Set();
  const tokenLists = [];
  for (const r of readings) {
    const a = alphaOnly(r);
    const si = skeleton(r, 'i');
    const sl = skeleton(r, 'l');
    if (a) joinedSet.add(a);
    if (si) joinedSet.add(si);
    if (sl) joinedSet.add(sl);
    const parts = r.split(/[\s_'-]+/u).filter(Boolean);
    tokenLists.push(parts.map((t) => alphaOnly(t)).filter(Boolean));
    tokenLists.push(parts.map((t) => skeleton(t, 'i')).filter(Boolean));
    tokenLists.push(parts.map((t) => skeleton(t, 'l')).filter(Boolean));
  }
  const joinedVariants = [...joinedSet];

  // Talkable NPC impersonation: uses exact + visual I->l + visual l->i readings (keeps "Ciara" distinct from "Clara"
  // because lowercase 'i' in "Ciara" is NOT turned into 'l', while "CIara" and "Nadla" and "NadIa" are all caught!).
  for (const sq of joinedVariants) {
    if (NPC_NAMES_SET.has(sq)) return { ok: false, code: 'npc' };
  }
  for (const toks of tokenLists) {
    if (toks.length >= 2) {
      for (let i = 0; i < toks.length; i++) {
        if (!NPC_NAMES_SET.has(toks[i])) continue;
        const rest = toks.filter((_, k) => k !== i).join('');
        const restIl = ilCollapse(rest);
        if (!rest || NPC_ROLES_SET.has(rest) || NPC_ROLES_IL.has(restIl) || STAFF_WORDS_SET.has(rest) || STAFF_WORDS_IL.has(restIl)) {
          return { ok: false, code: 'npc' };
        }
      }
    }
  }

  // Blocklist (exact + I/l-collapsed + squashed multi-word phrases) and staff/role checks on joined forms.
  for (const sq of joinedVariants) {
    const sqIl = ilCollapse(sq);
    if (
      hitsFilter(sq, flt) ||
      hitsIlFilter(sqIl, extra.ilFilter) ||
      hitsSquashedPhrase(sq, extra.phraseExact) ||
      hitsSquashedPhrase(sqIl, extra.phraseIl)
    ) {
      return { ok: false, code: 'blocked' };
    }
    if (STAFF_WORDS_SET.has(sq) || STAFF_WORDS_IL.has(sqIl) || NPC_ROLES_SET.has(sq) || NPC_ROLES_IL.has(sqIl)) {
      return { ok: false, code: 'reserved' };
    }
    if (STAFF_SUBSTRINGS.some((sub) => sq.includes(sub)) || STAFF_SUBSTRINGS_IL.some((sub) => sqIl.includes(sub))) {
      return { ok: false, code: 'reserved' };
    }
    if (NPC_ROLE_JOINED.some((role) => sq.includes(role)) || NPC_ROLE_JOINED_IL.some((role) => sqIl.includes(role))) {
      return { ok: false, code: 'reserved' };
    }
  }

  // Per-token and contiguous multi-token window checks (catches separator-split slurs, phrases, staff & roles).
  for (const toks of tokenLists) {
    for (const t of toks) {
      const tIl = ilCollapse(t);
      if (hitsFilter(t, flt) || hitsIlFilter(tIl, extra.ilFilter)) return { ok: false, code: 'blocked' };
      if (STAFF_WORDS_SET.has(t) || STAFF_WORDS_IL.has(tIl) || NPC_ROLES_SET.has(t) || NPC_ROLES_IL.has(tIl)) {
        return { ok: false, code: 'reserved' };
      }
    }
    for (let i = 0; i < toks.length; i++) {
      let win = toks[i];
      for (let j = i + 1; j < toks.length && j < i + 4; j++) {
        win += toks[j];
        const winIl = ilCollapse(win);
        if (
          hitsFilter(win, flt) ||
          hitsIlFilter(winIl, extra.ilFilter) ||
          hitsSquashedPhrase(win, extra.phraseExact) ||
          hitsSquashedPhrase(winIl, extra.phraseIl)
        ) {
          return { ok: false, code: 'blocked' };
        }
        if (NPC_ROLES_SET.has(win) || NPC_ROLES_IL.has(winIl) || STAFF_WORDS_SET.has(win) || STAFF_WORDS_IL.has(winIl)) {
          return { ok: false, code: 'reserved' };
        }
      }
    }
  }

  // Real people list (university leaders / campus namesake figures), including prefixed/suffixed phrases, leet & I/l forms.
  const rp = realPeople || loadRealPeople();
  for (const sq of joinedVariants) {
    const sqIl = ilCollapse(sq);
    if (rp.phrases.has(sq) || rp.phrasesIl.has(sqIl) || rp.singles.has(sq) || rp.singlesIl.has(sqIl)) {
      return { ok: false, code: 'reserved' };
    }
    if (
      rp.phraseList.some((ph) => ph.length >= 6 && sq.includes(ph)) ||
      rp.phraseListIl.some((ph) => ph.length >= 6 && sqIl.includes(ph))
    ) {
      return { ok: false, code: 'reserved' };
    }
  }
  for (const toks of tokenLists) {
    if (toks.some((t) => rp.singles.has(t) || rp.singlesIl.has(ilCollapse(t)))) return { ok: false, code: 'reserved' };
    for (let i = 0; i < toks.length; i++) {
      let win = toks[i];
      for (let j = i + 1; j < toks.length && j < i + 4; j++) {
        win += toks[j];
        if (rp.phrases.has(win) || rp.phrasesIl.has(ilCollapse(win))) return { ok: false, code: 'reserved' };
      }
    }
  }

  return { ok: true, name };
}

/** True for either a server-generated list name OR a validated custom display name. */
export function isValidDisplayName(name, opts) {
  return validName(name) || validateCustomName(name, opts).ok;
}

function trimCodePoints(s, maxLen) {
  const arr = [...s];
  if (arr.length <= maxLen) return s;
  return arr.slice(0, maxLen).join('').replace(/[ _'-]+$/u, '');
}

const LEGACY_OWNER = '__legacy__';

export class Names {
  constructor({ ttlMs = RESUME_TTL_MS, rand = Math.random } = {}) {
    this.ttl = ttlMs;
    this.rand = rand;
    this.online = new Map();       // exact name -> refcount
    this.canonOnline = new Map();  // canonicalKey -> Map<ownerKey, refcount>
    this.held = new Map();         // exact name -> { token, expires, ownerKey, canons }
    this.canonHeld = new Map();    // canonicalKey -> exact held name
    this.tokens = new Map();       // token -> exact held name
  }

  /** True if `name` is free for `ownerKey` across all its canonical keys (visual I<->l and plain). */
  free(name, now = Date.now(), ownerKey = null) {
    const keys = canonicalNameKeys(name);
    if (!keys.length) return false;
    for (const ck of keys) {
      const owners = this.canonOnline.get(ck);
      if (owners && owners.size > 0) {
        if (ownerKey === null) return false;
        for (const k of owners.keys()) if (k !== ownerKey) return false;
      }
      const heldName = this.canonHeld.get(ck);
      if (heldName) {
        const h = this.held.get(heldName);
        if (h && h.expires > now && (ownerKey === null || h.ownerKey !== ownerKey)) return false;
      }
    }
    return true;
  }

  generate(now = Date.now(), gender = null) {
    const g = gender === 'f' || gender === 'm' ? gender : null;
    for (let i = 0; i < 300; i++) {
      const n = guestName(this.rand, g);
      if (this.free(n, now)) return n;
    }
    for (const n of allStudentNames(g)) {
      if (this.free(n, now)) return n;
    }
    if (g) {
      for (const n of allStudentNames(null)) {
        if (this.free(n, now)) return n;
      }
    }
    return null;
  }

  /**
   * Find a unique display name for `desired` (case/confusable-insensitive).
   * If taken by another online player, bot, or held reconnect, suffixes " 2", " 3", ... while staying <= NAME_MAX
   * and re-validating every suffixed/truncated candidate with validateCustomName so truncation can never expose
   * a blocked slur, staff role, link, phone number, or bot tag.
   * Does not claim the name; caller calls claim(result.name, ownerKey, now) or falls back to generate().
   */
  resolveUnique(desired, now = Date.now(), ownerKey = null) {
    if (this.free(desired, now, ownerKey)) return { name: desired, suffixed: false };
    // At most 3 distinct truncated base lengths (1-, 2-, and 3-digit suffixes).
    // Validate each distinct base once: if a base fails validateCustomName, appending " N" cannot cure it.
    // Cap total slot probes (taken or free) as well as free candidates so 998 taken/held slots stay O(1).
    const BUCKETS = [[2, 9, 2], [10, 99, 3], [100, 999, 4]];
    let probes = 0;
    let checkedFree = 0;
    let lastBase = null;
    let lastBaseCheck = null;
    for (const [lo, hi, sufLen] of BUCKETS) {
      const base = trimCodePoints(desired, NAME_MAX - sufLen);
      if (!base) continue;
      if (base !== lastBase) {
        lastBase = base;
        lastBaseCheck = validateCustomName(base);
      }
      if (!lastBaseCheck.ok) continue;
      for (let n = lo; n <= hi; n++) {
        if (++probes > 32) return null;
        const cand = `${lastBaseCheck.name} ${n}`;
        if (!this.free(cand, now, ownerKey)) continue;
        if (++checkedFree > 16) return null;
        const v = validateCustomName(cand);
        if (v.ok) {
          if (this.free(v.name, now, ownerKey)) return { name: v.name, suffixed: true };
          continue;
        }
        // On an already-valid base, failing with 'chars' (phone pattern) or 'bot' (2-digit bot tag) applies across this width bucket.
        if (v.code === 'chars' || v.code === 'bot') break;
      }
    }
    return null;
  }

  claim(name, ownerKey = LEGACY_OWNER, now = Date.now()) {
    const owner = ownerKey ?? LEGACY_OWNER;
    this.online.set(name, (this.online.get(name) || 0) + 1);
    for (const ck of canonicalNameKeys(name)) {
      let owners = this.canonOnline.get(ck);
      if (!owners) { owners = new Map(); this.canonOnline.set(ck, owners); }
      owners.set(owner, (owners.get(owner) || 0) + 1);
      // Clear same-owner holds or any expired hold on this canonical key so stale holds do not linger.
      const heldName = this.canonHeld.get(ck);
      if (heldName) {
        const h = this.held.get(heldName);
        if (h && (h.ownerKey === owner || h.expires <= now)) this.dropHeld(heldName);
      }
    }
  }

  // the player went offline: keep the name for this token until the TTL ends
  hold(name, token, now = Date.now(), ownerKey = LEGACY_OWNER, custom = false) {
    const owner = ownerKey ?? LEGACY_OWNER;
    this.release(name, owner);
    const keys = canonicalNameKeys(name);
    if (this.online.has(name) || keys.some((ck) => this.canonOnline.has(ck))) return; // still online in another connection
    this.dropHeld(name);
    for (const ck of keys) {
      const prevHeld = this.canonHeld.get(ck);
      if (prevHeld && prevHeld !== name) this.dropHeld(prevHeld);
    }
    this.held.set(name, { token, expires: now + this.ttl, ownerKey: owner, canons: keys, custom: !!custom });
    for (const ck of keys) this.canonHeld.set(ck, name);
    this.tokens.set(token, name);
    while (this.held.size > MAX_HELD) this.dropHeld(this.held.keys().next().value);
  }

  isHeldCustom(token) {
    if (typeof token !== 'string') return false;
    const name = this.tokens.get(token);
    return !!(name && this.held.get(name)?.custom);
  }

  release(name, ownerKey) {
    const omitted = ownerKey === undefined;
    const owner = ownerKey ?? LEGACY_OWNER;
    let decremented = false;
    for (const ck of canonicalNameKeys(name)) {
      const owners = this.canonOnline.get(ck);
      if (!owners) continue;
      if (owners.has(owner)) {
        const cur = owners.get(owner) - 1;
        if (cur > 0) owners.set(owner, cur); else owners.delete(owner);
        decremented = true;
      } else if (omitted && owners.size === 1) {
        const [onlyKey, onlyN] = owners.entries().next().value;
        if (onlyN > 1) owners.set(onlyKey, onlyN - 1); else owners.delete(onlyKey);
        decremented = true;
      }
      if (owners.size === 0) this.canonOnline.delete(ck);
    }
    if (decremented || omitted) {
      const n = (this.online.get(name) || 0) - 1;
      if (n > 0) this.online.set(name, n); else this.online.delete(name);
    }
  }

  // a reconnect with a token: returns the held name (and forgets the token) or null.
  // If the held name belonged to a signed-in account (`pid:*`), only the same `expectPid` may resume it.
  resume(token, now = Date.now(), expectPid = null) {
    if (typeof token !== 'string') return null;
    const name = this.tokens.get(token);
    if (!name) return null;
    const h = this.held.get(name);
    if (!h) { this.tokens.delete(token); return null; }
    if (typeof h.ownerKey === 'string' && h.ownerKey.startsWith('pid:')) {
      if (!expectPid || h.ownerKey !== `pid:${expectPid}`) return null;
    }
    this.dropHeld(name);
    if (h.token !== token || h.expires <= now || this.online.has(name) || h.canons.some((ck) => this.canonOnline.has(ck))) {
      return null;
    }
    return name;
  }

  dropHeld(name) {
    const h = this.held.get(name);
    if (h) {
      this.tokens.delete(h.token);
      this.held.delete(name);
      for (const ck of h.canons) {
        if (this.canonHeld.get(ck) === name) this.canonHeld.delete(ck);
      }
    }
  }

  sweep(now = Date.now()) {
    for (const [n, h] of this.held) if (h.expires <= now) this.dropHeld(n);
  }
}

export function newToken() { return randomBytes(16).toString('base64url'); }
