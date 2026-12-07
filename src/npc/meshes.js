// Low-poly instanced crowd & wildlife meshes with vertex-shader limb animation.
// Budget: 9 InstancedMeshes for the entire crowd + wildlife (+1 optional talkable marker = 10 max <= 12).
// Every mesh faces -z (north) with ground contact at y = 0, matching src/avatar/index.js.

import * as THREE from 'three';
import { LOOK_OPTIONS } from '../avatar/index.js';
import { PALETTE } from '../atmosphere/palette.js';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _col = new THREE.Color();

// Skin & hair palettes shared with avatar customizer (uploaded as uniforms to shader)
const SKIN_COLORS = LOOK_OPTIONS.skin.slice(0, 6).map((h) => new THREE.Color(h));
const HAIR_COLORS = LOOK_OPTIONS.hair.slice(0, 7).map((h) => new THREE.Color(h));

// Part IDs encoded in aMeta.w:
//   0 = fixed vertex color (shoes, backpack, bike frame/tires, eyes, bills, markings)
//   1 = multiply by per-instance aTopCol (shirt/hoodie/jacket or bird body / squirrel fur)
//   2 = multiply by per-instance aBotCol (pants/shorts or bird head)
//   3 = multiply by skin palette uSkins[skinIdx]
//   4 = multiply by hair palette uHairs[hairIdx]
const PART_FIXED = 0;
const PART_TOP = 1;
const PART_BOT = 2;
const PART_SKIN = 3;
const PART_HAIR = 4;

// Limb IDs encoded in aMeta.x:
const LIMB_CORE = 0;
const LIMB_ARM_L = 1;
const LIMB_ARM_R = 2;
const LIMB_LEG_L = 3;
const LIMB_LEG_R = 4;
const LIMB_WHEEL = 5;
const LIMB_HEAD = 6;
const LIMB_TAIL = 7;

/** Lightweight merged BufferGeometry builder with per-vertex limb pivots and color channels. */
class CrowdGeoBuilder {
  constructor(animMode = 0) {
    this.animMode = animMode;
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.meta = [];
    this.idx = [];
    this.vCount = 0;
  }

