// Head-half recolour masks and perceptual skin transfer across all 16 Rocketbox people and all 6 creator skin tones:
// verifies zero untinted highlight/shadow holes on any face, preserved eyes/mouth/collar/cap/accessories, accurate
// skin & hair means in people.json, and non-clipping monotonic recolouring from lightest to darkest skin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { THREE, loadAsset, readIndex } from './tools/node-rig.mjs';
import { readImage, remask } from './tools/remask.mjs';
import { createPersonMaterial, applyLook, recolorSkinLinear, realHairWeight } from './material.js';
import { LOOK_OPTIONS } from '../../avatar/index.js';

const index = await readIndex();
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
const DIR = new URL('../../../public/real/people/', import.meta.url).pathname;
const SKIN_SWATCHES = LOOK_OPTIONS.skin; // all 6 creator skin tones: light -> dark
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function maskLabel(m, x, y) {
  const o = (y * m.w + x) * 4;
  const r = m.px[o], g = m.px[o + 1], b = m.px[o + 2];
  if (r + g >= 245 && b === 0) return r >= g ? 'skin' : 'hair';
  if (r > 127) return 'skin';
  if (g > 200) return 'hair';
  if (r < 16 && g > 100) return 'eye';
  if (b > 127) return 'top';
  return 'none';
}

