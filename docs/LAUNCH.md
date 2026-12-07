# Launch contracts (FROZEN 2026-12-01 10:50 PST by the lead; changes only through the lead)

Brief: `docs/BRIEF-LAUNCH.md`. Earlier contracts still hold: `docs/PROTOCOL.md`, `shared/protocol.js`, `docs/ENGINE-API.md`, `docs/SAFETY.md`.

## Ownership (one writer per path)

| path | writer |
|---|---|
| `docs/LAUNCH.md`, `docs/BRIEF-LAUNCH.md`, `shared/`, `src/engine/`, `src/net/`, `src/main.js`, `src/config.js`, `index.html`, `public/` (except `public/data/`), `vite.config.js`, `package.json`, `tools/`, `RESULT-LAUNCH.md`, `shots/launch/` | lead |
| `server/core/`, `server/index.js`, `server/loadtest/`, `server/README.md`, `server/ambient/sim/` | A1 (ambient players, proxy, caps) |
| `server/ambient/talk/`, `server/ambient/index.js`, `server/chat/`, `server/admin/`, `server/lists/`, `docs/SAFETY.md` | A2 (chat stream engine, reactions, moderation integration, corpus lint) |
| `server/ambient/corpus/*.json` | corpus writers (one file each, named in their brief) |
| `src/ui/` | UI |
| `src/avatar/`, `src/atmosphere/` | Neon A (rider readable at night) |
| `deploy/` | K (server kit) |

## Ambient players (server-simulated; they exist once, for everybody)

- They are entries in the hub like players: an id from the same id space, a name from `guestName()` that is unique among
  everyone online, a `look` from `validLook` shapes (Student and Adventurer, colourways, banners), a level (1..40), modes
  walk/run/bike/horse, the same `join`/`leave`/snapshot/`count`/`em`/`ph` traffic as real players. Clients cannot tell them
  apart: no flag, no id range, no timing pattern in the protocol.
- Simulation (A1, `server/ambient/sim/`) on the server tick: sessions of minutes to an hour, arrivals and departures over the
  Reno day (busy at class changes and lunch, thin at night, never zero), purposeful walks on the real footpath graph between
  named places (from `public/data/world.json`), standing in twos and threes, sitting, emoting, mounting and dismounting,
  running sometimes, idling as if reading chat. Heights from `public/data/terrain.bin` (port `Grid`/`makeHeightAt` from
  `src/world/data.js`, no three.js on the server). Deterministic from a seed and the clock is welcome but not required.
- Env (A1): `AMBIENT=1` (default 1), `AMBIENT_SEED`, `AMBIENT_MIN` (default 12), `AMBIENT_MAX` (default 70).

### Interface `server/ambient/sim/index.js` (A1) → used by `server/ambient/talk/` (A2)
```js
export function createAmbientSim(hub, env) -> sim
sim.bots()                  // iterable of live bots: { id, pid, name, level, look, mode, pos:{x,y,z},
                            //   activity: 'walk'|'run'|'ride'|'stand'|'sit'|'idle', here: placeName|null,
                            //   dest: placeName|null, group: groupId|null, onlineSince: ms, lastDiscovery: placeName|null }
sim.get(id) / sim.byPid(pid) / sim.isAmbient(id)
sim.on(event, cb) -> off    // 'arrive' {bot}, 'leave' {bot}, 'nearEmote' {bot, conn, e}, 'nearPhrase' {bot, conn, i},
                            //   'discover' {bot, place}, 'mount' {bot, mode}, 'groupForm' {group, bots}
sim.emote(bot, name); sim.phrase(bot, index)   // broadcast exactly as a player's em/ph
sim.mood()                  // 'morning'|'classchange'|'lunch'|'afternoon'|'evening'|'late'
sim.places()                // named places the bots know: [{ name, kind, x, z }]
sim.close()
```
`pid` is a random 12-character id in the same alphabet as account pids (S2), so block/report/PM code paths take it.

## Chat that moves (A2, `server/ambient/talk/`)

- Ambient lines are written, not generated: templates and fills from `server/ambient/corpus/*.json` (format below), slots filled
  from the live world. No model calls, no network for text.
- Delivery: `{t:'chat', ch:'campus'|'near', id, from:{id, pid, name}, text, ts}` exactly like real chat. Campus lines go to
  everyone (guests included); Nearby lines to everyone within `NEARBY_CHAT_RADIUS` of the speaker. Real accounts' free text
  still reaches only the audiences M2 allows (guests: none). Pace follows `sim.mood()`; never stops, never floods
  (target ~3–6 campus lines per minute by day, ~1–2 at night; nearby by proximity).
- Repeat rules: the same rendered text never twice within 6 h; the same template not within 75 min; exchanges hang together
  (same speakers, answers after 3–15 s).
