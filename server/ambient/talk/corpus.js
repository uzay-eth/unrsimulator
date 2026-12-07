// Corpus loader and validator: server/ambient/corpus/*.json in the frozen format of docs/LAUNCH.md.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMOTES, PHRASES, MAX_LEVEL } from '../../../shared/protocol.js';
import { STUDENT_NAME_MIN, STUDENT_NAME_MAX } from '../../../shared/student-names.js';
import { MOODS, ACTIVITIES, MODES, WEATHER_KINDS, LANDMARKS } from './world.js';
import { checkVoice, errorsOf, loadVoice } from './voice.js';

export const CORPUS_DIR = fileURLToPath(new URL('../corpus/', import.meta.url));
export const MAX_LEN = 120;
export const PLACE_MAX = 32;
export const SLOTS = ['here', 'dest', 'place', 'landmark', 'hour', 'daypart', 'weather', 'temp', 'mount', 'level', 'discovery', 'name'];
const CHANNELS = ['campus', 'near', 'any'];
const WHO = ['A', 'B', 'C'];
const TRUTH_IN_FILLS = ['weather', 'temp', 'mount'];
export const DELAY_MIN = 3, DELAY_MAX = 15;

// a line that talks about the weather is a weather line: it needs `when.weather`, else it may say "sun's out" in snow
export const WEATHER_CLAIM = /\b(rain|rains|raining|rainy|drizzl\w*|pour\w*|snow|snows|snowing|snowy|snowfall|flurr\w*|sleet|hail|wind|windy|gust\w*|breez\w*|sun's out|sun is out|sunshine|clear sk\w*|blue sk\w*|cloudy|clouds|overcast|fog|foggy|mist|misty|storm\w*|thunder\w*|lightning|freezing|frost\w*|icy|scorch\w*|sweltering|heat wave|so hot|hot out|hot today|cold out|so cold|cold today|nice weather|weather|umbrella\w*|puddle\w*|soaked|smoky|haze|hazy|brr+)\b/i;
export const WEATHER_HINT = /\b(sun|suns|sunny|sunlight|sunset|sunrise|stars|starry|bright|nice day|warm|warmer|hot|cold|cool|crisp|chilly|shade|shady)\b/i;

// `when.reply` tags: what a real player did within reach (an emote name, or a phrase tag; 'phrase' = any phrase)
export const PHRASE_TAGS = ['hi', 'follow', 'wait', 'where_kc', 'meet_quad', 'late', 'nice', 'thanks', 'bike_race', 'lake', 'gonevada', 'bye'];
if (PHRASE_TAGS.length !== PHRASES.length) throw new Error('PHRASE_TAGS out of step with shared PHRASES');
export const REPLY_TAGS = [...EMOTES, ...PHRASE_TAGS, 'phrase', 'any'];
// claims that need a tag (the lint refuses untagged ones)
export const REPLY_CLAIM = /\b(thanks for the wave|nice (dance|moves|wave)|good wave|saw that wave|waving back|back at you|hi back|thanks for asking|thanks for sharing|you too)\b|(?:^|,\s)wave back(?=,|$)/i;
export const GOODBYE_CLAIM = /\b(bye|goodbye(?! day)|good ?night|gotta go|got to go|heading out|head out|i'?m out|im out|logging off|log off|signing off|back in a (bit|sec)|see you next time|calling it|one last wave before i go|done for the day|done for today|that's it for (today|now|the day|this \w+)|need to go|have to go|gotta run|heading off|off i go|talk later|until next time|see you all|logging out|signing out)\b/i;
export const GROUP_CLAIM = /\b(small group|our group|group (walk|lap|going|is)|forming a (small )?group|we are heading|we're heading|we are a small group|we're a small group|we're both|we are both)\b/i;
export const LEVEL_UP_CLAIM = /\b(hit level|new level|level(?:l?ed)? up|levell?ed|levelling|leveling|dinged|ding)\b/i;
export const EMOTE_CLAIM = /\b(waving (at|to)|dancing (in|on|by|near|in front)|my dance|a dance for you|dance with me|clap clap|wave back!|one last wave|laughing at my)\b|^(wave|dance|clap|cheer)!?$/i;

const longest = (a) => a.reduce((m, s) => Math.max(m, s.length), 0);
const shortest = (a) => a.reduce((m, s) => Math.min(m, s.length), Infinity);
const NAME_MAX = STUDENT_NAME_MAX;
const NAME_MIN = STUDENT_NAME_MIN;
// [min, max] rendered length per slot
const SLOT_LEN = {
  here: [4, PLACE_MAX], dest: [4, PLACE_MAX], place: [4, PLACE_MAX], discovery: [4, PLACE_MAX],
  landmark: [shortest(LANDMARKS), longest(LANDMARKS)], hour: [3, 4], daypart: [7, 14], weather: [3, 11], temp: [3, 5],
  mount: [4, 5], level: [1, 2], name: [NAME_MIN, NAME_MAX],
};

/** "{fill:greet}, near {here}?" -> [{lit}, {slot:'fill', key:'greet'}, {lit}, {slot:'here'}, {lit}] (or {bad}) */
export function parseTemplate(text) {
  const parts = [];
  const re = /\{([^{}]*)\}/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push({ lit: text.slice(last, m.index) });
    const inner = m[1];
    if (inner.startsWith('fill:')) parts.push({ slot: 'fill', key: inner.slice(5) });
    else parts.push({ slot: inner });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ lit: text.slice(last) });
  return parts;
}
export const slotsOf = (parts) => parts.filter((p) => p.slot).map((p) => (p.slot === 'fill' ? `fill:${p.key}` : p.slot));

