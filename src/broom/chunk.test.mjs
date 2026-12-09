// The Broom Master is one lazy chunk that a build without VITE_BROOM_UPGRADES=1 does not contain
// (docs/designs/broom-master.md section 7, "Bundle"). A bundler keeps a module out of a build only when nothing the
// build reaches imports it, so this test reads the sources: the one way into src/broom/ from outside is the guarded
// dynamic import in src/main.js; the one file of src/broom/ that other code may import directly is the table of
// wood looks, which the broom's drawing code in src/fly/ reads (it travels with the flight chunk in every build).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : /\.(js|mjs)$/.test(e.name) && !/\.test\.m?js$/.test(e.name) ? [p] : [];
});
/** Every module path a file imports or re-exports, static or dynamic: [spec, dynamic]. */
function imports(text) {
  const out = [];
  for (const m of text.matchAll(/(?:^|[\s;])(?:import|export)\s[^'"()]*?from\s*['"]([^'"]+)['"]/g)) out.push([m[1], false]);
  for (const m of text.matchAll(/(?:^|[\s;])import\s*['"]([^'"]+)['"]/g)) out.push([m[1], false]);
  for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push([m[1], true]);
  return out;
}

test('nothing outside src/broom imports it, except the guarded lazy import in src/main.js and the wood looks in src/fly', () => {
  const into = [];
  for (const f of files(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join('/');
    if (rel.startsWith('broom/')) continue;
    for (const [spec, dynamic] of imports(fs.readFileSync(f, 'utf8'))) {
      if (!spec.startsWith('.')) continue;
      const target = path.relative(SRC, path.resolve(path.dirname(f), spec)).split(path.sep).join('/');
      if (target.startsWith('broom/')) into.push(`${rel} -> ${target}${dynamic ? ' (lazy)' : ''}`);
    }
  }
  assert.deepEqual(into.sort(), ['fly/broom.js -> broom/woods-look.js', 'fly/vfx.js -> broom/woods-look.js', 'main.js -> broom/index.js (lazy)']);
});

test('the lazy import is behind the build switch, so a build without it drops the chunk', () => {
  const main = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  assert.equal(main.split("import('./broom/index.js')").length, 2, 'src/main.js has the lazy import once');
  assert.match(main, /import\.meta\.env\.VITE_BROOM_UPGRADES === '1'\s*\?\s*\(\)\s*=>\s*import\('\.\/broom\/index\.js'\)\s*:\s*null/);
});

test('the wood looks pull nothing else of src/broom into the flight chunk', () => {
  const looks = fs.readFileSync(path.join(SRC, 'broom/woods-look.js'), 'utf8');
  const local = imports(looks).map(([s]) => s).filter((s) => s.startsWith('./'));
  assert.deepEqual(local, []);
});
