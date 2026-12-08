// Two-cascade sun shadows for the `real` look (lane T6), with no per-material setup: one global shader-chunk patch makes
// directional light 0 (the sun, near cascade) also read light 1's shadow map (the far cascade). Light 1 carries no light
// (colour black): it only owns the far shadow map. Every lane's MeshStandard / MeshPhysical / Lambert / Phong material gets
// the cascades automatically. The patch is applied only when the `real` skin loads this module.
//
// Stable edges: each cascade has a fixed world size (never fitted to the view frustum, which makes edges swim when the
// camera turns) and its centre is snapped to whole shadow-map texels in light space.
import * as THREE from 'three';

export const CASCADE_TIERS = {
  // near: half extent (m), map size, update cadence; far: half extent, map size, update every n frames
  high: { nearHalf: 34, nearMap: 2048, nearEvery: 1, farHalf: 260, farMap: 2048, farEvery: 12, radius: 2.5 },
  medium: { nearHalf: 30, nearMap: 1024, nearEvery: 1, farHalf: 200, farMap: 1024, farEvery: 20, radius: 2.0 },
  low: { nearHalf: 26, nearMap: 512, nearEvery: 2, farHalf: 130, farMap: 512, farEvery: 45, radius: 1.5 },
};

let patched = false;
export function patchCascadeChunks() {
  if (patched) return;
  const SC = THREE.ShaderChunk;
  const old = `		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif`;
  const neu = `		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		#if ( UNROLLED_LOOP_INDEX == 0 ) && ( NUM_DIR_LIGHT_SHADOWS > 1 )
		if ( directLight.visible && receiveShadow ) {
			vec3 unrNc = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
			vec2 unrNe = min( unrNc.xy, 1.0 - unrNc.xy );
			float unrWn = smoothstep( 0.0, 0.12, min( unrNe.x, unrNe.y ) ) * step( 0.0, unrNc.z ) * step( unrNc.z, 1.0 );
			float unrSf = 1.0;
			if ( unrWn < 0.999 ) {
				vec3 unrFc = vDirectionalShadowCoord[ 1 ].xyz / vDirectionalShadowCoord[ 1 ].w;
				vec2 unrFe = min( unrFc.xy, 1.0 - unrFc.xy );
				float unrWf = smoothstep( 0.0, 0.1, min( unrFe.x, unrFe.y ) ) * ( 1.0 - smoothstep( 0.94, 1.0, unrFc.z ) );
				float unrS1 = getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] );
				unrSf = mix( 1.0, unrS1, unrWf );
			}
			float unrSn = 1.0;
			if ( unrWn > 0.001 ) {
				directionalLightShadow = directionalLightShadows[ 0 ];
				unrSn = getShadow( directionalShadowMap[ 0 ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ 0 ] );
			}
			directLight.color *= mix( unrSf, unrSn, unrWn );
		}
		#if NUM_DIR_LIGHTS > 1
		// moving cloud shadows: light 1 (the far cascade, which carries no light) holds (offset u, offset v, cover)
		{
			vec3 unrCP = directionalLights[ 1 ].color;
			if ( unrCP.z > 0.02 ) {
				vec3 unrWp = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
				vec3 unrLw = ( vec4( directionalLights[ 0 ].direction, 0.0 ) * viewMatrix ).xyz;
				vec2 unrQ = ( unrWp.xz + unrLw.xz / max( unrLw.y, 0.12 ) * ( 1500.0 - unrWp.y ) ) / 380.0 + unrCP.xy * 64.0;
				float unrN = unrCloudNoise( unrQ ) * 0.62 + unrCloudNoise( unrQ * 2.3 + 17.0 ) * 0.28 + unrCloudNoise( unrQ * 5.1 + 3.0 ) * 0.10;
				float unrThr = 0.69 - 0.5 * unrCP.z;
				float unrD = smoothstep( unrThr, unrThr + 0.14, unrN );
				directLight.color *= 1.0 - 0.75 * unrD;
			}
		}
		#endif
		#elif ( UNROLLED_LOOP_INDEX == 1 ) && ( NUM_DIR_LIGHT_SHADOWS > 1 )
		directLight.color = vec3( 0.0 );
		#else
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif
		#endif`;
  // periodic value noise (period 64 cells) for the cloud shadows, declared next to the light uniforms
  if (!SC.lights_pars_begin.includes('unrCloudNoise')) {
    SC.lights_pars_begin += `
float unrCloudHash( vec2 p ) { p = mod( p, 64.0 ); return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float unrCloudNoise( vec2 p ) {
	vec2 i = floor( p ), f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( unrCloudHash( i ), unrCloudHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( unrCloudHash( i + vec2( 0.0, 1.0 ) ), unrCloudHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
`;
  }
  const src = SC.lights_fragment_begin;
  if (src.includes(old)) {
    SC.lights_fragment_begin = src.replace(old, neu);
    patched = true;
  } else {
    console.warn('[real/light] three.js lights chunk changed; cascades fall back to the near map only');
  }
}

const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _c = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const ALT = new THREE.Vector3(0, 0, 1);

function setupLight(light, half, map, far) {
  light.castShadow = true;
  const cam = light.shadow.camera;
  cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
  cam.near = 1; cam.far = far;
  cam.updateProjectionMatrix();
  if (light.shadow.mapSize.x !== map) {
    light.shadow.mapSize.set(map, map);
    light.shadow.map?.dispose();
    light.shadow.map = null;
  }
}

