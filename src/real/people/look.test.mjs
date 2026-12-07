// The look of the real people that code decides: a hat sits on the skull with the hair under it, and the recolour
// mask's clothes half is labelled by the pieces of cloth the model is cut into.
import test from 'node:test';
import assert from 'node:assert/strict';
import { THREE, loadAsset, makePerson, readIndex } from './tools/node-rig.mjs';
import { fitHats, setHat, measureSkull, outsideHat } from './hats.js';
import { spawnSync } from 'node:child_process';
import { remask, readImage } from './tools/remask.mjs';

const index = await readIndex();
const v = new THREE.Vector3();
/** every vertex of the person as posed: how far the worst one is outside the worn hat's crown (hat sizes) */
function worstOutside(p) {
  p.object.updateMatrixWorld(true);
  let worst = 0, above = 0;
  for (const mesh of p.meshes) {
    mesh.skeleton.update();
    const pos = mesh.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i); mesh.applyBoneTransform(i, v); v.applyMatrix4(mesh.matrixWorld);
      const d = outsideHat(p, v);
      if (d !== 0) above++;
      if (d > worst) worst = d;
    }
  }
  return { worst, above };
}

test('a hat sits on the skull: on all 16 bodies, both detail levels, standing and jogging, nothing of the head or hair is outside a cap or a beanie above its rim', async () => {
  for (const meta of index.people) for (const full of [true, false]) {
    const p = makePerson(await loadAsset(meta.id, { full }));
    fitHats(p);
    for (const kind of ['cap', 'beanie']) {
      setHat(p, kind);
      for (let i = 0; i < 30; i++) p.update(1 / 60, { speed: 0, grounded: true });
      const stand = worstOutside(p);
      assert.ok(stand.above > 20, `${meta.id} ${kind}: the head is under the hat (${stand.above} points above the rim)`);
      assert.ok(stand.worst < 0.005, `${meta.id} ${kind} ${full ? 'full' : 'far'} standing: ${(stand.worst * 100).toFixed(1)} % of a hat size outside`);
      for (let i = 0; i < 45; i++) { p.object.position.z -= 3.6 / 60; p.update(1 / 60, { speed: 3.6, grounded: true }); }
      const jog = worstOutside(p);
      assert.ok(jog.worst < 0.005, `${meta.id} ${kind} ${full ? 'full' : 'far'} jogging: ${(jog.worst * 100).toFixed(1)} % outside`);
      p.object.position.set(0, 0, 0);
    }
    setHat(p, 'none');
    p.dispose();
  }
});

test('the hat is the size of a head, whatever the hair: the curly body (a solid volume of hair 4 cm bigger all round) gets the same cap as a shaved one', async () => {
  const sizes = {};
  for (const id of ['m04', 'm17', 'm18', 'f08', 'f04']) {
    const p = makePerson(await loadAsset(id, { full: true }));
    const fits = fitHats(p), sk = measureSkull(p);
    // the fitted frame is in metres around the head joint: half width, height, half length of the crown
    const s = new THREE.Vector3(), q = new THREE.Quaternion(), t = new THREE.Vector3();
    fits.cap.frame.decompose(t, q, s);
    sizes[id] = { w: s.x * 2, h: s.y, l: s.z * 2, top: sk.top, own: sk.own.top };
    assert.ok(s.x * 2 > 0.155 && s.x * 2 < 0.2, `${id}: a cap ${(s.x * 200).toFixed(1)} cm wide`);
    assert.ok(s.z * 2 > 0.19 && s.z * 2 < 0.25, `${id}: a cap ${(s.z * 200).toFixed(1)} cm long`);
    // the rim's centre is 8 cm under the top of the skull, and the skull's top is where shaved heads have it
    assert.ok(Math.abs(t.y - (sk.top - 0.08)) < 1e-6);
    assert.ok(sk.top > 0.19 && sk.top < 0.235, `${id}: skull top ${sk.top.toFixed(3)} m above the head joint`);
    p.dispose();
  }
  assert.ok(sizes.m04.own > sizes.m17.own + 0.03, 'm04\'s head mesh is hair: 3 cm and more above a shaved head');
  assert.ok(Math.abs(sizes.m04.w - sizes.m17.w) < 0.012 && sizes.m04.top - sizes.m17.top < 0.006, `the same cap: ${JSON.stringify(sizes.m04)} against ${JSON.stringify(sizes.m17)}`);
});