  add(geo, hex, partId, limbId = LIMB_CORE, pivotY = 0, pivotZ = 0, matrix = null) {
    const pAttr = geo.getAttribute('position');
    if (!pAttr) { geo.dispose(); return this; }
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const nAttr = geo.getAttribute('normal');
    const nMat = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;

    _col.setHex(hex);
    const cr = _col.r, cg = _col.g, cb = _col.b;
    const base = this.vCount;
    const packedLimb = this.animMode * 16 + limbId;

    for (let i = 0; i < pAttr.count; i++) {
      _v.fromBufferAttribute(pAttr, i);
      _n.fromBufferAttribute(nAttr, i);
      if (matrix) {
        _v.applyMatrix4(matrix);
        _n.applyMatrix3(nMat).normalize();
      }
      // Subtle baked vertical/normal relief so low-poly forms read crisply even in shade
      const shade = 0.92 + 0.10 * (_n.y * 0.5 + 0.5);
      this.pos.push(_v.x, _v.y, _v.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      this.col.push(Math.min(1, cr * shade), Math.min(1, cg * shade), Math.min(1, cb * shade));
      this.meta.push(packedLimb, pivotY, pivotZ, partId);
    }

    const gIdx = geo.getIndex();
    if (gIdx) {
      for (let i = 0; i < gIdx.count; i++) this.idx.push(base + gIdx.getX(i));
    } else {
      for (let i = 0; i < pAttr.count; i++) this.idx.push(base + i);
    }
    this.vCount += pAttr.count;
    geo.dispose();
    return this;
  }

  addX(geo, hex, partId, pos, rot = null, scale = null, limbId = LIMB_CORE, py = 0, pz = 0) {
    _p.set(pos[0], pos[1], pos[2]);
    if (rot) _q.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
    else _q.identity();
    if (scale) _s.set(scale[0], scale[1], scale[2]);
    else _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    return this.add(geo, hex, partId, limbId, py, pz, _m);
  }

  box(w, h, d, hex, partId, pos, rot = null, limbId = LIMB_CORE, py = 0, pz = 0) {
    return this.addX(new THREE.BoxGeometry(w, h, d), hex, partId, pos, rot, null, limbId, py, pz);
  }

  cyl(rt, rb, h, segs, hex, partId, pos, rot = null, scale = null, limbId = LIMB_CORE, py = 0, pz = 0) {
    return this.addX(new THREE.CylinderGeometry(rt, rb, h, segs, 1), hex, partId, pos, rot, scale, limbId, py, pz);
  }

  sphere(r, sw, sh, hex, partId, pos, scale = null, limbId = LIMB_CORE, py = 0, pz = 0) {
    return this.addX(new THREE.SphereGeometry(r, sw, sh), hex, partId, pos, null, scale, limbId, py, pz);
  }

  capsule(r, len, segs, hex, partId, pos, rot = null, scale = null, limbId = LIMB_CORE, py = 0, pz = 0) {
    return this.addX(new THREE.CapsuleGeometry(r, len, 3, segs), hex, partId, pos, rot, scale, limbId, py, pz);
  }

  tube(a, b, rt, rb, segs, hex, partId, limbId = LIMB_CORE, py = 0, pz = 0) {
    _dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _dir.length();
    if (len < 1e-4) return this;
    _p.set((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5);
    _dir.divideScalar(len);
    if (_dir.y < -0.9999) _q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    else _q.setFromUnitVectors(_up, _dir);
    _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    return this.add(new THREE.CylinderGeometry(rt, rb, len, segs, 1), hex, partId, limbId, py, pz, _m);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMeta', new THREE.Float32BufferAttribute(this.meta, 4));
    g.setIndex(this.idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2.2);
    return g;
  }
}

/**
 * Create ONE shared MeshStandardMaterial for all 9 crowd & wildlife instanced meshes:
 * per-instance clothing/skin/hair coloring + procedural vertex-shader animation
 * (animation mode & limb id are packed in aMeta.x so WebGL compiles only 1 shader program!).
 */
function createCrowdMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.04,
  });
  mat.customProgramCacheKey = () => 'unr-npc-crowd-shared-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSkins = { value: SKIN_COLORS };
    shader.uniforms.uHairs = { value: HAIR_COLORS };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aMeta;
        attribute vec3 aTopCol;
        attribute vec3 aBotCol;
        attribute vec4 aAnim;
        uniform vec3 uSkins[6];
        uniform vec3 uHairs[7];
        `
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        float _partId = aMeta.w;
        if (_partId > 0.5 && _partId < 1.5) {
          vColor.xyz *= aTopCol;
        } else if (_partId >= 1.5 && _partId < 2.5) {
          vColor.xyz *= aBotCol;
        } else if (_partId >= 2.5 && _partId < 3.5) {
          int _si = clamp(int(aAnim.z + 0.5), 0, 5);
          vColor.xyz *= uSkins[_si];
        } else if (_partId >= 3.5 && _partId < 4.5) {
          int _hi = clamp(int(aAnim.w + 0.5), 0, 6);
          vColor.xyz *= uHairs[_hi];
        }
        `
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        float _mode = floor((aMeta.x + 0.25) / 16.0);
        float _limb = aMeta.x - _mode * 16.0;
        float _ph = aAnim.x;
        float _amp = aAnim.y;
        float _angX = 0.0;
        float _angY = 0.0;
        float _bobY = 0.0;
        if (_mode < 0.5) {
          // 0: Walk / jog / tour cycle
          float _s = sin(_ph);
          _bobY = (abs(_s) - 0.5) * 0.052 * min(_amp, 1.5);
          if (_limb > 0.5 && _limb < 1.5) _angX = -_s * 0.48 * _amp;
          else if (_limb >= 1.5 && _limb < 2.5) _angX = _s * 0.48 * _amp;
          else if (_limb >= 2.5 && _limb < 3.5) _angX = _s * 0.54 * _amp;
          else if (_limb >= 3.5 && _limb < 4.5) _angX = -_s * 0.54 * _amp;
          else if (_limb >= 5.5 && _limb < 6.5) _angY = _s * 0.06 * min(_amp, 1.0);
        } else if (_mode < 1.5) {
          // 1: Quad lawn sitter: gentle idle breathing & relaxed head glance
          _bobY = sin(_ph) * 0.008;
          if (_limb >= 5.5 && _limb < 6.5) _angY = sin(_ph * 0.65) * 0.18;
        } else if (_mode < 2.5) {
          // 2: Cyclist: spinning wheels + pedaling legs
          if (_limb >= 4.5 && _limb < 5.5) _angX = -_ph * 2.2;
          else if (_limb >= 2.5 && _limb < 3.5) _angX = sin(_ph * 1.4) * 0.34;
          else if (_limb >= 3.5 && _limb < 4.5) _angX = -sin(_ph * 1.4) * 0.34;
          else _bobY = sin(_ph * 2.8) * 0.012;
        } else if (_mode < 3.5) {
          // 3: Scooter rider: spinning wheels + slight cruise bob
          if (_limb >= 4.5 && _limb < 5.5) _angX = -_ph * 3.2;
          else _bobY = sin(_ph * 1.6) * 0.014;
        } else if (_mode < 4.5) {
          // 4: Duck: water float bob + head bob
          _bobY = sin(_ph) * 0.018 * _amp;
          if (_limb >= 5.5 && _limb < 6.5) _angX = sin(_ph * 0.8) * 0.14 * _amp;
        } else if (_mode < 5.5) {
          // 5: Canada Goose: stately head-neck bob + walking feet
          _bobY = abs(sin(_ph)) * 0.016 * _amp;
          if (_limb >= 5.5 && _limb < 6.5) _angX = sin(_ph) * 0.16 * _amp;
          else if (_limb >= 2.5 && _limb < 3.5) _angX = sin(_ph) * 0.38 * _amp;
          else if (_limb >= 3.5 && _limb < 4.5) _angX = -sin(_ph) * 0.38 * _amp;
        } else {
          // 6: Squirrel: lively hop arc + energetic bushy tail flick
          float _hop = max(0.0, sin(_ph));
          _bobY = _hop * 0.075 * _amp;
          if (_limb >= 6.5) _angX = sin(_ph * 1.35) * 0.32;
          else if (_amp > 0.4) _angX = cos(_ph) * 0.18 * _amp;
        }
        if (abs(_angX) > 0.0001) {
          float _ca = cos(_angX), _sa = sin(_angX);
          float _ny = objectNormal.y * _ca - objectNormal.z * _sa;
          float _nz = objectNormal.y * _sa + objectNormal.z * _ca;
          objectNormal.y = _ny;
          objectNormal.z = _nz;
        }
        if (abs(_angY) > 0.0001) {
          float _cy = cos(_angY), _sy = sin(_angY);
          float _nx = objectNormal.x * _cy + objectNormal.z * _sy;
          float _nz = -objectNormal.x * _sy + objectNormal.z * _cy;
          objectNormal.x = _nx;
          objectNormal.z = _nz;
        }
        `
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        if (abs(_angX) > 0.0001) {
          float _py = aMeta.y;
          float _pz = aMeta.z;
          float _dy = transformed.y - _py;
          float _dz = transformed.z - _pz;
          float _ca = cos(_angX), _sa = sin(_angX);
          transformed.y = _py + _dy * _ca - _dz * _sa;
          transformed.z = _pz + _dy * _sa + _dz * _ca;
        }
        if (abs(_angY) > 0.0001) {
          float _pz = aMeta.z;
          float _dz = transformed.z - _pz;
          float _cy = cos(_angY), _sy = sin(_angY);
          float _tx = transformed.x * _cy + _dz * _sy;
          float _tz = -transformed.x * _sy + _dz * _cy;
          transformed.x = _tx;
          transformed.z = _pz + _tz;
        }
        transformed.y += _bobY;
        `
      );
  };
  return mat;
}

// =============================================================================
// HUMAN GEOMETRY BUILDERS (stylized low-poly, matching src/avatar proportions)
// =============================================================================

