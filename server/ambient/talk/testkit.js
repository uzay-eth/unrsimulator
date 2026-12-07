// Test and lint helpers: a small fake ambient simulation with the interface of server/ambient/sim (docs/LAUNCH.md),
// a virtual clock, and a fixture corpus. Not loaded by the server.
import { randomBytes } from 'node:crypto';
import { guestName } from '../../../shared/protocol.js';
import { bodyGender } from '../../../shared/bodies.js';
import { moodAt } from './world.js';

export const FAKE_PLACES = [
  { name: 'The Quad', kind: 'lawn', x: 140, z: 507 }, { name: 'Morrill Hall', kind: 'building', x: 150, z: 540 },
  { name: 'Manzanita Lake', kind: 'water', x: -60, z: 420 }, { name: 'Mathewson-IGT Knowledge Center', kind: 'building', x: 60, z: 120 },
  { name: 'Joe Crowley Student Union', kind: 'building', x: 80, z: 60 }, { name: 'Mackay Stadium', kind: 'stadium', x: 120, z: -500 },
  { name: 'Lawlor Events Center', kind: 'building', x: 260, z: -700 }, { name: 'Fleischmann Planetarium', kind: 'building', x: 10, z: -350 },
  { name: 'Lincoln Hall', kind: 'building', x: 200, z: 470 }, { name: 'Manzanita Hall', kind: 'building', x: -10, z: 470 },
  { name: 'Palmer Engineering', kind: 'building', x: 230, z: 380 }, { name: 'Battle Born Beer', kind: 'building', x: -300, z: 900 },
  { name: 'Ansari Business Building', kind: 'building', x: 100, z: 300 }, { name: 'Argenta Hall', kind: 'building', x: -80, z: 200 },
];

export function virtualClock(start = Date.UTC(2026, 11, 1, 20, 0, 0)) { // 12:00 Reno (PST = UTC-8)
  let t = start;
  const now = () => t;
  now.set = (v) => { t = v; };
  now.advance = (ms) => { t += ms; };
  return now;
}

/**
 * fakeSim({n, now, rand, places}) -> sim with the A1 interface plus helpers: add(fields), remove(bot), shuffle()
 * (random here/dest/mode/activity/positions), emotes/phrases (what the sim was asked to do), fire(event, data).
 */
export function fakeSim({ n = 20, now = Date.now, rand = Math.random, places = FAKE_PLACES, mood } = {}) {
  const bots = new Map(), pids = new Map(), listeners = new Map();
  let nextId = 5000;
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const sim = {
    closed: false, emotes: [], phrases: [],
    *bots() { yield* bots.values(); },
    get: (id) => bots.get(id) || null,
    byPid: (pid) => pids.get(pid) || null,
    isAmbient: (id) => bots.has(typeof id === 'object' && id ? id.id : id),
    on(ev, cb) { const a = listeners.get(ev) || []; a.push(cb); listeners.set(ev, a); return () => a.splice(a.indexOf(cb), 1); },
    fire(ev, data) { for (const cb of listeners.get(ev) || []) cb(data); },
    emote(bot, e) { sim.emotes.push({ id: bot.id, e, t: now() }); return true; },
    phrase(bot, i) { sim.phrases.push({ id: bot.id, i, t: now() }); return true; },
    mood: () => (mood ? mood() : moodAt(now())),
    places: () => places.map((p) => ({ ...p })),
    close() { sim.closed = true; },
    add(fields = {}) {
      const id = nextId++;
      const names = new Set([...bots.values()].map((b) => b.name));
      const g = bodyGender(fields.look) || (rand() < 0.5 ? 'f' : 'm');
      let name; do name = guestName(rand, g); while (names.has(name));
      const bot = { id, pid: randomBytes(9).toString('base64url'), name, level: 1 + Math.floor(rand() * 30), look: {}, mode: 'walk', pos: { x: 0, y: 0, z: 0 },
        activity: 'stand', here: null, dest: null, group: null, onlineSince: now(), lastDiscovery: null, ...fields };
      bots.set(id, bot); pids.set(bot.pid, bot);
      return bot;
    },
    remove(bot) { bots.delete(bot.id); pids.delete(bot.pid); },
    /** move everyone a little: new places, modes, activities (a crude day on campus) */
    shuffle() {
      for (const b of bots.values()) {
        const p = pick(places);
        b.activity = pick(['walk', 'walk', 'run', 'ride', 'stand', 'sit', 'idle']);
        b.mode = b.activity === 'ride' ? pick(['bike', 'horse']) : b.activity === 'run' ? 'run' : 'walk';
        b.here = rand() < 0.6 ? p.name : null;
        b.dest = ['walk', 'run', 'ride'].includes(b.activity) ? pick(places).name : null;
        if (rand() < 0.1) b.lastDiscovery = pick(places).name;
        b.pos = { x: p.x + (rand() - 0.5) * 30, y: 0, z: p.z + (rand() - 0.5) * 30 };
        b.group = rand() < 0.3 ? `g${Math.floor(rand() * 4)}` : null;
      }
    },
  };
  for (let i = 0; i < n; i++) sim.add();
  sim.shuffle();
  return sim;
}