test('pressing the hair under a hat: a second set of positions only, shared by everyone with that body and hat, and taking the hat off puts the plain mesh back', async () => {
  const asset = await loadAsset('m04', { full: true });
  const a = makePerson(asset), b = makePerson(asset);
  const plain0 = a.lod0.geometry, plain1 = a.lod1.geometry;
  fitHats(a); fitHats(b);
  setHat(a, 'cap'); setHat(b, 'cap');
  assert.notEqual(a.lod0.geometry, plain0, 'hair pressed on the near mesh');
  assert.notEqual(a.lod1.geometry, plain1, 'and on the far mesh');
  assert.equal(a.lod0.geometry, b.lod0.geometry, 'one pressed geometry per body and hat');
  for (const name of ['uv', 'normal', 'skinIndex', 'skinWeight']) assert.equal(a.lod0.geometry.getAttribute(name), plain0.getAttribute(name), name + ' is shared, not copied');
  assert.equal(a.lod0.geometry.index, plain0.index);
  assert.equal(a.lod0.geometry.getAttribute('position').count, plain0.getAttribute('position').count);
  assert.ok(a.lod0.geometry.userData.moved > 300, 'the curly hair above the rim moved');
  // nothing below the neck moves, and the face keeps its shape: only points near the hat change
  const P0 = plain0.getAttribute('position'), P1 = a.lod0.geometry.getAttribute('position'), uv = plain0.getAttribute('uv');
  let far = 0;
  for (let i = 0; i < P0.count; i++) {
    const moved = Math.hypot(P1.getX(i) - P0.getX(i), P1.getY(i) - P0.getY(i), P1.getZ(i) - P0.getZ(i));
    if (uv.getX(i) < 0.5 && moved > 1e-5) far++; // the body's half of the atlas: clothes, hands (1e-5: the plain positions are 16-bit, the pressed ones float)
  }
  assert.equal(far, 0, 'no point of the body moves');
  setHat(a, 'beanie');
  assert.notEqual(a.lod0.geometry, b.lod0.geometry, 'a beanie presses its own way');
  setHat(a, 'none'); setHat(b, 'none');
  assert.equal(a.lod0.geometry, plain0); assert.equal(a.lod1.geometry, plain1); assert.equal(b.lod0.geometry, plain0);
  assert.equal(a.hat, null);
  // a shaved head has nothing to press above a cap's rim that is not already under it: still nothing outside
  const bald = makePerson(await loadAsset('m18', { full: true }));
  fitHats(bald); setHat(bald, 'cap');
  assert.ok(worstOutside(bald).worst < 0.005);
  a.dispose(); b.dispose(); bald.dispose();
});