function addHumanHead(b, variant, yBase = 1.44, zOff = 0, limb = LIMB_HEAD) {
  // Neck & sculpted ovoid head
  b.cyl(0.052, 0.060, 0.09, 7, 0xe2e2e2, PART_SKIN, [0, yBase + 0.02, zOff], null, null, limb, yBase, zOff);
  b.sphere(0.132, 9, 7, 0xffffff, PART_SKIN, [0, yBase + 0.155, zOff - 0.004], [0.95, 1.04, 0.98], limb, yBase, zOff);
  // Crisp friendly eyes facing -z
  b.sphere(0.015, 5, 4, 0x191d24, PART_FIXED, [-0.045, yBase + 0.165, zOff - 0.118], [0.85, 1.1, 0.6], limb, yBase, zOff);
  b.sphere(0.015, 5, 4, 0x191d24, PART_FIXED, [0.045, yBase + 0.165, zOff - 0.118], [0.85, 1.1, 0.6], limb, yBase, zOff);

  if (variant === 'A') {
    // Classic college cap + hair peek OR swept short hair
    b.sphere(0.138, 8, 6, 0xffffff, PART_HAIR, [0, yBase + 0.18, zOff + 0.014], [1.0, 0.98, 1.02], limb, yBase, zOff);
    b.capsule(0.035, 0.08, 6, 0xffffff, PART_HAIR, [-0.01, yBase + 0.245, zOff - 0.085], [0.22, 0.15, Math.PI * 0.46], [0.9, 1.0, 0.75], limb, yBase, zOff);
  } else if (variant === 'B') {
    // Longer hair & ponytail flowing back
    b.sphere(0.140, 8, 6, 0xffffff, PART_HAIR, [0, yBase + 0.175, zOff + 0.015], [1.02, 1.0, 1.03], limb, yBase, zOff);
    b.capsule(0.044, 0.15, 6, 0xe8e8e8, PART_HAIR, [-0.105, yBase + 0.08, zOff + 0.025], [0.05, 0, -0.06], [0.85, 1.0, 1.1], limb, yBase, zOff);
    b.capsule(0.044, 0.15, 6, 0xe8e8e8, PART_HAIR, [0.105, yBase + 0.08, zOff + 0.025], [0.05, 0, 0.06], [0.85, 1.0, 1.1], limb, yBase, zOff);
    b.tube([0, yBase + 0.16, zOff + 0.135], [0, yBase + 0.01, zOff + 0.195], 0.026, 0.042, 6, 0xffffff, PART_HAIR, limb, yBase, zOff);
  } else {
    // Sporty cap (for joggers / athletic variant C)
    b.sphere(0.136, 8, 6, 0xffffff, PART_HAIR, [0, yBase + 0.145, zOff + 0.022], [0.99, 0.72, 0.96], limb, yBase, zOff);
    b.sphere(0.144, 9, 6, 0xd8d8d8, PART_TOP, [0, yBase + 0.22, zOff + 0.004], [1.02, 0.84, 1.04], limb, yBase, zOff);
    b.cyl(0.125, 0.132, 0.014, 8, 0xd0d0d0, PART_TOP, [0, yBase + 0.20, zOff - 0.102], [0.06, 0, 0], [1.0, 1.0, 1.05], limb, yBase, zOff);
  }
}

function buildWalkerGeo(variant) {
  const b = new CrowdGeoBuilder(0);
  // Hips / pelvis
  b.capsule(0.14, 0.11, 7, 0xffffff, PART_BOT, [0, 0.89, 0], [0, 0, Math.PI * 0.5], [0.88, 1.0, 0.78]);
  // Torso (hoodie / jacket / athletic tee)
  b.cyl(0.195, 0.165, 0.41, 8, 0xffffff, PART_TOP, [0, 1.17, 0], null, [1.0, 1.0, 0.67]);
  b.capsule(0.114, 0.21, 7, 0xffffff, PART_TOP, [0, 1.34, 0], [0, 0, Math.PI * 0.5], [0.84, 1.0, 0.90]);
  // Collar & hem contrast (baked darker shade multiplied by aTopCol!)
  b.cyl(0.172, 0.168, 0.045, 8, 0xcccccc, PART_TOP, [0, 0.975, 0], null, [1.02, 1.0, 0.70]);
  b.cyl(0.088, 0.105, 0.05, 7, 0xd4d4d4, PART_TOP, [0, 1.385, 0.005], null, [1.0, 1.0, 0.92]);

  if (variant === 'A') {
    // Campus backpack (+z back) + hood bump
    b.capsule(0.105, 0.16, 7, 0x3b4452, PART_FIXED, [0, 1.18, 0.175], null, [1.12, 1.0, 0.66]);
    b.box(0.18, 0.095, 0.048, 0x2b313c, PART_FIXED, [0, 1.11, 0.23]);
    b.box(0.19, 0.022, 0.032, PALETTE.unrSilver, PART_FIXED, [0, 1.165, 0.238]);
  } else if (variant === 'B') {
    // Slim messenger/daypack + open cardigan/scarf detail
    b.box(0.22, 0.27, 0.095, 0x5c4a3a, PART_FIXED, [0, 1.15, 0.155]);
    b.box(0.08, 0.36, 0.025, 0xebe6dc, PART_FIXED, [0, 1.17, -0.118]);
  }

  addHumanHead(b, variant, 1.44, 0, LIMB_HEAD);

  // Arms swinging from shoulder pivot y = 1.33
  const shY = 1.33;
  for (const side of [-1, 1]) {
    const sx = side * 0.22;
    const limb = side < 0 ? LIMB_ARM_L : LIMB_ARM_R;
    b.sphere(0.055, 6, 5, 0xffffff, PART_TOP, [sx, 1.33, 0], null, limb, shY, 0);
    if (variant === 'C') {
      // Short-sleeve sporty arm (upper sleeve top, bare forearm skin)
      b.cyl(0.054, 0.048, 0.20, 6, 0xffffff, PART_TOP, [sx, 1.24, 0], null, null, limb, shY, 0);
      b.cyl(0.045, 0.038, 0.27, 6, 0xffffff, PART_SKIN, [sx, 1.01, 0], null, null, limb, shY, 0);
    } else {
      b.cyl(0.054, 0.043, 0.44, 6, 0xffffff, PART_TOP, [sx, 1.11, 0], null, null, limb, shY, 0);
    }
    b.capsule(0.035, 0.038, 5, 0xffffff, PART_SKIN, [sx, 0.835, -0.005], null, [0.85, 1.0, 1.05], limb, shY, 0);
  }

  // Legs & sneakers swinging from hip pivot y = 0.87
  const hipY = 0.87;
  for (const side of [-1, 1]) {
    const lx = side * 0.102;
    const limb = side < 0 ? LIMB_LEG_L : LIMB_LEG_R;
    b.sphere(0.072, 6, 5, 0xffffff, PART_BOT, [lx, 0.86, 0], null, limb, hipY, 0);
    if (variant === 'C') {
      // Athletic shorts + calf
      b.cyl(0.073, 0.064, 0.34, 7, 0xffffff, PART_BOT, [lx, 0.70, 0], null, null, limb, hipY, 0);
      b.cyl(0.054, 0.044, 0.42, 7, 0xf2f2f2, PART_SKIN, [lx, 0.33, 0], null, null, limb, hipY, 0);
    } else {
      b.cyl(0.072, 0.055, 0.74, 7, 0xffffff, PART_BOT, [lx, 0.50, 0], null, null, limb, hipY, 0);
    }
    // Crisp sneakers resting at y = 0
    const shoeHex = variant === 'C' ? 0xebe8e0 : 0x2c323c;
    b.box(0.105, 0.056, 0.21, shoeHex, PART_FIXED, [lx, 0.055, -0.035], null, limb, hipY, 0);
    b.box(0.112, 0.026, 0.228, 0xf2eee4, PART_FIXED, [lx, 0.014, -0.04], null, limb, hipY, 0);
  }

  return b.build();
}

