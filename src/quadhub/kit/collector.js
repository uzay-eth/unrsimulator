// Shared geometry collector, palette, sign atlas, night-light baking, and ground light pools for Quad market scenery.
import * as THREE from 'three';

export const DEG = Math.PI / 180;

export const PALETTE = Object.freeze({
  wood: 0x7a5636,
  woodDark: 0x4f3724,
  woodLight: 0xa27a50,
  snow: 0xf2f6fb,
  snowShade: 0xd5dfec,
  iron: 0x23262c,
  pine: 0x1d4d33,
  pineLight: 0x2c6a45,
  cream: 0xf3ead6,
  gold: 0xd9a441,
  red: 0xa8242c,
  green: 0x1f5c3a,
  navy: 0x1e3a5f,
  blue: 0x0f4c8a,
  silver: 0xc9ced6,
  plum: 0x4a2a6a,
  teal: 0x2a7a78,
  warm: Object.freeze([0xffc66a, 0xffe2a6, 0xffb14d]),
  multi: Object.freeze([0xff4a3d, 0x45d96b, 0xffc640, 0x4aa3ff, 0xfff1d6]),
});

// Canopy and accent colours per stall id / kind, keeping the prototype palette.
export const STALL_STYLE = Object.freeze({
  market: Object.freeze({ canopy: PALETTE.green, accent: PALETTE.cream }),
  cocoa: Object.freeze({ canopy: PALETTE.red, accent: PALETTE.cream }),
  'faculty-west': Object.freeze({ canopy: PALETTE.navy, accent: 0x2d82e6 }),
  'faculty-south': Object.freeze({ canopy: PALETTE.navy, accent: PALETTE.gold }),
  faculty: Object.freeze({ canopy: PALETTE.navy, accent: 0x2d82e6 }),
  advising: Object.freeze({ canopy: PALETTE.blue, accent: PALETTE.silver }),
  outfits: Object.freeze({ canopy: PALETTE.gold, accent: PALETTE.red }),
  fortunes: Object.freeze({ canopy: PALETTE.plum, accent: PALETTE.gold }),
  tent: Object.freeze({ canopy: PALETTE.plum, accent: PALETTE.gold }),
  brooms: Object.freeze({ canopy: PALETTE.teal, accent: PALETTE.gold }),
});

export function stallStyle(stall) {
  return STALL_STYLE[stall.id] || STALL_STYLE[stall.kind] || STALL_STYLE.market;
}

