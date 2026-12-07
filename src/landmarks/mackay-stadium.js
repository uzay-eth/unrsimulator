import * as THREE from 'three';
import {
  LandmarkBuilder,
  analyzeFootprint,
  buildingHeights,
  addLocalColliderBox,
  computeEntrance,
  resolveArea,
  groundY,
  tintHex,
  mixHex,
} from './lib.js';

function resolveStadiumRing(ctx) {
  const areas = ctx && ctx.world && Array.isArray(ctx.world.areas) ? ctx.world.areas : [];
  const places = ctx && ctx.world && Array.isArray(ctx.world.places) ? ctx.world.places : [];
  const pitchArea = areas.find(a => a.id === 'w354409943') || resolveArea(ctx, ['chris ault'], ['pitch']);
  const trackArea = areas.find(a => a.id === 'r5311867');
  const stadiumArea = areas.find(a => a.id === 'w354410114') || resolveArea(ctx, ['mackay stadium'], ['stadium']);
  const pressBoxBld = (typeof ctx.building === 'function' ? ctx.building('w354410243') : null);

  let ring = null;
  if (trackArea && trackArea.ring && trackArea.ring.length >= 4) {
    ring = trackArea.ring;
  } else if (pitchArea && pitchArea.ring && pitchArea.ring.length >= 4) {
    const pf = analyzeFootprint(pitchArea.ring, [0.60, 0.80]);
    const hw = Math.max(66, pf.hw + 32), hd = Math.max(88, pf.hd + 28);
    ring = [
      pf.toWorld(hw, hd),
      pf.toWorld(hw, -hd),
      pf.toWorld(-hw, -hd),
      pf.toWorld(-hw, hd),
    ];
  } else if (stadiumArea && stadiumArea.ring && stadiumArea.ring.length >= 3) {
    ring = stadiumArea.ring;
  } else {
    const place = places.find(p => p.ref === 'w354410114' || (p.name && p.name.toLowerCase().includes('mackay stadium')));
    if (!place) return null;
    let fx = 0.60, fz = 0.80;
    if (pressBoxBld && pressBoxBld.fp && pressBoxBld.fp.length >= 4) {
      const pf = analyzeFootprint(pressBoxBld.fp, [0.60, 0.80]);
      fx = pf.fx; fz = pf.fz;
    }
    const rx = fz, rz = -fx;
    const hw = 68, hd = 90;
    ring = [
      [place.x + hw * rx + hd * fx, place.z + hw * rz + hd * fz],
      [place.x + hw * rx - hd * fx, place.z + hw * rz - hd * fz],
      [place.x - hw * rx - hd * fx, place.z - hw * rz - hd * fz],
      [place.x - hw * rx + hd * fx, place.z - hw * rz + hd * fz],
    ];
  }
  return { ring, pressBoxBld };
}

