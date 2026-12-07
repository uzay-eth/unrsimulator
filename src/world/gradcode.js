// Lossless packing of the 16-bit height grids (public/data/terrain.bin, far.bin) for the wire (issue #180): each sample
// is stored as its difference from the plane through its left, upper and upper-left neighbours (left + up - upleft; the
// first row predicts from the left, the first column from above), modulo 2^16. Smooth ground turns into small numbers
// that gzip packs about twice as tightly. The build (tools/build/gridpack.mjs) writes the packed copies under
// content-addressed names and names them in the served world.json (`packed`, docs/WORLD-FORMAT.md); the page
// (src/world/data.js) unpacks them and checks gridSum, and reads the original file on any failure.
export function encodeGrad(u, nx) {
  if (!(Number.isInteger(nx) && nx > 0)) throw new RangeError('gradcode: nx must be a positive integer, got ' + nx);
  const d = new Uint16Array(u.length);
  for (let k = 0; k < u.length; k++) {
    const i = k % nx;
    const p = k < nx ? (i ? u[k - 1] : 0) : i ? u[k - 1] + u[k - nx] - u[k - nx - 1] : u[k - nx];
    d[k] = (u[k] - p) & 0xffff;
  }
  return d;
}

/** Inverse of encodeGrad, in place: returns the same array holding the original samples. */
export function decodeGrad(d, nx) {
  if (!(Number.isInteger(nx) && nx > 0)) throw new RangeError('gradcode: nx must be a positive integer, got ' + nx);
  const n = d.length;
  for (let i = 1; i < nx && i < n; i++) d[i] = (d[i] + d[i - 1]) & 0xffff;
  for (let row = nx; row < n; row += nx) {
    d[row] = (d[row] + d[row - nx]) & 0xffff;
    const end = Math.min(n, row + nx);
    for (let k = row + 1; k < end; k++) d[k] = (d[k] + d[k - 1] + d[k - nx] - d[k - nx - 1]) & 0xffff;
  }
  return d;
}

/** 32-bit FNV-1a over the little-endian bytes of the samples (low byte first): the identity check of a grid. */
export function gridSum(u) {
  let h = 0x811c9dc5;
  for (let i = 0; i < u.length; i++) {
    const v = u[i];
    h = Math.imul(h ^ (v & 0xff), 0x01000193);
    h = Math.imul(h ^ (v >>> 8), 0x01000193);
  }
  return h >>> 0;
}

/** Uint16 samples from little-endian bytes (an ArrayBuffer or a typed array view), whatever the host's byte order. */
export function readLE16(bytes) {
  const v = ArrayBuffer.isView(bytes) ? bytes : new Uint8Array(bytes);
  if (v.byteLength % 2) throw new RangeError('gradcode: odd byte length ' + v.byteLength);
  const dv = new DataView(v.buffer, v.byteOffset, v.byteLength), u = new Uint16Array(v.byteLength >> 1);
  for (let i = 0; i < u.length; i++) u[i] = dv.getUint16(i * 2, true);
  return u;
}
