# Hunt contracts (FROZEN by the lead; changes only through the lead)

Brief: `docs/BRIEF-HUNT.md`. Launch contracts still hold (`docs/LAUNCH.md`, `docs/PROTOCOL.md`, `docs/SAFETY.md`).
Words never used anywhere in the interface or the build: prize, money, dollars, USD, WolfBucks, Wolf Card, win, winner,
reward (in the sense of money), gift card, raffle, contest. Season text is a server setting, empty by default.

## Ownership (one writer per path)
| path | writer |
|---|---|
| `docs/HUNT.md`, `docs/BRIEF-HUNT.md`, `shared/` (incl. `shared/hunt.js`), `src/net/`, `src/engine/`, `src/main.js`, `tools/`, `RESULT-HUNT.md`, `shots/hunt/`, `docs/SIGNIN-OPTIONS.md` | lead |
| `server/hunt/**`, hooks in `server/core/` and `server/chat/` for the hunt, `server/admin/` hunt commands, `server/ambient/sim/` (bots collecting), `server/README.md`, `docs/PROTOCOL.md` hunt section | HS (server) |
| `src/hunt/` except `src/hunt/art.js` | lead (client hunt logic; "HC" below means the lead) |
| `src/hunt/art.js`, `src/avatar/` (saddle cloth), `src/costume/` (new colourways) | Neon H (art) |
| `src/ui/` | UI |
| `deploy/` | lead (small: env and README) |

## Catalogue (`shared/hunt.js`, lead; server and client import it)
Kinds (`KINDS`), each `{ id, name, tier, points, sprite }`:
- common (1 point, come back every Reno day, many spots): `leaf` Autumn Leaf (lawns and tree rows), `pebble` Lake Pebble
  (Manzanita Lake shore), `cone` Pine Cone (conifer edges, far corners), `crane` Paper Crane (courtyards and entrances).
- rare (5 points, come back every Monday, few spots, take effort): `feather` Silver Feather (the top rows of the stadium
  stands), `lens` Stargazer Lens (around the planetarium), `compass` Brass Compass (the far edges of campus), `postcard`
  Old Postcard (one per landmark).
- set pieces (3 points each, once per season, five per set, placed inside the set's part of campus): sets (`SETS`):
  `quad` Quad Keepsakes, `lake` Lakeside, `hill` North Hill, `arts` Arts Row, `fields` Fields and Stands.
  Completing a set: +10 points and an unlock (`UNLOCKS`): `quad` → colourway 4 "Twilight", `lake` → broom scarf 0
  "Lakeside" (the `saddle` field of a look), `hill` → broom scarf 1 "Sagebrush", `arts` → colourway 5 "Desert Bloom", `fields` → banner trim
  "gold". All five sets plus one of each rare kind = "everything" (+25, broom scarf 2 "Silver").
- Looks: `validLook` gains `saddle` (-1 none, 0..2) and `trim` (0 none, 1 gold); `colorway` range becomes 0..5. The server
  clamps any look field the holder has not unlocked to its default (a client cannot wear what it did not earn).

## Spots (server only; never sent in full)
- The server generates the season's spots deterministically from `HUNT_SEED` and the world (`server/ambient/sim/world.js`
  places, footpaths, lawns, water edge, stadium stands, building footprints): walkable ground only, never inside a building
  or water, reachable on foot. Common: about 40 spots per kind. Rare: about 6 per kind (postcard: one per landmark).
  Set pieces: 5 per set at fixed spots in that part of campus.
- Availability is per holder: a pickup takes the spot away for that holder only (no griefing, nothing to camp). Common
  spots come back at Reno midnight, rare ones on Monday 00:00 Reno, set pieces never within a season.
- `node server/admin/cli.js hunt-spots` prints the full table (for local operators only).

## Protocol (additive; `docs/PROTOCOL.md` hunt section by HS)
- `hello.bag` (optional): the guest bag token from the client's storage (opaque, 22 chars). `welcome.hunt` =
  `{ on, season: { id, start, end, rule, text } | null, bag: <bag snapshot> }`; `welcome.bagToken` when a new guest bag was
  made (the client stores it per server origin, like the session token).
