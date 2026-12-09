// Original low-poly 3D scenery & dynamic effects for the four Quad Attractions:
//   1. Wolf Pack Claw Machine (arcade cabinet, 6 mini plushies inside, animated crane gantry)
//   2. Quad Photo Booth (walk-in deck, Reno Arch marquee topper, velvet curtains, vintage camera)
//   3. Reno Food Truck "SIERRA BITES" (low-poly truck, striped awning, serving window, rising steam)
//   4. Street Busker "Juno" (woven rug, amp crate + lantern, open guitar case, acoustic guitar,
//      live 3D chalkboard tip leaderboard CanvasTexture, floating notes & 108 BPM dance rings)
//
// Static scenery merges through src/quadhub/kit/collector.js into 4 draw calls (qf_matte, qf_glow,
// qf_signs, qf_pools) with baked night lighting and zero real point lights. Dynamic pieces stay tiny
// (<= 4 small meshes) so the total draw budget remains <= 9 draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HUB_NORTH_EDGE } from '../../shared/quad-hub.js';
import { BUSKER_BPM } from '../../shared/quadfun.js';
import { Collector, DEG, PALETTE, bakeNightLight, makeSignAtlas, poolGeometry, rng } from '../quadhub/kit/collector.js';

const {
  wood: WOOD, woodDark: WOOD_DK, woodLight: WOOD_LT, snow: SNOW, snowShade: SNOW_SH,
  iron: IRON, cream: CREAM, gold: GOLD, red: RED, navy: NAVY, blue: BLUE, silver: SILVER, plum: PLUM,
} = PALETTE;

const TERRACOTTA = 0xc94a36;
const TERRACOTTA_DK = 0x933223;
const WARM_BULB = 0xffe49a;
const NEON_CYAN = 0x58d4ff;
const NEON_GOLD = 0xffcf54;
const POOL_GAIN = Object.freeze({ low: 0.36, medium: 0.6, high: 1.0 });

function triCount(geo) {
  const pos = geo?.getAttribute?.('position');
  return pos ? Math.round(pos.count / 3) : 0;
}

function boxCollider(c, lx0, lz0, w, d, h = 2.6) {
  const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => c.toWorld(lx0 + x, 0, lz0 + z));
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, baseY = Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
    if (p.y < baseY) baseY = p.y;
  }
  c.collide({ minX, maxX, minZ, maxZ, minY: baseY - 0.5, maxY: baseY + h });
}

