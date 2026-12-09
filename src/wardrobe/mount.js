// Mount, LOD-toggle, and shader-apply Christmas wardrobe accessories on realistic People
// (docs/designs/wardrobe-christmas.md sections 3.2, 6, 9 and 14).
import * as THREE from 'three';
import { ACC_IDS } from '../../shared/econ-season.js';
import { fitHats, setHat, wearGeometry } from '../real/people/hats.js';
import {
  accessoryColor,
  geometryDrawGroups,
  geometryTriangles,
  getAccessoryGeometry,
  getAccessoryMaterial,
} from './meshes.js';

/** Every accessory id this module knows how to draw (imported from shared/econ-season.js). */
export const KNOWN_ACC = ACC_IDS;

const HAT_IDS = new Set(['santa-hat', 'snow-beanie', 'antlers', 'unr-cap', 'claw-crown', 'claw-propeller', 'claw-beret', 'frost-crown']);
const PRESS_HAIR_HATS = new Set(['santa-hat', 'snow-beanie', 'unr-cap', 'claw-propeller', 'claw-beret']);
const SCARF_IDS = new Set(['golem-scarf']);
const SWEATER_CODE = { 'sweater-nordic': 1, 'sweater-ugly': 2 };

// Measure real triangle and draw-call counts directly from the built geometries.
function buildBudget() {
  const out = {};
  for (const id of KNOWN_ACC) {
    if (HAT_IDS.has(id) || SCARF_IDS.has(id)) {
      const g = getAccessoryGeometry(id);
      out[id] = Object.freeze({ draws: geometryDrawGroups(g), triangles: geometryTriangles(g) });
    } else if (id === 'elf-shoes') {
      const g = getAccessoryGeometry(id);
      out[id] = Object.freeze({ draws: geometryDrawGroups(g) * 2, triangles: geometryTriangles(g) * 2 });
    } else {
      out[id] = Object.freeze({ draws: 0, triangles: 0 });
    }
  }
  return Object.freeze(out);
}

/** Real draw-call and triangle counts for every accessory id (0/0 for shader-only pieces). */
export const ACCESSORY_BUDGET = buildBudget();

const stateByPerson = new WeakMap();
const footFitsByGeo = new WeakMap();

const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _mA = new THREE.Matrix4();
const _mB = new THREE.Matrix4();
const _mC = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function getState(person) {
  let st = stateByPerson.get(person);
  if (!st) {
    st = { hatId: null, hatMesh: null, scarfId: null, scarfMesh: null, elfShoes: false, toeMeshes: [], lod: null };
    stateByPerson.set(person, st);
  }
  return st;
}

function isFading(person) {
  const f = person?.fade;
  if (!f || !Array.isArray(f.held)) return false;
  if (Number.isFinite(f.t) && Number.isFinite(f.dur) && f.dur > 0) return f.t / f.dur < 0.6;
  return true;
}

function unholdFromFade(person, mesh) {
  const held = person?.fade?.held;
  if (Array.isArray(held)) {
    const idx = held.indexOf(mesh);
    if (idx >= 0) held.splice(idx, 1);
  }
}

function holdOrShow(person, mesh) {
  if (isFading(person)) {
    mesh.visible = false;
    if (!person.fade.held.includes(mesh)) person.fade.held.push(mesh);
  } else {
    mesh.visible = true;
  }
}

function normalizeIds(accIds) {
  if (!accIds) return [];
  if (Array.isArray(accIds)) return accIds;
  if (typeof accIds[Symbol.iterator] === 'function') return [...accIds];
  return [];
}

/**
 * Bone local frame -> standing frame around that joint (x right, y up, z back, metres, joint at origin).
 * Uses bind orientation and cumulative rig bone scales only, so it is invariant to pose and zero person scale.
 */
