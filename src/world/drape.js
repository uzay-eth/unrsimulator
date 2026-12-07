// Fit the triangles just appended by a surface builder to the two-metre DEM.
// Only bend an edge when the chord misses the ground. Adjacent faces use the
// same symmetric edge test; midpoint UVs and shader attributes stay continuous.
export function drapeSurface(pos, idx, firstVertex, firstIndex, heightAt, lift, attributes, tolerance = Math.max(0.035, lift * 0.88)) {
  const end = idx.length;
  if (firstIndex === end) return;
  const mids = new Map();
  const arrays = attributes.filter(([values]) => values?.length);
  const firstCount = pos.length / 3;
  for (let v = firstVertex; v < firstCount; v++) {
    pos[v * 3 + 1] = heightAt(pos[v * 3], pos[v * 3 + 2]) + lift;
  }
  function midpoint(i, j) {
    const a = Math.min(i, j),
      b = Math.max(i, j);
    const key = a + ',' + b;
    const cached = mids.get(key);
    if (cached !== undefined) return cached;
    const x = (pos[3 * a] + pos[3 * b]) / 2,
      z = (pos[3 * a + 2] + pos[3 * b + 2]) / 2;
    const dx = pos[3 * a] - pos[3 * b],
      dz = pos[3 * a + 2] - pos[3 * b + 2];
    const length2 = dx * dx + dz * dz;
    const y = heightAt(x, z) + lift;
    const error = y - (pos[3 * a + 1] + pos[3 * b + 1]) / 2;
    let m = -1;
    if (length2 > 1600 || (length2 > 1 && (error > tolerance || error < -0.24))) {
      m = pos.length / 3;
      pos.push(x, y, z);
      for (const [values, stride] of arrays) {
        for (let k = 0; k < stride; k++) values.push((values[a * stride + k] + values[b * stride + k]) / 2);
      }
    }
    mids.set(key, m);
    return m;
  }
  // Split all selected edges together; repeatedly splitting just one side of a
  // long skinny triangle creates arbitrarily thin children around its other end.
  function fit(a, b, c, at, depth) {
    if (depth >= 10) return;
    const ab = midpoint(a, b),
      bc = midpoint(b, c),
      ca = midpoint(c, a);
    if (ab < 0 && bc < 0 && ca < 0) return;
    let tris;
    if (ab >= 0 && bc >= 0 && ca >= 0)
      tris = [
        [a, ab, ca],
        [ab, b, bc],
        [ca, bc, c],
        [ab, bc, ca],
      ];
    else if (ab >= 0 && bc >= 0)
      tris = [
        [b, bc, ab],
        [a, ab, c],
        [ab, bc, c],
      ];
    else if (bc >= 0 && ca >= 0)
      tris = [
        [c, ca, bc],
        [b, bc, a],
        [bc, ca, a],
      ];
    else if (ca >= 0 && ab >= 0)
      tris = [
        [a, ab, ca],
        [c, ca, b],
        [ca, ab, b],
      ];
    else if (ab >= 0)
      tris = [
        [a, ab, c],
        [ab, b, c],
      ];
    else if (bc >= 0)
      tris = [
        [b, bc, a],
        [bc, c, a],
      ];
    else
      tris = [
        [c, ca, b],
        [ca, a, b],
      ];
    for (let i = 0; i < tris.length; i++) {
      const [x, y, z] = tris[i],
        start = i === 0 ? at : idx.length;
      idx[start] = x;
      idx[start + 1] = y;
      idx[start + 2] = z;
      fit(x, y, z, start, depth + 1);
    }
  }
  for (let i = firstIndex; i < end; i += 3) fit(idx[i], idx[i + 1], idx[i + 2], i, 0);
}