- Truth: a line with a weather, place, time, mount, level or discovery slot is only used when the world says so at that moment
  (weather from the server's own Open-Meteo reading; no reading → no weather lines).
- Reactions: when a real player waves/emotes or uses a phrase within ~12 m of a bot, the bot sometimes answers in kind
  (emote or a fitting preset phrase) after 1.5–6 s. A guest's own phrase is shown in their panel by the client.
- Moderation: block/unblock and report against an ambient pid or id succeed (stored, marked `ambient`), a PM to one answers
  exactly like a player whose PM preference is "nobody" (`pm_refused`). Ambient lines are marked `ambient: true` in the server
  log and, when the chat store exists, stored with an ambient flag; never shown differently to clients.
- History: `history {ch}` returns recent ambient lines to everyone (and real lines only to whom M2 allowed).
- `features` gains `stream: true|false` (env `AMBIENT_CHAT=1`, default 1). The client shows the chat panel when any of
  `chat`, `pm`, `stream` is true. With `chat` false the input is replaced by the phrase/emote row and one calm line.

### Corpus format `server/ambient/corpus/<name>.json`
```jsonc
{
  "version": 1,
  "author": "corpus-a",                   // which writer
  "fills": { "greet": ["hey", "hi all", "evening everyone"], ... },   // shared word lists, referenced as {fill:greet}
  "lines": [
    { "id": "a-0001", "ch": "campus",     // "campus" | "near" | "any"
      "when": { "mood": ["late"], "weather": ["rain"], "hours": [21, 3], "speaker": { "mode": ["bike"], "activity": ["sit"] } },
      "text": "{fill:greet}, still raining over {here}?",
      "weight": 1 }
  ],
  "exchanges": [
    { "id": "a-x001", "ch": "campus", "when": { },
      "turns": [ { "who": "A", "text": "anyone near {place}?" },
                 { "who": "B", "delay": [4, 10], "text": "walking past it now" },
                 { "who": "A", "delay": [3, 8], "text": "{fill:thanks}" } ] }
  ]
}
```
Slots (A2 implements; corpus writers use only these): `{here}` speaker's current named place (line skipped if none),
`{dest}` where the speaker is walking to, `{place}` any named campus place, `{landmark}` one of the 11 landmarks,
`{hour}` Reno hour as "11pm", `{daypart}` ("this morning", "tonight", ...), `{weather}` ("rain", "snow", "clear skies"),
`{temp}` Fahrenheit, `{mount}` "bike"/"horse" (only when the speaker rides), `{level}` speaker's level, `{discovery}` the
speaker's last discovered place, `{name}` another online bot's short name ("Silver Fox"), `{fill:key}`.
`when` keys are all optional; `hours` is [from, to] inclusive with wrap past midnight; mood/weather/mode/activity are lists.
Text rules: lowercase allowed, ≤ 120 characters after filling, no real people, no real schedules/prices/events/rules, no
politics, religion, dating, alcohol, drugs, insults, profanity, medical or crisis talk, no named courses or grades, never a
claim to be human, never an answer about what the speaker is. English.

## Addenda (lead, 2026-12-01 11:10 PST)

### Core ↔ ambient hook (A2 proposal, approved)
- `server/core/server.js` loads `server/ambient/index.js` after the chat module and calls `hub.attachAmbient(await createAmbient(hub, env))`
  (try/catch, log `ambient_error`). `createAmbient` (A2) creates the sim through `createAmbientSim` (A1); `null` when `AMBIENT=0`.
- `hub.ambient = { sim, features(), weather(), close() }`. `hub.close()` closes ambient before chat.
- `hub.features` = `{chat, pm, stream}` booleans everywhere (welcome, `features` message, `/health`). The chat gate passes when any is true.
- Bots never have `meta.s2.account`; chat delivery never sends to a bot; near distances use `bot.pos`.
- Weather vocabulary for `when.weather`: clear, cloudy, fog, rain, snow, storm, hot (≥ 88°F), cold (≤ 35°F), windy (gusts ≥ 25 mph).

### Weather without a third-party request from the browser
- The server's own Open-Meteo reading (A2, `server/ambient/talk/`, every 15 min, timeout) is also the clients' weather.
  `hub.ambient.weather()` returns `{ code, tempC, windKmh, cloud }` (WMO code, °C, km/h, cloud 0..1) or `null`.
- Protocol: `welcome.weather` (that object, or absent) and a broadcast `{t:'weather', code, tempC, windKmh, cloud}` to every
  welcomed client when the reading changes (A2 calls `hub.broadcast`; A1 puts it in welcome).
- Client: production builds never call api.open-meteo.com. Dev builds, or builds with `VITE_WEATHER_DIRECT=1`, keep the direct fetch for offline
  work. The atmosphere takes `ctx.weatherLive === false` (no fetch) and `atmosphere.setLiveWeather(reading)` (Neon A). The
  engine wires net `weather` → `setLiveWeather` (lead). With no server reading the sky stays on the fallback (clear).

### Corpus format additions (A2, 2026-12-01; all optional, all checked by `node server/ambient/talk/lint.mjs`)
- `when.reply: [...]`: emote names or phrase tags (hi, follow, wait, where_kc, meet_quad, late, nice, thanks, bike_race, lake,
  gonevada, bye, phrase, any). The line is only used as a Nearby answer to a real player's em/ph within 12 m, never at random.
- `when.leaving: true`: only spoken by a bot that has announced its departure (sim event `leaving {bot, at}`, 5–60 s ahead).
- `when.speaker.group: true`: the speaker is in a group (with `{here}`: the group is at that place).
- `when.speaker.level: [min, max]`: the speaker's live level; level-up talk needs min ≥ 2. In exchanges it applies to A.
- Line or turn key `emote`: the speaker does that emote with the line.
- Rendering: storm reads "a storm" in `{weather}`; a place called "The X" reads "the X" mid-line. Places come from
  `sim.places()` only, minus `server/lists/chat-place-exclude.txt`, with display names from `chat-place-names.txt`.
