// A preview renderer for one real person without a GPU and without a browser: the shipped model skinned on the CPU
// in whatever pose the Person class has put it, the photographed atlas with the look's colours through the same
// recolour mask, the hat and backpack meshes, a ground marked every half metre. One thread, a second or two a picture.
// It is NOT the game's shader (no normal map, no PBR, no sun shadow, no hair fins): use it for pose, fit and colours;
// the stills that count are taken in the game (avatar-stills.mjs).
//   node src/real/people/tools/soft-render.mjs <out.png> [--id m04] [--scene idle|walk|run|stroll|stop|turn|sit]
//        [--view behind|front|side|face|feet|pack-back|pack-side|pack-front] [--t 3] [--strip 8 --step 0.1] [--look '<json>'] [--size 480x640] [--low]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { THREE, Person, loadAsset, peopleDir } from './node-rig.mjs';
import { recolorSkinLinear, realHairWeight } from '../material.js';

function decode(file) {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
  const data = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });
  return { w, h, data };
}
const texCache = new Map();
/** { map, mask } raw RGBA of a person's colour atlas (c2 2048x1024 or c1 1024x512) and recolour mask. */
export function loadTextures(id, tier = 'c2') {
  const k = id + tier;
  if (!texCache.has(k)) texCache.set(k, { map: decode(fileURLToPath(new URL(`${id}.${tier}.webp`, peopleDir))), mask: decode(fileURLToPath(new URL(`${id}.m.webp`, peopleDir))) });
  return texCache.get(k);
}
const s2l = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; s2l[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
const l2s = (c) => { c = Math.min(1, Math.max(0, c)); return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255); };
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3();

/**
 * Draw people and plain meshes into an RGB buffer.
 * @param people [{ person, tex }]  tex from loadTextures
 * @param camera THREE.PerspectiveCamera (aspect set)
 */
