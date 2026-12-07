// node --test "server/**/*.test.js"  (A2: chat that moves: corpus check, truth, pacing, repeats, reactions)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileCorpus, validateCorpus, loadCorpus, MAX_LEN } from './corpus.js';
import { createTalk, seededRand, REACT_PLAYER_GAP_MS, BOT_GAP_MS } from './index.js';
import { createWeather, parseOpenMeteo, weatherKinds, renoHour, moodAt, hourIn } from './world.js';
import { checkVoice, errorsOf, placeSafe, spokenPlace } from './voice.js';
import { render, renderedSafe } from './render.js';
import { fakeSim, virtualClock, fixtureCorpus, bigCorpus } from './testkit.js';
import { simulate } from './simulate.js';
import { PHRASES } from '../../../shared/protocol.js';

const compile = (...objs) => compileCorpus(objs.map((o, i) => [`f${i}.json`, o]));
const line = (id, text, extra = {}) => ({ id, ch: 'campus', text, ...extra });
const one = (l, fills = {}) => validateCorpus({ version: 1, author: 't', fills, lines: [l] }, 't.json');

test('corpus check: schema, slots, truth constraints, length after fill', () => {
  assert.equal(one(line('ok-1', '{fill:g} near {here}'), { g: ['hey'] }).errors.length, 0);
  const cases = [
    [line('e1', 'hello {nowhere}'), /unknown slot/],
    [line('e2', '{fill:missing} hi'), /unknown fill/],
    [line('e3', 'it is {weather} out'), /need a `when.weather`/],
    [line('e4', 'nice {temp} today', { when: { weather: ['clear'] } }), null],
    [line('e5', 'on my {mount}'), /\{mount\} needs when.speaker.mode/],
    [line('e6', 'on my {mount}', { when: { speaker: { mode: ['walk'] } } }), /\{mount\} needs when.speaker.mode/],
    [line('e7', 'on my {mount}', { when: { speaker: { mode: ['bike', 'horse'] } } }), null],
    [line('e8', 'x'.repeat(MAX_LEN + 1)), /longer than 120/],
    [line('e9', `${'y'.repeat(100)} {place}`), /can reach/],
    [line('e10', 'hi', { ch: 'party' }), /ch must be/],
    [line('e11', 'hi', { when: { mood: ['brunch'] } }), /when.mood/],
    [line('e12', 'hi', { when: { hours: [25, 3] } }), /when.hours/],
    [line('e13', 'hi', { when: { weather: ['sunny'] } }), /when.weather/],
    [line('e14', 'the rain will not stop'), /talks about the weather/],
    [line('e15', 'the rain will not stop', { when: { weather: ['rain'] } }), null],
    [line('e16', 'hi {here'), /stray brace/],
  ];
  for (const [l, re] of cases) {
    const r = one(l);
    if (re === null) assert.equal(r.errors.length, 0, `${l.id}: ${JSON.stringify(r.errors)}`);
    else assert.ok(r.errors.some((e) => re.test(e.msg)), `${l.id}: expected ${re}, got ${JSON.stringify(r.errors)}`);
  }
  // exchanges: A first, B present, {mount} only for A
  const ex = (turns) => validateCorpus({ version: 1, author: 't', exchanges: [{ id: 'x1', ch: 'campus', turns }] }, 't.json');
  assert.ok(ex([{ who: 'B', text: 'a' }, { who: 'A', text: 'b' }]).errors.some((e) => /first turn is A/.test(e.msg)));
  assert.ok(ex([{ who: 'A', text: 'a' }, { who: 'A', text: 'b' }]).errors.some((e) => /at least A and B/.test(e.msg)));
  assert.ok(ex([{ who: 'A', text: 'a' }, { who: 'B', text: 'my {mount}' }]).errors.some((e) => /only in turns spoken by A/.test(e.msg)));
  assert.equal(ex([{ who: 'A', text: 'a' }, { who: 'B', delay: [4, 9], text: 'b' }]).errors.length, 0);
  assert.ok(ex([{ who: 'A', text: 'a' }, { who: 'B', delay: [1, 30], text: 'b' }]).warnings.some((e) => /clamped/.test(e.msg)));
  // ids unique across files
  const c = compile({ version: 1, author: 'a', lines: [line('same', 'one')] }, { version: 1, author: 'b', lines: [line('same', 'two')] });
  assert.ok(c.errors.some((e) => /duplicate id/.test(e.msg)));
});

