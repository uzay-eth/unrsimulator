# Shared campus: protocol and module contracts (M2, FROZEN 2026-12-01 01:15 PST)

Constants, lists, the binary snapshot codec and validators live in `shared/protocol.js` (one file, imported by the
server and the client). Changes are additive and go through the lead.

## Ownership (one writer per path)

| path | writer |
|---|---|
| `shared/`, `docs/PROTOCOL.md`, `docs/ENGINE-API.md`, `pipeline/`, `public/data/`, `src/engine/`, `src/main.js`, `src/config.js`, `index.html`, `package.json`, `vite.config.js`, `tools/`, `RESULT-M2.md`, `THIRD-PARTY.md` | lead |
| `server/index.js`, `server/core/`, `server/loadtest/` | S1 presence server |
| `server/chat/`, `server/admin/`, `server/lists/`, `docs/SAFETY.md` | S2 chat, auth, safety |
| `src/net/` | C1 client presence |
| `src/ui/` | UI |
| `src/npc/`, `docs/NPC-FACTS.md` | NPC |
| `src/avatar/`, `src/atmosphere/` | Neon A (bike, emote poses, moonlit night) |
| `src/landmarks/` | Neon B (walkable stadium, historic hall roofs, entrances) |
| `src/world/` | W (lamps, windows, generic building detail, labels) |
| `docs/HOSTING.md` | R (research) |

Children never run git commands that write; the lead commits. New npm dependencies only through the lead
(`ws` is already installed; `node:sqlite` is built into Node 24 and needs no dependency).

## Transport

- One WebSocket endpoint `GET /ws` and one health endpoint `GET /health` (JSON: `{ok, players, uptimeS, version, chat, pm}`)
  on one HTTP server. `npm run server` starts it. Config only by environment variables:
  `HOST` (default `127.0.0.1`), `PORT` (default `8510`), `ALLOWED_ORIGINS` (comma list; default `http://127.0.0.1:5173,http://127.0.0.1:4173`),
  `MAX_CONNECTIONS` (default 400), `MAX_PER_IP` (default 8; 120 since the launch, see below), `CHAT_ENABLED` (default `0`), `PM_ENABLED` (default `0`),
  `DATA_DIR` (default `server/data`, git-ignored), `ADMIN_TOKEN` (no default: admin HTTP disabled when unset),
  plus S2's auth/mail variables (documented in `docs/SAFETY.md`).
- Text frames are JSON objects with a string field `t`. Binary frames are server-to-client snapshots only
  (`encodeSnapshot`/`decodeSnapshot`). A client frame larger than `MAX_FRAME_BYTES`, a binary client frame, invalid JSON or an
  unknown `t` counts as a violation; repeated violations close the connection. Errors to clients are `{t:'err', code}`
  with a short code, never a stack trace.
- Heartbeat: the server pings every 15 s and closes connections that miss two pongs or send nothing for 120 s.

## Client to server

| t | fields | notes |
|---|---|---|
| `hello` | `v` (=1), `look` (validLook), `resume?` (string ≤ 64, opaque token from `welcome`), `auth?` (string ≤ 128, account session token from S2) | first message; anything else first closes the connection |
| `s` | `p: [x, y, z, heading, speed, state]`, `seq` (int) | 10 Hz while playing. Server checks `validState`, then clamps movement: distance since the last accepted state ≤ `MAX_SPEED * dt + SPEED_SLACK` unless a teleport is pending |
| `tp` | `to: [x, z]` | announces a search teleport; the next `s` may jump to within 30 m of `to`; at most one per `TELEPORT_COOLDOWN_MS` |
| `look` | `look` | avatar change (rate-limited: 1 per 2 s) |
| `em` | `e` (one of `EMOTES`) | rate-limited (1 per s, burst 3) |
| `ph` | `i` (index into `PHRASES`) | rate-limited (1 per 2 s, burst 3) |
| chat / pm / auth / moderation | see S2 section | rejected with `{t:'err', code:'disabled'}` when the switch is off |

## Server to client