function boneToStanding(person, bone, mesh, out = new THREE.Matrix4()) {
  const bi = mesh.skeleton.bones.indexOf(bone);
  if (bi < 0 || !mesh.skeleton.boneInverses[bi]) return null;
  if (person.rig?.updateMatrix) person.rig.updateMatrix();
  const rigMat = person.rig?.matrix || _mC.identity();
  out.copy(mesh.skeleton.boneInverses[bi]).invert().premultiply(rigMat).decompose(_p, _q, _s);
  _s.set(1, 1, 1);
  for (let o = bone; o && o !== person.object; o = o.parent) _s.multiply(o.scale);
  return out.compose(_p.set(0, 0, 0), _q, _s);
}

/** Measure left and right shoe front tips in each toe/foot bone's standing frame (cached per body geometry). */
function measureFootFits(person) {
  const mesh = person?.lod0 || person?.meshes?.[0];
  if (!mesh?.skeleton?.bones || !mesh.skeleton.boneInverses || !mesh.geometry) return null;
  const plainGeo = mesh.userData?.hatPlain || mesh.geometry;
  let cached = footFitsByGeo.get(plainGeo);
  if (!cached) {
    const pos = plainGeo.getAttribute('position');
    const uv = plainGeo.getAttribute('uv');
    const si = plainGeo.getAttribute('skinIndex');
    const sw = plainGeo.getAttribute('skinWeight');
    if (!pos || !si || !sw) return null;
    const bones = mesh.skeleton.bones;
    const isFemale = person?.g === 'f' || person?.asset?.meta?.g === 'f';
    if (person.rig?.updateMatrix) person.rig.updateMatrix();
    const rigMat = person.rig?.matrix || _mC.identity();

    const standingPosOf = (bone) => {
      const bi = bones.indexOf(bone);
      if (bi < 0 || !mesh.skeleton.boneInverses[bi]) return null;
      _mA.copy(mesh.skeleton.boneInverses[bi]).invert().premultiply(rigMat);
      return new THREE.Vector3().setFromMatrixPosition(_mA);
    };

    cached = {};
    for (const side of ['l', 'r']) {
      const foot = person.bones?.[side + 'Foot'];
      const toe = person.bones?.[side + 'Toe'];
      const target = toe || foot;
      if (!target) continue;
      const ti = bones.indexOf(target);
      const fi = foot ? bones.indexOf(foot) : -1;
      if (ti < 0) continue;
      const j2s = boneToStanding(person, target, mesh, new THREE.Matrix4());
      if (!j2s) continue;
      const toStanding = new THREE.Matrix4().copy(j2s).multiply(mesh.skeleton.boneInverses[ti]).multiply(mesh.bindMatrix);

      let tipZ = Infinity, tipX = 0, tipY = 0;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      const pts = [];
      const yCap = toe ? 0.08 : -0.03;
      for (let i = 0; i < pos.count; i++) {
        if (uv && uv.getX(i) >= 0.5) continue;
        let w = 0;
        for (let k = 0; k < 4; k++) {
          const bi = si.getComponent(i, k);
          if (bi === ti || bi === fi) w += sw.getComponent(i, k);
        }
        if (w < 0.5) continue;
        _v.fromBufferAttribute(pos, i).applyMatrix4(toStanding);
        if (_v.y > yCap) continue;
        pts.push(_v.x, _v.y, _v.z);
        if (_v.z < tipZ) { tipZ = _v.z; tipX = _v.x; tipY = _v.y; }
      }

      // Compute outward yaw from foot -> toe in standing XZ so the curled tip follows the shoe centerline.
      let yaw = side === 'l' ? 0.24 : -0.24;
      const fPos = foot ? standingPosOf(foot) : null;
      const tPos = toe ? standingPosOf(toe) : null;
      if (fPos && tPos) {
        const dx = tPos.x - fPos.x, dz = tPos.z - fPos.z;
        if (dx * dx + dz * dz > 1e-4) yaw = Math.atan2(-dx, -dz);
      }

      let sx = isFemale ? 0.86 : 1.0, sy = isFemale ? 0.90 : 1.0, sz = isFemale ? 0.92 : 1.0;
      let atX = side === 'l' ? -0.006 : 0.006;
      let atY = toe ? 0.002 : -0.100;
      let atZ = toe ? (isFemale ? -0.058 : -0.075) : (isFemale ? -0.190 : -0.210);

      if (Number.isFinite(tipZ)) {
        for (let i = 0; i < pts.length; i += 3) {
          if (pts[i + 2] < tipZ + 0.035) {
            minX = Math.min(minX, pts[i]);
            maxX = Math.max(maxX, pts[i]);
            minY = Math.min(minY, pts[i + 1]);
            maxY = Math.max(maxY, pts[i + 1]);
          }
        }
        const cx = maxX > minX ? (minX + maxX) * 0.5 : tipX;
        const w = maxX > minX ? maxX - minX : 0.070;
        const h = maxY > minY ? maxY - minY : 0.036;
        // Anchor slightly inside the front tip of the shoe sole so the toe cone emerges smoothly with zero gap.
        atX = cx;
        atY = Number.isFinite(minY) ? minY + 0.002 : tipY - 0.010;
        atZ = tipZ + 0.012;
        sx = clamp(w / 0.072, 0.78, 1.15);
        sy = clamp(h / 0.038, 0.82, 1.12);
        sz = isFemale ? 0.92 : 1.02;
      }

      const frame = new THREE.Matrix4().compose(
        new THREE.Vector3(atX, atY, atZ),
        new THREE.Quaternion().setFromAxisAngle(_up, yaw),
        new THREE.Vector3(sx, sy, sz)
      );
      cached[side] = { frame, usesToe: Boolean(toe) };
    }
    footFitsByGeo.set(plainGeo, cached);
  }
  return cached;
}