// ---- the mask: a made-up body of six pieces of cloth, 64 x 64 texels (the body half is the left 32 x 64) ----
function quad(geo, x0, y0, x1, y1, bonesOf, rows = 4) {
  // a rectangle of the atlas (texels of a 64 x 64 mask) as rows of quads; bonesOf(v 0..1) names the bone per row
  const base = geo.pos.length / 3;
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= 1; i++) {
    const t = j / rows, x = x0 + (x1 - x0) * i, y = y0 + (y1 - y0) * t;
    geo.uv.push(x / 64, y / 64); geo.pos.push(geo.at[0] + i, geo.at[1] + t, geo.at[2]); geo.bone.push(bonesOf(t));
  }
  for (let j = 0; j < rows; j++) { const a = base + j * 2; geo.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  geo.at = [geo.at[0] + 3, geo.at[1], geo.at[2]]; // the next piece somewhere else in space
}
function madeUpBody(colours) {
  const BONES = ['Bip01_Spine1', 'Bip01_Pelvis', 'Bip01_L_Thigh', 'Bip01_L_Foot', 'Bip01_L_Hand', 'Bip01_Head'];
  const g = { uv: [], pos: [], bone: [], idx: [], at: [0, 0, 0] };
  quad(g, 1, 1, 9, 31, (t) => t > 0.8 ? 3 : 2);     // a trouser leg; its last fifth is moved by the foot (the hem)
  quad(g, 11, 1, 19, 31, (t) => t > 0.8 ? 1 : 0);    // a jacket; its last fifth is moved by the pelvis (the hem)
  quad(g, 21, 1, 30, 9, () => 3);                    // a shoe
  quad(g, 21, 11, 30, 19, () => 4);                  // a hand
  quad(g, 21, 21, 30, 31, (t) => t > 0.5 ? 2 : 0);   // a shirt and trousers cut as one piece, half and half
  quad(g, 1, 33, 9, 63, (t) => t > 0.8 ? 4 : 0);     // a sleeve; its last fifth is moved by the hand (the cuff)
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(g.bone.flatMap((b) => [b, 0, 0, 0]), 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(g.bone.flatMap(() => [1, 0, 0, 0]), 4));
  geo.setIndex(g.idx);
  const W = 64, H = 64, px = new Uint8Array(W * H * 4), old = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4; old[o + 3] = 128;
    let c = [0, 0, 0];
    if (x >= 32) { c = colours.skin; old[o] = 255; } // the head half: a face
    else if (y >= 32) c = y > 57 ? colours.cuff : colours.jacket;
    else if (x < 10) c = y > 25 ? colours.hemShade : colours.trousers;
    else if (x < 20) c = colours.jacket;
    else if (y < 10) c = colours.shoe;
    else if (y < 20) c = (x + y) % 3 === 0 ? colours.palmLine : colours.palm;
    else c = y > 26 ? colours.trousers : colours.shirt;
    if (x < 10 && y < 32 && (x * 7 + y * 3) % 23 === 0) c = colours.skin; // single skin-coloured texels on the trousers
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
  }
  return { geo, BONES, colour: { w: W, h: H, px }, old: { w: W, h: H, px: old } };
}
const labelAt = (m, x, y) => { const o = (y * m.w + x) * 4; return m.px[o] > 127 ? 'skin' : m.px[o + 2] > 127 ? 'top' : m.px[o + 3] > 200 ? 'bottom' : m.px[o + 3] < 100 ? 'shoes' : 'none'; };

test('the mask is labelled by the piece of cloth: a hem the foot moves is trousers, a hem the pelvis moves is jacket, a cuff the hand moves is sleeve, a shoe is a shoe, a hand is skin, single skin-coloured texels on cloth are cloth', () => {
  const b = madeUpBody({ skin: [200, 150, 120], trousers: [120, 105, 80], hemShade: [70, 60, 45], jacket: [30, 32, 30], shoe: [230, 230, 230], palm: [215, 165, 135], palmLine: [90, 60, 50], shirt: [240, 240, 240], cuff: [12, 12, 12] });
  const m = remask(b.geo, b.BONES, b.colour, b.old, 64, 64);
  for (let y = 2; y < 30; y++) for (let x = 2; x < 8; x++) assert.equal(labelAt(m, x, y), 'bottom', `trouser leg at ${x},${y} (the hem is darker and foot-moved; specks are cloth)`);
  for (let y = 2; y < 30; y++) for (let x = 12; x < 18; x++) assert.equal(labelAt(m, x, y), 'top', `jacket at ${x},${y}`);
  for (let y = 2; y < 8; y++) for (let x = 22; x < 29; x++) assert.equal(labelAt(m, x, y), 'shoes', `shoe at ${x},${y}`);
  for (let y = 12; y < 18; y++) for (let x = 22; x < 29; x++) assert.equal(labelAt(m, x, y), 'skin', `hand at ${x},${y} (dark lines of the palm included)`);
  for (let y = 34; y < 62; y++) for (let x = 2; x < 8; x++) assert.equal(labelAt(m, x, y), 'top', `sleeve at ${x},${y} (the dark cuff is hand-moved and still sleeve)`);
  // a shirt and trousers cut as one piece keep the line the bones draw: white stays top, khaki stays bottom
  assert.equal(labelAt(m, 25, 22), 'top'); assert.equal(labelAt(m, 25, 30), 'bottom');
  // the label is spread past the piece's edge, so a filtered lookup at the seam does not fade to "none"
  assert.equal(labelAt(m, 0, 15), 'bottom'); assert.equal(labelAt(m, 10, 15) === 'none', false);
  // the head half is the converter's
  assert.equal(labelAt(m, 40, 10), 'skin');
  assert.deepEqual(m.means.shoes.map((c) => Math.round(c * 255)), [230, 230, 230]);
});

