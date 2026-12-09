// Production release tarballs omit duplicate binary copies of terrain.bin and trees.bin from public/data/ because
// byte-identical copies live in dist/data/. Verify resolveDataFile handles both normal dev trees and packed releases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DATA_DIR, resolveDataFile } from './world.js';

test('resolveDataFile returns public/data directly when the file exists there', () => {
  assert.equal(resolveDataFile(DATA_DIR, 'terrain.bin'), path.join(DATA_DIR, 'terrain.bin'));
  assert.equal(resolveDataFile(DATA_DIR, 'trees.bin'), path.join(DATA_DIR, 'trees.bin'));
});

test('resolveDataFile falls back to dist/data when missing from default public/data, and never leaks into custom dirs', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'unr-data-fallback-'));
  try {
    const pub = path.join(tmp, 'public/data');
    const dist = path.join(tmp, 'dist/data');
    const custom = path.join(tmp, 'custom');
    mkdirSync(pub, { recursive: true });
    mkdirSync(dist, { recursive: true });
    mkdirSync(custom, { recursive: true });
    writeFileSync(path.join(dist, 'terrain.bin'), 'bin-terrain');
    writeFileSync(path.join(dist, 'trees.bin'), 'bin-trees');

    // Absent from default public/data -> falls back to dist/data.
    assert.equal(
      resolveDataFile(pub, 'terrain.bin', { fallbackDir: dist, defaultDir: pub }),
      path.join(dist, 'terrain.bin'),
    );
    assert.equal(
      resolveDataFile(pub, 'trees.bin', { fallbackDir: dist, defaultDir: pub }),
      path.join(dist, 'trees.bin'),
    );

    // Present in default public/data -> prefers public/data directly.
    writeFileSync(path.join(pub, 'terrain.bin'), 'pub-terrain');
    assert.equal(
      resolveDataFile(pub, 'terrain.bin', { fallbackDir: dist, defaultDir: pub }),
      path.join(pub, 'terrain.bin'),
    );

    // Custom non-default dataDir -> never falls back to dist/data.
    assert.equal(
      resolveDataFile(custom, 'trees.bin', { fallbackDir: dist, defaultDir: pub }),
      path.join(custom, 'trees.bin'),
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
