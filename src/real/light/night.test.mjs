// The lamps' point lights (src/real/light/night.js stepLights): a light never changes lamp while it is lit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stepLights, LIGHT_FADE_S, LIGHT_BAND, LIGHT_PEAK, NIGHT_TIERS } from './night.js';

const mk = (n) => Array.from({ length: n }, () => ({ lamp: null, cur: 0 }));
// a street of lamps every 18 m, two rows
const street = () => { const out = []; for (let i = 0; i < 60; i++) { out.push({ x: i * 18, z: -6, id: 'a' + i }); out.push({ x: i * 18 + 9, z: 7, id: 'b' + i }); } return out; };
const byDist = (lamps, cx, cz) => lamps.slice().sort((p, q) => Math.hypot(p.x - cx, p.z - cz) - Math.hypot(q.x - cx, q.z - cz));

test('standing still: the nearest lamps are lit, each by one light, and the farthest of them is the dimmest', () => {
  const lamps = street(), slots = mk(6);
  for (let i = 0; i < 60; i++) stepLights(slots, byDist(lamps, 100, 0), 100, 0, 6, 1 / 60);
  const lit = slots.filter((s) => s.lamp);
  assert.equal(lit.length, 6);
  assert.equal(new Set(lit.map((s) => s.lamp.id)).size, 6, 'no lamp has two lights');
  const want = byDist(lamps, 100, 0).slice(0, 6).map((l) => l.id).sort();
  assert.deepEqual(lit.map((s) => s.lamp.id).sort(), want);
  const nearest = lit.reduce((a, b) => (Math.hypot(a.lamp.x - 100, a.lamp.z) < Math.hypot(b.lamp.x - 100, b.lamp.z) ? a : b));
  assert.equal(nearest.cur, 1);
  for (const s of lit) assert.ok(s.cur >= 0 && s.cur <= 1);
});

for (const [name, speed, dt, rescan] of [['walking', 6, 1 / 60, 0.5], ['running at 30 frames a second', 9, 1 / 30, 0.5], ['on the broom', 26, 1 / 60, 0.3], ['on the broom at 20 frames a second', 26, 1 / 20, 0.3]]) {
  test(`${name}: no light moves while it is lit, and no light's brightness jumps`, () => {
    for (const n of [NIGHT_TIERS.high.lights, NIGHT_TIERS.medium.lights]) {
      const lamps = street(), slots = mk(6);
      let cands = byDist(lamps, 0, 0), since = 0, x = 0;
      const prev = slots.map(() => ({ lamp: null, cur: 0 }));
      let moves = 0, maxStep = 0, litSum = 0, frames = 0;
      for (let t = 0; t < 40; t += dt) {
        x += speed * dt; since += dt;
        // the candidate list is as old as the last scan (every half second or 8 m), as in the game
        if (since >= rescan || speed * since > 8) { cands = byDist(lamps, x, 0); since = 0; }
        stepLights(slots, cands, x, 0, n, dt);
        slots.forEach((s, i) => {
          const p = prev[i];
          if (s.lamp !== p.lamp) {
            moves++;
            // it left its old lamp dark and starts dark at the new one
            assert.ok(p.cur <= dt / LIGHT_FADE_S + 1e-9, `${name}: a light left a lamp at brightness ${p.cur}`);
            assert.ok(s.cur <= dt / LIGHT_FADE_S + 1e-9, `${name}: a light appeared at brightness ${s.cur}`);
          }
          maxStep = Math.max(maxStep, Math.abs(s.cur - p.cur));
          p.lamp = s.lamp; p.cur = s.cur;
          if (i >= n) assert.equal(s.cur, 0);
        });
        litSum += slots.reduce((a, s) => a + s.cur, 0); frames++;
      }
      assert.ok(moves > 10, `the lights do follow the camera (${moves} moves)`);
      assert.ok(maxStep <= dt / LIGHT_FADE_S + 1e-9, `largest change in one frame ${maxStep}`);
      // and they are not left dark: on average most of the tier's lights are lit
      assert.ok(litSum / frames > n * 0.55, `mean lit ${litSum / frames} of ${n}`);
    }
  });
}

test('a jump across the campus: the old lamps fade out before the lights move, within the fade time', () => {
  const lamps = street(), slots = mk(6);
  for (let i = 0; i < 60; i++) stepLights(slots, byDist(lamps, 50, 0), 50, 0, 6, 1 / 60);
  const before = slots.map((s) => s.lamp.id);
  const far = byDist(lamps, 900, 0);
  stepLights(slots, far, 900, 0, 6, 1 / 60);
  assert.deepEqual(slots.map((s) => s.lamp?.id), before, 'the first frame after the jump: still on the old lamps, dimming');
  let frames = 1;
  while (slots.some((s) => s.lamp && before.includes(s.lamp.id)) && frames < 600) { stepLights(slots, far, 900, 0, 6, 1 / 60); frames++; }
  assert.ok(frames / 60 <= LIGHT_FADE_S + 0.05, `all moved after ${frames} frames`);
  for (let i = 0; i < 60; i++) stepLights(slots, far, 900, 0, 6, 1 / 60);
  assert.deepEqual(slots.map((s) => s.lamp.id).sort(), far.slice(0, 6).map((l) => l.id).sort());
});