test('the shipped masks: twice the old size, a head half the converter wrote, and garment colours in people.json that match them', async () => {
  for (const p of index.people) {
    for (const k of ['top', 'bottom', 'shoes']) assert.ok(Array.isArray(p[k]) && p[k].length === 3 && p[k].every((c) => c > 0 && c < 1), `${p.id}.${k}`);
  }
  const fs = await import('node:fs');
  for (const p of index.people) {
    const b = fs.readFileSync(new URL(`../../../public/real/people/${p.id}.m.webp`, import.meta.url));
    // lossless WebP ("VP8L"): 14-bit width and height minus one after the signature byte
    assert.equal(b.toString('latin1', 12, 16), 'VP8L', p.id + ': a lossless WebP');
    const bits = b.readUInt32LE(21);
    assert.deepEqual([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1], [1024, 512], p.id + ' mask size');
    assert.ok(b.length < 9000, `${p.id}.m.webp is ${b.length} bytes`);
  }
});

test('a dark brown cuff the hand moves is the sleeve, though it has the skin\'s hue: the tint alone does not make bare skin (f04, f07)', () => {
  // [60, 45, 36] is [200, 150, 120] at 30 % of its brightness: the same tint, nowhere near the skin's colour
  const b = madeUpBody({ skin: [200, 150, 120], trousers: [120, 105, 80], hemShade: [70, 60, 45], jacket: [30, 32, 30], shoe: [230, 230, 230], palm: [215, 165, 135], palmLine: [90, 60, 50], shirt: [240, 240, 240], cuff: [60, 45, 36] });
  const m = remask(b.geo, b.BONES, b.colour, b.old, 64, 64);
  for (let y = 34; y < 62; y++) for (let x = 2; x < 8; x++) assert.equal(labelAt(m, x, y), 'top', `sleeve at ${x},${y} (the brown cuff is hand-moved and still sleeve)`);
  for (let y = 12; y < 18; y++) for (let x = 22; x < 29; x++) assert.equal(labelAt(m, x, y), 'skin', `hand at ${x},${y}`);
  const cuff = m.stats.flatMap((s) => s.absorbed).find((a) => a.cls === 6);
  // (most of it is of the skin's tint: by the tint alone it was a bare hand, and skin)
  assert.ok(cuff && cuff.into === 2 && cuff.tinted >= 0.5 && cuff.bare === 0, `the cuff is absorbed into the sleeve: ${JSON.stringify(cuff)}`);
});

