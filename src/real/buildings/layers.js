// The material layers the building shader samples from two texture arrays (albedo; normal.xy + roughness + ao).
// Each layer names the lane-T1 material id it takes its photographed maps from. Until T1's registry has the id the
// layer keeps a placeholder: the average tone and the unit module (brick course, board, rib) as relief, so scale and
// light read right in the test scene. Placeholders are replaced layer by layer as T1's photographed sets load.
//
// scale: metres covered by one texture tile.
export const LAYERS = [
  { key: 'brick', id: 'brick_red', scale: 2.0, rough: 0.86, tone: [150, 72, 56] },
  { key: 'buffBrick', id: 'brick_buff', scale: 2.0, rough: 0.86, tone: [196, 170, 132] },
  { key: 'castStone', id: 'sandstone', scale: 2.0, rough: 0.8, tone: [206, 190, 160] },
  { key: 'granite', id: 'granite', scale: 2.5, rough: 0.7, tone: [140, 136, 130] },
  { key: 'concrete', id: 'concrete', scale: 3.0, rough: 0.9, tone: [168, 164, 156] },
  { key: 'stucco', id: 'stucco', scale: 3.0, rough: 0.93, tone: [214, 206, 190] },
  { key: 'metalPanel', id: 'metal_panel', scale: 2.5, rough: 0.45, tone: [150, 154, 158], metal: 0.6 },
  { key: 'glass', id: 'glass', scale: 2.0, rough: 0.06, tone: [40, 46, 52] },
  { key: 'shingle', id: 'roof_shingle', scale: 2.0, rough: 0.9, tone: [88, 84, 80] },
  { key: 'membrane', id: 'roof_membrane', scale: 4.0, rough: 0.85, tone: [176, 174, 170] },
  { key: 'seamMetal', id: 'roof_standing_seam', scale: 2.5, rough: 0.4, tone: [120, 126, 128], metal: 0.6 },
  { key: 'clayTile', id: 'clay_tile', scale: 2.0, rough: 0.8, tone: [160, 82, 58] },
  { key: 'siding', id: 'lap_siding', scale: 2.0, rough: 0.8, tone: [210, 206, 196] },
  { key: 'cmu', id: 'cmu_block', scale: 2.0, rough: 0.9, tone: [176, 170, 160] },
  { key: 'corrugated', id: 'corrugated_metal', scale: 2.5, rough: 0.5, tone: [168, 170, 170], metal: 0.5 },
  { key: 'paint', id: 'wood_painted', scale: 2.0, rough: 0.55, tone: [230, 230, 226] },
  { key: 'gravel', id: 'gravel', scale: 2.5, rough: 0.95, tone: [150, 146, 140] },
  { key: 'boardConcrete', id: 'board_concrete', scale: 3.0, rough: 0.9, tone: [170, 166, 158] },
  { key: 'slate', id: 'slate', scale: 2.0, rough: 0.75, tone: [72, 76, 82] },
  { key: 'historicBrick', id: 'brick_historic', scale: 2.0, rough: 0.88, tone: [132, 62, 48] },
  { key: 'precast', id: 'concrete_precast', scale: 3.0, rough: 0.85, tone: [184, 178, 168] },
  { key: 'metalDark', id: 'metal_dark', scale: 2.0, rough: 0.5, tone: [58, 56, 54], metal: 0.5 },
  { key: 'woodDoor', id: 'wood_door', scale: 1.5, rough: 0.6, tone: [110, 70, 44] },
  { key: 'curtain', id: 'glass_curtain', scale: 3.0, rough: 0.05, tone: [44, 54, 62] },
];
export const L = Object.fromEntries(LAYERS.map((l, i) => [l.key, i]));