test('fewer lamps than lights, none at all, and a tier with no lights', () => {
  const two = [{ x: 0, z: 5 }, { x: 0, z: 30 }];
  const slots = mk(6);
  for (let i = 0; i < 60; i++) stepLights(slots, two, 0, 0, 6, 1 / 60);
  assert.equal(slots.filter((s) => s.lamp).length, 2);
  assert.ok(slots.filter((s) => s.lamp).every((s) => s.cur === 1), 'with no lamp left out, both are fully lit');
  for (let i = 0; i < 60; i++) stepLights(slots, [], 0, 0, 6, 1 / 60);
  assert.ok(slots.every((s) => !s.lamp && s.cur === 0));
  const low = mk(6);
  stepLights(low, street(), 0, 0, NIGHT_TIERS.low.lights, 1 / 60);
  assert.ok(low.every((s) => !s.lamp && s.cur === 0));
  // a tier change from 6 to 3 puts the other three out at once
  const s6 = mk(6);
  for (let i = 0; i < 60; i++) stepLights(s6, byDist(street(), 100, 0), 100, 0, 6, 1 / 60);
  stepLights(s6, byDist(street(), 100, 0), 100, 0, 3, 1 / 60);
  assert.ok(s6.slice(3).every((s) => !s.lamp && s.cur === 0));
});

test('odd input never leaves a brightness that is not a number: lamps on one spot, a lamp without a place, a bad frame time', () => {
  const ok = (slots) => { for (const s of slots) assert.ok(s.cur >= 0 && s.cur <= 1, 'brightness ' + s.cur); };
  // every lamp on the camera's own spot: the distance to the first lamp without a light is 0 (they stay dark)
  const pile = Array.from({ length: 9 }, (_, i) => ({ x: 5, z: 5, id: 'p' + i }));
  const a = mk(6);
  for (let i = 0; i < 40; i++) { stepLights(a, pile, 5, 5, 6, 1 / 60); ok(a); }
  // a lamp without a place is passed over, the others are lit as ever
  const lamps = [{ x: NaN, z: 0, id: 'bad' }, ...byDist(street(), 100, 0)];
  const b = mk(6);
  for (let i = 0; i < 40; i++) { stepLights(b, lamps, 100, 0, 6, 1 / 60); ok(b); }
  assert.ok(b.every((s) => s.lamp && s.lamp.id !== 'bad'));
  assert.equal(b.filter((s) => s.cur > 0).length, 6);
  // a frame time that is not a number, negative or endless: nothing moves by the first two, the last is one full step
  const c = mk(6), near = byDist(street(), 100, 0);
  for (let i = 0; i < 40; i++) stepLights(c, near, 100, 0, 6, 1 / 60);
  const was = c.map((s) => s.cur);
  for (const dt of [NaN, -1, undefined]) { stepLights(c, near, 100, 0, 6, dt); ok(c); assert.deepEqual(c.map((s) => s.cur), was); }
  stepLights(c, near, 100, 0, 6, Infinity); ok(c);
});

test('the module: the lights stay in the scene from dusk to dawn, pools and globes fade before the posts end, and the night is a little dimmer', () => {
  const src = readFileSync(new URL('./night.js', import.meta.url), 'utf8');
  assert.match(src, /l\.visible = lightsOn && i < tier\.lights;/, 'no light count change while playing (no shader rebuild)');
  assert.match(src, /l\.intensity = l\.visible \? LIGHT_PEAK \* on \* s\.cur : 0;/);
  assert.ok(LIGHT_PEAK < 32 && LIGHT_PEAK >= 20, 'a little dimmer than 32 cd');
  assert.ok(LIGHT_BAND > 0.4 && LIGHT_BAND < 1);
  assert.match(src, /vOn = aOn \* \(1\.0 - smoothstep\(uFade\.x, uFade\.y, distance\(instanceMatrix\[3\]\.xz, cameraPosition\.xz\)\)\);/);
  const lamp = readFileSync(new URL('../ground/furniture.js', import.meta.url), 'utf8');
  assert.match(lamp, /heads\.userData\.drawR = drawR;/);
  assert.match(lamp, /float grow = max\(1\.0, \$\{LAMP_MIN_PX\.toFixed\(1\)\} \/ max\(lpx, 1e-4\)\);/);
  assert.match(lamp, /vLampK = \(1\.0 - smoothstep\(uLampView\.y, uLampView\.z, distance\(lw\.xz, cameraPosition\.xz\)\)\) \/ \(grow \* grow\);/);
  assert.match(lamp, /export const LAMP_HEAD_GLOW = 1\.4;/);
});

test('the lamp globes have ONE per-draw hook: it sets the picture height for the far-away rule and updates the buckets', () => {
  // a second assignment replaces the first: the globes then kept the starting height and were drawn tens of metres wide
  const lamp = readFileSync(new URL('../ground/furniture.js', import.meta.url), 'utf8');
  const hooks = lamp.match(/heads\.onBeforeRender\s*=/g) || [];
  assert.equal(hooks.length, 1);
  assert.match(lamp, /heads\.onBeforeRender = \(renderer\) => \{ lampView\.value\.x = renderer\.getDrawingBufferSize\(_buf\)\.y \/ 2; api\.update\(\); \};/);
  const xmas = readFileSync(new URL('../../xmas/geometry.js', import.meta.url), 'utf8');
  assert.equal((xmas.match(/lightsMesh\.onBeforeRender\s*=/g) || []).length, 1);
});