test('voice: banned topics, identity claims, real people refused; our own place and banner names pass', () => {
  const bad = ['are you a bot?', "i'm human btw", 'who won the election', 'pray for me', 'cute date night', 'grab a beer later',
    'so drunk', 'what a stupid idea', 'i feel sick', 'got an A on the final', 'CS 135 is hard', 'parking is $5', 'meet at 7pm',
    'colin kaepernick was here', 'brian sandoval walked by', 'see www.example.com', 'kill yourself'];
  for (const s of bad) assert.ok(errorsOf(checkVoice(s)).length > 0, `should refuse: ${s}`);
  const good = ['meet me at Morrill Hall', 'Lawlor Events Center looks big', 'my banner is College of Liberal Arts', 'go Liberal Arts',
    'hey all, nice walk', 'anyone near the Quad?', 'Mackay Stadium from here', 'the Sage class reads the stars'];
  for (const s of good) assert.deepEqual(errorsOf(checkVoice(s)), [], `should pass: ${s}`);
  assert.ok(errorsOf(checkVoice('morrill was a person')).length > 0, 'a surname on its own is still refused');
  // world place names: businesses, churches, clinics are never spoken
  for (const n of ['Battle Born Beer', 'Our Mother of Sorrows Catholic Cemetery', "Archie's Giant Hamburgers", 'Biomat USA Plasma Center']) assert.equal(placeSafe(n), false, n);
  for (const n of ['Morrill Hall', 'Argenta Hall', 'Church Fine Arts', 'The Quad']) assert.equal(placeSafe(n), true, n);
});

test('fills resolve within their own file first; a key defined in two other files is an error', () => {
  const a = { version: 1, author: 'a', fills: { greet: ['hey a'] }, lines: [line('a1', '{fill:greet} one')] };
  const b = { version: 1, author: 'b', fills: { greet: ['hey b'] }, lines: [line('b1', '{fill:greet} two')] };
  const c = compile(a, b);
  assert.equal(c.errors.length, 0, JSON.stringify(c.errors));
  const ctx = (id) => ({ bot: { id: 1, name: 'Calm Fox 12' }, world: { places: [], bots: [], hour: 12 }, fills: c.fills, rand: () => 0, placeOk: () => true, ...{ id } });
  assert.equal(render(c.lines.find((l) => l.id === 'a1').parts, ctx()), 'hey a one');
  assert.equal(render(c.lines.find((l) => l.id === 'b1').parts, ctx()), 'hey b two');
  const d = { version: 1, author: 'd', lines: [line('d1', '{fill:greet} three')] };
  assert.ok(compile(a, b, d).errors.some((e) => e.id === 'd1' && /several other files/.test(e.msg)));
  const e = compile(a, d);
  assert.equal(e.errors.length, 0);
  assert.ok(e.warnings.some((w) => w.id === 'd1' && /from f0.json/.test(w.msg)));
});

test('world: Reno clock, hours wrap, Open-Meteo parsing and weather kinds', () => {
  assert.equal(renoHour(Date.UTC(2026, 11, 1, 20, 0)), 12);
  assert.equal(renoHour(Date.UTC(2026, 6, 1, 20, 0)), 13, 'daylight saving time in summer');
  assert.equal(moodAt(Date.UTC(2026, 11, 2, 7, 0)), 'late');
  assert.ok(hourIn(23, [21, 3]) && hourIn(2, [21, 3]) && !hourIn(12, [21, 3]) && hourIn(12, [9, 17]));
  const r = parseOpenMeteo({ current: { temperature_2m: 1.4, weather_code: 63, cloud_cover: 95, wind_speed_10m: 22.1, wind_gusts_10m: 45 } });
  assert.deepEqual(r, { code: 63, tempC: 1.4, windKmh: 22.1, cloud: 0.95, gustKmh: 45 });
  assert.deepEqual(weatherKinds(r).sort(), ['cold', 'rain', 'windy']);
  assert.equal(parseOpenMeteo({ current: { temperature_2m: 'x', weather_code: 1 } }), null);
  assert.equal(parseOpenMeteo({}), null);
});

