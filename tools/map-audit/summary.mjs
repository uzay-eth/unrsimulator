// node tools/map-audit/summary.mjs before.json after.json report.md
import fs from 'node:fs';
import path from 'node:path';
const [beforeFile, afterFile, reportFile] = process.argv.slice(2);
if (!reportFile) throw new Error('Expected before JSON, after JSON, and output Markdown');
const before = JSON.parse(fs.readFileSync(beforeFile)),
  after = JSON.parse(fs.readFileSync(afterFile));
const names = {
  unsupported: 'Unsupported surfaces',
  obstructions: 'Obstructing trees and furniture',
  walks: 'Buried walks and missing approach coverage',
  terrain: 'Terrain peaks and hollows',
  buildings: 'Exposed wall bottoms and buried eaves',
  overlap: 'Potential surface flicker',
};
const n = (v) => v.toLocaleString('en-US');
const lines = [
  '# Map audit results',
  '',
  'Each count is a geometry finding. The full map includes the surrounding Reno streets. The campus subset uses the mapped campus boundary.',
  '',
  '| Class | Full map before | Full map after | Campus before | Campus after |',
  '| --- | ---: | ---: | ---: | ---: |',
];
for (const [k, name] of Object.entries(names)) {
  const counts = [
    before.counts[k],
    after.counts[k],
    before.findings[k].filter((f) => f.campus).length,
    after.findings[k].filter((f) => f.campus).length,
  ];
  lines.push('| ' + [name, ...counts.map(n)].join(' | ') + ' |');
}
lines.push(
  '',
  'Positions, nearest places and residual measurements are in the two JSON files. Measurement thresholds, causes and the reasons for remaining findings are in the audit notes.',
  '',
  '[Before](' +
    path.basename(beforeFile) +
    ') · [After](' +
    path.basename(afterFile) +
    ') · [Audit notes](README.md)',
  '',
);
fs.writeFileSync(reportFile, lines.join('\n'));
