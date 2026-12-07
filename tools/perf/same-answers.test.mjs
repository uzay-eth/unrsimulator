// docs/fix/C: the faster load code gives the same answers as the code it replaced, on the real world data, and
// index.html hints nothing a visitor can switch off.
//   node --test tools/perf/same-answers.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { inside } from '../../src/world/roads.js';
import { createSpotBlocker, spotCandidates } from '../../src/world/spotgrid.js';
import { hintTags, SWITCHABLE, BUILD_ONLY } from './preload.mjs';
import { checkHints } from './hints-check.mjs';
import os from 'node:os';
import path from 'node:path';

const world = JSON.parse(fs.readFileSync('public/data/world.json', 'utf8'));

// the plain even-odd test inside() used before (and still uses for small rings)
function insidePlain(ring, x, z) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

test('inside() on big rings answers as the plain loop (random, vertex and edge-midpoint spots)', () => {
  const rings = [...world.areas.flatMap((a) => [a.ring, ...(a.holes || [])]), ...world.buildings.map((b) => b.fp), world.meta.campus]
    .filter((r) => r && r.length >= 256);
  assert.ok(rings.length >= 2, 'expected the river and the campus outline at least');
  let checked = 0, insideCount = 0;
  for (const ring of rings) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const pts = [];
    for (let k = 0; k < 3000; k++) pts.push([x0 - 5 + rnd() * (x1 - x0 + 10), z0 - 5 + rnd() * (z1 - z0 + 10)]);
    for (let i = 0; i < ring.length; i += Math.max(1, Math.floor(ring.length / 1500))) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      pts.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [a[0] + 0.01, a[1]], [a[0], a[1] - 0.01]);
    }
    pts.push([NaN, 0], [0, NaN], [x0, z1 + 1], [x1, z0 - 1], [x0, z0], [x1, z1]);
    for (const [x, z] of pts) {
      const want = insidePlain(ring, x, z);
      assert.equal(inside(ring, x, z), want, `ring of ${ring.length} at ${x},${z}`);
      checked++; if (want) insideCount++;
    }
  }
  assert.ok(insideCount > 1000 && checked - insideCount > 1000, 'both answers were exercised');
});

// src/world/spotgrid.js against the scan src/real/ground/trees.js did on main (with the plain inside())
test('tree-tuft spot grid answers as the plain scan over every candidate', () => {
  const cand = spotCandidates(world);
  const plain = (x, z) => {
    for (const b of cand.bBoxes) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && insidePlain(b.fp, x, z)) return true;
    for (const a of cand.wBoxes) if (x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1 && insidePlain(a.ring, x, z)) return true;
    for (const [ax, az, bx, bz, rw] of cand.roadSegs) {
      if (x < Math.min(ax, bx) - rw || x > Math.max(ax, bx) + rw || z < Math.min(az, bz) - rw || z > Math.max(az, bz) + rw) continue;
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      if (Math.hypot(ax + dx * t - x, az + dz * t - z) < rw) return true;
    }
    return false;
  };
  const blocked = createSpotBlocker(cand);
  const pts = [];
  for (let k = 0; k < 6000; k++) pts.push([-700 + rnd() * 1400, -1200 + rnd() * 2300]); // where tufts go
  for (let k = 0; k < 600; k++) pts.push([-1150 + rnd() * 2300, -1600 + rnd() * 3200]); // whole world, outside the grid box too
  for (const b of cand.bBoxes.slice(0, 400)) pts.push([b.x0, b.z0], [b.x1, b.z1], [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2], b.fp[0]);
  for (const [ax, az, bx, bz, rw] of cand.roadSegs.slice(0, 600)) pts.push([ax, az], [bx + rw * 0.99, bz], [(ax + bx) / 2, (az + bz) / 2 + rw]);
  for (const v of [-800, -784, 0, 16, 784, 800, 816]) pts.push([v, 0], [0, v], [v, v]); // grid cell and box edges
  pts.push([NaN, 0], [0, NaN], [Infinity, 0], [0, -Infinity]);
  let yes = 0;
  for (const [x, z] of pts) { const w = plain(x, z); assert.equal(blocked(x, z), w, `spot ${x},${z}`); if (w) yes++; }
  assert.ok(yes > 500 && pts.length - yes > 500, 'both answers were exercised');
});

