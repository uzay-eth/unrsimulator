# Presence server (shared campus)

A small Node 24 process: one HTTP server with a WebSocket endpoint (`/ws`) and a health endpoint (`/health`).
Everyone connected sees everyone else's avatar, position and movement state; emotes and preset phrases travel as
list indices. Ambient players (server-simulated people, `server/ambient/sim/`, see below) share the campus with them. Free-text chat and private messages live in `server/chat/` (S2, off by default, see `docs/SAFETY.md`).
The wire contract is `docs/PROTOCOL.md`; constants, lists, validators and the snapshot codec are in `shared/protocol.js`.
Only dependency: `ws` 8.18.3.

## Run

```sh
npm run server                     # ws://127.0.0.1:8510/ws, http://127.0.0.1:8510/health
PORT=8515 npm run server           # another port (must be above 8500; 8477 is always refused)
HOST=198.51.100.24 EXTRA_SAFE_HOSTS=198.51.100.24 PORT=8515 npm run server   # opt-in non-loopback host
```

The client connects with `?server=ws://127.0.0.1:8510/ws` (or `VITE_PRESENCE_URL` at build time). The page's origin
must be in `ALLOWED_ORIGINS`.

`SIGTERM` / `SIGINT`: closes every socket with 1001 (clients reconnect quietly), closes the chat module and exits within 4 s.

## Environment