| t | fields |
|---|---|
| `welcome` | `id` (u16), `name`, `resume` (token), `features: {chat, pm}`, `tick` (=TICK_HZ), `serverTime` (ms), `count` |
| binary snapshot | entries for other players near you every tick, far players every `FAR_EVERY` ticks; never yourself |
| `join` | `id`, `name`, `look` (sent for every player the first time it enters your snapshots, and on `look` change) |
| `leave` | `id` |
| `em` | `id`, `e` |
| `ph` | `id`, `i` |
| `count` | `n` (players online, at most every 2 s) |
| `features` | `chat`, `pm` (runtime toggles by the admin tool) |
| `err` | `code` (`rate`, `invalid`, `disabled`, `full`, `banned`, `origin`, `auth`, ...) |

Positions in snapshots are the server's accepted positions (after clamping), so a forged jump is corrected for everyone,
including the sender: the client snaps back if its own accepted position (sent as `{t:'you', p:[x,y,z]}` only after a
correction) differs by more than 5 m.

## Server module interface (S1 core <-> S2 chat)

`server/core` builds a `hub` and loads `server/chat/index.js` if it exists:

```js
// server/chat/index.js (S2)
export function createChat(hub, env) -> {
  handles: ['chat', 'pm', 'block', 'unblock', 'mute_self', 'report', 'auth_start', 'auth_code', 'auth_logout', 'pm_pref', 'history'],
  onMessage(conn, msg),        // called by core for msg.t in `handles`, after size/JSON/rate checks of core
  onHello(conn, msg),          // before welcome: may set conn.account from msg.auth, may refuse (return {code}) for bans
  onLeave(conn),
  features() -> { chat: bool, pm: bool },
  close(),
}
```
`hub` (S1) provides: `hub.conns` (Map id -> conn), `hub.send(conn, obj)`, `hub.broadcast(obj, filter?)`,
`hub.nearby(conn, radius) -> conn[]`, `hub.kick(conn, code)`, `hub.setFeatures({chat, pm})` (broadcasts `features`),
`hub.route(method, path, handler(req, res))` for extra HTTP routes (e.g. admin), `hub.log(event, data)`.
`conn` fields: `id`, `name`, `ip`, `origin`, `look`, `pos {x,y,z}`, `account` (null for guests; S2 sets
`{id, displayName?}`), `meta` (free object for S2).

## Client net API (C1 `src/net/index.js`, used by the engine and the UI)

```js
export function createNet(ctx, { url, look }) -> net
net.state            // 'off' (no url) | 'connecting' | 'online' | 'retrying'
net.selfId, net.name, net.count, net.features   // {chat:false, pm:false} until welcome says otherwise
net.connect(); net.close()
net.sendState(player)            // engine calls every frame with ctx.getPlayer() + state; net throttles to STATE_HZ
net.teleport(x, z)               // engine calls before a search teleport
net.emote(name); net.phrase(index); net.setLook(look)
net.update(dt, camera)           // interpolation (render ~120 ms behind), remote avatars, markers, bubbles
net.players                      // Map id -> {id, name, look, x, y, z, heading, mode, speed, lastSeen}
net.on(event, cb) -> off()       // events: 'state', 'count', 'features', 'join', 'leave', 'emote', 'phrase', plus S2 chat events
// chat (only meaningful when features allow): net.chat.send(channel, text), net.chat.pm(toAccountId, text),
// net.chat.block(id), net.chat.unblock(id), net.chat.report({playerId?, msgId?, reason}), net.chat.setPmPref('everyone'|'nobody'),
// net.auth.start(email), net.auth.code(email, code), net.auth.logout(), net.auth.account
```
Remote players: nearest `NEAR_RENDER` (24 high quality, 12 low) as full avatars via `createAvatar(ctx, look)` with
`update(dt, {speed, vy, grounded, mode, running, t, emote})`, the rest as one instanced marker mesh (1 draw call).
Names and bubbles: drawn by `src/net` on the `#net-overlay` canvas (text via `fillText`, never HTML).

URL: `?server=ws://host:port/ws` (runtime) overrides `import.meta.env.VITE_PRESENCE_URL` (build time); neither set means
offline (`net.state = 'off'`), and the game is exactly the Milestone 1 game.

## S2 chat messages (only when the switch is on)

