import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
  offsetRing,
  buildingHeights,
  addLocalStairs,
  addLocalColliderBox,
  computeEntrance,
  resolveBuilding,
  groundY,
  tintHex,
  mixHex,
} from './lib.js';

export const LAWLOR_EVENTS_CENTER = {
  id: 'lawlor-events-center',
  name: 'Lawlor Events Center',
  replaces: ['w354410094'],
  keepCollider: true,
  find: { name: 'Lawlor Events Center', aliases: ['Lawlor'] },
  photo: 'https://commons.wikimedia.org/wiki/File:Lawlor_Events_Center,_University_of_Nevada,_Reno,_Nevada_(3162493508).jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [0.75, 0.66]);
    // Clear of the twin grand concrete approach stairs (~frame.hd + 10.4), facing WNW up the stairs at the drum!
    const [x, z] = frame.toWorld(0, frame.hd + 18.5);
    const [tx, tz] = frame.toWorld(0, frame.hd);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'lawlor-events-center');
    const pal = builder.pal;
    // Grand approach staircases face EAST-SOUTHEAST (+0.75, +0.66) toward Virginia St & mid-campus plaza (lawlor_1.jpg!).
    const frame = analyzeFootprint(b.fp, [0.75, 0.66]);
    const h = buildingHeights(b, { wallH: 20.0, roofH: 3.0 });

    const drumConcreteHex = mixHex(pal.concrete, pal.concreteWarm, 0.45); // unmistakable pale warm brutalist concrete
    const ribConcreteHex = tintHex(drumConcreteHex, 0.92);
    const pierConcreteHex = tintHex(drumConcreteHex, 0.85);
    const trimHex = pal.trim;
    const glassHex = pal.glassDark;
    const roofHex = pal.roofFlat;
    const metalHex = pal.metal;

    const concourseY = h.base + Math.max(4.6, h.wallH * 0.30);
    const drumTopY = h.eave;
    const crownTopY = Math.max(h.top, drumTopY + 2.2);

    // 1. DEEPLY RECESSED DARK-GLASS LOWER CONCOURSE LEVEL (inset ~3.2m beneath the floating concrete drum!)
    const inset = Math.min(3.4, Math.min(frame.w, frame.d) * 0.085);
    const basePlinth = extrudeFootprint(frame.ring, h.foundationY, h.base + 0.9, b.holes, inset - 0.4);
    builder.add('matte', basePlinth, pierConcreteHex);
    basePlinth?.dispose();

    const concourseGlass = extrudeFootprint(frame.ring, h.base + 0.9, concourseY + 0.4, b.holes, inset);
    builder.add('glass', concourseGlass, glassHex);
    concourseGlass?.dispose();

    // Rhythmic stout structural concrete piers & vertical window mullions around the entire recessed perimeter!
    const pierRing = offsetRing(frame.ring, inset * 0.42);
    let accum = 0;
    const pierStep = 6.2;
    for (let i = 0; i < pierRing.length; i++) {
      const a = pierRing[i], c = pierRing[(i + 1) % pierRing.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      const rotY = Math.atan2(-dz, dx);
      let d = pierStep - (accum % pierStep);
      if (i === 0) d = 0.5;
      while (d < len) {
        const t = d / len;
        const px = a[0] + dx * t;
        const pz = a[1] + dz * t;
        builder.addBox('matte', px, h.foundationY, pz, 1.35, (concourseY - h.foundationY) + 0.5, 1.65, pierConcreteHex, rotY);
        d += pierStep;
      }
      accum += len;
    }

    // 2. MASSIVE MONOLITHIC CANTILEVERED PALE-CONCRETE UPPER DRUM (follows EXACT real OSM oval/circular footprint!)
    // Underside soffit overhang ring
    const soffitGeom = extrudeFootprint(frame.ring, concourseY, concourseY + 0.85, b.holes, -0.15);
    builder.add('matte', soffitGeom, pierConcreteHex);
    soffitGeom?.dispose();

    // Main soaring smooth concrete drum wall
    const drumGeom = extrudeFootprint(frame.ring, concourseY + 0.85, drumTopY - 0.55, b.holes, 0);
    builder.add('matte', drumGeom, drumConcreteHex, { grad: { y0: concourseY, y1: drumTopY, lo: 0.92, hi: 1.04 } });
    drumGeom?.dispose();

    // Crisp recessed top parapet coping band
    const copingGeom = extrudeFootprint(frame.ring, drumTopY - 0.55, drumTopY + 0.25, b.holes, -0.22);
    builder.add('matte', copingGeom, trimHex);
    copingGeom?.dispose();

    // Signature vertical architectural panel ribs / precast seams wrapping the entire concrete drum (lawlor_1.jpg!)
    let ribAccum = 0;
    const ribStep = 4.2;
    for (const edge of frame.edges) {
      let d = ribStep - (ribAccum % ribStep);
      if (d > edge.len) {
        ribAccum += edge.len;
        continue;
      }
      while (d <= edge.len) {
        const u = -edge.len * 0.5 + d;
        const rx = edge.mx + edge.tx * u + edge.nx * 0.10;
        const rz = edge.mz + edge.tz * u + edge.nz * 0.10;
        builder.addBox('matte', rx, concourseY + 0.85, rz, 0.26, drumTopY - concourseY - 1.35, 0.24, ribConcreteHex, edge.rotY);
        d += ribStep;
      }
      ribAccum += edge.len;
    }

    // 3. LOW HORIZONTAL ARENA ROOF & SHALLOW STEPPED CENTRAL TRUSS PENTHOUSE
    const roofDeck = extrudeFootprint(frame.ring, drumTopY - 0.35, drumTopY - 0.05, [], 1.4);
    builder.add('matte', roofDeck, roofHex);
    roofDeck?.dispose();

    const crownInset = Math.min(11.5, Math.min(frame.w, frame.d) * 0.24);
    const crownGeom = extrudeFootprint(frame.ring, drumTopY - 0.05, crownTopY, [], crownInset);
    builder.add('matte', crownGeom, tintHex(roofHex, 0.92));
    crownGeom?.dispose();

    // Mechanical louver ribs atop crown
    builder.addLocalBox('metal', frame, 0, crownTopY, 0, frame.w * 0.28, 0.95, frame.d * 0.18, metalHex);

    // 4. GRAND EXTERIOR CONCRETE APPROACH STAIRCASES & ENTRY TERRACE (lawlor_1.jpg foreground!)
    const plazaW = Math.min(34, frame.w * 0.44);
    const deckY = h.base + 2.6;
    const deckZ = frame.hd + 2.8;

    // Upper concourse entry apron projecting south-southeast
    builder.addLocalBox('matte', frame, 0, h.foundationY, deckZ - 1.2, plazaW, deckY - h.foundationY, 5.2, drumConcreteHex);
    // Sleek dark entry marquee canopy tucked beneath the drum over the main glass lobby doors
    builder.addLocalBox('metal', frame, 0, concourseY - 0.35, frame.hd + 0.5, plazaW * 0.62, 0.45, 3.8, 0x353c44);

    // Twin wide grand exterior concrete staircases descending toward Virginia St / campus hillside
    const [sx, sz] = frame.toWorld(0, deckZ + 5.2);
    const stairBotY = Math.min(h.base - 0.5, groundY(ctx, sx, sz, h.base));
    const stairW = plazaW * 0.36;
    for (const side of [-1, 1]) {
      const lx = side * (plazaW * 0.26);
      addLocalStairs(builder, frame, lx, stairBotY - 0.3, deckY, deckZ + 1.4, stairW, 6.2, 10, drumConcreteHex, 1, ctx, true);
      // Brutalist cheek retaining walls flanking each staircase
      builder.addLocalBox('matte', frame, lx + side * (stairW * 0.5 + 0.35), stairBotY - 0.4, deckZ + 4.4, 0.65, (deckY - stairBotY) * 0.72 + 0.8, 6.6, pierConcreteHex);
      // Clean stepped handrail posts running up the center of each grand staircase
      for (let r = 0; r < 4; r++) {
        const t = (r + 0.5) / 4;
        const ry = deckY - (deckY - stairBotY) * t;
        const rz = deckZ + 1.5 + 6.0 * t;
        builder.addLocalCyl('metal', frame, lx, ry, rz, 0.05, 0.05, 1.05, 6, metalHex);
      }
    }
    // Center concrete planter/terrace pier dividing the grand stairs
    builder.addLocalBox('matte', frame, 0, stairBotY - 0.3, deckZ + 4.2, plazaW * 0.14, deckY - stairBotY + 0.2, 5.8, pierConcreteHex);

    // Three tall silver campus/arena flagpoles standing on the entrance terrace (visible in lawlor_1.jpg!)
    for (const fx of [-4.2, 0, 4.2]) {
      builder.addLocalCyl('metal', frame, fx, deckY, deckZ + 0.4, 0.06, 0.11, 10.5, 6, metalHex);
    }

    addLocalColliderBox(ctx, frame, 0, h.foundationY, deckZ - 1.2, plazaW, 5.2, deckY);

    return builder.build();
  },
};
