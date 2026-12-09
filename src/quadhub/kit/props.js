// Props, arches, light strings, and standing-place ground discs for the Quad market.
import * as THREE from 'three';
import { PALETTE } from './collector.js';
import { STALL_FLOOR_TOP, TENT_RUG_TOP } from './stalls.js';

const {
  wood: WOOD, woodDark: WOOD_DK, woodLight: WOOD_LT, snow: SNOW, snowShade: SNOW_SH,
  iron: IRON, pine: PINE, pineLight: PINE_LT, red: RED, warm: WARM, multi: MULTI,
} = PALETTE;

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const ONE = new THREE.Vector3(1, 1, 1);

/**
 * Gateway arch: two timber-and-iron posts `posts` metres either side of centre across `faceDeg`,
 * a hanging lantern on each post, optional lettering on the facing side, and winter evergreen garland.
 * Keeps z-extent compact (<= 0.20 m) so the north arch at lz 24.8 stays strictly south of lz 24.5.
 */
function buildArch(c, p, rand) {
  const hw = p.posts || 2.4;
  const postH = 2.95;
  const archRise = 1.25;

  // Permanent posts, plinths, caps, and hanging post lanterns (brackets extend inward along x, zero z overhang).
  for (const sx of [-1, 1]) {
    const px = sx * hw;
    c.box(0.2, postH, 0.2, px, postH / 2, 0, WOOD_DK);
    c.box(0.28, 0.26, 0.28, px, 0.05, 0, IRON);
    c.box(0.26, 0.08, 0.26, px, postH + 0.04, 0, WOOD_LT);

    // Bracket extending inward toward the centre opening so nothing juts north of the arch line.
    const lx = px - sx * 0.34;
    c.box(0.36, 0.05, 0.05, px - sx * 0.2, 2.68, 0, IRON);
    c.box(0.05, 0.22, 0.05, px - sx * 0.18, 2.57, 0, IRON, { rz: sx * 0.7 });
    c.box(0.22, 0.3, 0.22, lx, 2.44, 0, 0xffd08a, { glow: true, phase: rand() });
    c.cone(0.2, 0.13, lx, 2.65, 0, IRON, { seg: 4, ry: Math.PI / 4 });
    c.box(0.26, 0.04, 0.26, lx, 2.27, 0, IRON);
    c.lamp(lx, 2.44, 0, 4.0, 0.85, true);

    const wp = c.toWorld(px, 0, 0);
    c.collide({ type: 'cyl', x: wp.x, z: wp.z, r: 0.22, y0: c.oy - 0.5, y1: c.oy + 3.2 });
  }

  // Permanent timber crossbeam and arched top frame.
  c.box(hw * 2 + 0.2, 0.1, 0.16, 0, postH - 0.06, 0, WOOD_DK);
  const segs = c.low ? 8 : 10;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI;
    const a1 = ((i + 1) / segs) * Math.PI;
    const am = (a0 + a1) / 2;
    const x0 = Math.cos(a0) * hw;
    const y0 = postH + Math.sin(a0) * archRise;
    const x1 = Math.cos(a1) * hw;
    const y1 = postH + Math.sin(a1) * archRise;
    const segLen = Math.hypot(x1 - x0, y1 - y0) + 0.04;
    const angle = Math.atan2(y1 - y0, x1 - x0);
    c.box(segLen, 0.13, 0.15, (x0 + x1) / 2, (y0 + y1) / 2, 0, WOOD, { rz: angle });

    // Winter garland wrapping the arch curve with lights (every second bulb skipped on low).
    if (c.winter) {
      c.box(segLen + 0.02, 0.24, 0.24, (x0 + x1) / 2, (y0 + y1) / 2 + 0.02, 0, i % 2 ? PINE : PINE_LT, { rz: angle });
      if (!c.low || i % 2 === 0) {
        c.ball(0.065, Math.cos(am) * (hw - 0.04), postH + Math.sin(am) * archRise, 0.14, MULTI[i % MULTI.length], { glow: true, phase: rand() });
        c.ball(0.065, Math.cos(a0) * (hw - 0.04), postH + Math.sin(a0) * archRise, -0.14, WARM[i % WARM.length], { glow: true, phase: rand() });
      }
    }
  }

  // Winter bow at the apex and snow caps on the posts (kept within |z| <= 0.18 m).
  if (c.winter) {
    const topY = postH + archRise;
    c.box(0.46, 0.24, 0.08, -0.2, topY - 0.12, 0.13, RED, { rz: 0.36 });
    c.box(0.46, 0.24, 0.08, 0.2, topY - 0.12, 0.13, RED, { rz: -0.36 });
    c.box(0.14, 0.18, 0.1, 0, topY - 0.14, 0.13, 0x7a1820);
    for (const sx of [-1, 1]) {
      c.box(0.28, 0.08, 0.26, sx * hw, postH + 0.11, 0, SNOW);
    }
  }

  // Optional arch lettering facing +z (which for faceDeg 180 is north, toward arriving players), clear of the garland.
  if (p.sign) {
    c.sign(p.sign, 3.35, 0.5, 0, postH + 0.29, 0.06, 0x143d28);
    for (const sx of [-1, 1]) c.box(0.06, 0.36, 0.06, sx * 1.4, postH + 0.06, 0.03, IRON);
  }
}

