// Foot-slip probe (no GPU): one person moved at steady speeds exactly as the game moves it, and what the planted foot
// does on the ground meanwhile. A foot is planted while its contact point (the ankle when the sole is flat, the toe
// joint when the heel is up) is within 2.5 cm of its standing height; a planted contact point should not move over
// the ground at all.
//   node src/real/people/tools/slip-probe.mjs [personId=m04] [--json] [--speeds 1.3,3.6,7.2]     NOLOCK=1: feet not held
// Per speed: the takes played (share in %) and the playback rate, steps per minute, the planted contact's mean speed
// over the ground (m/s) and as a share of the body's speed (0 % = no sliding, 100 % = the foot is dragged along with
// the body), its direction (+ = the foot slides forward with the body, - = it slips backward: the legs run faster
// than the body), and the share of the time with both feet off the ground (a run has such a moment, a walk never).
import { THREE, loadAsset, makePerson } from './node-rig.mjs';

export function measure(asset, v, { fps = 60, seconds = 8, heading = 0, lock = true, strides } = {}) {
  const p = makePerson(asset, strides ? { strides } : {});
  if (!lock) p.footLock = false;
  const dt = 1 / fps;
  for (let i = 0; i < fps * 2; i++) p.update(dt, { speed: 0, grounded: true });
  const B = p.bones, a = new THREE.Vector3();
  const feet = [{ ankle: B.lFoot, toe: B.lToe, prev: null }, { ankle: B.rFoot, toe: B.rToe, prev: null }];
  let x = 0, slip = 0, signed = 0, n = 0, air = 0, frames = 0;
  const fwd = new THREE.Vector3(-Math.sin(heading), 0, -Math.cos(heading));
  for (let i = 0; i < seconds * fps; i++) {
    x += v * dt;
    p.object.position.copy(fwd).multiplyScalar(x); p.object.rotation.y = heading;
    p.update(dt, { speed: v, grounded: true, turnRate: 0 });
    p.object.updateMatrixWorld(true);
    if (i < fps * 2) continue; // settle into the gait
    frames++;
    let anyDown = false;
    for (const f of feet) {
      const ay = f.ankle.getWorldPosition(a).y - p.rest.ankle, ax = a.x, az = a.z;
      const ty = f.toe.getWorldPosition(a).y - p.rest.toe;
      const useToe = ty < ay - 0.01; // the contact point: the toe when the heel is up, else the ankle
      const cx = useToe ? a.x : ax, cz = useToe ? a.z : az;
      if (Math.min(ay, ty) < 0.025) {
        anyDown = true;
        if (f.prev && f.prev.useToe === useToe) {
          const dx = cx - f.prev.x, dz = cz - f.prev.z;
          slip += Math.hypot(dx, dz); signed += dx * fwd.x + dz * fwd.z; n++;
        }
        f.prev = { x: cx, z: cz, useToe };
      } else f.prev = null;
    }
    if (!anyDown) air++;
  }
  // (on code before the speed-blended gait there is one take at a time, on its own clock)
  const act = p.locoName ? p.action(p.locoName) : null;
  const shares = p.gaitW ? [...p.gaitW].filter(([, w]) => w > 0.02).map(([name, w]) => [name, Math.round(w * 100)]) : [[p.locoName, 100]];
  const rate = p.gaitW ? p.gaitRate : act ? act.getEffectiveTimeScale() : 1;
  const dur = p.gaitW ? p.gaits().reduce((s, e) => s + e.dur * (p.gaitW.get(e.n) || 0), 0) : act ? act.getClip().duration : 0;
  const mps = slip / Math.max(1, n) * fps;
  const out = {
    v, standing: p.wIdle > 0.5, takes: shares, rate: +rate.toFixed(2),
    stepsPerMin: dur > 0 ? Math.round(120 / dur * rate) : 0,
    slipMps: +mps.toFixed(2), slipPct: v > 0 ? Math.round(mps / v * 100) : null,
    dir: Math.abs(signed) < 1e-6 ? '0' : (signed > 0 ? '+' : '-'),
    airPct: Math.round(air / frames * 100),
  };
  p.dispose();
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const id = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'm04';
  const asset = await loadAsset(id);
  const rows = opt('--speeds', '0.8,1.3,2,3.6,5,7.2').split(',').map((v) => measure(asset, Number(v), { lock: !process.env.NOLOCK }));
  if (argv.includes('--json')) console.log(JSON.stringify({ person: id, rows }));
  else {
    console.log(`person ${id}${process.env.NOLOCK ? ' (feet not held)' : ''}`);
    console.log('speed m/s | takes (share %)            | rate | steps/min | planted-foot slip m/s | % of body speed | dir | both feet off %');
    for (const r of rows) console.log(`${String(r.v).padStart(9)} | ${r.takes.map((t) => t.join(' ')).join(' + ').padEnd(24)} | ${String(r.rate).padStart(4)} | ${String(r.stepsPerMin).padStart(9)} | ${String(r.slipMps).padStart(21)} | ${String(r.slipPct).padStart(15)} | ${r.dir.padStart(3)} | ${String(r.airPct).padStart(3)}`);
  }
}
