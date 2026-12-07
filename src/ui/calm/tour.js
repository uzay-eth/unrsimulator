// The start screen's slow flight over the campus: pure maths, no DOM, no three.js (node-testable).
// A tour is a list of stops (a fact place with its world position). Each stop is shown for `dwell` seconds from a
// camera that circles it slowly, high and to the side, looking down at it; between stops the screen dims for `fade`
// seconds and the next stop starts. On the low tier (and with reduced motion) the camera holds one still view.

export const TOUR = { dwell: 16, fade: 0.9, radius: 150, height: 95, spin: 0.03, lookUp: 6 };

/** Facts with a place in the world, in the facts' order. `places` = api.places ({ name, aka?, x, z }). */
export function tourStops(facts, places) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const out = [];
  for (const f of facts) {
    const want = [f.place, ...(f.match || [])].map(norm);
    const p = (places || []).find((q) => want.includes(norm(q.name)) || (q.aka || []).some((a) => want.includes(norm(a))));
    const x = p ? p.x : f.at?.[0], z = p ? p.z : f.at?.[1];
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    out.push({ id: f.id, name: f.place, text: f.text, url: f.url, x, z, yaw: f.yaw ?? 0 });
  }
  return out;
}

/** Which stop is on screen at `time` seconds, how far into it, and how dark the dimmer is (0 clear .. 1 dark). */
export function tourAt(count, time, o = TOUR) {
  if (!count) return { i: -1, local: 0, dim: 0 };
  const t = Math.max(0, time);
  const i = Math.floor(t / o.dwell) % count;
  const local = t % o.dwell;
  const inEdge = local < o.fade ? 1 - local / o.fade : 0;
  const outEdge = local > o.dwell - o.fade ? (local - (o.dwell - o.fade)) / o.fade : 0;
  // the very first stop fades in from the loading screen only once
  const dim = t < o.dwell && local < o.fade ? 0 : Math.max(inEdge, outEdge);
  return { i, local, dim: Math.min(1, Math.max(0, dim)) };
}

/** Camera position and look point for one stop, `local` seconds into it. `ground(x, z)` = terrain height.
 *  `narrow` (phone portrait) pulls the camera back a little so the place still fits the width. */
export function tourPose(stop, local, ground, { narrow = false, still = false } = {}, o = TOUR) {
  const g = ground(stop.x, stop.z);
  const a = stop.yaw + (still ? 0 : local * o.spin);
  const r = o.radius * (narrow ? 1.25 : 1), hgt = o.height * (narrow ? 1.2 : 1);
  const pos = [stop.x + Math.cos(a) * r, g + hgt, stop.z + Math.sin(a) * r];
  // the camera never dips under the ground it flies over (hills west of the stadium)
  const under = ground(pos[0], pos[2]) + 25;
  if (pos[1] < under) pos[1] = under;
  return { pos, look: [stop.x, g + o.lookUp, stop.z] };
}