function buildBoard(c, p, rand) {
  const [sw, sd] = p.solid || [2.2, 0.3];
  const postX = sw / 2 - 0.1;
  for (const sx of [-1, 1]) c.box(0.14, 2.65, 0.14, sx * postX, 1.325, 0, WOOD_DK);
  c.box(sw - 0.12, 1.3, 0.08, 0, 1.56, 0, WOOD);
  c.box(sw - 0.24, 1.15, 0.03, 0, 1.56, 0.05, 0xc9a26b);
  if (!c.low) {
    const cols = [0xf6f3ea, 0xffe08a, 0xbfe3ff, 0xffc4b8, 0xcdebc0];
    for (let i = 0; i < 8; i++) {
      c.box(0.32, 0.38, 0.012, -0.68 + (i % 4) * 0.45, 1.8 - Math.floor(i / 4) * 0.48, 0.075, cols[(i * 3) % cols.length], { rz: (rand() - 0.5) * 0.15 });
    }
  }
  for (const s of [1, -1]) {
    c.box(sw + 0.34, 0.05, 0.46, 0, 2.8, s * 0.18, RED, { rx: s * 0.5 });
    if (c.winter) c.box(sw + 0.36, 0.07, 0.28, 0, 2.88, s * 0.11, SNOW, { rx: s * 0.5 });
  }
  c.sign('MARKET BOARD', sw - 0.2, 0.34, 0, 2.42, 0.06, 0x143d28);
  c.box(0.2, 0.26, 0.2, 0, 3.14, 0, 0xffd08a, { glow: true, phase: rand() });
  c.box(0.26, 0.05, 0.26, 0, 3.29, 0, IRON);
  c.lamp(0, 2.6, 0.65, 3.6, 0.9, true);
  c.collide({ type: 'box', x: c.ox, z: c.oz, w: sw, d: sd, rot: c.rotY, y0: c.oy - 0.5, y1: c.oy + 3.0 });
}

function buildSnowman(c, k) {
  const detail = c.low ? { medium: true } : { round: true };
  c.ball(0.5 * k, 0, 0.43 * k, 0, SNOW, { ...detail, sy: 0.88 });
  c.ball(0.39 * k, 0, 1.05 * k, 0, SNOW, { ...detail, sy: 0.92 });
  c.ball(0.27 * k, 0, 1.54 * k, 0, SNOW, { medium: true });
  c.cone(0.045 * k, 0.22 * k, 0, 1.54 * k, 0.32 * k, 0xf08a2c, { rx: Math.PI / 2, seg: 6 });
  for (const sx of [-1, 1]) c.box(0.04 * k, 0.04 * k, 0.03, sx * 0.09 * k, 1.63 * k, 0.24 * k, IRON);
  for (let i = 0; i < 3; i++) c.box(0.045 * k, 0.045 * k, 0.03, 0, (1.22 - i * 0.18) * k, 0.37 * k, IRON);
  c.cyl(0.29 * k, 0.31 * k, 0.11 * k, 0, 1.35 * k, 0, RED, { seg: 8 });
  c.box(0.13 * k, 0.38 * k, 0.05, 0.18 * k, 1.18 * k, 0.27 * k, RED, { rz: 0.15 });
  c.cyl(0.19 * k, 0.19 * k, 0.24 * k, 0, 1.88 * k, 0, IRON, { seg: 8 });
  c.cyl(0.3 * k, 0.3 * k, 0.03, 0, 1.76 * k, 0, IRON, { seg: 8 });
  for (const sx of [-1, 1]) c.box(0.5 * k, 0.035, 0.035, sx * 0.52 * k, 1.14 * k, 0, WOOD_DK, { rz: sx * 0.5 });
  c.collide({ type: 'cyl', x: c.ox, z: c.oz, r: 0.48 * k, y0: c.oy - 0.5, y1: c.oy + 1.8 * k });
}