export const MACKAY_STADIUM = {
  id: 'mackay-stadium',
  name: 'Mackay Stadium',
  // Replace OSM West Press Box / Sky Club building w354410243 so its generic gray prism doesn't overlap our 3-tier Press Box!
  replaces: ['w354410243'],
  // False so the player is NOT blocked by a solid footprint box across the playing field!
  // We add explicit stepped walkable colliders for the field, grandstands, endzone bowls, and press box roof.
  keepCollider: false,
  find: { name: 'Mackay Stadium', aliases: ['Chris Ault Field'], areaId: 'w354410114' },
  photo: 'https://commons.wikimedia.org/wiki/File:Mackay_10oct2015.jpg',

  entrance(ctx) {
    const res = resolveStadiumRing(ctx);
    if (!res) return null;
    const frame = analyzeFootprint(res.ring, [0.60, 0.80]);
    const fieldW = Math.min(50, frame.w * 0.44);
    const fieldL = Math.min(110, frame.d * 0.68);
    const apronW = fieldW + 10;
    const apronL = fieldL + 12;
    // Open South-East gate plaza just outside the SE corner portal, looking NW across Chris Ault Field toward West Press Box & North Scoreboard
    const [x, z] = frame.toWorld(apronW * 0.5 + 9.0, apronL * 0.5 + 11.0);
    const [tx, tz] = frame.toWorld(-8.0, -18.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const res = resolveStadiumRing(ctx);
    if (!res) return null;
    const { ring, pressBoxBld } = res;

    const builder = new LandmarkBuilder(ctx, 'mackay-stadium');
    const pal = builder.pal;

    // Align frame along Mackay Stadium's verified NW-SE axis (+0.60, +0.80):
    // +zLocal = South-Southeast endzone; -zLocal = North-Northwest endzone (Scoreboard!);
    // -xLocal = West-Southwest sideline (3-tier Press Box!); +xLocal = East-Northeast sideline!
    const frame = analyzeFootprint(ring, [0.60, 0.80]);

    const samplePts = [[0, 0], [0, 48], [0, -48], [24, 0], [-24, 0]];
    let maxFieldGnd = -Infinity;
    for (const [lx, lz] of samplePts) {
      const [wx, wz] = frame.toWorld(lx, lz);
      const y = groundY(ctx, wx, wz, pressBoxBld ? pressBoxBld.base - 2.0 : 0);
      if (y > maxFieldGnd) maxFieldGnd = y;
    }
    // Keep field surface ~0.12 m above flat bowl terrain so corner portals step cleanly onto turf (<= 0.25 m rise)
    const fieldY = (Number.isFinite(maxFieldGnd) ? maxFieldGnd : 0) + 0.12;
    const turfTopY = fieldY + 0.08;
    const pbTopRef = pressBoxBld && Number.isFinite(pressBoxBld.eave) ? pressBoxBld.eave : fieldY + 26;
    const h = buildingHeights(
      { base: fieldY, eave: Math.max(fieldY + 16, pbTopRef - 9), top: Math.max(fieldY + 26, pbTopRef), h: pressBoxBld ? pressBoxBld.h : 'lidar' },
      { wallH: 18, roofH: 10 }
    );

    const turfA = pal.pitch;
    const turfB = tintHex(pal.pitch, 0.90);
    const navyHex = pal.unrBlue;
    const silverHex = pal.unrSilver;
    const concreteHex = mixHex(pal.concrete, pal.concreteWarm, 0.40);
    const aisleConcreteHex = tintHex(concreteHex, 1.07);
    const pressCreamHex = mixHex(pal.concreteWarm, pal.trim, 0.42);
    const bleacherHex = mixHex(pal.metal, 0xcfd4d8, 0.40);
    const whiteHex = 0xf4f4f0;
    const glassHex = pal.glassDark;
    const goalpostHex = 0xf2c830;

    // Dimensions scaled cleanly to fit real OSM bounds while keeping real football proportions
    const fieldW = Math.min(50, frame.w * 0.44);
    const fieldL = Math.min(110, frame.d * 0.68);
    const endzoneL = fieldL * (10 / 120);
    const playL = fieldL - endzoneL * 2;
    const apronW = fieldW + 10;
    const apronL = fieldL + 12;

    // 1. CHRIS AULT FIELD (Green synthetic turf + alternating 10-yd stripes + crisp yard lines + clean UNR blue endzones)
    builder.addLocalBox('matte', frame, 0, fieldY - 3.6, 0, apronW, 3.64, apronL, 0x3b413d);
    // Flat walkable turf/apron collider so the player's feet rest directly on top of the turf
    addLocalColliderBox(ctx, frame, 0, fieldY - 3.6, 0, apronW + 2.4, apronL + 2.4, turfTopY);

    const bandL = playL / 10;
    for (let i = 0; i < 10; i++) {
      const lz = -playL * 0.5 + (i + 0.5) * bandL;
      builder.addLocalBox('matte', frame, 0, fieldY - 0.04, lz, fieldW, 0.12, bandL + 0.04, i % 2 === 0 ? turfA : turfB);
    }
    // Crisp UNR Navy Blue endzones (NO Wolf Pack logos, wordmarks, or seals!)
    for (const s of [-1, 1]) {
      builder.addLocalBox('matte', frame, 0, fieldY - 0.04, s * (playL * 0.5 + endzoneL * 0.5), fieldW, 0.12, endzoneL, navyHex);
    }
    // White sidelines, endlines, and 10-yard lines
    for (const sx of [-fieldW * 0.5, fieldW * 0.5]) {
      builder.addLocalBox('matte', frame, sx, fieldY + 0.05, 0, 0.35, 0.06, fieldL + 0.35, whiteHex);
    }
    for (let i = 0; i <= 10; i++) {
      const lz = -playL * 0.5 + i * bandL;
      builder.addLocalBox('matte', frame, 0, fieldY + 0.05, lz, fieldW, 0.06, i === 5 ? 0.34 : 0.22, whiteHex);
    }
    for (const s of [-1, 1]) {
      builder.addLocalBox('matte', frame, 0, fieldY + 0.05, s * (fieldL * 0.5), fieldW, 0.06, 0.32, whiteHex);
    }
    // Subtle silver midfield geometric accent (zero logos)
    builder.addLocalCyl('matte', frame, 0, fieldY + 0.05, 0, 3.8, 3.8, 0.05, 16, navyHex);
    builder.addLocalCyl('matte', frame, 0, fieldY + 0.06, 0, 2.8, 2.8, 0.05, 16, silverHex);

    // Yellow Slingshot Football Goalposts at BOTH endlines!
    for (const s of [-1, 1]) {
      const gz = s * (fieldL * 0.5);
      builder.addLocalCyl('metal', frame, 0, fieldY, gz + s * 1.4, 0.14, 0.16, 3.1, 8, goalpostHex);
      builder.addLocalBox('metal', frame, 0, fieldY + 2.95, gz + s * 0.7, 0.20, 0.20, 1.5, goalpostHex);
      builder.addLocalBox('metal', frame, 0, fieldY + 3.0, gz, 5.7, 0.18, 0.18, goalpostHex);
      for (const ux of [-2.82, 2.82]) {
        builder.addLocalCyl('metal', frame, ux, fieldY + 3.05, gz, 0.09, 0.10, 6.2, 8, goalpostHex);
      }
    }

    // 2. WALKABLE STEPPED SIDELINE GRANDSTANDS (West = -xLocal, East = +xLocal)
    // Controller step height = 0.55 m, radius R = 0.34 m:
    // Use <= 0.44 m step rise and >= 0.68 m tread depth, with 0.15 m overlap under the next step!
    const standL = Math.min(fieldL * 1.04, frame.d * 0.72);
    const westW = Math.max(22.5, Math.min(28, frame.hw - apronW * 0.5 + 4.5));
    const eastW = Math.max(22.5, Math.min(28, frame.hw - apronW * 0.5 + 4.5));
    const standTopH = Math.min(14.5, Math.max(11.0, h.wallH * 0.74));

    const buildGrandstand = (side, depthW, lengthL, maxH, isWest) => {
      const innerX = side * (apronW * 0.5 + 1.0);
      const concourseW = 2.6;
      const seatingW = depthW - concourseW;
      const stepCount = Math.max(26, Math.ceil(maxH / 0.44));
      const stepRise = maxH / stepCount;   // guaranteed <= 0.44 m (<= 0.50 m spec, < 0.55 m STEP)
      const stepDepth = seatingW / stepCount; // ~0.69..0.74 m (>> 0.34 m player radius)
      const concourseY = turfTopY + maxH;
      const outerX = innerX + side * depthW;

      // 7 aisle positions slicing straight up the bleachers with open entry portals in the front navy kickwall
      const aisleZs = [];
      for (let a = -3; a <= 3; a++) aisleZs.push(a * (lengthL * 0.14));
      const aisleW = 2.4;
      const portalGap = 2.8;

      // Segmented navy-blue front sideline kickwall (with wide 2.8 m open doorways at all 7 aisles!)
      const wallBounds = [-lengthL * 0.5];
      for (const az of aisleZs) {
        wallBounds.push(az - portalGap * 0.5, az + portalGap * 0.5);
      }
      wallBounds.push(lengthL * 0.5);
      for (let wIdx = 0; wIdx < wallBounds.length; wIdx += 2) {
        const z0 = wallBounds[wIdx];
        const z1 = wallBounds[wIdx + 1];
        const segL = z1 - z0;
        if (segL < 0.6) continue;
        const zm = (z0 + z1) * 0.5;
        builder.addLocalBox('matte', frame, innerX - side * 0.25, fieldY - 1.5, zm, 0.5, 2.55, segL, navyHex);
        // Solid low kickwall collider only between aisles (never blocking the 7 aisle openings!)
        addLocalColliderBox(ctx, frame, innerX - side * 0.25, fieldY - 1.5, zm, 0.5, segL, fieldY + 1.05);
      }
      // Smooth entry threshold pads inside each aisle portal bridging field apron to step 0
      for (const az of aisleZs) {
        const px = innerX - side * 0.25;
        const padH = stepRise * 0.5;
        builder.addLocalBox('matte', frame, px, turfTopY - 0.1, az, 0.85, padH + 0.1, aisleW, aisleConcreteHex);
        addLocalColliderBox(ctx, frame, px, fieldY - 1.0, az, 0.95, portalGap, turfTopY + padH);
      }

      // Walkable stepped concrete risers + aluminum bleacher seating + matching <= 0.44 m box colliders!
      for (let i = 0; i < stepCount; i++) {
        const tx = innerX + side * (i + 0.5) * stepDepth;
        const topY = turfTopY + (i + 1) * stepRise;
        const riserBot = i === stepCount - 1 ? fieldY - 2.0 : turfTopY + Math.max(0, (i - 2) * stepRise);
        // Concrete structural step riser
        builder.addLocalBox('matte', frame, tx, riserBot, 0, stepDepth + 0.08, topY - riserBot, lengthL, concreteHex);
        // Aluminum bleacher bench strips on alternating/every seating row (recessed slightly so aisles read clean)
        if (i < stepCount - 1) {
          for (let wIdx = 0; wIdx < wallBounds.length; wIdx += 2) {
            const z0 = wallBounds[wIdx];
            const z1 = wallBounds[wIdx + 1];
            const segL = (z1 - z0) - 0.15;
            if (segL < 0.8) continue;
            const zm = (z0 + z1) * 0.5;
            builder.addLocalBox('metal', frame, tx - side * stepDepth * 0.10, topY, zm, stepDepth * 0.52, 0.12, segL, bleacherHex);
          }
        }
        // Crisp light-concrete aisle stair treads flush with exact step topY
        for (const az of aisleZs) {
          builder.addLocalBox('matte', frame, tx, topY - 0.08, az, stepDepth + 0.06, 0.10, aisleW, aisleConcreteHex);
        }

        // Walkable box collider overlapping 0.15 m under the next step so there is zero seam gap!
        const colX = tx + side * 0.075;
        addLocalColliderBox(ctx, frame, colX, fieldY - 2.0, 0, stepDepth + 0.15, lengthL, topY);
      }

      // Upper Concourse Walkway Deck along the top rim of the grandstand
      const concX = outerX - side * (concourseW * 0.5);
      builder.addLocalBox('matte', frame, concX, fieldY - 2.2, 0, concourseW + 0.16, concourseY - (fieldY - 2.2), lengthL, aisleConcreteHex);
      addLocalColliderBox(ctx, frame, concX, fieldY - 2.2, 0, concourseW + 0.25, lengthL, concourseY);

      // Structural outer buttress piers along exterior back wall
      const pierCount = 10;
      for (let p = 0; p <= pierCount; p++) {
        const pz = -lengthL * 0.48 + (lengthL * 0.96) * (p / pierCount);
        builder.addLocalBox('matte', frame, outerX + side * 0.55, fieldY - 2.2, pz, 1.3, concourseY - (fieldY - 2.2), 1.1, tintHex(concreteHex, 0.90));
      }

      // Outer safety parapet wall on East stand upper concourse (keeps players safely on the rim!)
      if (!isWest) {
        builder.addLocalBox('matte', frame, outerX - side * 0.18, concourseY, 0, 0.36, 1.12, lengthL, concreteHex);
        builder.addLocalBox('metal', frame, outerX - side * 0.18, concourseY + 1.12, 0, 0.14, 0.12, lengthL, silverHex);
        addLocalColliderBox(ctx, frame, outerX - side * 0.18, concourseY, 0, 0.42, lengthL, concourseY + 1.25);
      }

      // 3. ICONIC 3-TIER WEST PRESS BOX & SKY CLUB SUITE TOWER + WALKABLE OBSERVATION ROOF!
      if (isWest) {
        const pbL = lengthL * 0.66;
        const pbD = Math.min(10.5, depthW * 0.45);
        // Sit Press Box directly behind the West upper concourse so the 2.6 m concourse stays 100% open & walkable!
        const pbX = outerX - pbD * 0.5 + 0.3;
        const pbY0 = concourseY;
        const pbH = Math.max(10.2, Math.min(12.6, (h.top - pbY0) * 0.92));
        const pbTop = pbY0 + pbH;

        // Pale cream-concrete press box structural tower
        builder.addLocalBox('matte', frame, pbX, pbY0 - 0.4, 0, pbD, pbH + 0.4, pbL, pressCreamHex);
        // Rear concrete support stilts reaching down to terrain outside west grandstand
        for (let p = -3; p <= 3; p++) {
          builder.addLocalBox('matte', frame, pbX - pbD * 0.38, fieldY - 2.2, p * (pbL * 0.145), 1.8, (pbY0 - (fieldY - 2.2)) + 0.4, 1.8, concreteHex);
        }

        // 3 continuous horizontal dark-glass suite/press ribbons facing EAST onto the field (+xLocal)!
        const faceX = pbX + pbD * 0.5 + 0.06;
        const tierBandH = pbH / 3.4;
        for (let t = 0; t < 3; t++) {
          const gy = pbY0 + 0.9 + t * (tierBandH * 1.05);
          builder.addLocalBox('glass', frame, faceX, gy, 0, 0.20, tierBandH * 0.62, pbL - 1.6, glassHex);
          builder.addLocalBox('matte', frame, faceX + 0.14, gy + tierBandH * 0.62, 0, 0.36, tierBandH * 0.38, pbL + 0.4, pressCreamHex);
        }
        // Vertical structural concrete pilasters dividing the press box facade cleanly into 7 bays
        for (let bIdx = -3; bIdx <= 3; bIdx++) {
          const bz = bIdx * (pbL * 0.155);
          builder.addLocalBox('matte', frame, faceX + 0.12, pbY0, bz, 0.42, pbH + 0.2, 0.72, pressCreamHex);
        }

        // UNMISTAKABLE GENTLY ARCHED CENTRAL PARAPET CREST crowning the middle of Mackay Press Box!
        const crestL = pbL * 0.34;
        const crestSegs = 12;
        const crestMaxH = 2.4;
        for (let i = 0; i < crestSegs; i++) {
          const u = ((i + 0.5) / crestSegs) * 2 - 1;
          const archH = Math.max(0.4, crestMaxH * (1 - u * u * 0.85));
          const cz = u * crestL * 0.5;
          builder.addLocalBox('matte', frame, faceX + 0.18, pbTop - 0.1, cz, 0.9, archH, (crestL / crestSegs) + 0.12, pressCreamHex);
        }
        builder.addLocalBox('matte', frame, faceX + 0.35, pbTop - 0.35, 0, 0.22, 0.32, pbL + 0.5, navyHex);

        // Low waist-high safety parapets around the walkable Press Box observation roof deck (leaving open access at north stair!)
        const roofRailH = 1.05;
        builder.addLocalBox('matte', frame, pbX - pbD * 0.5 + 0.22, pbTop, 0, 0.42, roofRailH, pbL, pressCreamHex);
        builder.addLocalBox('matte', frame, pbX, pbTop, pbL * 0.5 - 0.22, pbD, roofRailH, 0.42, pressCreamHex);
        builder.addLocalBox('matte', frame, pbX + pbD * 0.5 - 0.22, pbTop, 0, 0.42, roofRailH, pbL, pressCreamHex);
        // Roof deck collider (top = pbTop so the player stands right on the Press Box roof!)
        addLocalColliderBox(ctx, frame, pbX, pbY0 - 0.4, 0, pbD, pbL, pbTop);
        addLocalColliderBox(ctx, frame, pbX - pbD * 0.5 + 0.22, pbTop, 0, 0.45, pbL, pbTop + roofRailH);
        addLocalColliderBox(ctx, frame, pbX, pbTop, pbL * 0.5 - 0.22, pbD, 0.45, pbTop + roofRailH);
        addLocalColliderBox(ctx, frame, pbX + pbD * 0.5 - 0.22, pbTop, 0, 0.45, pbL, pbTop + roofRailH);

        // Twin roof-mounted press box floodlight banks
        for (const lz of [-pbL * 0.32, pbL * 0.32]) {
          builder.addLocalCyl('metal', frame, pbX - pbD * 0.22, pbTop, lz, 0.20, 0.26, 4.8, 6, silverHex);
          builder.addLocalBox('metal', frame, pbX - pbD * 0.22 + 0.4, pbTop + 4.4, lz, 0.7, 1.6, 4.2, 0x30363c);
          builder.addLocalBox('glow', frame, pbX - pbD * 0.22 + 0.85, pbTop + 4.5, lz, 0.16, 1.35, 3.8, 0xfff8e6, 0, { flatColor: true });
        }

        // REACHABLE PRESS-BOX ROOF STAIRWELL (at the NORTH end of the Press Box, rising from West concourse to pbTop!)
        const stairW = 3.0;
        const stairLx = outerX - stairW * 0.5 - 0.1;
        const stairZEnd = -pbL * 0.5;             // arrives flush at north edge of Press Box roof!
        const stairRun = Math.max(17.5, lengthL * 0.5 - pbL * 0.5 - 2.2);
        const stairZStart = stairZEnd - stairRun; // bottom of stair near north end of concourse
        const pbSteps = Math.max(24, Math.ceil(pbH / 0.44));
        const pbStepRise = pbH / pbSteps;
        const pbStepDepth = stairRun / pbSteps;   // ~0.67 m (> 0.34 m player radius!)

        // Wide landing connecting West upper concourse cleanly to the bottom of the Press Box stairwell
        const landD = 3.0;
        const landZ = stairZStart - landD * 0.5;
        builder.addLocalBox('matte', frame, (concX + stairLx) * 0.5, fieldY - 2.0, landZ, Math.abs(concX - stairLx) + stairW, concourseY - (fieldY - 2.0), landD, aisleConcreteHex);
        addLocalColliderBox(ctx, frame, (concX + stairLx) * 0.5, fieldY - 2.0, landZ, Math.abs(concX - stairLx) + stairW + 0.4, landD + 0.3, concourseY);

        for (let i = 0; i < pbSteps; i++) {
          const sz = stairZStart + (i + 0.5) * pbStepDepth;
          const sy = concourseY + (i + 1) * pbStepRise;
          const sBot = concourseY + Math.max(0, (i - 2) * pbStepRise) - 0.35;
          builder.addLocalBox('matte', frame, stairLx, sBot, sz, stairW, sy - sBot, pbStepDepth + 0.08, aisleConcreteHex);
          // Outer steel handrail stanchions every 4 steps
          if (i % 4 === 0) {
            builder.addLocalCyl('metal', frame, stairLx - stairW * 0.46, sy, sz, 0.05, 0.05, 1.0, 6, silverHex);
            builder.addLocalCyl('metal', frame, stairLx + stairW * 0.46, sy, sz, 0.05, 0.05, 1.0, 6, silverHex);
          }
          // Walkable step collider overlapping 0.15 m into next step toward +zLocal
          addLocalColliderBox(ctx, frame, stairLx, fieldY - 2.0, sz + 0.075, stairW, pbStepDepth + 0.15, sy);
        }
        // Support column under midpoint of stairwell
        builder.addLocalBox('matte', frame, stairLx, fieldY - 2.0, (stairZStart + stairZEnd) * 0.5, 1.2, (concourseY + pbH * 0.48) - (fieldY - 2.0), 1.2, concreteHex);
      }
    };

    buildGrandstand(-1, westW, standL, standTopH, true);        // West sideline + Press Box + Roof Stair
    buildGrandstand(1, eastW, standL, standTopH * 0.96, false); // East sideline

    // 4. WALKABLE NORTH & SOUTH ENDZONE LOWER SEATING BOWLS (each step <= 0.45 m, 3 open aisle portals each!)
    const ezW = apronW * 0.94;
    const ezDepth = Math.max(11, Math.min(16, frame.hd - apronL * 0.5));
    const ezH = Math.min(5.8, standTopH * 0.44);
    const ezSteps = Math.max(13, Math.ceil(ezH / 0.44));
    const ezStepRise = ezH / ezSteps;
    const ezStepDepth = ezDepth / ezSteps;
    const ezAisles = [-ezW * 0.28, 0, ezW * 0.28];
    const ezPortalGap = 2.6;

    for (const s of [-1, 1]) {
      const startZ = s * (apronL * 0.5 + 1.0);
      // Segmented navy perimeter wall with 3 open aisle entryways
      const xBounds = [-ezW * 0.5];
      for (const ax of ezAisles) xBounds.push(ax - ezPortalGap * 0.5, ax + ezPortalGap * 0.5);
      xBounds.push(ezW * 0.5);
      for (let k = 0; k < xBounds.length; k += 2) {
        const x0 = xBounds[k], x1 = xBounds[k + 1];
        if (x1 - x0 < 0.6) continue;
        const xm = (x0 + x1) * 0.5;
        builder.addLocalBox('matte', frame, xm, fieldY - 1.0, startZ - s * 0.25, x1 - x0, 2.05, 0.45, navyHex);
        addLocalColliderBox(ctx, frame, xm, fieldY - 1.0, startZ - s * 0.25, x1 - x0, 0.45, fieldY + 1.05);
      }
      for (const ax of ezAisles) {
        builder.addLocalBox('matte', frame, ax, turfTopY - 0.1, startZ - s * 0.25, 2.2, ezStepRise * 0.5 + 0.1, 0.85, aisleConcreteHex);
        addLocalColliderBox(ctx, frame, ax, fieldY - 1.0, startZ - s * 0.25, ezPortalGap, 0.95, turfTopY + ezStepRise * 0.5);
      }

      for (let i = 0; i < ezSteps; i++) {
        const tz = startZ + s * (i + 0.5) * ezStepDepth;
        const topY = turfTopY + (i + 1) * ezStepRise;
        const botY = i === ezSteps - 1 ? fieldY - 1.5 : turfTopY + Math.max(0, (i - 2) * ezStepRise);
        builder.addLocalBox('matte', frame, 0, botY, tz, ezW, topY - botY, ezStepDepth + 0.08, concreteHex);
        for (let k = 0; k < xBounds.length; k += 2) {
          const x0 = xBounds[k], x1 = xBounds[k + 1];
          if (x1 - x0 < 0.8) continue;
          builder.addLocalBox('metal', frame, (x0 + x1) * 0.5, topY, tz, (x1 - x0) - 0.15, 0.12, ezStepDepth * 0.52, bleacherHex);
        }
        for (const ax of ezAisles) {
          builder.addLocalBox('matte', frame, ax, topY - 0.08, tz, 2.2, 0.10, ezStepDepth + 0.06, aisleConcreteHex);
        }
        addLocalColliderBox(ctx, frame, 0, fieldY - 1.5, tz + s * 0.075, ezW, ezStepDepth + 0.15, topY);
      }
    }

    // 5. ICONIC NORTH ENDZONE SCOREBOARD TOWER (twin white columns + navy arched cabinet + glowing screen)
    const sbZ = -(apronL * 0.5 + ezDepth + 2.8);
    const sbBaseY = fieldY - 1.5;
    const sbCabY0 = fieldY + ezH + 5.8;
    const sbW = Math.min(22.5, fieldW * 0.58);
    const sbH = 11.2;
    const sbD = 2.4;

    for (const cx of [-sbW * 0.24, sbW * 0.24]) {
      builder.addLocalCyl('matte', frame, cx, sbBaseY, sbZ, 0.95, 1.05, sbCabY0 - sbBaseY + 1.0, 12, whiteHex);
    }
    builder.addLocalBox('matte', frame, 0, sbCabY0 - 4.2, sbZ, sbW * 0.54, 3.6, 1.2, silverHex);
    builder.addLocalBox('matte', frame, 0, sbCabY0, sbZ, sbW, sbH, sbD, navyHex);
    builder.addLocalBox('matte', frame, 0, sbCabY0 + sbH, sbZ, sbW * 0.58, 2.4, sbD * 0.88, navyHex);
    builder.addLocalBox('metal', frame, 0, sbCabY0 + sbH + 2.35, sbZ, sbW * 0.60, 0.24, sbD * 0.94, silverHex);
    builder.addLocalBox('glow', frame, 0, sbCabY0 + 1.2, sbZ + sbD * 0.5 + 0.08, sbW * 0.86, sbH * 0.54, 0.14, 0x2a78c8, 0, { flatColor: true });
    builder.addLocalBox('glow', frame, 0, sbCabY0 + sbH * 0.72, sbZ + sbD * 0.5 + 0.08, sbW * 0.72, 1.5, 0.14, 0xffaa38, 0, { flatColor: true });
    addLocalColliderBox(ctx, frame, 0, sbBaseY, sbZ, sbW * 0.65, 3.2, sbCabY0 + sbH);

    // 6. FOUR TALL SLENDER STADIUM FLOODLIGHT STANCHION TOWERS
    const lightH = Math.max(32, standTopH + 18);
    const lightPositions = [
      [-apronW * 0.5 - westW - 2.0, -standL * 0.52],
      [-apronW * 0.5 - westW - 2.0, standL * 0.52],
      [apronW * 0.5 + eastW + 2.0, -standL * 0.42],
      [apronW * 0.5 + eastW + 2.0, standL * 0.42],
    ];
    for (const [lx, lz] of lightPositions) {
      const [wx, wz] = frame.toWorld(lx, lz);
      const gy = groundY(ctx, wx, wz, fieldY);
      const topY = fieldY + lightH;
      builder.addLocalCyl('metal', frame, lx, gy - 0.5, lz, 0.28, 0.62, topY - gy + 0.5, 8, silverHex);
      const rotToField = lx < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      builder.addLocalBox('metal', frame, lx, topY - 1.4, lz, 6.2, 2.8, 0.9, 0x32383e, rotToField);
      builder.addLocalBox('glow', frame, lx - Math.sign(lx) * 0.52, topY - 1.1, lz, 5.6, 2.2, 0.18, 0xfff8e2, rotToField, { flatColor: true });
    }

    return builder.build();
  },
};
