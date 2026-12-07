// Issue #180: the page's loader of the packed height grids (src/world/data.js). Every packed failure ends with the
// ORIGINAL file, used exactly as without packing; a packed file is used only when its size and checksum are right.
// Fixtures are built from the real public/data grids with the build's own packer (tools/build/gridpack.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadGrid, loadWorld, packedEntry, Grid } from '../../src/world/data.js';
import { gridSum, readLE16 } from '../../src/world/gradcode.js';
import { packGrid, packedName, spliceWorld } from '../build/gridpack.mjs';

const BASE = './data/'; // data.js outside Vite (no import.meta.env)
const worldText = fs.readFileSync('public/data/world.json', 'utf8');
const meta = JSON.parse(worldText).meta;
const orig = { terrain: fs.readFileSync('public/data/terrain.bin'), far: fs.readFileSync('public/data/far.bin') };
const trees = fs.readFileSync('public/data/trees.bin');
const packedBytes = { terrain: packGrid(orig.terrain, meta.terrain.nx), far: packGrid(orig.far, meta.far.nx) };
const entries = {
  terrain: { file: packedName(meta.terrain.file, orig.terrain), sum: gridSum(readLE16(orig.terrain)) },
  far: { file: packedName(meta.far.file, orig.far), sum: gridSum(readLE16(orig.far)) },
};
const packedWorld = spliceWorld(worldText, { v: 1, ...entries });
const SHORT = 60; // ms: the test deadline

const bytesOf = (buf) => Buffer.from(buf instanceof ArrayBuffer ? buf : buf.buffer);
const chunked = (bytes, size = 256 * 1024) => new ReadableStream({
  start(c) { for (let o = 0; o < bytes.length; o += size) c.enqueue(new Uint8Array(bytes.subarray(o, o + size))); c.close(); },
});
const ok = (bytes) => new Response(chunked(bytes), { status: 200 });
// headers, `first` bytes of body, then nothing (until the request is aborted, when `honour`)
function stalledBody(bytes, first, signal, honour = true) {
  let ctl;
  const body = new ReadableStream({
    start(c) { ctl = c; if (first) c.enqueue(new Uint8Array(bytes.subarray(0, first))); },
    pull() { return new Promise(() => {}); },
  });
  if (honour) signal?.addEventListener('abort', () => ctl.error(new DOMException('aborted', 'AbortError')));
  return new Response(body, { status: 200 });
}
// never answers: no headers (rejects on abort when `honour`, else stays pending for ever)
const noHeaders = (signal, honour = true) => new Promise((_, reject) => {
  if (honour) signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
});

/** fetch stand-in: routes url -> (signal) => Response | Promise; records every request and its signal. */
function fixture(routes) {
  const calls = [];
  const fetchFn = (url, init) => {
    calls.push({ url, init, signal: init?.signal });
    const r = routes[url];
    if (!r) return Promise.resolve(new Response('not found', { status: 404 }));
    return Promise.resolve().then(() => r(init?.signal));
  };
  return { fetchFn, calls, urls: () => calls.map((c) => c.url) };
}
const originals = {
  [BASE + 'terrain.bin']: () => ok(orig.terrain),
  [BASE + 'far.bin']: () => ok(orig.far),
};

async function grid(key, route, { deadlineMs = SHORT, entry = entries[key] } = {}) {
  const f = fixture({ ...originals, [BASE + entries[key].file]: route });
  const seen = [];
  const buf = await loadGrid(meta[key], entry, (n) => seen.push(n), { fetchFn: f.fetchFn, deadlineMs });
  return { buf, f, seen };
}