function buildLantern(c, rand) {
  c.cyl(0.05, 0.075, 2.5, 0, 1.25, 0, IRON, { seg: 6 });
  c.cyl(0.15, 0.19, 0.1, 0, 0.05, 0, IRON, { seg: 6 });
  c.box(0.48, 0.05, 0.05, 0.2, 2.5, 0, IRON);
  c.box(0.25, 0.33, 0.25, 0.4, 2.25, 0, 0xffcf80, { glow: true, phase: rand() });
  c.cone(0.23, 0.15, 0.4, 2.49, 0, IRON, { seg: 4, ry: Math.PI / 4 });
  c.box(0.29, 0.04, 0.29, 0.4, 2.07, 0, IRON);
  if (c.winter) c.ball(0.11, 0.4, 2.6, 0, SNOW, { medium: true, sy: 0.55 });
  c.lamp(0.4, 2.25, 0, 4.4, 1.0, true);
  c.collide({ type: 'cyl', x: c.ox, z: c.oz, r: 0.16, y0: c.oy - 0.5, y1: c.oy + 2.6 });
}

function buildPine(c, k, rand) {
  c.cyl(0.08 * k, 0.11 * k, 0.5 * k, 0, 0.25 * k, 0, WOOD_DK, { seg: 6 });
  c.cone(0.92 * k, 1.18 * k, 0, 0.94 * k, 0, PINE, { seg: 7 });
  c.cone(0.7 * k, 1.02 * k, 0, 1.58 * k, 0, PINE_LT, { seg: 7 });
  c.cone(0.45 * k, 0.88 * k, 0, 2.16 * k, 0, PINE, { seg: 7 });
  c.cone(0.21 * k, 0.32 * k, 0, 2.48 * k, 0, SNOW, { seg: 7 });
  const bulbs = c.low ? 6 : 12;
  for (let i = 0; i < bulbs; i++) {
    const a = rand() * Math.PI * 2;
    const t = rand();
    const r = (0.86 - 0.6 * t) * k;
    c.ball(0.055, Math.sin(a) * r, (0.55 + 1.7 * t) * k, Math.cos(a) * r, MULTI[i % MULTI.length], { glow: true, phase: rand() });
  }
  c.lamp(0, 1.4 * k, 0, 2.4, 0.45, false);
  c.collide({ type: 'cyl', x: c.ox, z: c.oz, r: 0.26 * k, y0: c.oy - 0.5, y1: c.oy + 2.4 * k });
}

function buildCrate(c, p) {
  const k = p.scale || 1;
  const [sw, sd] = p.solid || [0.9 * k, 0.9 * k];
  c.box(0.74 * k, 0.58 * k, 0.74 * k, 0, 0.29 * k, 0, WOOD_LT);
  c.box(0.79 * k, 0.06, 0.79 * k, 0, 0.6 * k, 0, WOOD);
  c.box(0.48 * k, 0.38 * k, 0.48 * k, 0.08, 0.82 * k, 0.04, WOOD, { ry: 0.48 });
  c.collide({ type: 'box', x: c.ox, z: c.oz, w: sw, d: sd, rot: c.rotY, y0: c.oy - 0.5, y1: c.oy + 1.1 });
}

function buildBarrel(c, p) {
  const k = p.scale || 1;
  const r = p.solid ? Math.max(p.solid[0], p.solid[1]) / 2 : 0.35 * k;
  c.cyl(0.32 * k, 0.29 * k, 0.88 * k, 0, 0.44 * k, 0, WOOD, { seg: 8 });
  for (const y of [0.2, 0.68]) c.cyl(0.33 * k, 0.33 * k, 0.05, 0, y * k, 0, IRON, { seg: 8 });
  if (c.winter) c.ball(0.28 * k, 0, 0.9 * k, 0, SNOW, { medium: true, sy: 0.38 });
  c.collide({ type: 'cyl', x: c.ox, z: c.oz, r, y0: c.oy - 0.5, y1: c.oy + 1.0 });
}

function buildBench(c, p) {
  const [sw, sd] = p.solid || [1.8, 0.6];
  const seatW = sw - 0.08;
  c.box(seatW, 0.07, 0.46, 0, 0.46, 0, WOOD);
  c.box(seatW, 0.38, 0.06, 0, 0.77, -0.22, WOOD);
  for (const sx of [-1, 1]) c.box(0.07, 0.46, 0.42, sx * (seatW / 2 - 0.1), 0.23, 0, IRON);
  if (c.winter) c.box(seatW - 0.16, 0.045, 0.28, 0, 0.515, 0.02, SNOW);
  c.collide({ type: 'box', x: c.ox, z: c.oz, w: sw, d: sd, rot: c.rotY, y0: c.oy - 0.5, y1: c.oy + 0.9 });
}