// ---- 1. WOLF PACK CLAW MACHINE --------------------------------------------------------------------------------------
function buildClawStatic(c, spot, rand) {
  const w = spot.w; // 3.6
  const d = spot.d; // 2.0
  // Low timber base platform & rear accent backdrop
  c.box(w, 0.08, d, 0, 0.04, 0, WOOD);
  c.box(w + 0.08, 0.05, d + 0.08, 0, 0.025, 0, WOOD_DK);

  // Main arcade cabinet (centred, 1.96 m wide, 2.38 m tall, 1.32 m deep)
  const cw = 1.96, cd = 1.32, cabZ = -0.18;
  // Lower cabinet base (navy + silver trim + prize chute + joystick deck)
  c.box(cw, 0.94, cd, 0, 0.55, cabZ, NAVY);
  c.box(cw + 0.04, 0.08, cd + 0.04, 0, 0.12, cabZ, SILVER);
  c.box(cw + 0.04, 0.07, cd + 0.04, 0, 0.99, cabZ, SILVER);
  // Front control shelf
  c.box(cw - 0.14, 0.14, 0.34, 0, 0.95, cabZ + cd / 2 + 0.14, BLUE);
  c.box(cw - 0.18, 0.03, 0.30, 0, 1.03, cabZ + cd / 2 + 0.14, SILVER);
  // Red joystick + arcade button + coin slot
  c.cyl(0.02, 0.02, 0.13, -0.34, 1.09, cabZ + cd / 2 + 0.15, IRON, { seg: 6 });
  c.ball(0.055, -0.34, 1.16, cabZ + cd / 2 + 0.15, RED, { medium: true });
  c.cyl(0.06, 0.065, 0.04, 0.04, 1.05, cabZ + cd / 2 + 0.15, GOLD, { seg: 8, glow: true, phase: 0.2 });
  c.box(0.18, 0.22, 0.04, 0.50, 0.80, cabZ + cd / 2 + 0.02, SILVER);
  c.box(0.03, 0.09, 0.05, 0.50, 0.82, cabZ + cd / 2 + 0.03, IRON);
  // Prize chute door on front-left
  c.box(0.56, 0.44, 0.06, -0.42, 0.44, cabZ + cd / 2 + 0.02, IRON);
  c.box(0.48, 0.36, 0.04, -0.42, 0.44, cabZ + cd / 2 + 0.04, 0x101824);
  // Decorative star stripes on sides
  for (const sx of [-1, 1]) {
    c.box(0.03, 0.62, cd - 0.24, sx * (cw / 2 + 0.015), 0.56, cabZ, GOLD);
    c.box(0.04, 0.42, cd - 0.42, sx * (cw / 2 + 0.02), 0.56, cabZ, BLUE);
  }

  // Upper showcase bay: 4 corner posts + back panel + interior prize tray + illuminated canopy
  const bayBot = 1.04, bayTop = 2.18, bayH = bayTop - bayBot;
  c.box(cw - 0.12, bayH, 0.08, 0, bayBot + bayH / 2, cabZ - cd / 2 + 0.05, 0x172b4a);
  // Soft inner showcase backlight strip
  c.box(cw - 0.26, 0.08, 0.06, 0, bayTop - 0.08, cabZ - cd / 2 + 0.12, WARM_BULB, { glow: true, phase: 0.4 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      c.box(0.10, bayH, 0.10, sx * (cw / 2 - 0.05), bayBot + bayH / 2, cabZ + sz * (cd / 2 - 0.05), SILVER);
      if (sz === 1) {
        c.box(0.04, bayH - 0.14, 0.04, sx * (cw / 2 - 0.01), bayBot + bayH / 2, cabZ + cd / 2 - 0.01, NEON_CYAN, { glow: true, phase: sx > 0 ? 0.1 : 0.6 });
      }
    }
  }
  // Interior prize bed + 6 colorful mini pet plushies sitting inside!
  c.box(cw - 0.20, 0.06, cd - 0.22, 0, bayBot + 0.04, cabZ, CREAM);
  const plushSpecs = [
    { x: -0.60, z: cabZ + 0.18, col: 0x7b93b0, ears: true },   // Wolf Pup
    { x: -0.22, z: cabZ - 0.10, col: 0xc9a87a, tall: true },   // Jackrabbit
    { x:  0.18, z: cabZ + 0.20, col: 0x8b9d77 },               // Sage Grouse
    { x:  0.58, z: cabZ - 0.08, col: 0x3da8c4, round: true },  // Tahoe Trout
    { x: -0.44, z: cabZ - 0.24, col: 0x5e5285 },               // Campus Raven
    { x:  0.40, z: cabZ + 0.24, col: 0xdfb968, horns: true },  // Bighorn Lamb
  ];
  for (const pl of plushSpecs) {
    c.ball(0.13, pl.x, bayBot + 0.19, pl.z, pl.col, { medium: true });
    c.ball(0.095, pl.x, bayBot + 0.34, pl.z + 0.02, pl.col, { medium: true });
    if (pl.ears || pl.tall) {
      const eh = pl.tall ? 0.13 : 0.07;
      for (const ex of [-0.045, 0.045]) c.cone(0.028, eh, pl.x + ex, bayBot + 0.42 + eh / 2, pl.z + 0.02, pl.col, { seg: 5 });
    }
    if (pl.horns) {
      for (const ex of [-0.065, 0.065]) c.ball(0.032, pl.x + ex, bayBot + 0.41, pl.z + 0.02, GOLD);
    }
  }
  // Overhead crane rail bars inside bay
  c.box(cw - 0.24, 0.04, 0.05, 0, bayTop - 0.10, cabZ - 0.28, IRON);
  c.box(cw - 0.24, 0.04, 0.05, 0, bayTop - 0.10, cabZ + 0.28, IRON);

  // Marquee crown & glowing bulbs + sign
  c.box(cw + 0.14, 0.44, cd + 0.16, 0, bayTop + 0.22, cabZ, NAVY);
  c.box(cw + 0.18, 0.06, cd + 0.20, 0, bayTop + 0.45, cabZ, GOLD);
  if (c.winter) {
    c.box(cw + 0.22, 0.08, cd + 0.24, 0, bayTop + 0.51, cabZ, SNOW);
  }
  for (let i = 0; i < 6; i++) {
    const bx = -cw / 2 + 0.16 + i * ((cw - 0.32) / 5);
    c.ball(0.045, bx, bayTop + 0.44, cabZ + cd / 2 + 0.09, i % 2 ? NEON_GOLD : WARM_BULB, { glow: true, phase: (i * 0.17) % 1 });
  }
  c.sign('WOLF PACK CLAW', 1.82, 0.34, 0, bayTop + 0.22, cabZ + cd / 2 + 0.09, NAVY, { fg: NEON_GOLD });

  // Side decorative keepsake poster stand on right flank of platform
  c.box(0.06, 1.48, 0.06, 1.38, 0.78, -0.10, WOOD_DK);
  c.sign('15 WB · PRIZE', 0.68, 0.36, 1.38, 1.34, -0.04, BLUE, { fg: CREAM });

  // Warm night illumination + ground pool
  c.lamp(0, 2.15, cabZ + cd / 2 + 0.35, 4.2, 1.0, true);
  // Collider around the arcade cabinet (keeps platform front open)
  boxCollider(c, 0, cabZ, cw + 0.12, cd + 0.24, 2.7);
  void rand;
}

