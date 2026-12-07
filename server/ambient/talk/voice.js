// Voice rules for ambient chat lines: banned topics/words, real-person names, safe place names.
// Lists: server/lists/ambient-voice.txt, server/lists/real-people.txt, plus the M2 word filter
// (server/lists/blocked-words.txt through server/chat/text.js).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadFilter, filterWords } from '../../chat/text.js';
import { BANNERS, CLASSES } from '../../../shared/protocol.js';

export const VOICE_LIST = fileURLToPath(new URL('../../lists/ambient-voice.txt', import.meta.url));
export const PEOPLE_LIST = fileURLToPath(new URL('../../lists/real-people.txt', import.meta.url));
export const PLACE_EXCLUDE_FILE = fileURLToPath(new URL('../../lists/chat-place-exclude.txt', import.meta.url));
export const PLACE_NAMES_FILE = fileURLToPath(new URL('../../lists/chat-place-names.txt', import.meta.url));
const listLines = (f) => { try { return readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')); } catch { return []; } };
export const PLACE_EXCLUDE = new Set(listLines(PLACE_EXCLUDE_FILE));
export const PLACE_SPOKEN = new Map(listLines(PLACE_NAMES_FILE).map((l) => l.split(/\s*=\s*/)).filter((a) => a.length === 2 && a[0] && a[1]));
/** the form a world place name takes in a line ("John Mackay" -> "the Mackay statue"); mid=false capitalises a leading "the" */
export function spokenPlace(name, mid = true) {
  let v = PLACE_SPOKEN.get(name) || name;
  if (mid && /^The [A-Z]/.test(v)) v = `t${v.slice(1)}`;
  if (!mid && /^the /.test(v)) v = `T${v.slice(1)}`;
  return v;
}
export const WORLD_FILE = fileURLToPath(new URL('../../../public/data/world.json', import.meta.url));

// Names that are ours or the world's and may appear written in a line even when a word inside them is on a list
// ("Morrill Hall", "College of Liberal Arts", "Lawlor Events Center"): masked before the lists are applied, as
// whole phrases only. World place names count only when they pass placeSafe() (no bars, churches, clinics...).
const LANDMARK_FULL = ['Morrill Hall', 'The Quad', 'Mackay School of Mines', 'Mackay Mines', 'Manzanita Lake', 'Mathewson-IGT Knowledge Center',
  'Knowledge Center', 'Joe Crowley Student Union', 'Student Union', 'Mackay Stadium', 'Lawlor Events Center', 'Lawlor', 'Fleischmann Planetarium',
  'Planetarium', 'William N. Pennington Student Achievement Center', 'Pennington', 'Achievement Center', 'E. L. Wiegand Fitness Center', 'Wiegand',
  'Fitness Center', 'Events Center', 'Lincoln Hall', 'Manzanita Hall', 'Mackay Science', 'Mackay Science Hall', 'Frandsen Humanities', 'Palmer Engineering',
  'Clark Administration', 'Church Fine Arts'];
function buildAllow(voice, worldFile) {
  const ci = new Set(LANDMARK_FULL.map((s) => s.toLowerCase()));
  for (const b of BANNERS) ci.add(b.name.toLowerCase());
  for (const c of CLASSES) ci.add(c.name.toLowerCase());
  const cs = new Set(BANNERS.map((b) => b.short)); // short banner names only capitalised ("Medicine", "Liberal Arts")
  try {
    // at runtime the sim's own place list (voice.placeNames, set by server/ambient/index.js: no second parse of the
    // world file); the lint and the tests read public/data/world.json
    let names = voice.placeNames;
    if (!names) {
      const w = JSON.parse(readFileSync(worldFile, 'utf8'));
      names = [...(w.places || []).map((p) => p.name), ...(w.buildings || []).filter((b) => b.campus && b.name).map((b) => b.name)];
    }
    // a place name that is also a person's name ("John Mackay") is not an allowed written phrase
    for (const n of names) if (typeof n === 'string' && n.length >= 4 && placeSafe(n, voice, { long: true }) && !voice.people.some((x) => x.re.test(n))) ci.add(n.toLowerCase());
  } catch { /* no world file: only our own names */ }
  const alt = (set) => [...set].sort((a, b) => b.length - a.length).map((s) => esc(s).replace(/\\?\s+/g, '\\s+')).join('|');
  return {
    ci: ci.size ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt(ci)})(?![\\p{L}\\p{N}])`, 'giu') : null,
    cs: cs.size ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt(cs)})(?![\\p{L}\\p{N}])`, 'gu') : null,
  };
}
/** Replace allowed names with a neutral word before the lists run. */
export function maskAllowed(text, voice = loadVoice()) {
  if (!voice.allow) voice.allow = buildAllow(voice, voice.worldFile || WORLD_FILE);
  let t = String(text);
  if (voice.allow.ci) t = t.replace(voice.allow.ci, ' Place ');
  if (voice.allow.cs) t = t.replace(voice.allow.cs, ' Place ');
  return t;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function termRe(term) {
  const star = term.endsWith('*');
  const body = esc(star ? term.slice(0, -1) : term).replace(/\\?\s+/g, '\\s+').replace(/'/g, "['’]?");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}${star ? '[\\p{L}\\p{N}]*' : ''}(?![\\p{L}\\p{N}])`, 'iu');
}

/** Parse a sectioned list file into [{section, level:'error'|'review', term, re}]. */
export function parseVoiceList(text) {
  const out = [];
  let section = null, level = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^\[(error|review):([a-z-]+)\]$/.exec(line);
    if (m) { level = m[1]; section = m[2]; continue; }
    if (!section) continue;
    out.push({ section, level, term: line.toLowerCase(), re: termRe(line.toLowerCase()) });
  }
  return out;
}

