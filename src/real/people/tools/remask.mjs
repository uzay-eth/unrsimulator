// Full-atlas recolour mask generator from the shipped model's geometry and colour atlas (no GPU, no Blender):
//   node src/real/people/tools/remask.mjs <id ...|all> [--size 1024x512] [--out dir] [--debug dir] [--write] [--stats]
// The mask says, per texel of the atlas, what the recolour pass may tint: R skin, G hair 1.0 / eyes 0.5, B top,
// A bottom 1.0 / none 0.5 / shoes 0.25.
//
// Body half (u < 0.5): labelled per UV island (cloth pieces cut by the artist):
//   1. each triangle gets the class of the bone that moves it (top: spine, arms, neck; bottom: pelvis, legs; shoes:
//      feet; hands);
//   2. inside one island a class that covers little of it and has the colour of the class that covers most of it is
//      part of that garment; small sewn islands join their garment when cloth and nearer to it in colour;
//   3. bare skin on body islands uses the person's skin colour and tint in patches of real size, bare hands as a
//      whole and wrists touching them, small bare islands (ankles, necklines), and enclosed marks inside skin;
//   4. labels are spread a few texels past each island's edge so filtered lookups never fade to "none" at seams.
//
// Head half (u >= 0.5): labelled per UV island and rest-pose 3D head geometry (when head triangles are present;
// synthetic body-only meshes keep the input mask's head half):
//   1. hair-card quadrant (u >= 0.75) -> hair;
//   2. eyeball island (preserved from convert_avatar.py's eye-bone mask) -> eyes; inner mouth / teeth / gums,
//      built-in caps, and neutral metallic accessories -> none; separate hair volume / bun / ponytail islands -> hair;
//   3. main head island defaults to skin everywhere so photographed face highlights (forehead, nose bridge, cheeks)
//      and contours (chin, jaw, eye sockets, ears, neck) never drop out into untinted blotches; scalp hair is grown
//      from back/top-of-skull seeds with 3D neck/ear/face guards (using yellow-vs-pink chromaticity for blonde hair
//      and luminance contrast for dark hair), dense facial hair (beard/goatee) on the lower face -> hair, and
//      achromatic bottom-edge collars -> none;
//   4. labels are spread past island edges inside each quadrant (head vs hair) to eliminate bilinear seam bleed.
//
// --write puts <id>.m.webp into public/real/people and updates skin, hair, top, bottom, shoes means in people.json.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadAsset, readIndex, peopleDir } from './node-rig.mjs';

const DIR = fileURLToPath(peopleDir);
const SKIN = 0, HAIR = 1, TOP = 2, BOTTOM = 3, SHOES = 4, EYE = 5, HAND = 6, NONE = 7; // -1: no triangle here
const SKIN_TIGHT = 0.16, SKIN_LOOSE = 0.26, SKIN_TINT = Number(process.env.SKIN_TINT || 0.06);
/** is class `c` (share of the island's garment texels, colour distance to the main class `M`) part of garment `M`? */
const absorbs = (M, c, share, d) => share <= 0.06 || (M === BOTTOM && c === SHOES && share <= 0.34) || (d < 0.1 && share <= 0.5) || (d < 0.2 && share <= 0.34);

export function readImage(file) {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
  const px = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });
  return { w, h, px };
}
function writeImage(px, w, h, file, args = []) {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-', ...args, file], { input: Buffer.from(px.buffer, px.byteOffset, px.byteLength) });
}
const classOfBone = (name) => /Finger|Hand/.test(name) ? HAND : /Forearm|UpperArm|Clavicle|Spine|Neck|Head/.test(name) ? TOP
  : /Pelvis|Thigh|Calf/.test(name) ? BOTTOM : /Foot|Toe/.test(name) ? SHOES : NONE;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const sat = (r, g, b) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx > 1e-4 ? (mx - mn) / mx : 0; };
const pinkness = (r, g, b) => (r - 2 * g + b) / (r + g + b + 1e-4);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

/**
 * Rebuild the head half (u >= 0.5) of the recolour mask from UV islands, rest-pose 3D head geometry, and atlas colour.
 * Returns null if the mesh has no head-half triangles (e.g. synthetic body-only test meshes).
 */
