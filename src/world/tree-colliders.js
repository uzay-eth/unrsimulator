// A well stays at grade. Only its lower trunk is solid, using the authored
// trunk radius in all looks. The cylinder extends 25 cm below the terrain
// sample and 3 m above it to cover the walking body and a jump from that grade.
// The client registers these after tree placement. Hunt placement and the
// server's terrain/building/landmark floor model still use the raw world data.
export function registerTreeColliders(ctx) {
  if (typeof ctx.addCollider !== 'function') return;
  for (const { x, z, trunkRadius } of ctx.world.treeWells ?? []) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(trunkRadius) || trunkRadius <= 0) continue;
    const ground = ctx.heightAt(x, z);
    if (!Number.isFinite(ground)) continue;
    ctx.addCollider({ type: 'cyl', x, z, r: trunkRadius, y0: ground - 0.25, y1: ground + 3 });
  }
}