// the water mask (src/engine/engine.js buildWaterMask) against the row-by-row scan it replaced
test('water mask is the same bit for bit as the old full scan', () => {
  const src = fs.readFileSync('src/engine/engine.js', 'utf8');
  const body = src.slice(src.indexOf('  buildWaterMask() {'), src.indexOf('  waterAt(x, z) {')).replace('buildWaterMask()', 'function buildWaterMask()');
  const build = new Function(body + '; return buildWaterMask;')();
  const water = world.areas.filter((a) => a.kind === 'water').map((a) => {
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of a.ring) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
    return { ring: a.ring, holes: a.holes || [], bb: [minx, minz, maxx, maxz] };
  });
  const self = { world, _water: water };
  build.call(self);
  const b = world.meta.bounds, C = 2;
  const nx = Math.ceil((b.maxX - b.minX) / C), nz = Math.ceil((b.maxZ - b.minZ) / C);
  const mask = new Uint8Array(nx * nz);
  const xs = [];
  for (let j = 0; j < nz; j++) {
    const z = b.minZ + (j + 0.5) * C;
    for (const w of water) {
      if (z < w.bb[1] || z > w.bb[3]) continue;
      xs.length = 0;
      for (const ring of [w.ring, ...w.holes]) {
        for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
          const [x1, z1] = ring[i], [x2, z2] = ring[k];
          if ((z1 > z) !== (z2 > z)) xs.push(x1 + ((z - z1) / (z2 - z1)) * (x2 - x1));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - b.minX) / C - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - b.minX) / C - 0.5));
        for (let i = i0; i <= i1; i++) mask[j * nx + i] = 1;
      }
    }
  }
  assert.equal(self._waterMask.nx, nx);
  assert.equal(self._waterMask.nz, nz);
  assert.ok(mask.some((v) => v === 1));
  assert.deepEqual(self._waterMask.mask, mask);
});

// tools/perf/preload.mjs: index.html is the same for every URL, so a feature a URL parameter can switch off must have no
// hint at all (else ?life=0 & co. would still download it). A bundle shaped like the public build's.
test('index.html hints nothing of a feature a URL parameter can switch off', () => {
  const chunk = (fileName, id, imports = [], css = []) => ({ type: 'chunk', fileName, facadeModuleId: id && '/repo/' + id, imports, isEntry: false, viteMetadata: { importedCss: new Set(css) } });
  const bundle = {};
  const put = (c) => { bundle[c.fileName] = c; };
  put({ ...chunk('assets/main.js', null), isEntry: true });
  put(chunk('assets/calm.js', 'src/ui/calm/index.js', [], ['assets/calm.css']));
  put(chunk('assets/snow.js', 'src/snow/index.js', [], ['assets/snow.css']));
  put(chunk('assets/fly.js', 'src/fly/index.js', [], ['assets/fly.css']));
  put(chunk('assets/skin-real.js', 'src/real/skin.js'));
  put(chunk('assets/skin-realm.js', 'src/realm/skin.js'));
  put(chunk('assets/game.js', null, [], ['assets/game.css']));
  put(chunk('assets/paintn.js', 'src/paintn/index.js', ['assets/game.js']));
  put(chunk('assets/life.js', 'src/life/index.js'));
  put(chunk('assets/august.js', null));
  put(chunk('assets/year.js', 'src/year/index.js', ['assets/august.js'], ['assets/year.css']));
  put(chunk('assets/mmo.js', 'src/mmo/index.js', [], ['assets/mmo.css']));
  put(chunk('assets/pwa.js', 'src/pwa/index.js', [], ['assets/pwa.css']));
  const pub = { VITE_WORLD_SKIN: 'real', VITE_SNOWBALL: '1', VITE_PHOTO_MODE: '1', VITE_LIFE: '1', VITE_UI_CALM: '1', VITE_BROOM: '1', FIRST_YEAR: '1', FIRST_YEAR_SEPTEMBER: '1', FIRST_YEAR_OCTOBER: '1', VITE_MMO: '1', VITE_PAINT_N: '1', VITE_PWA: '1' };
  const hrefs = (env) => hintTags(bundle, env, ['world.json']).filter((t) => t.tag === 'link').map((t) => t.attrs['data-href'].replace('./', ''));
  const got = hrefs(pub);
  // the build-only features are hinted, with what they import
  for (const f of ['assets/year.js', 'assets/august.js', 'assets/year.css', 'assets/mmo.js', 'assets/mmo.css', 'assets/pwa.js', 'assets/pwa.css', 'data/world.json']) assert.ok(got.includes(f), f);
  // every URL-switchable feature: nothing of it, whatever the URL (the page cannot vary with the URL)
  const own = { 'calm start screen and HUD': ['assets/calm.js', 'assets/calm.css'], 'snowball fight': ['assets/snow.js', 'assets/snow.css'], 'broom flight': ['assets/fly.js', 'assets/fly.css'],
    'world skin (real, realm)': ['assets/skin-real.js', 'assets/skin-realm.js'], 'Paint the N': ['assets/paintn.js', 'assets/game.js', 'assets/game.css'], 'campus wildlife': ['assets/life.js'] };
  assert.deepEqual(SWITCHABLE.map((f) => f.feature).sort(), Object.keys(own).sort());
  for (const [feature, files] of Object.entries(own)) for (const f of files) assert.ok(!got.includes(f), `${feature}: ${f} must not be hinted`);
  // build switches off: nothing of the build-only features either
  // 'true' is not on for these (src/config.js takes '1' only)
  assert.deepEqual(hrefs({ ...pub, FIRST_YEAR: 'true', VITE_MMO: 'true', VITE_PWA: 'true' }), ['data/world.json']);
  const off = hrefs({ ...pub, FIRST_YEAR: '0', VITE_MMO: '0', VITE_PWA: '0' });
  assert.deepEqual(off, ['data/world.json']);
  assert.ok(BUILD_ONLY.every((f) => f.entries.length));
});

