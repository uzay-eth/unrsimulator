// `npm run loadtest`: N simulated players against the presence server, with a measured report.
//
//   node server/loadtest/run.js [--clients 300] [--duration 120] [--cluster 50] [--port 8520] [--out report.json]
//   node server/loadtest/run.js --url ws://127.0.0.1:8510/ws [--pid <server pid>]   (target a running server)
//   node server/loadtest/run.js --bots-only [--bots 50] [--port 8521 | --url ws://...] (bots around the Quad, no report)
//   --no-ambient   the child server without ambient players and the chat stream (default: both on, AMBIENT=1)
//
// Without --url the script starts the server as a child process (127.0.0.1, MAX_PER_IP and MAX_CONNECTIONS raised
// for the test, STATS_ENABLED=1, ambient players on with the seed of --seed, no weather fetch, DATA_DIR in a fresh
// temporary directory unless DATA_DIR is set) and samples its CPU and memory from /proc/<pid>/stat.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';
import {
  EMOTES, PHRASES, MODE, FLAG_GROUNDED, FLAG_EMOTING, WORLD, PROTOCOL_VERSION, HAIR_STYLES, HATS, STATE_HZ,
  STYLES, CLASS_IDS, COLORWAYS, BANNERS, NO_BANNER, MAX_LEVEL, LEVEL_UP_MIN_MS,
} from '../../shared/protocol.js';
import { Grid } from '../../src/world/data.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUAD = { x: 140, z: 507 };
// campus bounding box (world.json meta.campus), where the other bots walk
const CAMPUS = { minX: -440, maxX: 400, minZ: -990, maxZ: 735 };

