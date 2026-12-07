// docs/fix/C/splat: buildSplatMap (src/real/ground/terrain.js) must create its 2D canvases with
// { willReadFrequently: true }. Without it the splat map still builds and every other test passes, only seconds slower,
// so the option is checked in the source here. buildSplatMap is not exported and needs a real canvas to run.
//   node --test tools/perf/splat-context.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../../src/real/ground/terrain.js', import.meta.url), 'utf8');

function buildSplatMapSource() {
  const start = src.indexOf('function buildSplatMap(');
  assert.notEqual(start, -1, 'function buildSplatMap not found in src/real/ground/terrain.js');
  const end = src.indexOf('\n}', start);
  assert.notEqual(end, -1, 'end of buildSplatMap not found');
  return src.slice(start, end);
}

test('every 2D context in buildSplatMap is created with willReadFrequently', () => {
  const calls = [...buildSplatMapSource().matchAll(/getContext\(([^)]*)\)/g)].map((m) => m[1].trim());
  assert.ok(calls.length > 0, 'no getContext call found in buildSplatMap');
  for (const args of calls) assert.match(args, /^'2d',\s*\{\s*willReadFrequently:\s*true\s*\}$/, `getContext(${args})`);
});