function isList(v, allowed) { return Array.isArray(v) && v.length > 0 && v.every((x) => allowed.includes(x)); }

function checkWhen(when, push) {
  if (when === undefined) return;
  if (!when || typeof when !== 'object' || Array.isArray(when)) return push('error', '`when` must be an object');
  for (const k of Object.keys(when)) if (!['mood', 'weather', 'hours', 'speaker', 'reply', 'leaving'].includes(k)) push('error', `unknown when key "${k}"`);
  if (when.reply !== undefined && !isList(when.reply, REPLY_TAGS)) push('error', `when.reply must be a list of ${REPLY_TAGS.join('|')}`);
  if (when.leaving !== undefined && when.leaving !== true) push('error', 'when.leaving must be true');
  if (when.reply && when.leaving) push('error', 'when.reply and when.leaving together');
  if (when.mood !== undefined && !isList(when.mood, MOODS)) push('error', `when.mood must be a list of ${MOODS.join('|')}`);
  if (when.weather !== undefined && !isList(when.weather, WEATHER_KINDS)) push('error', `when.weather must be a list of ${WEATHER_KINDS.join('|')}`);
  if (when.hours !== undefined) {
    const h = when.hours;
    if (!Array.isArray(h) || h.length !== 2 || !h.every((x) => Number.isInteger(x) && x >= 0 && x <= 23)) push('error', 'when.hours must be [from, to] with whole hours 0..23');
  }
  if (when.speaker !== undefined) {
    const s = when.speaker;
    if (!s || typeof s !== 'object' || Array.isArray(s)) push('error', 'when.speaker must be an object');
    else {
      for (const k of Object.keys(s)) if (!['mode', 'activity', 'group', 'level'].includes(k)) push('error', `unknown when.speaker key "${k}"`);
      if (s.level !== undefined && !(Array.isArray(s.level) && s.level.length === 2 && s.level.every((x) => Number.isInteger(x) && x >= 1 && x <= MAX_LEVEL) && s.level[0] <= s.level[1])) push('error', `when.speaker.level must be [min, max] with whole levels 1..${MAX_LEVEL}`);
      if (s.group !== undefined && s.group !== true) push('error', 'when.speaker.group must be true');
      if (s.mode !== undefined && !isList(s.mode, MODES)) push('error', `when.speaker.mode must be a list of ${MODES.join('|')}`);
      if (s.activity !== undefined && !isList(s.activity, ACTIVITIES)) push('error', `when.speaker.activity must be a list of ${ACTIVITIES.join('|')}`);
    }
  }
}

/** [min, max] rendered length of parsed parts given fills (fills are rendered recursively, one level). */
function lengthRange(parts, fills, depth = 0) {
  let lo = 0, hi = 0;
  for (const p of parts) {
    if (p.lit !== undefined) { lo += p.lit.length; hi += p.lit.length; continue; }
    if (p.slot === 'fill') {
      const vals = fills[p.key] || [];
      if (!vals.length || depth > 1) continue;
      const rs = vals.map((v) => lengthRange(parseTemplate(v), fills, depth + 1));
      lo += Math.min(...rs.map((r) => r[0])); hi += Math.max(...rs.map((r) => r[1]));
      continue;
    }
    const r = SLOT_LEN[p.slot] || [0, 0];
    lo += r[0]; hi += r[1];
  }
  return [lo, hi];
}