function buildSitterGeo() {
  const b = new CrowdGeoBuilder(1);
  // Seated comfortably on the Quad grass (hips at y = 0.14)
  b.capsule(0.15, 0.12, 7, 0xffffff, PART_BOT, [0, 0.14, 0.02], [0, 0, Math.PI * 0.5], [0.92, 0.85, 0.88]);
  // Crossed / tucked legs resting flat on the lawn in front (-z)
  for (const side of [-1, 1]) {
    b.tube([side * 0.11, 0.13, -0.02], [side * 0.25, 0.12, -0.32], 0.070, 0.058, 7, 0xffffff, PART_BOT);
    b.tube([side * 0.25, 0.12, -0.32], [-side * 0.06, 0.08, -0.44], 0.056, 0.048, 7, 0xeeeeee, PART_BOT);
    b.box(0.095, 0.06, 0.18, 0xebe8e0, PART_FIXED, [-side * 0.11, 0.055, -0.46], [0, side * 0.7, 0]);
  }
  // Slightly forward-leaning torso
  b.cyl(0.19, 0.165, 0.42, 8, 0xffffff, PART_TOP, [0, 0.44, 0.01], [0.12, 0, 0], [1.0, 1.0, 0.68]);
  b.capsule(0.11, 0.20, 7, 0xffffff, PART_TOP, [0, 0.62, -0.02], [0, 0, Math.PI * 0.5], [0.85, 1.0, 0.90]);
  // Head looking gently toward lap/friends
  addHumanHead(b, 'A', 0.72, -0.03, LIMB_HEAD);
  // Arms reaching forward to lap/notebook
  for (const side of [-1, 1]) {
    b.tube([side * 0.20, 0.60, -0.01], [side * 0.22, 0.37, -0.14], 0.052, 0.046, 6, 0xffffff, PART_TOP);
    b.tube([side * 0.22, 0.37, -0.14], [side * 0.11, 0.28, -0.32], 0.044, 0.038, 6, 0xffffff, PART_TOP);
    b.sphere(0.035, 5, 4, 0xffffff, PART_SKIN, [side * 0.10, 0.27, -0.34]);
  }
  // Open silver laptop / study notebook on lap + backpack resting on grass beside hip!
  b.box(0.28, 0.018, 0.20, 0xd4dae0, PART_FIXED, [0, 0.24, -0.34]);
  b.box(0.28, 0.18, 0.014, 0xc2c9d1, PART_FIXED, [0, 0.32, -0.43], [-0.25, 0, 0]);
  b.box(0.25, 0.15, 0.01, 0x3b6a96, PART_FIXED, [0, 0.32, -0.42], [-0.25, 0, 0]);
  b.capsule(0.11, 0.15, 6, 0x384352, PART_FIXED, [0.36, 0.16, 0.04], [0, 0.3, 0.2], [1.0, 1.0, 0.7]);
  return b.build();
}