Client to server: `chat {ch:'campus'|'near', text}`, `pm {to: accountPublicId, text}`, `block {id}`, `unblock {id}`,
`report {playerId?, msgId?, reason}`, `auth_start {email}`, `auth_code {email, code}`, `auth_logout {}`,
`pm_pref {from:'everyone'|'nobody'}`, `history {ch}`.
Server to client: `chat {ch, id, from:{id, pid, name}, text, ts}`, `pm {id, from:{pid, name}, to:{pid}, text, ts}`,
`auth {state:'code_sent'|'signed_in'|'signed_out'|'error', token?, account?:{pid, name}, code?}`, `blocked {ids}`,
`sys {text}` (e.g. the "chat is logged" banner, sent on join to the chat), `history {ch, items}`.
`pid` is a public account id (random, not derived from the email). Exact payloads are S2's to finalise in
`docs/SAFETY.md` §Protocol; C1 and UI read them from there.

## Part E additions (2026-12-01 02:05 PST, additive)

- `shared/protocol.js`: `STYLES`, `CLASSES` (warden, pathfinder, sage, mender — our own names), `COLORWAYS` (4),
  `BANNERS` (the 13 UNR colleges and schools from https://www.unr.edu/about/colleges-schools, read 2026-12-01; plain
  names, our colours), `NO_BANNER = -1`, `MAX_LEVEL = 60`, `LEVEL_UP_MIN_MS`, `validLevel`. `validLook` now also returns
  `style`, `cls`, `colorway`, `banner` (optional on input, defaults to the student look and no banner).
  `MODE.horse = 3` (state bits 0-1 may now be 3).
- Client to server: `hello` gains `level` (int; the server clamps to `1..MAX_LEVEL`); new `lv {level}` when the player
  levels up (the server accepts only `old + 1`, at most one per `LEVEL_UP_MIN_MS`, else ignores it and keeps the old value).
- Server to client: `join` gains `level`; new `lv {id, level}`; `count` gains optional `banners: {[bannerIndex]: n}`.
- Horse speeds stay under `MAX_SPEED` (walk 3.6, canter 8, gallop 12 m/s). (2026-12-04: the bike and the horse are gone from the game; an old client may still send mode bits 2 and 3, they are accepted and relayed as walk or run, see `footState`.)

## Change after the M2 security review (2026-12-01 02:40 PST)

- A forbidden `Origin`, a full server (`MAX_CONNECTIONS`) or too many connections from one IP (`MAX_PER_IP`) are refused
  with a plain HTTP `403` / `503` (`Retry-After: 20`) **before** the WebSocket upgrade. Clients no longer receive
  `{t:'err', code:'origin'|'full'}`; the browser sees a failed connection (close 1006) and the client backs off normally.
- A connection the server closes is dropped from the counts at once and ignores every later frame; a peer that does not
  answer the Close frame is terminated after 1 s.
- `{t:'you'}` corrections are applied by the client only when the server position differs by more than 5 m.
- Clients keep their session token per server origin and send it only to that origin; a `?server=` override is
  honoured only in dev builds or for loopback/private addresses.
- `err` close codes 4002 (banned) and 4003 stop the client from reconnecting.

## Launch additions (2026-12-01, additive; docs/LAUNCH.md)

- `features` is `{chat, pm, stream}` everywhere (`welcome.features`, the `features` message, `/health`): `stream` is the
  ambient chat stream (env `AMBIENT_CHAT`, default 1). S2 message types pass the core gate when any of the three is on.
- `welcome` gains `weather?`: the server's own weather reading `{code, tempC, windKmh, cloud}` (WMO code, °C, km/h,
  cloud 0..1), left out when the server has none. Server to client: `{t:'weather', code, tempC, windKmh, cloud}` when the
  reading changes (to every player). Browsers in production builds never fetch weather themselves.
- Ambient players (server-simulated, `server/ambient/sim`) are ordinary entries for the protocol: ids from the same
  allocator, list names unique among everyone online, `validLook` looks, levels 1..40, in snapshots, `join`/`leave`,
  `lv`, `count {n, banners}` and `/health players`, `em`/`ph` with the same recipients and limits. Nothing on the wire
  marks them. Entity ids are drawn at random from the free u16 ids (1..65535; a freed id rests 10 min before it can be
  drawn again), never in sequence; snapshot entries and `join` frames come in an order shuffled every tick (launch
  review, Neon H1). `block`/`unblock {playerId}` answers `{t:'blocked', ids}` for every player kind (Neon H2).
- Connection limits: `MAX_PER_IP` default **120** (a lecture hall or dormitory behind one NAT address), new
  `CONNECT_RATE` (default 5 upgrade attempts per address per second) and `CONNECT_BURST` (default 150), answered HTTP 429
  past the bucket. `MAX_CONNECTIONS` (400) still bounds the total.
