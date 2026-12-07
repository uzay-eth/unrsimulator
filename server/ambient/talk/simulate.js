// Run the talk scheduler on virtual time against a fake world (server/ambient/talk/testkit.js). Used by the lint's
// SIMULATED HOUR report and by the tests. Nothing here touches the network or the real clock.
import { createTalk, seededRand, TEXT_REPEAT_MS, TEMPLATE_REPEAT_MS } from './index.js';
import { createWeather, renoHour } from './world.js';
import { fakeSim, virtualClock, FAKE_PLACES } from './testkit.js';

/**
 * opts: {corpus (compiled), hours = 1, start (ms), bots = 30, players = 3, weather: {code, tempC, ...} | null, seed}
 * -> {emitted: [{t, ch, text, tpl, bot, n}], report}
 */
export function simulate(opts) {
  const seed = opts.seed ?? 7;
  const rand = seededRand(seed);
  const now = virtualClock(opts.start ?? Date.UTC(2026, 11, 1, 20, 0, 0));
  const t0 = now();
  const sim = fakeSim({ n: opts.bots ?? 30, now, rand });
  const weather = createWeather({ now, fetch: async () => { throw new Error('offline'); } });
  if (opts.weather !== null) weather.set(opts.weather || { code: 0, tempC: 12, windKmh: 8, cloud: 0.1 });
  // real players walking between places; each stands somewhere for a few minutes
  const players = Array.from({ length: opts.players ?? 3 }, (_, i) => ({ id: 1 + i, pos: { x: 0, y: 0, z: 0 }, ready: true }));
  const placePlayers = () => { for (const p of players) { const pl = FAKE_PLACES[Math.floor(rand() * 11)]; p.pos = { x: pl.x + (rand() - 0.5) * 20, y: 0, z: pl.z + (rand() - 0.5) * 20 }; } };
  placePlayers();
  const heard = new Map(players.map((p) => [p.id, 0]));
  const talk = createTalk({
    sim, corpus: opts.corpus, weather, now, rand, keepEmitted: true, listen: false,
    realConns: () => players,
    deliver: (bot, ch, text) => {
      if (ch === 'campus') { for (const p of players) heard.set(p.id, heard.get(p.id) + 1); return players.length; }
      let n = 0;
      for (const p of players) if ((p.pos.x - bot.pos.x) ** 2 + (p.pos.z - bot.pos.z) ** 2 <= 1600) { n++; heard.set(p.id, heard.get(p.id) + 1); }
      return n;
    },
  });
  const end = t0 + (opts.hours ?? 1) * 3600_000;
  for (let t = t0; t < end; t += 250) {
    now.set(t);
    if ((t - t0) % 60_000 === 0) { sim.shuffle(); if (rand() < 0.3) { const b = [...sim.bots()][0]; if (b) sim.remove(b); sim.add(); sim.shuffle(); } }
    if ((t - t0) % 240_000 === 0) placePlayers();
    talk.tick(t);
  }
  talk.close();
  return { emitted: talk.stats.emitted, stats: talk.stats, report: report(talk.stats.emitted, t0, end, heard) };
}

/** Repeats, pace and reuse distances of an emitted stream. */
export function report(emitted, t0, end, heard) {
  const textAt = new Map(), tplAt = new Map(), tplGaps = [];
  let textRepeats = 0, tplRepeats = 0;
  const lastTpl = new Map(); // template -> [t of its first line in the current use]
  const examples = [];
  for (const e of emitted) {
    const k = e.text.toLowerCase();
    if (textAt.has(k) && e.t - textAt.get(k) < TEXT_REPEAT_MS) { textRepeats++; if (examples.length < 5) examples.push(`text again after ${Math.round((e.t - textAt.get(k)) / 60000)} min: "${e.text}"`); }
    textAt.set(k, e.t);
    // an exchange's turns share a template id: count one use per start (turn lines within 2 min)
    const prev = lastTpl.get(e.tpl);
    if (prev !== undefined && e.t - prev > 120_000) {
      const gap = e.t - (tplAt.get(e.tpl) ?? prev);
      tplGaps.push(gap);
      if (gap < TEMPLATE_REPEAT_MS) { tplRepeats++; if (examples.length < 5) examples.push(`template ${e.tpl} again after ${Math.round(gap / 60000)} min`); }
      tplAt.set(e.tpl, e.t);
    } else if (prev === undefined) tplAt.set(e.tpl, e.t);
    if (prev === undefined || e.t - prev > 120_000) lastTpl.set(e.tpl, e.t);
  }
  const minutes = Math.max(1, Math.round((end - t0) / 60000));
  const perMin = new Array(minutes).fill(0);
  const perMinNear = new Array(minutes).fill(0);
  for (const e of emitted) { const m = Math.min(minutes - 1, Math.floor((e.t - t0) / 60000)); if (e.ch === 'campus') perMin[m]++; else perMinNear[m]++; }
  const byHour = {};
  for (const e of emitted) if (e.ch === 'campus') { const h = renoHour(e.t); byHour[h] = (byHour[h] || 0) + 1; }
  // longest stretch without a campus line (from the start, between lines, to the end)
  let longest = 0, prevT = t0;
  for (const e of emitted) if (e.ch === 'campus') { longest = Math.max(longest, e.t - prevT); prevT = e.t; }
  longest = Math.max(longest, end - prevT);
  const sorted = (a) => [...a].sort((x, y) => x - y);
  const q = (a, p) => (a.length ? sorted(a)[Math.min(a.length - 1, Math.floor(p * a.length))] : null);
  const campus = emitted.filter((e) => e.ch === 'campus').length;
  return {
    minutes, lines: emitted.length, campus, near: emitted.length - campus,
    textRepeats, templateRepeats: tplRepeats, examples,
    campusPerMin: { mean: +(campus / minutes).toFixed(2), min: Math.min(...perMin), max: Math.max(...perMin), silentMinutes: perMin.filter((x) => x === 0).length },
    longestCampusSilenceS: Math.round(longest / 1000),
    nearPerMin: +(perMinNear.reduce((a, b) => a + b, 0) / minutes).toFixed(2),
    campusByRenoHour: Object.fromEntries(Object.entries(byHour).map(([h, n]) => [h, n])),
    templateReuseMin: { uses: tplGaps.length, min: tplGaps.length ? Math.round(Math.min(...tplGaps) / 60000) : null, median: q(tplGaps, 0.5) === null ? null : Math.round(q(tplGaps, 0.5) / 60000) },
    templatesUsed: new Set(emitted.map((e) => e.tpl)).size,
    heardPerPlayer: heard ? Object.fromEntries(heard) : undefined,
  };
}
