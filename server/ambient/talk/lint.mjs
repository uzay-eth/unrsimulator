#!/usr/bin/env node
// Corpus check for reviewers: `node server/ambient/talk/lint.mjs [corpusDir] [--hours N] [--quiet]`
// Checks every server/ambient/corpus/*.json: schema, slot names, slot truth constraints ({weather}/{temp} need
// when.weather, {mount} needs a riding speaker, weather talk needs when.weather), voice lists (banned topics and
// words, identity claims, real-person names, M2 word filter), length after filling (<= 120), then runs the scheduler
// for simulated hours on a fake world and reports repeats (must be 0), lines per minute and template reuse.
// Exit code 1 when there is an error or a repeat.
import { loadCorpus, CORPUS_DIR } from './corpus.js';
import { simulate } from './simulate.js';
import { weatherKinds, WEATHER_WORDS } from './world.js';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const hours = Number(flag('--hours') || 1);
const quiet = args.includes('--quiet'); if (quiet) args.splice(args.indexOf('--quiet'), 1);
const dir = args[0] || CORPUS_DIR;

const c = loadCorpus(dir);
const out = (s = '') => process.stdout.write(`${s}\n`);
out(`CORPUS ${dir}`);
for (const f of c.files) out(`  ${f.file}  author=${f.author}  lines=${f.lines}  exchanges=${f.exchanges}`);
const fills = Object.keys(c.fills).length;
out(`  usable: ${c.lines.length} lines, ${c.exchanges.length} exchanges, ${fills} fills`);
const by = (list) => { const m = {}; for (const e of list) (m[e.file] ||= []).push(e); return m; };
const section = (title, list, max = Infinity) => {
  out(`\n${title}: ${list.length}`);
  let n = 0;
  for (const [file, es] of Object.entries(by(list))) for (const e of es) { if (n++ >= max) { out(`  ... ${list.length - max} more (run without --quiet)`); return; } out(`  ${file} ${e.id}: ${e.msg}`); }
};
section('ERRORS (the line is not used)', c.errors);
section('WARNINGS', c.warnings, quiet ? 20 : Infinity);
section('FOR THE HUMAN READER (allowed, check the sentence)', c.reviews, quiet ? 20 : Infinity);

// coverage: what the stream can say per mood / weather with this corpus
const MOODS = ['morning', 'classchange', 'lunch', 'afternoon', 'evening', 'late'];
const usable = [...c.lines, ...c.exchanges];
out('\nCOVERAGE (templates whose `when` allows the mood; campus/near/any)');
for (const m of MOODS) {
  const ok = usable.filter((x) => !x.when.mood || x.when.mood.includes(m));
  const cnt = (ch) => ok.filter((x) => x.ch === ch).length;
  out(`  ${m.padEnd(12)} campus=${cnt('campus')} near=${cnt('near')} any=${cnt('any')}`);
}
const wk = {};
for (const x of usable) for (const k of x.when.weather || []) wk[k] = (wk[k] || 0) + 1;
out(`  weather lines by kind: ${Object.entries(wk).map(([k, v]) => `${k}=${v}`).join(' ') || 'none'}`);

// every {weather} line once per kind it allows, so a reader sees how it reads ("still a storm over here")
out('\nWEATHER RENDERINGS ({weather} per listed kind; hot/cold/windy use the sky word of the moment)');
let wr = 0;
for (const x of usable) {
  const texts = x.kind === 'line' ? [x.text] : x.turns.map((t) => t.text);
  if (!texts.some((t) => t.includes('{weather}'))) continue;
  const kinds = (x.when.weather || []).filter((k) => WEATHER_WORDS[k]);
  for (const t of texts.filter((tt) => tt.includes('{weather}'))) {
    wr++;
    if (quiet && wr > 12) continue;
    out(`  ${x.file} ${x.id}: ${kinds.map((k) => `[${k}] "${t.replaceAll('{weather}', WEATHER_WORDS[k])}"`).join('  ')}`);
  }
}
if (quiet && wr > 12) out(`  ... ${wr - 12} more (run without --quiet)`);

let fail = c.errors.length > 0;
const runs = [
  ['day (Reno 12:00, clear 54°F)', Date.UTC(2026, 11, 1, 20, 0, 0), { code: 0, tempC: 12, windKmh: 8, cloud: 0.1 }],
  ['morning class change (Reno 09:40, rain 41°F)', Date.UTC(2026, 11, 1, 17, 40, 0), { code: 61, tempC: 5, windKmh: 12, cloud: 0.9 }],
  ['night (Reno 23:00, snow 28°F)', Date.UTC(2026, 11, 2, 7, 0, 0), { code: 73, tempC: -2, windKmh: 10, cloud: 1 }],
  ['day without a weather reading (Reno 15:00)', Date.UTC(2026, 11, 1, 23, 0, 0), null],
];
out(`\nSIMULATED HOUR${hours === 1 ? '' : `S (${hours} h each)`}: 30 ambient players, 3 real players moving between places, virtual time`);
for (const [name, start, weather] of runs) {
  const r = simulate({ corpus: c, hours, start, weather });
  const rep = r.report;
  // truth: nothing said about weather that the reading does not support
  const wrongWeather = r.emitted.filter((e) => {
    const tpl = usable.find((x) => x.id === e.tpl);
    if (!tpl?.when.weather) return false;
    return !weather || !tpl.when.weather.some((k) => weatherKinds(weather).includes(k));
  }).length;
  out(`\n  ${name}`);
  out(`    lines: ${rep.lines} (campus ${rep.campus}, near ${rep.near}); exchanges started: ${r.stats.exchanges}`);
  out(`    campus lines/min: mean ${rep.campusPerMin.mean}, min ${rep.campusPerMin.min}, max ${rep.campusPerMin.max}, silent minutes ${rep.campusPerMin.silentMinutes}, longest campus silence ${rep.longestCampusSilenceS} s`);
  out(`    near lines/min (all players): ${rep.nearPerMin}; heard per real player/min: ${Object.values(rep.heardPerPlayer).map((n) => (n / rep.minutes).toFixed(1)).join(', ')}`);
  out(`    repeats: same text within 6 h = ${rep.textRepeats}, same template within 75 min = ${rep.templateRepeats}${rep.examples.length ? `  <- ${rep.examples.join('; ')}` : ''}`);
  out(`    template reuse distance: ${rep.templateReuseMin.uses ? `${rep.templateReuseMin.uses} reuses, min ${rep.templateReuseMin.min} min, median ${rep.templateReuseMin.median} min` : 'no template used twice'}; templates used: ${rep.templatesUsed}`);
  out(`    weather lines without a reading: ${wrongWeather}; starved picks: ${r.stats.starved}`);
  if (rep.textRepeats || rep.templateRepeats || wrongWeather || rep.longestCampusSilenceS > 180) fail = true;
  if (!quiet) {
    out('    first lines:');
    for (const e of r.emitted.slice(0, 8)) out(`      ${new Date(e.t).toISOString().slice(11, 19)}Z ${e.ch.padEnd(6)} ${e.bot}: ${e.text}`);
  }
}
out(`\nRESULT: ${fail ? 'FAIL' : 'OK'} (${c.errors.length} errors)`);
process.exitCode = fail ? 1 : 0;
