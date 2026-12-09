// The walkable surfaces of Mackay Stadium as the client builds them (src/landmarks/mackay-stadium.js, Neon B): the
// turf, the stepped sideline stands row by row, their concourses, the West press-box roof and its stair, the end-zone
// bowls. The release does not ship src/ and the server has no three.js, so this is a port of the lines of that module
// that place its walkable collider boxes (same frame, same heights, same boxes). spots.test.js builds the real client
// module in Node and checks every feather and this surface against its colliders (stadium.test.js).
// the lawn-frame maths lives in shared/frame.js (the Quad market reads it too); re-exported so this module's users keep their import
import { frameOf } from '../../shared/frame.js';
export { frameOf };

// the numbers the client derives from the world (field height, stand sizes): shared by the feathers and the surface
function geometry(world, heightAt) {
  const areas = world.areas || [];
  const track = areas.find((a) => a.id === 'r5311867');
  const pb = (world.buildings || []).find((b) => b.id === 'w354410243') || null;
  if (!track?.ring || track.ring.length < 4) return null; // the client's first choice; others are fallbacks for odd worlds
  const frame = frameOf(track.ring, [0.6, 0.8]);
  let maxG = -Infinity;
  for (const [lx, lz] of [[0, 0], [0, 48], [0, -48], [24, 0], [-24, 0]]) {
    const [wx, wz] = frame.toWorld(lx, lz);
    const y = heightAt(wx, wz);
    maxG = Math.max(maxG, Number.isFinite(y) ? y : (pb ? pb.base - 2 : 0));
  }
  const fieldY = (Number.isFinite(maxG) ? maxG : 0) + 0.12;
  const turfTopY = fieldY + 0.08;
  const pbTopRef = pb && Number.isFinite(pb.eave) ? pb.eave : fieldY + 26;
  // buildingHeights({base: fieldY, eave: max(fieldY + 16, pbTopRef - 9), top: max(fieldY + 26, pbTopRef), h}, {wallH: 18, roofH: 10})
  let eave = Math.max(fieldY + 16, pbTopRef - 9);
  let top = Math.max(fieldY + 26, pbTopRef);
  if ((pb ? pb.h : 'lidar') === 'none') { eave = fieldY + 18; top = eave + 10; }
  if (eave < fieldY + 2.5) eave = fieldY + 18;
  if (top < eave) top = eave;
  const wallH = eave - fieldY;
  const fieldW = Math.min(50, frame.w * 0.44);
  const fieldL = Math.min(110, frame.d * 0.68);
  const apronW = fieldW + 10, apronL = fieldL + 12;
  const standL = Math.min(fieldL * 1.04, frame.d * 0.72);
  const depthW = Math.max(22.5, Math.min(28, frame.hw - apronW * 0.5 + 4.5));
  const standTopH = Math.min(14.5, Math.max(11.0, wallH * 0.74));
  return { frame, fieldY, turfTopY, top, apronW, apronL, standL, depthW, standTopH };
}

/**
 * The top seating row of both sideline stands: [{side:'west'|'east', y, at(t) -> [x, z]}] where t in -1..1 runs
 * along the stand (local z). null when the world has no stadium.
 */
export function stadiumStands(world, heightAt) {
  const g = geometry(world, heightAt);
  if (!g) return null;
  const { frame, turfTopY, apronW, standL, depthW, standTopH } = g;
  const out = [];
  for (const [side, maxH, name] of [[-1, standTopH, 'west'], [1, standTopH * 0.96, 'east']]) {
    const innerX = side * (apronW * 0.5 + 1.0);
    const seatingW = depthW - 2.6;
    const stepCount = Math.max(26, Math.ceil(maxH / 0.44));
    const stepDepth = seatingW / stepCount;
    const tx = innerX + side * (stepCount - 0.5) * stepDepth; // the top seating row (its top is the concourse level)
    out.push({ side: name, y: turfTopY + maxH, length: standL, at: (t) => frame.toWorld(tx, t * standL * 0.5) });
  }
  return out;
}

/**
 * The stadium's walkable collider boxes in its own frame: {toLocal, boxes: [{x0, x1, z0, z1, top, what}], bb}
 * (local x across the field, local z along it; a box is what addLocalColliderBox(ctx, frame, lx, y0, lz, w, d, top)
 * adds in the client). Only surfaces a player can reach on foot; the scoreboard and the light towers are left out.
 * null when the world has no stadium.
 */
