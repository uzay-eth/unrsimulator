// Place names the player reads (the 3D labels, the name under the round map, search, the start screen's tour) come from
// public/data/world.json, which is built from OpenStreetMap. A misspelling there is on screen everywhere (issue #178).
// docs/DATA-AUDIT.md section 2c lists the map source's known name differences; this guards the ones corrected in the data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const world = JSON.parse(fs.readFileSync(new URL('../../../public/data/world.json', import.meta.url), 'utf8'));
const names = [...world.buildings, ...world.places].map((x) => x.name).filter(Boolean);

test('the memorial on the Quad is the Distinguished Nevadans Memorial, as a building and as a place', () => {
  assert.equal(names.filter((n) => /Distinguised/i.test(n)).length, 0, 'the misspelling "Distinguised" is gone');
  const b = world.buildings.find((x) => x.id === 'w354410266'), p = world.places.find((x) => x.ref === 'w354410266');
  assert.equal(b && b.name, 'Distinguished Nevadans Memorial');
  assert.equal(p && p.name, 'Distinguished Nevadans Memorial');
});