- `TRUST_PROXY=1` takes the visitor address from `X-Real-IP` (else the last `X-Forwarded-For` hop), and **only** when the
  TCP peer is loopback (127.0.0.0/8, ::1): the reverse proxy on the same machine. Any other peer is its own socket address.
  A forwarded header that is present but not a usable address (junk, loopback, unspecified, link-local) makes the
  request the shared non-local visitor `unknown` (needs `Origin`, one cap), never the loopback peer.

## Hunt additions (2026-12-01, additive; docs/HUNT.md, server/hunt by HS)

Contract: `docs/HUNT.md`; catalogue and constants: `shared/hunt.js`. Server: `server/hunt/` (spots, delivery, pickups,
bags, season, log). Every rule is checked on the server; a client that lies gains nothing (cheat tests:
`server/hunt/hunt.test.js`, `season.test.js`, `integrity.test.js`).

- `hello.bag` (optional): the guest bag token the client stored for this server origin. Accepted only as 22 characters
  `[A-Za-z0-9_-]`; a missing, malformed or retired (already merged into an account) token gets a new bag and
  `welcome.bagToken`. A well-formed unknown token simply names a new empty bag (nothing is stored until its first pickup).
- `welcome.hunt` = `{on, season: {id, start, end, rule, text} | null, bag}` (`start`/`end` ISO strings; `rule`
  `points|first`; `text` verbatim from `SEASON_TEXT`, empty by default). `welcome.bagToken` when a new guest bag was made.
- `features` gains `auth` (everywhere `features` appears): sign-in works (chat, PMs or `AUTH_ENABLED` on). With
  `AUTH_ENABLED=1` and chat and PMs off, `auth_start`/`auth_code`/`auth_logout` work and every other S2 message keeps
  answering `disabled`.
- Server → client `{t:'hunt', on, season, bag, bagToken?}` mid-session when the connection's holder changes: after a
  sign-in (the guest bag has moved into the account), after a sign-out (a fresh guest bag; store the `bagToken`), and for
  a second tab whose guest bag was merged by the first tab's sign-in. It is preceded by `finds {add:[], del:[every k]}`
  and followed by fresh `finds` once the travel rule below is met again (a sign-in or sign-out is a jump). HF6: after a
  sign-out, and on a tab whose guest bag was merged, the tab is its new bag's only connection and scores at once from
  where it is (before, it got no `finds` until a reload).
- **One scoring connection per holder** (account or guest bag): the connection that attached to it most recently (its
  `hello`, or a sign-in on a live tab) **and has sent a state** (HF5, review N4-3: a tab takes the lease at its first
  accepted state, unless a newer tab already holds it; a sign-in on a live tab takes it at once). Only it gets `finds`
  and may pick. The holder's other connections (tabs) still get `bag` and `standing`; when they lose the lease they get
  `finds {del: every k}`, and their picks answer `tab`. When the scoring connection leaves, the most recently attached
  remaining tab with a position takes over, as a jump at its position, judged against where the holder was like a
  reconnect (a hop; farther than legal reach a teleport for the holder). Only the lease connection's states count as
  the holder's path. HF6: inside the holder's teleport cooldown a tab that takes over (or signs in) farther than legal
  reach from where the holder was is moved back there with a `you`; within reach it keeps the holder's remaining
  movement credit, not a fresh burst. A `tp` a connection reserved before it joined a holder is void.
- **Travel rule** (finds and picks): after a jump — the connection's first state, an accepted teleport, taking over the
  scoring lease, more than 2 s in all spent more than 2.5 m above the floor since the last jump (only 1 s standing on a
  floor resets it), or an accepted state the path checks fail — the connection gets no `finds` (every `k` it held is
  withdrawn) until its accepted position has been at least 20 m in a straight line from the jump point **and** 1.5 s
  have passed. A zig-zag on the spot does not count. Finds then arrive without another state when the time is up.
