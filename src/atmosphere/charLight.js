// Shared reactive uniforms connecting src/atmosphere/ night state to character & mount
// materials in src/avatar/ (zero extra lights, zero extra draw calls).

import * as THREE from 'three';

export const CHAR_LIGHT_UNIFORMS = {
  uCharNight: { value: 0 },
  uCharMoonDir: { value: new THREE.Vector3(0.3, 0.78, 0.55).normalize() },
};

let activeAtmospheres = 0;

export function registerCharLightAtmosphere() {
  activeAtmospheres++;
}

export function unregisterCharLightAtmosphere() {
  activeAtmospheres = Math.max(0, activeAtmospheres - 1);
}

export function isCharLightAtmosphereDriven() {
  return activeAtmospheres > 0;
}

export function updateCharLight(nightFactor, moonDir) {
  CHAR_LIGHT_UNIFORMS.uCharNight.value = Math.min(1, Math.max(0, Number(nightFactor) || 0));
  if (moonDir) {
    const v = CHAR_LIGHT_UNIFORMS.uCharMoonDir.value;
    v.copy(moonDir);
    if (v.y < 0.35) v.y = 0.35;
    if (v.lengthSq() > 1e-6) v.normalize();
    else v.set(0.3, 0.78, 0.55).normalize();
  }
}