function buildCyclistGeo() {
  const b = new CrowdGeoBuilder(2);
  const R = 0.33;
  const fz = -0.56, rz = 0.54;

  // --- COMMUTER BICYCLE (thick readable tires + wide handlebars + frame) ---
  for (const wz of [fz, rz]) {
    // Thick dark rubber tire (readable from behind!)
    b.addX(new THREE.TorusGeometry(R - 0.042, 0.044, 7, 16), 0x20242a, PART_FIXED, [0, R, wz], [0, Math.PI * 0.5, 0], null, LIMB_WHEEL, R, wz);
    // Silver rim
    b.addX(new THREE.TorusGeometry(R - 0.072, 0.014, 5, 16), PALETTE.unrSilver, PART_FIXED, [0, R, wz], [0, Math.PI * 0.5, 0], null, LIMB_WHEEL, R, wz);
    // Hub + 3 crossing spoke rods (visibly spin!)
    b.cyl(0.028, 0.028, 0.09, 6, 0x383e46, PART_FIXED, [0, R, wz], [0, 0, Math.PI * 0.5], null, LIMB_WHEEL, R, wz);
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3;
      const dy = Math.cos(a) * (R - 0.075), dz = Math.sin(a) * (R - 0.075);
      b.tube([0, R - dy, wz - dz], [0, R + dy, wz + dz], 0.006, 0.006, 4, 0xd8dfe6, PART_FIXED, LIMB_WHEEL, R, wz);
    }
  }
  // Diamond bike frame (crisp UNR slate-blue/silver commuter)
  const bb = [0, 0.31, 0.10], ht = [0, 0.84, -0.35], hb = [0, 0.67, -0.41], st = [0, 0.77, 0.24];
  b.tube(hb, ht, 0.024, 0.024, 6, 0x16538f, PART_FIXED);
  b.tube(ht, st, 0.019, 0.019, 6, 0x16538f, PART_FIXED);
  b.tube(hb, bb, 0.022, 0.022, 6, 0x16538f, PART_FIXED);
  b.tube(bb, st, 0.020, 0.020, 6, 0x16538f, PART_FIXED);
  b.tube([-0.04, 0.31, 0.10], [-0.055, R, rz], 0.013, 0.013, 5, 0x16538f, PART_FIXED);
  b.tube([0.04, 0.31, 0.10], [0.055, R, rz], 0.013, 0.013, 5, 0x16538f, PART_FIXED);
  b.tube([-0.02, 0.75, 0.24], [-0.055, R, rz], 0.012, 0.012, 5, 0x16538f, PART_FIXED);
  b.tube([0.02, 0.75, 0.24], [0.055, R, rz], 0.012, 0.012, 5, 0x16538f, PART_FIXED);
  // Fork + wide readable handlebars + rubber grips
  b.tube([-0.03, 0.67, -0.41], [-0.055, R, fz], 0.015, 0.015, 5, 0x16538f, PART_FIXED);
  b.tube([0.03, 0.67, -0.41], [0.055, R, fz], 0.015, 0.015, 5, 0x16538f, PART_FIXED);
  b.tube(ht, [0, 1.00, -0.30], 0.016, 0.016, 6, PALETTE.unrSilver, PART_FIXED);
  b.tube([-0.29, 1.01, -0.22], [0.29, 1.01, -0.22], 0.015, 0.015, 6, PALETTE.unrSilver, PART_FIXED);
  b.tube([-0.29, 1.01, -0.22], [-0.20, 1.01, -0.22], 0.021, 0.021, 6, 0x262930, PART_FIXED);
  b.tube([0.20, 1.01, -0.22], [0.29, 1.01, -0.22], 0.021, 0.021, 6, 0x262930, PART_FIXED);
  // Saddle + taillight
  b.tube(st, [0, 0.90, 0.25], 0.015, 0.015, 5, PALETTE.unrSilver, PART_FIXED);
  b.box(0.14, 0.05, 0.24, 0x3b2c22, PART_FIXED, [0, 0.92, 0.24]);
  b.box(0.045, 0.04, 0.025, 0xd93829, PART_FIXED, [0, 0.72, 0.68]);

  // --- RIDER ON SADDLE (athletic commuter lean, hands on handlebar grips!) ---
  b.capsule(0.14, 0.10, 6, 0xffffff, PART_BOT, [0, 0.97, 0.24], [0, 0, Math.PI * 0.5], [0.88, 0.95, 0.82]);
  b.cyl(0.19, 0.16, 0.41, 8, 0xffffff, PART_TOP, [0, 1.23, 0.13], [-0.42, 0, 0], [1.0, 1.0, 0.67]);
  b.capsule(0.11, 0.20, 6, 0xffffff, PART_TOP, [0, 1.38, 0.05], [0, 0, Math.PI * 0.5], [0.84, 1.0, 0.90]);
  // Backpack on leaning torso
  b.capsule(0.10, 0.15, 6, 0x363f4c, PART_FIXED, [0, 1.27, 0.30], [-0.42, 0, 0], [1.1, 1.0, 0.64]);
  // Head + commuter helmet
  addHumanHead(b, 'C', 1.44, -0.02, LIMB_CORE);
  // Arms reaching directly to handlebar grips (-/+0.25, 1.01, -0.22)!
  for (const side of [-1, 1]) {
    b.tube([side * 0.21, 1.36, 0.05], [side * 0.24, 1.18, -0.09], 0.052, 0.046, 6, 0xffffff, PART_TOP);
    b.tube([side * 0.24, 1.18, -0.09], [side * 0.25, 1.02, -0.22], 0.045, 0.038, 6, 0xffffff, PART_TOP);
    b.sphere(0.038, 5, 4, 0xffffff, PART_SKIN, [side * 0.25, 1.01, -0.22]);
  }
  // Pedaling legs (pivoting at hip y = 0.95, z = 0.24)
  for (const side of [-1, 1]) {
    const limb = side < 0 ? LIMB_LEG_L : LIMB_LEG_R;
    const kneeY = side < 0 ? 0.66 : 0.74;
    const kneeZ = side < 0 ? -0.02 : -0.07;
    const footY = side < 0 ? 0.28 : 0.44;
    const footZ = side < 0 ? 0.14 : 0.05;
    b.tube([side * 0.11, 0.95, 0.24], [side * 0.13, kneeY, kneeZ], 0.068, 0.058, 6, 0xffffff, PART_BOT, limb, 0.95, 0.24);
    b.tube([side * 0.13, kneeY, kneeZ], [side * 0.15, footY, footZ], 0.056, 0.046, 6, 0xffffff, PART_BOT, limb, 0.95, 0.24);
    b.box(0.095, 0.055, 0.19, 0xebe8e0, PART_FIXED, [side * 0.15, footY - 0.02, footZ - 0.03], null, limb, 0.95, 0.24);
  }
  return b.build();
}