- **Path checks** (HF4, `server/hunt/vertical.js`, `server/hunt/geometry.js`; docs/SAFETY.md §11.2): every accepted
  state and the segment from the previous one, against the solids the client collides with (terrain, every landmark
  collider, every building collider). A state or segment inside a solid, more than 0.5 m under the terrain, higher above
  the last state on a floor than a jump onto a ledge (1.99 m, less once the jump must be coming down), or lower than
  gravity allows from it, is a jump with the support back at the floor a spawn stands on. HF5: the support is only
  ever earned by walking or jumping up from it (a spawn, teleport, handoff or sign-in on a roof or the stand's top rows
  stands on nothing up there); in the air the feet may be at most 1.44 m above it (1.99 m when landing on a ledge),
  more than 0.7 m up for at most 1.2 s, and a flight over a deep floor is bounded by its distance (~12.9 m level).
  After a reporting gap a jump is dated from the latest plausible takeoff and a segment through a solid passes when a
  way round fits in the time. HF6: a state more than 0.5 m above the floor under it is in the air wherever the
  support was; its height is bounded by gravity from the last floor it stood on, or within a jump of a floor under its
  path it may have touched between states (at most 1.2 s of that in all before it is seen on a floor); a way round a
  solid is searched round the corners of the solids near it, over a floor, within a bounded budget. HF7: a bounce
  (down, then up again) is a landing, and the support comes down to its floor; a floor under the path explains the feet
  only within a jump bounded by the distance flown after it, and only if the body can come down on it from the previous
  state; a way round is searched only with the full budget (else the straight line stands: a foul) and only by the
  holder's scoring connection (a guest within its address's cap), on budgets kept apart for accounts and guests; it is
  `UNVERIFIED-DETOUR` only when a real candidate was left untried, and a reconnect's first state records it too. HF8:
  vertical motion obeys energy conservation from the last state seen on a floor: at most a jump above it, going up at
  most what a jump from it leaves at that height, and below its level only coming down; a drop adds no upward speed,
  only a landing under the path gives a new jump, and a landing no state saw lowers the support (never raises it) and
  resets no air or hover time (only a state within 0.5 m of a floor does). A way round a solid past the search's caps
  is tried from where the search got to: none clear is a foul, not unsure. The floor is the terrain or
  the highest collider top at or just below the feet: the stadium rows, Lawlor's staircases and terrace and the
  Knowledge Center's arcade steps are floors like any other. Nothing is sent for a failed check: the finds go, the pick
  answers `gone` (or `air`).
- **Reconnects** (HF2, review N4; HF3, review Codex 5): the first state of a new connection of a holder (account, or
  guest bag by its token) is compared with where that holder's scoring connection last was (only the tab holding the
  lease moves that place; a secondary tab's teleport does not). Within legal reach of it (the movement credit left
  there + 18 m/s × the time since) the connection starts where it says, and its movement budget starts with that reach
  minus the distance (at most one 20.5 m burst), not a fresh one: reconnecting never adds ground. Farther, it is a
  teleport for the holder: every connection of the holder then waits `TELEPORT_COOLDOWN_MS` before a `tp` (answered
  `err rate m:tp`), and a second such reconnect within `TELEPORT_COOLDOWN_MS` of the holder's last teleport starts
  where the holder was (the state is budgeted from there and answered `you`). Every reconnect is a jump (travel rule);
  within reach, its first state is also checked as one step from the holder's place, in 3D (HF4, review R2). HF5
  (review N4-2): the holder has one place, and its teleport cooldown is checked first: inside it a new connection starts
  at the place whatever it claims (an honest reconnect where the player was is not corrected). A first state within 8 m
  of The Quad's point on the spawn floor is a page reload whatever its distance: a note, never a hop; farther than
  legal reach also the holder's teleport. A **sign-in on a live tab** is a reconnect of the account: it takes the
  account's cooldown (its `tp` answered `err rate m:tp` inside it), is judged against the account's place (inside the
  cooldown and beyond reach it is moved back there with a `you`), starts a jump, and its guest walking is not the
  account's path.
- **Teleports per holder** (HF3, HF4): a landing in any tab of a holder voids the `tp` reservations of its other tabs
  (their landing state is then budgeted like any other and answered `you`), and a new connection takes the holder's
  cooldown at hello: a `tp` it sends before its first state, inside the holder's cooldown, is answered `err rate m:tp`. An honest reconnect
  resumes where the player was; a page reload starts at The Quad (or `?at=`), which is a teleport at most once per 2 s.