- Server → client `{t:'finds', add:[{k, kind, x, y, z}], del:[k]}`: only spots available to this holder within
  `HUNT_SEE_M` (40 m) of the server-accepted position; `k` is an opaque per-connection token (random, never the spot id).
- Client → server `{t:'pick', k}`. Server answers `{t:'got', k, kind, set?, n, points, bag: <delta>, unlocked?: [...] }` or
  `{t:'err', code:'pick', why}` (`far`, `gone`, `teleport`, `rate`, `off`). Rules: `k` currently visible to this connection;
  the server-accepted position (movement-validated) within 2.5 m horizontally and 3 m vertically; at least 20 m moved on
  foot or mount since the last teleport; at most 2 picks per second; the season (or the always-on free hunt) is on.
- Server → nearby clients `{t:'fx', id, e:'pick', kind}` for every pickup by anyone, real or ambient, within 60 m (the same
  message for both: nothing tells them apart).
- `{t:'bag'}` → `{t:'bag', bag}`; `{t:'standing'}` → `{t:'standing', season, top:[{rank, name, points, sets, at}], me}`.
- Bag snapshot: `{ items: {kind: n}, found: [{kind, set?, place, ts}] (newest 200), sets: {set: [have flags]},
  unlocked: [...], points, seasonPoints }`. `place` is the named place nearest the spot, never coordinates.

## Holders, sign-in and the standing
- A holder is a signed-in account or a guest bag. Guest bags live in the server store keyed by a hash of the bag token,
  expire after 60 days unused; at sign-in the guest bag merges into the account once (items, finds, sets, unlocks), and the
  token is retired.
- Sign-in without chat: env `AUTH_ENABLED` (default 0) allows `auth_start`/`auth_code` while chat and PMs stay off. The
  mail sender question stays held (docs/SIGNIN-OPTIONS.md); the test server uses the dev echo.
- **The standing contains signed-in accounts only.** Points count from pickups made while signed in during the season
  (guest pickups move into the bag but never score). Ambient players have no holder, no bag rows, no pickup rows: they can
  never appear in, be counted in or be ahead in the standing (enforced by the query and by a test).
- Season settings: `SEASON_ID`, `SEASON_START`, `SEASON_END` (ISO), `SEASON_RULE` = `points` (most points at the end,
  earlier time reaching the final score breaks ties) | `first` (first to complete everything, by time), `SEASON_TEXT`
  (empty by default; shown verbatim). Outside a season the hunt still runs (bag, sets, unlocks), no standing.