/**
 * Validate one parsed corpus file. Returns {errors, warnings, reviews, lines, exchanges, fills} where lines and
 * exchanges are only the valid entries (compiled), so the server can run on the rest of a file with a bad entry.
 * `ctx.ids` (Set) collects ids across files; `ctx.fills` lets a file use fills defined in another file.
 */
export function validateCorpus(obj, file = '?', ctx = {}) {
  const voice = ctx.voice || loadVoice();
  const ids = ctx.ids || new Set();
  const errors = [], warnings = [], reviews = [];
  const out = { errors, warnings, reviews, lines: [], exchanges: [], fills: {} };
  const P = (id) => (level, msg) => (level === 'error' ? errors : level === 'review' ? reviews : warnings).push({ file, id, msg });
  const top = P('-');
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { top('error', 'not a JSON object'); return out; }
  if (obj.version !== 1) top('error', 'version must be 1');
  if (typeof obj.author !== 'string' || !obj.author) top('error', 'author must be a non-empty string');
  for (const k of Object.keys(obj)) if (!['version', 'author', 'fills', 'lines', 'exchanges', '$comment', 'notes'].includes(k)) top('warning', `unknown top-level key "${k}"`);

  // fills
  const fills = {};
  if (obj.fills !== undefined) {
    if (!obj.fills || typeof obj.fills !== 'object' || Array.isArray(obj.fills)) top('error', 'fills must be an object');
    else for (const [key, vals] of Object.entries(obj.fills)) {
      const push = P(`fill:${key}`);
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(key)) { push('error', 'fill key must be lowercase letters, digits, _'); continue; }
      if (!Array.isArray(vals) || !vals.length || !vals.every((v) => typeof v === 'string' && v.trim())) { push('error', 'fill must be a non-empty list of strings'); continue; }
      const good = [];
      for (const v of vals) {
        const parts = parseTemplate(v);
        const sl = slotsOf(parts);
        if (sl.some((s) => s.startsWith('fill:'))) { push('error', `"${v}": fills cannot contain {fill:...}`); continue; }
        const bad = sl.filter((s) => !SLOTS.includes(s));
        if (bad.length) { push('error', `"${v}": unknown slot ${bad.join(', ')}`); continue; }
        if (WEATHER_CLAIM.test(v.replace(/\{[^}]*\}/g, ' '))) { push('error', `"${v}": talks about the weather; fills have no \`when\`, put it in a line with when.weather`); continue; }
        if (sl.some((s) => TRUTH_IN_FILLS.includes(s))) { push('error', `"${v}": {weather}, {temp} and {mount} belong in the line (its \`when\` must allow them), not in a fill`); continue; }
        const hits = checkVoice(v, voice);
        for (const h of hits.filter((x) => x.level === 'review')) P(`fill:${key}`)('review', `"${v}": ${h.section} "${h.term}"`);
        if (errorsOf(hits).length) { push('error', `"${v}": ${errorsOf(hits).map((h) => `${h.section} "${h.term}"`).join(', ')}`); continue; }
        if (v.length > 60) { push('error', `"${v}": a fill value longer than 60 characters`); continue; }
        good.push(v);
      }
      if (good.length) fills[key] = good;
    }
  }
  out.fills = fills;
  // fills are per file: "{fill:greet}" is this file's "greet" when it has one, else the one other file that defines
  // it; two other files defining it is an error (writers never collide silently). Qualified key: "file#key".
  const byFile = { ...(ctx.fillsByFile || {}), [file]: fills };
  const allFills = {};
  for (const [f, fs] of Object.entries(byFile)) for (const [k, v] of Object.entries(fs)) allFills[`${f}#${k}`] = v;
  function resolveFill(key) {
    if (byFile[file]?.[key]) return { q: `${file}#${key}` };
    const owners = Object.keys(byFile).filter((f) => byFile[f][key]);
    if (owners.length === 1) return { q: `${owners[0]}#${key}`, other: owners[0] };
    return { err: owners.length ? `fill {fill:${key}} is defined in several other files (${owners.join(', ')}); define it in this file` : `unknown fill {fill:${key}}` };
  }

  function checkText(text, push, { when, speakerTurn, standalone, emote, firstTurn, exchange }) {
    if (typeof text !== 'string' || !text.trim()) { push('error', 'text must be a non-empty string'); return null; }
    if (text !== text.trim()) push('warning', 'leading or trailing spaces');
    const parts = parseTemplate(text);
    const sl = slotsOf(parts);
    let ok = true;
    for (const p of parts) {
      if (!p.slot) continue;
      if (p.slot === 'fill') {
        const r = resolveFill(p.key);
        if (r.err) { push('error', r.err); ok = false; } else { p.key = r.q; if (r.other) push('warning', `uses {fill:${p.key.split('#')[1]}} from ${r.other}`); }
      } else if (!SLOTS.includes(p.slot)) { push('error', `unknown slot {${p.slot}}`); ok = false; }
    }
    if (/[{}]/.test(parts.filter((p) => p.lit !== undefined).map((p) => p.lit).join(''))) { push('error', 'stray brace'); ok = false; }
    if ((sl.includes('weather') || sl.includes('temp')) && !when?.weather) { push('error', '{weather}/{temp} need a `when.weather` list'); ok = false; }
    if (sl.includes('weather') && when?.weather && when.weather.every((k) => ['hot', 'cold', 'windy'].includes(k))) push('warning', '{weather} with only hot/cold/windy in when.weather renders the sky word (e.g. "clear skies")');
    if (sl.includes('mount')) {
      const m = when?.speaker?.mode;
      if (!speakerTurn) { push('error', '{mount} only in turns spoken by A (the speaker `when.speaker` describes)'); ok = false; }
      else if (!m || !m.every((x) => x === 'bike' || x === 'horse')) { push('error', '{mount} needs when.speaker.mode limited to bike/horse'); ok = false; }
    }
    const literal = text.replace(/\{[^}]*\}/g, ' ');
    if (!when?.weather) {
      const m = WEATHER_CLAIM.exec(literal);
      if (m) { push('error', `talks about the weather ("${m[0]}") without when.weather`); ok = false; }
      else if (!when?.hours) { const h = WEATHER_HINT.exec(literal); if (h) push('review', `weather-ish word "${h[0]}" without when.weather or when.hours (fine if not a claim about now)`); }
    }
    const hits = checkVoice(text, voice);
    for (const h of hits.filter((x) => x.level === 'review')) push('review', `${h.section} "${h.term}"`);
    if (errorsOf(hits).length) { push('error', errorsOf(hits).map((h) => `${h.section} "${h.term}"`).join(', ')); ok = false; }
    const [lo, hi] = lengthRange(parts, allFills);
    if (lo > MAX_LEN) { push('error', `always longer than ${MAX_LEN} after filling (${lo})`); ok = false; }
    else if (hi > MAX_LEN) { push('error', `can reach ${hi} characters after filling (max ${MAX_LEN}); shorten it`); ok = false; }
    // truth claims that need a tag: answering an action, saying goodbye, speaking for a group, doing an emote
    // a fill counts as a goodbye when most of its values are goodbyes ("{fill:cl_bye}")
    const fillText = parts.filter((p) => p.slot === 'fill' && (allFills[p.key] || []).filter((v) => GOODBYE_CLAIM.test(v)).length * 2 > (allFills[p.key] || []).length)
      .map((p) => allFills[p.key].join(' | ')).join(' | ');
    if ((standalone || firstTurn) && !when?.reply && REPLY_CLAIM.test(literal)) { push('error', `answers something a player did ("${REPLY_CLAIM.exec(literal)[0]}"): needs when.reply`); ok = false; }
    if (!when?.leaving && (GOODBYE_CLAIM.test(literal) || GOODBYE_CLAIM.test(fillText))) { push('error', `says goodbye ("${(GOODBYE_CLAIM.exec(literal) || GOODBYE_CLAIM.exec(fillText))[0]}"): needs when.leaving${exchange ? ' on the exchange' : ''}`); ok = false; }
    if (speakerTurn && !when?.speaker?.group && GROUP_CLAIM.test(literal)) { push('error', `speaks for a group ("${GROUP_CLAIM.exec(literal)[0]}"): needs when.speaker.group`); ok = false; }
    const anyFill = parts.filter((p) => p.slot === 'fill').map((p) => (allFills[p.key] || []).join(' | ')).join(' | ');
    const lvMin = when?.speaker?.level?.[0] ?? 1;
    if (speakerTurn && lvMin < 2 && (LEVEL_UP_CLAIM.test(literal) || LEVEL_UP_CLAIM.test(anyFill))) { push('error', `talks about levelling up ("${(LEVEL_UP_CLAIM.exec(literal) || LEVEL_UP_CLAIM.exec(anyFill))[0]}"): needs when.speaker.level with min >= 2`); ok = false; }
    if (!speakerTurn && LEVEL_UP_CLAIM.test(literal)) push('review', 'a level-up claim by B/C (only A\'s level is checked)');
    if (!emote && !when?.reply && EMOTE_CLAIM.test(literal.trim())) { push('error', `describes the speaker's own emote ("${EMOTE_CLAIM.exec(literal.trim())[0]}"): add "emote"`); ok = false; }
    if (emote !== undefined && !EMOTES.includes(emote)) { push('error', `emote must be one of ${EMOTES.join('|')}`); ok = false; }
    if (standalone && /\?\s*$/.test(text)) push('warning', 'a standalone question stays unanswered; questions that need an answer belong in `exchanges`');
    return ok ? parts : null;
  }

  // lines
  if (obj.lines !== undefined && !Array.isArray(obj.lines)) top('error', 'lines must be a list');
  for (const [i, ln] of (Array.isArray(obj.lines) ? obj.lines : []).entries()) {
    const id = ln && typeof ln.id === 'string' ? ln.id : `lines[${i}]`;
    const push = P(id);
    if (!ln || typeof ln !== 'object') { push('error', 'not an object'); continue; }
    let ok = true;
    if (typeof ln.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(ln.id)) { push('error', 'id must be 1..40 of [A-Za-z0-9_-]'); ok = false; }
    else if (ids.has(ln.id)) { push('error', 'duplicate id'); ok = false; }
    else ids.add(ln.id);
    if (!CHANNELS.includes(ln.ch)) { push('error', `ch must be ${CHANNELS.join('|')}`); ok = false; }
    for (const k of Object.keys(ln)) if (!['id', 'ch', 'when', 'text', 'weight', 'note', 'emote'].includes(k)) push('warning', `unknown key "${k}"`);
    const ne = errors.length;
    checkWhen(ln.when, push);
    if (errors.length > ne) ok = false;
    if (ln.weight !== undefined && !(typeof ln.weight === 'number' && ln.weight > 0 && ln.weight <= 10)) { push('error', 'weight must be a number in (0, 10]'); ok = false; }
    const parts = checkText(ln.text, push, { when: ln.when, speakerTurn: true, standalone: !ln.when?.reply, emote: ln.emote });
    if (ok && parts) out.lines.push({ kind: 'line', id: ln.id, ch: ln.ch, when: ln.when || {}, text: ln.text, parts, weight: ln.weight ?? 1, file, emote: ln.emote });
  }

  // exchanges
  if (obj.exchanges !== undefined && !Array.isArray(obj.exchanges)) top('error', 'exchanges must be a list');
  for (const [i, ex] of (Array.isArray(obj.exchanges) ? obj.exchanges : []).entries()) {
    const id = ex && typeof ex.id === 'string' ? ex.id : `exchanges[${i}]`;
    const push = P(id);
    if (!ex || typeof ex !== 'object') { push('error', 'not an object'); continue; }
    let ok = true;
    if (typeof ex.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(ex.id)) { push('error', 'id must be 1..40 of [A-Za-z0-9_-]'); ok = false; }
    else if (ids.has(ex.id)) { push('error', 'duplicate id'); ok = false; }
    else ids.add(ex.id);
    if (!CHANNELS.includes(ex.ch)) { push('error', `ch must be ${CHANNELS.join('|')}`); ok = false; }
    for (const k of Object.keys(ex)) if (!['id', 'ch', 'when', 'turns', 'weight', 'note'].includes(k)) push('warning', `unknown key "${k}"`);
    const ne = errors.length;
    checkWhen(ex.when, push);
    if (errors.length > ne) ok = false;
    if (ex.weight !== undefined && !(typeof ex.weight === 'number' && ex.weight > 0 && ex.weight <= 10)) { push('error', 'weight must be a number in (0, 10]'); ok = false; }
    if (!Array.isArray(ex.turns) || ex.turns.length < 2 || ex.turns.length > 6) { push('error', 'turns must be a list of 2..6'); continue; }
    const turns = [];
    for (const [j, tu] of ex.turns.entries()) {
      const tp = (level, msg) => push(level, `turn ${j + 1}: ${msg}`);
      if (!tu || typeof tu !== 'object') { tp('error', 'not an object'); ok = false; continue; }
      if (!WHO.includes(tu.who)) { tp('error', 'who must be A, B or C'); ok = false; }
      if (j === 0 && tu.who !== 'A') { tp('error', 'the first turn is A'); ok = false; }
      if (j > 0 && tu.who === ex.turns[j - 1].who) tp('warning', 'same speaker twice in a row');
      let delay = [DELAY_MIN, 8];
      if (j > 0) {
        if (tu.delay !== undefined) {
          const d = tu.delay;
          if (!Array.isArray(d) || d.length !== 2 || !d.every((x) => typeof x === 'number' && x >= 0) || d[0] > d[1]) { tp('error', 'delay must be [min, max] seconds'); ok = false; }
          else { if (d[0] < DELAY_MIN || d[1] > DELAY_MAX) tp('warning', `delay outside ${DELAY_MIN}..${DELAY_MAX} s is clamped`); delay = [Math.min(DELAY_MAX, Math.max(DELAY_MIN, d[0])), Math.min(DELAY_MAX, Math.max(DELAY_MIN, d[1]))]; }
        }
      }
      for (const k of Object.keys(tu)) if (!['who', 'text', 'delay', 'emote'].includes(k)) tp('warning', `unknown key "${k}"`);
      const parts = checkText(tu.text, tp, { when: ex.when, speakerTurn: tu.who === 'A', standalone: false, emote: tu.emote, firstTurn: j === 0 && !ex.when?.reply, exchange: true });
      if (!parts) ok = false;
      turns.push({ who: tu.who, delay, parts, text: tu.text, emote: tu.emote });
    }
    if (!ex.turns.some((t) => t && t.who === 'B')) { push('error', 'an exchange needs at least A and B'); ok = false; }
    if (ex.turns.some((t) => t && t.who === 'C') && !ex.turns.some((t) => t && t.who === 'B')) ok = false;
    if (ok) out.exchanges.push({ kind: 'exchange', id: ex.id, ch: ex.ch, when: ex.when || {}, turns, weight: ex.weight ?? 1, file, speakers: new Set(turns.map((t) => t.who)).size });
  }
  return out;
}