test('a bare wrist the forearm moves, between a sleeve and a bare hand, is skin: it is too small, and lighter than the face, to be a patch of skin on its own (f08, f17, f01, f03, f13, m18)', () => {
  // one island: a sleeve (spine), the wrist (forearm, the last texels of the forearm's rows) and the hand; the wrist
  // and the hand are lighter than the face, as a palm is: of the skin's loose colour, never of its tight one
  const BONES = ['Bip01_Spine1', 'Bip01_L_Forearm', 'Bip01_L_Hand', 'Bip01_Head'];
  const g = { uv: [], pos: [], bone: [], idx: [], at: [0, 0, 0] };
  quad(g, 1, 1, 9, 63, (t) => t >= 0.75 ? 2 : t >= 0.625 ? 1 : 0, 8);
  quad(g, 21, 1, 30, 30, () => 0);                   // a shirt of the wrist's colour that touches no hand
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(g.bone.flatMap((b) => [b, 0, 0, 0]), 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(g.bone.flatMap(() => [1, 0, 0, 0]), 4));
  geo.setIndex(g.idx);
  const W = 64, H = 64, px = new Uint8Array(W * H * 4), old = new Uint8Array(W * H * 4);
  const skin = [200, 150, 120], light = [235, 180, 150], jacket = [30, 32, 30];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4; old[o + 3] = 128;
    const c = x >= 32 ? skin : x < 10 && y < 36 ? jacket : light;
    if (x >= 32) old[o] = 255;
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
  }
  const m = remask(geo, BONES, { w: W, h: H, px }, { w: W, h: H, px: old }, 64, 64);
  for (let y = 2; y < 34; y++) for (let x = 2; x < 8; x++) assert.equal(labelAt(m, x, y), 'top', `sleeve at ${x},${y}`);
  for (let y = 37; y < 62; y++) for (let x = 2; x < 8; x++) assert.equal(labelAt(m, x, y), 'skin', `wrist and hand at ${x},${y}`);
  // the same colour on cloth that touches no bare hand is still the shirt
  for (let y = 3; y < 28; y++) for (let x = 23; x < 28; x++) assert.equal(labelAt(m, x, y), 'top', `shirt at ${x},${y}`);
});

test('a mask whose size does not divide the atlas is refused, not written full of nothing', () => {
  const b = madeUpBody({ skin: [200, 150, 120], trousers: [120, 105, 80], hemShade: [70, 60, 45], jacket: [30, 32, 30], shoe: [230, 230, 230], palm: [215, 165, 135], palmLine: [90, 60, 50], shirt: [240, 240, 240], cuff: [12, 12, 12] });
  assert.throws(() => remask(b.geo, b.BONES, b.colour, b.old, 48, 48), /does not divide/);
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
test('no shoe above the shin: on the 16 shipped masks nothing above a third of the body is labelled shoes', { skip: hasFfmpeg ? false : 'needs ffmpeg to read the masks' }, async () => {
  for (const q of index.people) {
    const asset = await loadAsset(q.id, { full: true }), p = makePerson(asset);
    p.update(0, { speed: 0, grounded: true }); p.object.updateMatrixWorld(true);
    const m = readImage(new URL(`${q.id}.m.webp`, new URL('../../../public/real/people/', import.meta.url)).pathname);
    const mesh = p.lod0, pos = mesh.geometry.getAttribute('position'), uv = mesh.geometry.getAttribute('uv');
    mesh.skeleton.update();
    let top = 0, high = 0, n = 0;
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); mesh.applyBoneTransform(i, v); v.applyMatrix4(mesh.matrixWorld); if (v.y > top) top = v.y; }
    for (let i = 0; i < pos.count; i++) {
      if (uv.getX(i) >= 0.5) continue;
      const x = Math.min(m.w - 1, Math.floor(uv.getX(i) * m.w)), y = Math.min(m.h - 1, Math.floor(uv.getY(i) * m.h));
      if (labelAt(m, x, y) !== 'shoes') continue;
      v.fromBufferAttribute(pos, i); mesh.applyBoneTransform(i, v); v.applyMatrix4(mesh.matrixWorld);
      n++; if (v.y > high) high = v.y;
    }
    assert.ok(n > 20, `${q.id}: ${n} points of the mesh are shoes`);
    // (f12's bare knees were "shoes", 0.59 m up, when two sewn pieces could trade classes)
    assert.ok(high < top / 3, `${q.id}: a point ${high.toFixed(2)} m up a body of ${top.toFixed(2)} m is labelled shoes`);
    p.dispose();
  }
});