// ---------- args ----------
function parseArgs(argv) {
  const a = { clients: 300, duration: 120, cluster: null, port: null, url: null, pid: null, out: null, botsOnly: false, bots: 50, ramp: 6, seed: 1, ambient: true };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    const num = () => { i++; const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${k} needs a number`); return n; };
    if (k === '--clients') a.clients = num();
    else if (k === '--duration') a.duration = num();
    else if (k === '--cluster') a.cluster = num();
    else if (k === '--port') a.port = num();
    else if (k === '--ramp') a.ramp = num();
    else if (k === '--seed') a.seed = num();
    else if (k === '--pid') a.pid = num();
    else if (k === '--bots') a.bots = num();
    else if (k === '--url') { a.url = v; i++; }
    else if (k === '--out') { a.out = v; i++; }
    else if (k === '--bots-only') a.botsOnly = true;
    else if (k === '--no-ambient') a.ambient = false;
    else if (k === '-h' || k === '--help') { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 11).join('\n')); process.exit(0); }
    else throw new Error(`unknown argument ${k}`);
  }
  if (a.duration > 120 && !process.env.LOADTEST_LONG) throw new Error('--duration above 120 s requires LOADTEST_LONG=1');
  return a;
}

// ---------- terrain heights (same data and sampler as the client) ----------
function loadTerrain() {
  try {
    const world = JSON.parse(readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));
    const spec = world.meta.terrain;
    const buf = readFileSync(path.join(ROOT, 'public/data', spec.file));
    const g = new Grid(spec, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    return (x, z) => (g.contains(x, z) ? g.sample(x, z) : 0);
  } catch (e) {
    console.warn(`terrain not loaded (${e.message}): bots walk at y = 0`);
    return () => 0;
  }
}

// ---------- deterministic random ----------
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// ---------- the server under test ----------
async function waitHealth(base, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(`${base}/health`); if (r.ok) return r.json(); } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`server at ${base} did not answer /health`);
}

function startServer(port, n, a) {
  const tmpData = process.env.DATA_DIR ? null : mkdtempSync(path.join(os.tmpdir(), 'unr-loadtest-'));
  const env = {
    ...process.env, HOST: '127.0.0.1', PORT: String(port), STATS_ENABLED: '1', QUIET: '1',
    MAX_PER_IP: String(n + 20), MAX_CONNECTIONS: String(Math.max(400, n + 50)),
    CONNECT_BURST: String(Math.max(150, n + 20)), CONNECT_RATE: String(Math.max(5, Math.ceil(n / 4))),
    AMBIENT: a.ambient ? '1' : '0', AMBIENT_SEED: process.env.AMBIENT_SEED || String(a.seed), AMBIENT_WEATHER: process.env.AMBIENT_WEATHER || '0',
    ...(tmpData ? { DATA_DIR: tmpData } : {}),
  };
  if (tmpData) process.on('exit', () => { try { rmSync(tmpData, { recursive: true, force: true }); } catch { /* gone */ } });
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = [];
  const keep = (d) => { for (const l of String(d).split('\n')) if (l.trim()) { log.push(l); if (log.length > 200) log.shift(); } };
  child.stdout.on('data', keep); child.stderr.on('data', keep);
  return { child, log };
}

function procSampler(pid) {
  const clk = Number(execFileSync('getconf', ['CLK_TCK']).toString()) || 100;
  const page = Number(execFileSync('getconf', ['PAGESIZE']).toString()) || 4096;
  const read = () => {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const f = s.slice(s.lastIndexOf(')') + 2).split(' '); // fields from 3 (state) on
    return { ticks: Number(f[11]) + Number(f[12]), rss: Number(f[21]) * page, at: performance.now() };
  };
  const samples = [];
  let last = read();
  const timer = setInterval(() => {
    try {
      const cur = read();
      samples.push({ cpu: ((cur.ticks - last.ticks) / clk) / ((cur.at - last.at) / 1000) * 100, rss: cur.rss });
      last = cur;
    } catch { /* process gone */ }
  }, 1000);
  return {
    mark() { samples.length = 0; try { last = read(); } catch { /* gone */ } },
    stop() { clearInterval(timer); return samples; },
  };
}

// ---------- bots ----------
function randomLook(r) {
  const c = () => Math.floor(r() * 0xffffff);
  const one = (a) => a[Math.floor(r() * a.length)];
  return {
    skin: c(), hair: c(), top: c(), bottom: c(), shoes: c(), hairStyle: one(HAIR_STYLES), hat: one(HATS),
    // Part E: adventurer looks, classes, colourways and college banners (a third without a banner)
    style: r() < 0.4 ? STYLES[1] : STYLES[0], cls: one(CLASS_IDS), colorway: Math.floor(r() * COLORWAYS),
    banner: r() < 0.33 ? NO_BANNER : Math.floor(r() * BANNERS.length),
  };
}

function makeBot(i, url, opts) {
  const r = rng(opts.seed * 7919 + i * 104729);
  const clustered = i < opts.cluster;
  const area = clustered ? null : CAMPUS;
  const pick = () => {
    if (clustered) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 60; return { x: QUAD.x + Math.cos(a) * d, z: QUAD.z + Math.sin(a) * d }; }
    return { x: area.minX + r() * (area.maxX - area.minX), z: area.minZ + r() * (area.maxZ - area.minZ) };
  };
  const start = pick();
  const bot = {
    i, x: start.x, z: start.z, y: opts.height(start.x, start.z), heading: 0, speed: 0, mode: 'walk', target: pick(), pauseUntil: 0,
    emoteUntil: 0, nextEmote: 0, nextPhrase: 0, nextLevel: 0, level: 1 + Math.floor(r() * 30), seq: 0, ws: null, id: 0, name: null, welcomed: false, closed: null, closedUnexpected: false,
    bytesIn: 0, bytesOut: 0, framesIn: 0, framesOut: 0, snaps: 0, snapSizes: [], snapEntries: 0, errs: {}, yous: 0, joins: 0,
  };
  const chooseMode = () => {
    const p = r();
    bot.mode = clustered ? (p < 0.6 ? 'walk' : p < 0.8 ? 'run' : p < 0.9 ? 'bike' : 'horse') : (p < 0.4 ? 'walk' : p < 0.6 ? 'run' : p < 0.8 ? 'bike' : 'horse');
    // controller speeds: walk 3.6, run 7.2, bike 9.5-13.5; horse canter 8 / gallop 12 (Part E)
    bot.v = bot.mode === 'walk' ? 3.6 : bot.mode === 'run' ? 7.2 : bot.mode === 'bike' ? 9.5 + r() * 4 : (r() < 0.5 ? 8 : 12);
  };
  chooseMode();
  const speedOf = () => bot.v;

  const send = (o) => {
    if (bot.ws.readyState !== WebSocket.OPEN) return;
    const s = JSON.stringify(o);
    bot.ws.send(s); bot.bytesOut += s.length; bot.framesOut++;
  };
  bot.step = (now, dt) => {
    if (!bot.welcomed) return;
    if (now < bot.pauseUntil) bot.speed = 0;
    else {
      const dx = bot.target.x - bot.x, dz = bot.target.z - bot.z, d = Math.hypot(dx, dz);
      const v = speedOf();
      if (d < 2) {
        bot.target = pick(); chooseMode();
        if (r() < 0.25) bot.pauseUntil = now + 2000 + r() * 6000;
        bot.speed = 0;
      } else {
        const s = Math.min(d, v * dt);
        bot.x += (dx / d) * s; bot.z += (dz / d) * s;
        bot.heading = Math.atan2(-dz, dx); // controller frame: 0 = east, PI/2 = north (-z)
        bot.speed = s / dt;
      }
    }
    bot.x = Math.max(WORLD.minX + 5, Math.min(WORLD.maxX - 5, bot.x));
    bot.z = Math.max(WORLD.minZ + 5, Math.min(WORLD.maxZ - 5, bot.z));
    bot.y = opts.height(bot.x, bot.z);
    let st = MODE[bot.speed > 0 || bot.mode === 'horse' || bot.mode === 'bike' ? bot.mode : 'walk'] | FLAG_GROUNDED;
    if (now < bot.emoteUntil) st |= FLAG_EMOTING;
    send({ t: 's', p: [round2(bot.x), round2(bot.y), round2(bot.z), round3(bot.heading), round2(Math.min(bot.speed, 19)), st], seq: ++bot.seq });
    if (now >= bot.nextEmote) {
      bot.nextEmote = now + 15000 + r() * 30000;
      if (bot.speed === 0 || r() < 0.3) { send({ t: 'em', e: EMOTES[Math.floor(r() * EMOTES.length)] }); bot.emoteUntil = now + 2500; }
    }
    if (now >= bot.nextLevel) {
      bot.nextLevel = now + 90000 + r() * 150000; // a level-up every 90-240 s (the server allows one per LEVEL_UP_MIN_MS)
      if (bot.level < MAX_LEVEL) send({ t: 'lv', level: ++bot.level });
    }
    if (now >= bot.nextPhrase) {
      bot.nextPhrase = now + 30000 + r() * 60000;
      send({ t: 'ph', i: Math.floor(r() * PHRASES.length) });
    }
  };
  bot.connect = () => new Promise((resolve) => {
    const ws = new WebSocket(url, { perMessageDeflate: false });
    bot.ws = ws;
    ws.on('open', () => send({ t: 'hello', v: PROTOCOL_VERSION, look: randomLook(r), level: bot.level }));
    ws.on('message', (d, bin) => {
      bot.bytesIn += d.length; bot.framesIn++;
      if (bin) { bot.snaps++; bot.snapSizes.push(d.length); bot.snapEntries += d.readUInt16LE(2); if (bot.snapSizes.length > 4000) bot.snapSizes.splice(0, 2000); return; }
      const m = JSON.parse(String(d));
      if (m.t === 'welcome') {
        bot.welcomed = true; bot.id = m.id; bot.name = m.name;
        const now = performance.now();
        bot.nextEmote = now + r() * 30000; bot.nextPhrase = now + r() * 60000; bot.nextLevel = now + r() * 120000;
        resolve(true);
      } else if (m.t === 'err') bot.errs[m.code] = (bot.errs[m.code] || 0) + 1;
      else if (m.t === 'you') bot.yous++;
      else if (m.t === 'join') bot.joins++;
      else if (m.t === 'lv') bot.lvs = (bot.lvs || 0) + 1;
    });
    ws.on('close', (code) => { bot.closed = code; if (!bot.stopping) bot.closedUnexpected = true; resolve(false); });
    ws.on('error', () => {});
  });
  bot.stop = () => { bot.stopping = true; try { bot.ws?.close(1000); } catch { /* closed */ } };
  return bot;
}

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const pct = (a, p) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const sum = (a) => a.reduce((x, y) => x + y, 0);

async function runBots(n, url, opts) {
  const bots = Array.from({ length: n }, (_, i) => makeBot(i, url, opts));
  // ramp up over opts.ramp seconds
  const per = (opts.ramp * 1000) / n;
  const connecting = [];
  for (const b of bots) { connecting.push(b.connect()); await new Promise((r) => setTimeout(r, per)); }
  const ok = (await Promise.all(connecting)).filter(Boolean).length;
  // one 10 Hz loop, each bot on its own phase within the 100 ms period
  let last = performance.now();
  const period = 1000 / STATE_HZ;
  const slots = 10;
  let slot = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    slot = (slot + 1) % slots;
    for (let i = slot; i < bots.length; i += slots) {
      const b = bots[i];
      const dt = b.lastStep ? (now - b.lastStep) / 1000 : period / 1000;
      b.lastStep = now;
      b.step(now, Math.min(dt, 0.5));
    }
    last = now;
  }, period / slots);
  return { bots, ok, stop() { clearInterval(loop); for (const b of bots) b.stop(); } };
}

// ---------- main ----------
async function main() {
  const a = parseArgs(process.argv.slice(2));
  const height = loadTerrain();
  const n = a.botsOnly ? a.bots : a.clients;
  if (!a.botsOnly) a.cluster = Math.min(n, a.cluster ?? 50);
  let url = a.url, server = null, pid = a.pid;
  if (!url) {
    const port = a.port ?? (a.botsOnly ? 8521 : 8520);
    server = startServer(port, n, a);
    pid = server.child.pid;
    url = `ws://127.0.0.1:${port}/ws`;
    server.child.on('exit', (code, sig) => { if (!server.stopping) { console.error(`server exited (${code ?? sig})\n${server.log.slice(-20).join('\n')}`); process.exit(1); } });
  }
  const base = url.replace(/^ws/, 'http').replace(/\/ws$/, '');
  const health = await waitHealth(base);
  const stopServer = async () => {
    if (!server) return;
    server.stopping = true;
    const exited = new Promise((r) => server.child.once('exit', (code, sig) => r(code ?? sig)));
    server.child.kill('SIGTERM');
    return Promise.race([exited, new Promise((r) => setTimeout(() => { server.child.kill('SIGKILL'); r('killed'); }, 5000))]);
  };

  if (a.botsOnly) {
    const cluster = Math.min(n, a.cluster ?? n);
    const run = await runBots(n, url, { cluster, seed: a.seed, height, ramp: Math.min(a.ramp, 3) });
    console.log(`${run.ok}/${n} bots online at ${url} (${cluster} within 60 m of the Quad ${QUAD.x},${QUAD.z}).`);
    console.log(`Browser: ?server=${url}   Stop with Ctrl-C.`);
    const bye = async () => { run.stop(); await new Promise((r) => setTimeout(r, 300)); await stopServer(); process.exit(0); };
    process.on('SIGINT', bye); process.on('SIGTERM', bye);
    setInterval(() => {
      const on = run.bots.filter((b) => b.welcomed && b.closed === null).length;
      if (on < n) console.log(`${on}/${n} bots connected`);
    }, 10000);
    return;
  }

  console.log(`load test: ${n} clients (${a.cluster} around the Quad) for ${a.duration} s against ${url}${server ? ` (child pid ${pid})` : ''}`);
  const sampler = pid ? procSampler(pid) : null;
  const t0 = performance.now();
  const run = await runBots(n, url, { cluster: a.cluster, seed: a.seed, height, ramp: a.ramp });
  const rampS = (performance.now() - t0) / 1000;
  // settle, then measure over the remaining time
  await new Promise((r) => setTimeout(r, 3000));
  const stats0 = health ? await fetch(`${base}/stats?reset=1`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
  const statsOn = !!stats0;
  sampler?.mark();
  const snap0 = run.bots.map((b) => ({ bi: b.bytesIn, bo: b.bytesOut, fi: b.framesIn, fo: b.framesOut, s: b.snaps, se: b.snapEntries }));
  for (const b of run.bots) b.snapSizes = [];
  const w0 = performance.now();
  const windowS = Math.max(5, a.duration - rampS - 3);
  await new Promise((r) => setTimeout(r, windowS * 1000));
  const w = (performance.now() - w0) / 1000;
  const srvStats = statsOn ? await fetch(`${base}/stats`).then((r) => r.json()).catch(() => null) : null;
  const healthEnd = await fetch(`${base}/health`).then((r) => r.json()).catch(() => null);
  const samples = sampler ? sampler.stop() : [];
  const live = run.bots.filter((b) => b.welcomed && b.closed === null);
  const driverCpu = process.cpuUsage();
  run.stop();
  await new Promise((r) => setTimeout(r, 500));
  const exit = await stopServer();

  const per = run.bots.map((b, i) => ({
    inBps: (b.bytesIn - snap0[i].bi) / w, outBps: (b.bytesOut - snap0[i].bo) / w,
    inFps: (b.framesIn - snap0[i].fi) / w, outFps: (b.framesOut - snap0[i].fo) / w,
    snaps: b.snaps - snap0[i].s, entries: b.snapEntries - snap0[i].se, cluster: i < a.cluster,
  }));
  const pick = (f, sel = () => true) => per.filter(sel).map(f);
  const sizes = run.bots.flatMap((b) => b.snapSizes);
  const clusterSizes = run.bots.slice(0, a.cluster).flatMap((b) => b.snapSizes);
  const errs = {};
  for (const b of run.bots) for (const [k, v] of Object.entries(b.errs)) errs[k] = (errs[k] || 0) + v;
  const report = {
    date: new Date().toISOString(), host: { cpus: (await import('node:os')).cpus().length, loadavg: (await import('node:os')).loadavg().map((x) => +x.toFixed(2)), node: process.version },
    config: { clients: n, cluster: a.cluster, durationS: a.duration, measuredS: +w.toFixed(1), rampS: +rampS.toFixed(1), url, stateHz: STATE_HZ },
    ambient: { atStart: stats0?.ambient ?? null, atEnd: srvStats?.ambient ?? null, playersOnlineAtEnd: healthEnd?.players ?? null, stream: healthEnd?.stream ?? null },
    connections: { welcomed: run.ok, liveAtEnd: live.length, closedUnexpectedly: run.bots.filter((b) => b.closedUnexpected).length, closeCodes: countBy(run.bots.filter((b) => b.closedUnexpected).map((b) => b.closed)) },
    server: {
      cpuPct: samples.length ? { avg: +avg(samples.map((s) => s.cpu)).toFixed(1), p95: +pct(samples.map((s) => s.cpu), 0.95).toFixed(1), max: +Math.max(...samples.map((s) => s.cpu)).toFixed(1) } : null,
      rssMB: samples.length ? { avg: +(avg(samples.map((s) => s.rss)) / 1048576).toFixed(1), max: +(Math.max(...samples.map((s) => s.rss)) / 1048576).toFixed(1) } : null,
      tickMs: srvStats?.tickMs ?? null,
      msgsInPerS: srvStats ? Math.round(srvStats.msgsIn / w) : null,
      msgsOutPerS: srvStats ? Math.round(srvStats.msgsOut / w) : null,
      bytesInPerS: srvStats ? Math.round(srvStats.bytesIn / w) : null,
      bytesOutPerS: srvStats ? Math.round(srvStats.bytesOut / w) : null,
      corrections: srvStats?.corrections ?? null, rateDrops: srvStats?.rateDrops ?? null, violations: srvStats?.violations ?? null,
      closes: srvStats?.closes ?? null, exit,
    },
    perClient: {
      inBytesPerS: dist(pick((p) => p.inBps)), outBytesPerS: dist(pick((p) => p.outBps)),
      clusterInBytesPerS: dist(pick((p) => p.inBps, (p) => p.cluster)), spreadInBytesPerS: dist(pick((p) => p.inBps, (p) => !p.cluster)),
      inFramesPerS: +avg(pick((p) => p.inFps)).toFixed(1), outFramesPerS: +avg(pick((p) => p.outFps)).toFixed(1),
      snapshotsPerS: +avg(pick((p) => p.snaps / w)).toFixed(2),
      entriesPerSnapshot: +(sum(pick((p) => p.entries)) / Math.max(1, sum(pick((p) => p.snaps)))).toFixed(1),
    },
    snapshotBytes: { all: dist(sizes), cluster: dist(clusterSizes) },
    clientErrors: errs,
    corrections: sum(run.bots.map((b) => b.yous)),
    levelUpsSeen: sum(run.bots.map((b) => b.lvs || 0)),
    modes: countBy(run.bots.map((b) => b.mode)),
    driverCpuS: +((driverCpu.user + driverCpu.system) / 1e6).toFixed(1),
  };
  if (a.out) writeFileSync(a.out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  console.log('\n' + table(report));
  process.exit(0);
}

function avg(a) { return a.length ? sum(a) / a.length : 0; }
function dist(a) { return a.length ? { avg: Math.round(avg(a)), p50: Math.round(pct(a, 0.5)), p99: Math.round(pct(a, 0.99)), max: Math.round(a.reduce((m, x) => (x > m ? x : m), -Infinity)) } : null; }
function countBy(a) { const o = {}; for (const x of a) o[x] = (o[x] || 0) + 1; return o; }

function table(r) {
  const s = r.server, p = r.perClient, kb = (x) => (x / 1024).toFixed(1);
  const rows = [
    ['clients (welcomed / live at end / closed early)', `${r.config.clients} (${r.connections.welcomed} / ${r.connections.liveAtEnd} / ${r.connections.closedUnexpectedly})`],
    ['ambient players (start / end of window) / online at end', `${r.ambient.atStart ?? 'n/a'} / ${r.ambient.atEnd ?? 'n/a'} / ${r.ambient.playersOnlineAtEnd ?? 'n/a'}${r.ambient.stream ? ' (chat stream on)' : ''}`],
    ['measured window', `${r.config.measuredS} s (after ${r.config.rampS} s ramp + 3 s settle)`],
    ['server CPU % of one core (avg / p95 / max)', s.cpuPct ? `${s.cpuPct.avg} / ${s.cpuPct.p95} / ${s.cpuPct.max}` : 'n/a (no pid)'],
    ['server RSS MB (avg / max)', s.rssMB ? `${s.rssMB.avg} / ${s.rssMB.max}` : 'n/a'],
    ['tick duration ms (p50 / p99 / max)', s.tickMs ? `${s.tickMs.p50} / ${s.tickMs.p99} / ${s.tickMs.max}` : 'n/a'],
    ['server messages/s (in / out)', `${s.msgsInPerS} / ${s.msgsOutPerS}`],
    ['server payload KB/s (in / out)', s.bytesInPerS != null ? `${kb(s.bytesInPerS)} / ${kb(s.bytesOutPerS)}` : 'n/a'],
    ['per client in, bytes/s (avg / p50 / p99)', `${p.inBytesPerS.avg} / ${p.inBytesPerS.p50} / ${p.inBytesPerS.p99}`],
    ['  in, clustered at the Quad (avg / p99)', p.clusterInBytesPerS ? `${p.clusterInBytesPerS.avg} / ${p.clusterInBytesPerS.p99}` : 'n/a'],
    ['  in, spread over campus (avg / p99)', p.spreadInBytesPerS ? `${p.spreadInBytesPerS.avg} / ${p.spreadInBytesPerS.p99}` : 'n/a'],
    ['per client out, bytes/s (avg / p99)', `${p.outBytesPerS.avg} / ${p.outBytesPerS.p99}`],
    ['snapshots per client per s / entries per snapshot', `${p.snapshotsPerS} / ${p.entriesPerSnapshot}`],
    ['snapshot bytes (avg / p50 / p99 / max)', r.snapshotBytes.all ? `${r.snapshotBytes.all.avg} / ${r.snapshotBytes.all.p50} / ${r.snapshotBytes.all.p99} / ${r.snapshotBytes.all.max}` : 'n/a'],
    ['  at the Quad (avg / max)', r.snapshotBytes.cluster ? `${r.snapshotBytes.cluster.avg} / ${r.snapshotBytes.cluster.max}` : 'n/a'],
    ['position corrections / rate drops / violations', `${s.corrections} / ${s.rateDrops} / ${s.violations}`],
    ['errors received by clients', JSON.stringify(r.clientErrors)],
    ['host load average (1/5/15 min) / cpus', `${r.host.loadavg.join(' ')} / ${r.host.cpus}`],
  ];
  const w = Math.max(...rows.map((x) => x[0].length));
  return rows.map(([k, v]) => `${k.padEnd(w)} | ${v}`).join('\n');
}

main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