test('truth: no rain line while the sky is clear; no weather line without a reading; slots only from the world', () => {
  const corpus = compile(fixtureCorpus());
  assert.equal(corpus.errors.length, 0, JSON.stringify(corpus.errors));
  const run = (reading) => {
    const now = virtualClock();
    const sim = fakeSim({ n: 25, now, rand: seededRand(3) });
    const weather = createWeather({ now, fetch: async () => { throw new Error('offline'); } });
    if (reading) weather.set(reading);
    const said = [];
    const talk = createTalk({ sim, corpus, weather, now, rand: seededRand(5), realConns: () => [], listen: false,
      deliver: (bot, ch, text, info) => { said.push({ bot: { ...bot }, ch, text, tpl: info.tpl }); return 1; } });
    for (let t = now(); t < now() + 0; t++);
    const t0 = now();
    for (let t = t0; t < t0 + 3 * 3600_000; t += 500) { now.set(t); if ((t - t0) % 60_000 === 0) sim.shuffle(); talk.tick(t); }
    return said;
  };
  const clear = run({ code: 0, tempC: 12 });
  assert.ok(clear.some((s) => s.tpl === 'f-0003'), 'the clear-sky line is used while clear');
  assert.ok(!clear.some((s) => s.tpl === 'f-0002'), 'never the rain line while clear');
  assert.ok(clear.filter((s) => s.tpl === 'f-0003').every((s) => /clear skies and 54°F/.test(s.text)));
  const rain = run({ code: 61, tempC: 5 });
  assert.ok(rain.some((s) => s.tpl === 'f-0002') && !rain.some((s) => s.tpl === 'f-0003'));
  const none = run(null);
  assert.ok(!none.some((s) => s.tpl === 'f-0002' || s.tpl === 'f-0003'), 'no reading -> no weather lines');
  for (const s of [...clear, ...rain, ...none]) {
    if (s.tpl === 'f-0004') { assert.ok(['bike', 'horse'].includes(s.bot.mode)); assert.ok(s.text.includes(s.bot.mode) && s.text.toLowerCase().includes(spokenPlace(s.bot.dest).toLowerCase())); }
    if (s.tpl === 'f-0005') assert.ok(s.bot.here && s.text.toLowerCase().endsWith(spokenPlace(s.bot.here).toLowerCase()));
    if (s.tpl === 'f-0008') assert.equal(s.text, `level ${s.bot.level} now, slowly`);
    if (s.tpl === 'f-0009') assert.ok(s.bot.lastDiscovery && s.text.toLowerCase().includes(spokenPlace(s.bot.lastDiscovery).toLowerCase()));
    assert.ok(!/Battle Born Beer/.test(s.text), 'unsafe world place names never spoken');
    assert.ok(s.text.length <= MAX_LEN);
  }
});

test('no repeats in a simulated 3 h (text 6 h, template 75 min); pace follows the campus day', () => {
  const corpus = compile(bigCorpus(900));
  assert.equal(corpus.errors.length, 0, JSON.stringify(corpus.errors.slice(0, 3)));
  const day = simulate({ corpus, hours: 3, start: Date.UTC(2026, 11, 1, 18, 0, 0), seed: 11 }); // Reno 10:00-13:00
  assert.equal(day.report.textRepeats, 0, day.report.examples.join('; '));
  assert.equal(day.report.templateRepeats, 0, day.report.examples.join('; '));
  assert.ok(day.report.campusPerMin.mean >= 3 && day.report.campusPerMin.mean <= 6.5, `day pace ${day.report.campusPerMin.mean}`);
  assert.ok(day.report.campusPerMin.silentMinutes <= 10, 'never stops for long by day');
  const night = simulate({ corpus, hours: 2, start: Date.UTC(2026, 11, 2, 7, 0, 0), seed: 12 }); // Reno 23:00-01:00
  assert.equal(night.report.textRepeats + night.report.templateRepeats, 0);
  assert.ok(night.report.campusPerMin.mean >= 0.8 && night.report.campusPerMin.mean <= 2.2, `night pace ${night.report.campusPerMin.mean}`);
  assert.ok(day.report.longestCampusSilenceS <= 180 && night.report.longestCampusSilenceS <= 180, `longest silence ${day.report.longestCampusSilenceS} / ${night.report.longestCampusSilenceS} s`);
  // one ambient player never speaks two campus lines within BOT_GAP_MS (exchange turns aside)
  const last = new Map();
  for (const e of day.emitted.filter((x) => x.ch === 'campus' && !x.tpl.startsWith('gx-'))) {
    if (last.has(e.bot)) assert.ok(e.t - last.get(e.bot) >= BOT_GAP_MS - 1, `${e.bot} spoke twice within ${e.t - last.get(e.bot)} ms`);
    last.set(e.bot, e.t);
  }
});

test('exchanges hang together: same speakers, answers 3-15 s apart, {name} is the other speaker', () => {
  const corpus = compile({ version: 1, author: 't', exchanges: [
    { id: 'x1', ch: 'campus', turns: [{ who: 'A', text: 'who is around?' }, { who: 'B', delay: [3, 15], text: 'me, {name}' }, { who: 'A', delay: [3, 15], text: 'great, {name}' }] }] });
  const now = virtualClock();
  const sim = fakeSim({ n: 6, now, rand: seededRand(2) });
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(9), realConns: () => [], listen: false, deliver: (bot, ch, text) => { said.push({ t: now(), bot, text }); return 1; } });
  for (let t = now(), end = t + 60_000; t < end; t += 250) { now.set(t); talk.tick(t); }
  assert.equal(said.length, 3, JSON.stringify(said.map((s) => s.text)));
  const [a, b, c] = said;
  assert.equal(a.bot, c.bot); assert.notEqual(a.bot, b.bot);
  for (const [x, y] of [[a, b], [b, c]]) assert.ok(y.t - x.t >= 3000 && y.t - x.t <= 15_250, `gap ${y.t - x.t}`);
  assert.equal(b.text, `me, ${a.bot.name.replace(/ \d+$/, '')}`);
  assert.equal(c.text, `great, ${b.bot.name.replace(/ \d+$/, '')}`);
});

