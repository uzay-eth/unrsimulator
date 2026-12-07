// Extend only the hidden lower wall edge. Rooflines, doors, footprints and collision
// keep the surveyed datum. Sample at half a DEM cell along courtyard walls as well.
export function fitFoundations(world, heightAt) {
  for (const b of world.buildings) {
    let low = b.base - 1;
    for (const ring of [b.fp, ...(b.holes || [])]) {
      for (let i = 0; i < ring.length; i++) {
        const [x, z] = ring[i],
          [endX, endZ] = ring[(i + 1) % ring.length];
        const dx = endX - x,
          dz = endZ - z;
        const n = Math.max(1, Math.ceil(Math.hypot(dx, dz)));
        for (let j = 0; j < n; j++) low = Math.min(low, heightAt(x + (dx * j) / n, z + (dz * j) / n) - 0.1);
      }
    }
    b.foundationBottom = low;
  }
}
