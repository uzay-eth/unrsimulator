// Gait numbers of the shipped walk and run clips (no GPU), measured on the clips themselves, one gender per run:
//   node src/real/people/tools/gait-meta.mjs [personId=m17] [--write]
// For each locomotion clip, played in place with no pose layer:
//   stride  the speed (m/s) at which the planted foot travels backward under the body: the ground speed at which the
//           clip, played at rate 1, does not slide. (The old number took whichever foot was lower in every frame, a
//           run's flight phase included, and came out 40 % low for the runs: the game then played them 1.7x too fast.)
//   phase   where in the loop (0..1) the left foot is furthest forward: the takes are played with these lined up, so
//           a blend of two gaits never scissors the legs.
// --write puts them into public/real/people/people.json (anims.<gender>.<clip>).
import fs from 'node:fs/promises';
import { THREE, Person, loadAsset, readIndex, peopleDir } from './node-rig.mjs';

export const LOCO = ['walk', 'walk2', 'walkslow', 'walkfast', 'run', 'runfast'];
/** { clip: { stride, phase, lowest (m, the lowest foot against its standing height), stepsPerMin, dur } } */
export function measureGaits(asset) {
  const out = {};
  for (const name of LOCO) {
    const clip = asset.clips[name];
    if (!clip) continue;
    const p = new Person(asset, { quality: 'low', castShadow: false, strides: {}, seed: 1 });
    const mixer = new THREE.AnimationMixer(p.rig); mixer.clipAction(clip).play();
    const dur = clip.duration, N = 240, B = p.bones;
    const fr = [];
    for (let i = 0; i < N; i++) {
      mixer.setTime(dur * i / N); p.object.updateMatrixWorld(true);
      const g = (b) => b.getWorldPosition(new THREE.Vector3());
      fr.push({ la: g(B.lFoot), lt: g(B.lToe), ra: g(B.rFoot), rt: g(B.rToe) });
    }
    // planted: the toe within 1.5 cm of the lowest toe height of the loop (the toe joint stays on the ground from
    // foot-flat to toe-off); in place a planted toe moves backward (+z: the person faces -z) at the body's speed
    const minT = Math.min(...fr.flatMap((f) => [f.lt.y, f.rt.y]));
    let d = 0, n = 0;
    for (const t of ['lt', 'rt']) for (let i = 0; i < N; i++) { const f = fr[i], g = fr[(i + 1) % N]; if (f[t].y < minT + 0.015 && g[t].y < minT + 0.015) { d += g[t].z - f[t].z; n++; } }
    // phase: the first harmonic of (left ankle - right ankle) fore-aft; its peak is "left foot furthest forward"
    let re = 0, im = 0;
    for (let i = 0; i < N; i++) { const s = -(fr[i].la.z - fr[i].ra.z), a = 2 * Math.PI * i / N; re += s * Math.cos(a); im += s * Math.sin(a); }
    const lowest = Math.min(...fr.map((f) => Math.min(f.la.y - p.rest.ankle, f.ra.y - p.rest.ankle, f.lt.y - p.rest.toe, f.rt.y - p.rest.toe)));
    out[name] = { stride: +(d / n * N / dur).toFixed(3), phase: +((((Math.atan2(im, re) / (2 * Math.PI)) % 1) + 1) % 1).toFixed(3), lowest: +lowest.toFixed(3), stepsPerMin: Math.round(120 / dur), dur: +dur.toFixed(3) };
    mixer.stopAllAction(); p.dispose();
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const id = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'm17';
  const asset = await loadAsset(id);
  const out = measureGaits(asset);
  console.log(JSON.stringify({ person: id, gender: asset.meta.g, clips: out }, null, 1));
  if (argv.includes('--write')) {
    const index = await readIndex();
    for (const [k, v] of Object.entries(out)) if (index.anims[asset.meta.g][k]) Object.assign(index.anims[asset.meta.g][k], { stride: v.stride, phase: v.phase });
    await fs.writeFile(new URL('people.json', peopleDir), JSON.stringify(index) + '\n');
    console.log('wrote', asset.meta.g);
  }
}
