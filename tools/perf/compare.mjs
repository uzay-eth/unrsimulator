// Before/after table from play.mjs lines labelled <prefix>-main and <prefix>-fix (a disturbed run that was repeated
// is kept in the file and counted in the last column; use --clean to leave disturbed runs out):
//   node tools/perf/compare.mjs runs.jsonl [prefix]
import fs from 'node:fs';
const [file, prefix = 'final'] = process.argv.slice(2);
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !process.argv.includes('--clean') || r.otherSlotBusy !== 'yes');
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const sec = (v) => (v / 1000).toFixed(1);
const cell = (g, k) => g.length ? `${sec(med(g.map((r) => r[k])))} (${sec(Math.min(...g.map((r) => r[k])))}-${sec(Math.max(...g.map((r) => r[k])))})` : '-';
const pct = (a, b) => (a && b ? `${(((b - a) / a) * 100).toFixed(0)} %` : '-');
console.log('| viewport | profile | runs main/fix | nav -> start usable, s: main / fix | press -> first play frame, s: main / fix | **nav -> first play frame, s: main / fix** | change | bytes before it, MB: main / fix | requests | page errors | other slot busy |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const vp of ['phone', 'desktop']) for (const pr of ['fast', 'cpu4', 'cpu4net']) {
  const m = rows.filter((r) => r.label === `${prefix}-main` && r.vp === vp && r.profile === pr);
  const f = rows.filter((r) => r.label === `${prefix}-fix` && r.vp === vp && r.profile === pr);
  if (!m.length && !f.length) continue;
  const mm = m.length ? med(m.map((r) => r.playFrame)) : 0, fm = f.length ? med(f.map((r) => r.playFrame)) : 0;
  const busy = [...m, ...f].filter((r) => r.otherSlotBusy === 'yes' || (!r.otherSlotBusy && (r.slotsBefore || '').includes('busy'))).length;
  const err = [...m, ...f].reduce((s, r) => s + (r.errors || 0) + (r.consoleErrors || 0), 0);
  console.log(`| ${vp} | ${pr} | ${m.length}/${f.length} | ${cell(m, 'startUsable')} / ${cell(f, 'startUsable')} | ${cell(m, 'play')} / ${cell(f, 'play')} | **${cell(m, 'playFrame')} / ${cell(f, 'playFrame')}** | **${pct(mm, fm)}** | ${m.length ? (med(m.map((r) => r.bytes)) / 1e6).toFixed(2) : '-'} / ${f.length ? (med(f.map((r) => r.bytes)) / 1e6).toFixed(2) : '-'} | ${m.length ? med(m.map((r) => r.requests)) : '-'} / ${f.length ? med(f.map((r) => r.requests)) : '-'} | ${err} | ${busy} of ${m.length + f.length} runs |`);
}