function remaskHead(geo, rgb, alpha, om, MW, MH) {
  const HW = MW / 2, Q3 = Math.round(MW * 0.75);
  const uv = geo.getAttribute('uv'), pos = geo.getAttribute('position'), idx = geo.index;
  const parent = new Int32Array(uv.count).map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  const byPt = new Map();
  for (let v = 0; v < uv.count; v++) {
    const k = Math.round(uv.getX(v) * 16384) * 32768 + Math.round(uv.getY(v) * 16384);
    if (byPt.has(k)) parent[find(v)] = find(byPt.get(k)); else byPt.set(k, v);
  }
  const tris = [];
  for (let f = 0; f < idx.count; f += 3) {
    const a = idx.getX(f), b = idx.getX(f + 1), c = idx.getX(f + 2);
    if (Math.min(uv.getX(a), uv.getX(b), uv.getX(c)) < 0.499) continue;
    parent[find(a)] = find(b); parent[find(c)] = find(b);
    tris.push({ a, b, c, inHairQ: Math.min(uv.getX(a), uv.getX(b), uv.getX(c)) >= 0.749 });
  }
  if (!tris.length) return null;

  const isl = new Int32Array(MW * MH).fill(-1);
  const pos3 = new Float32Array(MW * MH * 3);
  const inHairQ = new Uint8Array(MW * MH);
  for (const t of tris) {
    const island = find(t.a);
    const x0 = uv.getX(t.a) * MW - 0.5, y0 = uv.getY(t.a) * MH - 0.5;
    const x1 = uv.getX(t.b) * MW - 0.5, y1 = uv.getY(t.b) * MH - 0.5;
    const x2 = uv.getX(t.c) * MW - 0.5, y2 = uv.getY(t.c) * MH - 0.5;
    const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(den) < 1e-9) continue;
    const e = -0.6 / Math.max(Math.sqrt(Math.abs(den)), 1);
    const p0x = pos.getX(t.a), p0y = pos.getY(t.a), p0z = pos.getZ(t.a);
    const p1x = pos.getX(t.b), p1y = pos.getY(t.b), p1z = pos.getZ(t.b);
    const p2x = pos.getX(t.c), p2y = pos.getY(t.c), p2z = pos.getZ(t.c);
    for (let y = Math.max(0, Math.floor(Math.min(y0, y1, y2))); y <= Math.min(MH - 1, Math.ceil(Math.max(y0, y1, y2))); y++) {
      for (let x = Math.max(HW, Math.floor(Math.min(x0, x1, x2))); x <= Math.min(MW - 1, Math.ceil(Math.max(x0, x1, x2))); x++) {
        const A = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den;
        const B = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den;
        const C = 1 - A - B;
        if (A >= e && B >= e && C >= e) {
          const i = y * MW + x;
          isl[i] = island;
          pos3[i * 3] = A * p0x + B * p1x + C * p2x;
          pos3[i * 3 + 1] = A * p0y + B * p1y + C * p2y;
          pos3[i * 3 + 2] = A * p0z + B * p1z + C * p2z;
          if (t.inHairQ) inHairQ[i] = 1;
        }
      }
    }
  }

  const islands = new Map();
  for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
    const i = y * MW + x;
    if (isl[i] < 0) continue;
    let I = islands.get(isl[i]);
    if (!I) islands.set(isl[i], I = { id: isl[i], n: 0, eyePx: 0, sum: [0, 0, 0], x0: 9999, x1: 0, y0: 9999, y1: 0, py0: 9, py1: -9, pz0: 9, pz1: -9, pySum: 0, pzSum: 0 });
    I.n++;
    if (om[i * 4] < 16 && om[i * 4 + 1] > 100 && om[i * 4 + 1] <= 200) I.eyePx++;
    I.sum[0] += rgb[i * 3]; I.sum[1] += rgb[i * 3 + 1]; I.sum[2] += rgb[i * 3 + 2];
    if (x < I.x0) I.x0 = x; if (x > I.x1) I.x1 = x;
    if (y < I.y0) I.y0 = y; if (y > I.y1) I.y1 = y;
    const py = pos3[i * 3 + 1], pz = pos3[i * 3 + 2];
    if (py < I.py0) I.py0 = py; if (py > I.py1) I.py1 = py;
    if (pz < I.pz0) I.pz0 = pz; if (pz > I.pz1) I.pz1 = pz;
    I.pySum += py; I.pzSum += pz;
  }
  if (!islands.size) return null;

  const sorted = [...islands.values()].sort((a, b) => b.n - a.n);
  const mainId = sorted[0].id;
  const eyeIds = new Set();
  let ey = 0, ez = 0, en = 0;
  for (const I of sorted) {
    if (I.id !== mainId && I.eyePx / I.n > 0.5) {
      eyeIds.add(I.id);
      ey += I.pySum; ez += I.pzSum; en += I.n;
    }
  }
  if (!en) {
    // Fallback if a synthetic mesh has no eye-marked island: approximate eye plane from main head bounds
    const M = sorted[0];
    ey = M.py0 + (M.py1 - M.py0) * 0.65;
    ez = M.pz0 + (M.pz1 - M.pz0) * 0.78;
  } else {
    ey /= en; ez /= en;
  }

  // Reference bare-face skin colour from the 3D mid-face cheeks (below brows/bangs, above lips/beard)
  const cheekR = [], cheekG = [], cheekB = [];
  let noseZ = ez;
  for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
    const i = y * MW + x;
    if (isl[i] !== mainId) continue;
    if (pos3[i * 3 + 2] > noseZ) noseZ = pos3[i * 3 + 2];
    const px = pos3[i * 3], py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
    if (Math.abs(px) >= 0.015 && Math.abs(px) <= 0.058 && py >= -0.058 && py <= -0.010 && pz >= -0.01) {
      cheekR.push(rgb[i * 3]); cheekG.push(rgb[i * 3 + 1]); cheekB.push(rgb[i * 3 + 2]);
    }
  }
  const med = (a) => { if (!a.length) return null; const s = a.slice().sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const skinRef = cheekR.length
    ? [med(cheekR), med(cheekG), med(cheekB)]
    : sorted[0].sum.map((v) => v / sorted[0].n);
  const skinL = luma(...skinRef);
  const skinPink = pinkness(...skinRef);

  // Reference hair colour from opaque hair-card texels (u >= 0.75) and/or back-of-skull scalp
  let hr = 0, hg = 0, hb = 0, hn = 0;
  for (let y = 0; y < MH; y++) for (let x = Q3; x < MW; x++) {
    const i = y * MW + x;
    if (inHairQ[i] && alpha[i] > 0.6) { hr += rgb[i * 3]; hg += rgb[i * 3 + 1]; hb += rgb[i * 3 + 2]; hn++; }
  }
  let sr = 0, sg = 0, sb = 0, sn = 0;
  for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
    const i = y * MW + x;
    if (isl[i] !== mainId) continue;
    const py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
    if (pz < -0.08 && py > 0.01) { sr += rgb[i * 3]; sg += rgb[i * 3 + 1]; sb += rgb[i * 3 + 2]; sn++; }
  }
  const minScalp = Math.max(16, Math.round(100 * (MW / 1024) * (MH / 512)));
  const hasBackScalp = sn >= minScalp;
  const scalpRef = hasBackScalp ? [sr / sn, sg / sn, sb / sn] : null;
  const hairRef = hn >= Math.max(8, Math.round(50 * (MW / 1024) * (MH / 512))) ? [hr / hn, hg / hn, hb / hn] : scalpRef;
  const hairL = hairRef ? luma(...hairRef) : 0;
  const hairPink = hairRef ? pinkness(...hairRef) : 0;
  const isBlonde = !!(hairRef && hairL > 0.30 && (skinPink - hairPink) > 0.025);

  const lab = new Int8Array(MW * MH).fill(-1);
  const hairW = new Float32Array(MW * MH);
  // 1. Hair-card quadrant -> HAIR
  for (let y = 0; y < MH; y++) for (let x = Q3; x < MW; x++) {
    const i = y * MW + x;
    if (inHairQ[i]) { lab[i] = HAIR; hairW[i] = 1; }
  }

  // 2. Non-main head-quadrant islands: eyeballs -> EYE, mouth/cap/metallic accessory -> NONE, hair volume -> HAIR
  const islandLab = new Map();
  for (const I of sorted) {
    if (I.id === mainId) continue;
    if (eyeIds.has(I.id)) { islandLab.set(I.id, EYE); continue; }
    const meanCol = I.sum.map((v) => v / I.n);
    const meanPy = I.pySum / I.n - ey;
    const maxU = I.x1 / MW, minV = I.y0 / MH;
    if (maxU < 0.555 && minV > 0.305 && meanPy > -0.11 && meanPy < -0.03) { islandLab.set(I.id, NONE); continue; }
    if (I.pz1 > noseZ + 0.015 || (!hn && I.py1 - ey > 0.05 && sat(...meanCol) < 0.28 && luma(...meanCol) < 0.15)) { islandLab.set(I.id, NONE); continue; }
    if (sat(...meanCol) < 0.08 && hairRef && Math.abs(luma(...meanCol) - hairL) > 0.25) { islandLab.set(I.id, NONE); continue; }
    islandLab.set(I.id, HAIR);
  }
  for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
    const i = y * MW + x;
    if (isl[i] >= 0 && isl[i] !== mainId) {
      const l = islandLab.get(isl[i]) ?? NONE;
      lab[i] = l;
      if (l === HAIR) hairW[i] = 1;
    }
  }

  // 3. Main head island: default SKIN everywhere (eliminates highlight/shadow blotch holes on every face)
  for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
    const i = y * MW + x;
    if (isl[i] === mainId) lab[i] = SKIN;
  }

  // Local 3x3 luminance variation to separate textured blonde scalp hair from smooth skin
  const texVar = new Float32Array(MW * MH);
  for (let y = 1; y < MH - 1; y++) for (let x = HW + 1; x < Q3 - 1; x++) {
    const i = y * MW + x;
    if (isl[i] !== mainId) continue;
    let s1 = 0, s2 = 0, cnt = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const j = (y + dy) * MW + (x + dx);
      if (isl[j] !== mainId) continue;
      const l = luma(rgb[j * 3], rgb[j * 3 + 1], rgb[j * 3 + 2]);
      s1 += l; s2 += l * l; cnt++;
    }
    if (cnt > 1) texVar[i] = Math.sqrt(Math.max(0, s2 / cnt - (s1 / cnt) ** 2));
  }

  const scaleX = MW / 1024;
  const scaleArea = (MW / 1024) * (MH / 512);
  // Separable [0.25, 0.5, 0.25] tent blur over mainId skin/hair texels where `active(i)` holds
  const blurMain = (arr, passes, active) => {
    const tmp = new Float32Array(MW * MH);
    for (let p = 0; p < passes; p++) {
      tmp.set(arr);
      for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
        const i = y * MW + x;
        if (!active(i)) continue;
        let s = arr[i] * 2, w = 2;
        if (x > HW && isl[i - 1] === mainId && lab[i - 1] !== NONE) { s += arr[i - 1]; w++; }
        if (x < Q3 - 1 && isl[i + 1] === mainId && lab[i + 1] !== NONE) { s += arr[i + 1]; w++; }
        tmp[i] = s / w;
      }
      arr.set(tmp);
      for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
        const i = y * MW + x;
        if (!active(i)) continue;
        let s = tmp[i] * 2, w = 2;
        if (y > 0 && isl[i - MW] === mainId && lab[i - MW] !== NONE) { s += tmp[i - MW]; w++; }
        if (y < MH - 1 && isl[i + MW] === mainId && lab[i + MW] !== NONE) { s += tmp[i + MW]; w++; }
        arr[i] = s / w;
      }
    }
  };

  // 3a. Scalp hair grown from back/top-of-skull seeds, guarded against neck, ears, jaw, and mid-face,
  //     then softly feathered across the hairline transition band so high-contrast hairlines never stair-step
  if (hasBackScalp && scalpRef) {
    const scalpL = luma(...scalpRef);
    const scalpPink = pinkness(...scalpRef);
    const skinY = (skinRef[1] - skinRef[2]) / (skinRef[0] + skinRef[1] + skinRef[2] + 1e-4);
    const scalpIsHair = (scalpL < skinL * 0.65) || ((skinPink - scalpPink) > 0.025 && dist(scalpRef, skinRef) > 0.08);
    if (scalpIsHair) {
      const inEar = (px, py, pz) => Math.abs(px) > 0.078 && py > -0.058 && py < 0.006 && pz > -0.148 && pz < -0.078;
      const inScalpAllow = (i) => {
        const px = pos3[i * 3], py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
        const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
        const l = luma(r, g, b);
        const veryDarkLock = !isBlonde && skinL > 0.42 && l < skinL * 0.28 && dist([r, g, b], scalpRef) < dist([r, g, b], skinRef) * 0.6;
        if (py < -0.075 && !veryDarkLock) return false;
        if (py < -0.025 && pz > -0.095 && !veryDarkLock) return false;
        if (inEar(px, py, pz) && !veryDarkLock) return false;
        if (pz > -0.01 && Math.abs(px) < 0.062 && py < (veryDarkLock ? 0.008 : 0.012)) return false;
        return true;
      };
      const scalpScore = (i) => {
        const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
        const l = luma(r, g, b), p = pinkness(r, g, b);
        const pz = pos3[i * 3 + 2] - ez, py = pos3[i * 3 + 1] - ey;
        const behind = pz < -0.08 || py > 0.075;
        if (isBlonde) {
          const dp = skinPink - p;
          // Compare pinkness against the midpoint between bare skin and blonde hair so rosy-cheek skinPink never
          // pulls peach forehead skin into hair, and gate bright pixels on yellow chromaticity (g - b) / sum so
          // bright sunlit forehead highlights (e.g. f17) stay skin while bright blonde strands (e.g. f04) stay hair.
          const midP = 0.5 * (skinPink + Math.min(hairPink, scalpPink));
          const y = (g - b) / (r + g + b + 1e-4);
          const notBright = smooth(skinL * 1.18, skinL * 1.02, l);
          const brightOk = notBright + (1 - notBright) * smooth(skinY + 0.014, skinY + 0.032, y);
          const byChroma = smooth(behind ? midP + 0.014 : midP + 0.008, behind ? midP - 0.008 : midP - 0.012, p)
            * smooth(behind ? 0.014 : 0.020, behind ? 0.028 : 0.036, dp)
            * brightOk;
          const byDarkRoot = smooth(skinL * 0.84, skinL * 0.56, l) * smooth(0.008, 0.022, dp);
          const byTex = behind ? smooth(0.025, 0.055, texVar[i]) * smooth(0.008, 0.020, dp) : 0;
          return Math.max(byChroma, byDarkRoot, byTex);
        }
        const dH = dist([r, g, b], scalpRef), dS = dist([r, g, b], skinRef);
        const frac = skinL < 0.40 ? (behind ? 0.44 : 0.36) : (behind ? 0.58 : 0.46);
        const hiL = scalpL + (skinL - scalpL) * Math.min(0.86, frac + 0.24);
        const loL = scalpL + (skinL - scalpL) * Math.max(0.14, frac - 0.16);
        const byLuma = smooth(hiL, loL, l);
        const byCol = smooth(0.90, 0.54, dH / (dS + 1e-4)) * smooth(skinL * 0.88, skinL * 0.62, l);
        return Math.max(byLuma, byCol);
      };

      const seen = new Uint8Array(MW * MH), stack = [];
      for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
        const i = y * MW + x;
        if (isl[i] !== mainId) continue;
        const py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
        if (inScalpAllow(i) && ((pz < -0.095 && py > 0.0) || py > 0.085) && scalpScore(i) >= 0.5) { seen[i] = 1; stack.push(i); }
      }
      while (stack.length) {
        const i = stack.pop();
        lab[i] = HAIR;
        const x = i % MW, y = (i / MW) | 0;
        for (const j of [x > HW ? i - 1 : -1, x < Q3 - 1 ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1]) {
          if (j < 0 || seen[j] || isl[j] !== mainId) continue;
          if (inScalpAllow(j) && scalpScore(j) >= 0.5) { seen[j] = 1; stack.push(j); }
        }
      }
      // Close bright highlight pockets completely enclosed inside scalp hair
      const hSeen = new Uint8Array(MW * MH), maxPocket = Math.round(1500 * scaleArea);
      for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
        const s = y * MW + x;
        if (hSeen[s] || isl[s] !== mainId || lab[s] !== SKIN) continue;
        const comp = [], st = [s]; let touchesFace = false; hSeen[s] = 1;
        while (st.length) {
          const i = st.pop(); comp.push(i);
          const px = pos3[i * 3], py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
          if ((pz > -0.01 && Math.abs(px) < 0.06 && py > -0.08 && py < 0.02) || py < -0.08) touchesFace = true;
          const cx = i % MW, cy = (i / MW) | 0;
          for (const j of [cx > HW ? i - 1 : -1, cx < Q3 - 1 ? i + 1 : -1, cy > 0 ? i - MW : -1, cy < MH - 1 ? i + MW : -1]) {
            if (j < 0 || hSeen[j] || isl[j] !== mainId) continue;
            if (lab[j] === SKIN) { hSeen[j] = 1; st.push(j); }
          }
        }
        if (!touchesFace && comp.length < maxPocket) for (const i of comp) lab[i] = HAIR;
      }

      // Despeckle 1-texel hair peninsulas / skin notches along the scalp boundary before feathering so dark-skin
      // renders with blonde hair (e.g. f04) do not scatter isolated light speckles onto the forehead
      {
        const snap = lab.slice();
        for (let y = 1; y < MH - 1; y++) for (let x = HW + 1; x < Q3 - 1; x++) {
          const i = y * MW + x;
          if (isl[i] !== mainId) continue;
          let hn = 0;
          for (const j of [i - 1, i + 1, i - MW, i + MW]) if (isl[j] === mainId && snap[j] === HAIR) hn++;
          if (snap[i] === HAIR && hn <= 1) lab[i] = SKIN;
          else if (snap[i] === SKIN && inScalpAllow(i) && hn >= 3) lab[i] = HAIR;
        }
      }

      // Soft hairline transition band around the scalp/skin boundary (within rOut into skin, rIn into hair)
      const rOut = Math.max(2, Math.round(3 * scaleX));
      const rIn = Math.max(1, Math.round(2 * scaleX));
      const distOut = new Uint8Array(MW * MH); // 1..rOut on SKIN texels near HAIR
      const distIn = new Uint8Array(MW * MH);  // 1..rIn on HAIR texels near SKIN
      let qOut = [], qIn = [];
      for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
        const i = y * MW + x;
        if (isl[i] !== mainId) continue;
        if (lab[i] === HAIR) hairW[i] = 1;
        const nbrs = [x > HW ? i - 1 : -1, x < Q3 - 1 ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1];
        if (lab[i] === SKIN && inScalpAllow(i) && nbrs.some((j) => j >= 0 && isl[j] === mainId && lab[j] === HAIR)) { distOut[i] = 1; qOut.push(i); }
        if (lab[i] === HAIR && nbrs.some((j) => j >= 0 && isl[j] === mainId && lab[j] === SKIN)) { distIn[i] = 1; qIn.push(i); }
      }
      for (let d = 1; d < rOut; d++) {
        const next = [];
        for (const i of qOut) {
          const x = i % MW, y = (i / MW) | 0;
          for (const j of [x > HW ? i - 1 : -1, x < Q3 - 1 ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1]) {
            if (j < 0 || distOut[j] || isl[j] !== mainId || lab[j] !== SKIN || !inScalpAllow(j)) continue;
            distOut[j] = d + 1; next.push(j);
          }
        }
        qOut = next;
      }
      for (let d = 1; d < rIn; d++) {
        const next = [];
        for (const i of qIn) {
          const x = i % MW, y = (i / MW) | 0;
          for (const j of [x > HW ? i - 1 : -1, x < Q3 - 1 ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1]) {
            if (j < 0 || distIn[j] || isl[j] !== mainId || lab[j] !== HAIR) continue;
            distIn[j] = d + 1; next.push(j);
          }
        }
        qIn = next;
      }
      for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
        const i = y * MW + x;
        if (distOut[i]) {
          // Only carry soft outer hair wisps immediately adjacent to the cleaned boundary (d == 1); let the blur
          // ramp smoothly into skin without planting stray speckles 2-3 texels onto the forehead
          const sc = scalpScore(i);
          hairW[i] = distOut[i] === 1 && sc > 0.2 ? sc * 0.75 : 0;
        } else if (distIn[i]) {
          hairW[i] = 0.55 + 0.45 * scalpScore(i);
        }
      }
      blurMain(hairW, 2, (i) => isl[i] === mainId && (distOut[i] > 0 || distIn[i] > 0));
    }
  }

  // 3b. Achromatic garment collar at the bottom edge of the neck (e.g. m18's white collar)
  {
    const cSeen = new Uint8Array(MW * MH), stack = [];
    const isCollar = (i) => {
      if (pos3[i * 3 + 1] - ey > -0.14) return false;
      const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
      return sat(r, g, b) < 0.12 && dist([r, g, b], skinRef) > 0.22;
    };
    for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
      const i = y * MW + x;
      if (isl[i] !== mainId || lab[i] !== SKIN || !isCollar(i)) continue;
      if (y === MH - 1 || isl[(y + 1) * MW + x] !== mainId || y === 0 || isl[(y - 1) * MW + x] !== mainId) { cSeen[i] = 1; stack.push(i); }
    }
    while (stack.length) {
      const i = stack.pop(); lab[i] = NONE; hairW[i] = 0;
      const x = i % MW, y = (i / MW) | 0;
      for (const j of [x > HW ? i - 1 : -1, x < Q3 - 1 ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1]) {
        if (j < 0 || cSeen[j] || isl[j] !== mainId || lab[j] !== SKIN) continue;
        if (isCollar(j)) { cSeen[j] = 1; stack.push(j); }
      }
    }
  }

  // 3c. Facial hair (beard, goatee, moustache, and stubble on models with dense lower-face hair, e.g. m04 and m17):
  //     detect the dense core strictly so clean-shaven models never trigger, then assign continuous feathered weights
  if (hairRef && !isBlonde && hairL < skinL * 0.55) {
    const isBeardCore = (i) => {
      const py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
      if (py < -0.145 || py > -0.038 || pz < -0.055) return false;
      const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
      return luma(r, g, b) < skinL * 0.48 && dist([r, g, b], hairRef) < dist([r, g, b], skinRef) * 0.80;
    };
    const bSeen = new Uint8Array(MW * MH), minBeard = Math.max(20, Math.round(250 * scaleArea));
    const coreFlag = new Uint8Array(MW * MH);
    let qBeard = [];
    for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
      const s = y * MW + x;
      if (bSeen[s] || isl[s] !== mainId || lab[s] !== SKIN || !isBeardCore(s)) continue;
      const comp = [], st = [s]; bSeen[s] = 1;
      while (st.length) {
        const i = st.pop(); comp.push(i);
        const cx = i % MW, cy = (i / MW) | 0;
        for (const j of [cx > HW ? i - 1 : -1, cx < Q3 - 1 ? i + 1 : -1, cy > 0 ? i - MW : -1, cy < MH - 1 ? i + MW : -1]) {
          if (j < 0 || bSeen[j] || isl[j] !== mainId || lab[j] !== SKIN) continue;
          if (isBeardCore(j)) { bSeen[j] = 1; st.push(j); }
        }
      }
      if (comp.length >= minBeard) for (const i of comp) { coreFlag[i] = 1; qBeard.push(i); }
    }
    if (qBeard.length) {
      const rBeard = Math.max(10, Math.round(36 * scaleX));
      const bDist = new Uint8Array(MW * MH);
      for (const i of qBeard) bDist[i] = 1;
      const inBeardZone = (i) => {
        const py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
        return py >= -0.145 && py <= -0.022 && pz >= -0.068;
      };
      for (let d = 1; d < rBeard; d++) {
        const next = [];
        for (const i of qBeard) {
          const x = i % MW, y = (i / MW) | 0;
          for (const j of [x > HW ? i - 1 : -1, x < Q3 - 1 ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1]) {
            if (j < 0 || bDist[j] || isl[j] !== mainId || lab[j] === NONE || !inBeardZone(j)) continue;
            bDist[j] = d + 1; next.push(j);
          }
        }
        qBeard = next;
      }
      const inLipOrNose = (i) => {
        const px = pos3[i * 3], py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
        if (Math.abs(px) < 0.020 && py > -0.050 && pz > 0.006) return true; // nose tip / nostrils
        if (Math.abs(px) < 0.025 && py > -0.087 && py < -0.069 && pz > 0.008) return true; // central lips
        const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
        if (Math.abs(px) < 0.030 && py > -0.090 && py < -0.066 && pz > 0.004 && pinkness(r, g, b) > skinPink + 0.030) return true;
        return false;
      };
      const beardW = new Float32Array(MW * MH);
      for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
        const i = y * MW + x;
        if (!bDist[i] || inLipOrNose(i)) continue;
        const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
        const l = luma(r, g, b);
        const dH = dist([r, g, b], hairRef), dS = dist([r, g, b], skinRef);
        const px = pos3[i * 3], py = pos3[i * 3 + 1] - ey, pz = pos3[i * 3 + 2] - ez;
        const isMoustache = Math.abs(px) < 0.036 && py >= -0.069 && py <= -0.049 && pz > 0.0;
        if (coreFlag[i]) {
          beardW[i] = smooth(skinL * 0.62, skinL * 0.36, l);
        } else {
          const lW = smooth(skinL * (isMoustache ? 0.96 : 0.88), Math.max(hairL * 1.15, skinL * (isMoustache ? 0.56 : 0.44)), l);
          const cW = smooth(1.08, 0.56, dH / (dS + 1e-4));
          const reach = isMoustache ? 1 : 1 - Math.max(0, (bDist[i] - rBeard * 0.65) / (rBeard * 0.35));
          beardW[i] = clamp01(lW * (isMoustache ? 0.75 + 0.25 * cW : 0.45 + 0.55 * cW) * reach);
        }
      }
      blurMain(beardW, 1, (i) => bDist[i] > 0 && !inLipOrNose(i));
      for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
        const i = y * MW + x;
        if (beardW[i] > hairW[i] && !inLipOrNose(i)) hairW[i] = beardW[i];
      }
    }
  }

  // Quantize soft skin/hair weights on main head to 16 clean levels (0, 1/15..1) for smooth GPU ramps & compact WebP
  for (let y = 0; y < MH; y++) for (let x = HW; x < Q3; x++) {
    const i = y * MW + x;
    if (isl[i] !== mainId || lab[i] === NONE) continue;
    const w = Math.round(clamp01(hairW[i]) * 15) / 15;
    hairW[i] = w;
    lab[i] = w >= 0.5 ? HAIR : SKIN;
  }

  // 4. Spread labels and soft hair weights past island edges within each quadrant (head vs hair cards)
  for (let pass = 0; pass < Math.round(3 * MW / 1024) + 1; pass++) {
    const prev = lab.slice();
    const prevW = hairW.slice();
    for (let y = 0; y < MH; y++) for (let x = HW; x < MW; x++) {
      const i = y * MW + x;
      if (prev[i] >= 0) continue;
      const xMin = x < Q3 ? HW : Q3, xMax = x < Q3 ? Q3 - 1 : MW - 1;
      for (const j of [x > xMin ? i - 1 : -1, x < xMax ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1]) {
        if (j >= 0 && prev[j] >= 0) { lab[i] = prev[j]; hairW[i] = prevW[j]; break; }
      }
    }
  }

  return { lab, hairW, isl, inHairQ, skinRef, hairRef };
}

