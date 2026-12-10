// FIRST_CLASS Menu tile (src/firstclass/menu.js): on and off, order, same list when off, and with ECON's wrapper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withClassesTile, CLASSES_TILE } from './menu.js';
import { escMenuItems, escMenuEconItems } from '../mmo/menu-esc.js';
import { SVG } from '../mmo/ui.js';

const ids = (list) => list.map((it) => it.id);

test('off: the very same list', () => {
  const items = escMenuItems({ hasBag: true, hasMap: true, hasAllTools: true });
  assert.equal(withClassesTile(items, false), items);
  assert.equal(withClassesTile(items, null), items);
  assert.equal(withClassesTile(items, undefined), items);
  assert.equal(withClassesTile(null, true), null);
});

test('on: Classes right after Quests, a windows tile with an icon and no key; the input list is not changed', () => {
  const items = escMenuItems({ hasBag: false, hasMap: true, hasAllTools: false });
  const before = ids(items);
  const on = withClassesTile(items, true);
  assert.notEqual(on, items);
  assert.deepEqual(ids(items), before, 'input untouched');
  assert.deepEqual(ids(on), ['resume', 'character', 'bag', 'quests', 'classes', 'map', 'inventory', 'options', 'blocked', 'help', 'source', 'leave']);
  const tile = on.find((it) => it.id === 'classes');
  assert.deepEqual(tile, { id: 'classes', label: 'Classes', group: 'windows', icon: 'classes', enabled: true });
  assert.equal(tile.key, undefined, 'no key: the tile renders without a kbd hint');
  assert.ok(typeof SVG[tile.icon] === 'string' && SVG[tile.icon].startsWith('<svg'), 'its icon exists');
  assert.notEqual(tile, CLASSES_TILE, 'a fresh object each time');
  // twice is once
  assert.deepEqual(ids(withClassesTile(on, true)), ids(on));
});

test('with ECON: wrapping before escMenuEconItems keeps Classes after Quests, Collection or no Inventory', () => {
  const main = escMenuItems({ hasBag: true, hasMap: true, hasAllTools: true });
  const hunt = escMenuEconItems(withClassesTile(main, true), { hunt: true });
  assert.deepEqual(ids(hunt).filter((id) => ['character', 'bag', 'quests', 'classes', 'map', 'collection', 'inventory'].includes(id)),
    ['character', 'bag', 'quests', 'classes', 'map', 'collection']);
  const noHunt = escMenuEconItems(withClassesTile(main, true), { hunt: false });
  assert.deepEqual(ids(noHunt).filter((id) => hunt.some((x) => x.id === id && x.group === 'windows')), ['character', 'bag', 'quests', 'classes', 'map']);
  // the switch off: ECON's list exactly as today
  assert.deepEqual(escMenuEconItems(withClassesTile(main, false), { hunt: true }), escMenuEconItems(main, { hunt: true }));
});

test('no Quests tile: Classes goes after the last window tile', () => {
  const items = [{ id: 'resume', group: 'primary' }, { id: 'character', group: 'windows' }, { id: 'map', group: 'windows' }, { id: 'help', group: 'system' }];
  assert.deepEqual(ids(withClassesTile(items, true)), ['resume', 'character', 'map', 'classes', 'help']);
});

test('the seam in src/mmo/index.js: wraps escMenuItems, leaves the ECON loop line alone', () => {
  const src = readFileSync(new URL('../mmo/index.js', import.meta.url), 'utf8');
  assert.match(src, /const items = withClassesTile\(escMenuItems\(\{ hasBag, hasMap, hasAllTools \}\), !!api\.academics\?\.firstClass\);/);
  assert.match(src, /for \(const it of \(import\.meta\.env\.VITE_ECON === '1' && api\.econ\?\.active \? escMenuEconItems\(items, \{ hunt: huntActive\(api\) \}\) : items\)\) \{/);
  assert.match(src, /classes: \(\) => \{/);
});
