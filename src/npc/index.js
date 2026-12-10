// Scripted campus NPCs & wildlife for UNR Simulator (Milestone 2, Part C + Part E talkables()).
// Contract: docs/ENGINE-API.md "NPC" & "Part E additions".
//   - Deterministic from ctx.renoNow() and a fixed seed (no server sync, no network, no AI/LLM APIs).
//   - Instanced crowd & wildlife: 9 draw calls max (<= 12 budget).
//   - 10 talkable landmark characters built with createAvatar(ctx, look) + verified facts in docs/NPC-FACTS.md.
//   - Scales cleanly with ctx.quality ('high' ~250, 'medium' ~150, 'low' ~70 within 300 m) and 'quality' events.

import { buildCampusGraph, makeWaterTester } from './graph.js';
import { CrowdSimulation } from './sim.js';
import { CrowdRenderer } from './meshes.js';
import { TalkableManager } from './talkables.js';

export function createNPCs(ctx) {
  const waterAt = makeWaterTester(ctx);
  const graph = buildCampusGraph(ctx, waterAt);
  const talkableMgr = new TalkableManager(ctx, graph);
  const sim = new CrowdSimulation(ctx, graph, talkableMgr.anchors);
  const renderer = new CrowdRenderer(ctx);

  let disposed = false;

  // crowd shadows only on high quality: on phones they cost ~380k shadow-pass triangles (lead fix after the M2 review)
  // layers are wrappers {mesh, ...}; keep the layers that never cast (ducks, squirrels) off on every level
  const castBase = new Map();
  for (const l of Object.values(renderer.layers || {})) { const m = l?.mesh || l; if (m?.isMesh) castBase.set(m, m.castShadow); }
  const applyShadows = (q) => { for (const [m, base] of castBase) m.castShadow = base && q === 'high'; };
  const onQuality = (e) => {
    const q = e?.detail?.quality || ctx.quality;
    if (q) { sim.setQuality(q); applyShadows(q); }
  };
  applyShadows(ctx.quality);
  ctx.events?.addEventListener?.('quality', onQuality);

  function update(dt, camera, player) {
    if (disposed) return;
    if (ctx.quality && ctx.quality !== sim.quality) {
      sim.setQuality(ctx.quality);
      applyShadows(ctx.quality);
    }
    const p = player || ctx.getPlayer?.() || null;
    sim.update(dt, camera, p);
    talkableMgr.update(dt, camera, p);
    renderer.sync(sim.buckets);
  }

  function talkableNear(x, z, radius = 3.5) {
    if (disposed) return null;
    return talkableMgr.talkableNear(x, z, radius);
  }

  function talkables() {
    if (disposed) return [];
    return talkableMgr.talkables();
  }

  function count() {
    if (disposed) return 0;
    return sim.visibleCount + talkableMgr.visibleCount();
  }

  function debugStats() {
    const B = sim.buckets;
    return {
      quality: sim.quality,
      total: count(),
      crowdVisible: sim.visibleCount,
      talkablesVisible: talkableMgr.visibleCount(),
      talkablesTotal: talkableMgr.items.length,
      crowdDrawCalls: renderer.activeDrawCalls(),
      walkers: B.walkersA.length + B.walkersB.length + B.walkersC.length,
      sitters: B.sitters.length,
      cyclists: B.cyclists.length,
      scooters: B.scooters.length,
      ducks: B.ducks.length,
      geese: B.geese.length,
      squirrels: B.squirrels.length,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    ctx.events?.removeEventListener?.('quality', onQuality);
    renderer.dispose();
    talkableMgr.dispose();
  }

  return {
    update,
    talkableNear,
    talkables,
    // a campus character steered by another module for a while (snow: a duel); see TalkableManager.drive
    driveTalkable: (nameOrId, m) => (disposed ? false : talkableMgr.drive(nameOrId, m)),
    talkablePlace: (nameOrId) => (disposed ? null : talkableMgr.placeOf(nameOrId)),
    // the Quad market (src/quadhub): people who stand on the square; see TalkableManager
    placeOnHub: (id, spot, tag) => (disposed ? false : talkableMgr.placeOnHub(id, spot, tag)),
    addHubPerson: (spec) => (disposed ? false : talkableMgr.addHubPerson(spec)),
    // a character at a fixed campus spot (the professors, src/errands); see TalkableManager.addCampusPerson
    addCampusPerson: (spec) => (disposed ? false : talkableMgr.addCampusPerson(spec)),
    removePerson: (id) => (disposed ? false : talkableMgr.removePerson(id)), // src/campusguide: Sage leaves when the switch goes off
    setTalkableLines: (id, lines) => (disposed ? false : talkableMgr.setLines(id, lines)),
    standers: () => (disposed ? [] : talkableMgr.standers()),
    setCarded: (id, on) => (disposed ? false : talkableMgr.setCarded(id, on)),
    count,
    debugStats,
    dispose,
  };
}
