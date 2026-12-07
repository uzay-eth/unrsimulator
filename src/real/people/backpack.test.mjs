// The student's backpack (backpack.js) on every body: one mesh and one draw, sound geometry facing out, a pack that
// rests behind the spine with its straps over both shoulders and close to the body, a fit measured once per body that
// no wearer's place, turn or size can spoil, shared geometry and material that a person's dispose leaves alone, and a
// middling fit for a body with nothing to measure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { THREE, loadAsset, makePerson, readIndex } from './tools/node-rig.mjs';
import { attachBackpack, measureTorso, PACK_COLOURS } from './backpack.js';

const index = await readIndex();
const LEVELS = [[true, 'full'], [false, 'far']];
const TOP = 0.23; // the pack's top in its own frame (backpack.js)
const SLATE = 0x3b4452;

const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
const spineOf = (p) => p.bones.spine2.getWorldPosition(new THREE.Vector3());
/** the pack's points as worn (a person at the origin: world = the person's frame) */
function packPoints(p) {
  p.object.updateMatrixWorld(true);
  const pos = p.backpack.geometry.getAttribute('position'), out = [];
  for (let i = 0; i < pos.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(p.backpack.matrixWorld));
  return out;
}
const range = (g, name) => { const [f, k] = g.userData.parts[name]; return [f, f + k]; };
/** the body's own surface as posed (no head or hair: the atlas's other half), as triangles */
function bodyTriangles(p) {
  const mesh = p.lod0, g = mesh.geometry, pos = g.getAttribute('position'), uv = g.getAttribute('uv'), ix = g.index.array;
  p.object.updateMatrixWorld(true); mesh.skeleton.update();
  const P = [];
  for (let i = 0; i < pos.count; i++) P.push(mesh.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(pos, i)).applyMatrix4(mesh.matrixWorld));
  const T = [];
  for (let t = 0; t < ix.length; t += 3) if (uv.getX(ix[t]) < 0.5) T.push(new THREE.Triangle(P[ix[t]], P[ix[t + 1]], P[ix[t + 2]]));
  return T;
}
/** signed distance of `q` from the nearest of `T` (+ outside, along that triangle's own facing) */
function signedDistance(T, q) {
  let best = Infinity, bt = null;
  for (const t of T) { t.closestPointToPoint(q, m); const d = m.distanceToSquared(q); if (d < best) { best = d; bt = t; c.copy(m); } }
  bt.getNormal(n);
  return Math.sign(n.dot(v.copy(q).sub(c)) || 1) * Math.sqrt(best);
}

test('backwards compatible: the eight pack colours, attachBackpack(object, spineBone, hex, depth = 0.13, body = null), measureTorso exported', () => {
  assert.deepEqual(PACK_COLOURS, [0x24303f, 0x1d1f22, 0x4a4f57, 0x5b2a26, 0x3e4a35, 0x1f3a5f, 0x6b6f75, 0x2d2a3a]);
  assert.equal(attachBackpack.length, 3, 'depth and body stay optional');
  assert.equal(typeof measureTorso, 'function');
});

