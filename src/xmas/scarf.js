// Wearable Festive Winter Scarf cosmetic (1 merged vertex-colored mesh = 1 draw call).
// Mounts cleanly onto both realistic Rocketbox bodies (async-loaded, cm-scaled Bip01_Spine2)
// and classic Student / Adventurer skeletons (m-scaled bSpine), with zero floating or crashes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const _col = new THREE.Color();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _pNeck = new THREE.Vector3();
const _pSpine = new THREE.Vector3();
const _mA = new THREE.Matrix4();
const _mB = new THREE.Matrix4();
const _mC = new THREE.Matrix4();

function colorize(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  _col.setHex(hex);
  for (let i = 0; i < pos.count; i++) {
    colors[i * 3] = _col.r;
    colors[i * 3 + 1] = _col.g;
    colors[i * 3 + 2] = _col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  return g;
}

/**
 * Build the knitted Festive Winter Scarf geometry in standing meter frame:
 *   origin (0, 0, 0) = neck base center, +x right, +y up, -z chest front, +z back.
 * Crimson knit with warm cream & gold holiday stripes and fringed draped front tails.
 */
export function buildWearableScarfGeometry() {
  const parts = [];
  const CRIMSON = 0xa81d2a;
  const CRIMSON_DARK = 0x7d131e;
  const CREAM = 0xf4ece0;
  const GOLD = 0xd9a841;

  // 1. Cozy ribbed knitted collar ring wrapping around neck base (clears jackets/collars on all 16 bodies)
  {
    const ring = new THREE.TorusGeometry(0.106, 0.041, 6, 14);
    ring.rotateX(Math.PI / 2);
    const pos = ring.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const a = Math.atan2(z, x);
      const rib = 1 + 0.045 * Math.cos(a * 16);
      // Slight elliptical shoulder fit: wider in X, cozy forward dip in front (-z), clear back (+z)
      x *= 1.07 * rib;
      z *= 1.05 * rib;
      y = y * 1.15 - (z < 0 ? 0.012 * Math.min(1, -z / 0.14) : 0);
      pos.setXYZ(i, x, y + 0.008, z + 0.004);
    }
    ring.computeVertexNormals();
    const g = ring.toNonIndexed();
    g.deleteAttribute('uv');
    const p = g.getAttribute('position');
    const c = new Float32Array(p.count * 3);
    const cMain = new THREE.Color(CRIMSON);
    const cDark = new THREE.Color(CRIMSON_DARK);
    const cCream = new THREE.Color(CREAM);
    const cGold = new THREE.Color(GOLD);
    for (let i = 0; i < p.count; i++) {
      const py = p.getY(i);
      const ang = Math.atan2(p.getZ(i), p.getX(i));
      const stripe = Math.abs(py - 0.012) < 0.010 && Math.cos(ang * 4) > 0.25;
      const trim = py < -0.022 || py > 0.040;
      const pick = stripe ? cGold : trim ? cCream : (Math.cos(ang * 16) > 0 ? cMain : cDark);
      c[i * 3] = pick.r;
      c[i * 3 + 1] = pick.g;
      c[i * 3 + 2] = pick.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts.push(g);
    ring.dispose();
  }

  // 2. Soft draped knot at front-right collarbone
  {
    const knot = new THREE.SphereGeometry(0.048, 8, 6);
    knot.scale(1.18, 0.92, 0.78);
    knot.translate(0.048, -0.026, -0.142);
    parts.push(colorize(knot, CRIMSON_DARK));
    knot.dispose();
  }

  // 3. Two knitted tails draping smoothly forward over the chest (clearing chestFrontZ = -0.18 m)
  const addTail = (x0, x1, yTop, yBot, zTop, zBot, width, thick, tiltZ) => {
    const segs = 5;
    const len = yTop - yBot;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const tm = (t0 + t1) * 0.5;
      const h = len / segs + 0.004;
      const b = new THREE.BoxGeometry(width * (0.94 + 0.14 * tm), h, thick);
      const px = x0 + (x1 - x0) * tm;
      const py = yTop - len * tm;
      // Curve gently outward over the upper chest, then hang cleanly downward
      const bulge = Math.sin(tm * Math.PI) * 0.018;
      const pz = zTop + (zBot - zTop) * tm - bulge;
      const pitchX = Math.atan2(zBot - zTop, len) * 0.7;
      b.rotateX(pitchX);
      b.rotateZ(tiltZ);
      b.translate(px, py, pz);
      const hex = i === 3 ? CREAM : i === 4 ? GOLD : (i % 2 === 0 ? CRIMSON : CRIMSON_DARK);
      parts.push(colorize(b, hex));
      b.dispose();
    }
    // 3 cute fringe tassels along bottom edge
    for (const fx of [-0.32, 0, 0.32]) {
      const f = new THREE.BoxGeometry(0.011, 0.036, 0.010);
      f.rotateZ(tiltZ);
      f.translate(x1 + fx * width, yBot - 0.016, zBot - 0.002);
      parts.push(colorize(f, CREAM));
      f.dispose();
    }
  };

  // Longer primary front-right tail + shorter layered front tail
  addTail(0.052, 0.068, -0.042, -0.275, -0.156, -0.188, 0.072, 0.022, 0.06);
  addTail(0.016, -0.012, -0.048, -0.215, -0.158, -0.186, 0.064, 0.020, -0.09);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Compute bind-pose standing-frame -> bone-local matrix for a Rocketbox bone (same method as src/real/people/hats.js).
 * Independent of current animation pose or fade-in scale.
 */
function rocketboxStandingToBone(person, bone, mesh) {
  const bi = mesh.skeleton.bones.indexOf(bone);
  if (bi < 0) return null;
  person.rig.updateMatrix();
  _mA.copy(mesh.skeleton.boneInverses[bi]).invert().premultiply(person.rig.matrix);
  _mA.decompose(_p, _q, _s);
  _s.set(1, 1, 1);
  for (let o = bone; o && o !== person.object; o = o.parent) _s.multiply(o.scale);
  // jointToStanding: rotates bone local axes to standing orientation and scales by cumulative rig scale (0.01)
  _mB.compose(_p.set(0, 0, 0), _q, _s);
  return _mB.clone().invert();
}

/** Compute bind-pose standing position of `bone` in `person.object` coordinates (metres). */
function rocketboxBindPos(person, bone, mesh, out) {
  const bi = mesh.skeleton.bones.indexOf(bone);
  if (bi < 0) return false;
  person.rig.updateMatrix();
  _mA.copy(mesh.skeleton.boneInverses[bi]).invert().premultiply(person.rig.matrix);
  out.setFromMatrixPosition(_mA);
  return true;
}

/**
 * Create a self-managing wearable Festive Winter Scarf controller that attaches cleanly
 * to the player's avatar (both async/swappable realistic `real` bodies and classic avatars).
 */
export function createAvatarScarfController(engine) {
  const geo = buildWearableScarfGeometry();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'xmas_avatar_scarf';
  mesh.visible = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  let equipped = false;
  let mountedTarget = null; // last Person instance or classic SkinnedMesh / Group mounted onto
  let disposed = false;

  const triangles = Math.round((geo.getAttribute('position')?.count || 0) / 3);

  function detach() {
    if (mesh.parent) mesh.parent.remove(mesh);
    mountedTarget = null;
  }

  function mountOnRealPerson(person) {
    const spine2 = person.bones?.spine2 || person.bones?.neck || null;
    const neck = person.bones?.neck || spine2;
    const bodyMesh = person.lod0 || person.meshes?.[0] || null;
    if (!spine2 || !bodyMesh?.skeleton) return false;

    const standToBone = rocketboxStandingToBone(person, spine2, bodyMesh);
    if (!standToBone) return false;

    // Position scarf origin at the wearer's collarbone / neck base relative to spine2 in standing metres
    let dx = 0;
    let dy = 0.165;
    let dz = 0.0;
    if (neck && neck !== spine2 && rocketboxBindPos(person, spine2, bodyMesh, _pSpine) && rocketboxBindPos(person, neck, bodyMesh, _pNeck)) {
      dx = _pNeck.x - _pSpine.x;
      dy = (_pNeck.y - _pSpine.y) - 0.020;
      dz = (_pNeck.z - _pSpine.z);
    }

    _mC.makeTranslation(dx, dy, dz);
    _mC.premultiply(standToBone);
    _mC.decompose(mesh.position, mesh.quaternion, mesh.scale);
    spine2.add(mesh);
    mesh.visible = equipped;
    mesh.updateMatrixWorld(true);
    mountedTarget = person;
    return true;
  }

  function mountOnClassicAvatar(avatarObj) {
    let skinned = null;
    avatarObj.traverse((o) => {
      if (!skinned && o.isSkinnedMesh && o.skeleton?.bones?.length >= 3) skinned = o;
    });
    const spineBone = skinned?.skeleton?.bones?.[2] || null;
    if (spineBone) {
      // Classic StudentAvatar & Adventurer: bSpine is at y=0.97 m, bHead is +0.48 m above bSpine, neck collar at +0.44 m
      mesh.position.set(0, 0.44, 0.0);
      mesh.quaternion.identity();
      mesh.scale.set(1.06, 1.0, 1.06);
      spineBone.add(mesh);
      mesh.visible = equipped;
      mesh.updateMatrixWorld(true);
      mountedTarget = spineBone;
      return true;
    }
    // Safe fallback if a stub avatar has no skeleton
    mesh.position.set(0, 1.41, 0);
    mesh.quaternion.identity();
    mesh.scale.set(1, 1, 1);
    avatarObj.add(mesh);
    mesh.visible = equipped;
    mountedTarget = avatarObj;
    return true;
  }

  function sync() {
    if (disposed) return false;
    const avatarObj = engine?.avatar?.object;
    if (!avatarObj) return false;

    mesh.visible = equipped;
    if (!equipped) return false;

    const rp = avatarObj.userData?.realPeople;
    if (rp) {
      const person = typeof rp.person === 'function' ? rp.person() : null;
      if (!person) {
        // Real body is still streaming asynchronously — wait safely without crashing or floating
        if (mesh.parent) detach();
        return false;
      }
      if (person !== mountedTarget || !mesh.parent) {
        detach();
        return mountOnRealPerson(person);
      }
      return true;
    }

    // Classic avatar (also handles seamless student <-> adventurer style swaps!)
    let skinned = null;
    avatarObj.traverse((o) => {
      if (!skinned && o.isSkinnedMesh && o.skeleton?.bones?.length >= 3) skinned = o;
    });
    const wantTarget = skinned?.skeleton?.bones?.[2] || avatarObj;
    if (wantTarget !== mountedTarget || !mesh.parent) {
      detach();
      return mountOnClassicAvatar(avatarObj);
    }
    return true;
  }

  return {
    mesh,
    triangles,
    setEquipped(on) {
      equipped = Boolean(on);
      mesh.visible = equipped;
      if (equipped) sync();
    },
    get equipped() {
      return equipped;
    },
    get mounted() {
      return Boolean(equipped && mesh.parent);
    },
    setShadow(cast) {
      mesh.castShadow = Boolean(cast);
    },
    sync,
    dispose() {
      if (disposed) return;
      disposed = true;
      detach();
      geo.dispose();
      mat.dispose();
    },
  };
}