test('an exchange stops when a speaker leaves mid-way', () => {
  const corpus = compile({ version: 1, author: 't', exchanges: [
    { id: 'x1', ch: 'campus', turns: [{ who: 'A', text: 'anyone?' }, { who: 'B', delay: [5, 5], text: 'yes' }, { who: 'A', delay: [5, 5], text: 'ok' }] }] });
  const now = virtualClock();
  const sim = fakeSim({ n: 2, now });
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(1), realConns: () => [], listen: false, deliver: (bot, ch, text) => { said.push({ bot, text }); return 1; } });
  let t = now();
  while (!said.length) { t += 250; now.set(t); talk.tick(t); }
  const b = [...sim.bots()].find((x) => x !== said[0].bot);
  sim.remove(b);
  for (const end = t + 30_000; t < end; t += 250) { now.set(t); talk.tick(t); }
  assert.deepEqual(said.map((s) => s.text), ['anyone?']);
  assert.equal(talk.stats.aborted, 1);
});

test('Nearby lines: only when a real player is within the radius, from a bot that is near them', () => {
  const corpus = compile({ version: 1, author: 't', lines: Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, ch: 'near', text: `near line ${i}` })) });
  const now = virtualClock();
  const sim = fakeSim({ n: 0, now });
  const near = sim.add({ pos: { x: 10, y: 0, z: 10 } });
  sim.add({ pos: { x: 500, y: 0, z: 500 } });
  const player = { id: 1, pos: { x: 0, y: 0, z: 0 }, ready: true };
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(4), realConns: () => [player], listen: false, deliver: (bot, ch) => { said.push({ bot, ch }); return 1; } });
  for (let t = now(), end = t + 20 * 60_000; t < end; t += 250) { now.set(t); talk.tick(t); }
  assert.ok(said.length >= 5 && said.length <= 25, `near lines in 20 min: ${said.length}`);
  assert.ok(said.every((s) => s.bot === near && s.ch === 'near'));
  player.pos = { x: -900, y: 0, z: -900 }; // nobody near
  const before = said.length;
  for (let t = now(), end = t + 20 * 60_000; t < end; t += 250) { now.set(t); talk.tick(t); }
  assert.equal(said.length, before);
});

test('reactions: a wave or phrase within 12 m is sometimes answered in kind after 1.5-6 s, at most once per player per minute', () => {
  const now = virtualClock();
  const sim = fakeSim({ n: 0, now });
  const bot = sim.add({ pos: { x: 3, y: 0, z: 0 } });
  const far = sim.add({ pos: { x: 40, y: 0, z: 0 } });
  // stream on (a switched-off stream answers nothing, Neon L4); an empty corpus: only answers in kind
  const talk = createTalk({ sim, corpus: compile({ version: 1, author: 't' }), now, rand: () => 0.01, realConns: () => [], enabled: () => true });
  const player = { id: 1, pos: { x: 0, y: 0, z: 0 } };
  const t0 = now();
  sim.fire('nearEmote', { bot, conn: player, e: 'wave' });
  assert.equal(sim.emotes.length + sim.phrases.length, 0, 'not at once');
  for (let t = t0; t <= t0 + 1400; t += 100) { now.set(t); talk.tick(t); }
  assert.equal(sim.emotes.length + sim.phrases.length, 0, 'not before 1.5 s');
  for (let t = t0; t <= t0 + 6100; t += 100) { now.set(t); talk.tick(t); }
  const ans = [...sim.emotes, ...sim.phrases];
  assert.equal(ans.length, 1);
  assert.ok(ans[0].t - t0 >= 1500 && ans[0].t - t0 <= 6100);
  assert.ok((sim.emotes[0]?.e === 'wave') || (sim.phrases[0]?.i === PHRASES.indexOf('Hi!')), 'answered in kind');
  // the same player again within a minute: no answer
  now.set(t0 + 20_000);
  sim.fire('nearPhrase', { bot, conn: player, i: PHRASES.indexOf('Go Nevada!') });
  for (let t = now(); t <= t0 + 40_000; t += 100) { now.set(t); talk.tick(t); }
  assert.equal(sim.emotes.length + sim.phrases.length, 1);
  // after a minute: answered (Go Nevada! -> Go Nevada! or cheer)
  now.set(t0 + 61_000);
  sim.fire('nearPhrase', { bot, conn: player, i: PHRASES.indexOf('Go Nevada!') });
  for (let t = now(); t <= t0 + 70_000; t += 100) { now.set(t); talk.tick(t); }
  assert.equal(sim.emotes.length + sim.phrases.length, 2);
  const last = sim.phrases.at(-1)?.t > (sim.emotes.at(-1)?.t ?? 0) ? `ph:${sim.phrases.at(-1).i}` : `em:${sim.emotes.at(-1).e}`;
  assert.ok([`ph:${PHRASES.indexOf('Go Nevada!')}`, 'em:cheer'].includes(last), last);
  // too far away (the sim raises events within 12 m; a stale one from farther is ignored), or another bot as sender
  now.set(t0 + 200_000);
  assert.equal(talk.onNearEmote({ bot: far, conn: { id: 2, pos: { x: 0, y: 0, z: 0 } }, e: 'wave' }), false);
  assert.equal(talk.onNearEmote({ bot, conn: far, e: 'wave' }), false, 'ambient players do not answer each other here');
  assert.ok(REACT_PLAYER_GAP_MS === 60_000);
  talk.close();
});