test('on all 16 bodies, both detail levels: one mesh and one draw, finite points and normals, sound bounds, no sliver, every part facing out', async () => {
  for (const meta of index.people) for (const [full, lvl] of LEVELS) {
    const p = makePerson(await loadAsset(meta.id, { full }), { backpack: SLATE });
    const tag = `${meta.id} ${lvl}`, packs = [];
    p.object.traverse((o) => { if (o.name === 'backpack') packs.push(o); });
    assert.equal(packs.length, 1, `${tag}: one backpack`);
    assert.equal(packs[0], p.backpack);
    const g = p.backpack.geometry, mat = p.backpack.material;
    assert.ok(p.backpack.isMesh && !p.backpack.isSkinnedMesh && !Array.isArray(mat) && g.groups.length <= 1, `${tag}: one plain mesh, one material, one draw`);
    assert.ok(mat.vertexColors, `${tag}: the darker parts are vertex colours`);
    for (const name of ['position', 'normal', 'color']) for (const x of g.getAttribute(name).array) assert.ok(Number.isFinite(x), `${tag}: a ${name} is not finite`);
    const nor = g.getAttribute('normal');
    for (let i = 0; i < nor.count; i++) assert.ok(Math.abs(v.fromBufferAttribute(nor, i).length() - 1) < 1e-3, `${tag}: normal ${i} is not of unit length`);
    g.computeBoundingBox(); g.computeBoundingSphere();
    const size = g.boundingBox.getSize(new THREE.Vector3());
    assert.ok(size.x > 0.25 && size.x < 0.5 && size.y > 0.45 && size.y < 0.7 && size.z > 0.3 && size.z < 0.55, `${tag}: bounding box ${size.toArray().map((q) => q.toFixed(2))}`);
    assert.ok(g.boundingSphere.radius > 0.25 && g.boundingSphere.radius < 0.5, `${tag}: bounding sphere ${g.boundingSphere.radius}`);
    assert.deepEqual(Object.keys(g.userData.parts), ['main', 'pocket', 'zip', 'pocketZip', 'loop', 'back', 'padL', 'webL', 'padR', 'webR']);

    const pos = g.getAttribute('position'), ix = g.index.array, partOf = (i) => Object.entries(g.userData.parts).find(([, [f, k]]) => i >= f && i < f + k)[0];
    // the straps' ring centres (the webbing is a tube: rings of 5 points) and a point inside each pad's loop
    const rings = {};
    for (const side of ['webL', 'webR']) { const [f, e] = range(g, side); rings[side] = []; for (let i = f; i < e; i += 5) { const r = new THREE.Vector3(); for (let k = 0; k < 4; k++) r.add(v.fromBufferAttribute(pos, i + k)); rings[side].push(r.multiplyScalar(0.25)); } }
    const bad = {}, faces = {};
    for (let t = 0; t < ix.length; t += 3) {
      a.fromBufferAttribute(pos, ix[t]); b.fromBufferAttribute(pos, ix[t + 1]); c.fromBufferAttribute(pos, ix[t + 2]);
      const part = partOf(ix[t]);
      assert.equal(partOf(ix[t + 1]), part); assert.equal(partOf(ix[t + 2]), part);
      n.subVectors(b, a).cross(v.subVectors(c, a));
      assert.ok(n.length() / 2 > 1e-8, `${tag}: a sliver in the ${part} (area ${n.length() / 2})`);
      n.normalize(); m.copy(a).add(b).add(c).multiplyScalar(1 / 3);
      let away; // the point the face must look away from
      if (part === 'main' || part === 'zip') away = new THREE.Vector3(0, Math.min(0.18, Math.max(-0.16, m.y)), -0.02);
      else if (part === 'pocket' || part === 'pocketZip') away = new THREE.Vector3(0, Math.min(0, Math.max(-0.14, m.y)), 0.065);
      else if (part === 'loop') { const o = new THREE.Vector3(0, TOP - 0.012, 0.02), d = m.clone().sub(o); d.z = 0; away = o.addScaledVector(d.normalize(), 0.028); }
      else if (part === 'back') away = m.clone().setZ(m.z + 1);
      else if (part.startsWith('web')) away = rings[part].reduce((q, r) => (r.distanceTo(m) < q.distanceTo(m) ? r : q));
      else continue; // the pads: against the body, below
      faces[part] = (faces[part] || 0) + 1;
      if (!(n.dot(m.sub(away)) > 0)) bad[part] = (bad[part] || 0) + 1;
    }
    assert.deepEqual(bad, {}, `${tag}: faces looking into their part (of ${JSON.stringify(faces)})`);
  }
});