// Placeholder maps used only until T1 registers the photographed set for the id: the layer's average tone, its unit
// module (brick courses, boards, ribs) as a relief so the normal and scale read correctly, and value noise.
// Coordinates: x across, y up, both in [0,1) of one tile of `scale` metres (tile v=0 is the bottom).
const MODULE = {
  brick: (u, v, S) => { const ch = 0.0762 / S, bw = 0.215 / S; const row = Math.floor(v / ch); const x = u / bw + 0.5 * (row & 1); const fy = (v / ch) % 1, fx = x % 1; return [Math.min(fy / 0.13, 1, (1 - fy) / 0.05, fx / 0.05, (1 - fx) / 0.03), Math.floor(x) * 7 + row * 13]; },
  cmu: (u, v, S) => { const ch = 0.2032 / S, bw = 0.4064 / S; const row = Math.floor(v / ch); const x = u / bw + 0.5 * (row & 1); const fy = (v / ch) % 1, fx = x % 1; return [Math.min(fy / 0.05, 1, (1 - fy) / 0.03, fx / 0.025, (1 - fx) / 0.02), Math.floor(x) * 7 + row * 13]; },
  siding: (u, v, S) => { const ch = 0.2 / S; const fy = (v / ch) % 1; return [0.55 + 0.45 * fy, Math.floor(v / ch) * 3]; },
  shingle: (u, v, S) => { const ch = 0.14 / S, bw = 0.33 / S; const row = Math.floor(v / ch); const x = u / bw + 0.37 * row; const fy = (v / ch) % 1, fx = x % 1; return [Math.min(0.4 + fy * 0.6, fx / 0.02, 1), Math.floor(x) * 5 + row * 11]; },
  clayTile: (u, v, S) => { const ch = 0.3 / S, bw = 0.22 / S; const fx = (u / bw) % 1, fy = (v / ch) % 1; return [0.5 + 0.5 * Math.sin(fx * Math.PI) * Math.min(1, fy / 0.1), Math.floor(v / ch) * 3]; },
  seamMetal: (u, v, S) => { const bw = 0.45 / S; const fx = (u / bw) % 1; return [fx < 0.04 ? 1 : 0.5, 0]; },
  metalPanel: (u, v, S) => { const bw = 1.2 / S, ch = 0.6 / S; const fx = (u / bw) % 1, fy = (v / ch) % 1; return [Math.min(1, fx / 0.01, (1 - fx) / 0.01, fy / 0.01, (1 - fy) / 0.01), Math.floor(u / bw) * 3 + Math.floor(v / ch) * 7]; },
  corrugated: (u, v, S) => { const bw = 0.076 / S; return [0.5 + 0.5 * Math.sin((u / bw) * Math.PI * 2), 0]; },
  boardConcrete: (u, v, S) => { const ch = 0.15 / S; const fy = (v / ch) % 1; return [Math.min(1, fy / 0.03, (1 - fy) / 0.03) * 0.3 + 0.7, Math.floor(v / ch) * 5]; },
  concrete: (u, v, S) => { const ch = 1.2 / S, bw = 2.4 / S; const fx = (u / bw) % 1, fy = (v / ch) % 1; return [Math.min(1, fx / 0.004, (1 - fx) / 0.004, fy / 0.006, (1 - fy) / 0.006) * 0.4 + 0.6, 0]; },
  slate: (u, v, S) => { const ch = 0.18 / S, bw = 0.3 / S; const row = Math.floor(v / ch); const x = u / bw + 0.5 * (row & 1); const fy = (v / ch) % 1, fx = x % 1; return [Math.min(0.5 + fy * 0.5, fx / 0.02, 1), Math.floor(x) * 5 + row * 11]; },
};
MODULE.buffBrick = MODULE.brick;
MODULE.historicBrick = MODULE.brick;
MODULE.precast = MODULE.concrete;
MODULE.castStone = (u, v, S) => { const ch = 0.6 / S, bw = 1.2 / S; const row = Math.floor(v / ch); const x = u / bw + 0.5 * (row & 1); const fy = (v / ch) % 1, fx = x % 1; return [Math.min(1, fy / 0.012, (1 - fy) / 0.012, fx / 0.006, (1 - fx) / 0.006) * 0.5 + 0.5, Math.floor(x) * 7 + row * 3]; };

export function placeholderLayer(layer, size) {
  const n = size * size;
  const albedo = new Uint8Array(n * 4);
  const nrm = new Uint8Array(n * 4);
  const hgt = new Float32Array(n);
  const [r, g, b] = layer.tone;
  let s = 1234567 + layer.key.length * 977;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) / 16777216; };
  const hrand = (k) => { let h = Math.imul(k | 0, 0x27d4eb2d) >>> 0; h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
  const G = 16, grid = new Float32Array((G + 1) * (G + 1)).map(() => rnd() - 0.5);
  for (let i = 0; i <= G; i++) { grid[i * (G + 1) + G] = grid[i * (G + 1)]; grid[G * (G + 1) + i] = grid[i]; }
  const mod = MODULE[layer.key];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size; // row 0 = v 0 (data textures are not flipped)
      const fx = u * G, fy = v * G, ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy;
      const a = grid[iy * (G + 1) + ix], bb = grid[iy * (G + 1) + ix + 1], c = grid[(iy + 1) * (G + 1) + ix], d = grid[(iy + 1) * (G + 1) + ix + 1];
      const nz = (a * (1 - tx) + bb * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
      let h = 1, unit = 0;
      if (mod) [h, unit] = mod(u, v, layer.scale);
      h = Math.max(0, Math.min(1, h));
      const unitTone = mod ? (hrand(unit + 17) - 0.5) * 0.16 : 0;
      const mortar = h < 0.5 ? 0.78 + 0.3 * h : 1;
      const k = (1 + nz * 0.1 + (rnd() - 0.5) * 0.06 + unitTone) * mortar;
      const o = (y * size + x) * 4;
      albedo[o] = Math.min(255, r * k); albedo[o + 1] = Math.min(255, g * k); albedo[o + 2] = Math.min(255, b * k); albedo[o + 3] = 255;
      hgt[y * size + x] = h * 0.6 + nz * 0.15;
    }
  }
  const str = 3.0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hx = hgt[y * size + ((x + 1) % size)] - hgt[y * size + ((x + size - 1) % size)];
      const hy = hgt[((y + 1) % size) * size + x] - hgt[((y + size - 1) % size) * size + x];
      let nx = -hx * str, ny = -hy * str; const l = Math.hypot(nx, ny, 1); nx /= l; ny /= l;
      const o = (y * size + x) * 4;
      nrm[o] = Math.round((nx * 0.5 + 0.5) * 255); nrm[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nrm[o + 2] = Math.round(Math.min(1, layer.rough + (1 - hgt[y * size + x]) * 0.08) * 255);
      nrm[o + 3] = Math.round((0.75 + 0.25 * Math.min(1, hgt[y * size + x] * 1.6)) * 255); // cavity AO
    }
  }
  return { albedo, nrm };
}
