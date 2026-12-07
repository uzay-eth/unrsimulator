// Aerial perspective for the `real` look (lane T6): height-aware exponential haze with sunlight scattered toward the eye.
// One global patch of three's fog chunks (loaded only by the `real` skin):
//  - extinction falls off with altitude (scale height 700 m), so the Sierra and Peavine fade into blue haze while the
//    valley stays clear at walking distance;
//  - FogExp2.density is read as extinction per metre (not squared, unlike three's default);
//  - lit materials add in-scattered sunlight around the sun (Mie forward lobe) from directional light 0, so the haze is
//    brighter and warmer toward the sun, as real haze is.
import * as THREE from 'three';

export const HAZE_SCALE_HEIGHT = 700;

let patched = false;
export function patchHazeChunks() {
  if (patched) return;
  const SC = THREE.ShaderChunk;
  SC.fog_pars_vertex = `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogView;
#endif
`;
  SC.fog_vertex = `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogView = mvPosition.xyz;
#endif
`;
  SC.fog_pars_fragment = `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogView;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`;
  SC.fog_fragment = `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float unrDist = length( vFogView );
		vec3 unrDirW = normalize( ( vec4( vFogView, 0.0 ) * viewMatrix ).xyz );
		float unrA = cameraPosition.y / ${HAZE_SCALE_HEIGHT.toFixed(1)};
		float unrB = ( cameraPosition.y + unrDirW.y * unrDist ) / ${HAZE_SCALE_HEIGHT.toFixed(1)};
		float unrDh = unrB - unrA;
		float unrHf = abs( unrDh ) > 1e-3 ? ( exp( - unrA ) - exp( - unrB ) ) / unrDh : exp( - unrA );
		float fogFactor = 1.0 - exp( - fogDensity * unrDist * clamp( unrHf, 0.0, 4.0 ) );
		vec3 unrFogCol = fogColor;
		#if defined( RE_Direct ) && ( NUM_DIR_LIGHTS > 0 )
			float unrMu = max( dot( normalize( vFogView ), directionalLights[ 0 ].direction ), 0.0 );
			unrFogCol += directionalLights[ 0 ].color * ( 0.004 + 0.08 * pow( unrMu, 12.0 ) );
		#endif
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		vec3 unrFogCol = fogColor;
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, unrFogCol, fogFactor );
#endif
`;
  patched = true;
}
