// A bare-earth DEM contains the road below a bridge. It supplies the bank heights,
// never the running surface over the lower road. Keep the mapped approaches fixed.
import { drapeSurface } from './drape.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const pedestrian = new Set(['footway', 'pedestrian', 'cycleway', 'path']);
const streets = new Set(['primary', 'secondary', 'tertiary', 'motorway', 'residential', 'service']);
export const isDeck = (road) => road.bridge && !road.tunnel;

function crossings(road, streetsBelow, heightAt) {
  const hits = [];
  let start = 0;
  for (let i = 1; i < road.pts.length; i++) {
    const [x, z] = road.pts[i - 1],
      [ex, ez] = road.pts[i];
    const dx = ex - x,
      dz = ez - z,
      length = Math.hypot(dx, dz);
    for (const lower of streetsBelow) {
      for (let j = 1; j < lower.pts.length; j++) {
        const [a, b] = lower.pts[j - 1],
          [c, d] = lower.pts[j];
        const vx = c - a,
          vz = d - b,
          det = dx * vz - dz * vx;
        if (Math.abs(det) < 1e-6) continue;
        const t = ((a - x) * vz - (b - z) * vx) / det,
          u = ((a - x) * dz - (b - z) * dx) / det;
        if (t <= 0 || t >= 1 || u < 0 || u > 1) continue;
        const sin = Math.abs(det) / (length * Math.hypot(vx, vz));
        hits.push({
          along: start + t * length,
          half: lower.w / (2 * sin),
          y: heightAt(x + t * dx, z + t * dz) + 5.4,
        });
      }
    }
    start += length;
  }
  return hits;
}

// Reject rail segments that touch a building envelope. The box test keeps the
// exact footprint checks local to the span. A guard above the roof is clear.
function hitsWall(a, b, wall) {
  if (
    Math.min(a[1], b[1]) - 1.04 > wall.top ||
    Math.max(a[0], b[0]) < wall.x0 ||
    Math.min(a[0], b[0]) > wall.x1 ||
    Math.max(a[2], b[2]) < wall.z0 ||
    Math.min(a[2], b[2]) > wall.z1
  )
    return false;
  const side = (x, z) => (b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0]);
  let inside = false;
  for (let i = 0, j = wall.fp.length - 1; i < wall.fp.length; j = i++) {
    const [x, z] = wall.fp[j],
      [u, v] = wall.fp[i];
    if (z > a[2] !== v > a[2] && a[0] < x + ((u - x) * (a[2] - z)) / (v - z)) inside = !inside;
    if (side(x, z) > 0 !== side(u, v) > 0) {
      const start = (u - x) * (a[2] - z) - (v - z) * (a[0] - x);
      const end = (u - x) * (b[2] - z) - (v - z) * (b[0] - x);
      if (start * end <= 0) return true;
    }
  }
  return inside;
}

const guardDrop = 0.5;

