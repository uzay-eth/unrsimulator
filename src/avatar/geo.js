// Lightweight geometry sculpting & rigid-bone SkinnedMesh builder for UNR Simulator (owner: Neon A).
// Produces indexed BufferGeometries with position, normal, linear vertex color,
// skinIndex, skinWeight, and per-vertex color tags for instant zero-alloc recoloring,
// plus reusable CPU templates so spawning many remote avatars stays fast and leak-free.

import * as THREE from 'three';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _col = new THREE.Color();

export class SkinnedBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.indices = [];
    this.skinIndices = [];
    this.skinWeights = [];
    this.tags = []; // string tag or numeric hex per vertex
    this.vertexCount = 0;
  }

  /**
   * Append any BufferGeometry, transformed by matrix, rigidly bound to boneIndex,
   * with a colorTag (string key in palette lookup or literal hex number).
   * Disposes the source geometry by default to avoid temporary leaks.
   */
  add(geo, boneIndex, colorTag, matrix = null, disposeSource = true) {
    const posAttr = geo.getAttribute('position');
    if (!posAttr) return this;
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const normAttr = geo.getAttribute('normal');

    const baseVertex = this.vertexCount;
    const nMat = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;

    for (let i = 0; i < posAttr.count; i++) {
      _v.fromBufferAttribute(posAttr, i);
      _n.fromBufferAttribute(normAttr, i);
      if (matrix) {
        _v.applyMatrix4(matrix);
        _n.applyMatrix3(nMat).normalize();
      }
      this.positions.push(_v.x, _v.y, _v.z);
      this.normals.push(_n.x, _n.y, _n.z);
      this.skinIndices.push(boneIndex, 0, 0, 0);
      this.skinWeights.push(1, 0, 0, 0);
      this.tags.push(colorTag);
    }

    const idx = geo.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        this.indices.push(baseVertex + idx.getX(i));
      }
    } else {
      for (let i = 0; i < posAttr.count; i++) {
        this.indices.push(baseVertex + i);
      }
    }

    this.vertexCount += posAttr.count;
    if (disposeSource) geo.dispose();
    return this;
  }

  addTransformed(geo, boneIndex, colorTag, pos, rot = null, scale = null) {
    _p.set(pos[0], pos[1], pos[2]);
    if (rot) {
      _q.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
    } else {
      _q.identity();
    }
    if (scale) {
      _s.set(scale[0], scale[1], scale[2]);
    } else {
      _s.set(1, 1, 1);
    }
    _m.compose(_p, _q, _s);
    return this.add(geo, boneIndex, colorTag, _m, true);
  }

  /**
   * Add a tapered cylinder/tube connecting world/local points A and B.
   */
  addTube(a, b, rTop, rBottom, boneIndex, colorTag, radialSegs = 8) {
    const ax = a[0], ay = a[1], az = a[2];
    const bx = b[0], by = b[1], bz = b[2];
    _dir.set(bx - ax, by - ay, bz - az);
    const len = _dir.length();
    if (len < 1e-5) return this;

    const geo = new THREE.CylinderGeometry(rTop, rBottom, len, radialSegs, 1);
    _p.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    _dir.divideScalar(len);
    if (_dir.y < -0.9999) {
      _q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    } else {
      _q.setFromUnitVectors(_up, _dir);
    }
    _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    return this.add(geo, boneIndex, colorTag, _m, true);
  }

  addBox(w, h, d, boneIndex, colorTag, pos, rot = null) {
    const geo = new THREE.BoxGeometry(w, h, d);
    return this.addTransformed(geo, boneIndex, colorTag, pos, rot);
  }

  addSphere(r, boneIndex, colorTag, pos, scale = null, segW = 10, segH = 8) {
    const geo = new THREE.SphereGeometry(r, segW, segH);
    return this.addTransformed(geo, boneIndex, colorTag, pos, null, scale);
  }

  addCapsule(r, length, boneIndex, colorTag, pos, rot = null, scale = null, radialSegs = 8) {
    const geo = new THREE.CapsuleGeometry(r, length, 4, radialSegs);
    return this.addTransformed(geo, boneIndex, colorTag, pos, rot, scale);
  }

  addCylinder(rTop, rBot, h, boneIndex, colorTag, pos, rot = null, scale = null, radialSegs = 10) {
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, radialSegs, 1);
    return this.addTransformed(geo, boneIndex, colorTag, pos, rot, scale);
  }

  /**
   * Freeze built geometry arrays into a reusable CPU template (no GPU buffers owned).
   */
  buildTemplate() {
    const IndexArray = this.vertexCount > 65535 ? Uint32Array : Uint16Array;
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      skinIndices: new Uint16Array(this.skinIndices),
      skinWeights: new Float32Array(this.skinWeights),
      indices: new IndexArray(this.indices),
      tags: this.tags.slice(),
      vertexCount: this.vertexCount,
    };
  }

  build(colorMap) {
    return geometryFromTemplate(this.buildTemplate(), colorMap);
  }
}

/**
 * Instantiate an independent BufferGeometry (with its own BufferAttributes so dispose() is
 * completely isolated and never invalidates sibling VBOs) from a frozen CPU template.
 */
export function geometryFromTemplate(tpl, colorMap) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(tpl.positions.slice(), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(tpl.normals.slice(), 3));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(tpl.skinIndices.slice(), 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(tpl.skinWeights.slice(), 4));

  const colors = new Float32Array(tpl.vertexCount * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(tpl.indices.slice(), 1));

  geo.userData.colorTags = tpl.tags;
  applyVertexColors(geo, colorMap);

  // Generous bounding sphere so animation never trips frustum culling
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 2.2);
  return geo;
}

/**
 * Update linear sRGB vertex colors in-place from a tag->hex map without reallocating geometry.
 */
export function applyVertexColors(geo, colorMap) {
  const colorAttr = geo.getAttribute('color');
  const tags = geo.userData.colorTags;
  if (!colorAttr || !tags) return;

  const arr = colorAttr.array;
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    const hex = typeof tag === 'number' ? tag : (colorMap[tag] ?? 0xffffff);
    _col.setHex(hex);
    const o = i * 3;
    arr[o] = _col.r;
    arr[o + 1] = _col.g;
    arr[o + 2] = _col.b;
  }
  colorAttr.needsUpdate = true;
}

/**
 * Derive a darker/lighter shade of a hex color cleanly.
 */
export function shadeHex(hex, factor) {
  _col.setHex(hex);
  _col.multiplyScalar(factor);
  return _col.getHex();
}

export function mixHex(hexA, hexB, t) {
  _col.setHex(hexA);
  const cB = new THREE.Color(hexB);
  _col.lerp(cB, t);
  return _col.getHex();
}
