# Broom Master: drift check, code against the spec

Date: 2026-12-09. Compared: `docs/designs/broom-master.md` as it stood after the cold review, section by section,
against the code of this branch. Every difference found is listed, with how it was closed: by changing the code, or by
changing the spec to say what the code does (and why the code's way is kept). After this file there are no open
differences.

## Differences found: 16, all closed

| # | spec said | code does | closed by |
|---|---|---|---|
| 1 | Section 11: the server tests run "with the real year, economy and hunt modules". | The unit tests used the real year and economy modules and stood in for the hunt's two calls by their contract. | **Code.** New `server/broom/wire.test.js`: the real server over a real socket with the real hunt module (purchase, press up, miss, `no_finds`, `stale`, checked against the hunt's own bag, the wallet and the ledger). The spec now names both test files. |
| 2 | Section 9 lists `server/broom/report.js`. | The file did not exist. | **Code.** Written, with `server/broom/report.test.js`: WB burned per week and per player, presses by result, purchases, brooms per level; read-only, counts only. Section 5 describes it. |
| 3 | Section 11: "a build without `VITE_BROOM_UPGRADES` contains no `src/broom` chunk" as a test. | It was checked by hand only. | **Code.** New `src/broom/chunk.test.mjs` pins the one guarded way into `src/broom` (the lazy import in `src/main.js`) and the one file other code may import directly. The build itself is still checked by hand for the pull request. |
| 4 | Section 7: "the whole client part is a lazy chunk, absent from a build without the switch". | `src/broom/woods-look.js` (10.3 kB, 3.7 kB gzip) is imported by the broom's drawing code in `src/fly`, so it is in the flight chunk of every build with broom flight. With the switch off nothing is drawn from it. | **Spec** (section 7, Bundle). Kept: the drawing code needs the table in the same chunk; splitting it would add a second request on every first flight for 3.7 kB. |
| 5 | Section 2: while the panel is open nothing was said about the game's talk hint. | The "talk to" hint and the phone's Talk button stayed on screen beside or under the open panel. | **Code.** `src/broom/hud.css` hides both while the panel is in the page; the in-game check asserts it at both screen sizes. Spec section 2 says so. |
| 6 | Section 2: the player "presses E (or taps him)". | On a phone the game's own Talk button is used, as for every campus character; tapping the character does nothing in this game. | **Spec** (section 2). |
| 7 | Section 2 did not say when the panel closes by itself. | It closes when the player takes off and when the sign-in changes (the state it showed belongs to the old sign-in). | **Spec** (section 2). |
| 8 | Section 5: "a socket whose holder differs gets a fresh full state" (every socket). | Only a socket that has sent a broom message is sent states. A page says `broom_hello` once per socket as soon as its code has loaded, so every page with the feature is covered; an old page or another client is sent nothing it would not understand. | **Spec** (section 5, "Whose brooms"). |
| 9 | Section 5, one press: the roll is drawn (b) before the wallet is checked (c). | The wallet is checked in (a), before the draw, and again by `spend` in (c). A press that cannot be paid draws no numbers. The outcome for the player is the same: `not_enough_silver`, nothing changed. | **Spec** (section 5). |
| 10 | Section 5 said only "a client never re-sends an id after it got an answer". | The client allows one action at a time, resends an unanswered one once with the same id on the same socket after 6 s, gives up after 12 s or when the socket goes (`timeout`, a client-only code) and asks for a fresh state; it never resends on another socket. | **Spec** (section 5, under the failure table). |
| 11 | Section 6: guest farming is stopped because guests cannot buy or press and guest WB is capped at sign-in. | True for WB. Finds are not capped: the hunt (existing rule, not changed here) moves a guest's finds into the account at sign-in. Several guest browsers can gather finds faster than the sim assumes. WB, which only the account earns, stays the limit. | **Spec** (section 6). Reported to the owner as a known limit of the finds gate. |
| 12 | Section 8: `src/econ/inventory.js` gets "one call that mounts the Bag's broom slot". | The Bag has one empty hidden row and announces each opening with a DOM event (`econ-bag-open`); the Broom Master listens and mounts the slot. The Bag does not know the Broom Master exists, and costs nothing when it is absent. | **Spec** (sections 8 and 9). |
| 13 | Section 9 did not list `src/net/index.js`. | One line there lets `broom_` messages through the existing extension sender in a build with the switch on. | **Spec** (sections 8 and 9). |
| 14 | Section 9 listed `src/fly/ui.js`, `deploy/test/*` and `tools/perf/preload.mjs` as changed. | None of the three needed a change: the flight HUD is untouched; the build's own settings and hint checks pass as they are (the chunk is fetched only with broom flight, which a URL can switch, so it gets no early hint). | **Spec** (section 9). |
| 15 | Section 8's file list and `api.broom`. | More files (`install.js`, `panel-model.js`, `bag-slot.js`, `slot.css`, `hud.css`, `dev/`), and `api.broom` also has `closeBroomMaster()`, `panelOpen`, `active`, `state`. While the Master stands at his fallback spot the map's place search lists "Broom Master". | **Spec** (section 8). |
| 16 | Section 12's frozen interfaces. | The panel also takes `doc`, `win` and timers (for tests); the client also has `busy`, `skin()` and `dispose()`; the Master also returns `pos`, and joins the game's own talk system (hint, key, Talk button) instead of drawing a prompt of his own. | **Spec** (section 12). |

## Checked and found the same

- Section 3 (numbers): the six woods and their prices, the nine steps, patience, the roll and how it is shown, the
  speed and acceleration lines. `shared/broom.test.mjs` pins the tables and the sim's numbers of section 3.4.
- Section 3.3: no server speed number changed. `MAX_SPEED` and the mover's budget are as on main; the flight model
  refuses to load if dash at +9 would exceed its own cap; a +9 dash measured 17.32 m/s in the game with 0 server
  corrections (cap 17.40, budget 18).
- Section 4 (data): the three tables, the one schema with no upgrade chain, the starter without rows, the sweep and
  its guard for an empty `holders` table.
- Section 5: open or closed and `broom_cfg` within 5 s; the four `broom_state` shapes; the message family, sizes,
  rates and refusal codes; the request replay through the economy; the failure table; the relay's two optional
  fields and byte-identical frames for plain brooms; simulated students on the four everyday woods at +0; the two
  economy seam lines.
- Section 6: each row's stop is in the code as described and is exercised by a test of section 11, including the
  decision not to check the distance to the Master.
- Section 7: 2 draw calls for a plain broom; no extra draw call for the glow; at most 2 instanced draw calls for all
  trails and sparkles, at most 8 trails; no new texture file; the workbench is 3 draw calls and 2,828 triangles and is
  hidden beyond its range and outside the view; the panel is DOM only.
- Section 8: `openBroomMaster()`, `setExternalMaster(true)` and `api.broomMasterExternal`, `mountBagSlot(element)`,
  `skin()`; the fallback spot is 16.4 m from the Quad's centre.