/** A small corpus in the frozen format (enough variety for a few minutes, not for hours). */
export function fixtureCorpus() {
  return {
    version: 1, author: 'fixture',
    fills: { greet: ['hey', 'hi all', 'hello'], thanks: ['thanks', 'ty', 'thank you'] },
    lines: [
      { id: 'f-0001', ch: 'campus', text: '{fill:greet}, anyone at {landmark}?', weight: 1 },
      { id: 'f-0002', ch: 'campus', when: { weather: ['rain'] }, text: 'still {weather} over here, {temp}' },
      { id: 'f-0003', ch: 'campus', when: { weather: ['clear'] }, text: '{weather} and {temp}, nice walk' },
      { id: 'f-0004', ch: 'campus', when: { speaker: { mode: ['bike', 'horse'] } }, text: 'on my {mount} heading to {dest}' },
      { id: 'f-0005', ch: 'any', text: 'just got to {here}' },
      { id: 'f-0006', ch: 'near', text: '{fill:greet} {name}' },
      { id: 'f-0007', ch: 'campus', when: { mood: ['late'] }, text: 'quiet {daypart}, {hour} already' },
      { id: 'f-0008', ch: 'campus', text: 'level {level} now, slowly' },
      { id: 'f-0009', ch: 'campus', text: 'found {discovery} on the map' },
    ],
    exchanges: [
      { id: 'f-x001', ch: 'campus', turns: [
        { who: 'A', text: 'anyone near {place}?' },
        { who: 'B', delay: [4, 10], text: 'walking past it now' },
        { who: 'A', delay: [3, 8], text: '{fill:thanks} {name}' }] },
      { id: 'f-x002', ch: 'near', turns: [
        { who: 'A', text: '{fill:greet}' },
        { who: 'B', delay: [3, 6], text: 'oh hey {name}' }] },
    ],
  };
}

/** A generated corpus big enough for hours of virtual time (n lines, all clean, distinct texts). */
export function bigCorpus(n = 600) {
  const words = ['bench', 'path', 'fountain', 'tree', 'map', 'shortcut', 'view', 'corner', 'hill', 'lawn', 'sign', 'stairs', 'trail', 'door', 'bridge'];
  const verbs = ['found a', 'love this', 'nice', 'checking the', 'taking the', 'resting by the', 'looking for the', 'passing the'];
  const lines = [];
  for (let i = 0; i < n; i++) {
    const w = words[i % words.length], v = verbs[Math.floor(i / words.length) % verbs.length], k = Math.floor(i / (words.length * verbs.length));
    lines.push({ id: `g-${i}`, ch: i % 5 === 0 ? 'near' : i % 7 === 0 ? 'any' : 'campus', text: `${v} ${w}${k ? ` number ${k + 1}` : ''}${i % 3 === 0 ? ' near {landmark}' : ''}` });
  }
  const exchanges = [];
  for (let i = 0; i < n / 6; i++) {
    exchanges.push({ id: `gx-${i}`, ch: i % 4 === 0 ? 'near' : 'campus', turns: [
      { who: 'A', text: `who wants to see ${words[i % words.length]} ${i}?` },
      { who: 'B', delay: [3, 15], text: `me, ${words[(i + 3) % words.length]} first ${i}` },
      { who: 'A', delay: [3, 9], text: `ok {name}, see you ${i}` }] });
  }
  return { version: 1, author: 'generated', fills: {}, lines, exchanges };
}
