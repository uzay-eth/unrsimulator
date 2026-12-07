import * as THREE from 'three';

/**
 * Local-only procedural PBR preview material provider for sandbox.html visual inspection
 * before T1's real photographed WebP maps are merged on real/integration.
 * Mirrors T1's exact 1.0 UV = 1.0 meter contract and tileMeters!
 * NEVER shipped in production builds (only imported by sandbox.js).
 */

function makeCanvas(w, h, fn) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  fn(g, w, h);
  return c;
}

function makeNormalFromHeight(heightCanvas, strength = 2.0) {
  const w = heightCanvas.width, h = heightCanvas.height;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const ctx = out.getContext('2d');
  const img = ctx.createImageData(w, h);
  const dst = img.data;
  const at = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx, ny = dy, nz = 1.0;
      const l = Math.hypot(nx, ny, nz) || 1;
      const i = (y * w + x) * 4;
      dst[i] = Math.round((nx / l * 0.5 + 0.5) * 255);
      dst[i + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
      dst[i + 2] = Math.round((nz / l * 0.5 + 0.5) * 255);
      dst[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

function toTex(canvas, repeatMeters, srgb = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1 / repeatMeters, 1 / repeatMeters);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function makeBrickMat(baseRGB, mortarRGB, tileMeters = 2.0, roughness = 0.86) {
  const rows = 24, cols = 8;
  const colorC = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = mortarRGB;
    g.fillRect(0, 0, w, h);
    const rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const seed = Math.sin(r * 127.1 + c * 311.7) * 43758.5453;
        const v = (seed - Math.floor(seed)) - 0.5;
        const cr = Math.min(255, Math.max(0, Math.round(baseRGB[0] + v * 34)));
        const cg = Math.min(255, Math.max(0, Math.round(baseRGB[1] + v * 22)));
        const cb = Math.min(255, Math.max(0, Math.round(baseRGB[2] + v * 18)));
        g.fillStyle = `rgb(${cr},${cg},${cb})`;
        g.fillRect(c * cw + off + 2, r * rh + 2, cw - 4, rh - 3.5);
      }
    }
  });
  const heightC = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = '#303030';
    g.fillRect(0, 0, w, h);
    const rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const seed = Math.sin(r * 73.1 + c * 191.7) * 43758.5453;
        const v = 185 + Math.round((seed - Math.floor(seed)) * 55);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(c * cw + off + 2.5, r * rh + 2.5, cw - 5, rh - 4.5);
      }
    }
  });
  return new THREE.MeshStandardMaterial({
    map: toTex(colorC, tileMeters, true),
    normalMap: toTex(makeNormalFromHeight(heightC, 2.4), tileMeters, false),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness,
    metalness: 0.02,
  });
}

function makeShingleMat(baseRGB, tileMeters = 2.0, rows = 14, cols = 10) {
  const colorC = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = '#3d332a';
    g.fillRect(0, 0, w, h);
    const rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const s = Math.sin(r * 97.3 + c * 213.7) * 43758.5453;
        const v = (s - Math.floor(s)) - 0.5;
        const cr = Math.min(255, Math.max(0, Math.round(baseRGB[0] + v * 32)));
        const cg = Math.min(255, Math.max(0, Math.round(baseRGB[1] + v * 28)));
        const cb = Math.min(255, Math.max(0, Math.round(baseRGB[2] + v * 24)));
        const grad = g.createLinearGradient(0, r * rh, 0, (r + 1) * rh);
        grad.addColorStop(0, `rgb(${Math.round(cr * 0.85)},${Math.round(cg * 0.85)},${Math.round(cb * 0.85)})`);
        grad.addColorStop(1, `rgb(${cr},${cg},${cb})`);
        g.fillStyle = grad;
        g.fillRect(c * cw + off + 1.5, r * rh + 1, cw - 3, rh - 2.5);
      }
    }
  });
  const heightC = makeCanvas(512, 512, (g, w, h) => {
    const rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const grad = g.createLinearGradient(0, r * rh, 0, (r + 1) * rh);
        grad.addColorStop(0, '#505050');
        grad.addColorStop(0.92, '#d8d8d8');
        grad.addColorStop(1, '#202020');
        g.fillStyle = grad;
        g.fillRect(c * cw + off + 1.5, r * rh, cw - 3, rh);
      }
    }
  });
  return new THREE.MeshStandardMaterial({
    map: toTex(colorC, tileMeters, true),
    normalMap: toTex(makeNormalFromHeight(heightC, 2.2), tileMeters, false),
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.88,
    metalness: 0.02,
  });
}

function makeAshlarMat(baseRGB, tileMeters = 2.0, rows = 6, cols = 4, roughness = 0.82) {
  const colorC = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = `rgb(${Math.round(baseRGB[0] * 0.72)},${Math.round(baseRGB[1] * 0.72)},${Math.round(baseRGB[2] * 0.72)})`;
    g.fillRect(0, 0, w, h);
    const rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const s = Math.sin(r * 53.7 + c * 149.1) * 43758.5453;
        const v = (s - Math.floor(s)) - 0.5;
        const cr = Math.min(255, Math.max(0, Math.round(baseRGB[0] + v * 16)));
        const cg = Math.min(255, Math.max(0, Math.round(baseRGB[1] + v * 15)));
        const cb = Math.min(255, Math.max(0, Math.round(baseRGB[2] + v * 14)));
        g.fillStyle = `rgb(${cr},${cg},${cb})`;
        g.fillRect(c * cw + off + 2, r * rh + 2, cw - 4, rh - 4);
      }
    }
  });
  const heightC = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = '#404040';
    g.fillRect(0, 0, w, h);
    const rh = h / rows, cw = w / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        g.fillStyle = '#d0d0d0';
        g.fillRect(c * cw + off + 2.5, r * rh + 2.5, cw - 5, rh - 5);
      }
    }
  });
  return new THREE.MeshStandardMaterial({
    map: toTex(colorC, tileMeters, true),
    normalMap: toTex(makeNormalFromHeight(heightC, 1.5), tileMeters, false),
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughness,
    metalness: 0.02,
  });
}

