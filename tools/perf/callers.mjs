// Who calls a hot function: self time of nodes matching file:line:col, summed per caller chain (3 frames up).
//   node tools/perf/callers.mjs <file.cpuprofile> <functionName|file:line:col> [--depth 3]
import fs from 'node:fs';
const argv = process.argv.slice(2);
const [file, want] = argv; const depth = Number(argv[argv.indexOf('--depth') + 1] || 3);
const p = JSON.parse(fs.readFileSync(file, 'utf8'));
const byId = new Map(p.nodes.map((n) => [n.id, n])); const parent = new Map();
for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
const tag = (n) => { const f = n.callFrame; return `${f.functionName || '(anon)'} ${f.url.replace(/^.*\//, '')}:${f.lineNumber + 1}:${f.columnNumber + 1}`; };
const self = new Map();
for (let i = 0; i < p.samples.length; i++) { const dt = (p.timeDeltas[i + 1] ?? 0) / 1000; self.set(p.samples[i], (self.get(p.samples[i]) || 0) + dt); }
const agg = new Map();
for (const [id, ms] of self) {
  const n = byId.get(id); if (!tag(n).includes(want)) continue;
  const chain = []; let q = parent.get(id);
  for (let d = 0; d < depth && q != null; d++) { chain.push(tag(byId.get(q))); q = parent.get(q); }
  const k = chain.join('  <-  '); agg.set(k, (agg.get(k) || 0) + ms);
}
for (const [k, v] of [...agg].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(v.toFixed(0).padStart(7), 'ms ', k);