/** Deterministic random stream so scenery looks identical across runs. */
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const ONE = new THREE.Vector3(1, 1, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

export class Collector {
  constructor(frame, heightAt, { quality = 'high', winter = true } = {}) {
    this.frame = frame;
    this.heightAt = heightAt;
    this.quality = quality;
    this.low = quality === 'low';
    this.winter = !!winter;

    this.matte = [];
    this.glow = [];
    this.signPos = [];
    this.signUv = [];
    this.signNrm = [];
    this.lamps = [];
    this.pools = [];
    this.colliders = [];
    this.signs = new Map();

    this.M = new THREE.Matrix4();
    this._c = new THREE.Color();
    this._c2 = new THREE.Color();
    this._v = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this.rotY = 0;
    this.ox = 0;
    this.oy = 0;
    this.oz = 0;
  }

  /** World x, y, z of a point in the Quad's local frame. */
  world(lx, lz) {
    const [x, z] = this.frame.toWorld(lx, lz);
    return [x, this.heightAt(x, z), z];
  }

  /** Position the piece cursor at (lx, lz), facing faceDeg (0 = south, 90 = west, 180 = north, 270 = east). */
  at(lx, lz, faceDeg = 0, lift = 0) {
    const [x, y, z] = this.world(lx, lz);
    this.rotY = this.frame.rotY - faceDeg * DEG;
    this.ox = x;
    this.oy = y + lift;
    this.oz = z;
    this._e.set(0, this.rotY, 0);
    this._q.setFromEuler(this._e);
    this.M.compose(this._v.set(x, y + lift, z), this._q, ONE);
    return this;
  }

  /** Transform a piece-local point into world space. */
  toWorld(x, y, z) {
    return new THREE.Vector3(x, y, z).applyMatrix4(this.M);
  }

  _push(bucket, geo, hex, o = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.deleteAttribute('uv');
    if (o.rx) g.rotateX(o.rx);
    if (o.rz) g.rotateZ(o.rz);
    if (o.ry) g.rotateY(o.ry);
    g.translate(o.x || 0, o.y || 0, o.z || 0);
    if (!o.world) g.applyMatrix4(this.M);
    if (!o.keepNormals) g.computeVertexNormals();
    const n = g.getAttribute('position').count;
    if (!g.getAttribute('color')) {
      const col = new Float32Array(n * 3);
      this._c.setHex(hex);
      for (let i = 0; i < n; i++) {
        col[i * 3] = this._c.r;
        col[i * 3 + 1] = this._c.g;
        col[i * 3 + 2] = this._c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    if (bucket === 'glow') {
      const ph = new Float32Array(n);
      ph.fill(o.phase ?? 0);
      g.setAttribute('aHubPhase', new THREE.BufferAttribute(ph, 1));
    }
    this[bucket].push(g);
  }

  box(w, h, d, x, y, z, hex, o = {}) {
    this._push(o.glow ? 'glow' : 'matte', new THREE.BoxGeometry(w, h, d), hex, { ...o, x, y, z });
  }

  cyl(rt, rb, h, x, y, z, hex, o = {}) {
    this._push(
      o.glow ? 'glow' : 'matte',
      new THREE.CylinderGeometry(rt, rb, h, o.seg || 8, 1, !!o.open),
      hex,
      { ...o, x, y, z },
    );
  }

  cone(r, h, x, y, z, hex, o = {}) {
    this._push(o.glow ? 'glow' : 'matte', new THREE.ConeGeometry(r, h, o.seg || 8), hex, { ...o, x, y, z });
  }

  ball(r, x, y, z, hex, o = {}) {
    const g = o.round
      ? new THREE.IcosahedronGeometry(r, 1)
      : o.medium
        ? new THREE.IcosahedronGeometry(r, 0)
        : new THREE.OctahedronGeometry(r, 0);
    if (o.sx || o.sy || o.sz) g.scale(o.sx || 1, o.sy || 1, o.sz || 1);
    this._push(o.glow ? 'glow' : 'matte', g, hex, { ...o, x, y, z });
  }

  /** Soft horizontal disc in the matte mesh (used under standing places). */
  groundDisc(lx, lz, radius, lift, innerHex, outerHex, { fixedY = null, seg = 12 } = {}) {
    const [cx, cz] = this.frame.toWorld(lx, lz);
    const cy = (fixedY !== null ? fixedY : this.heightAt(cx, cz)) + lift;
    const pos = [];
    const nrm = [];
    const col = [];
    this._c.setHex(innerHex);
    this._c2.setHex(outerHex);
    const rim = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const [rx, rz] = this.frame.toWorld(lx + Math.cos(a) * radius, lz + Math.sin(a) * radius);
      const ry = (fixedY !== null ? fixedY : this.heightAt(rx, rz)) + lift;
      rim.push([rx, ry, rz]);
    }
    for (let i = 0; i < seg; i++) {
      const a = rim[(i + 1) % seg];
      const b = rim[i];
      pos.push(cx, cy, cz, a[0], a[1], a[2], b[0], b[1], b[2]);
      nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      col.push(
        this._c.r, this._c.g, this._c.b,
        this._c2.r, this._c2.g, this._c2.b,
        this._c2.r, this._c2.g, this._c2.b,
      );
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.matte.push(g);
  }

  /** Register a baked night-light source at a piece-local point, and an optional ground light pool. */
  lamp(x, y, z, radius = 3.6, power = 1, pool = true) {
    const p = this.toWorld(x, y, z);
    this.lamps.push({ x: p.x, y: p.y, z: p.z, r: radius, k: power });
    if (pool) {
      const [lx, lz] = this.frame.toLocal(p.x, p.z);
      this.pools.push({ x: p.x, z: p.z, lx, lz, r: radius * 0.92, k: power });
    }
  }

  /**
   * A framed sign board whose lettering comes from the shared sign atlas.
   * By default, letters appear on the +z side (the facing side after o.ry); pass doubleSided: true for both faces.
   */
  sign(text, w, h, x, y, z, bg, o = {}) {
    const fg = o.fg ?? PALETTE.cream;
    const key = `${text}|${bg}|${fg}`;
    if (!this.signs.has(key)) this.signs.set(key, { key, text, bg, fg, i: this.signs.size });
    if (!o.noFrame) {
      this.box(w + 0.1, h + 0.1, 0.06, x, y, z, PALETTE.woodDark, { ry: o.ry || 0 });
    }
    const sides = o.doubleSided ? [1, -1] : [1];
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const side of sides) {
      const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([px, py]) => {
        const v = new THREE.Vector3(px * side, py, 0.034 * side);
        if (o.ry) v.applyAxisAngle(Y_AXIS, o.ry);
        return v.add(new THREE.Vector3(x, y, z)).applyMatrix4(this.M);
      });
      const nrm = new THREE.Vector3(0, 0, side);
      if (o.ry) nrm.applyAxisAngle(Y_AXIS, o.ry);
      nrm.transformDirection(this.M);
      for (const k of [0, 1, 2, 0, 2, 3]) {
        this.signPos.push(pts[k].x, pts[k].y, pts[k].z);
        this.signNrm.push(nrm.x, nrm.y, nrm.z);
        this.signUv.push(key, uv[k][0], uv[k][1]);
      }
    }
  }

  collide(col) {
    this.colliders.push(col);
  }
}

/**
 * Build the shared sign atlas texture and UV rectangles.
 * Degrades cleanly to tex = null when document / 2D canvas is unavailable (e.g. Node tests).
 */
export function makeSignAtlas(signs) {
  const list = [...signs.values()];
  const cols = 2;
  const cw = 512;
  const ch = 112;
  const rows = Math.max(1, Math.ceil(list.length / cols));
  const width = cols * cw;
  const height = rows * ch;
  const rect = new Map();

  const canvas = typeof document !== 'undefined' && typeof document.createElement === 'function'
    ? document.createElement('canvas')
    : null;
  if (canvas) {
    canvas.width = width;
    canvas.height = height;
  }
  const g = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  const hex = (h) => `#${(h >>> 0).toString(16).padStart(6, '0')}`;

  list.forEach((s, i) => {
    const x = (i % cols) * cw;
    const y = Math.floor(i / cols) * ch;
    if (g) {
      g.fillStyle = hex(s.bg);
      g.fillRect(x, y, cw, ch);
      g.strokeStyle = hex(PALETTE.gold);
      g.lineWidth = 5;
      g.strokeRect(x + 7, y + 7, cw - 14, ch - 14);
      g.fillStyle = hex(s.fg);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      let px = 64;
      g.font = `700 ${px}px Georgia, "Times New Roman", serif`;
      while (g.measureText(s.text).width > cw - 52 && px > 22) {
        px -= 3;
        g.font = `700 ${px}px Georgia, "Times New Roman", serif`;
      }
      g.fillText(s.text, x + cw / 2, y + ch / 2 + 3, cw - 40); // a longer text than any today is squeezed, never spilled
    }
    rect.set(s.key, [x / width, 1 - (y + ch) / height, cw / width, ch / height]);
  });

  if (!g) return { tex: null, rect };
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, rect };
}

