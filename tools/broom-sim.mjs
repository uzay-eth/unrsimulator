#!/usr/bin/env node
// Broom Master sim (docs/designs/broom-master.md, section "Numbers"). Uses the server's own tables and roll
// (shared/broom.js), a seeded generator, and prints:
//   1. per step: attempts, Wolf Bucks and finds a broom needs on average to pass it;
//   2. the road from +0 to +4, +7 and +9: mean, median and 90th percentile of attempts, WB and finds;
//   3. three kinds of player over 12 weeks: WB burned per week and the level reached, limited by income and finds.
// Usage: node tools/broom-sim.mjs [--runs 200000] [--seed 1] [--json]
import { STEPS, MAX_LEVEL, WOODS, COMMON_KINDS, RARE_KINDS, attemptOf, resolveAttempt, priceOf } from '../shared/broom.js';

const args = process.argv.slice(2);
const arg = (name, d) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const RUNS = Number(arg('runs', 200000));
const SEED = Number(arg('seed', 1));
const JSON_OUT = args.includes('--json');

// mulberry32: small, seeded, good enough for a Monte Carlo table (the server uses node:crypto).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const draw = (rnd) => Math.floor(rnd() * 10000);
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const r0 = (n) => Math.round(n);
const r1 = (n) => Math.round(n * 10) / 10;

/** One broom from +0 until `target`: totals and the totals at the first time each level was reached. */
function climb(rnd, target = MAX_LEVEL) {
  let level = 0, fails = 0, attempts = 0, wb = 0, common = 0, rare = 0;
  const first = {};
  while (level < target) {
    const a = attemptOf('pine', level, fails);
    attempts++; wb += a.wb;
    if (a.tier === 'rare') rare += a.finds; else common += a.finds;
    const r = resolveAttempt(level, fails, draw(rnd), draw(rnd));
    level = r.level; fails = r.fails;
    if (first[level] === undefined) first[level] = { attempts, wb, common, rare };
  }
  return first;
}

function roadTable() {
  const rnd = rng(SEED);
  const marks = [4, 7, 9];
  const acc = Object.fromEntries(marks.map((m) => [m, { attempts: [], wb: [], common: [], rare: [] }]));
  for (let i = 0; i < RUNS; i++) {
    const first = climb(rnd);
    for (const m of marks) for (const k of Object.keys(acc[m])) acc[m][k].push(first[m][k]);
  }
  return marks.map((m) => {
    const row = { to: `+${m}` };
    for (const k of Object.keys(acc[m])) {
      const s = acc[m][k].sort((a, b) => a - b);
      row[k] = { mean: r1(mean(s)), p50: pct(s, 0.5), p90: pct(s, 0.9), p99: pct(s, 0.99) };
    }
    return row;
  });
}

/** Per step, from that level until the broom first stands one higher (a drop on the way is paid for). */
function stepTable() {
  const rnd = rng(SEED + 1);
  const n = Math.max(20000, Math.floor(RUNS / 5));
  return STEPS.map((s) => {
    let attempts = 0, wb = 0, finds = 0;
    for (let i = 0; i < n; i++) {
      let level = s.from, fails = 0;
      while (level <= s.from) {
        const a = attemptOf('pine', level, fails);
        attempts++; wb += a.wb;
        if (level === s.from) finds += a.finds;
        const r = resolveAttempt(level, fails, draw(rnd), draw(rnd));
        level = r.level; fails = r.fails;
      }
    }
    const a0 = attemptOf('pine', s.from, 0);
    return { step: `+${s.from} to +${s.from + 1}`, wb: s.wb, finds: `${s.finds} ${s.tier}`, ok: `${a0.ok / 100}%`,
      dropOnFail: s.drop ? `${r1(s.drop / 100)}%` : 'never', meanAttempts: r1(attempts / n), meanWb: r0(wb / n) };
  });
}

/**
 * A player over `weeks` weeks, finds counted per kind as the server counts them. Each week they earn `wb` Wolf Bucks,
 * `common` finds of EACH common kind and `rare` rare finds in all (dealt one kind after another). Then they press +
 * on their newest broom while they can pay: a common press takes the wood's own kind, a rare press takes the rare kind
 * they hold most of, keeping back what the next wood costs. Once the broom is at `swapAt` they buy the next wood
 * as soon as they can pay for it (its WB and its finds of one named kind), and go on with that one.
 */