/**
 * Load every *.json in dir. -> {lines, exchanges, fills, errors, warnings, reviews, files}
 * Fills are merged across files (same key: union), so validation runs in two passes.
 */
export function loadCorpus(dir = CORPUS_DIR, { voice } = {}) {
  const res = { lines: [], exchanges: [], fills: {}, errors: [], warnings: [], reviews: [], files: [] };
  if (!existsSync(dir)) return res;
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const parsed = [];
  for (const f of files) {
    try { parsed.push([f, JSON.parse(readFileSync(join(dir, f), 'utf8'))]); }
    catch (e) { res.errors.push({ file: f, id: '-', msg: `not valid JSON: ${String(e.message).slice(0, 100)}` }); }
  }
  return compileCorpus(parsed, { voice }, res);
}

/** [[fileName, obj], ...] -> compiled corpus (tests use this with inline fixtures). */
export function compileCorpus(parsed, { voice } = {}, res = { lines: [], exchanges: [], fills: {}, errors: [], warnings: [], reviews: [], files: [] }) {
  // pass 1: fills of every file (kept per file)
  const fillsByFile = {};
  for (const [f, obj] of parsed) fillsByFile[f] = validateCorpus({ version: 1, author: 'x', fills: obj?.fills }, f, { voice }).fills;
  const fills = {};
  for (const [f, fs] of Object.entries(fillsByFile)) for (const [k, v] of Object.entries(fs)) fills[`${f}#${k}`] = v;
  // pass 2: everything
  const ids = new Set();
  for (const [f, obj] of parsed) {
    const r = validateCorpus(obj, f, { voice, ids, fillsByFile });
    res.errors.push(...r.errors); res.warnings.push(...r.warnings); res.reviews.push(...r.reviews);
    res.lines.push(...r.lines); res.exchanges.push(...r.exchanges);
    res.files.push({ file: f, author: obj?.author, lines: r.lines.length, exchanges: r.exchanges.length });
  }
  res.fills = fills;
  // same text written twice (different ids) only wastes the repeat budget
  const seen = new Map();
  for (const ln of res.lines) {
    const k = ln.text.toLowerCase().trim();
    if (seen.has(k)) res.warnings.push({ file: ln.file, id: ln.id, msg: `same text as ${seen.get(k)}` });
    else seen.set(k, ln.id);
  }
  return res;
}
