// Clean isolated one-cell excursions after encoding, without flattening ridges,
// stream banks, slopes or retaining walls. Input and output are the world grid's
// little-endian integers; every decision reads the same immutable source.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function cleanTerrain(bytes, { nx, nz, scale }) {
  if (bytes.length !== nx * nz * 2) throw new Error('DEM length does not match world.json');
  const src = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const output = Buffer.from(bytes);
  const at = (i) => src.getUint16(2 * i, true);
  const samples = new Uint16Array(8);
  let corrected = 0;
  for (let z = 1; z < nz - 1; z++)
    for (let x = 1; x < nx - 1; x++) {
      const i = z * nx + x,
        value = at(i),
        west = at(i - 1),
        east = at(i + 1);
      // Most cells lie between their neighbors. Reject them before taking a median.
      if (value === 65535 || (value >= Math.min(west, east) && value <= Math.max(west, east))) continue;
      samples.set([
        west,
        east,
        at(i - nx - 1),
        at(i - nx),
        at(i - nx + 1),
        at(i + nx - 1),
        at(i + nx),
        at(i + nx + 1),
      ]);
      samples.sort();
      if (samples[7] === 65535) continue;
      const median = Math.round((samples[3] + samples[4]) / 2);
      const isolated = Math.max(samples[0] - value, value - samples[7]) * scale;
      if (isolated <= 0.35 || Math.abs(value - median) * scale <= 0.65) continue;
      output.writeUInt16LE(median, 2 * i);
      corrected++;
    }
  return { output, corrected };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) throw new Error('Usage: node pipeline/clean-terrain.mjs <world data directory>');
  const { meta } = JSON.parse(fs.readFileSync(path.join(dir, 'world.json')));
  const file = path.join(dir, meta.terrain.file);
  const { output, corrected } = cleanTerrain(fs.readFileSync(file), meta.terrain);
  if (corrected) fs.writeFileSync(file, output);
  console.log('Repaired ' + corrected + ' isolated DEM cells.');
}
