// A walk cycle without a renderer (no GPU, no browser): the skeleton of one person, seen from its left side, drawn
// as a stick figure every `step` seconds while it moves over a ground marked every half metre. The marks are fixed
// to the ground, so a planted foot that slides shows as a foot leaving its mark.
//   node src/real/people/tools/skeleton-strip.mjs <out.png> [personId=m04] [scenario=walk|run|stroll|stop|start|turn|idle] [frames=10] [step=0.1]
// Left leg and arm red, right blue, spine and head black. One panel per frame, time left to right.
import { execFileSync } from 'node:child_process';
import { THREE, loadAsset, makePerson } from './node-rig.mjs';

const [out, id = 'm04', scenario = 'walk', nArg = '10', stepArg = '0.1'] = process.argv.slice(2);
const N = Number(nArg), STEP = Number(stepArg);
const profile = (t) => {
  if (scenario === 'walk') return { v: 3.6 };
  if (scenario === 'run') return { v: 7.2 };
  if (scenario === 'stroll') return { v: 1.3 };
  if (scenario === 'stop') return { v: t < 2 ? 3.6 : 3.6 * Math.exp(-12 * (t - 2)) };
  if (scenario === 'start') return { v: t < 2 ? 0 : 3.6 * (1 - Math.exp(-9 * (t - 2))) };
  if (scenario === 'turn') return { v: 0, tr: t >= 2 && t < 3.05 ? 3 : 0 };
  return { v: 0 };
};
const from = { walk: 3, run: 3, stroll: 3, stop: 1.85, start: 1.9, turn: 1.9, idle: 2 }[scenario] ?? 2;
const p = makePerson(await loadAsset(id));
const B = p.bones, W = 150, H = 230, PX = 105; // px per metre
const img = new Uint8Array(W * N * H * 3).fill(255);
const put = (x, y, c) => { x |= 0; y |= 0; if (x < 0 || y < 0 || x >= W * N || y >= H) return; const i = (y * W * N + x) * 3; img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; };
const line = (x0, y0, x1, y1, c, th = 2) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) + 1; for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n; for (let a = 0; a < th; a++) for (let b = 0; b < th; b++) put(x + a, y + b, c); } };
const disc = (x, y, r, c) => { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (a * a + b * b <= r * r) put(x + a, y + b, c); };
const v3 = new THREE.Vector3();
const dt = 1 / 60; let t = 0, x = 0, heading = 0, frame = 0;
const chains = [
  [[40, 40, 40], ['pelvis', 'spine', 'spine1', 'spine2', 'neck', 'head']],
  [[40, 90, 220], ['rUpper', 'rFore', 'rHand']], [[40, 90, 220], ['pelvis', 'rThigh', 'rCalf', 'rFoot', 'rToe']],
  [[215, 40, 40], ['lUpper', 'lFore', 'lHand']], [[215, 40, 40], ['pelvis', 'lThigh', 'lCalf', 'lFoot', 'lToe']],
];
while (frame < N) {
  const { v = 0, tr = 0 } = profile(t);
  x += v * dt; heading += tr * dt;
  p.object.position.set(0, 0, -x); p.object.rotation.y = heading;
  p.update(dt, { speed: v, grounded: true, turnRate: tr });
  t += dt;
  if (t + 1e-9 < from + frame * STEP) continue;
  p.object.updateMatrixWorld(true);
  // the panel follows the body; the view is from the person's left (world -x), so forward (-z) is to the right
  const ox = frame * W + W / 2, gy = H - 22, cz = -x;
  const sx = (wz) => ox + (cz - wz) * PX, sy = (wy) => gy - wy * PX;
  line(frame * W, gy + 2, frame * W + W - 1, gy + 2, [150, 150, 150], 1);
  for (let m = Math.ceil((cz - 0.7) * 2) / 2; m <= cz + 0.7; m += 0.5) { const px = ox + (cz - m) * PX; if (px > frame * W + 1 && px < frame * W + W - 2) line(px, gy + 2, px, gy + (Math.abs(m % 1) < 1e-6 ? 12 : 7), [110, 110, 110], 1); }
  for (let yy = 0; yy < H; yy += 3) put(frame * W, yy, [220, 220, 220]);
  for (const [c, names] of chains) {
    let prev = null;
    for (const n of names) { B[n].getWorldPosition(v3); const q = [sx(v3.z), sy(v3.y)]; if (prev) line(prev[0], prev[1], q[0], q[1], c, 2); prev = q; }
  }
  B.head.getWorldPosition(v3); disc(sx(v3.z), sy(v3.y + 0.09), 9, [40, 40, 40]);
  frame++;
}
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W * N}x${H}`, '-i', '-', out], { input: Buffer.from(img) });
console.log('strip', out, `${id} ${scenario}: ${N} frames from ${from} s, ${STEP} s apart`);