function placeToeMesh(person, side, bone, mesh) {
  const bodyMesh = person?.lod0 || person?.meshes?.[0];
  const fits = measureFootFits(person);
  const fit = fits?.[side];
  if (fit && bodyMesh?.skeleton) {
    const j2s = boneToStanding(person, bone, bodyMesh, _mA);
    if (j2s) {
      const local = _mB.copy(j2s).invert().multiply(fit.frame);
      local.decompose(mesh.position, mesh.quaternion, mesh.scale);
      return;
    }
  }
  // Fallback for minimal fake persons without a Rocketbox skeleton.
  const isToe = bone === person?.bones?.lToe || bone === person?.bones?.rToe;
  mesh.position.set(0, isToe ? 0 : -0.09, isToe ? -0.065 : -0.19);
  mesh.quaternion.identity();
  mesh.scale.set(1, 1, 1);
}

/**
 * Set the glove, elf-shoe and sweater uniforms on a person's material from `accIds`.
 * Passing `[]` restores the plain look exactly; unknown ids are ignored.
 */
export function applyWearShader(material, accIds) {
  const u = material?.userData?.recolor;
  if (!u || !u.uWdSweater) return;

  const ids = normalizeIds(accIds);
  let sweaterId = null;
  let hasGloves = false;
  let hasElfShoes = false;
  let hasUnrTop = false;
  let hasUnrBottom = false;
  let hasUnrShoes = false;
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    if (!sweaterId && Object.hasOwn(SWEATER_CODE, id)) sweaterId = id;
    else if (id === 'gloves-red') hasGloves = true;
    else if (id === 'elf-shoes') hasElfShoes = true;
    else if (id === 'unr-top') hasUnrTop = true;
    else if (id === 'unr-bottom') hasUnrBottom = true;
    else if (id === 'unr-shoes') hasUnrShoes = true;
  }

  if (u.uWdUnr) {
    u.uWdUnr.value.set(hasUnrTop ? 1 : 0, hasUnrBottom ? 1 : 0, hasUnrShoes ? 1 : 0);
  }

  if (sweaterId) {
    u.uWdSweater.value = SWEATER_CODE[sweaterId];
    _c.setHex(accessoryColor(sweaterId));
    u.uWdSweaterCol.value.set(_c.r, _c.g, _c.b);
  } else {
    u.uWdSweater.value = 0;
  }

  if (hasGloves) {
    u.uWdGloveOn.value = 1;
    _c.setHex(accessoryColor('gloves-red'));
    u.uWdGloveCol.value.set(_c.r, _c.g, _c.b);
  } else {
    u.uWdGloveOn.value = 0;
  }

  if (hasElfShoes) {
    u.uWdShoeOn.value = 1;
    _c.setHex(accessoryColor('elf-shoes'));
    u.uWdShoeCol.value.set(_c.r, _c.g, _c.b);
  } else {
    u.uWdShoeOn.value = 0;
  }
}