test('the real corpus (when present) loads without errors that would silence it', () => {
  const c = loadCorpus();
  if (!c.files.length) return;
  assert.ok(c.lines.length + c.exchanges.length > 200, 'corpus loaded');
  // errors drop single entries only; the lint (server/ambient/talk/lint.mjs) is the gate for the writers
  assert.ok(c.errors.length < (c.lines.length + c.exchanges.length) * 0.02, `${c.errors.length} corpus errors`);
});

// ---- truth tags (live review 2026-12-01): replies, goodbyes, groups, emotes, world names ----
const runFor = (talk, now, ms, step = 250, each) => { for (let t = now(), end = t + ms; t < end; t += step) { now.set(t); each?.(t); talk.tick(t); } };

test('reply lines only answer a real player\'s emote within reach; never at random', () => {
  const corpus = compile({ version: 1, author: 't',
    lines: [
      { id: 'r1', ch: 'near', when: { reply: ['dance'] }, text: 'nice dance' },
      { id: 'r2', ch: 'near', when: { reply: ['hi'] }, text: 'doing ok, thanks for asking' },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, ch: 'near', text: `plain near line ${i}` })),
      ...Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, ch: 'campus', text: `plain campus line ${i}` })),
    ] });
  assert.equal(corpus.errors.length, 0, JSON.stringify(corpus.errors));
  const now = virtualClock();
  const sim = fakeSim({ n: 0, now });
  const bot = sim.add({ pos: { x: 2, y: 0, z: 0 } });
  sim.add({ pos: { x: 4, y: 0, z: 0 } });
  const player = { id: 1, pos: { x: 0, y: 0, z: 0 }, ready: true };
  const said = [];
  let r = 0.9; // high: no reactions, no reply lines
  const talk = createTalk({ sim, corpus, now, rand: () => { r = (r * 9301 + 49297) % 233280 / 233280; return r; }, realConns: () => [player],
    deliver: (b, ch, text, info) => { said.push({ t: now(), b, ch, text, tpl: info.tpl }); return 1; } });
  runFor(talk, now, 40 * 60_000);
  assert.ok(said.length > 20, 'the stream runs');
  assert.ok(!said.some((s) => s.tpl === 'r1' || s.tpl === 'r2'), 'reply lines never come at random');
  // now a real player dances next to the bot; force the reaction and the written answer
  const t0 = now() + 1000; now.set(t0);
  const talk2 = createTalk({ sim, corpus, now, rand: () => 0.01, realConns: () => [player], enabled: () => true, listen: false,
    deliver: (b, ch, text, info) => { said.push({ t: now(), b, ch, text, tpl: info.tpl }); return 1; } });
  assert.equal(talk2.onNearEmote({ bot, conn: player, e: 'dance' }), true);
  runFor(talk2, now, 6500, 100);
  const ans = said.filter((s) => s.tpl === 'r1');
  assert.equal(ans.length, 1);
  assert.equal(ans[0].ch, 'near'); assert.equal(ans[0].b, bot);
  assert.ok(ans[0].t - t0 >= 1500 && ans[0].t - t0 <= 6100, `after ${ans[0].t - t0} ms`);
  talk.close(); talk2.close();
});

test('goodbye lines only from an ambient player that announced its departure, before it goes', () => {
  const corpus = compile({ version: 1, author: 't',
    fills: { bye: ['bye all', 'see ya', 'later all'] },
    lines: [
      { id: 'l1', ch: 'campus', when: { leaving: true }, text: '{fill:bye}, heading out' },
      ...Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, ch: 'campus', text: `plain campus line ${i}` })),
    ] });
  assert.equal(corpus.errors.length, 0, JSON.stringify(corpus.errors));
  // untagged goodbye is refused by the check
  assert.ok(one(line('x', 'bye all, heading out')).errors.some((e) => /needs when.leaving/.test(e.msg)));
  const now = virtualClock();
  const sim = fakeSim({ n: 8, now, rand: seededRand(8) });
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(21), realConns: () => [],
    deliver: (b, ch, text, info) => { said.push({ t: now(), b, text, tpl: info.tpl }); return 1; } });
  runFor(talk, now, 30 * 60_000);
  assert.ok(!said.some((s) => s.tpl === 'l1'), 'no goodbye without a departure');
  // departures announced 30 s ahead: about half say goodbye, always before `at`, always the leaving bot
  let byes = 0;
  for (let i = 0; i < 20; i++) {
    const bot = [...sim.bots()][0];
    const at = now() + 30_000;
    sim.fire('leaving', { bot, at });
    const before = said.length;
    runFor(talk, now, 29_000);
    const mine = said.slice(before).filter((s) => s.tpl === 'l1');
    for (const s of mine) { assert.equal(s.b, bot); assert.ok(s.t < at); byes++; }
    sim.remove(bot); sim.add(); now.set(now() + 60 * 60_000 / 20);
  }
  assert.ok(byes >= 1, `goodbyes said: ${byes}`);
  talk.close();
});