export function render({ people, camera, width, height, sky = [0.61, 0.76, 0.9], ground = true, sun = new THREE.Vector3(-0.45, 0.8, 0.4) }) {
  const SS = 2, W = width * SS, H = height * SS;
  const col = new Float32Array(W * H * 3), zb = new Float32Array(W * H).fill(Infinity);
  for (let i = 0; i < W * H; i++) { col[i * 3] = sky[0]; col[i * 3 + 1] = sky[1]; col[i * 3 + 2] = sky[2]; }
  camera.updateMatrixWorld(true); camera.updateProjectionMatrix();
  const VP = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const L = sun.clone().normalize();
  const proj = (p, o) => { // world -> screen x, y, 1/w, depth
    const e = VP.elements, x = p.x, y = p.y, z = p.z;
    const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
    if (cw < 0.05) return false;
    o[0] = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / cw * 0.5 + 0.5) * W;
    o[1] = (1 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / cw * 0.5 + 0.5)) * H;
    o[2] = 1 / cw; o[3] = cw;
    return true;
  };
  const lit = (nx, ny, nz) => { // hemisphere + sun, two-sided
    const d = Math.abs(nx * L.x + ny * L.y + nz * L.z);
    return 0.42 + 0.14 * ny + 0.62 * d;
  };
  // --- the ground: a plane at y = 0 with a mark every half metre (drawn first, feet draw over it) ---
  if (ground) {
    const cp = camera.position, inv = new THREE.Matrix4().copy(VP).invert(), far = new THREE.Vector3();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      far.set((x + 0.5) / W * 2 - 1, 1 - (y + 0.5) / H * 2, 1).applyMatrix4(inv).sub(cp);
      if (far.y >= -1e-6) continue;
      const t = -cp.y / far.y, gx = cp.x + far.x * t, gz = cp.z + far.z * t;
      const d = Math.hypot(far.x, far.y, far.z) * t;
      if (d > 60) continue;
      const fx = Math.abs(gx * 2 - Math.round(gx * 2)) / 2, fz = Math.abs(gz * 2 - Math.round(gz * 2)) / 2; // metres to the nearest half-metre line
      const lw = 0.004 + d * 0.0012;
      const whole = (Math.abs(gx - Math.round(gx)) < lw && fx < lw) || (Math.abs(gz - Math.round(gz)) < lw && fz < lw);
      const g = fx < lw || fz < lw ? (whole ? 0.2 : 0.3) : 0.36;
      const fade = Math.min(1, d / 60), i = (y * W + x) * 3;
      col[i] = g * 0.95 * (1 - fade) + sky[0] * fade; col[i + 1] = g * (1 - fade) + sky[1] * fade; col[i + 2] = g * 0.9 * (1 - fade) + sky[2] * fade;
      zb[y * W + x] = d + 1e3; // behind everything, but there
    }
  }
  const a = [0, 0, 0, 0], b = [0, 0, 0, 0], c = [0, 0, 0, 0];
  // one triangle; shade(u, v, w0, w1, w2) -> [r, g, b] linear or null (cut out)
  function tri(pa, pb, pc, shade) {
    if (!proj(pa, a) || !proj(pb, b) || !proj(pc, c)) return;
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), maxX = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), maxY = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(den) < 1e-9) return;
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / den;
      const w1 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const iw = w0 * a[2] + w1 * b[2] + w2 * c[2], depth = 1 / iw;
      const k = y * W + x;
      if (depth >= zb[k]) continue;
      const rgb = shade(w0 * a[2] / iw, w1 * b[2] / iw, w2 * c[2] / iw);
      if (!rgb) continue;
      zb[k] = depth; col[k * 3] = rgb[0]; col[k * 3 + 1] = rgb[1]; col[k * 3 + 2] = rgb[2];
    }
  }
  const out3 = [0, 0, 0];
  for (const { person, tex } of people) {
    person.object.updateMatrixWorld(true);
    // --- the body: the visible skinned mesh, skinned here ---
    const mesh = person.lod0?.visible ? person.lod0 : person.lod1 || person.lod0;
    mesh.skeleton.update();
    const g = mesh.geometry, pos = g.getAttribute('position'), uv = g.getAttribute('uv'), idx = g.index;
    const n = pos.count, P = new Float32Array(n * 3), N = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      _v.fromBufferAttribute(pos, i); mesh.applyBoneTransform(i, _v); _v.applyMatrix4(mesh.matrixWorld);
      P[i * 3] = _v.x; P[i * 3 + 1] = _v.y; P[i * 3 + 2] = _v.z;
    }
    const tc = idx ? idx.count / 3 : n / 3, at = (t, j) => (idx ? idx.getX(t * 3 + j) : t * 3 + j);
    for (let t = 0; t < tc; t++) {
      const i0 = at(t, 0) * 3, i1 = at(t, 1) * 3, i2 = at(t, 2) * 3;
      _e1.set(P[i1] - P[i0], P[i1 + 1] - P[i0 + 1], P[i1 + 2] - P[i0 + 2]); _e2.set(P[i2] - P[i0], P[i2 + 1] - P[i0 + 1], P[i2 + 2] - P[i0 + 2]);
      _n.crossVectors(_e1, _e2);
      for (const i of [i0, i1, i2]) { N[i] += _n.x; N[i + 1] += _n.y; N[i + 2] += _n.z; }
    }
    const U = person.material.userData.recolor, map = tex.map, mask = tex.mask;
    const skOut = [0, 0, 0];
    const clip = person.material.userData.hatClip || null; // { inv: Matrix4 world -> hat space, test(x, y, z) } set by hats.js
    const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), wp = new THREE.Vector3();
    for (let t = 0; t < tc; t++) {
      const j0 = at(t, 0), j1 = at(t, 1), j2 = at(t, 2);
      pa.set(P[j0 * 3], P[j0 * 3 + 1], P[j0 * 3 + 2]); pb.set(P[j1 * 3], P[j1 * 3 + 1], P[j1 * 3 + 2]); pc.set(P[j2 * 3], P[j2 * 3 + 1], P[j2 * 3 + 2]);
      const u0 = uv.getX(j0), v0 = uv.getY(j0), u1 = uv.getX(j1), v1 = uv.getY(j1), u2 = uv.getX(j2), v2 = uv.getY(j2);
      tri(pa, pb, pc, (w0, w1, w2) => {
        const u = w0 * u0 + w1 * u1 + w2 * u2, v = w0 * v0 + w1 * v1 + w2 * v2;
        let x = Math.min(map.w - 1, Math.max(0, Math.floor(u * map.w))), y = Math.min(map.h - 1, Math.max(0, Math.floor(v * map.h)));
        let i = (y * map.w + x) * 4;
        if (map.data[i + 3] < 115) return null; // the material's alpha cut (0.45)
        let r = s2l[map.data[i]], gg = s2l[map.data[i + 1]], bb = s2l[map.data[i + 2]];
        x = Math.min(mask.w - 1, Math.max(0, Math.floor(u * mask.w))); y = Math.min(mask.h - 1, Math.max(0, Math.floor(v * mask.h)));
        i = (y * mask.w + x) * 4;
        const mr = mask.data[i] / 255, mg = mask.data[i + 1] / 255, mb = mask.data[i + 2] / 255, ma = mask.data[i + 3] / 255;
        const hairW = realHairWeight(mr, mg);
        if (clip && hairW > 0.5) { // hair inside the hat is not drawn (the game's shader does the same)
          wp.set(0, 0, 0).addScaledVector(pa, w0).addScaledVector(pb, w1).addScaledVector(pc, w2).applyMatrix4(clip.inv);
          if (clip.test(wp.x, wp.y, wp.z, u, v)) return null;
        }
        const l = 0.2126 * r + 0.7152 * gg + 0.0722 * bb;
        const mix = (k, tr, tg, tb) => { r += (tr - r) * k; gg += (tg - gg) * k; bb += (tb - bb) * k; };
        const sw = mr * U.uSkinOn.value, hw = hairW * U.uHairOn.value, sumSH = sw + hw;
        if (sumSH > 0.001) {
          let sr = r, sg = gg, sb = bb;
          if (sw > 0.001) { recolorSkinLinear(r, gg, bb, U.uSkinBase.value, U.uSkinTarget.value, skOut); sr = skOut[0]; sg = skOut[1]; sb = skOut[2]; }
          let hr = r, hg = gg, hb = bb;
          if (hw > 0.001) { const f = Math.min(2.4, Math.max(0, l / U.uHairLum.value)); hr = U.uHair.value.x * f; hg = U.uHair.value.y * f; hb = U.uHair.value.z * f; }
          mix(Math.min(1, sumSH), (sr * sw + hr * hw) / sumSH, (sg * sw + hg * hw) / sumSH, (sb * sw + hb * hw) / sumSH);
        }
        if (hairW > 0.001) {
          const hl = 0.2126 * r + 0.7152 * gg + 0.0722 * bb;
          const sc = 0.62 + (1.32 - 0.62) * sm(0.015, 0.2, hl);
          mix(hairW, r * sc, gg * sc, bb * sc);
        }
        const tone = (uc, lum, k) => { const f = Math.min(2.4, Math.max(0, l / lum.value)); mix(k, uc.value.x * f, uc.value.y * f, uc.value.z * f); };
        if (U.uTopOn.value) tone(U.uTop, U.uTopLum, mb);
        if (U.uBotOn.value) tone(U.uBot, U.uBotLum, sm(0.7, 0.9, ma));
        if (U.uShoeOn.value) tone(U.uShoe, U.uShoeLum, 1 - sm(0.3, 0.42, ma));
        let nx = w0 * N[j0 * 3] + w1 * N[j1 * 3] + w2 * N[j2 * 3], ny = w0 * N[j0 * 3 + 1] + w1 * N[j1 * 3 + 1] + w2 * N[j2 * 3 + 1], nz = w0 * N[j0 * 3 + 2] + w1 * N[j1 * 3 + 2] + w2 * N[j2 * 3 + 2];
        const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        const s = lit(nx, ny, nz);
        out3[0] = r * s; out3[1] = gg * s; out3[2] = bb * s;
        return out3;
      });
    }
    // --- plain meshes that ride on the person: hat, backpack (their own colours), the contact shadow ---
    person.object.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh || !o.visible) return;
      for (let q = o.parent; q; q = q.parent) if (!q.visible) return;
      const og = o.geometry, op = og.getAttribute('position'), oi = og.index, on = og.getAttribute('normal');
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const groups = og.groups.length ? og.groups : [{ start: 0, count: oi ? oi.count : op.count, materialIndex: 0 }];
      const nm = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
      const shadow = o.name === 'contactShadow';
      for (const gr of groups) {
        const m = mats[gr.materialIndex] || mats[0];
        if (!m || m.visible === false) continue;
        const cr = m.color ? m.color.r : 0.5, cg = m.color ? m.color.g : 0.5, cb = m.color ? m.color.b : 0.5;
        const oc = m.vertexColors ? og.getAttribute('color') : null; // a tone per point (the backpack's darker parts)
        for (let k = gr.start; k < gr.start + gr.count; k += 3) {
          const j = [0, 1, 2].map((d) => (oi ? oi.getX(k + d) : k + d));
          pa.fromBufferAttribute(op, j[0]).applyMatrix4(o.matrixWorld); pb.fromBufferAttribute(op, j[1]).applyMatrix4(o.matrixWorld); pc.fromBufferAttribute(op, j[2]).applyMatrix4(o.matrixWorld);
          if (shadow) continue; // drawn below as a blend
          const ns = j.map((q) => (on ? new THREE.Vector3().fromBufferAttribute(on, q).applyMatrix3(nm).normalize() : new THREE.Vector3(0, 1, 0)));
          tri(pa, pb, pc, (w0, w1, w2) => {
            const s = lit(w0 * ns[0].x + w1 * ns[1].x + w2 * ns[2].x, w0 * ns[0].y + w1 * ns[1].y + w2 * ns[2].y, w0 * ns[0].z + w1 * ns[1].z + w2 * ns[2].z);
            const k = oc ? w0 * oc.getX(j[0]) + w1 * oc.getX(j[1]) + w2 * oc.getX(j[2]) : 1;
            out3[0] = cr * s * k; out3[1] = cg * s * k; out3[2] = cb * s * k; return out3;
          });
        }
      }
    });
  }
  // the contact shadows: a soft dark ellipse on the ground under each one (as the game's blob), where the ground shows
  for (const { person } of people) {
    const sh = person.shadow;
    if (!sh || !sh.visible) continue;
    sh.updateWorldMatrix(true, false);
    const inv = new THREE.Matrix4().copy(sh.matrixWorld).invert(), cp = camera.position, ivp = new THREE.Matrix4().copy(VP).invert(), far = new THREE.Vector3(), gp = new THREE.Vector3();
    const gy = sh.getWorldPosition(new THREE.Vector3()).y, op = sh.material.opacity ?? 0.75;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x;
      if (zb[k] < 1e3) continue; // something is in front
      far.set((x + 0.5) / W * 2 - 1, 1 - (y + 0.5) / H * 2, 1).applyMatrix4(ivp).sub(cp);
      if (far.y >= -1e-6) continue;
      const t = (gy - cp.y) / far.y;
      gp.copy(cp).addScaledVector(far, t).applyMatrix4(inv);
      const rr = Math.hypot(gp.x, gp.z) * 2; // the plane is 1 x 1: radius 0.5
      if (rr >= 1) continue;
      const al = (rr < 0.35 ? 0.85 + (0.55 - 0.85) * rr / 0.35 : rr < 0.7 ? 0.55 + (0.18 - 0.55) * (rr - 0.35) / 0.35 : 0.18 * (1 - (rr - 0.7) / 0.3)) * op;
      col[k * 3] *= 1 - al; col[k * 3 + 1] *= 1 - al; col[k * 3 + 2] *= 1 - al;
    }
  }
  // box-filter the supersampled picture down, to sRGB
  const out = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let r = 0, g = 0, bl = 0;
    for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) { const k = ((y * SS + dy) * W + x * SS + dx) * 3; r += col[k]; g += col[k + 1]; bl += col[k + 2]; }
    const o = (y * width + x) * 3; out[o] = l2s(r / 4); out[o + 1] = l2s(g / 4); out[o + 2] = l2s(bl / 4);
  }
  return out;
}

