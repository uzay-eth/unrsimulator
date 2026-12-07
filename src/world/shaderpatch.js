// Small onBeforeCompile helpers shared by world materials.
import * as THREE from 'three';
import { NIGHT, LAMPLIGHT } from './night.js';

// Adds vWorldPos varying. opts.discardInside: uniform {value: Vector4(x0,z0,x1,z1)} -> fragments inside are discarded.
// opts.noise: amplitude of world-space value noise multiplied into diffuse colour.
// opts.lamps: true -> pools of lamp light from the shared LAMPLIGHT map are added as emission (strength from NIGHT).
export function patchWorldMaterial(mat, opts = {}) {
  const uniforms = {};
  if (opts.discardInside) uniforms.uDiscard = opts.discardInside;
  if (opts.noise) uniforms.uNoiseAmp = { value: opts.noise };
  if (opts.lamps) { uniforms.uLampMap = LAMPLIGHT.map; uniforms.uLampRect = LAMPLIGHT.rect; uniforms.uLampNight = NIGHT; }
  if (opts.core) { uniforms.uCoreMap = opts.core.map; uniforms.uCoreRect = opts.core.rect; }
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    if (prev) prev(shader, r);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    let head = '#include <common>\nvarying vec3 vWorldPos;\n';
    if (opts.discardInside) head += 'uniform vec4 uDiscard;\n';
    if (opts.core) head += 'uniform sampler2D uCoreMap; uniform vec4 uCoreRect;\n';
    if (opts.lamps) head += 'uniform sampler2D uLampMap; uniform vec4 uLampRect; uniform float uLampNight;\n';
    if (opts.noise) head += `uniform float uNoiseAmp;
float wHash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float wNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(wHash(i), wHash(i+vec2(1,0)), f.x), mix(wHash(i+vec2(0,1)), wHash(i+vec2(1,1)), f.x), f.y); }
`;
    let body = '';
    if (opts.discardInside) body += 'if (vWorldPos.x > uDiscard.x && vWorldPos.x < uDiscard.z && vWorldPos.z > uDiscard.y && vWorldPos.z < uDiscard.w) discard;\n';
    if (opts.noise) body += `{ float n = wNoise(vWorldPos.xz*0.35)*0.5 + wNoise(vWorldPos.xz*1.7)*0.35 + wNoise(vWorldPos.xz*0.06)*0.15;
      diffuseColor.rgb *= 1.0 + (n - 0.5) * uNoiseAmp; }\n`;
    let mapFrag = '#include <map_fragment>';
    if (opts.core) mapFrag = `
#ifdef USE_MAP
  vec2 cuv = (vWorldPos.xz - uCoreRect.xy) / (uCoreRect.zw - uCoreRect.xy);
  vec4 coreC = texture2D(uCoreMap, clamp(cuv, 0.0, 1.0));
  vec4 baseC = texture2D(map, vMapUv);
  float inCore = step(0.0, cuv.x) * step(cuv.x, 1.0) * step(0.0, cuv.y) * step(cuv.y, 1.0);
  vec4 sampledDiffuseColor = mix(baseC, coreC, inCore);
  diffuseColor *= sampledDiffuseColor;
#endif`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', head)
      .replace('#include <map_fragment>', mapFrag + '\n' + body);
    if (opts.lamps) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec2 luv = (vWorldPos.xz - uLampRect.xy) / (uLampRect.zw - uLampRect.xy);
  float inb = step(0.0, luv.x) * step(luv.x, 1.0) * step(0.0, luv.y) * step(luv.y, 1.0);
  float pool = texture2D(uLampMap, luv).r * inb;
  float on = smoothstep(0.12, 0.55, uLampNight);
  totalEmissiveRadiance += (diffuseColor.rgb * 0.45 + 0.10) * vec3(1.0, 0.66, 0.34) * (pool * on * 1.7); // warm pool, less tinted by the ground colour (lead tune)
}`);
    }
  };
  mat.customProgramCacheKey = () => 'world' + (opts.discardInside ? 'D' : '') + (opts.noise ? 'N' : '') + (opts.core ? 'C' : '') + (opts.lamps ? 'L' : '') + (opts.key || '');
  return mat;
}

export function hexToColor(h) { return new THREE.Color(h); }
