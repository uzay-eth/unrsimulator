// Ambient players and the chat that moves (launch). Loaded by server/core/server.js after the chat module:
//   hub.attachAmbient(await createAmbient(hub, env))
// Builds the simulation (server/ambient/sim, A1), the server's weather reading and the talk layer
// (server/ambient/talk), and hands ambient lines to the chat module (server/chat ambientLine), which stores,
// logs and delivers them exactly like real lines. Contract: docs/LAUNCH.md.
import { NEARBY_CHAT_RADIUS } from '../../shared/protocol.js';
import { loadCorpus } from './talk/corpus.js';
import { createTalk, seededRand } from './talk/index.js';
import { createWeather } from './talk/world.js';
import { loadVoice } from './talk/voice.js';

const on = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

/**
 * env: AMBIENT (default 1), AMBIENT_CHAT (default 1), AMBIENT_WEATHER (default 1), AMBIENT_SEED, AMBIENT_MIN/MAX (sim).
 * opts (tests): {sim, createSim, corpus, corpusDir, fetch, now, rand, tickMs, weatherEveryMs}
 * -> {sim, talk, weather(), features(), close()} | null when AMBIENT=0
 */
export async function createAmbient(hub, env = process.env, opts = {}) {
  if (!on(env.AMBIENT, true)) { hub.log?.('ambient_off', {}); return null; }
  const now = opts.now || Date.now;
  const log = (ev, d) => { try { hub.log?.(ev, d); } catch { /* logging never breaks the stream */ } };

  let sim = opts.sim;
  if (!sim) {
    const make = opts.createSim || (await import('./sim/index.js')).createAmbientSim;
    sim = make(hub, env);
  }

  // the voice check masks our own place names; at runtime they come from the sim (no second parse of world.json)
  const voice = loadVoice();
  if (!voice.allow) { try { voice.placeNames = (sim.places?.() || []).map((p) => p.name); } catch { /* lint fallback: world file */ } }
  const corpus = opts.corpus || loadCorpus(opts.corpusDir, { voice });
  log('ambient_corpus', {
    files: corpus.files?.map((f) => f.file), lines: corpus.lines.length, exchanges: corpus.exchanges.length,
    errors: corpus.errors.length, warnings: corpus.warnings.length,
  });
  for (const e of corpus.errors.slice(0, 20)) log('ambient_corpus_warn', { file: e.file, id: e.id, msg: String(e.msg).slice(0, 160) });

  const realConns = () => [...hub.conns.values()].filter((c) => !sim.isAmbient?.(c.id));
  const weather = createWeather({
    fetch: opts.fetch, now, log, everyMs: opts.weatherEveryMs,
    onChange: (r) => { if (r) hub.broadcast({ t: 'weather', ...r }, (c) => !sim.isAmbient?.(c.id)); },
  });
  if (on(env.AMBIENT_WEATHER, true)) weather.start();

  const streamWanted = on(env.AMBIENT_CHAT, true);
  const chat = hub.chat || null;
  const seed = env.AMBIENT_SEED !== undefined && env.AMBIENT_SEED !== '' ? Number(env.AMBIENT_SEED) : null;

  // without the chat module (it is part of the repository, so only in odd setups): plain delivery, nothing stored
  function bareDeliver(bot, ch, text) {
    const r2 = NEARBY_CHAT_RADIUS * NEARBY_CHAT_RADIUS;
    const targets = realConns().filter((c) => ch === 'campus' || (c.pos && bot.pos && (c.pos.x - bot.pos.x) ** 2 + (c.pos.z - bot.pos.z) ** 2 <= r2));
    if (!targets.length) return 0;
    const set = new Set(targets);
    hub.broadcast({ t: 'chat', ch, id: 0, from: { id: bot.id, pid: bot.pid, name: bot.name }, text, ts: now() }, (c) => set.has(c));
    log('chat', { ambient: true, ch, n: targets.length });
    return targets.length;
  }

  const talk = createTalk({
    sim, corpus, weather, now, log,
    rand: opts.rand || (Number.isFinite(seed) ? seededRand(seed ^ 0x5eed) : Math.random),
    realConns: () => realConns().filter((c) => c.ready !== false),
    deliver: (bot, ch, text, info) => (chat?.ambientLine ? chat.ambientLine(bot, ch, text, info) : bareDeliver(bot, ch, text)),
    enabled: () => (chat?.features ? !!chat.features().stream : streamWanted),
  });
  if (opts.tickMs !== 0) talk.start(opts.tickMs || 250);

  const amb = {
    sim, talk, corpus,
    weather: () => weather.publicReading(),
    weatherReading: () => weather.reading(),
    _weather: weather,
    features: () => ({ stream: chat?.features ? !!chat.features().stream : streamWanted }),
    close() {
      talk.close();
      weather.close();
      try { if (!sim.closed) sim.close?.(); } catch (e) { log('ambient_error', { where: 'close', err: String(e?.message) }); }
    },
  };
  // the chat module learns about ambient players (pids for block/report/PM, stream switch) and re-sends features
  if (chat?.attachAmbient) chat.attachAmbient(amb);
  else if (!chat) hub.setFeatures?.({ ...hub.features, stream: streamWanted });
  log('ambient_ready', { stream: amb.features().stream, weather: on(env.AMBIENT_WEATHER, true) });
  return amb;
}