test('packed OK: the real terrain and far grids come back bit for bit, the originals are never requested', async () => {
  for (const key of ['terrain', 'far']) {
    const { buf, f } = await grid(key, () => ok(packedBytes[key]), { deadlineMs: 8000 });
    assert.ok(bytesOf(buf).equals(orig[key]), `${key}: decoded bytes equal the original file`);
    assert.deepEqual(f.urls(), [BASE + entries[key].file]);
    assert.ok(packedBytes[key].length === orig[key].length && !packedBytes[key].equals(orig[key]), 'the fixture really is packed');
  }
  // the whole page: only world.json, the two packed files and trees.bin
  const f = fixture({
    [BASE + 'world.json']: () => ok(Buffer.from(packedWorld)),
    [BASE + entries.terrain.file]: () => ok(packedBytes.terrain),
    [BASE + entries.far.file]: () => ok(packedBytes.far),
    [BASE + 'trees.bin']: () => ok(trees),
  });
  const w = await loadWorld(() => {}, { fetchFn: f.fetchFn, deadlineMs: 8000 });
  assert.deepEqual(f.urls(), [BASE + 'world.json', BASE + entries.terrain.file, BASE + entries.far.file, BASE + 'trees.bin']);
  assert.deepEqual(w.terrain.h, new Grid(meta.terrain, new Uint8Array(orig.terrain).buffer).h);
  assert.deepEqual(w.far.h, new Grid(meta.far, new Uint8Array(orig.far).buffer).h);
  // the packed request matches index.html's <link rel=preload as=fetch crossorigin=anonymous>: only a signal is passed
  for (const c of f.calls.slice(1, 3)) assert.deepEqual(Object.keys(c.init), ['signal']);
});

test('packed 404 or a network error: the original, with the same heights as without packing', async () => {
  for (const route of [() => new Response('<html>404</html>', { status: 404 }), () => Promise.reject(new TypeError('Failed to fetch'))]) {
    const { buf, f } = await grid('terrain', route);
    assert.ok(bytesOf(buf).equals(orig.terrain));
    assert.deepEqual(f.urls(), [BASE + entries.terrain.file, BASE + 'terrain.bin']);
    assert.equal(f.calls[1].init, undefined, 'the original is fetched exactly as main does: fetch(url), no deadline');
  }
});

test('a packed response that stalls after its headers, or never sends them: the original after the deadline, the request aborted', async () => {
  const cases = {
    'headers, then 300 KB, then nothing': (s) => stalledBody(packedBytes.terrain, 300_000, s),
    'headers, then nothing': (s) => stalledBody(packedBytes.terrain, 0, s),
    'no headers': (s) => noHeaders(s),
    'no headers, a fetch that ignores its signal': (s) => noHeaders(s, false),
    'headers, then a body that ignores the signal': (s) => stalledBody(packedBytes.terrain, 1000, s, false),
  };
  for (const [name, route] of Object.entries(cases)) {
    const t0 = performance.now();
    const { buf, f } = await grid('terrain', route);
    const ms = performance.now() - t0;
    assert.ok(bytesOf(buf).equals(orig.terrain), name);
    assert.deepEqual(f.urls(), [BASE + entries.terrain.file, BASE + 'terrain.bin'], name);
    assert.equal(f.calls[0].signal.aborted, true, `${name}: the stalled request was aborted`);
    assert.ok(ms < 3000, `${name}: fell back after ${ms} ms`);
  }
});

test('the deadline is an inactivity deadline: a slow packed body that keeps coming is used', async () => {
  const bytes = packedBytes.far, size = 32 * 1024;
  const route = () => new Response(new ReadableStream({
    async start(c) {
      for (let o = 0; o < bytes.length; o += size) { await new Promise((r) => setTimeout(r, 15)); c.enqueue(new Uint8Array(bytes.subarray(o, o + size))); }
      c.close();
    },
  }), { status: 200 });
  const t0 = performance.now();
  const { buf, f } = await grid('far', route, { deadlineMs: SHORT });
  assert.ok(performance.now() - t0 > SHORT * 2, 'the whole body took longer than one deadline');
  assert.ok(bytesOf(buf).equals(orig.far));
  assert.deepEqual(f.urls(), [BASE + entries.far.file]);
});

test('a stale packed file of the right size but other content (wrong sum): the original', async () => {
  // the real terrain with a few samples changed, packed honestly: what an older release's file would be
  const stale = Buffer.from(orig.terrain);
  for (const i of [0, 1000, 500_000, 1_200_000, 1_842_000]) stale.writeUInt16LE((stale.readUInt16LE(i * 2) + 37) & 0xffff, i * 2);
  const stalePacked = packGrid(stale, meta.terrain.nx);
  assert.equal(stalePacked.length, orig.terrain.length);
  assert.notEqual(gridSum(readLE16(stale)), entries.terrain.sum);
  const { buf, f } = await grid('terrain', () => ok(stalePacked));
  assert.ok(bytesOf(buf).equals(orig.terrain), 'the heights are the current original, not the stale file');
  assert.deepEqual(f.urls(), [BASE + entries.terrain.file, BASE + 'terrain.bin']);
});

