// Launch review (Neon M3, L4): reactions keyed by visitor address with per-bot and campus-wide limits; stream off
// stops everything already queued.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileCorpus } from './corpus.js';
import { createTalk, REACT_PER_MIN, BOT_REACT_GAP_MS, REPLY_PER_WINDOW, REPLY_WINDOW_MS } from './index.js';
import { fakeSim, virtualClock } from './testkit.js';

const compile = (...objs) => compileCorpus(objs.map((o, i) => [`f${i}.json`, o]));
const replyCorpus = () => compile({ version: 1, author: 't', lines: [
  ...Array.from({ length: 16 }, (_, i) => ({ id: `r${i}`, ch: 'near', when: { reply: ['wave'] }, text: `wave reply number ${i}` })),
] });

test('M3: one address with many tabs gets one reaction a minute; a bot answers once per 20 s; the campus at most REACT_PER_MIN a minute', () => {
  const now = virtualClock();
  const sim = fakeSim({ n: 0, now });
  const bots = Array.from({ length: 6 }, (_, i) => sim.add({ pos: { x: i, y: 0, z: 0 } }));
  const said = [];
  const talk = createTalk({ sim, corpus: replyCorpus(), now, rand: () => 0.01, realConns: () => [], listen: false, enabled: () => true,
    deliver: (b, ch, text, info) => { said.push({ t: now(), b, tpl: info.tpl }); return 1; } });
  // 25 tabs from one IPv4 address, and 25 from one IPv6 /64 with fresh interface ids
  const tabs = [
    ...Array.from({ length: 25 }, (_, i) => ({ id: 100 + i, ip: '198.51.100.9', pos: { x: 0, y: 0, z: 0 } })),
    ...Array.from({ length: 25 }, (_, i) => ({ id: 200 + i, ip: `2001:db8:1:2::${(i + 1).toString(16)}`, pos: { x: 0, y: 0, z: 0 } })),
  ];
  let ok = 0;
  for (const c of tabs) for (const b of bots) if (talk.onNearEmote({ bot: b, conn: c, e: 'wave' })) ok++;
  assert.equal(ok, 2, 'one reaction per address (IPv4 address, IPv6 /64)');
  // per bot: 200 addresses wave at one bot within a second -> one answer
  const bot = sim.add({ pos: { x: 0, y: 0, z: 0 } });
  let one = 0;
  for (let i = 0; i < 200; i++) if (talk.onNearEmote({ bot, conn: { id: 1000 + i, ip: `203.0.113.${i}`, pos: { x: 0, y: 0, z: 0 } }, e: 'wave' })) one++;
  assert.equal(one, 1, 'one answer per bot');
  // campus-wide: many addresses at many bots for 10 minutes, a wave every second from each
  const many = Array.from({ length: 40 }, (_, i) => sim.add({ pos: { x: 0, y: 0, z: 0 } }));
  const answered = [];
  const t0 = now();
  let n = 0;
  for (let t = t0; t < t0 + 10 * 60_000; t += 1000) {
    now.set(t);
    for (let i = 0; i < 20; i++) {
      const b = many[(n++) % many.length];
      if (talk.onNearEmote({ bot: b, conn: { id: 5000 + n, ip: `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`, pos: { x: 0, y: 0, z: 0 } }, e: 'wave' })) answered.push({ t, b });
    }
    talk.tick(t);
  }
  for (let i = 0; i < answered.length; i++) {
    const inMin = answered.filter((a) => a.t > answered[i].t - 60_000 && a.t <= answered[i].t).length;
    assert.ok(inMin <= REACT_PER_MIN, `${inMin} reactions within a minute`);
  }
  const perBot = new Map();
  for (const a of answered) { const l = perBot.get(a.b) || []; if (l.length) assert.ok(a.t - l.at(-1) >= BOT_REACT_GAP_MS, 'per-bot gap'); l.push(a.t); perBot.set(a.b, l); }
  assert.ok(answered.length >= 100, `reactions still happen: ${answered.length}`);
  // the written answers: at most REPLY_PER_WINDOW per 10 min campus-wide, so the 16-line pool is never used up
  const replies = said.filter((s) => /^r\d+$/.test(s.tpl));
  assert.ok(replies.length <= REPLY_PER_WINDOW + 2, `written answers in 10 min: ${replies.length}`);
  for (let i = 0; i < replies.length; i++) assert.ok(replies.filter((r) => r.t > replies[i].t - REPLY_WINDOW_MS && r.t <= replies[i].t).length <= REPLY_PER_WINDOW);
  talk.close();
});

