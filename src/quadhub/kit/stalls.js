// Market stalls and the fortune reader's round tent for the Quad market.
import * as THREE from 'three';
import { PALETTE, stallStyle } from './collector.js';

const { wood: WOOD, woodDark: WOOD_DK, woodLight: WOOD_LT, snow: SNOW, snowShade: SNOW_SH, iron: IRON, pine: PINE, cream: CREAM, gold: GOLD, red: RED } = PALETTE;

export const STALL_FLOOR_TOP = 0.08;
export const TENT_RUG_TOP = 0.04;

function snowCap(c, w, eave, rise, run, slope, pitch, rand) {
  const n = c.low ? Math.max(2, Math.round(w / 1.25)) : Math.max(3, Math.round(w / 0.72));
  const span = w + 0.44;
  const sw = span / n;
  for (let i = 0; i < n; i++) {
    const x = -span / 2 + sw * (i + 0.5);
    for (const s of [1, -1]) {
      const len = slope * (0.4 + 0.28 * rand());
      const mid = len / 2;
      c.box(
        sw + 0.015,
        0.08,
        len,
        x,
        eave + rise - Math.sin(pitch) * mid + 0.07,
        s * Math.cos(pitch) * mid,
        i % 2 ? SNOW : SNOW_SH,
        { rx: s * pitch },
      );
    }
  }
  c.box(span + 0.04, 0.11, 0.26, 0, eave + rise + 0.065, 0, SNOW);
}

/** Finished timber back wall with wainscot panel, rails, and vertical pilasters so stalls look complete from behind. */
function backWall(c, w, d, eave, accent, dark) {
  const bz = -d / 2 + 0.04;
  const wallH = eave - STALL_FLOOR_TOP;
  // Full-height plank wall closing the rear cleanly from floor to eave.
  c.box(w, wallH, 0.08, 0, STALL_FLOOR_TOP + wallH / 2, bz, WOOD);
  // Exterior wainscot panel and trim rails facing -z.
  const outZ = -d / 2 - 0.015;
  c.box(w - 0.16, 0.78, 0.03, 0, STALL_FLOOR_TOP + 0.44, outZ, dark);
  c.box(w, 0.08, 0.05, 0, STALL_FLOOR_TOP + 0.04, outZ, WOOD_DK);
  c.box(w, 0.07, 0.05, 0, STALL_FLOOR_TOP + 0.86, outZ, WOOD_LT);
  c.box(w, 0.09, 0.05, 0, eave - 0.05, outZ, WOOD_DK);
  // Subtle upper accent band on the back exterior.
  c.box(w - 0.28, 0.12, 0.025, 0, eave - 0.26, outZ, accent);
  // Vertical battens dividing the back into even bays.
  const bays = Math.max(2, Math.round(w / 1.6));
  for (let i = 1; i < bays; i++) {
    const bx = -w / 2 + (w * i) / bays;
    c.box(0.08, wallH, 0.04, bx, STALL_FLOOR_TOP + wallH / 2, outZ, WOOD_DK);
  }
}