test('a packed body of the wrong size (cut off, an HTML page, too long): the original', async () => {
  const cases = {
    truncated: () => ok(packedBytes.terrain.subarray(0, packedBytes.terrain.length - 2)),
    'HTML page with 200': () => new Response('<!doctype html><title>index</title>', { status: 200, headers: { 'content-type': 'text/html' } }),
    'too long': () => ok(Buffer.concat([packedBytes.terrain, Buffer.alloc(2)])),
    empty: () => new Response(null, { status: 200 }),
  };
  for (const [name, route] of Object.entries(cases)) {
    const { buf, f } = await grid('terrain', route);
    assert.ok(bytesOf(buf).equals(orig.terrain), name);
    assert.deepEqual(f.urls(), [BASE + entries.terrain.file, BASE + 'terrain.bin'], name);
  }
});

test('progress never goes backward when a packed grid falls back after part of its bytes', async () => {
  const f = fixture({
    [BASE + 'world.json']: () => ok(Buffer.from(packedWorld)),
    // 60 % of the packed terrain, then a stall; the original then arrives from 0
    [BASE + entries.terrain.file]: (s) => stalledBody(packedBytes.terrain, Math.floor(packedBytes.terrain.length * 0.6), s),
    [BASE + entries.far.file]: () => ok(packedBytes.far),
    [BASE + 'trees.bin']: () => ok(trees),
    ...originals,
  });
  const fractions = [];
  const w = await loadWorld((x) => fractions.push(x), { fetchFn: f.fetchFn, deadlineMs: SHORT });
  assert.ok(f.urls().includes(BASE + 'terrain.bin'), 'the terrain fell back');
  assert.ok(!f.urls().includes(BASE + 'far.bin'), 'the far grid did not');
  for (let i = 1; i < fractions.length; i++) assert.ok(fractions[i] >= fractions[i - 1], `step ${i}: ${fractions[i - 1]} -> ${fractions[i]}`);
  assert.deepEqual(w.terrain.h, new Grid(meta.terrain, new Uint8Array(orig.terrain).buffer).h);
});

test('no packed key (dev server, an old deployment): exactly the original files, nothing else', async () => {
  const f = fixture({ [BASE + 'world.json']: () => ok(Buffer.from(worldText)), [BASE + 'trees.bin']: () => ok(trees), ...originals });
  const w = await loadWorld(() => {}, { fetchFn: f.fetchFn, deadlineMs: SHORT });
  assert.deepEqual(f.urls(), [BASE + 'world.json', BASE + 'terrain.bin', BASE + 'far.bin', BASE + 'trees.bin']);
  for (const c of f.calls) assert.equal(c.init, undefined, `${c.url}: fetch(url) as before`);
  assert.deepEqual(w.terrain.h, new Grid(meta.terrain, new Uint8Array(orig.terrain).buffer).h);
});

test('packedEntry takes only a well-formed entry', () => {
  const w = (p) => ({ packed: p });
  assert.equal(packedEntry({}, 'terrain'), null);
  assert.equal(packedEntry(w({ v: 2, terrain: entries.terrain }), 'terrain'), null);
  assert.equal(packedEntry(w({ v: 1, terrain: { file: '../x.grad.bin', sum: 1 } }), 'terrain'), null);
  assert.equal(packedEntry(w({ v: 1, terrain: { file: 'terrain.bin', sum: 1 } }), 'terrain'), null);
  assert.equal(packedEntry(w({ v: 1, terrain: { file: 'a.grad.bin', sum: -1 } }), 'terrain'), null);
  assert.equal(packedEntry(w({ v: 1, terrain: { file: 'a.grad.bin', sum: 2 ** 32 } }), 'terrain'), null);
  assert.equal(packedEntry(w({ v: 1, terrain: { file: 'a.grad.bin', sum: '5' } }), 'terrain'), null);
  assert.deepEqual(packedEntry(w({ v: 1, terrain: entries.terrain }), 'terrain'), entries.terrain);
  assert.equal(packedEntry(w({ v: 1, terrain: entries.terrain }), 'far'), null);
});