test('M3: one address keeps waving next to one bot for 30 minutes: never a burst, at most one written answer per 10 min', () => {
  const now = virtualClock();
  const sim = fakeSim({ n: 0, now });
  const bot = sim.add({ pos: { x: 1, y: 0, z: 0 } });
  const said = [];
  const talk = createTalk({ sim, corpus: replyCorpus(), now, rand: () => 0.01, realConns: () => [], listen: false, enabled: () => true,
    deliver: (b, ch, text, info) => { said.push({ t: now(), tpl: info.tpl }); return 1; } });
  const t0 = now();
  for (let t = t0; t < t0 + 30 * 60_000; t += 500) {
    now.set(t);
    for (let i = 0; i < 25; i++) talk.onNearEmote({ bot, conn: { id: 300 + i + (t % 7), ip: '198.51.100.20', pos: { x: 0, y: 0, z: 0 } }, e: 'wave' });
    talk.tick(t);
  }
  assert.ok(said.length <= 3, `written answers in 30 min from one address: ${said.length}`);
  for (let i = 1; i < said.length; i++) assert.ok(said[i].t - said[i - 1].t >= 10 * 60_000 - 6000);
  assert.ok(sim.emotes.length + sim.phrases.length <= 31, `answers in kind: ${sim.emotes.length + sim.phrases.length}`);
  talk.close();
});

test('L4: stream off stops queued exchange turns, their emotes, queued reactions and goodbyes', () => {
  const corpus = compile({ version: 1, author: 't', exchanges: [
    { id: 'x1', ch: 'campus', turns: [{ who: 'A', text: 'anyone around?' }, { who: 'B', delay: [5, 5], text: 'me, waving at you', emote: 'wave' }, { who: 'A', delay: [5, 5], text: 'ok then' }] }] });
  const now = virtualClock();
  const sim = fakeSim({ n: 2, now });
  const said = [];
  let on = true;
  const talk = createTalk({ sim, corpus, now, rand: () => 0.01, realConns: () => [], listen: false, enabled: () => on,
    deliver: (bot, ch, text) => { said.push(text); return 1; } });
  let t = now();
  while (!said.length && t < now() + 600_000) { t += 250; now.set(t); talk.tick(t); }
  assert.deepEqual(said, ['anyone around?']);
  // a reaction queued too (answered in kind after 1.5-6 s)
  const [a] = [...sim.bots()];
  assert.equal(talk.onNearEmote({ bot: a, conn: { id: 9, ip: '198.51.100.30', pos: { ...a.pos } }, e: 'wave' }), true);
  assert.ok(talk._state.queue().length >= 2);
  on = false; // cli.js stream off
  for (const end = t + 60_000; t < end; t += 250) { now.set(t); talk.tick(t); }
  assert.deepEqual(said, ['anyone around?'], 'no more turns');
  assert.equal(sim.emotes.length + sim.phrases.length, 0, 'no queued emote or phrase either');
  assert.equal(talk._state.queue().length, 0);
  assert.equal(talk.onNearEmote({ bot: a, conn: { id: 10, ip: '198.51.100.31', pos: { ...a.pos } }, e: 'wave' }), false, 'nothing new is queued');
  // back on: the stream resumes with new lines only
  on = true;
  for (const end = t + 5 * 60_000; t < end; t += 250) { now.set(t); talk.tick(t); }
  assert.ok(!said.includes('me, waving at you'), 'the stopped exchange does not come back');
  talk.close();
});
