export function createMaterialRegistry(THREE) {
  const entries = new Map();
  function get(id) {
    if (!entries.has(id)) entries.set(id, new THREE.MeshStandardMaterial({color: 0xb9b2a5, roughness: 0.85}));
    return entries.get(id);
  }
  return {
    get,
    register(id, material) {
      if (!entries.has(id)) {
        entries.set(id, material);
        return material;
      }
      const shared = get(id);
      if (material !== shared) {
        shared.copy(material);
        shared.onBeforeCompile = material.onBeforeCompile;
        shared.customProgramCacheKey = material.customProgramCacheKey;
      }
      shared.needsUpdate = true;
      return shared;
    },
  };
}