/** Counter displays and stall-specific fixtures. Small counter items are omitted on the low tier. */
function stallGoods(c, s, style, rand) {
  const w = s.w;
  const z = s.d / 2 - 0.27;
  const top = 0.99;

  if (s.kind === 'market') {
    if (c.low) return;
    const cols = [0xc4573b, 0x2d82e6, GOLD, 0x3fa37a, 0x8a5ac4, CREAM];
    for (let i = 0; i < 5; i++) {
      const bx = -w / 2 + 0.55 + i * ((w - 1.1) / 4);
      c.box(0.54, 0.18, 0.4, bx, top + 0.09, z, WOOD_LT);
      for (let k = 0; k < 2; k++) {
        c.box(0.14, 0.26, 0.28, bx - 0.1 + k * 0.2, top + 0.19, z, cols[(i + k) % cols.length], { rz: (rand() - 0.5) * 0.28 });
      }
    }
    // Brass balance scales in the middle of the Market counter.
    c.box(0.05, 0.48, 0.05, 0, top + 0.48, z - 0.05, GOLD);
    c.box(0.68, 0.04, 0.04, 0, top + 0.72, z - 0.05, GOLD);
    for (const sx of [-1, 1]) c.cyl(0.13, 0.09, 0.05, sx * 0.32, top + 0.55, z - 0.05, GOLD, { seg: 6 });
  } else if (s.kind === 'cocoa') {
    if (c.low) return;
    c.cyl(0.24, 0.21, 0.42, -0.82, top + 0.21, z, 0x3b3f46, { seg: 8 });
    c.cyl(0.25, 0.25, 0.04, -0.82, top + 0.43, z, 0x5a3320, { seg: 8 });
    for (let i = 0; i < 4; i++) {
      c.cyl(0.065, 0.055, 0.13, -0.22 + i * 0.3, top + 0.065, z + (i % 2 ? 0.07 : -0.05), i % 2 ? 0xf6f3ea : RED, { seg: 6 });
    }
    for (let i = 0; i < 3; i++) {
      c.cyl(0.025, 0.025, 0.42, 0.95 + i * 0.09, top + 0.26, z - 0.08, i % 2 ? RED : 0xf6f3ea, { seg: 5, rz: 0.18 * (i - 1) });
    }
  } else if (s.kind === 'faculty') {
    // Permanent college pennant pole tucked on the left front corner.
    c.box(0.05, 3.15, 0.05, -w / 2 - 0.12, 1.58, s.d / 2 - 0.1, WOOD_DK);
    c.box(0.04, 0.48, 0.68, -w / 2 - 0.12, 2.82, s.d / 2 + 0.24, style.accent);
    c.box(0.045, 0.11, 0.68, -w / 2 - 0.12, 2.82, s.d / 2 + 0.24, CREAM);
    if (c.low) return;
    const per = Math.max(1, (s.people || []).length);
    for (let k = 0; k < per; k++) {
      const x = per === 1 ? 0 : -w / 2 + (w / per) * (k + 0.5);
      for (let i = 0; i < 3; i++) {
        c.box(0.34, 0.07, 0.24, x + 0.58, top + 0.035 + i * 0.07, z, [0x2d82e6, RED, 0x3fa37a, GOLD][(i + k) % 4], { ry: (rand() - 0.5) * 0.45 });
      }
      c.ball(0.075, x - 0.62, top + 0.07, z, 0xc8102e, { medium: true });
      c.box(0.4, 0.02, 0.28, x - 0.15, top + 0.012, z, 0xf6f3ea, { ry: 0.18 });
    }
  } else if (s.kind === 'advising') {
    // Permanent blue-and-silver campus banner beside the stall post.
    c.box(0.05, 2.25, 0.05, w / 2 + 0.14, 1.12, s.d / 2 - 0.05, IRON);
    c.box(0.56, 1.38, 0.04, w / 2 + 0.14, 1.32, s.d / 2 + 0.01, PALETTE.blue);
    c.box(0.56, 0.12, 0.05, w / 2 + 0.14, 1.72, s.d / 2 + 0.02, PALETTE.silver);
    c.box(0.56, 0.12, 0.05, w / 2 + 0.14, 0.92, s.d / 2 + 0.02, PALETTE.silver);
    if (c.low) return;
    for (let i = 0; i < 3; i++) {
      c.box(0.28, 0.03 + i * 0.018, 0.36, -0.9 + i * 0.48, top + 0.03, z, 0xf6f3ea, { ry: (rand() - 0.5) * 0.35 });
    }
    c.ball(0.15, 0.98, top + 0.23, z, 0x2d82e6, { medium: true });
    c.cyl(0.045, 0.09, 0.1, 0.98, top + 0.05, z, GOLD, { seg: 6 });
  } else if (s.kind === 'outfits') {
    // Permanent overhead clothing rail with hanging winter coats and sweaters along the back interior.
    const railZ = -s.d / 2 + 0.34;
    const railY = 2.02;
    c.cyl(0.022, 0.022, w - 0.36, 0, railY, railZ, IRON, { seg: 6, rz: Math.PI / 2 });
    for (const sx of [-1, 1]) c.box(0.04, 0.04, 0.3, sx * (w / 2 - 0.2), railY, railZ - 0.14, IRON);
    const coatCols = [RED, PALETTE.navy, PALETTE.green, GOLD, 0x7d3a5c];
    const count = c.low ? 4 : 5;
    for (let i = 0; i < count; i++) {
      const cx = -w / 2 + 0.45 + i * ((w - 0.9) / Math.max(1, count - 1));
      const col = coatCols[i % coatCols.length];
      c.box(0.02, 0.14, 0.02, cx, railY - 0.08, railZ, WOOD_LT); // hanger stem
      c.box(0.36, 0.03, 0.03, cx, railY - 0.16, railZ, WOOD_LT); // hanger bar
      c.box(0.34, 0.64, 0.14, cx, railY - 0.5, railZ, col); // coat body
      c.box(0.46, 0.18, 0.12, cx, railY - 0.28, railZ, col); // shoulders / sleeves
      c.box(0.14, 0.06, 0.15, cx, railY - 0.21, railZ, CREAM); // collar trim
    }
    if (c.low) return;
    // Small goods on the counter: neatly folded scarves and winter hats / beanies.
    const scarfCols = [RED, PALETTE.green, 0x2d82e6, GOLD];
    for (let i = 0; i < 4; i++) {
      const sx = -1.02 + i * 0.42;
      c.box(0.3, 0.055, 0.24, sx, top + 0.028, z, scarfCols[i % scarfCols.length], { ry: (rand() - 0.5) * 0.2 });
      c.box(0.28, 0.05, 0.22, sx, top + 0.08, z, CREAM, { ry: (rand() - 0.5) * 0.25 });
    }
    const hatCols = [PALETTE.navy, RED, PALETTE.plum];
    for (let i = 0; i < 3; i++) {
      const hx = 0.48 + i * 0.34;
      c.cyl(0.11, 0.12, 0.05, hx, top + 0.025, z, CREAM, { seg: 8 });
      c.ball(0.105, hx, top + 0.07, z, hatCols[i % hatCols.length], { medium: true, sy: 0.85 });
      c.ball(0.035, hx, top + 0.165, z, CREAM);
    }
  } else if (s.kind === 'brooms') {
    // Permanent timber broom rack tucked cleanly against the back wall so the keeper has clear standing room.
    const rackZ = -s.d / 2 + 0.24;
    const rackW = w - 0.44;
    for (const sx of [-1, 1]) {
      c.box(0.08, 1.32, 0.08, sx * (rackW / 2), STALL_FLOOR_TOP + 0.66, rackZ, WOOD_DK);
      c.box(0.08, 0.07, 0.34, sx * (rackW / 2), STALL_FLOOR_TOP + 0.035, rackZ + 0.08, WOOD_DK);
    }
    c.box(rackW + 0.1, 0.07, 0.07, 0, STALL_FLOOR_TOP + 1.15, rackZ, WOOD_LT);
    c.box(rackW + 0.1, 0.07, 0.07, 0, STALL_FLOOR_TOP + 0.28, rackZ + 0.14, WOOD);
    const shafts = [WOOD_DK, WOOD, WOOD_LT, 0x5c3420, WOOD, WOOD_DK];
    const bristles = [0xb98a44, 0xa87a38, 0xc79b52, 0x9b6e30, 0xb98a44, 0xc79b52];
    const count = c.low ? 4 : 6;
    for (let i = 0; i < count; i++) {
      const bx = -rackW / 2 + 0.24 + i * ((rackW - 0.48) / Math.max(1, count - 1));
      const tilt = 0.14 + (i % 2 ? 0.03 : -0.02);
      const lean = (i - (count - 1) / 2) * 0.025;
      // Handle shaft leaning back against the upper bar.
      c.cyl(0.024, 0.028, 1.62, bx, STALL_FLOOR_TOP + 0.94, rackZ + 0.1, shafts[i % shafts.length], { seg: 6, rx: -tilt, rz: lean });
      // Bound bristle tail resting near the floor bar.
      c.cone(0.12, 0.4, bx - lean * 0.5, STALL_FLOOR_TOP + 0.21, rackZ + 0.2, bristles[i % bristles.length], { seg: 6, rx: -tilt, rz: lean });
      c.cyl(0.05, 0.06, 0.05, bx - lean * 0.4, STALL_FLOOR_TOP + 0.39, rackZ + 0.18, i % 2 ? GOLD : IRON, { seg: 6, rx: -tilt, rz: lean });
    }
    if (c.low) return;
    // Counter display: a prized horizontal broom on wooden cradles + handle wax jars.
    for (const sx of [-1, 1]) c.box(0.05, 0.12, 0.14, sx * 0.38 - 0.1, top + 0.06, z, WOOD_DK);
    c.cyl(0.024, 0.024, 1.35, -0.08, top + 0.13, z, WOOD_DK, { seg: 6, rz: Math.PI / 2 });
    c.cone(0.11, 0.34, 0.66, top + 0.13, z, 0xc79b52, { seg: 6, rz: Math.PI / 2 });
    c.cyl(0.045, 0.055, 0.05, 0.5, top + 0.13, z, GOLD, { seg: 6, rz: Math.PI / 2 });
    for (let i = 0; i < 2; i++) {
      c.cyl(0.065, 0.065, 0.12, -1.05 + i * 0.2, top + 0.06, z, i === 0 ? PALETTE.teal : GOLD, { seg: 6 });
    }
  }
}

