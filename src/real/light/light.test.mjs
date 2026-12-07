// node --test src/real/light/light.test.mjs : the sky model's physics and the shader patches the light depends on.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { skyRadianceJS, sunTransmittanceJS, mieFor } from './skymodel.js';
import { patchCascadeChunks } from './cascades.js';
import { patchHazeChunks } from './haze.js';

const dir = (elDeg, azDeg = 0) => { const e = elDeg * Math.PI / 180, a = azDeg * Math.PI / 180; return [Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)]; };

test('sunlight reddens and dims toward the horizon and is gone below it', () => {
  const m = mieFor(0, 0);
  const t60 = sunTransmittanceJS(dir(60), m), t10 = sunTransmittanceJS(dir(10), m), t2 = sunTransmittanceJS(dir(2), m), tm = sunTransmittanceJS(dir(-3), m);
  assert.ok(t60[1] > t10[1] && t10[1] > t2[1]);
  assert.ok(t10[0] / t10[2] > t60[0] / t60[2], 'low sun is warmer');
  assert.ok(t60[0] / t60[2] < 1.35, 'high sun is not orange');
  assert.deepEqual(tm, [0, 0, 0]);
});

test('clear day sky is blue overhead, brighter at the horizon, dark at night', () => {
  const m = mieFor(0, 0), L = dir(30);
  const z = skyRadianceJS([0, 1, 0], L, m), h = skyRadianceJS(dir(2, 180), L, m);
  assert.ok(z[2] > z[1] && z[1] > z[0], 'zenith is blue');
  assert.ok(h[1] > z[1], 'horizon is brighter than zenith');
  const n = skyRadianceJS([0, 1, 0], dir(-20), m);
  assert.ok(n[2] < z[2] * 0.01, 'no daylight with the sun 20 degrees down');
});

test('haze and cloud raise the Mie term', () => {
  assert.ok(mieFor(1, 0) > mieFor(0, 0));
  assert.ok(mieFor(0, 1) > mieFor(1, 0));
});

test('the cascade patch applies to this three.js and keeps the original shadow path for other lights', () => {
  patchCascadeChunks();
  const c = THREE.ShaderChunk.lights_fragment_begin;
  assert.ok(c.includes('unrWn'), 'two-cascade sun code present');
  assert.ok(c.includes('UNROLLED_LOOP_INDEX == 1'), 'far cascade light carries no light');
  assert.ok(c.includes('getShadow( directionalShadowMap[ i ]'), 'fallback path kept');
});

test('the haze patch keeps the fog uniforms three.js sets', () => {
  patchHazeChunks();
  const f = THREE.ShaderChunk.fog_pars_fragment;
  for (const u of ['fogColor', 'fogDensity', 'fogNear', 'fogFar']) assert.ok(f.includes(u), u);
  assert.ok(THREE.ShaderChunk.fog_vertex.includes('vFogView = mvPosition.xyz'));
});