| variable | default | meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | bind address. Only loopback (`127.0.0.1`, `::1`, `localhost`) or hosts listed in `EXTRA_SAFE_HOSTS` unless `ALLOW_PUBLIC_BIND=1` |
| `EXTRA_SAFE_HOSTS` | unset | comma-separated list of additional explicit bind hosts (e.g. a private VPN/tailnet address) allowed without `ALLOW_PUBLIC_BIND=1`; wildcard spellings (`0.0.0.0`, `0`, `::`, `::ffff:0.0.0.0`, etc.) are always refused. `loadConfig(env)` inherits `process.env.EXTRA_SAFE_HOSTS` when `env` omits it |
| `PORT` | `8510` | must be above 8500, never 8477 |
| `ALLOWED_ORIGINS` | `http://127.0.0.1:5173,http://127.0.0.1:4173` | comma list of exact page origins. A connection without an `Origin` header is accepted only from a loopback address (tools, load test). Others: HTTP 403 at the upgrade |
| `MAX_CONNECTIONS` | `400` | open WebSockets in total; at the cap the upgrade is answered HTTP 503 (`Retry-After: 20`) |
| `MAX_PER_IP` | `120` | open WebSockets per client address; same answer. See "Campus NAT" below |
| `MAX_PER_V6_PREFIX` | `250` | open WebSockets per IPv6 /64 (every IPv6 address counts against its /64); same answer |
| `CONNECT_RATE` | `5` | WebSocket upgrade attempts per address per second (token bucket refill); past the bucket HTTP 429 |
| `CONNECT_BURST` | `150` | upgrade attempts one address may make at once (bucket size) |
| `CHAT_ENABLED` | `0` | S2 switch: campus/nearby chat |
| `PM_ENABLED` | `0` | S2 switch: private messages |
| `DATA_DIR` | `server/data` | S2 storage (git-ignored); resolved against the repo root |
| `ADMIN_TOKEN` | unset | S2 admin HTTP routes are off when unset |
| `TRUST_PROXY` | `0` | `1` = behind our own reverse proxy on this machine: the visitor address is `X-Real-IP` (else the last `X-Forwarded-For` hop), believed **only** when the TCP peer is loopback (127.0.0.0/8, ::1). Any other peer is always its socket address |
| `AMBIENT` | `1` | ambient players on/off (server/ambient) |
| `AMBIENT_SEED` | random | seed of the ambient simulation (same seed and clock, same decisions) |
| `AMBIENT_MIN` / `AMBIENT_MAX` | `12` / `70` | ambient players at the quietest hour / at lunch on a weekday |
| `AMBIENT_WARM` | `1` | at start-up (before listening) the campus is filled to 80-95 % of the hour's number, as after a restart |
| `AMBIENT_BROOM` | `1` | simulated students also fly brooms across campus when `BROOM_ENABLED=1` (0 keeps simulated students on foot) |
| `AMBIENT_CHAT`, `AMBIENT_WEATHER` | `1` | the chat stream and the server's weather reading (A2, `server/ambient/`) |
| `STATS_ENABLED` | `0` | `1` = owner-only daily aggregate counts per Reno day (`America/Los_Angeles`) stored in `DATA_DIR/stats.sqlite` (400-day retention, no IPs/emails/names/chat content) with hourly `DATA_DIR/stats/latest.json` snapshots and `node server/admin/cli.js stats [--days N] [--json]`, plus the existing `GET /stats` load-test metrics endpoint (`?reset=1` loopback-only; not proxied by nginx) |
| `FUNNEL_STATS` | `0` | `1` (needs `STATS_ENABLED=1`; alone it logs one `funnel_notice` and stays off) = the anonymous first-session funnel: where new visitors drop off in their first session, per Reno day and device class (`phone`/`desktop`) only. Aggregate counters in `DATA_DIR/stats.sqlite` (`stats_funnel_daily`, `_exit`, `_load`, `_fail`; no IPs, hashes, emails, account or holder ids, names, tab ids). `GET /health` then says `funnel: true` and each welcomed socket gets `{t:'funnel_cfg', on:true}`; `hub.features`/`welcome.features` never change. A same-host page may open a short-lived load probe on `/ws` that sends `funnel_open`/`funnel_fail` instead of `hello` (max 4 frames, closed after 60 s, never a player). Report: `node server/admin/cli.js stats funnel [--days N] [--device phone|desktop] [--json]`. Spec: `docs/designs/first-session-funnel.md` |
| `STATS_EXCLUDE_PIDS` | (none) | comma-separated account pids kept out of the funnel (owner and test accounts; `OWNER_PID` is a one-pid alias). Owner snow-perk holders and admin accounts are excluded as well; `none` turns off the perk fallback. A session that signs into an excluded account loses every count it made and stays excluded after a sign-out. Held in memory only, never logged or stored |
| `SEASON_SANTA` | `0` | `1` = Santa's sleigh and the daily Christmas Gift (`server/season/`, design: `docs/designs/santa-sleigh.md`; the client needs `VITE_SEASON_SANTA=1`). Santa's place comes from the server clock and is never sent. One row per account and Reno day in `DATA_DIR/season.sqlite` (account id and day only); the server's date ends the flights on 2027-01-07 00:00 Reno and the opening of caught gifts on 2027-01-14, and from 2027-02-07 the file is removed at every start, with or without the switch. Wolf Bucks from a gift (at most 25 a day) go through ECON's ledger (`season_gift`); with ECON off a gift holds a Sleigh Bell only. Keep the switch on until 2027-02-07 so the rows of deleted accounts keep being removed. |
| `CAMPUS_GUIDE` | `0` | `1` = the Campus Guide (`server/campusguide/`, design: `docs/designs/campus-guide.md`): every connection gets `{t:'cg_cfg', on:true, v:1}` after welcome (the client then shows Sage, the Quad greeter; no client build flag), and a signed-in account younger than `CAMPUS_GUIDE_NEW_HOURS` that asks a help question in campus or nearby chat gets `{t:'cg_reply', topic, ch}` about 0.7 s later, sent to the asker alone (a topic id, never text; per account: the same topic once in 5 min, 10 s apart, 6 in 30 min; 300 a minute server-wide as a safety valve). Nothing is stored; the log line `cg_reply` holds only the topic and the channel |
| `CAMPUS_GUIDE_NEW_HOURS` | `24` | with `CAMPUS_GUIDE=1`: accounts younger than this many hours (server clock, account creation time) get Campus Guide chat replies; a number > 0 and <= 720, anything else is `24` |
| `QUIET` | `0` | `1` = log only warnings, errors, kicks and refusals |
| `ALLOW_PUBLIC_BIND` | `0` | escape hatch for a future real deployment; not for this job |
| `HUNT_ENABLED` | `1` | the hunt (server/hunt): `0` keeps bags and looks but sends no finds and answers picks `off` |
| `HUNT_SEED` | empty | where the finds are (deterministic with the world data). Empty: in a season, a private random seed made at the season's first start and kept in `hunt.sqlite` (never logged); without a season, the documented `unr-hunt-1`. Set it only to pin a layout on purpose (then anyone with the release can know it) |
| `HUNT_GUESTS_PER_IP` | `8` | guest connections per address (IPv4, IPv6 /64) that get finds at once |
| `SEASON_ID`, `SEASON_START`, `SEASON_END` | empty | a season needs all three (id `[A-Za-z0-9._-]{1,40}`, ISO times, end after start); without them the hunt runs with no standing |
| `SEASON_RULE` | `points` | `points` (most points at the end, the earlier time reaching the final score first) or `first` (first to complete everything) |
| `SEASON_TEXT` | empty | shown verbatim in `welcome.hunt.season.text`; Can-approved wording only |
| `AUTH_ENABLED` | `0` | sign-in (the S2 code mail) while chat and PMs stay off (docs/SAFETY.md §11) |
| `NAMES_MIGRATE` | `0` | `1` = run a one-time idempotent boot migration renaming pre-#344 live accounts whose name exactly matches the legacy `<Adjective> <Animal> <10..99>` pattern to gender-matched realistic student names (never touches custom/non-pattern names; logs count only) |

S2 adds its auth and mail variables (see `docs/SAFETY.md`).

### Campus NAT, `MAX_PER_IP`, the attempt rate and `TRUST_PROXY`

Students on campus Wi-Fi, in a lecture hall, a lab or a dormitory often leave through **one** NAT address. A small
per-address cap would lock the 9th student of a class out, so the defaults are built around that case:

- `MAX_PER_IP=120`: a full lecture hall (or a dormitory floor) fits behind one address. What really bounds the server is
  `MAX_CONNECTIONS=400` (all sockets together) and the per-socket message limits; the per-address cap only stops a
  single address from taking the whole server (it can hold at most 120 of the 400 slots).
- IPv6: a host can pick any interface id inside its /64, so the cap and the attempt bucket count per **/64** (the same
  fold the bans use), with their own ceiling `MAX_PER_V6_PREFIX=250`: a campus Wi-Fi VLAN is often a single /64 shared by
  a whole building, and one IPv6 host cannot multiply its allowance by changing addresses. IPv4-mapped forms
  (`::ffff:1.2.3.4`, `::ffff:102:304`, any case) count as the IPv4 address (`server/core/ip.js`).
- `CONNECT_RATE=5`/s, `CONNECT_BURST=150` (upgrade attempts per address): 100 students pressing Play within the same
  minute fit the burst; a script hammering `/ws` from one address is held to 5 new sockets per second (HTTP 429).
  Refused attempts cost the server one HTTP answer, never a WebSocket.
- `server/core/server.test.js` "a lecture hall behind one address" joins 100 players from one address with the
  defaults; "upgrade attempts per address" checks the burst and the refill.

Behind a reverse proxy every socket comes from the proxy, so the server needs the visitor's address from a header.
With `TRUST_PROXY=1` it reads `X-Real-IP` (nginx: `proxy_set_header X-Real-IP $remote_addr;`, which is the Cloudflare
visitor once nginx's real-IP module has run), else the last `X-Forwarded-For` hop, and **only when the TCP peer is
loopback**, i.e. the nginx on the same machine. A request that reaches the port from anywhere else is judged by its
socket address whatever headers it sends, so a visitor can never pick an address (to dodge `MAX_PER_IP`, or to look
like loopback to the no-`Origin` and `/stats?reset` rules). A forwarded header that is present but unusable (not a plain
IP address, or loopback, unspecified `0.0.0.0`/`::`, or link-local) fails closed: that request is the visitor `unknown`,
not local (it needs an allowed `Origin`, cannot reset `/stats`) and all such requests share one per-address cap and one
upgrade bucket (launch review, Neon M2). nginx must still overwrite the header; this is only the backstop. A loopback
request with no forwarded header at all stays local (the load test, tools on the box).
`TRUST_PROXY=0` (default) ignores the headers completely.

## HTTP

- `GET /health` → `{ok, players, uptimeS, version, protocol, chat, pm}`
- `GET /ws` with an upgrade → the WebSocket. Checked **before** the upgrade, in this order: upgrade attempts per address
  (token bucket `CONNECT_RATE`/`CONNECT_BURST`, HTTP 429; at most 10 000 addresses are tracked between the 60 s
  sweeps, the oldest are dropped first), shutdown in progress (503), `Origin` (403), `MAX_CONNECTIONS` (503), `MAX_PER_IP` (503). A refused request
  never becomes a WebSocket, so it runs no message handler and holds no slot. Browsers see a failed connection
  (close 1006 with no reason); the reason is counted in `/stats` `closes.refused_*` and logged as `refused_upgrade`.
- Slow clients: `headersTimeout` and `requestTimeout` 10 s, checked every 5 s (`connectionsCheckingInterval`),
  answered 408; `server.maxConnections = MAX_CONNECTIONS + 100` TCP connections in total (HTTP and WebSocket).
- `GET /stats` only with `STATS_ENABLED=1`.
- S2 registers further routes through `hub.route` (admin, only with `ADMIN_TOKEN`).

## What the server enforces (`server/core/`)

| file | |
|---|---|
| `config.js` | environment parsing, bind guard |
| `server.js` | HTTP + `ws` (`maxPayload = MAX_FRAME_BYTES`, no compression), upgrade rate limit, loads `server/chat/index.js` if present |
| `hub.js` | connections, hello/welcome, dispatch, violations, heartbeat, idle, interest-managed snapshots, the hub API for S2 |
| `movement.js` | speed/teleport authority |
| `interest.js` | spatial grid (75 m cells) and per-recipient selection |
| `names.js` | realistic gender-matched student names (`shared/student-names.js`), custom name validation, resume tokens |
| `ratelimit.js` | token buckets and the per-type limits |

- **Hello first.** The first frame must be `hello` (`v`, `validLook`, optional `resume` ≤ 64, `auth` ≤ 128, `level`)
  within 10 s, else `err hello` and close 1008. Generated guest and simulated-student names come from the realistic
  gender-matched US college-student pool (`shared/student-names.js`); existing signed-in accounts with legacy
  `NAME_ADJECTIVES × NAME_ANIMALS × 10..99` names stay accepted for compatibility. When `ONBOARD_ENABLED=1`, validated
  custom display names are also accepted.
- **Resume.** `welcome.resume` is a fresh 144-bit token; sending it in the next `hello` within 10 minutes restores the
  name (tokens rotate on every welcome and work once). Using a token whose socket is still open takes it over
  (the old socket is closed with 4001).
- **Movement.** Every `s` passes `validState` (schema, WORLD box, speed field, state bits). The first state of a
  session is accepted anywhere (spawn, reconnect). After that the horizontal move is limited by a distance budget that
  refills at `MAX_SPEED` (18 m/s) and holds at most 1 s of travel + `SPEED_SLACK` (20.5 m), so bunched packets after a
  network stall pass while the average can never exceed `MAX_SPEED`; vertical likewise with `MAX_VSPEED`. A clamped
  state is stored and broadcast at the clamped position, and the sender gets `{t:'you', p}` (at most 5/s).
- **Teleport.** `tp {to:[x,z]}` (inside WORLD, at most one per `TELEPORT_COOLDOWN_MS`, else `err rate`) lets the next
  state within 30 m of `to` through unclamped, for 5 s. The landing's `y` (and the first state's) is capped at
  `SPAWN_MAX_Y` = 200 m (terrain spans −9 … 121 m; WORLD allows 300); above it the state is clamped and corrected.
  There is no "≤ N m above the previous y" rule because a teleport from the valley to the hilltop legitimately rises
  ~130 m. Ordinary movement keeps the vertical budget (`MAX_VSPEED`).