function buildScooterGeo() {
  const b = new CrowdGeoBuilder(3);
  const wr = 0.115;
  // --- ELECTRIC CAMPUS SCOOTER ---
  // Front & rear chunky e-scooter wheels
  for (const wz of [-0.46, 0.42]) {
    b.addX(new THREE.TorusGeometry(wr - 0.026, 0.030, 6, 12), 0x1d2026, PART_FIXED, [0, wr, wz], [0, Math.PI * 0.5, 0], null, LIMB_WHEEL, wr, wz);
    b.cyl(0.048, 0.048, 0.05, 8, PALETTE.unrSilver, PART_FIXED, [0, wr, wz], [0, 0, Math.PI * 0.5], null, LIMB_WHEEL, wr, wz);
  }
  // Low deck + silver/teal commuter accent stripe + angled stem + T-bar handlebars + LED headlamp
  b.box(0.18, 0.045, 0.74, 0x262b33, PART_FIXED, [0, 0.125, -0.02]);
  b.box(0.19, 0.016, 0.64, 0x2ea69a, PART_FIXED, [0, 0.125, -0.02]);
  b.tube([0, 0.14, -0.44], [0, 1.08, -0.34], 0.024, 0.028, 7, 0x2d333c, PART_FIXED);
  b.tube([-0.24, 1.08, -0.34], [0.24, 1.08, -0.34], 0.017, 0.017, 6, 0x20242a, PART_FIXED);
  b.box(0.05, 0.035, 0.04, 0xfff8dc, PART_FIXED, [0, 1.02, -0.37]);

  // --- STANDING RIDER ON DECK (feet at y = 0.15, hands gripping scooter T-bar!) ---
  const dy = 0.15;
  b.capsule(0.14, 0.11, 7, 0xffffff, PART_BOT, [0, dy + 0.86, 0.03], [0, 0, Math.PI * 0.5], [0.88, 1.0, 0.78]);
  b.cyl(0.19, 0.165, 0.41, 8, 0xffffff, PART_TOP, [0, dy + 1.14, 0.01], [-0.08, 0, 0], [1.0, 1.0, 0.67]);
  b.capsule(0.11, 0.20, 6, 0xffffff, PART_TOP, [0, dy + 1.31, -0.01], [0, 0, Math.PI * 0.5], [0.84, 1.0, 0.90]);
  // Backpack
  b.capsule(0.105, 0.15, 6, 0x3b4452, PART_FIXED, [0, dy + 1.15, 0.18], [-0.08, 0, 0], [1.1, 1.0, 0.65]);
  addHumanHead(b, 'A', dy + 1.40, -0.02, LIMB_CORE);
  // Staggered stance on scooter deck
  b.tube([-0.06, dy + 0.84, 0.02], [-0.04, dy + 0.04, -0.14], 0.068, 0.054, 7, 0xffffff, PART_BOT);
  b.tube([0.07, dy + 0.84, 0.04], [0.04, dy + 0.04, 0.18], 0.068, 0.054, 7, 0xffffff, PART_BOT);
  b.box(0.10, 0.05, 0.20, 0xebe8e0, PART_FIXED, [-0.04, dy + 0.025, -0.16]);
  b.box(0.10, 0.05, 0.20, 0xebe8e0, PART_FIXED, [0.04, dy + 0.025, 0.16]);
  // Arms reaching cleanly forward to T-bar grips (+/-0.20, 1.08, -0.34)
  for (const side of [-1, 1]) {
    b.tube([side * 0.21, dy + 1.29, -0.01], [side * 0.21, dy + 1.08, -0.17], 0.050, 0.044, 6, 0xffffff, PART_TOP);
    b.tube([side * 0.21, dy + 1.08, -0.17], [side * 0.20, 1.09, -0.34], 0.044, 0.038, 6, 0xffffff, PART_TOP);
    b.sphere(0.036, 5, 4, 0xffffff, PART_SKIN, [side * 0.20, 1.09, -0.34]);
  }
  return b.build();
}

// =============================================================================
// WILDLIFE GEOMETRY BUILDERS (Manzanita Lake Ducks & Geese, Quad Squirrels)
// =============================================================================

function buildDuckGeo() {
  const b = new CrowdGeoBuilder(4);
  // Plump rounded body (PART_TOP = body color), facing -z
  b.sphere(0.19, 9, 7, 0xffffff, PART_TOP, [0, 0.14, 0.02], [0.85, 0.72, 1.38]);
  // Folded wing contours (slightly darker body tint)
  b.sphere(0.14, 7, 5, 0xd8d8d8, PART_TOP, [-0.12, 0.16, 0.04], [0.42, 0.56, 1.22]);
  b.sphere(0.14, 7, 5, 0xd8d8d8, PART_TOP, [0.12, 0.16, 0.04], [0.42, 0.56, 1.22]);
  // Upturned tail feathers
  b.addX(new THREE.ConeGeometry(0.08, 0.16, 6), 0xe6e6e6, PART_TOP, [0, 0.19, 0.26], [1.15, 0, 0]);
  // White mallard collar ring
  b.cyl(0.058, 0.068, 0.024, 7, 0xf4f4f0, PART_FIXED, [0, 0.23, -0.16], null, null, LIMB_HEAD, 0.20, -0.15);
  // Graceful neck + head (PART_BOT = iridescent mallard green or brown/white head!)
  b.tube([0, 0.21, -0.15], [0, 0.34, -0.20], 0.046, 0.058, 7, 0xffffff, PART_BOT, LIMB_HEAD, 0.20, -0.15);
  b.sphere(0.074, 8, 6, 0xffffff, PART_BOT, [0, 0.365, -0.215], [0.92, 0.92, 1.10], LIMB_HEAD, 0.20, -0.15);
  // Bright yellow-orange flat duck bill & dark eyes
  b.box(0.056, 0.026, 0.095, 0xe8a020, PART_FIXED, [0, 0.348, -0.30], [0.08, 0, 0], LIMB_HEAD, 0.20, -0.15);
  b.sphere(0.011, 5, 4, 0x15181c, PART_FIXED, [-0.058, 0.38, -0.245], null, LIMB_HEAD, 0.20, -0.15);
  b.sphere(0.011, 5, 4, 0x15181c, PART_FIXED, [0.058, 0.38, -0.245], null, LIMB_HEAD, 0.20, -0.15);
  // Subtle orange webbed feet underneath (visible when waddling on shore)
  for (const side of [-1, 1]) {
    b.box(0.05, 0.016, 0.08, 0xd87a1c, PART_FIXED, [side * 0.065, 0.012, 0.0]);
  }
  return b.build();
}

