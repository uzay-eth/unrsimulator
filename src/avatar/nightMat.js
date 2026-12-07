// Stylized night readability shader patch for characters & mounts (owner: Neon A).
// Zero extra lights, zero extra draw calls: patches MeshStandardMaterials on student avatars,
// bicycles, adventurer costumes (src/costume/), and horses (src/costume/horse.js) so local
// players, remote players, and talkable NPCs stay clearly separated from dark ground at night.

import {
  CHAR_LIGHT_UNIFORMS,
  isCharLightAtmosphereDriven,
  updateCharLight,
} from '../atmosphere/charLight.js';

const PATCH_FLAG = '__unrCharNightPatched';

const BIKE_LIGHT_SNIPPET = /* glsl */ `
      float _isTail = step( 0.50, _baseC.r ) * step( _baseC.g, 0.12 ) * step( _baseC.b, 0.12 );
      float _isHead = step( 0.92, _baseC.r ) * step( 0.84, _baseC.g ) * step( _baseC.b, 0.80 );
      totalEmissiveRadiance += ( _isTail * vec3( 1.65, 0.18, 0.10 ) + _isHead * vec3( 1.55, 1.38, 0.92 ) ) * _nf;
`;

function buildNightFragmentSnippet(bikeLights) {
  return /* glsl */ `
#include <emissivemap_fragment>
{
  float _nf = smoothstep( 0.08, 0.85, uCharNight );
  if ( _nf > 0.001 ) {
    vec3 _baseC = diffuseColor.rgb;
    // 1. Hue-preserving night albedo lift: darks (navy hoodie, bay coat, tyres) respond cleanly
    //    to moonlight & hemisphere fill while preserving saturation and keeping whites/skin natural.
    float _lum = dot( _baseC, vec3( 0.2126, 0.7152, 0.0722 ) );
    float _albedoGain = mix( 1.52, 1.06, smoothstep( 0.02, 0.36, _lum ) );
    diffuseColor.rgb = mix( _baseC, _baseC * _albedoGain + vec3( 0.004, 0.005, 0.008 ), _nf );

    // 2. Restrained sculpted night character fill (cool night sky above, warm campus bounce below)
    vec3 _cn = normalize( normal );
    vec3 _cv = normalize( vViewPosition );
    float _ndv = clamp( dot( _cn, _cv ), 0.0, 1.0 );
    vec3 _vUp = normalize( viewMatrix[1].xyz );
    float _upG = clamp( dot( _cn, _vUp ) * 0.5 + 0.5, 0.0, 1.0 );
    vec3 _bounce = mix( vec3( 0.76, 0.62, 0.46 ), vec3( 0.56, 0.72, 0.98 ), _upG );
    float _form = ( 0.32 + 0.68 * _ndv ) * ( 0.62 + 0.38 * _upG );
    float _mBoost = 1.0 + metalnessFactor * 0.25;
    vec3 _fill = ( diffuseColor.rgb * 0.95 + vec3( 0.006, 0.008, 0.012 ) ) * _bounce * ( 0.19 * _form * _mBoost );

    // 3. Crisp directional moonlit rim along silhouette edges (clean interior, sharp separation from ground)
    vec3 _vMoon = normalize( mat3( viewMatrix ) * uCharMoonDir );
    float _moonSide = clamp( dot( _cn, _vMoon ) * 0.5 + 0.5, 0.0, 1.0 );
    float _rimEdge = smoothstep( 0.30, 0.94, 1.0 - _ndv );
    float _rimMask = _rimEdge * _rimEdge;
    float _rimBias = 0.40 + 0.38 * _upG + 0.28 * _moonSide;
    vec3 _rimTint = mix( vec3( 0.58, 0.76, 1.0 ), _baseC * 1.35 + vec3( 0.10 ), 0.24 );
    vec3 _rim = _rimTint * ( _rimMask * ( 0.30 + metalnessFactor * 0.14 ) * _rimBias );

    totalEmissiveRadiance += ( _fill + _rim ) * _nf;${bikeLights ? BIKE_LIGHT_SNIPPET : ''}
  }
}
`;
}

/**
 * Idempotently patch a MeshStandardMaterial with stylized night character rim & fill lighting.
 * Safe on shared materials (student, bicycle, adventurer costume, horse).
 */
export function patchCharacterNightMaterial(mat, opts = {}) {
  if (!mat || !mat.isMeshStandardMaterial) return mat;
  if (!mat.userData) mat.userData = {};
  if (mat.userData[PATCH_FLAG]) return mat;
  mat.userData[PATCH_FLAG] = true;

  const bikeLights = Boolean(opts.bikeLights);
  const keyTag = bikeLights ? '|unrCharNightBikeV1' : '|unrCharNightV1';
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey =
    typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;

  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uCharNight = CHAR_LIGHT_UNIFORMS.uCharNight;
    shader.uniforms.uCharMoonDir = CHAR_LIGHT_UNIFORMS.uCharMoonDir;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uCharNight;\nuniform vec3 uCharMoonDir;',
      )
      .replace('#include <emissivemap_fragment>', buildNightFragmentSnippet(bikeLights));
  };

  mat.customProgramCacheKey = () => (prevCacheKey ? prevCacheKey() : '') + keyTag;
  mat.needsUpdate = true;
  return mat;
}

/**
 * Traverse any avatar/mount Object3D and patch all unpatched MeshStandardMaterials
 * (covers delegated adventurer costumes and lazily created horses without editing src/costume/).
 */
export function patchAvatarObjectMaterials(root) {
  if (!root || typeof root.traverse !== 'function') return;
  root.traverse((obj) => {
    if (!obj || !obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      for (let i = 0; i < obj.material.length; i++) {
        patchCharacterNightMaterial(obj.material[i]);
      }
    } else {
      patchCharacterNightMaterial(obj.material);
    }
  });
}

/**
 * Fallback sync for standalone contexts that supply ctx.nightFactor() without createAtmosphere().
 */
export function syncCharNightFallback(ctx) {
  if (isCharLightAtmosphereDriven() || !ctx) return;
  if (typeof ctx.nightFactor === 'function') {
    const nf = Number(ctx.nightFactor());
    if (Number.isFinite(nf)) {
      const atm = typeof ctx.getAtmosphere === 'function' ? ctx.getAtmosphere() : null;
      updateCharLight(nf, atm?.moonDir || null);
    }
  }
}
