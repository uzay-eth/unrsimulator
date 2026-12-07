// Paint the N: the rules both sides share (server/paintn checks them, src/paintn plays by them).
// Pure ES module, no imports: Vite bundles it for the client, Node loads it for the server.
//
// The letter is a plain block N in unit letter space: u = 0..1 left to right, v = 0..1 bottom to top, as seen from
// campus. It has 12 patches: 4 on the left leg (0..3, bottom to top), 4 on the diagonal (4..7, top-left to
// bottom-right), 4 on the right leg (8..11, bottom to top).
// Today's shared state is one number per patch, 0..GOAL. A session lays one coat: a patch fully covered by a session
// gains COAT. One bucket covers at most BUCKET_FRACTION of the letter, so the N takes many painters.

export const VERSION = 1;
export const PATCHES = 12;
export const GOAL = 100;             // a patch at GOAL is fresh for today
export const COAT = 20;              // what one session adds to a patch it covers completely
export const LEG = 0.26;             // leg width, fraction of the letter width
export const DIAG = 0.3;             // horizontal thickness of the diagonal
export const GRID_W = 48, GRID_H = 60; // the paint grid of the game (row 0 is the top of the letter)
export const BUCKET_FRACTION = 2 / 3;  // of the letter's cells one bucket can cover when nothing is wasted
export const BRUSH_R = 1.5;          // brush radius in cells
export const FULL_SPEED = 15;        // cells per second up to which a stroke lays a full coat; faster strokes go thin
export const MIN_MS = 8000;          // a session shorter than this adds nothing
export const MAX_MS = 10 * 60000;    // a session older than this is forgotten
export const RATE_SLACK = 2;         // the server allows this many times the best possible covering rate
export const TZ = 'America/Los_Angeles'; // the day changes at midnight in Reno

// Where the climb starts: the walkable point nearest to the N (the N itself is 1.1 km outside the world box, on the
// backdrop hillside). A footway at the west edge by Moraine Way; checked against building footprints in world.json.
export const TRAILHEAD = { x: -1138, z: -1496 };
export const TRAILHEAD_R = 90;       // metres: the server wants the painter's accepted position inside this circle

export function patchAt(u, v) {
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return -1;
  const row = Math.min(3, Math.floor(v * 4));
  if (u <= LEG) return row;
  if (u >= 1 - LEG) return 8 + row;
  const d0 = (1 - v) * (1 - DIAG);
  if (u >= d0 && u <= d0 + DIAG) return 4 + (3 - row);
  return -1;
}

// patch of every grid cell (cell centres), -1 outside the letter
export const CELL_PATCH = (() => {
  const a = new Int8Array(GRID_W * GRID_H);
  for (let j = 0; j < GRID_H; j++) for (let i = 0; i < GRID_W; i++) a[j * GRID_W + i] = patchAt((i + 0.5) / GRID_W, 1 - (j + 0.5) / GRID_H);
  return a;
})();
export const CELLS = (() => { const c = new Array(PATCHES).fill(0); for (const p of CELL_PATCH) if (p >= 0) c[p]++; return c; })();
export const LETTER_CELLS = CELLS.reduce((s, n) => s + n, 0);
export const BUCKET_CELLS = Math.round(LETTER_CELLS * BUCKET_FRACTION);
export const COVER_RATE = 2 * BRUSH_R * FULL_SPEED; // cells per second a perfect stroke covers

let dayFmt = null;
export function renoDay(ms = Date.now()) {
  dayFmt ||= new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  return dayFmt.format(new Date(ms)); // YYYY-MM-DD
}

export function emptyPatches() { return new Array(PATCHES).fill(0); }
export function validPatches(p) {
  return Array.isArray(p) && p.length === PATCHES && p.every((v) => Number.isInteger(v) && v >= 0 && v <= GOAL);
}
export function isFresh(patches) { return patches.every((v) => v >= GOAL); }
// 0..1 over the whole letter, weighted by patch size
export function freshness(patches) {
  let s = 0;
  for (let i = 0; i < PATCHES; i++) s += (Math.min(GOAL, Math.max(0, patches[i])) / GOAL) * CELLS[i];
  return s / LETTER_CELLS;
}

// cover[i] = cells of patch i this session covered (fractions allowed) -> what the session reports
export function gainsFromCover(cover) {
  return cover.map((c, i) => Math.max(0, Math.min(COAT, Math.round((COAT * c) / CELLS[i]))));
}

// Is a reported session possible? gains: 12 integers 0..COAT. elapsedMs: server clock between start and finish.
// The cells the gains stand for must fit in one bucket and in what a brush can cover in that time.
export function checkGains(gains, elapsedMs) {
  if (!Array.isArray(gains) || gains.length !== PATCHES) return { ok: false, why: 'shape' };
  let cells = 0, sum = 0;
  for (let i = 0; i < PATCHES; i++) {
    const g = gains[i];
    if (!Number.isInteger(g) || g < 0 || g > COAT) return { ok: false, why: 'shape' };
    // rounding: a reported g stands for at least (g - 0.5) / COAT of the patch
    cells += (Math.max(0, g - 0.5) / COAT) * CELLS[i];
    sum += g;
  }
  if (!(elapsedMs >= MIN_MS)) return { ok: false, why: 'too_fast' };
  if (elapsedMs > MAX_MS) return { ok: false, why: 'too_old' };
  if (cells > BUCKET_CELLS) return { ok: false, why: 'bucket' };
  if (cells > COVER_RATE * RATE_SLACK * (elapsedMs / 1000)) return { ok: false, why: 'too_fast' };
  return { ok: true, cells, sum };
}

// add a session to today's patches (in place); returns what was really added. room: the most this session may add
// (what is left of its address's share for today)
export function applyGains(patches, gains, room = Infinity) {
  let added = 0;
  for (let i = 0; i < PATCHES; i++) {
    const d = Math.max(0, Math.floor(Math.min(gains[i], GOAL - patches[i], room - added))); // patches stay whole numbers
    patches[i] += d;
    added += d;
  }
  return added;
}
// what the gains would add to these patches if nothing else limited them
export function wouldAdd(patches, gains) { let a = 0; for (let i = 0; i < PATCHES; i++) a += Math.max(0, Math.min(gains[i], GOAL - patches[i])); return a; }