export function savePng(rgb, w, h, file) {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', '-', file], { input: Buffer.from(rgb) });
}

/** Camera presets around a person at (px, py, pz) facing `heading` (rotation.y; 0 = facing -z). */
export function viewCamera(view, px, pz, heading, aspect, py = 0) {
  const cam = new THREE.PerspectiveCamera(35, aspect, 0.1, 200);
  const f = new THREE.Vector3(-Math.sin(heading), 0, -Math.cos(heading)), r = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
  const at = (fw, rt, up, lookY, lf = 0) => { cam.position.set(px + f.x * fw + r.x * rt, py + up, pz + f.z * fw + r.z * rt); cam.lookAt(px + f.x * lf, py + lookY, pz + f.z * lf); };
  if (view === 'behind') at(-3.1, 1.6, 1.55, 0.95); // behind and to the side: the camera of Can's screenshot
  else if (view === 'front') at(3.0, 1.3, 1.35, 0.95);
  else if (view === 'face') at(1.15, 0.35, 1.72, 1.66);
  else if (view === 'head-side') at(0.1, 1.2, 1.72, 1.68);
  else if (view === 'head-back') at(-1.15, 0.4, 1.8, 1.66);
  else if (view === 'feet') at(0.9, 1.2, 0.75, 0.08);
  else if (view === 'hands') at(1.3, 0.9, 1.0, 0.85);
  else if (view === 'pack-back') at(-1.7, 0.45, 1.5, 1.2);
  else if (view === 'pack-side') at(-0.25, -1.75, 1.4, 1.2);
  else if (view === 'pack-front') at(1.7, 0.5, 1.5, 1.25);
  else at(-0.2, -3.9, 1.3, 0.9, -0.2); // side: from the person's left
  return cam;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2), out = argv[0];
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const id = opt('--id', 'm04'), scene = opt('--scene', 'idle'), view = opt('--view', 'behind');
  const [w, h] = opt('--size', '480x640').split('x').map(Number);
  const strip = Number(opt('--strip', '1')), stepS = Number(opt('--step', '0.1')), low = argv.includes('--low');
  // Can's look by default: Student, curly hair, cap
  const look = JSON.parse(opt('--look', '{"skin":9065520,"hair":1972245,"top":1987208,"bottom":8022096,"shoes":10369067,"hat":"cap"}'));
  const asset = await loadAsset(id, { full: !low });
  const tex = loadTextures(id, low ? 'c1' : 'c2');
  const { setHat, fitHats } = await import('../hats.js');
  const p = new Person(asset, { quality: low ? 'low' : 'high', castShadow: false, seed: (look.top ?? 0) % 97, look, backpack: 0x3b4452 });
  p.footLockAlways = true;
  p.update(0, { speed: 0, grounded: true }); fitHats(p); setHat(p, look.hat || 'none', look.top ?? 0x1e5288);
  const profile = (t) => scene === 'walk' ? { v: 3.6 } : scene === 'run' ? { v: 7.2 } : scene === 'stroll' ? { v: 1.3 }
    : scene === 'stop' ? { v: t < 2 ? 3.6 : 3.6 * Math.exp(-12 * (t - 2)) } : scene === 'turn' ? { v: 0, tr: t >= 2 && t < 3.05 ? 3 : 0 }
      : scene === 'sit' ? { v: 0, emote: t > 1 ? 'sit' : null } : { v: 0 };
  const t0 = Number(opt('--t', { idle: 5, walk: 3, run: 3, stroll: 3, stop: 1.85, turn: 1.9, sit: 4 }[scene] ?? 3));
  let t = 0, x = 0, heading = 0;
  const frames = [];
  for (let f = 0; f < strip; f++) {
    while (t + 1e-9 < t0 + f * stepS) {
      const { v = 0, tr = 0, emote = null } = profile(t);
      x += v / 60; heading += tr / 60;
      p.object.position.set(0, 0, -x); p.object.rotation.y = heading;
      p.update(1 / 60, { speed: v, grounded: true, turnRate: tr, emote });
      t += 1 / 60;
    }
    const cam = viewCamera(view, 0, -x, scene === 'turn' ? 0 : heading, w / h);
    frames.push(render({ people: [{ person: p, tex }], camera: cam, width: w, height: h }));
  }
  const all = new Uint8Array(w * strip * h * 3);
  frames.forEach((fr, f) => { for (let y = 0; y < h; y++) all.set(fr.subarray(y * w * 3, (y + 1) * w * 3), (y * w * strip + f * w) * 3); });
  savePng(all, w * strip, h, out);
  console.log('soft-render', out, `${id} ${scene} ${view}${strip > 1 ? ` strip ${strip} x ${stepS} s` : ''} (CPU preview, not the game's shader)`);
}