/**
 * @param geo    the person's full-detail geometry (uv, skinIndex, skinWeight, index)
 * @param bones  the skeleton's bone names, in skin-index order
 * @param colour { w, h, px } the colour atlas (RGBA bytes, row 0 at v = 0 as three samples it)
 * @param old    { w, h, px } the existing mask (eye islands are preserved from it)
 * @returns { w, h, px (RGBA mask), lab (Int8Array, body half labels), means, stats }
 */
export function remask(geo, bones, colour, old, MW = 1024, MH = 512) {
  const HW = MW / 2, fx = colour.w / MW, fy = colour.h / MH;
  if (!(Number.isInteger(fx) && fx >= 1 && Number.isInteger(fy) && fy >= 1 && MW % 2 === 0)) throw new Error(`a mask of ${MW}x${MH} does not divide the ${colour.w}x${colour.h} atlas`);
  // the atlas at mask size (box filter), values 0..1 as stored (sRGB): the thresholds are in this space
  const rgb = new Float32Array(MW * MH * 3);
  const alpha = new Float32Array(MW * MH);
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < fy; j++) for (let i = 0; i < fx; i++) {
      const o = ((y * fy + j) * colour.w + x * fx + i) * 4;
      r += colour.px[o]; g += colour.px[o + 1]; b += colour.px[o + 2]; a += colour.px[o + 3];
    }
    const o = (y * MW + x) * 3, k = 1 / (fx * fy * 255);
    rgb[o] = r * k; rgb[o + 1] = g * k; rgb[o + 2] = b * k;
    alpha[y * MW + x] = a * k;
  }
  const at = (i) => [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];
  // the existing mask at the target size (nearest texel): gives eye islands (and head half for body-only synthetic meshes)
  const om = new Uint8Array(MW * MH * 4);
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    const o = (Math.min(old.h - 1, Math.floor((y + 0.5) * old.h / MH)) * old.w + Math.min(old.w - 1, Math.floor((x + 0.5) * old.w / MW))) * 4;
    om.set(old.px.subarray(o, o + 4), (y * MW + x) * 4);
  }
  const mean = (pick) => { const s = [0, 0, 0]; let n = 0; for (let i = 0; i < MW * MH; i++) if (pick(i)) { s[0] += rgb[i * 3]; s[1] += rgb[i * 3 + 1]; s[2] += rgb[i * 3 + 2]; n++; } return n ? s.map((v) => v / n) : null; };

  // --- 0. head half (u >= 0.5): rebuild cleanly when head triangles exist ---
  const head = remaskHead(geo, rgb, alpha, om, MW, MH);
  // Balance bright 3D cheek skin with full head-skin mean so both lit arms/wrists and shaded ankles match cleanly
  const headSkinMean = head && mean((i) => i % MW >= HW && head.isl[i] >= 0 && head.lab[i] === SKIN && head.hairW[i] < 0.05);
  const skinRef = (head && headSkinMean ? head.skinRef.map((v, k) => v * 0.35 + headSkinMean[k] * 0.65) : null)
    || (head && head.skinRef)
    || mean((i) => i % MW >= HW && om[i * 4] > 127)
    || [0.6, 0.45, 0.35];
  const hairRef = (head && mean((i) => i % MW >= HW && head.isl[i] >= 0 && head.lab[i] === HAIR && head.hairW[i] > 0.95 && (!head.inHairQ[i] || alpha[i] > 0.6)))
    || mean((i) => i % MW >= HW && om[i * 4 + 1] > 200)
    || [0.15, 0.11, 0.08];

  // tint: the colour with its brightness taken out, so shaded skin still counts and grey or pink cloth does not
  const tintOf = (c) => { const sum = c[0] + c[1] + c[2] + 1e-4; return [(c[0] - c[1]) / sum, (c[1] - c[2]) / sum]; };
  const skinTint = tintOf(skinRef);
  const tintD = (i) => { const t = tintOf(at(i)); return Math.hypot(t[0] - skinTint[0], t[1] - skinTint[1]); };
  const skinD = (i) => dist(at(i), skinRef);
  const tight = (i) => { const d = skinD(i); return d < SKIN_TIGHT && d < dist(at(i), hairRef) && tintD(i) < SKIN_TINT; };

  // --- 1. triangles of the body half: class by bone, island by shared texture points ---
  const uv = geo.getAttribute('uv'), si = geo.getAttribute('skinIndex'), sw = geo.getAttribute('skinWeight'), idx = geo.index;
  const vclass = new Int8Array(uv.count);
  for (let v = 0; v < uv.count; v++) {
    let best = 0, bw = -1;
    for (let k = 0; k < 4; k++) if (sw.getComponent(v, k) > bw) { bw = sw.getComponent(v, k); best = si.getComponent(v, k); }
    vclass[v] = classOfBone(bones[best] || '');
  }
  const parent = new Int32Array(uv.count).map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  const byPoint = new Map();
  for (let v = 0; v < uv.count; v++) {
    const k = Math.round(uv.getX(v) * 16384) * 32768 + Math.round(uv.getY(v) * 16384);
    if (byPoint.has(k)) parent[find(v)] = find(byPoint.get(k)); else byPoint.set(k, v);
  }
  const tris = [];
  for (let f = 0; f < idx.count; f += 3) {
    const a = idx.getX(f), b = idx.getX(f + 1), c = idx.getX(f + 2);
    if (Math.max(uv.getX(a), uv.getX(b), uv.getX(c)) > 0.5) continue; // head and hair quarters
    parent[find(a)] = find(b); parent[find(c)] = find(b);
    const cs = [vclass[a], vclass[b], vclass[c]];
    tris.push({ a, b, c, cls: cs[0] === cs[1] || cs[0] === cs[2] ? cs[0] : cs[1] === cs[2] ? cs[1] : cs[0] });
  }
  const lab = new Int8Array(MW * MH).fill(-1), isl = new Int32Array(MW * MH).fill(-1);
  for (const t of tris) {
    const island = find(t.a);
    const x0 = uv.getX(t.a) * MW - 0.5, y0 = uv.getY(t.a) * MH - 0.5, x1 = uv.getX(t.b) * MW - 0.5, y1 = uv.getY(t.b) * MH - 0.5, x2 = uv.getX(t.c) * MW - 0.5, y2 = uv.getY(t.c) * MH - 0.5;
    const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(den) < 1e-9) continue;
    const e = -0.6 / Math.max(Math.sqrt(Math.abs(den)), 1); // a hair's width more, so slivers still mark texels
    for (let y = Math.max(0, Math.floor(Math.min(y0, y1, y2))); y <= Math.min(MH - 1, Math.ceil(Math.max(y0, y1, y2))); y++)
      for (let x = Math.max(0, Math.floor(Math.min(x0, x1, x2))); x <= Math.min(HW - 1, Math.ceil(Math.max(x0, x1, x2))); x++) {
        const A = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den, B = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den;
        if (A >= e && B >= e && 1 - A - B >= e) { lab[y * MW + x] = t.cls; isl[y * MW + x] = island; }
      }
  }

  // --- 2. per island: a small class of the main class's colour is part of that garment ---
  const islands = new Map();
  for (let i = 0; i < MW * MH; i++) {
    if (isl[i] < 0) continue;
    let I = islands.get(isl[i]); if (!I) islands.set(isl[i], I = { n: 0, by: {} });
    const c = I.by[lab[i]] || (I.by[lab[i]] = { n: 0, sum: [0, 0, 0], cloth: 0, tight: 0, tinted: 0, bare: 0 });
    I.n++; c.n++;
    if (tintD(i) < SKIN_TINT * 1.5) { c.tinted++; if (skinD(i) < SKIN_LOOSE) c.bare++; }
    if (tight(i)) c.tight++; else { c.cloth++; c.sum[0] += rgb[i * 3]; c.sum[1] += rgb[i * 3 + 1]; c.sum[2] += rgb[i * 3 + 2]; }
  }
  const stats = [];
  const remap = new Map(); // island -> { class: class }
  for (const [id, I] of islands) {
    const garments = [TOP, BOTTOM, SHOES].filter((c) => I.by[c]).sort((p, q) => I.by[q].n - I.by[p].n);
    const row = { island: id, texels: I.n, classes: Object.fromEntries(Object.entries(I.by).map(([c, v]) => [c, v.n])), absorbed: [] };
    if (garments.length > 1) {
      const M = garments[0], cm = I.by[M], total = garments.reduce((s, c) => s + I.by[c].n, 0);
      const colM = cm.cloth ? cm.sum.map((v) => v / cm.cloth) : null;
      for (const c of garments.slice(1)) {
        const cc = I.by[c], col = cc.cloth ? cc.sum.map((v) => v / cc.cloth) : null;
        const share = cc.n / total, d = colM && col ? dist(colM, col) : 0;
        row.absorbed.push({ cls: c, into: M, share: +share.toFixed(3), colour: +d.toFixed(3), done: absorbs(M, c, share, d) });
        if (absorbs(M, c, share, d)) { if (!remap.has(id)) remap.set(id, {}); remap.get(id)[c] = M; }
      }
    }
    // the cuff of a sleeve is moved by the hand but is cloth: hand texels of a garment's island that are not bare
    // skin (the skin's tint and near its colour) belong to the garment; a bare forearm and its hand cut as one piece
    // stay skin. The tint alone is not enough: a dark brown jacket cuff (f04, f07) has the skin's hue at a fraction
    // of its brightness
    const h = I.by[HAND];
    if (h && garments.length && h.bare / h.n < 0.3) {
      if (!remap.has(id)) remap.set(id, {}); remap.get(id)[HAND] = garments[0];
      row.absorbed.push({ cls: HAND, into: garments[0], share: +(h.n / I.n).toFixed(3), tinted: +(h.tinted / h.n).toFixed(2), bare: +(h.bare / h.n).toFixed(2), done: true });
      I.cuff = true;
    }
    if (I.n > 40) stats.push(row);
  }
  for (let i = 0; i < MW * MH; i++) { const m = isl[i] >= 0 && remap.get(isl[i]); if (m && m[lab[i]] != null) lab[i] = m[lab[i]]; }
  // 2b. small one-class islands sewn to a garment of another class
  {
    const pos = geo.getAttribute('position');
    const info = new Map(); // island -> { cls (after step 2, by texel majority), n, col }
    for (let i = 0; i < MW * MH; i++) {
      if (isl[i] < 0 || ![TOP, BOTTOM, SHOES].includes(lab[i])) continue;
      let I = info.get(isl[i]); if (!I) info.set(isl[i], I = { by: {}, n: 0, sum: [0, 0, 0], bare: 0 });
      I.by[lab[i]] = (I.by[lab[i]] || 0) + 1; I.n++; if (skinD(i) < SKIN_LOOSE && tintD(i) < SKIN_TINT * 1.5) I.bare++; I.sum[0] += rgb[i * 3]; I.sum[1] += rgb[i * 3 + 1]; I.sum[2] += rgb[i * 3 + 2];
    }
    let garmentTexels = 0;
    for (const I of info.values()) { I.cls = +Object.keys(I.by).sort((a, b) => I.by[b] - I.by[a])[0]; I.pure = I.by[I.cls] === I.n; I.col = I.sum.map((v) => v / I.n); garmentTexels += I.n; }
    const classCol = {};
    for (const c of [TOP, BOTTOM, SHOES]) { const s = [0, 0, 0]; let n = 0; for (const I of info.values()) if (I.cls === c) { n += I.n; for (let k = 0; k < 3; k++) s[k] += I.sum[k]; } classCol[c] = n ? s.map((v) => v / n) : null; }
    const at3 = new Map(), used = new Set();
    for (const t of tris) for (const v of [t.a, t.b, t.c]) {
      if (used.has(v)) continue; used.add(v);
      const k = `${pos.getX(v).toFixed(4)},${pos.getY(v).toFixed(4)},${pos.getZ(v).toFixed(4)}`;
      if (!at3.has(k)) at3.set(k, new Set()); at3.get(k).add(find(v));
    }
    const sewn = new Map(); // island -> Map(other island -> shared points)
    for (const set of at3.values()) if (set.size > 1) for (const a of set) for (const b of set) if (a !== b) { if (!sewn.has(a)) sewn.set(a, new Map()); sewn.get(a).set(b, (sewn.get(a).get(b) || 0) + 1); }
    const moves = new Map();
    for (const [id, I] of info) {
      if (!I.pure || I.n > 0.12 * garmentTexels || !sewn.has(id)) continue;
      const to = {}; let all = 0;
      for (const [other, n] of sewn.get(id)) { const O = info.get(other); if (O) { to[O.cls] = (to[O.cls] || 0) + n; all += n; } }
      const X = +Object.keys(to).sort((a, b) => to[b] - to[a])[0];
      if (!all || X === I.cls || to[X] / all < 0.5 || !classCol[X]) continue;
      // the garment it is sewn to, by the colour of the islands it touches there
      const s = [0, 0, 0]; let n = 0;
      for (const [other] of sewn.get(id)) { const O = info.get(other); if (O && O.cls === X) { n += O.n; for (let k = 0; k < 3; k++) s[k] += O.sum[k]; } }
      const dX = dist(I.col, s.map((v) => v / n)), dOwn = classCol[I.cls] ? dist(I.col, classCol[I.cls]) : 9;
      // ... and it must be nearer to that garment as a whole too, and be cloth: two islands sewn to each other must
      // not trade classes (a shirt's tail became "top" and the strip above it "trousers"), and a bare leg is no
      // garment (a calf became "shoes" because the ankle below it has its colour)
      const dClass = dist(I.col, classCol[X]), bare = I.bare / I.n;
      const done = dX < 0.2 && dX < dOwn && dClass < dOwn && bare < 0.5;
      stats.push({ island: id, texels: I.n, classes: I.by, absorbed: [{ sewn: true, cls: I.cls, into: X, share: +(to[X] / all).toFixed(2), colour: +dX.toFixed(3), own: +dOwn.toFixed(3), garment: +dClass.toFixed(3), bare: +bare.toFixed(2), done }] });
      if (done) moves.set(id, X);
    }
    for (let i = 0; i < MW * MH; i++) if (moves.has(isl[i]) && [TOP, BOTTOM, SHOES].includes(lab[i])) lab[i] = moves.get(isl[i]);
  }

  // --- 3. skin: hands as a whole; elsewhere patches of the person's skin colour of real size ---
  for (const [id, I] of islands) {
    const h = I.by[HAND];
    I.bareHands = !!h && !I.cuff && h.bare / h.n >= 0.5; // a glove is not bare skin; a palm is lighter than the face but is
  }
  const cand = new Uint8Array(MW * MH);
  for (let i = 0; i < MW * MH; i++) if (lab[i] >= 0 && lab[i] !== HAND && skinD(i) < SKIN_LOOSE && tintD(i) < SKIN_TINT * 1.5) cand[i] = 1;
  // a bare hand is skin as a whole (a glove, or hand texels of no garment's island, is nothing to tint)
  const handSkin = new Uint8Array(MW * MH);
  for (let i = 0; i < MW * MH; i++) if (lab[i] === HAND) { if (islands.get(isl[i]).bareHands) { lab[i] = SKIN; handSkin[i] = 1; } else lab[i] = NONE; }
  const minPatch = Math.round(170 * (MW / 512) * (MH / 256));
  /** connected patches of texels that pass `inSet`, within the body half: fn(texels, touchesOther) per patch */
  const patches = (inSet, fn) => {
    const seen = new Uint8Array(MW * MH), stack = [];
    for (let s = 0; s < MW * MH; s++) {
      if (seen[s] || s % MW >= HW || !inSet(s)) continue;
      const comp = []; let open = false; stack.push(s); seen[s] = 1;
      while (stack.length) {
        const i = stack.pop(); comp.push(i);
        const x = i % MW, y = (i / MW) | 0;
        for (const j of [x > 0 ? i - 1 : -1, x < HW - 1 ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1]) {
          if (j < 0) continue;
          if (inSet(j)) { if (!seen[j]) { seen[j] = 1; stack.push(j); } } else if (lab[j] !== SKIN) open = true;
        }
      }
      fn(comp, open);
    }
  };
  // (a patch of half that size is skin too when three quarters of it are of the tight colour: a wrist under a
  // bracelet; on the 16 bodies nothing on khaki or beige cloth passes that). A patch of any size that touches a bare
  // hand is skin too: the forearm moves the wrist above the hand, and the hand's texels are not in the patch, so the
  // bare wrist was cut into pieces too small to count (f08, f17, f01, f03, f13, m18 had sleeves to the knuckles)
  const byHand = (i) => { const x = i % MW; return (x > 0 && handSkin[i - 1]) || (x < HW - 1 && handSkin[i + 1]) || (i >= MW && handSkin[i - MW]) || (i < MW * (MH - 1) && handSkin[i + MW]); };
  patches((i) => cand[i] === 1, (comp) => {
    let nTight = 0; for (const i of comp) if (tight(i)) nTight++;
    const share = nTight / comp.length;
    if ((comp.length >= minPatch && share >= 0.5) || (comp.length >= minPatch / 2 && share >= 0.75) || comp.some(byHand)) for (const i of comp) lab[i] = SKIN;
  });
  // a small piece cut on its own that is bare skin (an ankle above a shoe, the chest in a neckline, a wrist) is too
  // small to hold a patch of that size: it is skin as a whole when most of it has the skin's colour and tint
  {
    const bare = new Map(); // island -> [texels of the skin's loose colour, of those the tight ones]
    for (let i = 0; i < MW * MH; i++) {
      if (isl[i] < 0 || !(skinD(i) < SKIN_LOOSE && tintD(i) < SKIN_TINT * 1.5)) continue;
      let b = bare.get(isl[i]); if (!b) bare.set(isl[i], b = [0, 0]);
      b[0]++; if (tight(i)) b[1]++;
    }
    const whole = new Set();
    for (const [id, I] of islands) { const b = bare.get(id); if (b && I.n < minPatch && b[0] / I.n >= 0.7 && b[1] / b[0] >= 0.5) { whole.add(id); stats.push({ island: id, texels: I.n, classes: Object.fromEntries(Object.entries(I.by).map(([c, v]) => [c, v.n])), absorbed: [{ bare: +(b[0] / I.n).toFixed(2), tight: +(b[1] / b[0]).toFixed(2), into: SKIN, done: true }] }); } }
    for (let i = 0; i < MW * MH; i++) if (whole.has(isl[i])) lab[i] = SKIN;
  }
  // a small mark with skin all round it (a tattoo, a crease, a wrist band's shadow) is skin
  patches((i) => lab[i] === TOP || lab[i] === BOTTOM || lab[i] === SHOES, (comp, open) => { if (!open && comp.length < minPatch) for (const i of comp) lab[i] = SKIN; });

  // --- 4. spread labels past the island edges ---
  for (let pass = 0; pass < Math.round(3 * MW / 1024) + 1; pass++) {
    const prev = lab.slice();
    for (let y = 0; y < MH; y++) for (let x = 0; x < HW; x++) {
      const i = y * MW + x; if (prev[i] >= 0) continue;
      for (const j of [x > 0 ? i - 1 : -1, x < HW - 1 ? i + 1 : -1, y > 0 ? i - MW : -1, y < MH - 1 ? i + MW : -1]) if (j >= 0 && prev[j] >= 0) { lab[i] = prev[j]; break; }
    }
  }

  const px = om.slice();
  for (let y = 0; y < MH; y++) for (let x = 0; x < HW; x++) {
    const i = y * MW + x, l = lab[i];
    px[i * 4] = l === SKIN ? 255 : 0; px[i * 4 + 1] = 0; px[i * 4 + 2] = l === TOP ? 255 : 0;
    px[i * 4 + 3] = l === BOTTOM ? 255 : l === SHOES ? 64 : 128; // never 0: a lossless WebP may drop the colour under it
  }
  if (head) {
    for (let y = 0; y < MH; y++) for (let x = HW; x < MW; x++) {
      const i = y * MW + x, l = head.lab[i];
      if (l === EYE) {
        px[i * 4] = 0; px[i * 4 + 1] = 128; px[i * 4 + 2] = 0; px[i * 4 + 3] = 128;
      } else if (l === NONE || l < 0) {
        px[i * 4] = 0; px[i * 4 + 1] = 0; px[i * 4 + 2] = 0; px[i * 4 + 3] = 128;
      } else {
        const g = Math.round(clamp01(head.hairW[i]) * 255);
        px[i * 4] = 255 - g; px[i * 4 + 1] = g; px[i * 4 + 2] = 0; px[i * 4 + 3] = 128;
      }
    }
  }

  // region mean colours over texels a triangle really covers (not the spread, and excluding hairline transitions)
  const r4 = (a) => a ? a.map((v) => +v.toFixed(4)) : null;
  const isMeshSkin = (i) => (i % MW < HW ? (isl[i] >= 0 && lab[i] === SKIN) : (head ? head.isl[i] >= 0 && head.lab[i] === SKIN && head.hairW[i] < 0.05 : om[i * 4] > 127));
  const isMeshHair = (i) => i % MW >= HW && (head ? head.isl[i] >= 0 && head.lab[i] === HAIR && head.hairW[i] > 0.95 && (!head.inHairQ[i] || alpha[i] > 0.6) : om[i * 4 + 1] > 200);
  const means = {
    skin: r4(mean(isMeshSkin)),
    hair: r4(mean(isMeshHair)),
    top: r4(mean((i) => isl[i] >= 0 && lab[i] === TOP)),
    bottom: r4(mean((i) => isl[i] >= 0 && lab[i] === BOTTOM)),
    shoes: r4(mean((i) => isl[i] >= 0 && lab[i] === SHOES)),
  };
  const count = (l) => { let n = 0; for (let i = 0; i < MW * MH; i++) if (isl[i] >= 0 && lab[i] === l) n++; return n; };
  const countHead = (l) => { if (!head) return 0; let n = 0; for (let i = 0; i < MW * MH; i++) if (head.isl[i] >= 0 && head.lab[i] === l) n++; return n; };
  return {
    w: MW, h: MH, px, lab, means, stats,
    coverage: { skin: count(SKIN) + countHead(SKIN), headSkin: countHead(SKIN), hair: countHead(HAIR), eyes: countHead(EYE), top: count(TOP), bottom: count(BOTTOM), shoes: count(SHOES), none: count(NONE) + countHead(NONE) },
  };
}