// ---- 2. QUAD PHOTO BOOTH --------------------------------------------------------------------------------------------
function buildPhotoStatic(c, spot, rand) {
  const w = spot.w; // 4.6
  const d = spot.d; // 2.0
  // Flush wooden posing deck (walkable, low 0.06 m height)
  c.box(w, 0.06, d, 0, 0.03, 0, WOOD_LT);
  c.box(w + 0.08, 0.04, d + 0.08, 0, 0.02, 0, WOOD_DK);
  // Red velvet posing runner mat centred on deck
  c.box(2.8, 0.015, 1.15, 0, 0.068, 0.25, RED);
  c.box(2.92, 0.012, 1.25, 0, 0.064, 0.25, GOLD);

  // Rear scenic backdrop wall (sits at -d/2 + 0.16 so front 1.68 m is completely open for 4 players!)
  const wallZ = -d / 2 + 0.16;
  const wallH = 2.45;
  c.box(w - 0.16, wallH, 0.12, 0, 0.06 + wallH / 2, wallZ, NAVY);
  // Vertical Nevada blue & silver photo backdrop panels
  for (let i = 0; i < 5; i++) {
    const sx = -1.6 + i * 0.8;
    c.box(0.32, wallH - 0.32, 0.03, sx, 0.06 + wallH / 2, wallZ + 0.07, i % 2 ? BLUE : SILVER);
  }
  // Draped cranberry velvet side curtains framing the booth
  for (const side of [-1, 1]) {
    const cx = side * (w / 2 - 0.32);
    c.box(0.46, wallH - 0.06, 0.34, cx, 0.06 + wallH / 2, wallZ + 0.18, RED);
    c.box(0.50, 0.10, 0.38, cx, 1.15, wallZ + 0.19, GOLD); // gold curtain tieback
    // Corner timber columns with warm vanity bulbs
    const px = side * (w / 2 - 0.08);
    c.box(0.14, wallH + 0.18, 0.14, px, 0.06 + (wallH + 0.18) / 2, wallZ + 0.12, WOOD_DK);
    for (let k = 0; k < 5; k++) {
      c.ball(0.045, px - side * 0.06, 0.55 + k * 0.44, wallZ + 0.22, WARM_BULB, { glow: true, phase: (k * 0.19 + (side > 0 ? 0.5 : 0)) % 1 });
    }
  }

  // Iconic miniature Reno Arch spanning the top of the Photo Booth!
  const archY = wallH + 0.12;
  c.box(w + 0.10, 0.24, 0.34, 0, archY + 0.12, wallZ + 0.08, NAVY);
  c.box(w + 0.16, 0.06, 0.38, 0, archY + 0.26, wallZ + 0.08, SILVER);
  // Curved arch ribs + glowing bulbs rising above the header
  const archPts = 9;
  for (let i = 0; i < archPts; i++) {
    const u = -1 + (2 * i) / (archPts - 1);
    const ax = u * 1.95;
    const ay = archY + 0.30 + (1 - u * u) * 0.72;
    c.box(0.52, 0.12, 0.16, ax, ay, wallZ + 0.08, NAVY, { rz: -u * 0.48 });
    c.ball(0.055, ax, ay + 0.09, wallZ + 0.17, i === 4 ? NEON_GOLD : WARM_BULB, { glow: true, phase: i * 0.11 });
  }
  // Star finial at apex of miniature Reno Arch
  c.ball(0.14, 0, archY + 1.15, wallZ + 0.08, NEON_GOLD, { glow: true, phase: 0.25 });
  // Signs
  c.sign('PHOTO BOOTH', 2.4, 0.34, 0, archY + 0.12, wallZ + 0.26, NAVY, { fg: NEON_GOLD });
  c.sign('BIGGEST LITTLE CITY', 2.6, 0.34, 0, wallH - 0.30, wallZ + 0.10, BLUE, { fg: CREAM });
  if (c.winter) {
    c.box(w + 0.18, 0.07, 0.36, 0, archY + 0.31, wallZ + 0.08, SNOW);
  }

  // Vintage tripod camera pillar tucked cleanly at front-right corner
  const tx = w / 2 - 0.36, tz = d / 2 - 0.32;
  c.cyl(0.03, 0.035, 1.24, tx, 0.68, tz, WOOD_DK, { seg: 6 });
  c.box(0.32, 0.24, 0.24, tx, 1.38, tz, IRON, { ry: -0.35 });
  c.cyl(0.08, 0.095, 0.14, tx - 0.08, 1.38, tz - 0.12, GOLD, { seg: 8, rx: Math.PI / 2, ry: -0.35 });
  c.ball(0.06, tx, 1.56, tz, WARM_BULB, { glow: true, phase: 0.7 });

  // Warm overhead illumination + light pool over posing deck
  c.lamp(0, 2.35, 0.35, 4.6, 1.05, true);
  // Collider ONLY on rear backdrop wall so players freely step onto the posing deck!
  boxCollider(c, 0, wallZ, w - 0.08, 0.42, 2.7);
  void rand;
}