test('on all 16 bodies, both detail levels, standing as built: the pack rests behind the spine, the straps run over both shoulders close to the body and face away from it', async () => {
  for (const meta of index.people) for (const [full, lvl] of LEVELS) {
    const p = makePerson(await loadAsset(meta.id, { full }), { backpack: SLATE });
    const tag = `${meta.id} ${lvl}`, o = spineOf(p), P = packPoints(p), g = p.backpack.geometry;
    const fit = measureTorso(p.object, p.bones.spine2, p.lod0);
    assert.ok(fit.depth >= 0.06 && fit.depth <= 0.14, `${tag}: the back measured ${fit.depth} behind the joint`);
    // the sack: wholly behind the spine joint, centred on it, hanging under it
    let x0 = Infinity, x1 = -Infinity;
    for (const part of ['main', 'pocket', 'zip', 'pocketZip', 'loop', 'back']) {
      const [f, e] = range(g, part);
      for (let i = f; i < e; i++) {
        assert.ok(P[i].z - o.z > fit.depth - 0.001, `${tag}: the ${part} reaches ${(P[i].z - o.z).toFixed(3)} behind the joint, in front of the back panel`);
        assert.ok(P[i].distanceTo(o) < 0.5, `${tag}: the ${part} is ${P[i].distanceTo(o).toFixed(2)} m from the joint`);
        x0 = Math.min(x0, P[i].x - o.x); x1 = Math.max(x1, P[i].x - o.x);
      }
    }
    assert.ok(Math.abs(x0 + x1) < 0.01, `${tag}: the sack is off centre (${x0.toFixed(3)} .. ${x1.toFixed(3)})`);

    const near = bodyTriangles(p).filter((t) => t.a.distanceTo(o) < 0.6);
    for (const [s, pad, web] of [[-1, 'padL', 'webL'], [1, 'padR', 'webR']]) {
      const [f, e] = range(g, pad), rows = (e - f) / 5, mid = [];
      for (let r = 0; r < rows; r++) mid.push(P[f + r * 5].clone().add(P[f + r * 5 + 4]).multiplyScalar(0.5)); // the underside's middle
      for (let i = f; i < e; i++) assert.ok((P[i].x - o.x) * s > 0.03, `${tag}: the ${pad} crosses to the other shoulder`);
      const top = Math.max(...mid.map((q) => q.y - o.y)), front = Math.min(...mid.map((q) => q.z - o.z));
      assert.ok(top > 0.1 && top < 0.35, `${tag}: the ${pad} tops out ${top.toFixed(3)} above the joint (over the shoulder)`);
      assert.ok(front < -0.05, `${tag}: the ${pad} ends ${front.toFixed(3)} from the joint: it does not come down the chest`);
      let length = 0; for (let r = 1; r < rows; r++) length += mid[r].distanceTo(mid[r - 1]);
      assert.ok(length > 0.3 && length < 0.8, `${tag}: the ${pad} is ${length.toFixed(2)} m long`);
      // close to the body: pulled tight, it bridges hollows but neither sinks into the body nor stands off it
      const d = mid.slice(1, -1).map((q) => signedDistance(near, q));
      const deep = d.filter((x) => x < -0.01).length, worst = Math.min(...d), off = Math.max(...d);
      assert.ok(worst > -0.035 && deep <= 2, `${tag}: the ${pad} goes into the body (${deep} rows deeper than 1 cm, worst ${(worst * 100).toFixed(1)} cm)`);
      assert.ok(off < 0.045, `${tag}: the ${pad} stands ${(off * 100).toFixed(1)} cm off the body`);
      // and it faces away from the body: every face looks the way its row's ridge stands off the underside, and every
      // ridge looks out of the loop the strap makes round the shoulder (from the back, over the top, down the chest)
      const ix = g.index.array, iv = (k) => P[ix[k]], ridge = (r) => P[f + r * 5 + 2].clone().sub(mid[r]);
      for (let t = 0; t < ix.length; t += 3) {
        if (ix[t] < f || ix[t] >= e) continue;
        n.subVectors(iv(t + 1), iv(t)).cross(v.subVectors(iv(t + 2), iv(t)));
        const r = Math.floor((Math.min(ix[t], ix[t + 1], ix[t + 2]) - f) / 5);
        assert.ok(n.dot(ridge(r)) > 0, `${tag}: a face of the ${pad} (row ${r}) looks into the strap`);
      }
      const inside = mid.reduce((q, r) => q.add(r), new THREE.Vector3()).multiplyScalar(1 / rows); inside.y -= 0.05;
      for (let r = 1; r < rows - 1; r++) {
        const outward = mid[r].clone().sub(inside); outward.x = 0;
        assert.ok(ridge(r).dot(outward) > 0, `${tag}: the ${pad}'s ridge looks into the shoulder at row ${r}`);
      }
      // the webbing: from the pad's end round the ribs to the pack's lower corner on the same side
      const [wf, we] = range(g, web);
      for (let i = wf; i < we; i++) assert.ok((P[i].x - o.x) * s > 0.04 && P[i].distanceTo(o) < 0.5, `${tag}: the ${web} strays`);
    }
  }
});