export function parsePeople(text) {
  return text.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#')).map((term) => ({ section: 'real-person', level: 'error', term, re: termRe(term) }));
}

let cached = null;
export function loadVoice({ voiceFile = VOICE_LIST, peopleFile = PEOPLE_LIST } = {}) {
  if (cached && cached.key === `${voiceFile}|${peopleFile}`) return cached.v;
  const v = {
    terms: parseVoiceList(readFileSync(voiceFile, 'utf8')),
    people: parsePeople(readFileSync(peopleFile, 'utf8')),
    filter: loadFilter(),
  };
  cached = { key: `${voiceFile}|${peopleFile}`, v };
  return v;
}

/**
 * Check a piece of written text (template literal text or a fill value; slot placeholders already removed).
 * -> [{level, section, term}] (empty = clean)
 */
export function checkVoice(text, voice = loadVoice()) {
  const hits = [];
  const t = maskAllowed(String(text).replace(/\{[^}]*\}/g, ' '), voice);
  for (const x of voice.terms) if (x.re.test(t)) hits.push({ level: x.level, section: x.section, term: x.term });
  for (const x of voice.people) if (x.re.test(t)) hits.push({ level: 'error', section: x.section, term: x.term });
  if (filterWords(t, voice.filter).hits) hits.push({ level: 'error', section: 'blocked-words', term: '(M2 word filter)' });
  // course codes ("CS 135", "MATH181"), prices, clock times and dates are real schedules/prices
  if (/\b[A-Z]{2,5}\s?\d{3}[A-Z]?\b/.test(t)) hits.push({ level: 'error', section: 'grades-courses', term: 'course code' });
  if (/[$€£]\s?\d|\d\s?(?:usd|cents?)\b/i.test(t)) hits.push({ level: 'error', section: 'prices-rules-events', term: 'price' });
  if (/\b\d{1,2}(?::\d{2})?\s?(?:am|pm|a\.m\.|p\.m\.)\b|\b\d{1,2}:\d{2}\b/i.test(t)) hits.push({ level: 'error', section: 'prices-rules-events', term: 'clock time (use {hour})' });
  if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b/i.test(t)) hits.push({ level: 'error', section: 'prices-rules-events', term: 'date' });
  if (/https?:|www\.|\.com\b|@\w/i.test(t)) hits.push({ level: 'error', section: 'links', term: 'link or handle' });
  if (/[^\x20-\x7E’‘“”—–…°]/.test(t)) hits.push({ level: 'error', section: 'english', term: 'non-ASCII character' });
  return hits;
}
export const errorsOf = (hits) => hits.filter((h) => h.level === 'error');

// Place names that come from the world (slots {here}, {dest}, {place}). Many named places around campus are
// businesses, churches, clinics or homes: only plain campus-like names are spoken.
const PLACE_DENY = /\b(fraternity|sorority|frat|chapter|cantina|grill|cafe|coffee|espresso|restaurant|pizza\w*|taco\w*|burgers?|hamburgers?|sushi|kitchen|diner|eatery|deli|bakery|bistro|lounge|club|house|beer|brew\w*|bar|bars|saloon|pub|tavern|wine\w*|liquor|spirits|distill\w*|mead|casino|smoke|vape|dispensary|cannabis|plasma|clinic|hospital|medical|medicine|health|pharmacy|dental|law|legal|attorney|bail|pawn|tattoo|cemetery|catholic|baptist|lutheran|methodist|chapel|temple|mosque|synagogue|ministr\w*|parish|christian|hair|nails|salon|motel|hotel|inn|apartments?|flats|towers|travel|legion|bank|credit|loan|cash|mortgage|insurance|realty|plaza|mart|eleven|market|store|shop|courier|services?|group|llc|inc|company|co)\b/i;
const PLACE_ALLOW = new Set(['Church Fine Arts']);
export function placeSafe(name, voice = loadVoice(), { long = false } = {}) {
  if (typeof name !== 'string' || !name) return false;
  if (PLACE_EXCLUDE.has(name)) return false;
  if (!long && spokenPlace(name).length > 32) return false;
  if (PLACE_ALLOW.has(name)) return true;
  if (PLACE_DENY.test(name)) return false;
  if (/['’]s\b/.test(name)) return false;
  if (/[^\x20-\x7E]/.test(name)) return false; // Greek letters (houses) and anything not plain English // "Archie's", "Abby's": businesses named after people
  return !voice.terms.some((x) => x.level === 'error' && x.section !== 'identity' && x.re.test(name));
}