// ---- 3. RENO FOOD TRUCK ("SIERRA BITES") ----------------------------------------------------------------------------
function buildTruckStatic(c, spot, rand) {
  const w = spot.w; // 5.0 (length along local X)
  const d = spot.d; // 2.4 (width along local Z; serving window faces +z)
  const bodyLen = 3.55;
  const bodyX = -0.52;
  const cabX = 1.66;
  const bodyH = 2.28;
  const baseY = 0.42;

  // Chassis & dark underside
  c.box(w - 0.24, 0.22, d - 0.34, 0.04, 0.36, 0, IRON);
  // 4 chunky dark rubber wheels + silver hubs
  for (const wx of [-1.42, 1.56]) {
    for (const wz of [-d / 2 + 0.18, d / 2 - 0.18]) {
      c.cyl(0.36, 0.36, 0.24, wx, 0.36, wz, IRON, { seg: 10, rx: Math.PI / 2 });
      c.cyl(0.18, 0.18, 0.26, wx, 0.36, wz, SILVER, { seg: 8, rx: Math.PI / 2 });
    }
  }

  // Main truck cargo body (terracotta lower + Nevada blue stripe + cream upper)
  c.box(bodyLen, 0.96, d - 0.16, bodyX, baseY + 0.48, 0, TERRACOTTA);
  c.box(bodyLen + 0.03, 0.16, d - 0.12, bodyX, baseY + 1.02, 0, NAVY);
  c.box(bodyLen, 1.12, d - 0.16, bodyX, baseY + 1.66, 0, CREAM);
  // Roof cap + snow dusting + roof vent hood
  c.box(bodyLen + 0.10, 0.12, d - 0.06, bodyX, baseY + bodyH, 0, TERRACOTTA_DK);
  c.box(0.86, 0.26, 0.68, bodyX - 0.3, baseY + bodyH + 0.18, -0.1, SILVER);
  if (c.winter) {
    c.box(bodyLen + 0.08, 0.07, d - 0.12, bodyX, baseY + bodyH + 0.09, 0, SNOW);
  }

  // Cab (right/+x end of truck)
  c.box(1.16, 1.58, d - 0.24, cabX, baseY + 0.79, 0, TERRACOTTA);
  c.box(1.18, 0.14, d - 0.20, cabX, baseY + 1.02, 0, NAVY);
  c.box(1.12, 0.66, d - 0.28, cabX - 0.02, baseY + 1.54, 0, CREAM);
  // Tinted windshield & side cab windows
  c.box(0.08, 0.56, d - 0.52, cabX + 0.55, baseY + 1.46, 0, 0x223850);
  for (const sz of [-1, 1]) {
    c.box(0.62, 0.48, 0.05, cabX + 0.08, baseY + 1.46, sz * ((d - 0.24) / 2), 0x223850);
  }
  // Chrome bumpers, headlights & ruby taillights
  c.box(0.14, 0.18, d - 0.20, cabX + 0.62, baseY + 0.18, 0, SILVER);
  c.box(0.12, 0.18, d - 0.20, bodyX - bodyLen / 2 - 0.06, baseY + 0.18, 0, SILVER);
  for (const sz of [-0.66, 0.66]) {
    c.box(0.08, 0.18, 0.26, cabX + 0.58, baseY + 0.54, sz, WARM_BULB, { glow: true, phase: 0.15 });
    c.box(0.08, 0.18, 0.22, bodyX - bodyLen / 2 - 0.02, baseY + 0.54, sz, RED, { glow: true, phase: 0.65 });
  }

  // Serving window on +z front side: warm glowing recessed interior + stainless shelf + mini food props
  const frontZ = (d - 0.16) / 2;
  c.box(2.42, 0.92, 0.10, bodyX, baseY + 1.54, frontZ - 0.02, 0xffe2a8, { glow: true, phase: 0.35 });
  c.box(2.54, 0.08, 0.42, bodyX, baseY + 1.06, frontZ + 0.20, SILVER); // serving counter
  // Mini cocoa urn, taco basket & churro cup on counter
  c.cyl(0.14, 0.12, 0.30, bodyX - 0.82, baseY + 1.24, frontZ + 0.18, 0x7c4a2d, { seg: 8 });
  c.box(0.38, 0.10, 0.22, bodyX + 0.04, baseY + 1.15, frontZ + 0.18, GOLD);
  c.cyl(0.09, 0.07, 0.22, bodyX + 0.78, baseY + 1.20, frontZ + 0.18, TERRACOTTA, { seg: 7 });

  // Striped serving awning above window
  const stripes = 7;
  const awW = 2.86;
  const sw = awW / stripes;
  for (let i = 0; i < stripes; i++) {
    c.box(sw + 0.005, 0.06, 0.86, bodyX - awW / 2 + sw * (i + 0.5), baseY + 2.10, frontZ + 0.38, i % 2 ? CREAM : TERRACOTTA, { rx: 0.32 });
  }
  // String of warm mini bulbs under awning lip
  for (let i = 0; i < 6; i++) {
    const bx = bodyX - 1.15 + i * 0.46;
    c.ball(0.04, bx, baseY + 1.92, frontZ + 0.76, WARM_BULB, { glow: true, phase: (i * 0.18) % 1 });
  }

  // Rooftop & side signage
  c.sign('SIERRA BITES', 2.4, 0.42, bodyX, baseY + bodyH + 0.32, frontZ - 0.05, TERRACOTTA_DK, { fg: CREAM, doubleSided: true });
  c.sign('COCOA · TACOS · CHURRO', 2.2, 0.34, bodyX, baseY + 0.56, frontZ + 0.03, 0x1e252e, { fg: NEON_GOLD });

  c.lamp(bodyX, 2.35, frontZ + 0.85, 5.2, 1.1, true);
  boxCollider(c, 0.06, 0, w - 0.10, d - 0.06, 2.8);
  void rand;
}

// ---- 4. STREET BUSKER ("JUNO") --------------------------------------------------------------------------------------
function buildBuskerStatic(c, spot, rand) {
  // Flat walkable woven street rug (no collider!)
  c.box(2.55, 0.03, 1.85, 0, 0.015, 0.08, PLUM);
  c.box(2.35, 0.035, 1.65, 0, 0.018, 0.08, RED);
  c.box(1.95, 0.04, 1.25, 0, 0.020, 0.08, GOLD);
  c.box(1.75, 0.042, 1.05, 0, 0.021, 0.08, 0x5c2438);

  // Vintage wooden amp crate & warm glowing brass lantern (back-left corner)
  const ax = -0.96, az = -0.52;
  c.box(0.58, 0.54, 0.46, ax, 0.27, az, WOOD_DK);
  c.box(0.48, 0.42, 0.04, ax, 0.27, az + 0.23, 0x2b2420);
  c.box(0.48, 0.06, 0.05, ax, 0.48, az + 0.23, GOLD);
  // Warm lantern on top of amp
  c.box(0.18, 0.04, 0.18, ax, 0.56, az, IRON);
  c.box(0.14, 0.24, 0.14, ax, 0.70, az, WARM_BULB, { glow: true, phase: 0.3 });
  c.cone(0.14, 0.12, ax, 0.88, az, IRON, { seg: 4 });

  // Open wooden guitar case / tip jar resting at front-left of rug
  const gx = -0.34, gz = 0.56;
  c.box(0.68, 0.10, 0.34, gx, 0.08, gz, WOOD_DK, { ry: 0.22 });
  c.box(0.60, 0.04, 0.26, gx, 0.12, gz, RED, { ry: 0.22 });
  // Open lid tilted up behind case
  c.box(0.68, 0.30, 0.05, gx - 0.04, 0.24, gz - 0.15, WOOD_DK, { ry: 0.22, rx: -0.25 });
  // Gleaming Wolf Buck tip coins inside case
  for (let i = 0; i < 6; i++) {
    c.cyl(0.042, 0.042, 0.02, gx - 0.16 + i * 0.065, 0.145, gz + (i % 2 ? 0.04 : -0.03), i % 2 ? GOLD : SILVER, { seg: 6, glow: i % 3 === 0, phase: i * 0.2 });
  }

  // Wooden A-frame easel frame (back-right corner; the live chalkboard CanvasTexture plane mounts on it in dynamic group!)
  const ex = 1.02, ez = -0.34;
  for (const lx of [-0.46, 0.46]) {
    c.box(0.06, 1.56, 0.06, ex + lx, 0.78, ez, WOOD_DK, { rx: -0.14 });
    c.box(0.06, 1.48, 0.06, ex + lx, 0.74, ez - 0.38, WOOD_DK, { rx: 0.16 });
  }
  c.box(1.06, 0.06, 0.07, ex, 0.56, ez + 0.03, WOOD_LT);
  c.box(1.06, 0.78, 0.06, ex, 1.02, ez - 0.02, WOOD_DK, { rx: -0.14 });

  // Small string-light arch poles flanking the back of Juno's rug
  for (const sx of [-1.24, 1.24]) {
    c.cyl(0.035, 0.04, 2.30, sx, 1.15, -0.78, IRON, { seg: 6 });
  }
  for (let i = 0; i < 7; i++) {
    const u = -1 + (2 * i) / 6;
    const bx = u * 1.18;
    const by = 2.24 - (1 - u * u) * 0.26;
    c.ball(0.045, bx, by, -0.78, i % 2 ? NEON_GOLD : 0xc084fc, { glow: true, phase: (i * 0.15) % 1 });
  }
  c.sign('QUAD BUSKER', 1.48, 0.28, 0, 2.38, -0.78, PLUM, { fg: NEON_GOLD });

  c.lamp(0, 1.85, 0.2, 4.4, 1.0, true);
  // Tiny colliders ONLY on amp crate and easel so rug & front dance floor are completely open!
  boxCollider(c, ax, az, 0.64, 0.52, 1.1);
  boxCollider(c, ex, ez - 0.16, 1.04, 0.54, 1.6);
  void rand;
}

