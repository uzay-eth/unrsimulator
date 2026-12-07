import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function assetStamp(catalog) {
  return createHash('sha256').update(catalog).digest('hex');
}

export function verifyAssets(catalog, directory) {
  const rows = new Map();
  for (const line of catalog.split('\n')) {
    if (!line.startsWith('|')) continue;
    const [file, url, licence, author, hash, bytes, changes, tiers, ...extra] =
      line.slice(1, line.lastIndexOf('|')).split('|').map(s => s.trim());
    if (file === 'Path' || file === '---') continue;
    if (rows.has(file) || extra.length || !/^https?:\/\//.test(url) || !licence || !author || !changes ||
        !tiers?.split(',').every(t => ['high','medium','low'].includes(t.trim()))) throw Error('Invalid asset credit: ' + line);
    rows.set(file, {hash, bytes});
  }
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(file); continue; }
      const source = 'public/real/' + path.relative(directory, file);
      const row = rows.get(source);
      if (!row) throw Error('Missing ASSETS.md row: ' + file);
      const data = fs.readFileSync(file);
      if (String(data.length) !== row.bytes || createHash('sha256').update(data).digest('hex') !== row.hash)
        throw Error('Asset differs from credit: ' + file);
      rows.delete(source);
    }
  }
  if (fs.existsSync(directory)) walk(directory);
  if (rows.size) throw Error('Missing shipped assets: ' + [...rows.keys()].join(', '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyAssets(fs.readFileSync('ASSETS.md', 'utf8'), 'public/real');
  console.log('Real asset credits verified.');
}