test('on all 16 bodies, both detail levels: the straps lie on the middle of the shoulders (clear of the neck and the collar, inside the arm\'s joint) and on the chest, neither standing off it nor sinking into it', async () => {
  for (const meta of index.people) for (const [full, lvl] of LEVELS) {
    const p = makePerson(await loadAsset(meta.id, { full }), { backpack: SLATE });
    const tag = `${meta.id} ${lvl}`, o = spineOf(p), P = packPoints(p), g = p.backpack.geometry;
    const fit = measureTorso(p.object, p.bones.spine2, p.lod0), near = bodyTriangles(p).filter((t) => t.a.distanceTo(o) < 0.6);
    for (const [s, pad, side] of [[-1, 'padL', fit.sides[0]], [1, 'padR', fit.sides[1]]]) {
      // the lane: two thirds of the way out to the ribs or so, never back by the neck (the old lane was 0.085..0.11)
      assert.ok(side.x >= 0.1 && side.x <= 0.145 && side.x / side.flank > 0.58 && side.x / side.flank < 0.92, `${tag}: the ${pad}'s lane is ${side.x.toFixed(3)} out (${(side.x / side.flank).toFixed(2)} of the flank)`);
      const arm = (s < 0 ? p.bones.lUpper : p.bones.rUpper).getWorldPosition(new THREE.Vector3()).sub(o);
      const [f, e] = range(g, pad), rows = (e - f) / 5, under = [];
      // each row's underside middle: from the top of its ridge back along the strap's normal by its thickness (the
      // undersides of the edges stand at the bend, the shoulders of the ridge at 0.85 of the thickness + 0.5625 bend)
      for (let r = 0; r < rows; r++) {
        const bot = P[f + r * 5].clone().add(P[f + r * 5 + 4]).multiplyScalar(0.5), mid = P[f + r * 5 + 1].clone().add(P[f + r * 5 + 3]).multiplyScalar(0.5), top = P[f + r * 5 + 2];
        const nrm = top.clone().sub(bot).normalize(), hb = bot.clone().sub(top).dot(nrm), thick = (mid.clone().sub(top).dot(nrm) - 0.5625 * hb) / 0.4125;
        under.push(top.clone().addScaledVector(nrm, -thick).sub(o));
      }
      const crest = Math.max(...under.map((q) => q.y));
      let inner = Infinity, outer = -Infinity;
      for (let r = 0; r < rows; r++) if (under[r].y > crest - 0.03) for (let k = 0; k < 5; k++) { const x = (P[f + r * 5 + k].x - o.x) * s; inner = Math.min(inner, x); outer = Math.max(outer, x); }
      assert.ok(inner > 0.07, `${tag}: over the shoulder the ${pad} comes ${inner.toFixed(3)} from the middle: against the neck`);
      assert.ok(outer < Math.abs(arm.x) - 0.03, `${tag}: over the shoulder the ${pad} reaches ${outer.toFixed(3)} out, over the arm's joint at ${Math.abs(arm.x).toFixed(3)}`);
      // on the shoulder and down the chest it lies on the body: at most 3 cm off it anywhere (1.8 cm on m04 and f12, the
      // two the old straps stood 4..6 cm off), and nowhere more than 1.5 cm into it
      const limit = meta.id === 'm04' || meta.id === 'f12' ? 0.018 : 0.03;
      for (let r = 1; r < rows - 1; r++) {
        const q = under[r], onTop = q.y > crest - 0.06, onChest = !onTop && q.z < -0.04;
        if (!onTop && !onChest) continue;
        const d = signedDistance(near, q.clone().add(o));
        assert.ok(d < limit, `${tag}: the ${pad} stands ${(d * 100).toFixed(1)} cm off the ${onTop ? 'shoulder' : 'chest'} (row ${r})`);
        assert.ok(d > -0.015, `${tag}: the ${pad} goes ${(-d * 100).toFixed(1)} cm into the ${onTop ? 'shoulder' : 'chest'} (row ${r})`);
      }
    }
  }
});

