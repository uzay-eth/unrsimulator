// Payload report for dist/: raw and gzip bytes per file and in total (what a first visit downloads).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const root = process.argv[2] || 'dist';
const rows = [];
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else { const b = fs.readFileSync(p); rows.push({ file: path.relative(root, p), raw: b.length, gzip: zlib.gzipSync(b, { level: 9 }).length }); }
  }
})(root);
rows.sort((a, b) => b.gzip - a.gzip);
const kb = (n) => (n / 1024).toFixed(1).padStart(8) + ' KB';
for (const r of rows) console.log(kb(r.raw), kb(r.gzip), ' ', r.file);
const t = rows.reduce((s, r) => ({ raw: s.raw + r.raw, gzip: s.gzip + r.gzip }), { raw: 0, gzip: 0 });
console.log(kb(t.raw), kb(t.gzip), '  TOTAL (budget: 8192 KB gzip)');