/** a picture of a mask's labels: skin pink, hair brown, eyes white, top blue, bottom green, shoes red, none grey */
export function labelPicture(m) {
  const out = new Uint8Array(m.w * m.h * 4);
  for (let i = 0; i < m.w * m.h; i++) {
    const r = m.px[i * 4], g = m.px[i * 4 + 1], b = m.px[i * 4 + 2], a = m.px[i * 4 + 3];
    const c = (r + g >= 245 && b === 0) ? [Math.round(240 + (120 - 240) * g / 255), Math.round(170 + (80 - 170) * g / 255), Math.round(150 + (40 - 150) * g / 255)]
      : r > 127 ? [240, 170, 150] : g > 200 ? [120, 80, 40] : (r < 16 && g > 100) ? [255, 255, 255] : b > 127 ? [50, 100, 230] : a > 200 ? [60, 170, 80] : a < 100 ? [220, 50, 50] : [70, 70, 70];
    out.set([...c, 255], i * 4);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const flags = new Set(['--size', '--out', '--debug', '--old', '--colour']);
  const index = await readIndex();
  let ids = argv.filter((a, i) => !a.startsWith('--') && !flags.has(argv[i - 1]));
  if (!ids.length || ids[0] === 'all') ids = index.people.map((p) => p.id);
  const [MW, MH] = opt('--size', '1024x512').split('x').map(Number);
  const out = opt('--out', null), debug = opt('--debug', null), write = argv.includes('--write');
  for (const d of [out, debug]) if (d) fs.mkdirSync(d, { recursive: true });
  for (const id of ids) {
    const asset = await loadAsset(id, { full: true });
    const colour = readImage(opt('--colour', path.join(DIR, id + '.c2.webp')).replace('<id>', id));
    const old = readImage(opt('--old', path.join(DIR, id + '.m.webp')).replace('<id>', id));
    const m = remask(asset.lod0.geometry, asset.lod0.skeleton.bones.map((b) => b.name), colour, old, MW, MH);
    console.log(id, JSON.stringify(m.coverage), JSON.stringify(m.means));
    if (argv.includes('--stats')) for (const s of m.stats) if (s.absorbed.length) console.log('  island', s.texels, JSON.stringify(s.classes), JSON.stringify(s.absorbed));
    if (debug) {
      writeImage(labelPicture(old), old.w, old.h, path.join(debug, id + '-old.png'), ['-vf', `scale=${MW}:${MH}:flags=neighbor`]);
      writeImage(labelPicture(m), MW, MH, path.join(debug, id + '-new.png'));
    }
    const dst = write ? path.join(DIR, id + '.m.webp') : out ? path.join(out, id + '.m.webp') : null;
    if (dst) writeImage(m.px, MW, MH, dst, ['-c:v', 'libwebp', '-lossless', '1']);
    if (write) { const p = index.people.find((q) => q.id === id); for (const k of ['skin', 'hair', 'top', 'bottom', 'shoes']) if (m.means[k]) p[k] = m.means[k]; }
  }
  if (write) fs.writeFileSync(path.join(DIR, 'people.json'), JSON.stringify(index) + '\n');
}
