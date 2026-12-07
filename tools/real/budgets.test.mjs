import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { assetStamp, verifyAssets } from './assets.mjs';
import { createHash } from 'node:crypto';
import { buildInventory, measureBudgets, wireBody } from './budgets.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unr-budgets-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dist = path.join(root, 'dist'), assets = path.join(root, 'ASSETS.md');
  const put = (file, body) => {
    const dest = path.join(dist, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
  };
  const real = 'src/real/skin.js', realm = 'src/realm/skin.js';
  const manifest = {
    'index.html': { file: 'assets/main.js', isEntry: true, dynamicImports: [realm, real], imports: ['_shared.js'] },
    [realm]: { file: 'assets/realm.js', imports: ['index.html'], css: ['assets/shared.css'] },
    [real]: { file: 'assets/real.js', imports: ['index.html'], dynamicImports: ['src/real/deferred.js'], css: ['assets/shared.css'] },
    'src/real/deferred.js': { file: 'assets/deferred.js', css: ['assets/deferred.css'], assets: ['assets/deferred.webp'] },
    '_shared.js': { file: 'assets/shared.js', css: ['assets/shared.css'] },
  };
  const save = () => put('.vite/manifest.json', JSON.stringify(manifest));
  save();
  for (const item of Object.values(manifest)) {
    for (const file of [item.file, ...(item.css ?? []), ...(item.assets ?? [])]) put(file, file);
  }
  for (const file of ['index.html', 'data/world.json']) put(file, file);
  function setRows(rows) {
    fs.writeFileSync(assets, rows.map(([file, tiers, bytes, hash = 'sha']) => `| ${file} | https://example.org/image | CC0 | author | ${hash} | ${bytes} | conversion | ${tiers} |`).join('\n'));
  }
  setRows([]);
  return { manifest, save, put, real, dist, assets, setRows };
}

test('separates lazy closures (including CSS/assets), but keeps shared files in the baseline', t => {
  const { dist, assets, put, setRows } = fixture(t);
  put('real/high.glb', Buffer.alloc(2048));
  put('real/low.webp', Buffer.alloc(200));
  setRows([['`public/real/high.glb`', 'high, medium', 2048], ['public/real/low.webp', 'low', 200]]);
  const { realOnly, realmOnly, files } = buildInventory(dist, assets);
  assert.deepEqual([...realOnly].sort(), ['assets/deferred.css', 'assets/deferred.js', 'assets/deferred.webp', 'assets/real.js']);
  assert.deepEqual([...realmOnly], ['assets/realm.js']);
  const baseline = ['index.html', 'data/world.json', 'assets/main.js', 'assets/shared.js', 'assets/shared.css'];
  const length = files => files.reduce((n, file) => n + file.length, 0);
  const sizes = measureBudgets(dist, assets);
  assert.equal(sizes.common, length(baseline));
  assert.equal(sizes.realCode, length([...realOnly]));
  assert.equal(sizes.legacy, [...baseline, ...realmOnly].reduce((n, file) => n + gzipSync(file, { level: 9 }).length, 0));
  assert.deepEqual(sizes.tierAssets, { high: 2048, medium: 2048, low: 200 });
  assert.equal(sizes.total.low, sizes.common + sizes.realCode + 200);
  assert(!files.has('.vite/manifest.json'));
});

test('rejects eager Real code and missing, stale or invalid tier records', t => {
  const { manifest, save, real, dist, assets, put, setRows } = fixture(t);
  manifest['index.html'].imports.push(real);
  save();
  assert.throws(() => buildInventory(dist, assets), /must be lazy/);
  manifest['index.html'].imports.pop();
  save();
  put('real/example.webp', 'example');
  assert.throws(() => buildInventory(dist, assets), /Missing tier row/);
  setRows([['public/real/example.webp', 'max', 7]]);
  assert.throws(() => buildInventory(dist, assets), /tier list/);
  setRows([['public/real/example.webp', 'low', 8]]);
  assert.throws(() => measureBudgets(dist, assets), /ASSETS.md bytes/);
  setRows([['public/real/not-shipped.webp', 'low', 7]]);
  assert.throws(() => buildInventory(dist, assets), /Missing dist file/);
});

test('uses production gzip threshold; already-packed formats count at raw size', () => {
  assert.equal(wireBody('data.bin', Buffer.alloc(1023)).gzip, false);
  assert.equal(wireBody('data.bin', Buffer.alloc(1024)).gzip, true);
  assert.equal(wireBody('asset.webp', Buffer.alloc(1024)).gzip, false);
  assert.equal(wireBody('asset.glb', Buffer.alloc(1024)).body.length, 1024);
});

test('whole-tier CLI limit fails even when the legacy build remains under budget', t => {
  const { dist, assets, put, setRows } = fixture(t);
  const bytes = 20_000_000;
  put('real/too-big.glb', Buffer.alloc(bytes));
  setRows([['public/real/too-big.glb', 'low', bytes]]);
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./budgets.mjs', import.meta.url)), dist, assets], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /low exceeds budget/);
  assert.doesNotMatch(run.stderr, /legacy exceeds budget/);
});

test('changing real texture bytes requires a new catalog and published directory', t => {
  const { dist, assets, put, setRows } = fixture(t);
  const source = path.join(path.dirname(dist), 'public/real');
  fs.mkdirSync(source, { recursive: true });
  let oldStamp;
  for (const bytes of ['first', 'later']) {
    const file = 'texture.webp';
    fs.writeFileSync(path.join(source, file), bytes);
    if (oldStamp) {
      assert.throws(() => verifyAssets(fs.readFileSync(assets, 'utf8'), source), /differs from credit/);
      fs.rmSync(path.join(dist, 'real'), { recursive: true });
    }
    const hash = createHash('sha256').update(bytes).digest('hex');
    setRows([['public/real/' + file, 'low', bytes.length, hash]]);
    const catalog = fs.readFileSync(assets, 'utf8');
    verifyAssets(catalog, source);
    const stamp = assetStamp(catalog);
    assert.notEqual(stamp, oldStamp);
    const directory = `real/${stamp}/`;
    put(directory + file, bytes);
    put('.vite/real-assets.json', JSON.stringify({ directory }));
    assert(buildInventory(dist, assets).rows.has(directory + file));
    if (oldStamp) {
      put('.vite/real-assets.json', JSON.stringify({ directory: `real/${oldStamp}/` }));
      assert.throws(() => buildInventory(dist, assets), /catalog digest/);
    }
    oldStamp = stamp;
  }
});