test('all 16 shipped masks have zero untinted face-skin holes, preserved eyes/mouth/accessories, and clean skin & hair means', { skip: hasFfmpeg ? false : 'needs ffmpeg to read the masks' }, async () => {
  for (const q of index.people) {
    const asset = await loadAsset(q.id, { full: true });
    const geo = asset.lod0.geometry;
    const bones = asset.lod0.skeleton.bones.map((b) => b.name);
    const colour = readImage(`${DIR}${q.id}.c2.webp`);
    const shipped = readImage(`${DIR}${q.id}.m.webp`);

    // 1. Clean warm human skin mean (r > g > b, uncontaminated by clothing/denim/pink shirts) matching remask()
    const [sr, sg, sb] = q.skin;
    const skinPink = (sr - 2 * sg + sb) / (sr + sg + sb + 1e-4);
    assert.ok(sr > sg && sg > sb && (sr - sb) > 0.14 && (sg - sb) > 0.04 && skinPink < 0.13, `${q.id}: warm skin mean ${JSON.stringify(q.skin)}`);
    if (sr > 0.6) assert.ok(sg / sr > 0.67 && (sg - sb) > 0.08 && skinPink < 0.10, `${q.id}: light/medium skin mean not pink-contaminated (${JSON.stringify(q.skin)})`);
    const m = remask(geo, bones, colour, shipped);
    assert.deepEqual(q.skin, m.means.skin, `${q.id}.skin matches remask`);
    if (m.means.hair) assert.deepEqual(q.hair, m.means.hair, `${q.id}.hair matches remask`);

    // 2. Find main head island & eyeball reference height/depth
    const uv = geo.getAttribute('uv'), pos = geo.getAttribute('position'), idx = geo.index;
    const parent = new Int32Array(uv.count).map((_, i) => i);
    const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
    const byPt = new Map();
    for (let v = 0; v < uv.count; v++) {
      const k = Math.round(uv.getX(v) * 16384) * 32768 + Math.round(uv.getY(v) * 16384);
      if (byPt.has(k)) parent[find(v)] = find(byPt.get(k)); else byPt.set(k, v);
    }
    const headTris = [];
    for (let f = 0; f < idx.count; f += 3) {
      const a = idx.getX(f), b = idx.getX(f + 1), c = idx.getX(f + 2);
      if (Math.min(uv.getX(a), uv.getX(b), uv.getX(c)) < 0.499) continue;
      parent[find(a)] = find(b); parent[find(c)] = find(b);
      headTris.push([a, b, c]);
    }
    const counts = new Map();
    let ey = 0, ez = 0, en = 0;
    for (const [a, b, c] of headTris) {
      const mu = (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3;
      const mv = (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3;
      if (mu < 0.75) counts.set(find(a), (counts.get(find(a)) || 0) + 1);
      const x = Math.min(shipped.w - 1, Math.floor(mu * shipped.w));
      const y = Math.min(shipped.h - 1, Math.floor(mv * shipped.h));
      if (maskLabel(shipped, x, y) === 'eye') {
        ey += (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
        ez += (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
        en++;
      }
    }
    assert.ok(en >= 200, `${q.id}: eyeball triangles preserved (${en})`);
    ey /= en; ez /= en;
    const mainId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];

    // 3. Check front-face triangles on main head island: zero 'none' holes anywhere on face, and 100% skin on
    //    cheeks / nose / lower forehead / chin (above beard, below bangs)
    let faceNone = 0, coreSkin = 0, coreOther = 0, mouthSkin = 0, headHair = 0;
    for (const [a, b, c] of headTris) {
      const mu = (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3;
      const mv = (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3;
      const mx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
      const my = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3 - ey;
      const mz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3 - ez;
      const x = Math.min(shipped.w - 1, Math.floor(mu * shipped.w));
      const y = Math.min(shipped.h - 1, Math.floor(mv * shipped.h));
      const lbl = maskLabel(shipped, x, y);
      if (lbl === 'hair') headHair++;
      if (find(a) === mainId) {
        // Anywhere on the main head above the lower collar (my > -0.13) must never be untinted 'none'
        if (my > -0.13 && lbl === 'none') faceNone++;
        // Core mid-face (cheeks, nose bridge, upper lip, brow gap): strictly 100% skin
        if (mz > -0.005 && Math.abs(mx) < 0.055 && my > -0.042 && my < 0.006) {
          if (lbl === 'skin') coreSkin++; else coreOther++;
        }
      } else if (mu < 0.555 && mv > 0.305 && my > -0.11 && my < -0.03 && lbl === 'skin') {
        mouthSkin++;
      }
    }
    assert.equal(faceNone, 0, `${q.id}: ${faceNone} untinted 'none' holes on the face/head`);
    assert.ok(coreSkin > 150, `${q.id}: mid-face has ${coreSkin} skin triangles`);
    assert.equal(coreOther, 0, `${q.id}: ${coreOther} non-skin triangles in core mid-face`);
    assert.equal(mouthSkin, 0, `${q.id}: ${mouthSkin} inner-mouth triangles mislabelled skin`);
    if (q.id !== 'm18') assert.ok(headHair > 150, `${q.id}: scalp/hair triangles labelled hair (${headHair})`);
  }

  // Blonde avatars must have blonde scalp/hair means (m16 was previously [0.0797, 0.0378, 0.0385])
  for (const id of ['m16', 'f01', 'f04', 'f13', 'f17']) {
    const q = index.people.find((p) => p.id === id);
    assert.ok(q.hair[0] > 0.5, `${id}: blonde hair mean preserved (${JSON.stringify(q.hair)})`);
  }

  // Soft-feathered hairline/beard transition texels (0 < g < 255 with r + g == 255) eliminate hard stair-step edges
  for (const id of ['m16', 'f04', 'f01', 'f17', 'm04']) {
    const shipped = readImage(`${DIR}${id}.m.webp`);
    let soft = 0;
    for (let y = 0; y < shipped.h; y++) for (let x = shipped.w / 2; x < Math.round(shipped.w * 0.75); x++) {
      const o = (y * shipped.w + x) * 4;
      const r = shipped.px[o], g = shipped.px[o + 1];
      if (r + g === 255 && g > 0 && g < 255) soft++;
    }
    assert.ok(soft >= 200, `${id}: soft hairline/beard feather has ${soft} blended texels`);
  }

  // m04 upper-lip moustache carries soft beard hair weight instead of turning grey as bare skin
  {
    const asset = await loadAsset('m04', { full: true });
    const geo = asset.lod0.geometry, uv = geo.getAttribute('uv'), pos = geo.getAttribute('position');
    const shipped = readImage(`${DIR}m04.m.webp`);
    let ey = 0, ez = 0, en = 0;
    for (let v = 0; v < uv.count; v++) {
      const u = uv.getX(v), vv = uv.getY(v);
      if (u < 0.5 || u >= 0.75) continue;
      const x = Math.min(shipped.w - 1, Math.floor(u * shipped.w)), y = Math.min(shipped.h - 1, Math.floor(vv * shipped.h));
      if (maskLabel(shipped, x, y) === 'eye') { ey += pos.getY(v); ez += pos.getZ(v); en++; }
    }
    ey /= en; ez /= en;
    let mHairSum = 0, mCount = 0;
    for (let v = 0; v < uv.count; v++) {
      const u = uv.getX(v), vv = uv.getY(v);
      if (u < 0.5 || u >= 0.75) continue;
      const px = pos.getX(v), py = pos.getY(v) - ey, pz = pos.getZ(v) - ez;
      if (Math.abs(px) < 0.025 && py > -0.068 && py < -0.050 && pz > 0.005) {
        const x = Math.min(shipped.w - 1, Math.floor(u * shipped.w)), y = Math.min(shipped.h - 1, Math.floor(vv * shipped.h));
        const o = (y * shipped.w + x) * 4;
        if (shipped.px[o] + shipped.px[o + 1] === 255) { mHairSum += shipped.px[o + 1] / 255; mCount++; }
      }
    }
    assert.ok(mCount > 10 && mHairSum / mCount > 0.35, `m04 moustache average hair weight ${(mHairSum / Math.max(1, mCount)).toFixed(2)} (n=${mCount})`);
  }

  // Blonde forehead cleanliness: neither f04 (bleached hairline) nor f17 (bright sunlit forehead) leaks hair onto bare mid-forehead
  for (const id of ['f04', 'f17']) {
    const asset = await loadAsset(id, { full: true });
    const geo = asset.lod0.geometry, uv = geo.getAttribute('uv'), pos = geo.getAttribute('position');
    const shipped = readImage(`${DIR}${id}.m.webp`);
    let ey = 0, ez = 0, en = 0;
    for (let v = 0; v < uv.count; v++) {
      const u = uv.getX(v), vv = uv.getY(v);
      if (u < 0.5 || u >= 0.75) continue;
      const x = Math.min(shipped.w - 1, Math.floor(u * shipped.w)), y = Math.min(shipped.h - 1, Math.floor(vv * shipped.h));
      if (maskLabel(shipped, x, y) === 'eye') { ey += pos.getY(v); ez += pos.getZ(v); en++; }
    }
    ey /= en; ez /= en;
    let fhTotal = 0, fhLeaked = 0;
    for (let v = 0; v < uv.count; v++) {
      const u = uv.getX(v), vv = uv.getY(v);
      if (u < 0.5 || u >= 0.75) continue;
      const px = pos.getX(v), py = pos.getY(v) - ey, pz = pos.getZ(v) - ez;
      if (Math.abs(px) < 0.048 && py > 0.016 && py < 0.044 && pz > -0.020) {
        const x = Math.min(shipped.w - 1, Math.floor(u * shipped.w)), y = Math.min(shipped.h - 1, Math.floor(vv * shipped.h));
        const o = (y * shipped.w + x) * 4;
        fhTotal++;
        if (realHairWeight(shipped.px[o] / 255, shipped.px[o + 1] / 255) > 0.05) fhLeaked++;
      }
    }
    assert.ok(fhTotal >= 15 && fhLeaked === 0, `${id}: bare forehead has ${fhLeaked}/${fhTotal} leaked hair vertices`);
  }

  // f04 hairline/temple speckle guard: 123e128f leaked hair weight onto 764 bare-skin pink texels (481 > 0.40) and
  // 1 upper-forehead/temple vertex; verify both stay clean so dark skin + blonde hair shows zero speckles
  {
    const asset = await loadAsset('f04', { full: true });
    const geo = asset.lod0.geometry, uv = geo.getAttribute('uv'), pos = geo.getAttribute('position');
    const col = readImage(`${DIR}f04.c2.webp`), shipped = readImage(`${DIR}f04.m.webp`);
    let ey = 0, ez = 0, en = 0;
    for (let v = 0; v < uv.count; v++) {
      const u = uv.getX(v), vv = uv.getY(v);
      if (u < 0.5 || u >= 0.75) continue;
      const x = Math.min(shipped.w - 1, Math.floor(u * shipped.w)), y = Math.min(shipped.h - 1, Math.floor(vv * shipped.h));
      if (maskLabel(shipped, x, y) === 'eye') { ey += pos.getY(v); ez += pos.getZ(v); en++; }
    }
    ey /= en; ez /= en;
    let templeTotal = 0, templeLeaked = 0;
    for (let v = 0; v < uv.count; v++) {
      const u = uv.getX(v), vv = uv.getY(v);
      if (u < 0.5 || u >= 0.75) continue;
      const px = pos.getX(v), py = pos.getY(v) - ey, pz = pos.getZ(v) - ez;
      if (Math.abs(px) < 0.068 && py > 0.016 && py < 0.056 && pz > -0.055) {
        const x = Math.min(shipped.w - 1, Math.floor(u * shipped.w)), y = Math.min(shipped.h - 1, Math.floor(vv * shipped.h));
        const o = (y * shipped.w + x) * 4;
        templeTotal++;
        if (realHairWeight(shipped.px[o] / 255, shipped.px[o + 1] / 255) > 0.05) templeLeaked++;
      }
    }
    assert.ok(templeTotal >= 30 && templeLeaked === 0, `f04: forehead/temple band has ${templeLeaked}/${templeTotal} leaked hair vertices`);
    let leaked = 0, strong = 0;
    for (let my = 18; my < 75; my++) for (let mx = 560; mx < 720; mx++) {
      const co = ((my * 2) * col.w + (mx * 2)) * 4;
      const r = col.px[co] / 255, g = col.px[co + 1] / 255, b = col.px[co + 2] / 255;
      if (r + g + b < 0.2) continue;
      if ((r - 2 * g + b) / (r + g + b + 1e-4) > 0.035) {
        const mo = (my * shipped.w + mx) * 4;
        const hw = realHairWeight(shipped.px[mo] / 255, shipped.px[mo + 1] / 255);
        if (hw > 0.15) leaked++;
        if (hw > 0.40) strong++;
      }
    }
    assert.ok(leaked < 360 && strong < 210, `f04: hairline pink-skin bleed leaked=${leaked}, strong=${strong} (123e128f was 764 / 481)`);
  }
});

test('perceptual skin recolouring covers all 16 base skins and all 6 creator skin tones cleanly without clipping or NaN', () => {
  const c = new THREE.Color();
  const toLin = (arr) => { c.setRGB(arr[0], arr[1], arr[2], THREE.SRGBColorSpace); return { x: c.r, y: c.g, z: c.b }; };
  const toSqrt = (v) => ({ x: Math.sqrt(Math.max(v.x, 0)), y: Math.sqrt(Math.max(v.y, 0)), z: Math.sqrt(Math.max(v.z, 0)) });

  for (const q of index.people) {
    const baseLin = toLin(q.skin);
    const pb = toSqrt(baseLin);

    // Identity at base colour (for mid-tone pixel)
    const idOut = recolorSkinLinear(baseLin.x, baseLin.y, baseLin.z, pb, pb);
    assert.ok(Math.hypot(idOut[0] - baseLin.x, idOut[1] - baseLin.y, idOut[2] - baseLin.z) < 1e-6, `${q.id}: identity at base skin`);

    // Zero / black texel stays finite and near-zero (no NaN)
    c.setHex(SKIN_SWATCHES[0]);
    const blk = recolorSkinLinear(0, 0, 0, pb, toSqrt({ x: c.r, y: c.g, z: c.b }));
    assert.ok(blk.every((v) => Number.isFinite(v) && v >= 0 && v < 1e-3), `${q.id}: black safe (${blk})`);

    let prevLum = Infinity;
    for (const hex of SKIN_SWATCHES) {
      c.setHex(hex);
      const tLin = { x: c.r, y: c.g, z: c.b };
      const pt = toSqrt(tLin);

      // Mid-tone matches the chosen creator swatch closely across ALL 16 base skins (dark melanin bases lifted to
      // light swatches add subtle warm subsurface hemoglobin chroma while preserving swatch luminance)
      const mid = recolorSkinLinear(baseLin.x, baseLin.y, baseLin.z, pb, pt);
      const lbP = luma(pb.x, pb.y, pb.z), ltP = luma(pt.x, pt.y, pt.z);
      const tol = lbP < 0.36 && ltP > lbP + 0.11 ? 0.12 : 0.015;
      assert.ok(Math.hypot(mid[0] - tLin.x, mid[1] - tLin.y, mid[2] - tLin.z) < tol, `${q.id} -> 0x${hex.toString(16)}: mid matches target`);
      assert.ok(Math.abs(luma(...mid) - luma(tLin.x, tLin.y, tLin.z)) < 0.045, `${q.id} -> 0x${hex.toString(16)}: mid luminance matches target`);

      // Shading monotonicity: shadow (0.4x) < mid (1.0x) < forehead highlight (1.5x), zero channel clipping > 1
      const sh = recolorSkinLinear(baseLin.x * 0.4, baseLin.y * 0.4, baseLin.z * 0.4, pb, pt);
      const hi = recolorSkinLinear(Math.min(1, baseLin.x * 1.5), Math.min(1, baseLin.y * 1.5), Math.min(1, baseLin.z * 1.5), pb, pt);
      const lSh = luma(...sh), lMid = luma(...mid), lHi = luma(...hi);
      assert.ok(lSh < lMid && lMid < lHi, `${q.id} -> 0x${hex.toString(16)}: monotonic shading ${lSh.toFixed(3)} < ${lMid.toFixed(3)} < ${lHi.toFixed(3)}`);
      assert.ok(hi.every((v) => Number.isFinite(v) && v <= 0.99), `${q.id} -> 0x${hex.toString(16)}: highlight stays unclipped (${hi.map((v) => v.toFixed(3))})`);
      assert.ok(hi[0] > hi[1] && hi[1] > hi[2], `${q.id} -> 0x${hex.toString(16)}: highlight preserves warm skin hue order`);

      // Swatches stay strictly ordered from lightest to darkest
      assert.ok(lMid < prevLum, `${q.id}: swatch 0x${hex.toString(16)} darker than previous`);
      prevLum = lMid;
    }

    // Material uniform wiring via createPersonMaterial + applyLook
    const dummyTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const mat = createPersonMaterial({ meta: q, textures: { map: dummyTex, normalMap: null, maskMap: dummyTex } }, { skin: SKIN_SWATCHES[5] });
    assert.equal(mat.userData.recolor.uSkinOn.value, 1);
    applyLook(mat, { skin: null });
    assert.equal(mat.userData.recolor.uSkinOn.value, 0);
    mat.dispose();
    dummyTex.dispose();
  }

  // realHairWeight: exact on every soft skin/hair blend (r + g == 1), zero on eyes (0, 0.5) and skin/eye seams (0.5, 0.25)
  for (let k = 0; k <= 15; k++) {
    const g = k / 15, r = 1 - g;
    assert.ok(Math.abs(realHairWeight(r, g) - g) < 1e-6, `realHairWeight(${r.toFixed(3)}, ${g.toFixed(3)}) === ${g.toFixed(3)}`);
  }
  assert.equal(realHairWeight(0, 0.5), 0, 'pure eye has 0 hair weight');
  assert.equal(realHairWeight(0.5, 0.25), 0, 'skin/eye seam has 0 hair weight');

  // Dark base (m18) lifted to lightest swatch keeps warm peach on both specular nose and shaded forehead/cheek (never grey-beige),
  // while f12 red lips stay rosy
  c.setHex(SKIN_SWATCHES[0]);
  const ptLight = toSqrt({ x: c.r, y: c.g, z: c.b });
  const m18Pb = toSqrt(toLin(index.people.find((p) => p.id === 'm18').skin));
  for (const [label, srgb] of [
    ['nose specular', [118 / 255, 81 / 255, 68 / 255]],
    ['shaded forehead', [66 / 255, 38 / 255, 27 / 255]],
    ['shaded cheek', [52 / 255, 31 / 255, 20 / 255]],
  ]) {
    const lin = toLin(srgb);
    const out = recolorSkinLinear(lin.x, lin.y, lin.z, m18Pb, ptLight);
    c.setRGB(out[0], out[1], out[2]).convertLinearToSRGB();
    assert.ok(c.r > c.g && c.g > c.b && (c.r - c.g) * 255 > 30, `m18 lifted ${label} stays warm peach (R-G=${((c.r - c.g) * 255).toFixed(1)})`);
  }

  const f12Pb = toSqrt(toLin(index.people.find((p) => p.id === 'f12').skin));
  const f12Lip = toLin([171 / 255, 59 / 255, 60 / 255]);
  const f12Out = recolorSkinLinear(f12Lip.x, f12Lip.y, f12Lip.z, f12Pb, ptLight);
  c.setRGB(f12Out[0], f12Out[1], f12Out[2]).convertLinearToSRGB();
  assert.ok((c.r - c.g) * 255 > 75, `f12 lifted red lips stay rosy (R-G=${((c.r - c.g) * 255).toFixed(1)})`);

  // Creator Step 1 default f01 (blonde Woman in red shirt, skin 0xebc29e): verify f01.skin itself is uncontaminated
  // (old pink-contaminated [0.7624, 0.4776, 0.4625] had g/r=0.626, g-b=0.015) and keeps a real f01 cheek pixel warm peach
  c.setHex(0xebc29e);
  const ptF01 = toSqrt({ x: c.r, y: c.g, z: c.b });
  const f01Skin = index.people.find((p) => p.id === 'f01').skin;
  assert.ok(f01Skin[1] / f01Skin[0] > 0.70 && (f01Skin[1] - f01Skin[2]) > 0.10, `f01.skin uncontaminated chroma (${JSON.stringify(f01Skin)})`);
  const f01Cheek = toLin([196 / 255, 145 / 255, 114 / 255]);
  const f01Out = recolorSkinLinear(f01Cheek.x, f01Cheek.y, f01Cheek.z, toSqrt(toLin(f01Skin)), ptF01);
  c.setRGB(f01Out[0], f01Out[1], f01Out[2]).convertLinearToSRGB();
  assert.ok(c.r > c.g && c.g > c.b && (c.r - c.g) * 255 > 35 && (c.r - c.g) > (c.g - c.b), `f01 real cheek stays warm peach under 0xebc29e (R-G=${((c.r - c.g) * 255).toFixed(1)}, G-B=${((c.g - c.b) * 255).toFixed(1)})`);
  // Sanity: verify the old pink-contaminated f01.skin pushes the same cheek pixel into a yellow-green cast (G-B >> R-G)
  const f01BadOut = recolorSkinLinear(f01Cheek.x, f01Cheek.y, f01Cheek.z, toSqrt(toLin([0.7624, 0.4776, 0.4625])), ptF01);
  c.setRGB(f01BadOut[0], f01BadOut[1], f01BadOut[2]).convertLinearToSRGB();
  assert.ok((c.g - c.b) * 255 - (c.r - c.g) * 255 > 15, `regression check: old pink f01.skin caused yellow-green cast (R-G=${((c.r - c.g) * 255).toFixed(1)}, G-B=${((c.g - c.b) * 255).toFixed(1)})`);
});