- Pickup log (signed-in holders, and guests for later merge): time, spot, kind, accepted position, path since the previous
  pickup (distance travelled from accepted positions, duration, teleports, max and mean speed, downsampled polyline of at
  most 200 points), connection id, IP hash, session. `node server/admin/cli.js hunt-report --pid <pid>` prints one report per
  account with flags (speed over the controller's limit, pickups right after teleports, many IP hashes, impossible gaps).

## Ambient players
- They pick up common finds on their walks (the sim decides; they never use the pickup message), other clients see the same
  `fx` as for a player. They have no bag, nothing is stored for them.

## Keys
- H: help panel. R: horse (was H). I: bag. Toolbar and touch keep a horse button; every hint naming H for the horse changes.

## Client seams (frozen)
- **net (lead, `src/net/`)**: `net.hunt` = `{ on, season, bag, finds: Map(k -> {k, kind, set?, x, y, z}), pick(k) -> bool,
  requestBag(), requestStanding() }`; events through `net.on`: `'hunt'` (welcome), `'finds'` ({add, del}), `'got'`, `'pickErr'`,
  `'fx'` ({id, kind, x, y, z} of anyone's pickup nearby, ambient or real), `'bag'`, `'standing'`. The guest bag token is stored
  per server origin like the session token. Remote look keys include `saddle` and `trim`.
- **hunt logic (HC, `src/hunt/index.js`)**: `createHunt(ctx) -> hunt` with `update(dt, camera)` and `dispose()`. Draws the
  visible finds through `art.js`, sends `pick` when the local player walks within `PICK_REACH_M` (no button needed; once per
  find), plays the pickup effect on `got` and on `fx`, keeps the bag. Exposes `api.hunt` for the UI: `{ bag(), season(),
  standing() -> Promise, on(ev, cb) -> off ('got', 'unlock', 'bag', 'standing', 'season'), unlocked(id) -> bool }`.
- **art (Neon H, `src/hunt/art.js`)**: `createFindArt(ctx) -> { set(list), remove(k), pickFx(x, y, z, kind), update(dt, camera,
  nightFactor), dispose(), drawCalls }`. Kinds are the 8 `KINDS` plus `set:<setId>` for set pieces. Instanced, at most 10 draw
  calls for every find in view, readable by day and by night (a soft glow or beacon, no new lights that cast shadows).
  Neon H also draws the saddle cloths (`src/avatar`, horse), colourways 4 and 5 for every class (`src/costume`) and the gold
  banner trim.
- **UI (`src/ui/`)**: help panel on H (and toolbar, title screen; a small first-visit hint that does not block play), bag on I
  (both tones, phone first, silhouettes for what is missing, no locations given away), the standing (accounts only, empty
  state when sign-in is off), pickup and unlock toasts, unlocked looks in the look picker (locked ones shown as locked).
  Keys: H help, I bag, R horse (engine), every hint updated.
- **engine (lead)**: R for the horse, H and I no longer bound in the engine, `api.hunt` wired, `?hunt=` test params for shots.

## Addendum: protocol as built by HS (accepted by the lead)
1. `hello.bag` is accepted only if it matches `/^[A-Za-z0-9_-]{22}$/`. Anything else, or a retired (merged) token, gets a new
   `welcome.bagToken`.
2. `features.auth`: true when chat, PMs or `AUTH_ENABLED` is on (welcome and the `features` message). The client shows sign-in
   and the standing's "sign in" state only when it is true.
3. Mid-session `{t:'hunt', on, season, bag, bagToken?}` after sign-in (the guest bag is merged into the account) and after sign-out (a fresh guest
   bag). It is preceded by `finds {del: all}` and followed by fresh finds.
4. `finds.add`: `{k, kind, set?, x, y, z}` (kind `set:<id>` plus `set` for set pieces). `got`: `{k, kind, set?, piece?, n, points,
   bag: <whole bag>, unlocked?}`. A `bag` is `{items:{kind:n}, found:[{kind, set?, piece?, place, ts}], points, seasonPoints,
   sets?, unlocked?}`.
5. `fx`: `{t:'fx', id, e:'pick', kind, x, y, z}`, where x, y, z is the picker's accepted position. It is the same for ambient players.
6. `err` with code `pick` echoes `k`: `{t:'err', code:'pick', why, k}`, where `why` is far, gone, teleport, rate or off. `teleport` also covers the first
   20 m or 1.5 s after a connection's first state (a reconnect can place you anywhere).
7. A pick sent within 8 m may wait up to 1.5 s for the accepted position to come within 2.5 m. A client that stops sending
   states still gets an answer.
8. `{t:'season', on, season}` when a season starts or ends. `standing`: `{season, top:[{rank, name, points, sets, at, complete?}],
   me|null}`. Times are ISO strings.
9. `pick`, `bag` and `standing` are answered with `err disabled` when no hunt module is loaded.
Settings: `HUNT_ENABLED` (1), `HUNT_SEED` ('unr-hunt-1'), `SEASON_ID`, `SEASON_START`, `SEASON_END`, `SEASON_RULE`, `SEASON_TEXT`,
`AUTH_ENABLED` (0). Data: `DATA_DIR/hunt.sqlite`.

## Addendum 2: after the hunt reviews (Codex and Neon at 42976f4; fixes by HF)
- One scoring connection per holder: the most recently attached one. Picks from the others are answered `why:'tab'`. A lease
  handoff counts as a jump.
- A jump is: the first state, a teleport, a lease handoff, more than 2 s spent over 3 m above the surface, or one state rising
  more than 3 m. After a jump, finds are neither sent nor pickable until the connection is at least 20 m in a straight line from
  the jump point and at least 1.5 s has passed. A pick more than 3 m above the surface answers `why:'air'`. The `why` values are
  far, gone, teleport, rate, off, tab, air.
- Pickup `fx` with coordinates goes only to observers within 40 m of the spot (was 60 m of the picker).
- At most `HUNT_GUESTS_PER_IP` (8) guest connections per address get finds.
- A season without `HUNT_SEED` gets a random seed stored in `hunt.sqlite` (never logged). `HUNT_SEED` / `unr-hunt-1` is used
  only outside a season and in tests.
- `got.bag` is the whole bag. Under `SEASON_RULE=first` only accounts that completed everything are ranked (`rank: null` for
  the rest).
- Ranks anywhere (public standing, CLI) go through one eligibility rule: an account, not excluded, no active ban.

## Addendum 3: after the second Neon review (41b6b65; fixes by HF2)
- Placement draws from HMAC-SHA256 keyed by the whole season seed (no 32-bit collapse). Spots are also kept out of the client's
  landmark solids (`server/hunt/landmark-solids.json`, regenerated by `node server/hunt/solids.js --write`). The default seed now
  places 213 spots (39 pebbles); random season seeds place 210–214 (only pebbles vary).
- The surface is the terrain plus every walkable stadium box (turf, each row, concourses, press box). "In the air" means more than
  2.5 m above it (was 3 m). A rise the surface does not explain, of more than 3 m within any 1 s, or a fall faster than gravity,
  is a jump. Air time accumulates and resets only after 1 s on the surface.
- A reconnect whose first position is farther from the holder's last position than legal travel is a teleport for the holder
  (the 2 s teleport cooldown applies). The report adds RECONNECT-HOP. LEAP is any single accepted step over 2.7 m.

## Addendum 4: after the third reviews (Codex and Neon at 6b2f54f; fixes by HF3 and HF4)
- Movement credit, the remembered scoring place and teleport reservations belong to the holder (account or guest bag), not to
  a connection; a reconnect resumes them and is always a jump anchor. A reconnect to the spawn point (a reload) counts as the
  holder's teleport for the cooldown, with a note in the report, never a cheat flag.
- Path validity: the server holds the client's solid world (terrain, every building collider, the 278 landmark colliders).
  A pickup counts only after a path since the last jump with no state or segment inside a solid (0.3 m skin), nothing more
  than 0.5 m underground, no rise above the last support beyond a jump (1.99 m), and no fall faster than gravity. A foul
  re-anchors the connection and is flagged INSIDE-SOLID, UNDERGROUND, UNSUPPORTED-RISE or FAST-FALL. With no season
  active (fix/hunt-flags, `docs/hunt/FLAGS.md`) only inside-solid and underground re-anchor; a failed rise, fall or air
  check only flags the pickup (no find withdrawn, no travel again). A season keeps every foul. Every collider top is a
  floor (the stadium rows, Lawlor's staircases and terrace, the Knowledge Center steps).
- LEAP is a step physically implausible for its elapsed time; a send gap consistent with the mode's speed is a SAMPLING-GAP
  note. The landmark-solids file is validated at start; a missing or malformed file keeps the hunt off (`hunt_error`).

## Addendum 5: after the fourth reviews (Neon and Codex at 824b1f6; fixes by HF5)
- A height is earned, never granted: a spawn, teleport, reconnect that does not continue the holder's path, lease handoff
  or sign-in stands on the ground under it (where the client would place a player), and the connection is higher than
  that only by walking and jumping up from there. Being put on a roof or the stadium's top rows earns nothing up there.
- In the air a player may be at most 1.44 m above the floor it last stood on (a ledge of up to 1.99 m may be landed on),
  more than 0.7 m up for at most 1.2 s, and a flight over a gap ends after about 12 m. Pauses and sparse network
  reports do not make an honest jump, or a run around a pillar, a foul.
- One scoring connection per holder: the newest tab that has sent a position. The holder remembers one place; inside
  its teleport cooldown a new connection starts there. A lease handoff and a sign-in on a live tab are judged like a
  reconnect (a hop is flagged; far is the holder's teleport); a sign-in takes the account's cooldown.
- The pickup log's figures since the previous pickup belong to the holder and cover every connection in between. A page
  reload at The Quad is a note, never a hop. A failed path check is flagged by its kind, not as AIRBORNE.

## Addendum 6: after the fifth reviews (Neon and Codex at c29d579; fixes by HF6)
(The brief named this "Addendum 5"; that title was already taken by HF5's, so this is the sixth.)
- No height is carried that the body has not held: a player more than 0.5 m above the floor under it is in the air,
  wherever it last stood, and comes down by gravity from there. Touching a floor between two reports is believed only
  within a jump of a floor under the path, and for at most 1.2 s in all before a report shows the player on a floor.
  Gliding low over the ground and popping up a wall, over a chasm or onto a roof is a foul.
- A tab that takes over the scoring lease, or signs in on a live page, is judged exactly like a reconnect: inside the
  holder's teleport cooldown and too far away it is moved back to where the holder was; otherwise it keeps the
  holder's remaining movement credit, never a fresh burst. A teleport another tab reserved before joining is void.
- A reload held back at the holder's place is not a respawn; another tab's teleport counts in the holder's path log; a
  first-ever spawn at The Quad is a spawn.
- After a sign-out, or when a guest bag in another tab merges into an account, the page keeps playing on its new guest
  bag without a reload.
- After a reporting gap, a way round a building over walkable floor within the time is no foul, round any number of
  corners; the search is bounded per state, per connection and per server, and when it cannot decide, the pickup is
  flagged `UNVERIFIED-DETOUR` for the reviewer instead of being failed or passed silently.
- The pickup log's path is reset only after the pickup is stored; a refused or failed write keeps the evidence.

## Addendum 7: after the sixth Neon review and the eighth Codex review (both at e18e801; fixes by HF7)
- A bounce down a slope is a landing: the player's support comes down to the floor it bounced on, so height from a
  hilltop is never carried to the bottom. A flight from a floor is bounded by the distance flown after it, wherever the
  floor is on the path, and a floor counts as a landing only if the player can come down on it from where it was (a
  player falling for seconds cannot fly level). Flights of 20-45 m onto roofs at or above the take-off are fouls.
- A hop whose floor contact fell in a dropped packet (down, then up again in the time a fall and a jump take) is a
  touchdown: running bunny hops with 300 ms drops are no foul. A bob in the air (down and up in less time) is not.
- A way round a wall is searched with waypoints at the controller's own clearance too (a walk round a wall along the
  edge of a narrow deck is no foul). A search starts only with its full budget; with less, or for a connection that
  may not search (a tab without the scoring lease, a guest past its address's cap), the straight line through the
  solid stands (a foul). It is unsure (`UNVERIFIED-DETOUR`, no foul) only when it left a real candidate way round
  untried, never because a wait was long: a sealed box or a full-width wall is a foul after any wait.
- Guests and accounts search on separate budgets (guests also per address, every holder on its own across its
  connections): guest sockets cannot make an account's check unsure.
- A reconnect's first state records an unsure detour and building metres in the pickup's path like any other state.
- A reload at The Quad held back inside the cooldown is no hop (a note in the report); a merged guest bag's trail is
  removed.

## Addendum 8: after the seventh Neon review and the ninth Codex review (both at 5da8ca3; fixes by HF8)
- Vertical motion obeys energy conservation from the last place the player was seen standing (within 0.5 m of a
  floor): at most a jump (1.14 m, plus 0.3 m of slack) above it, rising at most as fast as a jump from it still rises
  at that height, and below its level only coming down. A drop off a hilltop gives no upward speed: a player rises
  again only off a landing under its path, and that landing lowers the support to its floor. The 12.6 m climb up the
  stadium's north end (3/3 west feathers at 5da8ca3), the 28-37 m uphill flights onto roofs and landmark tops after a
  drop, and a 23.8 m flight after a jump and a drop are fouls; no roof or top is earned.
- A landing no packet showed lowers the support and restarts the jump, but resets neither the hover time nor the
  unseen air time; only a state within 0.5 m of a floor does. A bob in the air at +1.2..1.43 m (32.5 s at 5da8ca3) is
  a foul 1.2-1.6 s after it starts. The hover time counts, between two states, only the time a body must have spent
  more than 0.7 m up, so running bunny hops with dropped packets are still no foul.
- The way round a wall uses waypoints at the controller's own radius (0.34 m): a walk round a wall on a 2.718 m deck,
  reported at its ends only, is no foul. A way round past the search's caps is tried from where the search got to; a
  sealed box or a full-width wall on a bridge with some other solid in the search box is a foul, not
  `UNVERIFIED-DETOUR`.
- The report says when an `INSIDE-SOLID` foul came from a segment whose way-round search never ran (the server's detour
  budget was spent). Every sample and grid entry a search looks at is charged first, so its budget bounds its work.