function makeStandingSeamMat(baseRGB, tileMeters = 2.0, roughness = 0.48, metalness = 0.36) {
  const cols = 8;
  const colorC = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = `rgb(${baseRGB[0]},${baseRGB[1]},${baseRGB[2]})`;
    g.fillRect(0, 0, w, h);
    const cw = w / cols;
    for (let c = 0; c < cols; c++) {
      const s = Math.sin(c * 41.3) * 43758.5453;
      const v = (s - Math.floor(s)) - 0.5;
      g.fillStyle = `rgb(${Math.round(baseRGB[0] + v * 16)},${Math.round(baseRGB[1] + v * 16)},${Math.round(baseRGB[2] + v * 14)})`;
      g.fillRect(c * cw + 3, 0, cw - 6, h);
      g.fillStyle = `rgb(${Math.round(baseRGB[0] * 0.72)},${Math.round(baseRGB[1] * 0.72)},${Math.round(baseRGB[2] * 0.72)})`;
      g.fillRect(c * cw, 0, 4, h);
    }
  });
  const heightC = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = '#808080';
    g.fillRect(0, 0, w, h);
    const cw = w / cols;
    for (let c = 0; c < cols; c++) {
      g.fillStyle = '#f0f0f0';
      g.fillRect(c * cw, 0, 5, h);
    }
  });
  return new THREE.MeshStandardMaterial({
    map: toTex(colorC, tileMeters, true),
    normalMap: toTex(makeNormalFromHeight(heightC, 2.5), tileMeters, false),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness,
    metalness,
  });
}

export function createSandboxMaterialRegistry() {
  const map = new Map();
  map.set('brick_red',          makeBrickMat([164, 92, 74], '#cfc4b2', 2.0, 0.88));
  map.set('brick_historic',     makeBrickMat([126, 66, 52], '#b8ad9c', 2.0, 0.90));
  map.set('brick_buff',         makeBrickMat([192, 162, 122], '#d2c7b4', 2.0, 0.87));
  map.set('sandstone',          makeAshlarMat([214, 200, 174], 2.2, 5, 3, 0.82));
  map.set('granite',            makeAshlarMat([174, 172, 166], 2.5, 5, 4, 0.80));
  map.set('concrete',           makeAshlarMat([192, 188, 180], 3.0, 2, 2, 0.88));
  map.set('concrete_precast',   makeAshlarMat([202, 196, 184], 3.0, 3, 2, 0.82));
  map.set('board_concrete',     makeStandingSeamMat([184, 178, 168], 2.5, 0.88, 0.02));
  map.set('wood_painted',       new THREE.MeshStandardMaterial({ color: 0xe6decb, roughness: 0.68, metalness: 0.02 }));
  map.set('wood',               makeStandingSeamMat([124, 86, 56], 1.5, 0.82, 0.02));
  map.set('wood_door',          makeStandingSeamMat([112, 68, 36], 1.2, 0.52, 0.05));
  map.set('roof_shingle',       makeShingleMat([134, 114, 96], 2.0, 14, 10));
  map.set('slate',              makeShingleMat([82, 86, 92], 2.0, 12, 8));
  map.set('copper_patina',      makeStandingSeamMat([92, 148, 126], 2.0, 0.48, 0.34));
  map.set('roof_standing_seam', makeStandingSeamMat([98, 106, 114], 2.0, 0.44, 0.55));
  map.set('roof_membrane',      new THREE.MeshStandardMaterial({ color: 0x8a8984, roughness: 0.90, metalness: 0.02 }));
  map.set('metal_dark',         new THREE.MeshStandardMaterial({ color: 0x24282c, roughness: 0.42, metalness: 0.62 }));
  map.set('bronze_patina',      new THREE.MeshStandardMaterial({ color: 0x2b3632, roughness: 0.38, metalness: 0.68 }));
  map.set('glass',              new THREE.MeshPhysicalMaterial({ color: 0x263848, roughness: 0.10, metalness: 0.12, reflectivity: 0.85 }));
  map.set('glass_curtain',      new THREE.MeshPhysicalMaterial({ color: 0x2c4658, roughness: 0.10, metalness: 0.16, reflectivity: 0.88 }));
  map.set('glass_lit',          new THREE.MeshPhysicalMaterial({ color: 0x3b4852, roughness: 0.12, metalness: 0.08, emissive: 0x453520, emissiveIntensity: 0.12 }));
  map.set('sidewalk_concrete',  makeAshlarMat([204, 198, 188], 3.0, 2, 2, 0.90));
  map.set('brick_pavers',       makeBrickMat([148, 82, 64], '#a49482', 1.6, 0.88));
  map.set('gravel',             makeShingleMat([150, 146, 138], 1.5, 20, 20));
  map.set('stone_riprap',       makeAshlarMat([164, 160, 152], 2.0, 6, 5, 0.88));
  map.set('lawn',               new THREE.MeshStandardMaterial({ color: 0x5c8442, roughness: 0.95, metalness: 0.0 }));

  return {
    get(id) {
      return map.get(id) || map.get('concrete');
    },
    register(id, mat) {
      map.set(id, mat);
      return mat;
    },
  };
}