/** Build a rectangular market stall with a finished back wall, optional back sign, winter layer, and collider. */
export function buildStall(c, s, rand) {
  const style = stallStyle(s);
  const w = s.w;
  const d = s.d;
  const eave = 2.36;
  const rise = 0.72;
  const run = d / 2 + 0.3;
  const slope = Math.hypot(run, rise);
  const pitch = Math.atan2(rise, run);
  const dark = new THREE.Color(style.canopy).multiplyScalar(0.62).getHex();

  // Four corner posts, plank floor, counter, side walls, and finished back wall.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      c.box(0.13, eave, 0.13, sx * (w / 2 - 0.07), eave / 2, sz * (d / 2 - 0.07), WOOD_DK);
    }
  }
  c.box(w, 0.24, d, 0, STALL_FLOOR_TOP - 0.12, 0, WOOD_DK);
  c.box(w, 0.92, 0.55, 0, 0.46, d / 2 - 0.29, WOOD);
  c.box(w + 0.12, 0.07, 0.66, 0, 0.955, d / 2 - 0.27, WOOD_LT);
  c.box(w - 0.36, 0.5, 0.04, 0, 0.5, d / 2 + 0.0, style.accent);
  for (const sx of [-1, 1]) {
    c.box(0.08, 0.95, d * 0.62, sx * (w / 2 - 0.04), STALL_FLOOR_TOP + 0.475, -d * 0.18, WOOD);
    c.box(0.09, 0.08, d - 0.12, sx * (w / 2 - 0.04), eave - 0.05, 0, WOOD_DK);
  }
  backWall(c, w, d, eave, style.accent, dark);

  // Striped gable canopy with front and back valances.
  const span = w + 0.44;
  const n = Math.max(4, Math.round(span / 0.68));
  const sw = span / n;
  for (let i = 0; i < n; i++) {
    const x = -span / 2 + sw * (i + 0.5);
    const hex = i % 2 ? CREAM : style.canopy;
    const valHex = i % 2 ? style.canopy : CREAM;
    for (const side of [1, -1]) {
      c.box(sw, 0.05, slope, x, eave + rise / 2, side * (run / 2), hex, { rx: side * pitch });
      c.box(sw, 0.22, 0.04, x, eave - 0.12, side * (run - 0.02), valHex);
    }
  }
  for (const sx of [-1, 1]) {
    c.box(0.05, rise * 0.88, d * 0.68, sx * (w / 2 + 0.18), eave + rise * 0.42, 0, dark);
  }

  // Winter-only roof snow cap and front garland.
  if (c.winter) {
    snowCap(c, w, eave, rise, run, slope, pitch, rand);
    c.box(span, 0.1, 0.1, 0, eave + 0.02, run + 0.03, PINE);
    const berries = Math.round(w / 0.5);
    const step = c.low ? 2 : 1;
    for (let i = 0; i <= berries; i += step) {
      c.ball(0.052, -w / 2 + (w * i) / berries, eave - 0.03, run + 0.09, i % 2 ? 0xff4a3d : 0xffc640, { glow: true, phase: rand() });
    }
  }

  // Front sign facing the tree (+z).
  const sgw = Math.min(w - 0.3, 3.3);
  c.sign(s.sign, sgw, 0.54, 0, eave + 0.48, run + 0.04, dark);
  for (const sx of [-1, 1]) c.box(0.06, 0.32, 0.06, sx * (sgw / 2 - 0.2), eave + 0.13, run + 0.04, WOOD_DK);

  // Back sign facing away from the tree (-z) on stalls players approach from behind.
  if (s.backSign) {
    const backZ = -(run + 0.04);
    c.sign(s.sign, sgw, 0.54, 0, eave + 0.48, backZ, dark, { ry: Math.PI });
    for (const sx of [-1, 1]) c.box(0.06, 0.32, 0.06, sx * (sgw / 2 - 0.2), eave + 0.13, backZ, WOOD_DK);
  }

  // Permanent front post lanterns and baked night light.
  for (const sx of [-1, 1]) {
    c.box(0.2, 0.26, 0.2, sx * (w / 2 + 0.05), 1.98, d / 2 + 0.11, 0xffd08a, { glow: true, phase: rand() });
    c.box(0.25, 0.05, 0.25, sx * (w / 2 + 0.05), 2.13, d / 2 + 0.11, IRON);
    c.box(0.25, 0.04, 0.25, sx * (w / 2 + 0.05), 1.83, d / 2 + 0.11, IRON);
  }
  c.lamp(0, 2.0, d / 2 + 0.5, 4.2, 1.0, true);

  stallGoods(c, s, style, rand);
  c.collide({ type: 'box', x: c.ox, z: c.oz, w: w + 0.1, d: d + 0.1, rot: c.rotY, y0: c.oy - 0.5, y1: c.oy + 3.2 });
}

