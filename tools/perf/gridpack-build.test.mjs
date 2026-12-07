// Issue #180: the build side of the packed height grids (tools/build/gridpack.mjs): lossless for the real grids,
// content-addressed names, the served world.json is the original plus `packed`, and index.html's early requests
// (tools/perf/preload.mjs dataFiles) name exactly the files that world.json names.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeGrad, gridSum, readLE16 } from '../../src/world/gradcode.js';
import { packGrid, packedName, packedNames, spliceWorld, writePacked } from '../build/gridpack.mjs';
import { dataFiles } from './preload.mjs';

const worldText = fs.readFileSync('public/data/world.json', 'utf8');
const meta = JSON.parse(worldText).meta;

test('both real grids pack and unpack bit for bit, and pack smaller under gzip', async () => {
  const { gzipSync } = await import('node:zlib');
  for (const key of ['terrain', 'far']) {
    const orig = fs.readFileSync(`public/data/${meta[key].file}`);
    const packed = packGrid(orig, meta[key].nx);
    assert.equal(packed.length, orig.length);
    const back = decodeGrad(readLE16(packed), meta[key].nx);
    assert.ok(Buffer.from(back.buffer).equals(orig), key);
    assert.ok(gzipSync(packed, { level: 5 }).length < gzipSync(orig, { level: 5 }).length, `${key} packs smaller`);
  }
});

test('the built data directory: packed files, and world.json = the original plus a first `packed` key', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridpack-'));
  try {
    for (const f of ['world.json', meta.terrain.file, meta.far.file]) fs.copyFileSync(`public/data/${f}`, path.join(dir, f));
    const packed = writePacked(dir);
    const out = fs.readFileSync(path.join(dir, 'world.json'), 'utf8');
    // a textual splice: the new key first, the rest of the original text unchanged
    const head = `{"packed":${JSON.stringify(packed)},`;
    assert.ok(out.startsWith(head));
    assert.equal(out.slice(head.length), worldText.slice(1));
    const parsed = JSON.parse(out);
    assert.deepEqual(Object.keys(parsed)[0], 'packed');
    delete parsed.packed;
    assert.deepEqual(parsed, JSON.parse(worldText));
    assert.equal(packed.v, 1);
    for (const key of ['terrain', 'far']) {
      const orig = fs.readFileSync(`public/data/${meta[key].file}`);
      const e = packed[key];
      assert.match(e.file, new RegExp(`^${key}\\.[0-9a-f]{16}\\.grad\\.bin$`));
      assert.equal(e.sum, gridSum(readLE16(orig)));
      const back = decodeGrad(readLE16(fs.readFileSync(path.join(dir, e.file))), meta[key].nx);
      assert.ok(Buffer.from(back.buffer).equals(orig), `${key}: the written packed file unpacks to the original`);
      assert.equal(gridSum(back), e.sum);
    }
    // the originals stay as they were (the sandboxes and anything else may still read them)
    assert.ok(fs.readFileSync(path.join(dir, meta.terrain.file)).equals(fs.readFileSync('public/data/terrain.bin')));
    // index.html's early requests name exactly what the served world.json names
    assert.deepEqual(dataFiles(), ['world.json', packed.terrain.file, packed.far.file, meta.trees.file]);
    assert.deepEqual(packedNames('public/data'), { terrain: packed.terrain.file, far: packed.far.file });
    // a second run over an already spliced world.json fails instead of nesting
    assert.throws(() => writePacked(dir), /already has a packed key/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('names are content-addressed: one changed byte of the original changes the name', () => {
  const orig = fs.readFileSync('public/data/far.bin');
  const other = Buffer.from(orig);
  other[12345] ^= 1;
  const a = packedName('far.bin', orig), b = packedName('far.bin', other);
  assert.match(a, /^far\.[0-9a-f]{16}\.grad\.bin$/);
  assert.notEqual(a, b);
  assert.throws(() => packedName('../far.bin', orig));
});

test('spliceWorld refuses what it cannot splice safely', () => {
  const p = { v: 1, terrain: { file: 'terrain.0123456789abcdef.grad.bin', sum: 1 } };
  assert.throws(() => spliceWorld(' {"a":1}', p), /does not start with/);
  assert.throws(() => spliceWorld('{"packed":1,"a":1}', p), /already has a packed key/);
  assert.throws(() => spliceWorld('[1]', p), /does not start with/);
  assert.equal(spliceWorld('{"a":1}', p), `{"packed":${JSON.stringify(p)},"a":1}`);
  assert.equal(spliceWorld('{}', p), `{"packed":${JSON.stringify(p)}}`);
});

test('a grid file of the wrong size fails the build', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridpack-'));
  try {
    fs.copyFileSync('public/data/world.json', path.join(dir, 'world.json'));
    fs.copyFileSync('public/data/terrain.bin', path.join(dir, meta.terrain.file));
    fs.writeFileSync(path.join(dir, meta.far.file), fs.readFileSync('public/data/far.bin').subarray(2));
    assert.throws(() => writePacked(dir), /far\.bin is \d+ bytes/);
    assert.equal(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'), worldText, 'nothing written on failure');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