/** Bake night-time warm lamp illumination into each vertex of the matte geometry. */
export function bakeNightLight(geo, lamps) {
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const n = pos.count;
  const lit = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    const nz = nrm.getZ(i);
    let sum = 0;
    for (let j = 0; j < lamps.length; j++) {
      const L = lamps[j];
      const dx = L.x - x;
      const dy = L.y - y;
      const dz = L.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > L.r * L.r * 6.25) continue;
      const d = Math.sqrt(d2) || 1e-3;
      const facing = 0.3 + 0.7 * Math.max(0, (dx * nx + dy * ny + dz * nz) / d);
      const f = 1 / (1 + d2 / (L.r * L.r * 0.22));
      sum += L.k * f * facing;
    }
    lit[i] = Math.min(1.25, sum);
  }
  geo.setAttribute('aHubLit', new THREE.BufferAttribute(lit, 1));
}

/**
 * Build one merged sheet of additive ground light pools.
 * Vertices are clamped to stay south of northEdge and inside the lawn bounds, fading smoothly to zero at any clip edge.
 */
export function poolGeometry(pools, frame, heightAt, northEdge, { low = false } = {}) {
  const pos = [];
  const col = [];
  const SEG = low ? 8 : 10;
  const tint = new THREE.Color(0xffb866);
  const clipNorth = northEdge + 0.01;
  const maxLx = Math.max(1, (frame.hw || 20) - 0.15);
  const maxLz = Math.max(clipNorth + 1, (frame.hd || 72) - 0.15);

  const sample = (lx, lz, baseK) => {
    let fade = 1;
    let clx = lx;
    let clz = lz;
    if (clz <= clipNorth) {
      clz = clipNorth;
      fade = 0;
    } else if (clz < clipNorth + 0.29) {
      fade = Math.min(fade, (clz - clipNorth) / 0.29);
    }
    if (clz >= maxLz) {
      clz = maxLz;
      fade = 0;
    }
    if (clx <= -maxLx) {
      clx = -maxLx;
      fade = 0;
    } else if (clx >= maxLx) {
      clx = maxLx;
      fade = 0;
    }
    const [wx, wz] = frame.toWorld(clx, clz);
    return { pt: [wx, heightAt(wx, wz) + 0.06, wz], k: baseK * fade };
  };

  const tri = (a, b, d) => {
    pos.push(...a.pt, ...b.pt, ...d.pt);
    for (const v of [a, b, d]) col.push(tint.r * v.k, tint.g * v.k, tint.b * v.k);
  };

  for (const p of pools) {
    const k = 0.5 * p.k;
    const mid = p.r * 0.5;
    const center = sample(p.lx, p.lz, k);
    const ring = (r, rk) => Array.from({ length: SEG }, (_, i) => {
      const a = (i / SEG) * Math.PI * 2;
      return sample(p.lx + Math.cos(a) * r, p.lz + Math.sin(a) * r, rk);
    });
    const r1 = ring(mid, k * 0.5);
    const r2 = ring(p.r, 0);
    for (let i = 0; i < SEG; i++) {
      const j = (i + 1) % SEG;
      tri(center, r1[j], r1[i]);
      tri(r1[i], r1[j], r2[j]);
      tri(r1[i], r2[j], r2[i]);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
