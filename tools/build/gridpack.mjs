// Build plugin (issue #180): packed height grids for the built page. For each grid of world.json's meta (terrain, far)
// it writes <outDir>/data/<stem>.<h>.grad.bin, the original packed by src/world/gradcode.js, where <h> is the first 16
// hex digits of the SHA-256 of the ORIGINAL file (a packed file of another release has another name). Every packed
// file is unpacked again here and compared with its original sample by sample; a difference fails the build.
// Then the served copy <outDir>/data/world.json gets one new first key naming them, with the checksum of the samples:
//   {"packed":{"v":1,"terrain":{"file":"terrain.<h>.grad.bin","sum":<uint32>},"far":{...}}, <the original text>
// public/data/world.json is never changed (the presence server, the pipeline and the tests read public/data). The page
// (src/world/data.js) reads the originals whenever `packed` is absent or a packed file fails in any way.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { encodeGrad, decodeGrad, gridSum, readLE16 } from '../../src/world/gradcode.js';

export const GRIDS = ['terrain', 'far'];
const NAME = /^[\w.-]+\.bin$/;

/** The content-addressed name of a grid's packed copy: terrain.bin + its bytes -> terrain.<16 hex>.grad.bin. */
export function packedName(file, original) {
  if (!NAME.test(file)) throw new Error('gridpack: bad grid file name ' + JSON.stringify(file));
  const h = crypto.createHash('sha256').update(original).digest('hex').slice(0, 16);
  return `${file.replace(/\.bin$/, '')}.${h}.grad.bin`;
}

function gridSpecs(meta) {
  return GRIDS.map((key) => {
    const s = meta?.[key];
    // a missing or odd spec fails the build instead of silently writing fewer packed files
    if (!s || typeof s.file !== 'string' || !NAME.test(s.file) || !Number.isInteger(s.nx) || !(s.nx > 0) || !Number.isInteger(s.nz) || !(s.nz > 0)) {
      throw new Error(`gridpack: bad ${key} grid spec in world.json meta: ${JSON.stringify(s)}`);
    }
    return { key, spec: s };
  });
}

function readGrid(dataDir, key, spec) {
  const original = fs.readFileSync(path.join(dataDir, spec.file));
  if (original.length !== spec.nx * spec.nz * 2) throw new Error(`gridpack: ${spec.file} is ${original.length} bytes, not ${spec.nx} x ${spec.nz} x 16 bit`);
  return original;
}

/** The packed names a data directory gets ({terrain, far}), from its world.json and its original grid files. */
export function packedNames(dataDir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dataDir, 'world.json'), 'utf8')).meta;
  return Object.fromEntries(gridSpecs(meta).map(({ key, spec }) => [key, packedName(spec.file, readGrid(dataDir, key, spec))]));
}

/** Little-endian packed bytes of one grid; unpacks them again and throws on any difference. */
export function packGrid(original, nx) {
  const u = readLE16(original);
  const d = encodeGrad(u, nx);
  const out = Buffer.alloc(d.length * 2);
  for (let i = 0; i < d.length; i++) out.writeUInt16LE(d[i], i * 2);
  const back = decodeGrad(readLE16(out), nx);
  if (back.length !== u.length) throw new Error('gridpack: round trip changes the length');
  for (let i = 0; i < u.length; i++) if (back[i] !== u[i]) throw new Error(`gridpack: round trip differs at sample ${i}`);
  return out;
}

/** world.json text with `packed` as its new first key and nothing else changed; throws when that cannot be shown. */
export function spliceWorld(text, packed) {
  if (!text.startsWith('{')) throw new Error('gridpack: world.json does not start with {');
  const before = JSON.parse(text);
  if (!before || typeof before !== 'object' || Array.isArray(before)) throw new Error('gridpack: world.json is not an object');
  if (Object.hasOwn(before, 'packed')) throw new Error('gridpack: world.json already has a packed key');
  const rest = text.slice(1);
  const out = `{"packed":${JSON.stringify(packed)}${/^\s*\}/.test(rest) ? '' : ','}${rest}`;
  const after = JSON.parse(out);
  if (JSON.stringify(after.packed) !== JSON.stringify(packed)) throw new Error('gridpack: spliced packed key differs');
  delete after.packed;
  if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error('gridpack: spliced world.json differs from the original');
  return out;
}

/** Writes the packed grids into a data directory and the spliced world.json over its world.json. Returns `packed`. */
export function writePacked(dataDir) {
  const worldPath = path.join(dataDir, 'world.json');
  const text = fs.readFileSync(worldPath, 'utf8');
  const meta = JSON.parse(text).meta;
  const packed = { v: 1 };
  const files = [];
  for (const { key, spec } of gridSpecs(meta)) {
    const original = readGrid(dataDir, key, spec);
    const file = packedName(spec.file, original);
    files.push([file, packGrid(original, spec.nx)]);
    packed[key] = { file, sum: gridSum(readLE16(original)) };
  }
  const out = spliceWorld(text, packed);
  for (const [file, bytes] of files) fs.writeFileSync(path.join(dataDir, file), bytes);
  fs.writeFileSync(worldPath, out);
  return packed;
}

export default function gridPackPlugin() {
  return {
    name: 'unr-gridpack',
    apply: 'build',
    // Vite has copied public/ into the output directory by now (as unr-real-asset-directory relies on)
    writeBundle({ dir }) {
      writePacked(path.join(dir, 'data'));
    },
  };
}
