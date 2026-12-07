// The three older animal layers of src/npc (loop-walking ducks, geese and squirrels that react to nobody).
// While the wildlife of src/life runs they step aside, so the lake does not show two kinds of duck; when it stops,
// or when it was never started (switch off), they are exactly what src/npc made them: the same objects, the same
// instance counts, the same render layers. Nothing but the render layer mask of these three meshes is ever written.
export const OLDER_WILDLIFE = ['npc:ducks', 'npc:geese', 'npc:squirrels'];

// want: { waterfowl: boolean, squirrels: boolean } (a layer is only hidden when src/life replaces it)
export function takeOverOlderWildlife(scene, want) {
  const held = []; // [mesh, mask it had]
  for (const name of OLDER_WILDLIFE) {
    if (name === 'npc:squirrels' ? !want.squirrels : !want.waterfowl) continue;
    const m = scene.getObjectByName(name);
    if (m) { held.push([m, m.layers.mask]); m.layers.mask = 0; }
  }
  let released = false;
  return {
    count: held.length,
    // show them again for a moment (cost measurement) or hide them again
    show(v) { if (!released) for (const [m, mask] of held) m.layers.mask = v ? mask : 0; },
    // give every mesh back the mask it had; after this the handle does nothing
    release() { if (released) return; released = true; for (const [m, mask] of held) m.layers.mask = mask; },
  };
}