test('group lines need a speaker in a group; emote lines come with the emote; "The Quad" reads "the Quad" mid-line', () => {
  const corpus = compile({ version: 1, author: 't', lines: [
    { id: 'g1', ch: 'campus', when: { speaker: { group: true } }, text: 'we are a small group near {here}, come over' },
    { id: 'e1', ch: 'campus', emote: 'wave', text: 'waving at everyone near {here}' },
  ] });
  assert.equal(corpus.errors.length, 0, JSON.stringify(corpus.errors));
  assert.ok(one(line('x', 'we are a small group near {here}')).errors.some((e) => /when.speaker.group/.test(e.msg)));
  assert.ok(one(line('y', 'waving at everyone near {here}')).errors.some((e) => /add "emote"/.test(e.msg)));
  const now = virtualClock();
  const sim = fakeSim({ n: 0, now });
  const loner = sim.add({ here: 'The Quad', group: null });
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(5), realConns: () => [], listen: false,
    deliver: (b, ch, text, info) => { said.push({ b, text, tpl: info.tpl }); return 1; } });
  runFor(talk, now, 5 * 60_000);
  assert.ok(!said.some((s) => s.tpl === 'g1'), 'not from a player alone');
  const e = said.find((s) => s.tpl === 'e1');
  assert.equal(e.text, 'waving at everyone near the Quad');
  assert.ok(sim.emotes.some((x) => x.id === loner.id && x.e === 'wave'), 'the line comes with the wave');
  loner.group = 'g7';
  now.set(now() + 80 * 60_000);
  runFor(talk, now, 5 * 60_000);
  assert.ok(said.some((s) => s.tpl === 'g1' && s.text === 'we are a small group near the Quad, come over'));
  talk.close();
});

test('world names: Greek-letter houses, bars and cantinas never reach a line, whatever the sim offers', () => {
  const corpus = compile({ version: 1, author: 't', lines: Array.from({ length: 20 }, (_, i) => ({ id: `w${i}`, ch: 'campus', text: `follow me to {place} ${i}` })) });
  const now = virtualClock();
  const bad = ['ΔΓ Nevada House', "El Jefe's Cantina", 'Sigma Nu Fraternity', 'Corner Bar', 'Great Basin Brewing', 'Kappa Sorority House', 'Pub & Grill'];
  const sim = fakeSim({ n: 5, now, places: [...bad.map((name, i) => ({ name, kind: 'poi', x: i, z: i })), { name: 'Argenta Hall', kind: 'building', x: 0, z: 0 }] });
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(2), realConns: () => [], listen: false, deliver: (b, ch, text) => { said.push(text); return 1; } });
  runFor(talk, now, 30 * 60_000);
  assert.ok(said.length > 5);
  for (const s of said) assert.match(s, /^follow me to Argenta Hall \d+$/);
  for (const n of bad) assert.equal(placeSafe(n), false, n);
  // the last guard on the rendered line itself
  const sim2 = fakeSim({ n: 3, now });
  for (const b of sim2.bots()) { b.here = 'ΔΓ Nevada House'; }
  const c2 = compile({ version: 1, author: 't', lines: [{ id: 'h1', ch: 'campus', text: 'hanging out at {here}' }] });
  const said2 = [];
  const t2 = createTalk({ sim: sim2, corpus: c2, now, rand: seededRand(3), realConns: () => [], listen: false, deliver: (b, ch, text) => { said2.push(text); return 1; } });
  runFor(t2, now, 5 * 60_000);
  assert.deepEqual(said2, []);
});

