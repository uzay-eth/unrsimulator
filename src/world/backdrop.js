// Distant backdrop details: the white hillside "N" on Peavine (position from OSM node "The N", n6263140784).
// Its size and outline are approximate (stylised letter ~60 m tall), not measured.
import * as THREE from 'three';

export function createBackdrop(ctx) {
  const group = new THREE.Group();
  group.name = 'backdrop';
  const items = ctx.world.meta.backdrop || [];
  const n = items.find((b) => b.kind === 'hillside-letter');
  if (n) group.add(hillsideN(ctx, n.x, n.z));
  ctx.scene.add(group);
  return group;
}

function hillsideN(ctx, cx, cz) {
  const H = 62, W = 46, T = 11; // letter height, width, stroke thickness (metres along the slope)
  // letter faces the campus (origin): local u = to the right as seen from campus, v = uphill (away from campus)
  const toCampus = new THREE.Vector2(-cx, -cz).normalize();
  const right = new THREE.Vector2(toCampus.y, -toCampus.x); // viewer's right when facing the letter from campus
  const away = toCampus.clone().negate();
  // strokes as quads in (u, v) letter space, v measured from the bottom of the letter (nearest campus)
  const strokes = [
    [[-W / 2, 0], [-W / 2 + T, 0], [-W / 2 + T, H], [-W / 2, H]],
    [[W / 2 - T, 0], [W / 2, 0], [W / 2, H], [W / 2 - T, H]],
    [[-W / 2, H], [-W / 2 + T, H], [W / 2, 0], [W / 2 - T, 0]],
  ];
  const pos = [];
  const lift = 5; // the far terrain mesh is coarser than heightAt: keep the letter above it
  const sub = 8;
  for (const q of strokes) {
    for (let i = 0; i < sub; i++) for (let j = 0; j < sub; j++) {
      const P = (a, b) => {
        // bilinear inside the quad
        const top = [q[3][0] + (q[2][0] - q[3][0]) * a, q[3][1] + (q[2][1] - q[3][1]) * a];
        const bot = [q[0][0] + (q[1][0] - q[0][0]) * a, q[0][1] + (q[1][1] - q[0][1]) * a];
        const u = bot[0] + (top[0] - bot[0]) * b, v = bot[1] + (top[1] - bot[1]) * b;
        // letter is foreshortened on the slope; stretch along the slope direction so it reads from campus
        const x = cx + right.x * u + away.x * (v - H / 2) * 1.6;
        const z = cz + right.y * u + away.y * (v - H / 2) * 1.6;
        return [x, ctx.heightAt(x, z) + lift, z];
      };
      const a0 = i / sub, a1 = (i + 1) / sub, b0 = j / sub, b1 = (j + 1) / sub;
      const A = P(a0, b0), B = P(a1, b0), C = P(a1, b1), D = P(a0, b1);
      pos.push(...A, ...B, ...C, ...A, ...C, ...D);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({ color: 0xf6f4ee, roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'the-n';
  return mesh;
}