export function stadiumSurface(world, heightAt) {
  const g = geometry(world, heightAt);
  if (!g) return null;
  const { frame, fieldY, turfTopY, top, apronW, apronL, standL, depthW, standTopH } = g;
  const boxes = [];
  const box = (lx, lz, w, d, y1, what) => boxes.push({ x0: lx - w / 2, x1: lx + w / 2, z0: lz - d / 2, z1: lz + d / 2, top: y1, what });
  box(0, 0, apronW + 2.4, apronL + 2.4, turfTopY, 'turf');
  for (const [side, maxH, isWest] of [[-1, standTopH, true], [1, standTopH * 0.96, false]]) {
    const lengthL = standL;
    const innerX = side * (apronW * 0.5 + 1.0);
    const concourseW = 2.6;
    const seatingW = depthW - concourseW;
    const stepCount = Math.max(26, Math.ceil(maxH / 0.44));
    const stepRise = maxH / stepCount;
    const stepDepth = seatingW / stepCount;
    const concourseY = turfTopY + maxH;
    const outerX = innerX + side * depthW;
    const aisleZs = [];
    for (let a = -3; a <= 3; a++) aisleZs.push(a * (lengthL * 0.14));
    const portalGap = 2.8;
    const wallBounds = [-lengthL * 0.5];
    for (const az of aisleZs) wallBounds.push(az - portalGap * 0.5, az + portalGap * 0.5);
    wallBounds.push(lengthL * 0.5);
    for (let k = 0; k < wallBounds.length; k += 2) {
      const z0 = wallBounds[k], z1 = wallBounds[k + 1];
      if (z1 - z0 < 0.6) continue;
      box(innerX - side * 0.25, (z0 + z1) * 0.5, 0.5, z1 - z0, fieldY + 1.05, 'kickwall');
    }
    for (const az of aisleZs) box(innerX - side * 0.25, az, 0.95, portalGap, turfTopY + stepRise * 0.5, 'aisle pad');
    for (let i = 0; i < stepCount; i++) {
      const tx = innerX + side * (i + 0.5) * stepDepth;
      box(tx + side * 0.075, 0, stepDepth + 0.15, lengthL, turfTopY + (i + 1) * stepRise, 'row');
    }
    const concX = outerX - side * (concourseW * 0.5);
    box(concX, 0, concourseW + 0.25, lengthL, concourseY, 'concourse');
    if (!isWest) box(outerX - side * 0.18, 0, 0.42, lengthL, concourseY + 1.25, 'parapet');
    if (isWest) {
      const pbL = lengthL * 0.66;
      const pbD = Math.min(10.5, depthW * 0.45);
      const pbX = outerX - pbD * 0.5 + 0.3;
      const pbY0 = concourseY;
      const pbH = Math.max(10.2, Math.min(12.6, (top - pbY0) * 0.92));
      const pbTop = pbY0 + pbH;
      box(pbX, 0, pbD, pbL, pbTop, 'press box roof');
      box(pbX - pbD * 0.5 + 0.22, 0, 0.45, pbL, pbTop + 1.05, 'press box rail');
      box(pbX, pbL * 0.5 - 0.22, pbD, 0.45, pbTop + 1.05, 'press box rail');
      box(pbX + pbD * 0.5 - 0.22, 0, 0.45, pbL, pbTop + 1.05, 'press box rail');
      const stairW = 3.0;
      const stairLx = outerX - stairW * 0.5 - 0.1;
      const stairZEnd = -pbL * 0.5;
      const stairRun = Math.max(17.5, lengthL * 0.5 - pbL * 0.5 - 2.2);
      const stairZStart = stairZEnd - stairRun;
      const pbSteps = Math.max(24, Math.ceil(pbH / 0.44));
      const pbStepRise = pbH / pbSteps;
      const pbStepDepth = stairRun / pbSteps;
      const landD = 3.0;
      box((concX + stairLx) * 0.5, stairZStart - landD * 0.5, Math.abs(concX - stairLx) + stairW + 0.4, landD + 0.3, concourseY, 'stair landing');
      for (let i = 0; i < pbSteps; i++) {
        const sz = stairZStart + (i + 0.5) * pbStepDepth;
        box(stairLx, sz + 0.075, stairW, pbStepDepth + 0.15, concourseY + (i + 1) * pbStepRise, 'press box stair');
      }
    }
  }
  // end-zone bowls (north and south)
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
    const xBounds = [-ezW * 0.5];
    for (const ax of ezAisles) xBounds.push(ax - ezPortalGap * 0.5, ax + ezPortalGap * 0.5);
    xBounds.push(ezW * 0.5);
    for (let k = 0; k < xBounds.length; k += 2) {
      const x0 = xBounds[k], x1 = xBounds[k + 1];
      if (x1 - x0 < 0.6) continue;
      box((x0 + x1) * 0.5, startZ - s * 0.25, x1 - x0, 0.45, fieldY + 1.05, 'end-zone wall');
    }
    for (const ax of ezAisles) box(ax, startZ - s * 0.25, ezPortalGap, 0.95, turfTopY + ezStepRise * 0.5, 'end-zone pad');
    for (let i = 0; i < ezSteps; i++) {
      const tz = startZ + s * (i + 0.5) * ezStepDepth;
      box(0, tz + s * 0.075, ezW, ezStepDepth + 0.15, turfTopY + (i + 1) * ezStepRise, 'end-zone row');
    }
  }
  const bb = boxes.reduce((b, q) => [Math.min(b[0], q.x0), Math.min(b[1], q.z0), Math.max(b[2], q.x1), Math.max(b[3], q.z1)], [Infinity, Infinity, -Infinity, -Infinity]);
  return { toLocal: frame.toLocal, boxes, bb };
}

/** the highest walkable stadium surface over (x, z) (the top of the step a player stands on), or -Infinity off it */
export function stadiumTopAt(S, x, z) {
  if (!S) return -Infinity;
  const [lx, lz] = S.toLocal(x, z);
  if (lx < S.bb[0] || lz < S.bb[1] || lx > S.bb[2] || lz > S.bb[3]) return -Infinity;
  let best = -Infinity;
  for (const b of S.boxes) if (lx >= b.x0 && lx <= b.x1 && lz >= b.z0 && lz <= b.z1 && b.top > best) best = b.top;
  return best;
}
