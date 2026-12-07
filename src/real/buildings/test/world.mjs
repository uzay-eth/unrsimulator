// node helpers for the lane's tests: world.json + terrain height sampler, as the engine builds them
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Grid, makeHeightAt } from '../../../world/data.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
export function loadWorldNode() {
  const world = JSON.parse(fs.readFileSync(path.join(root, 'public/data/world.json'), 'utf8'));
  const m = world.meta;
  const buf = (f) => { const b = fs.readFileSync(path.join(root, 'public/data', f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const terrain = new Grid(m.terrain, buf(m.terrain.file));
  const far = new Grid(m.far, buf(m.far.file));
  return { world, heightAt: makeHeightAt(terrain, far), root };
}