test('a pack moves with the torso in every pose: walking, running, sitting, scooping, throwing (finite, carried by the spine as built)', async () => {
  const poses = {
    walk: (p) => { for (let i = 0; i < 60; i++) { p.object.position.z -= 3.6 / 60; p.update(1 / 60, { speed: 3.6, grounded: true }); } },
    run: (p) => { for (let i = 0; i < 60; i++) { p.object.position.z -= 7.2 / 60; p.update(1 / 60, { speed: 7.2, grounded: true }); } },
    sit: (p) => { for (let i = 0; i < 90; i++) p.update(1 / 60, { speed: 0, grounded: true, emote: 'sit' }); },
    scoop: (p) => { p.update(1 / 60, { speed: 0, grounded: true }); p.playOneShot('scoop'); for (let i = 0; i < 48; i++) p.update(1 / 60, { speed: 0, grounded: true }); },
    throw: (p) => { p.update(1 / 60, { speed: 0, grounded: true }); p.playOneShot('throw'); for (let i = 0; i < 25; i++) p.update(1 / 60, { speed: 0, grounded: true }); },
  };
  for (const meta of index.people) {
    const asset = await loadAsset(meta.id);
    for (const [name, run] of Object.entries(poses)) {
      const p = makePerson(asset, { backpack: PACK_COLOURS[1] }), built = p.backpack.matrix.clone();
      run(p);
      assert.equal(p.backpack.parent, p.bones.spine2, `${meta.id} ${name}: the pack hangs on the upper spine`);
      assert.ok(p.backpack.matrix.equals(built), `${meta.id} ${name}: the pack slid on the spine`);
      for (const q of packPoints(p)) assert.ok(Number.isFinite(q.x + q.y + q.z), `${meta.id} ${name}: a point of the pack is not finite`);
      const o = spineOf(p), centre = new THREE.Vector3().setFromMatrixPosition(p.backpack.matrixWorld);
      assert.ok(centre.distanceTo(o) < 0.25, `${meta.id} ${name}: the pack is ${centre.distanceTo(o).toFixed(2)} m from the spine`);
    }
  }
});