export function createBridgeStructures(ctx, inspectSpan) {
  const { world, heightAt } = ctx;
  const lower = world.roads.filter((r) => !r.bridge && !r.tunnel && streets.has(r.kind));
  const parts = [],
    colors = [];
  function beam(a, b, width, depth, color) {
    const from = new THREE.Vector3(...a),
      to = new THREE.Vector3(...b);
    const dir = to.clone().sub(from);
    const length = dir.length();
    if (length < 0.01) return;
    // Local X is transverse, Y faces up, Z follows the segment.
    dir.divideScalar(length);
    const right = new THREE.Vector3(dir.z, 0, -dir.x);
    if (right.lengthSq() < 1e-9) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    const g = new THREE.BoxGeometry(width, depth, length);
    g.applyMatrix4(new THREE.Matrix4().makeBasis(right, up, dir).setPosition(from.lerp(to, 0.5)));
    parts.push(g);
    const tint = new THREE.Color(color);
    for (let i = 0; i < g.attributes.position.count; i++) colors.push(tint.r, tint.g, tint.b);
  }
  const walls = (world.buildings ?? []).map(({ fp, top }) => {
    const xs = fp.map((p) => p[0]),
      zs = fp.map((p) => p[1]);
    return { fp, top, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  });
  const paths = [];
  const junction = new Map();
  for (const road of world.roads.filter(isDeck)) {
    const pts = road.pts;
    if (pts.length < 2) continue;
    const walk = pedestrian.has(road.kind) || road.kind === 'steps';
    const stations = [{ x: pts[0][0], z: pts[0][1], s: 0 }];
    let length = 0;
    for (let i = 1; i < pts.length; i++) {
      const [x, z] = pts[i - 1],
        dx = pts[i][0] - x,
        dz = pts[i][1] - z;
      const len = Math.hypot(dx, dz),
        n = Math.ceil(len / (walk ? 3.5 : 10));
      for (let k = 1; k <= n; k++)
        stations.push({
          x: k === n ? pts[i][0] : x + (dx * k) / n,
          z: k === n ? pts[i][1] : z + (dz * k) / n,
          s: length + (len * k) / n,
        });
      length += len;
    }
    if (!length) continue;
    const y0 = heightAt(...pts[0]) + 0.09,
      y1 = heightAt(...pts.at(-1)) + 0.09;
    const hits = crossings(road, lower, heightAt);
    const width = road.w;
    const depth = Math.min(0.85, Math.max(0.3, width * 0.08));
    for (const p of stations) {
      p.y = y0 + ((y1 - y0) * p.s) / length;
      for (const h of hits) {
        const entry = Math.max(1, h.along - h.half - 1),
          exit = Math.max(1, length - h.along - h.half - 1);
        const t = Math.min(1, p.s / entry, (length - p.s) / exit);
        const startY = p.s < h.along ? y0 : y1;
        p.y = Math.max(p.y, startY + (h.y - startY) * t);
      }
    }
    for (const p of stations) {
      const key = p.x + ',' + p.z;
      const prev = junction.get(key);
      junction.set(key, { y: Math.max(p.y, prev?.y ?? -Infinity), count: (prev?.count || 0) + 1 });
    }
    paths.push({ road, stations, width, depth, walk });
  }
  for (const { road, stations, width, depth, walk } of paths) {
    // OSM often splits a stair flight from its landing or joins another way midspan.
    // Interpolate any shared-node adjustment between fixed anchors.
    let left = 0;
    const original = stations.map((p) => p.y);
    for (let i = 1; i < stations.length; i++) {
      const p = stations[i],
        right = junction.get(p.x + ',' + p.z);
      if (right.count === 1 && i !== stations.length - 1) continue;
      const first = stations[left],
        startY = junction.get(first.x + ',' + first.z).y;
      const riseA = startY - original[left],
        riseB = right.y - original[i];
      for (let j = left; j <= i; j++) {
        const t = (stations[j].s - first.s) / (p.s - first.s);
        stations[j].y = original[j] + (1 - t) * riseA + t * riseB;
      }
      left = i;
    }
    // A tagged short boardwalk can sit directly on filled ground. An invented
    // raised slab here would enclose pickups placed on the surveyed surface.
    const seated =
      walk &&
      stations.every((p, i) => {
        const a = stations[Math.max(0, i - 1)],
          b = stations[Math.min(i + 1, stations.length - 1)];
        const dx = b.x - a.x,
          dz = b.z - a.z,
          len = Math.hypot(dx, dz) || 1;
        return [-width / 2, 0, width / 2].every(
          (off) => p.y - heightAt(p.x - (dz * off) / len, p.z + (dx * off) / len) < 0.5,
        );
      });
    const xs = stations.map((p) => p.x),
      zs = stations.map((p) => p.z);
    const x0 = Math.min(...xs) - width / 2,
      x1 = Math.max(...xs) + width / 2;
    const z0 = Math.min(...zs) - width / 2,
      z1 = Math.max(...zs) + width / 2;
    const nearby = seated ? [] : walls.filter((w) => w.x1 >= x0 && w.x0 <= x1 && w.z1 >= z0 && w.z0 <= z1);
    let posts = 0,
      rails = 0;
    const sideRails = [0, 0];
    const posted = new Set();
    function post(top) {
      if (posted.has(top)) return;
      posted.add(top);
      posts++;
      const [x, y, z] = top;
      const width = walk ? 0.085 : 0.18;
      beam([x, y - 1.04 - depth / 2, z], top, width, width, 0x505552);
    }
    const stride = seated ? 2 : 4;
    const deckPos = [],
      deckIndex = [];
    for (let i = 0; i < stations.length; i++) {
      const p = stations[i],
        prev = stations[Math.max(0, i - 1)],
        next = stations[Math.min(stations.length - 1, i + 1)];
      const dx = next.x - prev.x,
        dz = next.z - prev.z,
        norm = Math.hypot(dx, dz) || 1;
      p.rails = [];
      p.guarded = [];
      for (const sign of [-1, 1]) {
        const x = p.x - (((sign * dz) / norm) * width) / 2,
          z = p.z + (((sign * dx) / norm) * width) / 2;
        const ground = heightAt(x, z);
        const y = seated ? ground + 0.055 : Math.max(p.y, ground + 0.055);
        deckPos.push(x, y, z);
        if (!seated) deckPos.push(x, y - depth, z);
        const top = [x, y + 1.04, z];
        p.rails.push(top);
        // Measure each side separately: one edge can follow the bank while the
        // other still spans the cutting. Keep unguarded approaches open.
        const side = p.rails.length - 1;
        p.guarded[side] = !seated && y - ground >= guardDrop && !nearby.some((w) => hitsWall(top, top, w));
        if (!i || !p.guarded[side] || !prev.guarded[side]) continue;
        const a = prev.rails[side];
        const n = Math.ceil(Math.hypot(x - a[0], z - a[2]));
        let clear = !nearby.some((w) => hitsWall(a, top, w));
        for (let j = 1; clear && j < n; j++) {
          const t = j / n;
          const deckY = a[1] + (top[1] - a[1]) * t - 1.04;
          const groundY = heightAt(a[0] + (x - a[0]) * t, a[2] + (z - a[2]) * t);
          clear = deckY - groundY >= guardDrop;
        }
        if (clear) {
          post(a);
          post(top);
          rails++;
          sideRails[side]++;
          beam(a, top, walk ? 0.085 : 0.2, walk ? 0.085 : 0.32, 0x515851);
        }
      }
      const end = i === 0 || i === stations.length - 1;
      if (!seated && end && junction.get(p.x + ',' + p.z).count === 1) {
        const [left, right] = p.rails;
        let bottom = heightAt(p.x, p.z) - 0.15;
        for (const edge of p.rails) bottom = Math.min(bottom, heightAt(edge[0], edge[2]) - 0.15);
        // A continuous bearing sits under the soffit across the full bank,
        // including a hollow between the two edges of a wide road.
        const top = Math.min(left[1], right[1]) - 1.04 - depth + 0.06;
        if (top > bottom) {
          const middle = (top + bottom) / 2;
          beam([left[0], middle, left[2]], [right[0], middle, right[2]], 0.55, top - bottom, 0x817b73);
        }
      }
      const b = stride * i;
      if (seated) {
        if (i) deckIndex.push(b - 2, b - 1, b, b, b - 1, b + 1);
        continue;
      }
      if (i) {
        const a = b - 4;
        deckIndex.push(
          a,
          a + 2,
          b,
          b,
          a + 2,
          b + 2,
          a + 1,
          b + 1,
          a + 3,
          a + 3,
          b + 1,
          b + 3,
          a,
          b,
          a + 1,
          a + 1,
          b,
          b + 1,
          a + 2,
          a + 3,
          b + 2,
          a + 3,
          b + 3,
          b + 2,
        );
      }
      if (i === 0 || i === stations.length - 1) deckIndex.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    // A short span can have a bank at one end of each of its intervals and a deep cutting under its middle. No
    // interval is then clear from end to end, and the side above got no rail at all (Lake Street: 6 m down). Such a
    // side gets a rail over the clear stretch of each interval, when that stretch is 3 m or longer.
    for (const side of seated ? [] : [0, 1]) {
      if (sideRails[side]) continue;
      for (let i = 1; i < stations.length; i++) {
        const a = stations[i - 1].rails[side],
          b = stations[i].rails[side];
        const n = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) * 2);
        // the station's own point at either end, so that two stretches meeting there share one post
        const at = (j) => (j <= 0 ? a : j >= n ? b : a.map((v, k) => v + ((b[k] - v) * j) / n));
        let first = -1,
          from = 0,
          to = -1;
        for (let j = 0; j <= n + 1; j++) {
          const p = j <= n ? at(j) : null;
          const clear = !!p && p[1] - 1.04 - heightAt(p[0], p[2]) >= guardDrop;
          if (clear && first < 0) first = j;
          if (!clear && first >= 0) {
            if (j - 1 - first > to - from) [from, to] = [first, j - 1];
            first = -1;
          }
        }
        if (to < from) continue;
        const start = at(from),
          end = at(to);
        if (Math.hypot(end[0] - start[0], end[2] - start[2]) < 3) continue;
        if (nearby.some((w) => hitsWall(start, end, w))) continue;
        post(start);
        post(end);
        rails++;
        beam(start, end, walk ? 0.085 : 0.2, walk ? 0.085 : 0.32, 0x515851);
      }
    }
    inspectSpan?.({ id: road.id, seated, stations: stations.length, posts, rails });
    if (seated) drapeSurface(deckPos, deckIndex, 0, 0, heightAt, 0.055, []);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    g.setIndex(deckIndex);
    g.computeVertexNormals();
    parts.push(g);
    const color = new THREE.Color(walk ? 0xa69b89 : 0x716e69);
    for (let i = 0; i < deckPos.length / 3; i++) colors.push(color.r, color.g, color.b);
  }
  if (!parts.length) return;
  for (const g of parts) g.deleteAttribute('uv');
  const geo = mergeGeometries(parts);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide }),
  );
  mesh.name = 'bridge-superstructures';
  mesh.receiveShadow = mesh.castShadow = true;
  ctx.scene.add(mesh);
  return mesh;
}