- **Level (Part E).** `hello.level` is clamped to `1..MAX_LEVEL` (non-integers → 1). `lv {level}` is accepted only as
  old + 1 and at most once per `LEVEL_UP_MIN_MS`, otherwise ignored without an error; accepted ones go to every player
  who has this one in their set as `{t:'lv', id, level}`; `join` carries `level`.
- **Rate limits** (token buckets per connection, rate/s and burst): all messages 40/80, `s` 14/30, `tp` 0.5/2, `look`
  0.5/1, `em` 1/3, `ph` 0.5/3, `lv` 0.5/3, all S2 types together 3/10. An excess message is dropped and answered with
  `{t:'err', code:'rate', m:<type>}` (`lv`: silently).
- **Violations.** Bad JSON, a binary frame, a non-object, an unknown `t`, a second `hello` or an invalid field score 1,
  a rate drop 0.25 (0.5 for the all-messages bucket); the score decays by 1 per 10 s; at 10 the server sends
  `err violation` and closes 1008. A frame above `MAX_FRAME_BYTES` (4096) is closed by `ws` with 1009.
- **Errors** to clients are `{t:'err', code, m?}` with fixed short strings. Exceptions are logged on the server
  (JSON lines) and answered with `err server`; no stack trace or message text ever reaches a client.
- **Closing.** The moment the server decides to close a socket (violation, kick, ban refusal, replaced, idle, version,
  no hello) it stops handling that socket's frames (the listener is removed, so even frames pipelined in the same TCP
  read are dropped), stops counting it toward `MAX_CONNECTIONS` / `MAX_PER_IP`, and a welcomed player leaves the
  world at once (`leave` to the others). A peer that ignores the Close frame is terminated after 1 s.
- **Heartbeat.** Ping every 15 s; two missed pongs → terminated. Nothing received for 120 s → `err idle`, close 4000.
- **Backpressure.** A client whose send buffer is above 256 KB skips snapshots; above 2 MB it is terminated.
- **Interest.** Each tick (`TICK_HZ` = 10) a player gets the nearest `NEAR_MAX` (48) players within `NEAR_RADIUS`
  (150 m); every `FAR_EVERY`-th tick (phase-shifted per player) the snapshot also carries everybody else. A `join`
  (name, look, level) precedes a player's first snapshot entry; `leave` goes to everyone who had them. `em`/`ph` go to
  players within `NEAR_RADIUS`, not back to the sender. `count {n, banners}` at most every 2 s when it changed.
- **S2 message types** (`chat`, `pm`, `block`, ...) answer `err disabled` when `server/chat/` is absent or both
  features are off; otherwise they go to `chat.onMessage` after the core checks.

Close codes: 1001 restart, 1008 violation / no hello, 1009 frame too big, 1013 full (only from `hub.accept` called
without the upgrade check, i.e. tests; real refusals are HTTP 403/503 before the upgrade),
4000 idle, 4001 replaced, 4002 kicked or refused by S2, 4003 protocol version (do not retry). A slow client is
terminated without a close frame (1006 on the client).

## Ambient players (`server/ambient/sim/`)

Server-simulated people (contract: `docs/LAUNCH.md`). `server/ambient/index.js` (A2) calls
`createAmbientSim(hub, env)`; without that file `server.js` runs the simulation alone when `AMBIENT=1`.