/** a body of its own for the fit cache: the same mesh drawing from a copy of its geometry (the cache key) */
function ownBody(p) { p.lod0.geometry = p.lod0.geometry.clone(); return p.lod0; }
function sameFit(x, y, tag) {
  assert.ok(Math.abs(x.depth - y.depth) < 1e-6, `${tag}: depth ${x.depth} != ${y.depth}`);
  for (let k = 0; k < 2; k++) {
    const s = x.sides[k], t = y.sides[k];
    for (const key of ['s', 'x', 'slope', 'flank']) assert.ok(Math.abs(s[key] - t[key]) < 1e-6, `${tag}: ${key} ${s[key]} != ${t[key]}`);
    assert.equal(s.path.length, t.path.length, `${tag}: the strap's outline`);
    s.path.forEach(([z, y2], i) => assert.ok(Math.abs(z - t.path[i][0]) < 1e-6 && Math.abs(y2 - t.path[i][1]) < 1e-6, `${tag}: outline point ${i}`));
  }
}
/** the pack's frame in the person's frame */
const packInPerson = (p) => { p.object.updateMatrixWorld(true); return new THREE.Matrix4().copy(p.object.matrixWorld).invert().multiply(p.backpack.matrixWorld); };

test('the fit is the body\'s, not the first wearer\'s: a person at no size, half size or twice the size, moved, turned and parented, measures and wears the pack as one at the origin does', async () => {
  for (const id of ['m17', 'f08']) for (const [full, lvl] of LEVELS) {
    const asset = await loadAsset(id, { full });
    // the reference: a person at the origin, on a geometry of its own (so its fit is measured here)
    const ref = makePerson(asset), refFit = measureTorso(ref.object, ref.bones.spine2, ownBody(ref));
    ref.backpack = attachBackpack(ref.object, ref.bones.spine2, SLATE, 0.095, ref.lod0);
    const want = packInPerson(ref);
    for (const k of [0, 0.5, 2]) {
      const tag = `${id} ${lvl} at scale ${k}`;
      const p = makePerson(asset), body = ownBody(p), holder = new THREE.Group();
      holder.position.set(-40, 3, 12); holder.rotation.set(0.2, -1.3, 0.1); holder.scale.setScalar(1.7); holder.add(p.object);
      p.object.position.set(5, 0.4, -7); p.object.rotation.set(0, 2.4, 0.15); p.object.scale.setScalar(k);
      const pack = attachBackpack(p.object, p.bones.spine2, SLATE, 0.095, body);
      sameFit(measureTorso(p.object, p.bones.spine2, body), refFit, tag);
      assert.equal(pack.parent, p.bones.spine2);
      for (const x of [...pack.position.toArray(), ...pack.quaternion.toArray(), ...pack.scale.toArray()]) assert.ok(Number.isFinite(x), `${tag}: the pack's place is not finite`);
      // back at the origin and full size, it sits where the reference's does
      holder.remove(p.object); p.object.position.set(0, 0, 0); p.object.rotation.set(0, 0, 0); p.object.scale.setScalar(1);
      p.backpack = pack;
      const got = packInPerson(p);
      got.elements.forEach((x, i) => assert.ok(Math.abs(x - want.elements[i]) < 1e-4, `${tag}: the pack's place differs (${got.elements.map((q) => q.toFixed(4))} vs ${want.elements.map((q) => q.toFixed(4))})`));
      // and the next wearer of that body, at the origin, gets the reference's fit too
      const next = makePerson(asset); next.lod0.geometry = body.geometry;
      sameFit(measureTorso(next.object, next.bones.spine2, next.lod0), refFit, `${tag}, the next wearer`);
    }
  }
});

test('one fit and one pack geometry per body: wearers of a body share the geometry (and, of a colour, the material); it is measured once', async () => {
  const asset = await loadAsset('m12', { full: true });
  const p1 = makePerson(asset, { backpack: PACK_COLOURS[0] }), p2 = makePerson(asset, { backpack: PACK_COLOURS[0] }), p3 = makePerson(asset, { backpack: PACK_COLOURS[3] });
  assert.equal(p1.backpack.geometry, p2.backpack.geometry);
  assert.equal(p1.backpack.material, p2.backpack.material);
  assert.equal(p1.backpack.geometry, p3.backpack.geometry);
  assert.notEqual(p1.backpack.material, p3.backpack.material);
  assert.equal(measureTorso(p1.object, p1.bones.spine2, p1.lod0), measureTorso(p2.object, p2.bones.spine2, p2.lod0));
  // the far model is a body of its own
  const far = makePerson(await loadAsset('m12'), { backpack: PACK_COLOURS[0] });
  assert.notEqual(far.backpack.geometry, p1.backpack.geometry);
});

