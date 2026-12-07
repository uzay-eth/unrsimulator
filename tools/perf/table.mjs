// Median and spread per viewport x profile from play.mjs lines:  node tools/perf/table.mjs runs.jsonl [label]
import fs from 'node:fs';
const [file, label] = process.argv.slice(2);
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !label || r.label === label);
const groups = new Map();
for (const r of rows) { const k = `${r.vp} ${r.profile}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const sec = (v) => (v / 1000).toFixed(1);
const f = (a) => `${sec(med(a))} (${sec(Math.min(...a))}-${sec(Math.max(...a))})`;
console.log('| viewport | profile | runs | nav -> start usable, s | press -> first play frame, s | nav -> first play frame, s | bytes before first play frame | long tasks to play (count / total s / max s) | other slot busy |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const [k, g] of groups) {
  const [vp, pr] = k.split(' ');
  const lt = `${med(g.map((r) => r.longTasks.count))} / ${sec(med(g.map((r) => r.longTasks.totalMs)))} / ${sec(med(g.map((r) => r.longTasks.max)))}`;
  const busy = g.map((r) => (r.slotsBefore || '?').includes('busy') ? 'yes' : r.slotsBefore ? 'no' : '?').join(',');
  console.log(`| ${vp} | ${pr} | ${g.length} | ${f(g.map((r) => r.startUsable))} | ${f(g.map((r) => r.play))} | ${f(g.map((r) => r.playFrame))} | ${(med(g.map((r) => r.bytes)) / 1e6).toFixed(2)} MB | ${lt} | ${busy} |`);
}