| file | |
|---|---|
| `sim/world.js` | the campus model: `terrain.bin` heights (a port of `Grid` from `src/world/data.js`, same sampler as the client), building footprints with a 0.8 m wall margin and water to stay out of, the footpath graph from `world.json` roads (footway, path, pedestrian, steps, cycleway, service; no bridges or tunnels; ~10 600 nodes in the largest connected part), A* routes (bikes and horses avoid steps), the named places bots know (an allow-list, below) and sitting spots on lawns. Loads in ~0.3 s, ~15 MB heap |
| `sim/day.js` | the Reno day (America/Los_Angeles, DST-aware): target number between `AMBIENT_MIN` and `AMBIENT_MAX` (thin at night, busier from 8:00, lunch 11:30-13:30 the peak, class changes at xx:50-xx:05 on weekdays, evenings tapering, weekends ×0.72) and the mood (`morning`, `classchange`, `lunch`, `afternoon`, `evening`, `late`) |
| `sim/looks.js` | looks as the title screen makes them: the client's palettes (`LOOK_OPTIONS`, checked against `src/avatar/index.js` by a test), kept default, dice, hand-picked rows; Student or Adventurer with every class and colourway; a banner or none. Levels 1..40, most low |
| `sim/index.js` | `createAmbientSim`: arrivals and departures, behaviour, motion, events |

Behaviour: sessions are lognormal, median 14 min, 2..65 min. Arrivals come one at a time at random ticks while the
number is below the hour's target (never two in one tick); 72 % appear at the client's spawn point (the Quad, facing
south, like a new tab), the rest on a path somewhere (a reconnect). Then: purposeful walks between named places
(landmarks, the Quad, the Union and the Knowledge Center weigh more; lawns at lunch, the lake and the planetarium in the
evening; nearer places more likely; a third of the time where others already stand), short wanders, standing and idling
("reading chat"), joining someone standing at the destination (twos and threes facing each other, sometimes sitting side
by side on a lawn), sitting on lawns (emote `sit`, 1-15 min), emotes now and then (more in groups), riding a bike or a
horse for longer trips (mount and dismount standing still), running sometimes (more at class changes), the search
teleport for some long trips, a rare hop, a level-up every 4-25 min, an occasional look change in the first minute and a
half. Speeds are the controller's (walk 3.6 m/s, some at phone-stick 55-95 %, run 7.2, bike 9.5 / sprint 13.5, horse
8 / gallop 12) with its acceleration, turn smoothing and corner slow-down; heights from `terrain.bin`; positions only on
graph edges and checked straight pieces, never inside a footprint or water (tested over simulated hours). Each tick a bot
writes its snapshot entry like a client's 10 Hz state (rounded to cm, now and then a tick without a new state, never right
after a teleport). Session ends are announced (`leaving {bot, at}`) 5-60 s ahead and never cancelled. While below half
of `AMBIENT_MIN` no new departure is announced, so the campus is never empty.