// tools/perf/hints-check.mjs (end of `npm run build`): a hint outside the page entry and the build-only features fails,
// also a chunk that only two URL-switchable features share
test('hints-check fails a build that hints a URL-switchable feature, also through a shared chunk', () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'hints-'));
  fs.mkdirSync(path.join(dist, '.vite'));
  const manifest = {
    'index.html': { file: 'assets/main.js', isEntry: true, imports: ['_shared-main.js'], dynamicImports: ['src/year/index.js', 'src/snow/index.js', 'src/fly/index.js'] },
    '_shared-main.js': { file: 'assets/shared-main.js' },
    'src/year/index.js': { file: 'assets/year.js', isDynamicEntry: true, imports: ['_august.js'], css: ['assets/year.css'] },
    '_august.js': { file: 'assets/august.js' },
    'src/snow/index.js': { file: 'assets/snow.js', isDynamicEntry: true, imports: ['_both.js'] },
    'src/fly/index.js': { file: 'assets/fly.js', isDynamicEntry: true, imports: ['_both.js'] },
    '_both.js': { file: 'assets/both.js' },
  };
  fs.writeFileSync(path.join(dist, '.vite/manifest.json'), JSON.stringify(manifest));
  // hints as the build writes them since issue #181: inert (data-rel), switched on by the gate script after them
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'assets/gl-gate-0a1b2c3d.js'), '');
  const page = (links) => `<html><head>${links.map(([rel, href]) => (rel === 'stylesheet' ? `<link crossorigin="" rel="${rel}" href="./${href}">` : `<link crossorigin="" data-rel="${rel}" data-href="./${href}">`)).join('')}<script async src="./assets/gl-gate-0a1b2c3d.js"></script></head></html>`;
  const write = (links) => fs.writeFileSync(path.join(dist, 'index.html'), page(links));
  write([['preload', 'data/world.json'], ['modulepreload', 'assets/year.js'], ['modulepreload', 'assets/august.js'], ['preload', 'assets/year.css']]);
  assert.deepEqual(checkHints(dist, ['world.json']).problems, []);
  write([['preload', 'data/world.json'], ['modulepreload', 'assets/both.js']]);
  assert.equal(checkHints(dist, ['world.json']).problems.length, 1, 'a chunk shared only by snow and broom is not allowed');
  write([['modulepreload', 'assets/snow.js'], ['stylesheet', 'assets/x.css']]);
  assert.equal(checkHints(dist, ['world.json']).problems.length, 1);
  fs.rmSync(dist, { recursive: true, force: true });
});