/** Build the fortune reader's round tent (3.6 m across). */
export function buildTent(c, s, rand) {
  const style = stallStyle(s);
  const R = Math.min(s.w, s.d) / 2 - 0.05; // 1.75 m wall radius -> 3.5 m walls, 3.6 m collider diameter
  const H = 2.05;
  const plum = style.canopy;
  const deep = new THREE.Color(plum).multiplyScalar(0.68).getHex();
  const gold = style.accent;

  // Decagonal fabric walls with an open doorway facing the tree (+z).
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 10;
    if (Math.cos(a) > 0.72) continue;
    c.box(
      2 * R * Math.sin(Math.PI / 10) + 0.03,
      H,
      0.05,
      Math.sin(a) * R * Math.cos(Math.PI / 10),
      H / 2,
      Math.cos(a) * R * Math.cos(Math.PI / 10),
      i % 2 ? plum : deep,
      { ry: a },
    );
  }
  for (const sx of [-1, 1]) {
    c.box(0.5, H, 0.05, sx * 0.86, H / 2, 1.52, deep, { ry: sx * -0.5 });
  }

  // Conical roof, gold eave trim, mystic finial, and small roof stars.
  c.cone(R + 0.38, 1.52, 0, H + 0.76, 0, plum, { seg: 10 });
  c.cyl(R + 0.4, R + 0.4, 0.14, 0, H + 0.04, 0, gold, { seg: 10 });
  if (c.winter) {
    c.cone(R * 0.72, 0.6, 0, H + 1.28, 0, SNOW, { seg: 10 });
  }
  c.ball(0.14, 0, H + 1.68, 0, 0xffd76a, { glow: true, phase: 0.1, medium: true });
  const starCount = c.low ? 6 : 10;
  for (let i = 0; i < starCount; i++) {
    const a = (i / starCount) * Math.PI * 2;
    const t = 0.25 + 0.48 * rand();
    const r = (R + 0.4) * (1 - t) + 0.02;
    c.ball(0.055, Math.sin(a) * r, H + 0.1 + 1.5 * t, Math.cos(a) * r, 0xffe9a8, { glow: true, phase: rand() });
  }

  // Doorway rug and draped fortune table with a glowing crystal ball.
  c.box(1.3, TENT_RUG_TOP, 1.55, 0, TENT_RUG_TOP / 2, 1.95, 0x5a2a3a);
  c.cyl(0.45, 0.39, 0.78, 0, 0.39, 2.22, PALETTE.teal, { seg: 8 });
  c.cyl(0.48, 0.48, 0.04, 0, 0.8, 2.22, gold, { seg: 8 });
  c.cyl(0.1, 0.13, 0.08, 0, 0.86, 2.22, gold, { seg: 6 });
  c.ball(0.18, 0, 1.05, 2.22, 0x9ff3ee, { glow: true, phase: 0.6, medium: true });
  if (!c.low) {
    // Small fortune deck spread on the table.
    for (let i = -1; i <= 1; i++) {
      c.box(0.08, 0.015, 0.12, i * 0.16, 0.83, 2.48, CREAM, { ry: i * 0.28 });
    }
  }

  // Sign over the doorway supported by two slim iron brackets, plus a lantern post beside the rug.
  c.sign(s.sign, 1.9, 0.46, 0, H + 0.42, R + 0.46, deep, { fg: 0xffd76a });
  for (const sx of [-1, 1]) {
    c.box(0.05, 0.24, 0.05, sx * 0.72, H + 0.16, R + 0.44, IRON);
    c.box(0.05, 0.05, 0.24, sx * 0.72, H + 0.05, R + 0.34, IRON);
  }
  c.box(0.05, 1.9, 0.05, 1.65, 0.95, 2.05, IRON);
  c.box(0.22, 0.28, 0.22, 1.65, 2.0, 2.05, 0xc9a2ff, { glow: true, phase: 0.8 });
  c.box(0.27, 0.04, 0.27, 1.65, 2.16, 2.05, IRON);
  c.lamp(0, 1.2, 2.25, 3.6, 0.9, true);
  c.lamp(1.65, 2.0, 2.05, 3.0, 0.6, false);

  c.collide({ type: 'cyl', x: c.ox, z: c.oz, r: R + 0.05, y0: c.oy - 0.5, y1: c.oy + 3.4 });
  const t = c.toWorld(0, 0, 2.22);
  c.collide({ type: 'cyl', x: t.x, z: t.z, r: 0.48, y0: c.oy - 0.5, y1: c.oy + 1.1 });
}