function player(rnd, { wb, common, rare, weeks, swapAt = 7 }) {
  let purse = 0, burned = 0, rareTurn = 0;
  const bag = Object.fromEntries([...COMMON_KINDS, ...RARE_KINDS].map((k) => [k, 0]));
  const brooms = [{ wood: WOODS[0], level: 0, fails: 0 }];
  const perWeek = [];
  const firstWeek = {};
  for (let w = 0; w < weeks; w++) {
    purse += wb;
    for (const k of COMMON_KINDS) bag[k] += common;
    for (let i = 0; i < rare; i++) bag[RARE_KINDS[rareTurn++ % RARE_KINDS.length]] += 1;
    let spent = 0;
    for (;;) {
      let b = brooms[brooms.length - 1];
      const nextWood = brooms.length < WOODS.length ? WOODS[brooms.length] : null;
      const nextPrice = nextWood ? priceOf(nextWood.id) : null;
      if (b.level >= swapAt && nextWood && purse >= nextPrice.wb && bag[nextPrice.kind] >= nextPrice.finds) {
        purse -= nextPrice.wb; spent += nextPrice.wb; bag[nextPrice.kind] -= nextPrice.finds;
        brooms.push({ wood: nextWood, level: 0, fails: 0 });
        continue;
      }
      if (b.level >= swapAt && nextWood) {
        // saving for the next wood: go on with the best broom below +9 only with what the wood does not need
        b = [...brooms].sort((x, y) => y.level - x.level).find((x) => x.level < MAX_LEVEL) || b;
      }
      if (b.level >= MAX_LEVEL) {
        b = brooms.find((x) => x.level < MAX_LEVEL);
        if (!b) break;
      }
      const a = attemptOf(b.wood.id, b.level, b.fails);
      let kind = a.kind;
      if (a.tier === 'rare') {
        // the rare kind held most, after keeping back what the next wood asks for
        const free = (k) => bag[k] - (nextPrice && nextPrice.kind === k ? nextPrice.finds : 0);
        kind = [...RARE_KINDS].sort((x, y) => free(y) - free(x))[0];
        if (free(kind) < a.finds) break;
      } else if (bag[kind] - (nextPrice && nextPrice.kind === kind ? nextPrice.finds : 0) < a.finds) break;
      const keep = b.level >= swapAt && nextPrice ? nextPrice.wb : 0; // WB kept back for the next wood
      if (purse - keep < a.wb) break;
      purse -= a.wb; spent += a.wb; bag[kind] -= a.finds;
      const r = resolveAttempt(b.level, b.fails, draw(rnd), draw(rnd));
      b.level = r.level; b.fails = r.fails;
      for (const m of [4, 7, 9]) if (b.level >= m && firstWeek[m] === undefined) firstWeek[m] = w + 1;
    }
    burned += spent;
    perWeek.push(spent);
  }
  return { burned, perWeek, best: Math.max(...brooms.map((b) => b.level)), brooms: brooms.length, purse, firstWeek };
}

function playerTable() {
  const base = [
    { name: 'casual', note: '150 WB, 15 of each common kind, 2 rare finds a week', wb: 150, common: 15, rare: 2 },
    { name: 'regular', note: '400 WB, 40 of each common kind, 5 rare finds a week', wb: 400, common: 40, rare: 5 },
    { name: 'dedicated', note: '860 WB (the weekly ceiling), 100 of each common kind, 12 rare finds a week', wb: 860, common: 100, rare: 12 },
  ];
  // two ways to play: take one broom to +9 before the next wood, or buy the next wood once a broom is at +7
  const kinds = base.flatMap((k) => [{ ...k, plan: 'one broom to +9 first', swapAt: 9 }, { ...k, plan: 'next wood at +7', swapAt: 7 }]);
  const weeks = 12;
  const n = Math.max(5000, Math.floor(RUNS / 20));
  return kinds.map((k, ki) => {
    const rnd = rng(SEED + 10 + ki);
    const burned = [], best = [], woods = [], weekSum = new Array(weeks).fill(0), at = { 4: 0, 7: 0, 9: 0 };
    const when = { 4: [], 7: [], 9: [] };
    for (let i = 0; i < n; i++) {
      const p = player(rnd, { ...k, weeks });
      burned.push(p.burned); best.push(p.best); woods.push(p.brooms);
      p.perWeek.forEach((v, w) => { weekSum[w] += v; });
      for (const m of [4, 7, 9]) if (p.best >= m || p.firstWeek[m]) { at[m]++; when[m].push(p.firstWeek[m]); }
    }
    best.sort((a, b) => a - b); woods.sort((a, b) => a - b);
    const med = (a) => (a.length >= n / 2 ? `week ${pct(a.sort((x, y) => x - y), Math.min(0.999, (n / 2) / a.length))}` : 'not in 12 weeks');
    return {
      player: k.name, plan: k.plan, note: k.note, earnedPerWeek: k.wb, burnedPerWeek: r0(mean(burned) / weeks),
      share: `${r0((mean(burned) / (k.wb * weeks)) * 100)}%`,
      bestLevelMedian: `+${pct(best, 0.5)}`, woodsMedian: pct(woods, 0.5),
      first4: med(when[4]), first7: med(when[7]), first9: med(when[9]),
      reached9: `${r0((at[9] / n) * 100)}%`,
    };
  });
}

const out = { runs: RUNS, seed: SEED, steps: stepTable(), road: roadTable(), players: playerTable() };
if (JSON_OUT) {
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
} else {
  const line = (cells) => `| ${cells.join(' | ')} |`;
  const table = (head, rows) => [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
  console.log(`Broom Master sim: ${RUNS} brooms, seed ${SEED}\n`);
  console.log('Each step (until the broom first stands one level higher; a drop on the way is paid for again)\n');
  console.log(table(['step', 'WB per press', 'finds per press', 'chance', 'a miss drops a level', 'presses (mean)', 'WB (mean)'],
    out.steps.map((s) => [s.step, s.wb, s.finds, s.ok, s.dropOnFail, s.meanAttempts, s.meanWb])));
  console.log('\nThe road from +0 (one broom)\n');
  const f = (v) => `${v.mean} / ${v.p50} / ${v.p90} / ${v.p99}`;
  console.log(table(['to', 'presses mean / median / 90% / 99%', 'WB mean / median / 90% / 99%', 'common finds', 'rare finds'],
    out.road.map((r) => [r.to, f(r.attempts), f(r.wb), f(r.common), f(r.rare)])));
  console.log('\nThree players over 12 weeks, two ways to play (finds counted per kind; they press + whenever they can pay)\n');
  console.log(table(['player', 'plan', 'a week they get', 'WB burned / week', 'share of WB earned', 'first +4 (median)', 'first +7', 'first +9', 'reached +9', 'best broom (median)', 'woods owned (median)'],
    out.players.map((p) => [p.player, p.plan, p.note, p.burnedPerWeek, p.share, p.first4, p.first7, p.first9, p.reached9, p.bestLevelMedian, p.woodsMedian])));
}
