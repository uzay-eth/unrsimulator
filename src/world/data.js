import { fitFoundations } from './foundations.js';
import { renderableTrees } from './placement.js';
import { decodeGrad, gridSum, readLE16 } from './gradcode.js';
// Loads public/data/* (docs/WORLD-FORMAT.md) with byte progress, builds height samplers.
const BASE = (import.meta.env?.BASE_URL ?? './') + 'data/';
/** Packed grid fetch (issue #180): this long with no response headers and no body bytes -> abort, read the original. */
export const PACKED_DEADLINE_MS = 8000;

async function fetchWithProgress(url, onBytes, fetchFn = fetch) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!res.body || !res.body.getReader) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.byteLength;
    onBytes(n);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out.buffer;
}

// The packed copy of a height grid (tools/build/gridpack.mjs) under an inactivity deadline: the timer covers the wait
// for the response headers and restarts on every body chunk; when it runs out the request is aborted. Resolves to the
// unpacked samples only when the body is exactly nx * nz * 2 bytes and their gridSum is the one world.json names;
// rejects on anything else (network error, not 200, deadline, wrong size, wrong sum).
async function fetchPacked(url, spec, sum, onBytes, fetchFn, deadlineMs) {
  const want = spec.nx * spec.nz * 2;
  const ac = new AbortController();
  let timer = 0, reader = null;
  // the deadline wins even against a fetch that ignores its signal
  const stop = new Promise((_, reject) => ac.signal.addEventListener('abort', () => reject(new Error(`no data for ${deadlineMs} ms: ${url}`)), { once: true }));
  stop.catch(() => {});
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(), deadlineMs); };
  const race = (p) => Promise.race([p, stop]);
  try {
    arm();
    const res = await race(fetchFn(url, { signal: ac.signal }));
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    let bytes;
    if (!res.body || !res.body.getReader) {
      arm();
      bytes = new Uint8Array(await race(res.arrayBuffer()));
      onBytes(bytes.byteLength);
    } else {
      reader = res.body.getReader();
      const chunks = [];
      let n = 0;
      for (;;) {
        arm();
        const { done, value } = await race(reader.read());
        if (done) break;
        n += value.byteLength;
        if (n > want) throw new Error(`${url}: more than ${want} bytes`);
        chunks.push(value);
        onBytes(n);
      }
      bytes = new Uint8Array(n);
      let o = 0;
      for (const c of chunks) { bytes.set(c, o); o += c.byteLength; }
    }
    clearTimeout(timer);
    if (bytes.byteLength !== want) throw new Error(`${url}: ${bytes.byteLength} bytes, expected ${want}`);
    const u = decodeGrad(readLE16(bytes), spec.nx);
    if (gridSum(u) !== sum) throw new Error(`${url}: checksum differs from world.json`);
    return u.buffer;
  } catch (e) {
    if (!ac.signal.aborted) ac.abort(); // stop whatever is still coming
    if (reader) reader.cancel().catch(() => {});
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** A usable `packed` entry of the served world.json for one grid, or null (then the original file is read). */
export function packedEntry(world, key) {
  const p = world?.packed;
  if (!p || typeof p !== 'object' || p.v !== 1) return null;
  const e = p[key];
  if (!e || typeof e.file !== 'string' || !/^[\w.-]+\.grad\.bin$/.test(e.file)) return null;
  if (!Number.isInteger(e.sum) || e.sum < 0 || e.sum > 0xffffffff) return null;
  return e;
}

/**
 * One height grid as an ArrayBuffer of its 16-bit samples. With a packed entry: the packed file (fetchPacked); on any
 * failure of it, the original file exactly as without one (same request, no deadline, used as it is). Without: only the
 * original. onBytes(n) gets the body bytes of whichever request is running.
 */
export async function loadGrid(spec, entry, onBytes, { fetchFn = fetch, deadlineMs = PACKED_DEADLINE_MS } = {}) {
  if (entry) {
    try {
      return await fetchPacked(BASE + entry.file, spec, entry.sum, onBytes, fetchFn, deadlineMs);
    } catch { /* the original below */ }
  }
  return fetchWithProgress(BASE + spec.file, onBytes, fetchFn);
}

export class Grid {
  constructor(spec, buf) {
    this.nx = spec.nx; this.nz = spec.nz; this.x0 = spec.x0; this.z0 = spec.z0; this.cell = spec.cell;
    const u = new Uint16Array(buf);
    const h = new Float32Array(u.length);
    let last = spec.base;
    for (let i = 0; i < u.length; i++) {
      const v = u[i];
      if (v === 65535) h[i] = last; else { last = spec.base + v * spec.scale; h[i] = last; }
    }
    this.h = h;
    this.x1 = this.x0 + (this.nx - 1) * this.cell;
    this.z1 = this.z0 + (this.nz - 1) * this.cell;
  }
  contains(x, z) { return x >= this.x0 && x <= this.x1 && z >= this.z0 && z <= this.z1; }
  sample(x, z) {
    let fx = (x - this.x0) / this.cell;
    let fz = (z - this.z0) / this.cell;
    const mx = this.nx - 1.0001, mz = this.nz - 1.0001;
    fx = fx < 0 ? 0 : fx > mx ? mx : fx;
    fz = fz < 0 ? 0 : fz > mz ? mz : fz;
    const i = fx | 0, j = fz | 0;
    const tx = fx - i, tz = fz - j;
    const nx = this.nx, h = this.h, k = j * nx + i;
    const a = h[k], b = h[k + 1], c = h[k + nx], d = h[k + nx + 1];
    // split-triangle interpolation matching the mesh triangulation (diagonal from (i+1,j) to (i,j+1))
    if (tx + tz <= 1) return a + (b - a) * tx + (c - a) * tz;
    return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  }
}

/** opts (tests): fetchFn in place of fetch, deadlineMs for the packed grids. */
export async function loadWorld(onProgress, { fetchFn = fetch, deadlineMs = PACKED_DEADLINE_MS } = {}) {
  const expected = { 'world.json': 2.3e6, 'terrain.bin': 3.7e6, 'far.bin': 0.33e6, 'trees.bin': 0.3e6 };
  const got = {};
  const total = () => Object.values(expected).reduce((s, v) => s + v, 0);
  const report = (label) => {
    const done = Object.keys(expected).reduce((s, k) => s + Math.min(got[k] || 0, expected[k]), 0);
    onProgress(done / total(), label);
  };
  // the most bytes any attempt of a file got: a packed grid that falls back to its original never moves the bar back
  const track = (name, label) => (n) => { got[name] = Math.max(got[name] || 0, n); report(label); };
  const worldBuf = await fetchWithProgress(BASE + 'world.json', track('world.json', 'Downloading campus map'), fetchFn);
  const world = JSON.parse(new TextDecoder().decode(worldBuf));
  const m = world.meta;
  expected['trees.bin'] = m.trees.count * m.trees.stride;
  const [tb, fb, trb] = await Promise.all([
    loadGrid(m.terrain, packedEntry(world, 'terrain'), track('terrain.bin', 'Downloading terrain (USGS 3DEP)'), { fetchFn, deadlineMs }),
    loadGrid(m.far, packedEntry(world, 'far'), track('far.bin', 'Downloading the Truckee Meadows'), { fetchFn, deadlineMs }),
    fetchWithProgress(BASE + m.trees.file, track('trees.bin', 'Downloading trees'), fetchFn),
  ]);
  const terrain = new Grid(m.terrain, tb);
  const far = new Grid(m.far, fb);
  fitFoundations(world, makeHeightAt(terrain, far));
  return { world, terrain, far, treesBuf: renderableTrees(world, trb) };
}

export function makeHeightAt(terrain, far) {
  const blend = 60; // metres of blend from box edge into the far grid
  return function heightAt(x, z) {
    if (terrain.contains(x, z)) return terrain.sample(x, z);
    // outside: far grid, blended near the box edge
    const fh = far.sample(x, z);
    const cx = Math.min(Math.max(x, terrain.x0), terrain.x1);
    const cz = Math.min(Math.max(z, terrain.z0), terrain.z1);
    const d = Math.hypot(x - cx, z - cz);
    if (d > blend) return fh;
    const t = d / blend;
    return terrain.sample(cx, cz) * (1 - t) + fh * t;
  };
}