Places (the destinations, also the chat slots' places): GREEK-letter, fraternity and sorority names never; the 11
landmarks; university buildings and residence halls inside the campus outline (OSM `building=university|dormitory`,
`campus: true`) without service, parking, clinic and outside-agency buildings; lawns, gardens, plazas, Manzanita Lake,
Mackay Stadium and Peccole Park inside the outline; art, memorials, libraries and the museum. Never businesses
(restaurants, cafes, shops, bars), apartments or churches. 107 places with the current `world.json`.

Cost: 70 bots take ~0.15 ms per tick (simulated hour in `sim.test.js`); the 300-client load test reports the rest.

## The hunt (`server/hunt/`)

Things to find, a bag per holder, a season with a public standing (contract `docs/HUNT.md`, wire `docs/PROTOCOL.md`
"Hunt additions", safety `docs/SAFETY.md` §11). Loaded by `server.js` after the chat module (`hub.attachHunt`).

| file | |
|---|---|
| `spots.js` | the spot table from the seed and `public/data`, placed by HMAC-SHA256 of the whole seed in counter mode (nothing smaller than the seed decides a placement; review N1). 210-214 spots: 40 per common kind (pebbles 34-40: the lake shore fills up; 39 for `unr-hunt-1`, 213 spots in all), 6 feathers, 6 lenses, 6 compasses, 11 postcards, 5 pieces per set: walkable ground, never within a building's wall margin, in water or in a landmark solid, reachable in a straight clear line from the footpath network, in the right part of campus per kind and set; ~0.3 s at start. `spots.test.js` checks every rule for the default seed and for random 256-bit seeds (`HUNT_SEED_SWEEP=N`, default 8) |
| `solids.js`, `landmark-solids.json` | the client's landmark colliders (footprints and heights) for placement, generated from `src/landmarks` (the release has no `src/`): `node server/hunt/solids.js --write` after a landmark changes; `spots.test.js` fails while the file is stale. Loaded with a schema check when the hunt opens: missing, malformed or empty, the hunt does not start and `hunt_error {where:'assets', reason}` is logged (`solids_missing`, `solids_malformed`, `solids_empty`); the rest of the server runs |
| `stadium.js` | Mackay Stadium's walkable surfaces as the client builds them (turf, the stands row by row, concourses, press-box roof and stair, end-zone bowls), ported from `src/landmarks/mackay-stadium.js`; `stadium.test.js` builds the real client module in Node and compares the two on a 0.37 m grid; the feathers' top row (placement) |
| `geometry.js` | the solid world the client collides with: the terrain, every landmark collider (`landmark-solids.json`, which also names the buildings a landmark drops), every building collider (`src/engine/engine.js` rule from `public/data/world.json`); the floor at the feet, the spawn floor (exactly `Controller.place`: one query to terrain + 0.6 m), inside a solid (a skin of 0.3 m or a quarter of a thin solid's thickness; touching solids as one), a segment a body cannot pass, sampled finer near a thin solid (HF5) |
| `vertical.js` | path validity on accepted positions (HF4, HF5, HF6, HF7, HF8: energy conservation from the last state seen on a floor, so a body is at most a jump above it, rises at most at what a jump from it leaves and below its level only comes down; unseen landings within a jump of a floor under the path the body can come down on, bounded by the distance flown after it, for at most 1.2 s; a landing no state saw brings the support down to its floor, never up, and resets no air or hover time; the hover time counts the least time a body can have spent up there; detours round the corners of nearby solids, 0.5 m out (0.34 m, the controller's radius, where that is not usable), what the caps left untried tried from where the search got to, over a floor, only with a full 1 500-sample budget from the connection, the holder and the accounts' or guests' pool (`index.js` keeps them; 3 000 per second per connection and per holder, 24 000 per second for accounts, 6 000 for guests, 3 000 per guest address), else the straight line stands; `UNVERIFIED-DETOUR` only when a real candidate way round was left untried): inside a solid (state or segment; after a reporting gap, not when a way round fits in the time), underground, a rise above the last support that no jump explains (the support earned from the ground up, the climb along the floor reachable sample by sample, 1.44 m in the air / 1.99 m onto a ledge, the arc dated from the latest plausible takeoff, a flight over a gap bounded by its distance), more than 0.7 m up for more than 1.2 s, a fall faster than gravity, the air time (> 2.5 m up, 2 s in all since the last jump, reset only by 1 s on a floor); a failure is a jump with the support at the spawn floor. `vertical.test.js`, `review4.test.js` to `review7.test.js` replay honest play with the real client controller and colliders (the stadium, the Quad, Lawlor, the Knowledge Center, jumps, bunny hops, a pillar), ~2 µs per state on open ground, ~22 µs on the stadium's rows |
| `index.js` | delivery (finds within 40 m of the accepted position, per-connection tokens, only to a holder's one scoring connection once it has travelled 20 m net since its last jump), pickups (reach, travel, air), holders and their trail (HF5: one place where the scoring connection was, with its remaining movement credit, the path checks' state and the holder's path log; a connection that joins (a new connection's first state, a lease handoff, a sign-in on a live tab) is judged against it, the teleport cooldown first: inside it a new connection starts at the place; otherwise within legal reach it starts with the credit left, so a reconnect adds no ground, and resumes the path checks; farther it is a teleport for the holder; a first state at The Quad's spawn is a reload, a report note; the lease goes to the newest tab that has sent a state; the path log runs on across reconnects, handoffs and sign-ins until the next pickup), teleport reservations per holder (a landing voids the other tabs'), sign-in merge, look clamp, season, standing, ambient pickups |
| `eligibility.js` | the one rule for who may hold a rank (account, not excluded, not banned), used by the standing and every admin command |
| `store.js` | `DATA_DIR/hunt.sqlite` (0600, WAL, `PRAGMA user_version` migrations); the season rows with their private seeds |
| `path.js` | the path between two pickups from accepted positions (HF8: also how many segments through a solid had no way-round search because the detour budget was spent, shown beside the `INSIDE-SOLID` count): bounded points, counts, speed over sliding 1 s windows, leaps (a step longer than the claimed mode covers in its elapsed time + 2.7 m, or a vertical jump) and sampling gaps (a long step the mode covers: a note, not a flag), the longest steps raw with their elapsed time, time in the air and the highest point above the floor, building footprints crossed and travel under the terrain, speed over the reported mode, reconnect hops (3D, summed) and respawns, failed path checks by kind |
| `report.js`, `time.js` | finalist report; Reno day and week boundaries (DST-aware) |

Hooks: `hub.attachHunt(h)`, `hub.hunt`, `hub.setLook(conn, look)`; the hub calls `hunt.onHello` (after the chat module's,
before welcome: holder, look clamp, `welcome.hunt`, `welcome.bagToken`; its third argument is the hub's clock, so the new
mover takes the holder's teleport cooldown before its first state), `hunt.firstState(conn, st, t)` before the
movement code on a connection's first state (`{hb, vb}`: the holder's remaining credit, which the hub gives the new mover
after its first state; `{from, hb, vb}`: a reconnect hop inside the teleport cooldown, the hub starts the mover at
`from` with that credit; `null`: a fresh start), `hunt.onState(conn, r, first, t)` after every accepted state, `hunt.clampLook` on `look`, `hunt.onMessage` for `pick`/`bag`/`standing` (hub bucket `hunt` 4/s, burst
10), `hunt.onLeave`. The chat module calls `hub.hunt.onAccount(conn)` when it attaches or detaches an account; the hunt
reads the hub's clock there (`hub.now()`) and may move a signed-in tab back to its account's place (`hub.relocate(conn,
p, {hb, vb})`: the accepted position, the mover's credit, a `you`).
Ambient players: once a second each walking bot may (2 %) step off to a common find within 25 m in a clear straight
line (`sim.collect`), pause, show the same `fx` a player's pickup shows, and walk back to its route. Nothing is stored
for them.

Admin (same `DATA_DIR`; the season from the server's env files or `--season ID`): `node server/admin/cli.js hunt-spots`,
`hunt-report --pid <pid> | --all-top N | --pickup <id>`, `hunt-standing`, `hunt-exclude <pid> [reason]`, `hunt-include <pid>`.
`hunt-standing` and `--all-top` refuse to run without an explicit season; bans are read from `chat.sqlite` in the same
`DATA_DIR`. On the box: `node --env-file=/etc/unrsim/unrsim.env --env-file=/etc/unrsim/local.env server/admin/cli.js …`.

## What the server keeps about a guest

A guest is a visitor without an account (everyone at launch: free text and PMs are off). In **memory only** (gone when
the process stops):

| what | why | how long |
|---|---|---|
| the socket's IP address (the visitor address with `TRUST_PROXY=1`), `Origin` header, generated name, look, level, last position and movement state, per-message rate counters | to run the session, the per-address cap and the rate limits | until the socket closes |
| open sockets per IP address (a counter keyed by the address) | `MAX_PER_IP` | until that address's last socket closes |
| upgrade-attempt bucket per IP address | `CONNECT_RATE` / `CONNECT_BURST` | dropped by the 60 s sweep once full again (≈ 30 s after the last attempt); at most 10 000 addresses |
| the guest's name and one random resume token (no address) | a reconnect within 10 minutes gets the same name | 10 minutes after leaving, then deleted (at most 5 000 held) |
| chat module (S2): an HMAC of the IP address, the guest's hidden ambient speakers, the lines shown on this connection | rate limits, IP bans, report context | until the socket closes |

**Logs** (JSON lines on stdout/stderr; how long they are kept is the deployment's log rotation, `deploy/`): `join`
(id, name, hashed address, resumed yes/no, signed-in yes/no), `leave` (id, name, reason), `refused_upgrade` (hashed
address, reason), `violation_close` (id, hashed address), errors without client data. The hashed address is the first
12 hex characters of SHA-256 over a random 16-byte salt made at process start and the address; the salt is never written
anywhere and changes with every restart, so log lines from different runs cannot be linked and nobody can recover the
address from the log. No raw address, user agent, Origin, position or look is ever logged.

**Disk** (`DATA_DIR`, chat module, `docs/SAFETY.md`): nothing for a guest who only plays and never picks anything up.
A guest who picks something up gets a row in `hunt.sqlite` keyed by the SHA-256 of its bag token (the token itself is
only in the visitor's browser), with what the bag holds, the spots it took and when, and the pickup log (time, spot,
accepted position, path since the previous pickup, a connection tag, the IP HMAC). It is deleted 60 days after the
bag was last used, or moves into the account at sign-in (docs/SAFETY.md §11). A guest who files a report
leaves a `reports` row (its IP HMAC, the reported player's name and id, reason, the lines it was shown) kept
`CHAT_RETENTION_DAYS` (30 days), and a rate counter keyed by the IP HMAC (2 days). The HMAC key is `CHAT_SECRET` or
`DATA_DIR/secret.key`. Ambient chat lines are stored with an ambient flag (A2). No cookies are set; the server sends no
analytics anywhere.

### Hub API for `server/chat` (S2)

`hub.conns`, `hub.send(conn, obj)`, `hub.broadcast(obj, filter?)`, `hub.nearby(conn, radius)`, `hub.kick(conn, code)`,
`hub.setFeatures({chat, pm})`, `hub.features`, `hub.route(method, path, handler)`, `hub.log(event, data)`,
`hub.rename(conn, name)` (list names only; re-sends `join` to players who know `conn`; returns false otherwise).
`conn`: `id`, `name`, `ip`, `origin`, `look`, `level`, `pos {x,y,z}`, `account`, `meta`.

Launch additions: `hub.features` is `{chat, pm, stream}`; `hub.attachAmbient(a)` / `hub.ambient` (the object
`server/ambient/index.js` returns, closed before the chat module on stop; `hub.ambient.weather()` goes into `welcome`);
`hub.sim`; `hub.bots` (Map id → ambient player; `hub.conns` stays real sockets only); `hub.entity(id)` (a player or a
bot), `hub.online()` (both, as clients see it), `hub.isAmbient(id)`; for the simulation: `hub.addAmbient`,
`hub.removeAmbient`, `hub.ambientEmote` / `ambientPhrase` / `ambientLevel` / `ambientLook` (same checks, limits and
recipients as a player's message), `hub.onTick(fn)`, `hub.onExpression(fn)` (a real player's accepted em/ph).

## Tests

```sh
node --test "server/**/*.test.js"     # what `npm test` runs after the controller test
```

`server/ambient/sim/sim.test.js` (two clients see the same bots at the same places; no field of `join`, snapshot
entries, `em`/`ph` or `count` differs in shape from a player's; one id allocator; unique names; looks from the client's
palettes; the Reno day never below `AMBIENT_MIN`, lunch above night, moods, DST; a simulated hour within speed limits and
never inside a footprint or water; arrivals never in the same tick; `leaving` announced 5-60 s ahead and kept; warm
start; nearEmote/nearPhrase; places allow-list; the end-to-end path through `server/ambient/index.js`),
`server/core/units.test.js` (config, bind guard, buckets, names, movement and teleport rules, validState, interest
selection) and `server/core/server.test.js` (a real server on an ephemeral loopback port: hello/welcome, HTML in
names, hello-first, version, bad JSON / unknown type / binary / bad shapes, oversized frame, origin refusal (403)
and connection caps (503) before the upgrade, the closing window (pipelined frames after a close, a kicked peer that
ignores Close, a deaf socket uncounted at once), slow HTTP headers, `/stats?reset` from loopback only, the
upgrade-attempt map cap, rate limits, phrase radius, forged position and teleport, interest at 61 players, resume, chat
disabled, S2 module interface, account names and rename, levels, banners in count, idle/hello timeouts, heartbeat,
graceful stop; launch: forwarded addresses only with `TRUST_PROXY=1` from a loopback peer, the per-address cap behind
the proxy, 100 players behind one address with the default caps, the attempt burst and refill). Every test stops the
server it starts (core tests run with ambient players off unless they test them).

## Load test

```sh
npm run loadtest                                  # 300 clients, 120 s, starts its own server on 127.0.0.1:8520
node server/loadtest/run.js --clients 300 --duration 120 --cluster 50 --out report.json
node server/loadtest/run.js --url ws://127.0.0.1:8510/ws --pid <server pid>   # against a running server
```

Without `--url` the script starts `server/index.js` as a child process with `MAX_PER_IP=<clients+20>`,
`MAX_CONNECTIONS=max(400, clients+50)`, `CONNECT_BURST=max(150, clients+20)`, `STATS_ENABLED=1`, `QUIET=1` (all 300
clients come from 127.0.0.1, so the per-address limits must be raised for the test; a server you start yourself for
`--url` needs the same, e.g. `MAX_PER_IP=400 CONNECT_BURST=400 STATS_ENABLED=1 npm run server`). Ambient players and the
chat stream are **on** (`AMBIENT=1`, `AMBIENT_SEED=<--seed>`, `AMBIENT_WEATHER=0` so the test makes no outside request);
`--no-ambient` turns them off. `DATA_DIR` is a fresh temporary directory (removed at the end) unless you set it. The
report's first lines give the ambient count at the start and end of the measured window. It samples the server's CPU and RSS from `/proc/<pid>/stat` once a
second, ramps the clients up over 6 s, waits 3 s, then measures until the duration ends. Durations above 120 s are
refused unless `LOADTEST_LONG=1` (safety cap for shared hosts).

Bots: `--cluster` (default 50) of them walk within 60 m of the Quad spawn (140, 507), the rest roam the campus box;
walk / run / bike / horse at controller speeds, heights from `public/data/terrain.bin`, state at 10 Hz, an emote every
15–45 s, a phrase every 30–90 s, a level-up every 90–240 s, random looks (Part E styles, classes, colourways, banners).

Report (JSON on stdout, `--out` writes it to a file, then a table): server CPU % of one core, RSS, tick duration
p50/p99/max, server messages/s and payload bytes/s, per-client bytes/s in and out (measured on the clients, WebSocket
payload, without framing and TCP/IP), snapshot sizes, corrections, rate drops, violations, closed connections, host
load average.

Bots only (for the browser draw-call test, no report, until Ctrl-C):

```sh
node server/loadtest/run.js --bots-only --bots 50                 # own server on 127.0.0.1:8521
node server/loadtest/run.js --bots-only --bots 50 --url ws://127.0.0.1:8510/ws   # an existing server (needs MAX_PER_IP >= 51)
```
then open the game with `?server=ws://127.0.0.1:8521/ws` (the page's origin must be in `ALLOWED_ORIGINS`, which the
child server inherits from your environment).