test('a hat on a person drawn at no size fits like any other, and does not spoil the measure for the next wearer of that body', async () => {
  const asset = await loadAsset('m10', { full: true });
  const none = makePerson(asset);
  none.object.scale.setScalar(0); none.update(0, { speed: 0, grounded: true });
  const f0 = fitHats(none); setHat(none, 'cap');
  const next = makePerson(asset);
  next.update(0, { speed: 0, grounded: true });
  const f1 = fitHats(next); setHat(next, 'cap');
  for (const kind of ['cap', 'beanie']) for (const k of ['position', 'scale']) {
    assert.ok(f0[kind][k].toArray().every(Number.isFinite), `${kind} ${k} at no size: ${f0[kind][k].toArray()}`);
    assert.ok(f0[kind][k].distanceTo(f1[kind][k]) < 1e-6 * Math.max(1, f1[kind][k].length()), `${kind} ${k} is the same at no size`);
  }
  assert.ok(worstOutside(next).worst < 0.005, 'the next wearer has no hair outside the cap');
  // a pressed mesh has its own bounds: measuring it again must not shrink the plain mesh's
  const pressedGeo = next.lod0.geometry, plain = next.lod0.userData.hatPlain;
  assert.ok(plain && pressedGeo !== plain, 'the body has hair to press');
  const y = plain.boundingBox.max.y;
  assert.notEqual(pressedGeo.boundingBox, plain.boundingBox);
  pressedGeo.computeBoundingBox();
  assert.equal(plain.boundingBox.max.y, y);
  // a mesh with no skeleton, or a skeleton without the head, is left alone
  assert.equal(measureSkull({ lod0: null, bones: next.bones }), null);
  none.dispose(); next.dispose();
});

test('a small piece of bare skin cut on its own is skin, not the garment its bone belongs to: the ankles of f12, the necklines of f07 and f01, the wrists of f04', { skip: hasFfmpeg ? false : 'needs ffmpeg to read the atlases' }, async () => {
  const dir = new URL('../../../public/real/people/', import.meta.url).pathname;
  for (const [id, pieces, classes] of [['f12', 2, ['3', '4']], ['f07', 1, ['2']], ['f01', 1, ['2']], ['f04', 2, ['2', '6']]]) {
    const asset = await loadAsset(id, { full: true });
    const shipped = readImage(`${dir}${id}.m.webp`);
    const m = remask(asset.lod0.geometry, asset.lod0.skeleton.bones.map((b) => b.name), readImage(`${dir}${id}.c2.webp`), shipped);
    const whole = m.stats.filter((s) => s.absorbed.some((a) => a.into === 0 && a.bare >= 0.7));
    assert.equal(whole.length, pieces, `${id}: pieces made skin as a whole`);
    // (they were shoes, top and sleeve by the bone that moves them: a white band on a bare ankle, a neckline in the shirt's colour)
    for (const w of whole) assert.deepEqual(Object.keys(w.classes).sort(), classes, `${id}: what the bones called a piece of ${w.texels} texels`);
    assert.ok(Buffer.from(m.px.buffer, m.px.byteOffset, m.px.byteLength).equals(Buffer.from(shipped.px.buffer, shipped.px.byteOffset, shipped.px.byteLength)), `${id}: the shipped mask is the one the tool makes`);
    const q = index.people.find((x) => x.id === id);
    for (const k of ['top', 'bottom', 'shoes']) assert.deepEqual(q[k], m.means[k], `${id}.${k} in people.json`);
  }
});