/** Build one prop entry from HUB_PROPS. Winter props are skipped when c.winter is false. */
export function buildProp(c, p, rand) {
  if (p.winter && !c.winter) return;
  const k = p.scale || 1;
  if (p.kind === 'arch') buildArch(c, p, rand);
  else if (p.kind === 'board') buildBoard(c, p, rand);
  else if (p.kind === 'snowman') buildSnowman(c, k);
  else if (p.kind === 'lantern') buildLantern(c, rand);
  else if (p.kind === 'pine') buildPine(c, k, rand);
  else if (p.kind === 'snowpile') {
    const detail = c.low ? { medium: true } : { round: true };
    c.ball(0.95 * k, 0, 0.11, 0, SNOW, { ...detail, sx: 1.22, sy: 0.4, sz: 0.96, ry: rand() * 3 });
    c.ball(0.56 * k, 0.65 * k, 0.09, 0.28 * k, SNOW_SH, { medium: true, sx: 1.1, sy: 0.38, sz: 0.96 });
  } else if (p.kind === 'crate') buildCrate(c, p);
  else if (p.kind === 'barrel') buildBarrel(c, p);
  else if (p.kind === 'bench') buildBench(c, p);
}

/**
 * Build one catenary string of bulbs (winter only).
 * On the low tier every second bulb is left out and wire subdivision is reduced.
 */
export function buildLightString(c, s, rand) {
  if (!c.winter) return;
  const a = c.world(s.from[0], s.from[1]);
  const b = c.world(s.to[0], s.to[1]);
  const A = new THREE.Vector3(a[0], a[1] + s.from[2], a[2]);
  const B = new THREE.Vector3(b[0], b[1] + s.to[2], b[2]);
  const pal = s.palette === 'multi' ? MULTI : WARM;
  const sag = s.sag || 0.5;
  const pointAt = (t) => {
    const pt = A.clone().lerp(B, t);
    pt.y -= sag * 4 * t * (1 - t);
    return pt;
  };

  // Wire as open 3-sided tubes (6 triangles per segment).
  const wireSegs = c.low ? 4 : 6;
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  let prev = pointAt(0);
  for (let i = 1; i <= wireSegs; i++) {
    const next = pointAt(i / wireSegs);
    const d = next.clone().sub(prev);
    const len = d.length();
    if (len > 1e-4) {
      const g = new THREE.CylinderGeometry(0.013, 0.013, len, 3, 1, true);
      q.setFromUnitVectors(Z_AXIS, d.normalize()).multiply(qx);
      m.compose(prev.clone().add(next).multiplyScalar(0.5), q, ONE);
      g.applyMatrix4(m);
      c._push('matte', g, IRON, { world: true });
    }
    prev = next;
  }

  // Bulbs along the string (every second bulb skipped on low).
  const n = Math.max(2, s.bulbs | 0);
  const step = c.low ? 2 : 1;
  for (let i = 1; i <= n; i += step) {
    const pt = pointAt(i / (n + 1));
    c._push('glow', new THREE.OctahedronGeometry(0.082, 0), pal[(i + (n % 3)) % pal.length], {
      world: true,
      x: pt.x,
      y: pt.y - 0.085,
      z: pt.z,
      phase: rand(),
    });
    if (i % 3 === 0) c.lamps.push({ x: pt.x, y: pt.y, z: pt.z, r: 2.6, k: 0.3 });
  }
}

/** Add one soft dark ground shadow disc under every standing place of HUB_PEOPLE inside the matte mesh. */
export function buildStandingDiscs(c, people, stalls) {
  const stallById = new Map(stalls.map((s) => [s.id, s]));
  const seg = c.low ? 8 : 12;
  for (const p of Object.values(people)) {
    const st = p.stall ? stallById.get(p.stall) : null;
    if (st) {
      const [, baseY] = c.world(st.lx, st.lz);
      const top = st.kind === 'tent' ? TENT_RUG_TOP : STALL_FLOOR_TOP;
      c.groundDisc(p.lx, p.lz, 0.45, top + 0.015, 0x1b2028, 0x4b535e, { fixedY: baseY, seg });
    } else {
      c.groundDisc(p.lx, p.lz, 0.45, 0.035, 0x1b2028, 0x4b535e, { seg });
    }
  }
}