test('chat place lists: excluded names never spoken, display names used ("John Mackay" -> "the Mackay statue")', () => {
  const corpus = compile({ version: 1, author: 't', lines: [
    ...Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, ch: 'campus', text: `meet me at {place} ${i}` })),
    ...Array.from({ length: 30 }, (_, i) => ({ id: `h${i}`, ch: 'campus', text: `{here} is nice ${i}` })),
  ] });
  const now = virtualClock();
  const names = ['John Mackay', 'Harry Reid Engineering Laboratory', 'William J. Raggio Building', 'Paul Laxalt Mineral Engineering', 'Robert Cashell Fieldhouse',
    'Rememberance #3', 'Wind Art', 'Punjab VIII', 'Steel Through Concrete', 'Argenta Hall'];
  const sim = fakeSim({ n: 12, now, rand: seededRand(4), places: names.map((name, i) => ({ name, kind: 'building', x: i, z: i })) });
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(6), realConns: () => [], listen: false, deliver: (b, ch, text) => { said.push(text); return 1; } });
  for (let t = now(), end = t + 60 * 60_000; t < end; t += 250) { now.set(t); if ((t / 250) % 240 === 0) for (const b of sim.bots()) b.here = names[Math.floor(Math.random() * names.length)]; talk.tick(t); }
  assert.ok(said.length > 30);
  for (const s of said) assert.ok(!/Reid|Raggio|Laxalt|Cashell|Rememberance|Wind Art|Punjab|Steel Through|John Mackay/.test(s), s);
  assert.ok(said.some((s) => /^meet me at (the Mackay statue|Argenta Hall) \d+$/.test(s)));
  assert.ok(said.some((s) => s.startsWith('meet me at the Mackay statue')), 'display name mid-line');
  assert.ok(said.filter((s) => /is nice/.test(s)).every((s) => /^(The Mackay statue|Argenta Hall) is nice \d+$/.test(s)), 'capitalised at the start');
  assert.ok(errorsOf(checkVoice('finally found John Mackay')).length > 0, 'the person stays refused in written text');
  assert.ok(errorsOf(checkVoice('harry reid was here')).length > 0);
});

test('an ambient player that announced its departure says nothing else (no exchange turn after its goodbye)', () => {
  const corpus = compile({ version: 1, author: 't', lines: Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, ch: 'campus', text: `campus line ${i}` })),
    exchanges: Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, ch: 'campus', turns: [{ who: 'A', text: `question ${i}?` }, { who: 'B', delay: [3, 6], text: `answer ${i}` }] })) });
  const now = virtualClock();
  const sim = fakeSim({ n: 8, now, rand: seededRand(3) });
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(4), realConns: () => [], deliver: (b, ch, text) => { said.push({ t: now(), b, text }); return 1; } });
  const leaver = [...sim.bots()][0];
  const at = now() + 60_000;
  sim.fire('leaving', { bot: leaver, at });
  for (let t = now(); t < at; t += 250) { now.set(t); talk.tick(t); }
  assert.ok(said.length >= 3, `lines: ${said.length}`);
  assert.ok(!said.some((s) => s.b === leaver), 'the leaving player starts or answers nothing');
  talk.close();
});

test('when.speaker.level: level-up talk only from a speaker at or above the minimum; storm reads "a storm"', () => {
  assert.ok(one(line('l1', 'just hit level {level}!')).errors.some((e) => /when.speaker.level/.test(e.msg)));
  assert.ok(one(line('l2', 'just hit level {level}!', { when: { speaker: { level: [1, 60] } } })).errors.some((e) => /min >= 2/.test(e.msg)));
  assert.equal(one(line('l3', 'just hit level {level}!', { when: { speaker: { level: [2, 60] } } })).errors.length, 0);
  assert.ok(one(line('l4', '{fill:x}', { when: {} }), { x: ['dinged again', 'new level, nice'] }).errors.some((e) => /levelling up/.test(e.msg)), 'through a fill too');
  assert.ok(one(line('l5', 'hi', { when: { speaker: { level: [5, 2] } } })).errors.some((e) => /when.speaker.level/.test(e.msg)));
  const corpus = compile({ version: 1, author: 't', lines: [{ id: 'lv', ch: 'campus', when: { speaker: { level: [2, 60] } }, text: 'just hit level {level}!' }] });
  const now = virtualClock();
  const sim = fakeSim({ n: 0, now });
  const newbie = sim.add({ level: 1 });
  const said = [];
  const talk = createTalk({ sim, corpus, now, rand: seededRand(1), realConns: () => [], listen: false, deliver: (b, ch, text) => { said.push({ b, text }); return 1; } });
  runFor(talk, now, 5 * 60_000);
  assert.deepEqual(said, [], 'a level-1 speaker never says it');
  newbie.level = 7;
  runFor(talk, now, 60_000);
  assert.deepEqual(said.map((s) => s.text), ['just hit level 7!']);
  // weather words
  const w = createWeather({ now });
  w.set({ code: 95, tempC: 20 });
  const c2 = compile({ version: 1, author: 't', lines: [{ id: 's1', ch: 'campus', when: { weather: ['storm'] }, text: 'careful, {weather} over campus' }] });
  const said2 = [];
  const t2 = createTalk({ sim, corpus: c2, weather: w, now, rand: seededRand(1), realConns: () => [], listen: false, deliver: (b, ch, text) => { said2.push(text); return 1; } });
  runFor(t2, now, 60_000);
  assert.deepEqual(said2, ['careful, a storm over campus']);
});