function buildGooseGeo() {
  const b = new CrowdGeoBuilder(5);
  // Larger Canada goose (~0.78m tall standing, buff-grey body + tall black neck + white cheek strap)
  b.sphere(0.24, 9, 7, 0x9b8f80, PART_FIXED, [0, 0.34, 0.03], [0.82, 0.72, 1.48]);
  // Darker brown wings & crisp white rump
  b.sphere(0.18, 7, 5, 0x6f6254, PART_FIXED, [-0.15, 0.36, 0.05], [0.40, 0.56, 1.25]);
  b.sphere(0.18, 7, 5, 0x6f6254, PART_FIXED, [0.15, 0.36, 0.05], [0.40, 0.56, 1.25]);
  b.sphere(0.11, 6, 5, 0xf2f0ea, PART_FIXED, [0, 0.33, 0.31], [0.9, 0.7, 1.0]);
  b.box(0.12, 0.05, 0.14, 0x202226, PART_FIXED, [0, 0.36, 0.39], [0.22, 0, 0]);
  // Tall iconic black neck & head + white cheek patch (pivots at neck base y=0.38, z=-0.22)
  b.tube([0, 0.38, -0.22], [0, 0.70, -0.32], 0.042, 0.058, 7, 0x1d2024, PART_FIXED, LIMB_HEAD, 0.38, -0.22);
  b.sphere(0.072, 8, 6, 0x1d2024, PART_FIXED, [0, 0.73, -0.34], [0.86, 0.88, 1.15], LIMB_HEAD, 0.38, -0.22);
  // Crisp white Canada Goose cheek/chin strap!
  b.box(0.132, 0.044, 0.042, 0xf5f5f2, PART_FIXED, [0, 0.715, -0.33], null, LIMB_HEAD, 0.38, -0.22);
  // Dark goose bill
  b.box(0.042, 0.026, 0.095, 0x2b2e33, PART_FIXED, [0, 0.715, -0.43], [0.06, 0, 0], LIMB_HEAD, 0.38, -0.22);
  // Legs (animated walk!)
  for (const side of [-1, 1]) {
    const limb = side < 0 ? LIMB_LEG_L : LIMB_LEG_R;
    b.cyl(0.018, 0.015, 0.24, 5, 0x2a2d30, PART_FIXED, [side * 0.085, 0.13, 0.02], null, null, limb, 0.24, 0.02);
    b.box(0.068, 0.018, 0.095, 0x2a2d30, PART_FIXED, [side * 0.085, 0.01, -0.01], null, limb, 0.24, 0.02);
  }
  return b.build();
}

function buildSquirrelGeo() {
  const b = new CrowdGeoBuilder(6);
  // Crouched campus squirrel (~0.34m long, bushy curved S-tail, PART_TOP = gray/fox fur)
  b.sphere(0.095, 8, 6, 0xffffff, PART_TOP, [0, 0.09, 0.02], [0.85, 0.82, 1.48]);
  // Lighter cream belly
  b.sphere(0.072, 6, 5, 0xe8decb, PART_FIXED, [0, 0.06, 0.01], [0.75, 0.55, 1.15]);
  // Cute head, tiny pointed ears, dark eyes & nose
  b.sphere(0.064, 7, 6, 0xffffff, PART_TOP, [0, 0.145, -0.115], [0.88, 0.90, 1.12]);
  b.addX(new THREE.ConeGeometry(0.018, 0.038, 5), 0xe6e6e6, PART_TOP, [-0.038, 0.205, -0.105], [0, 0, 0.22]);
  b.addX(new THREE.ConeGeometry(0.018, 0.038, 5), 0xe6e6e6, PART_TOP, [0.038, 0.205, -0.105], [0, 0, -0.22]);
  b.sphere(0.011, 5, 4, 0x14161a, PART_FIXED, [-0.044, 0.155, -0.155]);
  b.sphere(0.011, 5, 4, 0x14161a, PART_FIXED, [0.044, 0.155, -0.155]);
  b.sphere(0.012, 5, 4, 0x241e1a, PART_FIXED, [0, 0.142, -0.185]);
  // Paws
  for (const side of [-1, 1]) {
    b.sphere(0.024, 5, 4, 0xd8d8d8, PART_TOP, [side * 0.055, 0.025, -0.07], [0.8, 0.6, 1.2]);
    b.sphere(0.032, 5, 4, 0xd8d8d8, PART_TOP, [side * 0.062, 0.032, 0.08], [0.85, 0.7, 1.4]);
  }
  // Lush arched bushy tail (pivoting at rump y=0.11, z=0.13, animates lively flick!)
  b.capsule(0.048, 0.13, 6, 0xf2f2f2, PART_TOP, [0, 0.17, 0.19], [0.42, 0, 0], [0.85, 1.0, 1.05], LIMB_TAIL, 0.11, 0.13);
  b.capsule(0.056, 0.14, 6, 0xe2e2e2, PART_TOP, [0, 0.29, 0.19], [-0.32, 0, 0], [0.92, 1.0, 1.15], LIMB_TAIL, 0.11, 0.13);
  b.sphere(0.050, 6, 5, 0xf5f5f5, PART_TOP, [0, 0.36, 0.14], [0.9, 0.85, 1.1], LIMB_TAIL, 0.11, 0.13);
  return b.build();
}

// =============================================================================
// INSTANCED CROWD RENDERER (9 draw calls max <= 12 budget)
// =============================================================================

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _tmpCol = new THREE.Color();

function makeInstancedLayer(scene, name, geo, mat, maxCount, castShadow = true) {
  const mesh = new THREE.InstancedMesh(geo, mat, maxCount);
  mesh.name = `npc:${name}`;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const topArr = new Float32Array(maxCount * 3);
  const botArr = new Float32Array(maxCount * 3);
  const animArr = new Float32Array(maxCount * 4);

  const topAttr = new THREE.InstancedBufferAttribute(topArr, 3);
  const botAttr = new THREE.InstancedBufferAttribute(botArr, 3);
  const animAttr = new THREE.InstancedBufferAttribute(animArr, 4);
  topAttr.setUsage(THREE.DynamicDrawUsage);
  botAttr.setUsage(THREE.DynamicDrawUsage);
  animAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('aTopCol', topAttr);
  geo.setAttribute('aBotCol', botAttr);
  geo.setAttribute('aAnim', animAttr);

  scene.add(mesh);
  return { mesh, geo, mat, maxCount, topArr, botArr, animArr, topAttr, botAttr, animAttr };
}