test('on the 16 shipped masks: a dark cuff of the skin\'s hue that the hand moves is top (f04, f07), a bare wrist next to a bare hand is skin (f08, f17, f01, f03, f13, m18), and every mask is the one the tool makes with the means in people.json', { skip: hasFfmpeg ? false : 'needs ffmpeg to read the masks' }, async () => {
  const dir = new URL('../../../public/real/people/', import.meta.url).pathname;
  const tint = (c) => { const s = c[0] + c[1] + c[2] + 1e-4; return [(c[0] - c[1]) / s, (c[1] - c[2]) / s]; };
  const cuffs = {}, wrists = {};
  for (const q of index.people) {
    const asset = await loadAsset(q.id, { full: true }), geo = asset.lod0.geometry, bones = asset.lod0.skeleton.bones.map((b) => b.name);
    const colour = readImage(`${dir}${q.id}.c2.webp`), shipped = readImage(`${dir}${q.id}.m.webp`), f = colour.w / shipped.w;
    const rgbAt = (x, y) => { const s = [0, 0, 0]; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) { const o = ((y * f + j) * colour.w + x * f + i) * 4; for (let k = 0; k < 3; k++) s[k] += colour.px[o + k] / (255 * f * f); } return s; };
    // the person's skin: the atlas under the head half's skin label; bare skin is near its colour and of its tint
    const skin = [0, 0, 0]; let n = 0;
    for (let y = 0; y < shipped.h; y++) for (let x = shipped.w / 2; x < shipped.w; x++) if (shipped.px[(y * shipped.w + x) * 4] > 127) { const c = rgbAt(x, y); for (let k = 0; k < 3; k++) skin[k] += c[k]; n++; }
    for (let k = 0; k < 3; k++) skin[k] /= n;
    const hue = (c) => Math.hypot(tint(c)[0] - tint(skin)[0], tint(c)[1] - tint(skin)[1]) < 0.09;
    const bare = (c) => hue(c) && Math.hypot(c[0] - skin[0], c[1] - skin[1], c[2] - skin[2]) < 0.26;
    const uv = geo.getAttribute('uv'), si = geo.getAttribute('skinIndex'), sw = geo.getAttribute('skinWeight'), idx = geo.index;
    const boneOf = (v) => { let b = 0, w = -1; for (let k = 0; k < 4; k++) if (sw.getComponent(v, k) > w) { w = sw.getComponent(v, k); b = si.getComponent(v, k); } return bones[b] || ''; };
    const cuff = { top: 0, other: 0 }, wrist = { skin: 0, other: 0 };
    for (let t = 0; t < idx.count; t += 3) {
      const vs = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      if (vs.some((v) => uv.getX(v) >= 0.5)) continue;
      const x = Math.min(shipped.w - 1, Math.floor(vs.reduce((s, v) => s + uv.getX(v), 0) / 3 * shipped.w));
      const y = Math.min(shipped.h - 1, Math.floor(vs.reduce((s, v) => s + uv.getY(v), 0) / 3 * shipped.h));
      const names = vs.map(boneOf), c = rgbAt(x, y), l = labelAt(shipped, x, y);
      // a triangle the hand moves, of the skin's hue at under half its brightness: a leather or wool cuff
      if (names.every((b) => /Finger|Hand/.test(b)) && hue(c) && !bare(c) && c[0] + c[1] + c[2] < 0.5 * (skin[0] + skin[1] + skin[2])) cuff[l === 'top' ? 'top' : 'other']++;
      // a triangle where the forearm's part of the arm meets the hand's, of bare skin's colour: the wrist
      if (names.some((b) => /Forearm/.test(b)) && names.some((b) => /Finger|Hand/.test(b)) && bare(c)) wrist[l === 'skin' ? 'skin' : 'other']++;
    }
    cuffs[q.id] = cuff; wrists[q.id] = wrist;
    assert.equal(cuff.other, 0, `${q.id}: ${cuff.other} dark hand-moved cuff triangles are not top`);
    assert.equal(wrist.other, 0, `${q.id}: ${wrist.other} bare wrist triangles next to the hand are not skin`);
    const m = remask(geo, bones, colour, shipped);
    assert.ok(Buffer.from(m.px.buffer, m.px.byteOffset, m.px.byteLength).equals(Buffer.from(shipped.px.buffer, shipped.px.byteOffset, shipped.px.byteLength)), `${q.id}: the shipped mask is the one the tool makes`);
    for (const k of ['top', 'bottom', 'shoes']) assert.deepEqual(q[k], m.means[k], `${q.id}.${k} in people.json`);
  }
  // (on 693642d9 the cuffs of f04 and f07 were skin and these wrists top: 56 and 117 cuff triangles, 8 to 17 wrist ones)
  for (const id of ['f04', 'f07']) assert.ok(cuffs[id].top >= 50, `${id}: ${cuffs[id].top} dark cuff triangles`);
  for (const id of ['f08', 'f17', 'f01', 'f03', 'f13', 'm18']) assert.ok(wrists[id].skin >= 30, `${id}: ${wrists[id].skin} bare wrist triangles`);
});
