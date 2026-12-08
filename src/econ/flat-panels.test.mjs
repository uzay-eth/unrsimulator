// One look, flat panels: no carved-wood tone rules, nothing blurred behind a panel, and ECON's panel colour, border,
// radius and shadow are the game's shared panel tokens (src/ui/ui.css), read and never defined.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('./', import.meta.url);
const OWN = readdirSync(DIR).filter((f) => /\.(css|js)$/.test(f) && !/\.test\./.test(f));
const FORBIDDEN = /mmo-theme-a|ornate|carved|parchment|backdrop-filter|blur\(/;

test('no wood tone, no ornate rule, no backdrop-filter and no blur in ECON\'s own CSS and JS', () => {
  assert.ok(OWN.includes('econ.css') && OWN.includes('inventory.js'));
  const hits = [];
  for (const f of OWN) readFileSync(new URL(f, DIR), 'utf8').split('\n').forEach((l, i) => { if (FORBIDDEN.test(l)) hits.push(`${f}:${i + 1}: ${l.trim()}`); });
  assert.deepEqual(hits, []);
});

// the shared panel tokens (src/ui/ui.css .unr-ui): ECON reads them and never defines one
const SHARED = ['--panel-bg', '--panel-bg-hi', '--panel-border', '--panel-radius', '--panel-radius-sm', '--panel-shadow'];
const UI = readFileSync(new URL('../ui/ui.css', DIR), 'utf8');
const shared = Object.fromEntries(SHARED.map((n) => [n, new RegExp(`${n}:\\s*([^;]+);`).exec(UI)?.[1].trim()]));

test('src/ui/ui.css defines the shared panel tokens ECON reads', () => {
  for (const n of SHARED) assert.ok(shared[n], `${n} in src/ui/ui.css`);
});

for (const f of ['econ.css', 'market.css']) {
  test(`${f}: the panel colour, border, radius and shadow are the shared tokens, read with their values as the fallback`, () => {
    const css = readFileSync(new URL(f, DIR), 'utf8');
    for (const n of SHARED) assert.doesNotMatch(css, new RegExp(`(^|[;{\\s])${n}\\s*:`), `${f} defines ${n}`);
    const tok = (name) => { const m = new RegExp(`${name}:\\s*([^;]+);`).exec(css); assert.ok(m, name); return m[1].trim(); };
    for (const [e, n] of [['--e-bg', '--panel-bg'], ['--e-bg-hi', '--panel-bg-hi'], ['--e-line', '--panel-border'], ['--e-r', '--panel-radius'], ['--e-rs', '--panel-radius-sm'], ['--e-shadow', '--panel-shadow']]) {
      assert.equal(tok(e), `var(${n}, ${shared[n]})`, `${f}: ${e}`);
    }
  });
}
