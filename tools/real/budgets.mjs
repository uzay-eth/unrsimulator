// Usage: node tools/real/budgets.mjs [dist] [ASSETS.md]
// Run after the asset provenance/validation check and `vite build --manifest`.
import assert from 'node:assert/strict';
import { assetStamp } from './assets.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

export const tiers = ['high', 'medium', 'low'];
export const limits = { legacy: 8192 * 1024, play: 8_000_000, high: 45_000_000, medium: 45_000_000, low: 20_000_000 };
const skinEntries = { real: 'src/real/skin.js', realm: 'src/realm/skin.js' };

function filesIn(root, prefix = '') {
  return fs.readdirSync(path.join(root, prefix), { withFileTypes: true }).flatMap(entry => {
    const file = `${prefix}${entry.name}`;
    if (entry.isDirectory()) return entry.name === '.vite' && !prefix ? [] : filesIn(root, `${file}/`);
    assert(entry.isFile(), `Unexpected file type in dist: ${file}`);
    return [file];
  });
}

function catalog(text, directory) {
  const rows = new Map();
  for (const line of text.split(/\r?\n/)) {
    const cols = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(col => col.trim().replace(/^`([^`]+)`$/, '$1'));
    if (!cols[0]?.startsWith('public/real/')) continue;
    const [source, , , , , rawSize, , list] = cols;
    const file = directory + source.slice('public/real/'.length);
    const selected = list?.split(',').map(t => t.trim());
    assert(cols.length === 8 && /^\d+$/.test(rawSize) && selected?.every(t => tiers.includes(t)), `Expected bytes and high,medium,low tier list in ASSETS.md row for ${source}`);
    assert(!rows.has(file), `Duplicate ASSETS.md row for ${source}`);
    rows.set(file, { bytes: Number(rawSize), tiers: selected });
  }
  return rows;
}

// Follow imports in both directions of the accounting partition, not by filename heuristics:
// a real chunk can statically import a common chunk (including index.html), whose own dynamic
// imports must not make Realm real-only. Files referenced by both graphs are shared.
function graph(manifest, roots, skip = new Set(), eagerOnly = false) {
  const keys = new Set(), files = new Set();
  function visit(key) {
    if (keys.has(key) || skip.has(key)) return;
    const record = manifest[key];
    assert(record?.file, `Missing Vite manifest record: ${key}`);
    keys.add(key);
    for (const file of [record.file, ...(record.css ?? []), ...(record.assets ?? [])]) files.add(file);
    for (const dep of record.imports ?? []) visit(dep);
    if (!eagerOnly) for (const dep of record.dynamicImports ?? []) visit(dep);
  }
  roots.forEach(visit);
  return { keys, files };
}

export function buildInventory(dist = 'dist', assets = 'ASSETS.md') {
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8'));
  assert(manifest['index.html']?.isEntry, 'Expected index.html entry in Vite manifest');
  const entries = Object.keys(manifest).filter(key => manifest[key].isEntry);
  const eager = graph(manifest, entries, new Set(), true);
  const all = graph(manifest, entries);
  const without = (skin) => graph(manifest, entries, new Set([skinEntries[skin]])).files;
  const exclusive = (skin) => {
    const other = without(skin);
    return new Set([...all.files].filter(file => !other.has(file)));
  };
  const realOnly = exclusive('real');
  const realmOnly = exclusive('realm');
  assert(all.keys.has(skinEntries.real), 'Expected reachable src/real/skin.js in Vite manifest');
  assert(!eager.keys.has(skinEntries.real), 'Real skin entry must be lazy, not an eager import or entry');
  const realEntry = manifest[skinEntries.real].file;
  assert(realOnly.has(realEntry), 'Real skin entry output is shared with a non-real entry');
  for (const file of realOnly) assert(!eager.files.has(file), `Real-only output is eager: ${file}`);
  const credits = fs.readFileSync(assets, 'utf8');
  const versioned = `real/${assetStamp(credits)}/`;
  // Historical packs contain the same catalog with unversioned public paths.
  const directoryManifest = path.join(dist, '.vite/real-assets.json');
  let directory = 'real/';
  if (fs.existsSync(directoryManifest)) {
    directory = JSON.parse(fs.readFileSync(directoryManifest, 'utf8')).directory;
    assert.equal(directory, versioned, 'Real asset directory differs from the asset catalog digest');
  }
  const rows = catalog(credits, directory);
  const files = new Set(filesIn(dist));
  for (const file of [...all.files, ...rows.keys()]) assert(files.has(file), `Missing dist file: ${file}`);
  for (const file of files) {
    if (file.startsWith('real/')) assert(rows.has(file), `Missing tier row in ASSETS.md: public/${file}`);
  }
  return { files, rows, realOnly, realmOnly, realEntry };
}

// Match the production nginx compression types / level / minimum in
// deploy/files/nginx-unrsim.conf.in. WebP, GLB, etc. are counted at raw size.
const gzipExtensions = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.bin']);
export function wireBody(file, body) {
  const gzip = body.length >= 1024 && gzipExtensions.has(path.extname(file));
  return { body: gzip ? gzipSync(body, { level: 5 }) : body, gzip };
}

export function measureBudgets(dist = 'dist', assets = 'ASSETS.md') {
  const { files, rows, realOnly, realmOnly } = buildInventory(dist, assets);
  const sizes = { legacy: 0, common: 0, realCode: 0, tierAssets: Object.fromEntries(tiers.map(t => [t, 0])) };
  for (const file of files) {
    const data = fs.readFileSync(path.join(dist, file));
    const row = rows.get(file);
    if (!row && !realOnly.has(file)) sizes.legacy += gzipSync(data, { level: 9 }).length;
    if (realmOnly.has(file) && !realOnly.has(file) && !row) continue;
    const bytes = wireBody(file, data).body.length;
    if (row) {
      assert.equal(data.length, row.bytes, `ASSETS.md bytes for public/${file}`);
      for (const tier of new Set(row.tiers)) sizes.tierAssets[tier] += bytes;
    } else if (realOnly.has(file)) {
      sizes.realCode += bytes;
    } else {
      // Count the common deployment baseline conservatively (including its optional
      // code and public files), even if this particular cold visit will not fetch it.
      sizes.common += bytes;
    }
  }
  return {
    ...sizes,
    total: Object.fromEntries(tiers.map(t => [t, sizes.common + sizes.realCode + sizes.tierAssets[t]])),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const sizes = measureBudgets(...process.argv.slice(2));
    console.log(JSON.stringify({ unit: 'bytes', ...sizes, limits }, null, 2));
    for (const [kind, bytes] of Object.entries({ legacy: sizes.legacy, ...sizes.total })) {
      if (bytes > limits[kind]) {
        console.error(`${kind} exceeds budget: ${bytes} > ${limits[kind]} bytes`);
        process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