// ---- LIVE CHALKBOARD CANVAS TEXTURE FOR BUSKER LEADERBOARD ---------------------------------------------------------
function paintChalkboard(canvas, board = []) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) return;
  const W = canvas.width, H = canvas.height;
  // Deep slate chalkboard background
  ctx.fillStyle = '#182226';
  ctx.fillRect(0, 0, W, H);
  // Subtle chalk border
  ctx.strokeStyle = 'rgba(242, 207, 136, 0.85)';
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  // Title
  ctx.fillStyle = '#f2cf88';
  ctx.font = '800 34px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText("TODAY'S TOP TIPS", W / 2, 56);
  // Divider line
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(42, 86);
  ctx.lineTo(W - 42, 86);
  ctx.stroke();

  const rows = Array.isArray(board) ? board.slice(0, 5) : [];
  if (!rows.length) {
    ctx.fillStyle = '#cfd8e3';
    ctx.font = '600 26px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText('Tip Juno to lead', W / 2, 185);
    ctx.fillStyle = '#f2cf88';
    ctx.fillText('today\'s board!', W / 2, 226);
    ctx.fillStyle = 'rgba(207,216,227,0.75)';
    ctx.font = '500 20px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText('Dance nearby to join the beat', W / 2, 306);
    return;
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const y = 126 + i * 48;
    const rank = Number.isInteger(r.rank) ? r.rank : i + 1;
    const name = String(r.name || 'Student').slice(0, 18);
    const total = Math.max(0, Math.floor(Number(r.total) || 0));
    ctx.textAlign = 'left';
    ctx.fillStyle = rank === 1 ? '#ffd86b' : '#eef3fa';
    ctx.font = `${rank === 1 ? '800' : '600'} 25px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.fillText(`${rank}. ${name}`, 36, y, W - 180);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#8fc2ff';
    ctx.font = '700 25px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(`${total} WB`, W - 36, y);
  }
}

// ---- DYNAMIC ANIMATED SUB-PIECES (<= 4 small meshes) ---------------------------------------------------------------
function createCraneDynamic() {
  const g = new THREE.Group();
  g.name = 'qf_crane';
  const mat = new THREE.MeshStandardMaterial({ color: 0xd9e1eb, roughness: 0.4, metalness: 0.45 });
  const clawMat = new THREE.MeshStandardMaterial({ color: 0xf2cf88, roughness: 0.35, metalness: 0.5 });
  const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.24), mat);
  carriage.position.set(0, 2.02, -0.18);
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.46, 6), mat);
  cable.position.set(0, -0.24, 0);
  const prongRoot = new THREE.Group();
  prongRoot.position.set(0, -0.46, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.20, 0.03), clawMat);
    prong.position.set(Math.cos(a) * 0.08, -0.08, Math.sin(a) * 0.08);
    prong.rotation.z = -Math.cos(a) * 0.35;
    prong.rotation.x = Math.sin(a) * 0.35;
    prongRoot.add(prong);
  }
  carriage.add(cable, prongRoot);
  g.add(carriage);
  return {
    group: g,
    carriage,
    cable,
    prongRoot,
    dispose() {
      g.traverse((o) => { if (o.isMesh) o.geometry?.dispose?.(); });
      mat.dispose();
      clawMat.dispose();
    },
  };
}

function createBuskerDynamic(hasDoc) {
  const g = new THREE.Group();
  g.name = 'qf_busker_dyn';
  // 1. Live 3D Chalkboard plane mounted on easel at (1.02, 1.02, -0.30)
  let boardCanvas = null;
  let boardTex = null;
  if (hasDoc) {
    boardCanvas = document.createElement('canvas');
    boardCanvas.width = 512;
    boardCanvas.height = 384;
    paintChalkboard(boardCanvas, []);
    boardTex = new THREE.CanvasTexture(boardCanvas);
    boardTex.colorSpace = THREE.SRGBColorSpace;
  }
  const boardGeo = new THREE.PlaneGeometry(0.96, 0.70);
  const boardMat = new THREE.MeshStandardMaterial({
    map: boardTex,
    color: boardTex ? 0xffffff : 0x182226,
    roughness: 0.9,
    metalness: 0,
    emissive: 0xffffff,
    emissiveMap: boardTex,
    emissiveIntensity: 0.25,
  });
  const boardMesh = new THREE.Mesh(boardGeo, boardMat);
  boardMesh.name = 'qf_busker_board';
  boardMesh.position.set(1.02, 1.02, -0.32);
  boardMesh.rotation.x = -0.14;
  g.add(boardMesh);

  // 2. Low-poly acoustic guitar resting beside Juno (sways on the 108 BPM beat!)
  const guitarGroup = new THREE.Group();
  guitarGroup.position.set(0.32, 0.96, -0.02);
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xc58240, roughness: 0.65, metalness: 0.05 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x3b2314, roughness: 0.75, metalness: 0.05 });
  const lowerBody = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.09, 10), woodMat);
  lowerBody.rotation.x = Math.PI / 2;
  const upperBody = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.09, 10), woodMat);
  upperBody.rotation.x = Math.PI / 2;
  upperBody.position.set(-0.14, 0.12, 0);
  const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.096, 8), darkMat);
  hole.rotation.x = Math.PI / 2;
  hole.position.set(-0.05, 0.04, 0);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.055, 0.035), darkMat);
  neck.position.set(-0.36, 0.28, 0);
  neck.rotation.z = -0.68;
  guitarGroup.add(lowerBody, upperBody, hole, neck);
  g.add(guitarGroup);

  // 3. Concentric golden beat pulse ring on the ground around Juno's rug (glows when dancing!)
  const ringGeo = new THREE.RingGeometry(1.75, 2.05, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffd36b,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const beatRing = new THREE.Mesh(ringGeo, ringMat);
  beatRing.name = 'qf_dance_ring';
  beatRing.position.set(0, 0.055, 0.45);
  g.add(beatRing);

  // 4. Floating golden musical notes / sparkles rising above Juno (single Points draw call)
  const NOTE_N = 14;
  const notePos = new Float32Array(NOTE_N * 3);
  const noteCol = new Float32Array(NOTE_N * 3);
  const pal = [[1.0, 0.85, 0.42], [0.78, 0.58, 1.0], [0.62, 0.86, 1.0]];
  for (let i = 0; i < NOTE_N; i++) {
    const c = pal[i % pal.length];
    noteCol[i * 3] = c[0]; noteCol[i * 3 + 1] = c[1]; noteCol[i * 3 + 2] = c[2];
  }
  const noteGeo = new THREE.BufferGeometry();
  noteGeo.setAttribute('position', new THREE.BufferAttribute(notePos, 3));
  noteGeo.setAttribute('color', new THREE.BufferAttribute(noteCol, 3));
  const noteMat = new THREE.PointsMaterial({
    size: 0.16,
    vertexColors: true,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const notes = new THREE.Points(noteGeo, noteMat);
  notes.name = 'qf_busker_notes';
  notes.frustumCulled = false;
  g.add(notes);

  return {
    group: g,
    guitarGroup,
    beatRing,
    ringMat,
    notes,
    notePos,
    noteGeo,
    updateBoard(board) {
      if (!boardCanvas || !boardTex) return;
      paintChalkboard(boardCanvas, board);
      boardTex.needsUpdate = true;
    },
    dispose() {
      g.traverse((o) => { if (o.isMesh || o.isPoints) o.geometry?.dispose?.(); });
      boardMat.dispose();
      boardTex?.dispose?.();
      woodMat.dispose();
      darkMat.dispose();
      ringMat.dispose();
      noteMat.dispose();
    },
  };
}

/**
 * Build the four Quad Attractions' 3D scenery and dynamic visual pieces.
 * @param {object} frame  quadFrame(ring) from shared/quad-hub.js
 * @param {(x: number, z: number) => number} heightAt
 * @param {{ spots: Array, quality?: 'low'|'medium'|'high', winter?: boolean }} opts
 */
export function buildQuadFun(frame, heightAt = () => 0, { spots = [], quality = 'high', winter = true } = {}) {
  const c = new Collector(frame, heightAt, { quality, winter });
  const rand = rng(0x90ad + 3571);
  const byId = new Map();

  for (const s of spots) {
    if (!s || !Number.isFinite(s.lx) || !Number.isFinite(s.lz)) continue;
    byId.set(s.id, s);
    c.at(s.lx, s.lz, s.faceDeg || 0);
    if (s.id === 'claw') buildClawStatic(c, s, rand);
    else if (s.id === 'photo') buildPhotoStatic(c, s, rand);
    else if (s.id === 'truck') buildTruckStatic(c, s, rand);
    else if (s.id === 'busker') buildBuskerStatic(c, s, rand);
  }

  const uniforms = { uHubTime: { value: 0 }, uHubNight: { value: 0 } };
  const matteGeo = c.matte.length ? mergeGeometries(c.matte, false) : new THREE.BufferGeometry();
  const glowGeo = c.glow.length ? mergeGeometries(c.glow, false) : new THREE.BufferGeometry();
  for (const g of c.matte) g.dispose();
  for (const g of c.glow) g.dispose();
  if (matteGeo.getAttribute('position')) bakeNightLight(matteGeo, c.lamps);

  const matteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.86, metalness: 0.04 });
  matteMat.onBeforeCompile = (sh) => {
    sh.uniforms.uHubNight = uniforms.uHubNight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHubLit;\nvarying float vHubLit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHubLit = aHubLit;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHubLit;\nuniform float uHubNight;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.76, 0.48) * vHubLit * 0.92 * smoothstep(0.05, 0.6, uHubNight);',
      );
  };
  matteMat.customProgramCacheKey = () => 'quadfun_matte_v1';

  const glowMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.32, metalness: 0.0 });
  glowMat.onBeforeCompile = (sh) => {
    sh.uniforms.uHubNight = uniforms.uHubNight;
    sh.uniforms.uHubTime = uniforms.uHubTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHubPhase;\nvarying float vHubPhase;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHubPhase = aHubPhase;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHubPhase;\nuniform float uHubNight;\nuniform float uHubTime;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n{ float tw = 0.82 + 0.18 * sin(uHubTime * (1.8 + vHubPhase * 1.4) + vHubPhase * 6.28318);\n  totalEmissiveRadiance += diffuseColor.rgb * mix(0.45, 2.35, smoothstep(0.05, 0.55, uHubNight)) * tw; }',
      );
  };
  glowMat.customProgramCacheKey = () => 'quadfun_glow_v1';

  const atlas = makeSignAtlas(c.signs);
  const signGeo = new THREE.BufferGeometry();
  const uv = [];
  for (let i = 0; i < c.signUv.length; i += 3) {
    const r = atlas.rect.get(c.signUv[i]);
    uv.push(r[0] + c.signUv[i + 1] * r[2], r[1] + c.signUv[i + 2] * r[3]);
  }
  signGeo.setAttribute('position', new THREE.Float32BufferAttribute(c.signPos, 3));
  signGeo.setAttribute('normal', new THREE.Float32BufferAttribute(c.signNrm, 3));
  signGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const signMat = new THREE.MeshStandardMaterial({
    map: atlas.tex,
    roughness: 0.88,
    metalness: 0,
    emissive: 0xffffff,
    emissiveMap: atlas.tex,
    emissiveIntensity: 0.15,
  });

  const poolGeo = poolGeometry(c.pools, frame, heightAt, HUB_NORTH_EDGE, { low: c.low });
  const poolMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    opacity: 0,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const root = new THREE.Group();
  root.name = 'quadfun:root';
  const matte = new THREE.Mesh(matteGeo, matteMat);
  matte.name = 'qf_matte';
  matte.receiveShadow = true;
  const glow = new THREE.Mesh(glowGeo, glowMat);
  glow.name = 'qf_glow';
  const signs = new THREE.Mesh(signGeo, signMat);
  signs.name = 'qf_signs';
  const pools = new THREE.Mesh(poolGeo, poolMat);
  pools.name = 'qf_pools';
  pools.renderOrder = 2;
  pools.visible = false;
  root.add(matte, glow, signs, pools);

  // Place dynamic pieces on their attraction transforms
  const placeAt = (obj, s) => {
    const [wx, wz] = frame.toWorld(s.lx, s.lz);
    obj.position.set(wx, heightAt(wx, wz), wz);
    obj.rotation.y = frame.rotY - (s.faceDeg || 0) * DEG;
    obj.userData.quadFunId = s.id;
  };

  let crane = null;
  if (byId.has('claw')) {
    crane = createCraneDynamic();
    placeAt(crane.group, byId.get('claw'));
    root.add(crane.group);
  }

  let buskerDyn = null;
  const hasDoc = typeof document !== 'undefined' && typeof document.createElement === 'function';
  if (byId.has('busker')) {
    buskerDyn = createBuskerDynamic(hasDoc);
    placeAt(buskerDyn.group, byId.get('busker'));
    root.add(buskerDyn.group);
  }

  // Clickable invisible hit boxes for Photo Booth and Claw Machine (raycast target only, never rendered)
  const clickTargets = [];
  for (const id of ['claw', 'photo', 'truck', 'busker']) {
    const s = byId.get(id);
    if (!s) continue;
    const [wx, wz] = frame.toWorld(s.lx, s.lz);
    clickTargets.push({ id, x: wx, y: heightAt(wx, wz), z: wz, radius: Math.max(s.w, s.d) * 0.55 });
  }

  let poolGain = 1.0;
  let lastNight = 0;
  let clawAnimT = -1;
  let dancerCount = 0;
  let disposed = false;

  const matteTris = triCount(matteGeo);
  const glowTris = triCount(glowGeo);
  const signTris = triCount(signGeo);
  const poolTris = triCount(poolGeo);
  const stats = {
    staticDraws: 4,
    draws: 4 + (crane ? 1 : 0) + (buskerDyn ? 4 : 0),
    triangles: matteTris + glowTris + signTris + poolTris,
    pointLights: 0,
    quality,
    winter: !!winter,
  };

  const syncPools = () => {
    poolMat.opacity = poolGain * Math.min(1, Math.max(0, (lastNight - 0.08) / 0.5));
    pools.visible = poolMat.opacity > 0.01;
  };

  const applyQuality = (q) => {
    matte.castShadow = q !== 'low';
    poolGain = POOL_GAIN[q] ?? 1.0;
    stats.quality = q;
    syncPools();
  };
  applyQuality(quality);

  const beatHz = BUSKER_BPM / 60;

  return {
    root,
    colliders: c.colliders,
    clickTargets,
    stats,
    applyQuality,
    triggerClawAnim() { clawAnimT = 0; },
    setDancerCount(n) { dancerCount = Math.max(0, Math.floor(Number(n) || 0)); },
    updateLeaderboard(board) { buskerDyn?.updateBoard(board); },
    update(timeSeconds, night0to1, dt = 0.016) {
      if (disposed) return;
      const t = Number(timeSeconds) || 0;
      const night = Math.min(1, Math.max(0, Number(night0to1) || 0));
      lastNight = night;
      uniforms.uHubTime.value = t;
      uniforms.uHubNight.value = night;
      signMat.emissiveIntensity = 0.15 + 0.55 * Math.min(1, Math.max(0, (night - 0.05) / 0.5));
      syncPools();

      // Animate Claw Machine crane gantry
      if (crane) {
        if (clawAnimT >= 0) {
          clawAnimT += Math.min(0.05, Math.max(0, dt));
          const p = clawAnimT / 2.2;
          if (p >= 1) {
            clawAnimT = -1;
          } else {
            const drop = p < 0.35 ? p / 0.35 : (p < 0.65 ? 1 : 1 - (p - 0.65) / 0.35);
            crane.carriage.position.x = Math.sin(p * Math.PI * 2) * 0.42;
            const len = 0.32 + drop * 0.62;
            crane.cable.scale.y = len / 0.46;
            crane.cable.position.y = -len / 2;
            crane.prongRoot.position.y = -len;
            crane.prongRoot.rotation.y = p * Math.PI * 1.5;
          }
        } else {
          crane.carriage.position.x = Math.sin(t * 0.75) * 0.46;
          crane.cable.scale.y = 1;
          crane.cable.position.y = -0.24;
          crane.prongRoot.position.y = -0.46;
          crane.prongRoot.rotation.y = Math.sin(t * 1.1) * 0.25;
        }
      }

      // Animate Busker guitar sway, rising music notes, and 108 BPM group dance ring
      if (buskerDyn) {
        const beat = t * beatHz;
        const pulse = 0.5 + 0.5 * Math.sin(beat * Math.PI * 2);
        buskerDyn.guitarGroup.rotation.z = Math.sin(beat * Math.PI) * 0.08;
        buskerDyn.guitarGroup.position.y = 0.96 + pulse * 0.03;

        const np = buskerDyn.notePos;
        for (let i = 0; i < np.length / 3; i++) {
          const ph = (t * 0.35 + i / (np.length / 3)) % 1;
          const ang = i * 2.1 + t * 1.3;
          np[i * 3] = Math.cos(ang) * (0.28 + ph * 0.55);
          np[i * 3 + 1] = 1.45 + ph * 1.45;
          np[i * 3 + 2] = -0.05 + Math.sin(ang) * (0.22 + ph * 0.45);
        }
        buskerDyn.noteGeo.attributes.position.needsUpdate = true;

        if (dancerCount > 0) {
          const sc = 0.92 + pulse * 0.22;
          buskerDyn.beatRing.scale.set(sc, 1, sc);
          buskerDyn.ringMat.opacity = 0.22 + pulse * 0.42;
          buskerDyn.beatRing.visible = true;
        } else {
          buskerDyn.beatRing.visible = false;
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.parent?.remove(root);
      for (const g of [matteGeo, glowGeo, signGeo, poolGeo]) g.dispose();
      for (const m of [matteMat, glowMat, signMat, poolMat]) m.dispose();
      atlas.tex?.dispose?.();
      crane?.dispose?.();
      buskerDyn?.dispose?.();
    },
  };
}

/**
 * Lightweight cosmetic 3D VFX around the local player while Warm Hands or Cider Sparkle buffs are active.
 * Single THREE.Points draw call, allocated only while active (mirrors src/quadhub/charm.js).
 */
export function createBuffVfx({ scene = null } = {}) {
  const COUNT = 20;
  let points = null;
  let positions = null;
  let colors = null;
  let mode = '';
  let t = 0;
  let disposed = false;

  function ensurePoints() {
    if (points || !scene || typeof scene.add !== 'function') return;
    positions = new Float32Array(COUNT * 3);
    colors = new Float32Array(COUNT * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.14,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    points = new THREE.Points(geo, mat);
    points.name = 'quadfun:buff-vfx';
    points.frustumCulled = false;
    points.renderOrder = 5;
    scene.add(points);
  }

  function clearPoints() {
    if (!points) return;
    scene?.remove?.(points);
    points.geometry?.dispose?.();
    points.material?.dispose?.();
    points = null;
    positions = null;
    colors = null;
  }

  function applyPalette(warm, cider) {
    if (!colors) return;
    for (let i = 0; i < COUNT; i++) {
      const isWarm = warm && (!cider || i % 2 === 0);
      if (isWarm) {
        colors[i * 3] = 1.0; colors[i * 3 + 1] = 0.68; colors[i * 3 + 2] = 0.34; // warm cocoa amber
      } else {
        colors[i * 3] = 1.0; colors[i * 3 + 1] = 0.90; colors[i * 3 + 2] = 0.48; // golden cider glow
      }
    }
    points.geometry.attributes.color.needsUpdate = true;
  }

  return {
    get active() { return !!points; },
    update(dt, player, { warmHands = false, ciderGlow = false } = {}) {
      if (disposed) return;
      const nextMode = `${warmHands ? 'W' : ''}${ciderGlow ? 'C' : ''}`;
      if (!nextMode || !player || !Number.isFinite(player.x)) {
        if (points) clearPoints();
        mode = '';
        return;
      }
      if (!points) ensurePoints();
      if (!points) return;
      if (nextMode !== mode) {
        mode = nextMode;
        applyPalette(warmHands, ciderGlow);
      }
      t += Math.min(0.05, Math.max(0, Number(dt) || 0));
      const px = player.x, py = Number.isFinite(player.y) ? player.y : 0, pz = player.z;
      for (let i = 0; i < COUNT; i++) {
        const ph = (t * 0.55 + i / COUNT) % 1;
        const ang = i * 1.9 + t * 2.0;
        const isWarm = warmHands && (!ciderGlow || i % 2 === 0);
        const r = isWarm ? (0.28 + ph * 0.18) : (0.18 + ph * 0.42);
        positions[i * 3] = px + Math.cos(ang) * r;
        positions[i * 3 + 1] = py + (isWarm ? (0.85 + ph * 0.65) : (0.12 + ph * 0.95));
        positions[i * 3 + 2] = pz + Math.sin(ang) * r;
      }
      points.geometry.attributes.position.needsUpdate = true;
    },
    dispose() {
      disposed = true;
      clearPoints();
    },
  };
}