test('weather fetch: no redirects, answers above 64 KiB refused (launch review, Grok)', async () => {
  const { readJsonCapped, WEATHER_MAX_BYTES } = await import('./world.js');
  const mk = (s, headers = {}) => new Response(s, { headers });
  assert.deepEqual(await readJsonCapped(mk('{"a":1}'), WEATHER_MAX_BYTES), { a: 1 });
  await assert.rejects(readJsonCapped(mk('x'.repeat(10), { 'content-length': String(WEATHER_MAX_BYTES + 1) }), WEATHER_MAX_BYTES), /too large/);
  await assert.rejects(readJsonCapped(mk(JSON.stringify({ pad: 'x'.repeat(WEATHER_MAX_BYTES) })), WEATHER_MAX_BYTES), /too large/);
  const src = (await import('node:fs')).readFileSync(new URL('./world.js', import.meta.url), 'utf8');
  assert.match(src, /redirect: 'error'/);
});

test('the real corpus says nothing about riding a bike or a horse (they are gone; the broom is the only ride)', () => {
  const res = loadCorpus();
  assert.equal(res.errors.length, 0, JSON.stringify(res.errors.slice(0, 3)));
  const texts = [];
  for (const l of res.lines) texts.push(l.text);
  for (const e of res.exchanges) for (const t of e.turns || []) texts.push(t.text);
  assert.ok(texts.length > 800, `a corpus is still there (${texts.length} texts)`);
  const RIDE = /\{mount\}|\b(bikes?|biking|horses?|mounts?|canter\w*|gallop\w*|saddle\w*|cyclists?|riders?)\b/i;
  const bad = texts.filter((t) => RIDE.test(t));
  assert.deepEqual(bad, [], `lines that still talk about a bike or a horse: ${bad.slice(0, 5).join(' | ')}`);
});

test('PEOPLE 2 (brooms): queued Nearby written replies, exchanges, and emote reactions are suppressed if the bot mounts a broom before delivery', () => {
  // Part A: Queued written reply exchange — botA mounts broom before delay expires -> neither botA nor grounded partner botB speaks
  {
    const corpus = compile({
      version: 1,
      author: 't',
      exchanges: [{
        id: 'nx1',
        ch: 'near',
        when: { reply: ['wave'] },
        turns: [{ who: 'A', text: 'first near turn' }, { who: 'B', delay: [3, 4], text: 'hello back' }],
      }],
    });
    const now = virtualClock();
    const sim = fakeSim({ n: 0, now });
    const botA = sim.add({ pos: { x: 2, y: 0, z: 0 } });
    sim.add({ pos: { x: 4, y: 0, z: 0 } }); // grounded partner botB stays on foot!
    const player = { id: 1, pos: { x: 0, y: 0, z: 0 }, ready: true };
    const said = [];
    const talk = createTalk({
      sim,
      corpus,
      now,
      rand: () => 0.01,
      realConns: () => [player],
      enabled: () => true,
      deliver: (bot, ch, text) => { said.push({ bot, ch, text }); return 1; },
    });

    const t0 = now();
    assert.equal(talk.onNearEmote({ bot: botA, conn: player, e: 'wave' }), true, 'written reply exchange actually queued');
    // Mount only botA before the 1.5-6 s delay fires (botB remains grounded)
    now.set(t0 + 500);
    botA.meta = { broom: true };
    botA.activity = 'fly';

    for (let t = t0 + 500; t <= t0 + 25_000; t += 250) {
      now.set(t);
      talk.tick(t);
    }
    assert.equal(said.length, 0, 'suppressed written reply must NOT speak turn 1 or trigger partner turn 2');
    talk.close();
  }

  // Part B: Queued emote/phrase reaction — bot mounts broom before delay expires -> zero emotes/phrases fire
  {
    const now = virtualClock();
    const sim = fakeSim({ n: 0, now });
    const botA = sim.add({ pos: { x: 2, y: 0, z: 0 } });
    const player = { id: 1, pos: { x: 0, y: 0, z: 0 }, ready: true };
    const talk = createTalk({
      sim,
      corpus: compile({ version: 1, author: 't' }),
      now,
      rand: () => 0.01,
      realConns: () => [player],
      enabled: () => true,
    });

    const t0 = now();
    assert.equal(talk.onNearEmote({ bot: botA, conn: player, e: 'wave' }), true, 'emote/phrase reaction actually queued');
    now.set(t0 + 500);
    botA.meta = { broom: true };
    botA.activity = 'fly';

    for (let t = t0 + 500; t <= t0 + 15_000; t += 250) {
      now.set(t);
      talk.tick(t);
    }
    assert.equal(sim.emotes.length, 0, 'queued ground emote reaction suppressed after takeoff');
    assert.equal(sim.phrases.length, 0, 'queued ground phrase reaction suppressed after takeoff');
    talk.close();
  }
});
