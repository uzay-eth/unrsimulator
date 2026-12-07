// Self time per function and per file from a V8 .cpuprofile (Chrome DevTools format).
//   node tools/perf/topfns.mjs <file> [--top 40] [--from ms --to ms]   (ms relative to the profile's first sample)
import fs from 'node:fs';
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const p = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
const top = Number(opt('--top', '40')), from = Number(opt('--from', '-1')), to = Number(opt('--to', '1e12'));
const byId = new Map(p.nodes.map((n) => [n.id, n]));
const self = new Map(), files = new Map();
let t = p.startTime, total = 0;
for (let i = 0; i < p.samples.length; i++) {
  t += p.timeDeltas[i];
  const ms = (t - p.startTime) / 1000;
  if (ms < from || ms > to) continue;
  const dt = (p.timeDeltas[i + 1] ?? 0) / 1000;
  const n = byId.get(p.samples[i]); const f = n.callFrame;
  const file = f.url ? f.url.replace(/^.*\//, '') : `(${f.functionName || 'native'})`;
  const key = `${f.functionName || '(anon)'} ${file}:${f.lineNumber + 1}:${f.columnNumber + 1}`;
  self.set(key, (self.get(key) || 0) + dt); files.set(file, (files.get(file) || 0) + dt); total += dt;
}
const fmt = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => `${v.toFixed(0).padStart(7)} ms ${(100 * v / total).toFixed(1).padStart(5)}%  ${k}`).join('\n');
console.log(`total sampled ${total.toFixed(0)} ms\n-- by file --\n${fmt(files)}\n-- by function (self) --\n${fmt(self)}`);
