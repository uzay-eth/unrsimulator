// Head measurements of each shipped body, standing (no GPU): the skull (the head mesh without the hair cards) and
// the hair around it, in the person's own frame (x right, y up, z back; metres). For fitting hats.
//   node src/real/people/tools/head-measure.mjs [id ...]
import { THREE, loadAsset, makePerson, readIndex } from './node-rig.mjs';
const ids = process.argv.slice(2).length ? process.argv.slice(2) : (await readIndex()).people.map((p) => p.id);
export function measureHead(p) {
  const mesh = p.lod0?.visible ? p.lod0 : p.lod1 || p.lod0;
  p.object.updateMatrixWorld(true); mesh.skeleton.update();
  const pos = mesh.geometry.getAttribute('position'), uv = mesh.geometry.getAttribute('uv'), si = mesh.geometry.getAttribute('skinIndex'), sw = mesh.geometry.getAttribute('skinWeight');
  const headIdx = mesh.skeleton.bones.indexOf(p.bones.head);
  const inv = new THREE.Matrix4().copy(p.object.matrixWorld).invert(), v = new THREE.Vector3();
  const skull = [], hair = [];
  for (let i = 0; i < pos.count; i++) {
    let w = 0; for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === headIdx) w += sw.getComponent(i, k);
    if (w < 0.5) continue;
    v.fromBufferAttribute(pos, i); mesh.applyBoneTransform(i, v); v.applyMatrix4(mesh.matrixWorld).applyMatrix4(inv);
    // atlas: head texture in u 0.5..0.75, hair cards in u 0.75..1 (both in the top half)
    (uv.getX(i) > 0.75 ? hair : skull).push(v.clone());
  }
  const ext = (a) => a.length ? { x: [Math.min(...a.map((q) => q.x)), Math.max(...a.map((q) => q.x))], y: [Math.min(...a.map((q) => q.y)), Math.max(...a.map((q) => q.y))], z: [Math.min(...a.map((q) => q.z)), Math.max(...a.map((q) => q.z))] } : null;
  const S = ext(skull), top = S.y[1];
  // the skull's cross-section 6 cm below its top (about where a cap's band sits)
  const band = skull.filter((q) => q.y > top - 0.075 && q.y < top - 0.045), Bd = ext(band);
  return { skull: S, hair: ext(hair), band: Bd, nSkull: skull.length, nHair: hair.length };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const f = (a) => a ? `${a[0].toFixed(3)}..${a[1].toFixed(3)}` : '-';
  for (const id of ids) {
    const p = makePerson(await loadAsset(id, { full: true }));
    for (let i = 0; i < 30; i++) p.update(1 / 60, { speed: 0, grounded: true });
    const m = measureHead(p);
    const hp = p.bones.head.getWorldPosition(new THREE.Vector3());
    console.log(id, 'height', p.asset.meta.height, 'headBoneY', hp.y.toFixed(3), '| skull y', f(m.skull.y), 'x', f(m.skull.x), 'z', f(m.skull.z), '| band(6cm down) x', f(m.band?.x), 'z', f(m.band?.z), '| hair y', f(m.hair?.y), 'x', f(m.hair?.x), 'z', f(m.hair?.z), `n ${m.nSkull}/${m.nHair}`);
    p.dispose();
  }
}