/**
 * Mount the known Christmas accessory meshes for `accIds` on `person`, remove any previously mounted
 * accessory meshes not in `accIds`, update hair pressing, and sync shader uniforms.
 * Idempotent: calling twice with the same ids changes nothing. Never mounts two hats. Safe after dispose().
 */
export function mountAccessories(person, accIds) {
  if (!person || typeof person !== 'object') return;
  const ids = normalizeIds(accIds);

  if (person.material) applyWearShader(person.material, ids);

  const st = getState(person);
  let wantHat = null;
  let wantScarf = null;
  let wantElfShoes = false;
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    if (!wantHat && HAT_IDS.has(id)) wantHat = id;
    else if (!wantScarf && SCARF_IDS.has(id)) wantScarf = id;
    else if (id === 'elf-shoes') wantElfShoes = true;
  }

  const head = person.bones?.head || null;

  // --- Hat (at most one) ---
  const hatStillMounted = Boolean(wantHat && st.hatId === wantHat && st.hatMesh && st.hatMesh.parent === head);
  if (st.hatId !== wantHat || (wantHat && !hatStillMounted)) {
    if (st.hatMesh) {
      unholdFromFade(person, st.hatMesh);
      st.hatMesh.removeFromParent();
      st.hatMesh = null;
      st.hatId = null;
    }
    if (wantHat && head) {
      // Clear any legacy hats.js mesh so two hats are never mounted simultaneously.
      if (person.hat) {
        try { setHat(person, 'none'); } catch { /* safe on fake/disposed person */ }
      }
      let fit = null;
      if (person.lod0?.skeleton) {
        try {
          const fits = person.hatFits?.[wantHat] ? person.hatFits : fitHats(person);
          fit = fits?.[wantHat] || null;
        } catch { fit = null; }
      }
      // Press hair under Santa hat and Snowflake Beanie; Antlers press no hair.
      try {
        wearGeometry(person, PRESS_HAIR_HATS.has(wantHat) && fit ? wantHat : null);
      } catch { /* safe on fake/disposed person */ }

      const mesh = new THREE.Mesh(getAccessoryGeometry(wantHat), getAccessoryMaterial());
      mesh.name = 'wd-' + wantHat;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.userData.wdAcc = wantHat;
      if (fit) {
        mesh.position.copy(fit.position);
        mesh.quaternion.copy(fit.quaternion);
        mesh.scale.copy(fit.scale);
      } else {
        mesh.position.set(0, 0.12, 0);
        mesh.quaternion.identity();
        mesh.scale.set(0.092, 0.105, 0.105);
      }
      head.add(mesh);
      holdOrShow(person, mesh);
      st.hatId = wantHat;
      st.hatMesh = mesh;
    } else {
      try { wearGeometry(person, null); } catch { /* safe on fake/disposed person */ }
    }
  }

  // --- Elf-shoe curled toes (1 per foot, LOD 0 only) ---
  const lBone = person.bones?.lToe || person.bones?.lFoot || null;
  const rBone = person.bones?.rToe || person.bones?.rFoot || null;
  const targetFeet = [];
  if (lBone) targetFeet.push(['l', lBone]);
  if (rBone) targetFeet.push(['r', rBone]);

  const toesStillMounted =
    wantElfShoes &&
    st.elfShoes &&
    st.toeMeshes.length === targetFeet.length &&
    st.toeMeshes.every((m, idx) => m.parent === targetFeet[idx][1]);

  if (st.elfShoes !== wantElfShoes || (wantElfShoes && !toesStillMounted)) {
    for (const m of st.toeMeshes) {
      unholdFromFade(person, m);
      m.removeFromParent();
    }
    st.toeMeshes = [];
    st.elfShoes = false;

    if (wantElfShoes && targetFeet.length) {
      const geo = getAccessoryGeometry('elf-shoes');
      const mat = getAccessoryMaterial();
      const effectiveLod = st.lod !== null ? st.lod : (Number.isFinite(person.lod) && person.lod >= 0 ? person.lod : 0);
      for (const [side, bone] of targetFeet) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = 'wd-elf-shoes';
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.userData.wdAcc = 'elf-shoes';
        mesh.userData.wdSide = side;
        mesh.userData.wdNearOnly = true;
        placeToeMesh(person, side, bone, mesh);
        bone.add(mesh);
        if (effectiveLod >= 1) mesh.visible = false;
        else holdOrShow(person, mesh);
        st.toeMeshes.push(mesh);
      }
      st.elfShoes = true;
    }
  }

  // --- Scarf (at most one, mounted on spine2 clearing backpack) ---
  const spine2 = person.bones?.spine2 || person.bones?.neck || null;
  const scarfStillMounted = Boolean(wantScarf && st.scarfId === wantScarf && st.scarfMesh && st.scarfMesh.parent === spine2);
  if (st.scarfId !== wantScarf || (wantScarf && !scarfStillMounted)) {
    if (st.scarfMesh) {
      unholdFromFade(person, st.scarfMesh);
      st.scarfMesh.removeFromParent();
      st.scarfMesh = null;
      st.scarfId = null;
    }
    if (wantScarf && spine2) {
      const mesh = new THREE.Mesh(getAccessoryGeometry(wantScarf), getAccessoryMaterial());
      mesh.name = 'wd-' + wantScarf;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.userData.wdAcc = wantScarf;
      const bodyMesh = person?.lod0 || person?.meshes?.[0];
      const j2s = bodyMesh?.skeleton ? boneToStanding(person, spine2, bodyMesh, _mA) : null;
      if (j2s) {
        let dx = 0, dy = 0.165, dz = 0;
        const neck = person.bones?.neck;
        if (neck && neck !== spine2) {
          const si = bodyMesh.skeleton.bones.indexOf(spine2);
          const ni = bodyMesh.skeleton.bones.indexOf(neck);
          if (si >= 0 && ni >= 0 && bodyMesh.skeleton.boneInverses[si] && bodyMesh.skeleton.boneInverses[ni]) {
            if (person.rig?.updateMatrix) person.rig.updateMatrix();
            const rigMat = person.rig?.matrix || _mC.identity();
            const spP = _mB.copy(bodyMesh.skeleton.boneInverses[si]).invert().premultiply(rigMat);
            const sx = spP.elements[12], sy = spP.elements[13], sz = spP.elements[14];
            const nkP = _mB.copy(bodyMesh.skeleton.boneInverses[ni]).invert().premultiply(rigMat);
            dx = nkP.elements[12] - sx;
            dy = nkP.elements[13] - sy - 0.020;
            dz = nkP.elements[14] - sz;
          }
        }
        _mB.makeTranslation(dx, dy, dz).premultiply(_mC.copy(j2s).invert());
        _mB.decompose(mesh.position, mesh.quaternion, mesh.scale);
      } else {
        mesh.position.set(0, 0.165, 0);
        mesh.quaternion.identity();
        mesh.scale.set(1, 1, 1);
      }
      spine2.add(mesh);
      holdOrShow(person, mesh);
      st.scarfId = wantScarf;
      st.scarfMesh = mesh;
    }
  }

  person.wardrobeMeshes = [st.hatMesh, st.scarfMesh, ...st.toeMeshes].filter(Boolean);
}

/**
 * Show near-only accessory meshes (elf-shoe toes) at LOD 0 and hide them at LOD 1.
 * Hats stay visible at both LOD levels (respecting fade-in).
 */
export function setAccessoryLod(person, lod) {
  if (!person || typeof person !== 'object') return;
  const st = getState(person);
  const far = Number(lod) >= 1;
  st.lod = far ? 1 : 0;
  for (const m of st.toeMeshes) {
    if (far) {
      m.visible = false;
      unholdFromFade(person, m);
    } else {
      holdOrShow(person, m);
    }
  }
}