export class CrowdRenderer {
  constructor(ctx) {
    this.ctx = ctx;
    const scene = ctx.scene;
    this.sharedMat = createCrowdMaterial();

    // 9 instanced crowd + wildlife meshes sharing ONE compiled shader material (strictly <= 12 draw calls)
    this.layers = {
      walkersA:  makeInstancedLayer(scene, 'walkersA',  buildWalkerGeo('A'), this.sharedMat, 140, true),
      walkersB:  makeInstancedLayer(scene, 'walkersB',  buildWalkerGeo('B'), this.sharedMat, 140, true),
      walkersC:  makeInstancedLayer(scene, 'walkersC',  buildWalkerGeo('C'), this.sharedMat, 140, true),
      sitters:   makeInstancedLayer(scene, 'sitters',   buildSitterGeo(),    this.sharedMat, 32,  true),
      cyclists:  makeInstancedLayer(scene, 'cyclists',  buildCyclistGeo(),   this.sharedMat, 36,  true),
      scooters:  makeInstancedLayer(scene, 'scooters',  buildScooterGeo(),   this.sharedMat, 30,  true),
      ducks:     makeInstancedLayer(scene, 'ducks',     buildDuckGeo(),      this.sharedMat, 24,  false),
      geese:     makeInstancedLayer(scene, 'geese',     buildGooseGeo(),     this.sharedMat, 16,  true),
      squirrels: makeInstancedLayer(scene, 'squirrels', buildSquirrelGeo(),  this.sharedMat, 18,  false),
    };
  }

  _uploadHumanLayer(layer, list) {
    const n = Math.min(list.length, layer.maxCount);
    const { mesh, topArr, botArr, animArr } = layer;
    for (let i = 0; i < n; i++) {
      const a = list[i];
      const sc = a.style.scale;
      _pos.set(a.x, a.y, a.z);
      _quat.setFromAxisAngle(_up, a.rotY);
      _scl.set(sc, sc, sc);
      _mat4.compose(_pos, _quat, _scl);
      mesh.setMatrixAt(i, _mat4);

      const o3 = i * 3;
      _tmpCol.setHex(a.style.top);
      topArr[o3] = _tmpCol.r; topArr[o3 + 1] = _tmpCol.g; topArr[o3 + 2] = _tmpCol.b;
      _tmpCol.setHex(a.style.bot);
      botArr[o3] = _tmpCol.r; botArr[o3 + 1] = _tmpCol.g; botArr[o3 + 2] = _tmpCol.b;

      const o4 = i * 4;
      animArr[o4] = a.animPhase;
      animArr[o4 + 1] = a.animAmp;
      animArr[o4 + 2] = a.style.skinIdx;
      animArr[o4 + 3] = a.style.hairIdx;
    }
    mesh.count = n;
    mesh.visible = n > 0;
    if (n > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      layer.topAttr.needsUpdate = true;
      layer.botAttr.needsUpdate = true;
      layer.animAttr.needsUpdate = true;
    }
  }

  _uploadWildlife(layer, list, kind) {
    const n = Math.min(list.length, layer.maxCount);
    const { mesh, topArr, botArr, animArr } = layer;
    for (let i = 0; i < n; i++) {
      const a = list[i];
      const sc = a.scale;
      _pos.set(a.x, a.y, a.z);
      _quat.setFromAxisAngle(_up, a.rotY);
      _scl.set(sc, sc, sc);
      _mat4.compose(_pos, _quat, _scl);
      mesh.setMatrixAt(i, _mat4);

      const o3 = i * 3;
      if (kind === 'duck') {
        // Mallard drake (grey-brown body + emerald green head) vs mottled hen / white duck
        if (a.mallard) {
          _tmpCol.setHex(0x8e8377);
          topArr[o3] = _tmpCol.r; topArr[o3 + 1] = _tmpCol.g; topArr[o3 + 2] = _tmpCol.b;
          _tmpCol.setHex(0x1e6b45);
          botArr[o3] = _tmpCol.r; botArr[o3 + 1] = _tmpCol.g; botArr[o3 + 2] = _tmpCol.b;
        } else {
          _tmpCol.setHex(0x9a7d5e);
          topArr[o3] = _tmpCol.r; topArr[o3 + 1] = _tmpCol.g; topArr[o3 + 2] = _tmpCol.b;
          _tmpCol.setHex(0x7c6248);
          botArr[o3] = _tmpCol.r; botArr[o3 + 1] = _tmpCol.g; botArr[o3 + 2] = _tmpCol.b;
        }
      } else if (kind === 'squirrel') {
        _tmpCol.setHex(a.foxTone ? 0x9b6b43 : 0x7a7672);
        topArr[o3] = _tmpCol.r; topArr[o3 + 1] = _tmpCol.g; topArr[o3 + 2] = _tmpCol.b;
        botArr[o3] = 1; botArr[o3 + 1] = 1; botArr[o3 + 2] = 1;
      } else {
        topArr[o3] = 1; topArr[o3 + 1] = 1; topArr[o3 + 2] = 1;
        botArr[o3] = 1; botArr[o3 + 1] = 1; botArr[o3 + 2] = 1;
      }

      const o4 = i * 4;
      animArr[o4] = a.animPhase;
      animArr[o4 + 1] = a.animAmp;
      animArr[o4 + 2] = 0;
      animArr[o4 + 3] = 0;
    }
    mesh.count = n;
    mesh.visible = n > 0;
    if (n > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      layer.topAttr.needsUpdate = true;
      layer.botAttr.needsUpdate = true;
      layer.animAttr.needsUpdate = true;
    }
  }

  sync(buckets) {
    this._uploadHumanLayer(this.layers.walkersA, buckets.walkersA);
    this._uploadHumanLayer(this.layers.walkersB, buckets.walkersB);
    this._uploadHumanLayer(this.layers.walkersC, buckets.walkersC);
    this._uploadHumanLayer(this.layers.sitters, buckets.sitters);
    this._uploadHumanLayer(this.layers.cyclists, buckets.cyclists);
    this._uploadHumanLayer(this.layers.scooters, buckets.scooters);
    this._uploadWildlife(this.layers.ducks, buckets.ducks, 'duck');
    this._uploadWildlife(this.layers.geese, buckets.geese, 'goose');
    this._uploadWildlife(this.layers.squirrels, buckets.squirrels, 'squirrel');
  }

  /** Number of currently active instanced draw calls (strictly <= 9 <= 12). */
  activeDrawCalls() {
    let c = 0;
    for (const k in this.layers) if (this.layers[k].mesh.visible && this.layers[k].mesh.count > 0) c++;
    return c;
  }

  dispose() {
    const scene = this.ctx.scene;
    for (const k in this.layers) {
      const l = this.layers[k];
      scene.remove(l.mesh);
      l.geo.dispose();
    }
    this.sharedMat.dispose();
  }
}