test('disposing a person leaves the shared pack geometry and material to the others', async () => {
  const asset = await loadAsset('f08', { full: true });
  const p1 = makePerson(asset, { backpack: PACK_COLOURS[2] }), p2 = makePerson(asset, { backpack: PACK_COLOURS[2] });
  const scene = new THREE.Scene(); scene.add(p1.object, p2.object);
  const g = p2.backpack.geometry, mat = p2.backpack.material, count = g.getAttribute('position').count;
  let disposed = 0; const hit = () => disposed++;
  g.addEventListener('dispose', hit); mat.addEventListener('dispose', hit);
  p1.dispose();
  g.removeEventListener('dispose', hit); mat.removeEventListener('dispose', hit);
  assert.equal(disposed, 0, 'the shared pack geometry or material was disposed');
  assert.equal(p1.object.parent, null);
  assert.equal(p2.backpack.geometry, g); assert.equal(g.getAttribute('position').count, count);
  const p3 = makePerson(asset, { backpack: PACK_COLOURS[2] });
  assert.equal(p3.backpack.geometry, g); assert.equal(p3.backpack.material, mat);
});

test('a body with nothing to measure gets the middling fit `depth` behind the joint: no body, no skeleton, no skin indices or weights', async () => {
  const asset = await loadAsset('m04');
  const cases = {
    'no body': () => null,
    'no skeleton': (p) => new THREE.Mesh(p.lod0.geometry),
    'no skin indices': (p) => { const g = p.lod0.geometry.clone(); g.deleteAttribute('skinIndex'); const s = p.lod0.clone(); s.geometry = g; return s; },
    'no skin weights': (p) => { const g = p.lod0.geometry.clone(); g.deleteAttribute('skinWeight'); const s = p.lod0.clone(); s.geometry = g; return s; },
  };
  let generic = null;
  for (const [what, make] of Object.entries(cases)) for (const depth of [0.075, 0.095, undefined]) {
    const p = makePerson(asset), body = make(p), tag = `${what}, depth ${depth}`;
    const fit = measureTorso(p.object, p.bones.spine2, body);
    generic ??= fit;
    assert.equal(fit, generic, `${tag}: the middling fit`);
    assert.equal(fit.depth, null);
    const pack = depth === undefined ? attachBackpack(p.object, p.bones.spine2, SLATE) : attachBackpack(p.object, p.bones.spine2, SLATE, depth, body);
    p.backpack = pack;
    const at = new THREE.Vector3().setFromMatrixPosition(pack.matrixWorld).sub(spineOf(p));
    assert.ok(Math.abs(at.z - (depth ?? 0.13)) < 1e-6 && Math.abs(at.y + 0.12) < 1e-6 && Math.abs(at.x) < 1e-6, `${tag}: the pack hangs at ${at.toArray().map((q) => q.toFixed(3))}`);
    for (const x of pack.geometry.getAttribute('position').array) assert.ok(Number.isFinite(x), `${tag}: a point is not finite`);
    assert.deepEqual(Object.keys(pack.geometry.userData.parts), ['main', 'pocket', 'zip', 'pocketZip', 'loop', 'back', 'padL', 'webL', 'padR', 'webR']);
  }
  // one geometry per depth asked
  const p1 = makePerson(asset), p2 = makePerson(asset);
  assert.equal(attachBackpack(p1.object, p1.bones.spine2, SLATE, 0.075).geometry, attachBackpack(p2.object, p2.bones.spine2, PACK_COLOURS[0], 0.075).geometry);
});