export function createCascades(scene, quality) {
  patchCascadeChunks();
  const near = new THREE.DirectionalLight(0xffffff, 1);
  near.name = 'RealSun';
  const far = new THREE.DirectionalLight(0x000000, 1); // its colour is data (cloud shadows), never light: see the patch
  far.name = 'RealSunFarCascade';
  scene.add(near, near.target, far, far.target);
  let tier = CASCADE_TIERS[quality] || CASCADE_TIERS.high;
  let frame = 0;
  const DIST = 600; // light distance from the cascade centre

  function applyTier(q) {
    tier = CASCADE_TIERS[q] || CASCADE_TIERS.high;
    setupLight(near, tier.nearHalf, tier.nearMap, DIST + 300);
    setupLight(far, tier.farHalf, tier.farMap, DIST + 500);
    // bias in light-depth units; normal bias in world metres scaled to texel size
    near.shadow.bias = -0.00025;
    near.shadow.normalBias = (tier.nearHalf * 2 / tier.nearMap) * 1.2;
    far.shadow.bias = -0.0006;
    far.shadow.normalBias = (tier.farHalf * 2 / tier.farMap) * 1.4;
    near.shadow.radius = tier.radius;
    far.shadow.radius = Math.max(1, tier.radius * 0.6);
  }
  applyTier(quality);

  function place(light, centre, dir, half, mapSize) {
    const ref = Math.abs(dir.y) > 0.96 ? ALT : UP;
    _right.crossVectors(ref, dir).normalize();
    _up.crossVectors(dir, _right).normalize();
    const texel = (half * 2) / mapSize;
    const px = Math.round(centre.dot(_right) / texel) * texel;
    const py = Math.round(centre.dot(_up) / texel) * texel;
    const pz = centre.dot(dir);
    _c.set(0, 0, 0).addScaledVector(_right, px).addScaledVector(_up, py).addScaledVector(dir, pz);
    light.target.position.copy(_c);
    light.position.copy(_c).addScaledVector(dir, DIST);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();
  }

  const _nc = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const lastNearC = new THREE.Vector3(1e9, 0, 0);
  const lastNearD = new THREE.Vector3();
  let lastNearFrame = -1e9;
  const lastFarC = new THREE.Vector3(1e9, 0, 0);
  const lastFarD = new THREE.Vector3();
  let lastFarFrame = -1e9;
  return {
    near, far,
    get tier() { return tier; },
    applyTier,
    // cloud shadows: offset in units of the 64-cell noise period (wrapped to 0..1), cover 0..1 (0 = none)
    setClouds(u, v, cover) {
      far.intensity = 1;
      far.color.setRGB(((u % 1) + 1) % 1, ((v % 1) + 1) % 1, cover);
    },
    // dir: unit vector toward the light; focus: player; camera: for the look-ahead of the near cascade
    update(dir, focus, camera) {
      frame++;
      _fwd.set(0, 0, -1);
      if (camera) { camera.getWorldDirection(_fwd); }
      _fwd.y = 0;
      if (_fwd.lengthSq() < 1e-6) _fwd.set(0, 0, -1); else _fwd.normalize();
      // near cascade: around the player, pushed ahead along the view so the ground in front is covered
      _nc.copy(focus).addScaledVector(_fwd, tier.nearHalf * 0.45);
      if ((tier.nearEvery || 1) > 1) {
        near.shadow.autoUpdate = false;
        const movedNear = _nc.distanceToSquared(lastNearC) > 1.0 || Math.abs(dir.x - lastNearD.x) + Math.abs(dir.y - lastNearD.y) + Math.abs(dir.z - lastNearD.z) > 0.002;
        if (movedNear || frame - lastNearFrame >= tier.nearEvery || !near.shadow.map) {
          lastNearFrame = frame; lastNearC.copy(_nc); lastNearD.copy(dir);
          place(near, _nc, dir, tier.nearHalf, near.shadow.mapSize.x);
          near.shadow.needsUpdate = true;
        }
      } else {
        place(near, _nc, dir, tier.nearHalf, near.shadow.mapSize.x);
        near.shadow.autoUpdate = true;
      }
      // far cascade: further ahead; refreshed every farEvery frames
      // far cascade: further ahead. It only shades ground beyond the near cascade (34 m+), where a few frames of
      // staleness cannot be seen, so it is redrawn only when the view moved 10 m, the sun moved, or every farEvery frames
      // (this keeps the second shadow pass, which redraws every caster, off most frames)
      _nc.copy(focus).addScaledVector(_fwd, tier.farHalf * 0.5);
      far.shadow.autoUpdate = false;
      const movedFar = _nc.distanceToSquared(lastFarC) > 100 || Math.abs(dir.x - lastFarD.x) + Math.abs(dir.y - lastFarD.y) + Math.abs(dir.z - lastFarD.z) > 0.002;
      if (movedFar || frame - lastFarFrame >= tier.farEvery || !far.shadow.map) {
        lastFarFrame = frame; lastFarC.copy(_nc); lastFarD.copy(dir);
        place(far, _nc, dir, tier.farHalf, far.shadow.mapSize.x);
        far.shadow.needsUpdate = true;
      }
    },
    dispose() {
      scene.remove(near, near.target, far, far.target);
      near.shadow.map?.dispose(); far.shadow.map?.dispose();
    },
  };
}