- At most 8 guest connections per address (IPv4, or IPv6 /64; `HUNT_GUESTS_PER_IP`) get `finds` at once; more get none
  until one leaves (sign in to play from more tabs: an account has one scoring tab anyway).
- Server → client `{t:'finds', add:[{k, kind, set?, x, y, z}], del:[k]}`: only spots available to this holder within
  `HUNT_SEE_M` (40 m, horizontal) of the **server-accepted** position, checked after every accepted state (at least every
  1.5 m or 1 s) and every 5 s; withdrawn beyond 44 m or when no longer available. `k` is random per connection and per
  appearance (never the spot id, different on every connection). `kind` is one of the 8 kinds or `set:<setId>` with
  `set: <setId>`. Coordinates are rounded to 0.1 m.
- Client → server `{t:'pick', k}`. Answers `{t:'got', k, kind, set?, piece?, n, points, bag, unlocked?}`
  (`n` = how many of that kind the bag now holds, `points` = bag points this pickup added including set and
  "everything" bonuses; `bag` = the **whole** bag, the same snapshot as the `bag` message: replace the bag with it;
  `unlocked` = the unlocks this pickup opened) or `{t:'err', code:'pick', why, k}`:
  - `gone`: `k` is not visible to this connection (another connection's token, a replay, a guess, a spot id) or the
    find is no longer available to this holder;
  - `far`: the accepted position is more than 2.5 m (horizontal) or 3 m (vertical) from the find. A pick sent while the
    accepted position is within 8 m waits up to 1.5 s for later accepted states to come within reach, then answers;
  - `teleport`: the travel rule is not met yet (rare in practice: a jump withdraws every `k`, so a stale one answers
    `gone`);
  - `air`: the accepted position is more than 2.5 m above the floor under it (the terrain or a collider top at the
    feet), or has been for more than 2 s in all since the last jump;
  - `tab`: another connection of this holder (a newer tab) is the scoring one; this one gets no finds;
  - `rate`: more than 2 picks per second for this holder (all hunt messages together: 4/s, burst 10, in the hub);
  - `off`: `HUNT_ENABLED=0`.
- Server → nearby clients `{t:'fx', id, e:'pick', kind, x, y, z}` for every pickup by anyone, real or ambient, to every
  other player within 40 m (`HUNT_SEE_M`) **of the spot** (`x/y/z` = the picker's accepted position, within reach of
  the spot): nobody learns where a find was from farther than they could see it. The same message for both.
- `{t:'bag'}` → `{t:'bag', bag}`. `{t:'standing'}` → `{t:'standing', season, top:[{rank, name, points, sets, at,
  complete?}], me}` (`season: null, top: []` without a season; `me` null for guests, `{rank:null, points:0, …}` for an
  account without points or not eligible; at most 20 rows; recomputed at most every 2 s). Only eligible accounts are
  listed (not banned, not excluded: `server/hunt/eligibility.js`, the same rule as every admin command). Rule
  `points`: everyone listed is ranked. Rule `first`: only accounts that completed everything are ranked (by completion
  time); the others follow with `rank: null`, so nobody is rank 1 while nobody has completed.
- Server → everyone `{t:'season', on, season}` when a season starts or ends.
- Bag snapshot: `{items:{kind:n}, found:[{kind, set?, piece?, place, ts}] (newest 200), sets:{setId:{have:[5 bools],
  done}}, unlocked:[unlock ids], points, seasonPoints}`. `place` is the named place nearest the spot, never coordinates.
  `sets` shows the current season's pieces (all-time pieces before any season has started).
- `look` (hello and updates): fields the holder has not unlocked (`colorway` 4/5, `saddle` 0..2, `trim` 1) are reset to
  their defaults before the look is stored or sent to anyone.
- `pick`, `bag`, `standing` answer `{t:'err', code:'disabled'}` when the server runs without `server/hunt`.

## Broom Master additions (2026-12-08, additive; docs/designs/broom-master.md, server/broom)

Only on a server with `BROOM_UPGRADES=1`. Without it no `broom_*` frame is answered (the hub treats them as unknown) and
the broom relay's frames are byte for byte what they were. The names and limits are in `shared/broom.js`.

Client to server (JSON, at most 256 bytes a frame, 2 a second per connection with a burst of 4; `req` is 8 to 29 of
`[A-Za-z0-9_-]`, fresh for every action):

| frame | meaning |
|---|---|
| `{t:'broom_hello'}` | answered with `broom_cfg` and then `broom_state`, always |
| `{t:'broom_buy', req, wood}` | buy a wood (its price in Wolf Bucks and finds), at +0 |
| `{t:'broom_up', req, wood, lv, fails, kind}` | one upgrade press; `lv` and `fails` are what the player was shown, `kind` the find kind to pay with |
| `{t:'broom_equip', req, wood}` | ride an owned wood (free) |

Server to client:

| frame | when |
|---|---|
| `{t:'broom_cfg', on, v:1}` | at join, before the state on every hello, and within 5 s of the Master opening or closing |
| `{t:'broom_state', ok:true, eq, owned:{<wood>:{lv,f}}, wb, finds:{<kind>:n}}` | on hello, after every action (to every tab of the holder), within 1 s of a holder change. The starter wood has no entry in `owned` before its first press. |
| `{t:'broom_state', ok:false, why}` | `why` is `guest` (no account), `wait` (the sign-in is still being applied) or `closed` |
| `{t:'broom_result', req, ok:true, act, wood, ...}` | the answer to buy, up (`from`, `to`, `outcome` of `up`, `stay` or `drop`, the rolls `r1`, `r2` and what they needed, `need`, `drop`, in 1/10000) and equip |
| `{t:'broom_result', req, ok:false, code, ...}` | a refusal: `closed`, `wait`, `guest`, `rate`, `bad_args`, `flying`, `not_owned`, `owned`, `max_level`, `stale`, `not_enough_silver`, `no_finds` (with `kind`, `need`, `have`), `stale_req`, `internal` |

A `req` the server already handled is answered with the stored result: nothing is charged or rolled twice.

The broom relay's "on" frame gains two optional fields: `{t:'broom', id, on:true, w, lv}`, the wood's index (0 to 5, the
order of `WOODS` in `shared/broom.js`) and the level (0 to 9). They are left out for the plain starter at +0, and by a
server without the switch. A client that does not know them ignores them.

## Professor Errands additions (2026-12-09, additive; docs/designs/professor-errands.md, server/errands)

Only on a server with `PROF_ERRANDS=1` (needs `YEAR_ENABLED=1` and `ECON_ENABLED=1`). Without it, `server/core/hub.js`
answers `errand_hello`, `errand_accept`, `errand_handin` and `errand_abandon` with `{t:'err', code:'disabled', m:<type>}`
(zero violation score). The names, constants and strict validators live in `shared/prof-errands.js`.

Client to server (JSON, at most 256 bytes a frame, 2 a second per connection with a burst of 4; `req` is 8 to 28 of
`[A-Za-z0-9_-]`, prefixed `pe:` in `econ_requests`):

| frame | meaning |
|---|---|
| `{t:'errand_hello'}` | answered with `errand_cfg` and `errand_state` |
| `{t:'errand_accept', req, profId, slot, day, errandId}` | accept one of today's 3 daily offers from `profId` (grounded, `<= 16 m`, walked since teleport); grants a bound quest parcel in the Bag for delivery errands |
| `{t:'errand_handin', req, profId, giverId, errandId}` | hand in the specific active errand at `profId` (recipient for `deliver_prof`, giver for `deliver_place`/`check`/`bring`); pays `30/40/50 XP` (`0` credits), `+5 WB` on the first 3 hand-ins per Reno day (`+15 WB/day` max), and a 25% bound department Skill Book roll |
| `{t:'errand_abandon', req, profId}` | abandon the active errand from `profId` and remove its bound quest parcel (permitted for visitors too) |

Server to client:

| frame | when |
|---|---|
| `{t:'errand_cfg', on, v:1, now, day}` | on hello |
| `{t:'errand_state', who, day, paidToday, paidCap, offers, active, doneToday}` | on hello, after any mutation (to all live tabs of the holder), on holder/auth change, on arrival, and at Reno midnight |
| `{t:'errand_result', req, ok, code?, act?, errandId?, giverId?, itemKind?, xp?, silver?, bookKind?, bookPending?}` | answer to accept, handin, or abandon (replayed by `req` without double-charging or double-granting) |
| `{t:'errand_event', kind:'arrived', giverId, errandId, place}` | emitted once the holder stands on foot (`<= 22 m`, `>= 2 s`, walked since teleport) at a `deliver_place` or `check` destination |
