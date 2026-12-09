# Wear from the Bag, and the Christmas outfits

Version 3 (2026-12-09), as built. Version 2 was the plan after two cold reviews (record:
`wardrobe-christmas-REVIEW.md`); what changed while building it is listed, difference by difference, in
`wardrobe-christmas-DRIFT.md`.
Switches: client `VITE_WARDROBE=1`, server `WARDROBE_ENABLED=1` (and `WARDROBE_SALE=0` to stop the sale early).
Must be live by 2026-12-19 (Reno time). The Christmas sale ends 2026-12-26 23:59:59 Reno time.

Words used here:
- **Bag**: the Inventory window (key I).
- **Character window**: the window on key C (level, major, credits, degree plan).
- **Wolf Bucks (WB)**: the game's only money. It is earned by playing. It cannot be bought, sold or cashed out. The
  code calls it `silver` (`silver_delta`, `not_enough_silver`): the same thing.
- **Piece**: one clothing item. **Slot**: the body place a piece is worn on.
- **Holder**: the server's owner of a Bag (a signed-in account, or a guest who has not signed in).
- **Look**: the small record the server sends to every nearby player that says how an avatar is drawn.
- **The economy module**: `server/econ/**`, `src/econ/**` and `shared/econ.js`. It already has the Bag, wear and
  take-off, the weekly clothes rack at the Joe (the student union building), a request table that makes repeated
  requests safe, and an append-only money ledger.
- **Pending**: the economy module's overflow strip for items that arrive while the Bag is full (for example a chest
  reward). The player moves them in later.
- **Release 73**: the build live today, main commit `22c7715294dd11f0d2de75a10c8a99b35c4435fa`. It is the baseline for
  every "no worse than" in this document.

## 1. Problem

1. Worn clothes sit in the Character window, away from the Bag where clothes are kept. A player opens two windows to
   change clothes. The request is one window: slots on top of the Bag, the character beside them, wear and take off
   with the same gestures as every other Bag item.
2. There is nothing to spend Wolf Bucks on for Christmas, and no clothing that changes the shape of an avatar. Every
   piece today is a colour of the top, the bottom or the shoes.
3. Two gaps in the current game make new clothing pointless unless handled here:
   - The wearer does not see worn pieces on their own avatar. Only other players do.
   - A look edit in the character creator drops worn colours for everyone until the next reconnect. This document
     does not fix that for the old colour pieces (the economy module's owners are told). The new pieces do not have
     the gap: everything they draw comes from the new accessory field (section 6), which survives a look edit.

## 2. Player loop

1. The player opens the Bag (I). On top is the **wear panel**: a still picture of their character and five slots
   (Hat, Top, Hands, Bottom, Shoes). Under it is the Bag as before.
2. To wear a piece: right-click it (long-press on a phone), or drag it onto its slot, or tap it and press Wear.
   If the slot is taken, the two pieces swap.
3. To take a piece off: right-click its slot (long-press on a phone), or drag it from the slot onto the Bag grid, or
   tap the slot and press Take off. It goes to the first free Bag slot. A full Bag refuses with a message.
4. The picture and the avatar in the world update at once. Other players see the change within one network message.
5. During the sale the wear panel shows a **Christmas stall** button. It opens the stall window anywhere on campus:
   seven pieces, their prices, the player's Wolf Bucks and the time left. Buying works only while standing at the
   stall. Away from it, the window says where the stall is and offers to mark it on the map.
6. Buy asks once ("Buy Santa Hat for 500 Wolf Bucks?"). A bought piece lands in the Bag, unbound (it can be traded).
   The player wears it from the Bag. There is no refund.
7. After the sale ends the stall sells nothing. Pieces already bought stay forever and stay wearable.

The Character window keeps level, major, credits and the degree plan. It no longer shows wear slots.

## 3. Exact numbers

### 3.1 Slots

| Slot | Was | Now |
|---|---|---|
| Hat | shown, disabled ("coming later") | usable |
| Top, Bottom, Shoes | usable | unchanged |
| Hands | did not exist | new |

No neck slot in this version: the free Christmas gift scarf (already live, worn by a different mechanism) would
overlap a second scarf.

### 3.2 The Christmas set (7 pieces)

| Id | Name | Slot | Price (WB) | How it is drawn | Accessory id |
|---|---|---|---|---|---|
| `wear.hands.red-wool-gloves` | Red Wool Gloves | hands | 350 | hands recoloured red, white cuff | `gloves-red` |
| `wear.hat.snowflake-beanie` | Snowflake Beanie | hat | 380 | blue knit cap, white band and pom | `snow-beanie` |
| `wear.shoes.elf-shoes` | Elf Shoes | shoes | 450 | green shoes, curled toe, gold bell | `elf-shoes` |
| `wear.hat.santa-hat` | Santa Hat | hat | 500 | red cone flopped to one side, white brim and pom | `santa-hat` |
| `wear.hat.reindeer-antlers` | Reindeer Antlers | hat | 550 | brown headband, two branched antlers, small red ears | `antlers` |
| `wear.top.nordic-sweater` | Nordic Sweater | top | 600 | navy, white chest band of diamonds | `sweater-nordic` |
| `wear.top.ugly-sweater` | Ugly Christmas Sweater | top | 650 | red, green and white zigzag bands | `sweater-ugly` |

All seven: stack size 1, tradeable, rarity `seasonal`, season tag `xmas-2026`, market price band 100 to 20,000 WB.
The whole set costs 3,480 WB. No limit on how many a holder buys. For comparison, a plain colour piece on the weekly
rack costs 120 to 300 WB.

`seasonal` pieces are never in Clothing Boxes, Book Chests or the weekly rack (those draw only from `common`,
`uncommon` and `rare`).

### 3.3 Sale window

A buy is accepted while all three hold, on the server:
- `WARDROBE_ENABLED=1`;
- `WARDROBE_SALE` is not `0`;
- `serverNow < 1798358400000` ms, which is 2026-12-27 08:00:00 UTC, the instant after 2026-12-26 23:59:59.999 in Reno
  (UTC-8 in December).

There is no start instant: the sale opens when the server switch is turned on. The client switch does not open
anything; it only decides whether a client draws the panel and the stall window. A hand-made client can buy whenever
the server allows it, under every check of section 5, which is intended.

The client shows a countdown for display only. The server sends its own time with the sale state (section 5), and
the client counts down from that, not from the device clock. Under one hour it shows minutes.

### 3.4 Where the stall is

A buy is accepted while the player is on foot at a stall place. This version has one:

| Place | Radius | Test |
|---|---|---|
| Joe Crowley Student Union (the bookstore counter) | 40 m | the economy module's existing test for the weekly rack (`atJoe`) |

"On foot" is the existing server test: grounded, not flying, not just teleported.

The owner's plan is an "Ornaments" stall on the Quad, built by separate Quad hub work. That work is **not** part of
this plan and may land after it. When it lands it does two things: it adds one line with the stall's coordinates to the
place list in `shared/econ-season.js`, and its stall calls `api.wardrobe.openSeasonShop()`. Until then nothing is sold
on the Quad, and the stall window names the Joe only.

### 3.5 Wolf Bucks math

What a player earns today (constants of the economy module):

| Source | Amount |
|---|---|
| Study tasks | 25 WB for each of the first 3 claims a day = 75 WB a day |
| Bookstore counter | 8 WB a tradeable book, at most 6 a day = up to 48 WB a day |
| Passing a course | 100 WB each |
| One-time grants | 100 to 300 WB in total |

A **regular player** here does the three study tasks every day and sells books on about half the days: 75 to 100 WB a
day. The most anyone earns from tasks and the counter is 123 WB a day.

Earned and affordable **by Christmas Day** (Dec 25), counting the launch day, from play during the sale only:

| Live on | Days | Regular player earns | Pieces a regular player affords | At 123 WB a day |
|---|---|---|---|---|
| Dec 19 | 7 | 525 to 700 | 1 (the two cheapest cost 730) | 861: 2 pieces |
| Dec 15 | 11 | 825 to 1,100 | 2 (the three cheapest cost 1,180) | 1,353: 3 pieces |
| Dec 12 | 14 | 1,050 to 1,400 | 2 to 3 | 1,722: 4 pieces (the four cheapest cost 1,680) |

The sale runs one more day (Dec 26), worth another 75 to 100 WB.

So a regular player affords one piece with the latest allowed launch and two with a launch on Dec 15, which is the
target of one or two pieces by Christmas. Savings from before the sale add to this; they are not counted because the
live balances cannot be read from here (question 1 in the review record). The full set (3,480 WB) is more than 28
days of the best daily income, so only players with savings or passed courses get it.

**Sink report.** The feature mints 0 WB. It burns the price of each piece bought.

| Live on | Sale days | A regular buyer spends over the sale | Per buying player per week |
|---|---|---|---|
| Dec 19 | 8 | 350 to 730 (of 600 to 800 earned) | 306 to 639 |
| Dec 15 | 12 | 730 to 1,180 (of 900 to 1,200 earned) | 426 to 688 |
| Dec 12 | 15 | 730 to 1,500 (of 1,125 to 1,500 earned) | 341 to 700 |

In words: a regular player who buys spends between half and all of what they earn during the sale, about 300 to 700
WB a week. The upper bound for any one player is their whole balance.

Measured after launch from the ledger:
- `econ report --days 7` prints the week's total under the kind `season_buy`.
- Per buying player for one week: `SELECT COUNT(DISTINCT holder) AS buyers, -SUM(silver_delta) AS burned FROM
  econ_ledger WHERE kind = 'season_buy' AND at >= :weekStartMs AND at < :weekEndMs`; the figure is `burned / buyers`.

## 4. Data model

No new table and no schema change.

- **Catalogue** (`shared/econ-season.js`, new): the seven pieces as frozen item records with the fields every wear
  item has (`id, name, category: 'wear', stack: 1, tradeable: true, wearSlot, color, rarity, band`) plus
  `acc` (accessory id), `season: 'xmas-2026'` and `seasonPrice`. Also `SEASON_SHOP = { id: 'xmas-2026', endsAt:
  1798358400000, places: [...] }` and helpers `seasonSaleOpen(nowMs)`, `seasonPiece(kind)`, `accOf(kinds)`. The file
  imports nothing from `shared/econ.js` (that would be a circular import). `shared/econ.js` gets one import line and
  one spread line in `ITEMS`.
- **Items**: a bought piece is an ordinary row in `econ_items` (place `bag`, unbound). Worn: place `worn`,
  `wear_slot` = `hat` or `hands` or an old slot. The column is free text and the "one worn piece per slot" index
  already covers any slot name.
- **Ledger**: one new kind, `season_buy`. One row per purchase: `silver_delta = -price`, `item_kind`, `qty_delta =
  +1`, `req_id`. The two existing balance checks (wallet = sum of money rows; items held = sum of item rows) hold.
- **Look**: one new optional field, `acc`: an array of at most 8 distinct strings matching `^[a-z][a-z0-9-]{1,23}$`,
  sorted. It lists the accessory ids of the pieces the holder wears. Five slots give at most five today; eight leaves
  room for later slots without a protocol change. It is never stored: the server derives it from the worn rows.

## 5. Server authority

The client only asks. The server decides everything below.

**Buy** (`econ_wd_buy { req, kind }`), answered by `econ_result`.

Before any check, the request id is looked up in the economy module's request table (existing behaviour, unchanged):
- an id already answered for this holder returns the stored answer and does nothing else;
- an id stored for a different holder is refused (`retired`);
- only successful answers are stored. A refusal stores nothing, so the same id may be sent again later (for example
  after walking to the stall).

Then, in order:

| Check | Refusal code |
|---|---|
| holder is live and matches the connection's sign-in (existing) | `retired` |
| per-holder rate limit, 6 actions a second (existing) | `rate` |
| `WARDROBE_ENABLED=1` | `season_off` |
| the sale is open (section 3.3) | `season_closed` |
| `kind` is one of the seven pieces | `not_for_sale` |
| player is on foot at a stall place | `not_at_place` (with the place name) |
| balance >= price | `not_enough_silver` |
| the Bag has a free slot (a purchase never goes to Pending) | `bag_full` |

On success, in one database transaction: the ledger row, the item row, the holder's revision +1 (the counter that
tells tabs their Bag copy is stale), and the stored answer. Then `econ_state` goes to every tab of the holder. The
price comes from the catalogue; the client never sends one. A refusal changes no row.

The wallet update is guarded (`silver + delta >= 0`), so two tabs racing for the last Wolf Bucks give one success and
one refusal.

**Sale state for the client**: `econ_cfg` gains `wardrobe: { sale: true|false, endsAt, now }` while
`WARDROBE_ENABLED=1`, and no such field otherwise. `now` is the server's clock when the message was made.

**Wear and take off**: the existing `econ_use` and `econ_unwear`. They already check ownership and take the slot from
the catalogue. A worn piece cannot be listed on the market (existing refusal `worn`); it must be taken off first.
There is no other way to hand an item to another player.

**Look**: wherever the economy module applies worn colours to a connection today (join, reconnect, sign-in,
sign-out, account switch, guest merge, wear, take-off), the server also sets `look.acc` on that connection from the
worn rows and tells nearby players through the existing look broadcast. A look that comes from a client (at connect
and on a creator edit) has its `acc` removed; the server puts its own value back. So a client cannot show a piece it
does not wear, and a creator edit does not drop the pieces.

**Switches**:
- `WARDROBE_ENABLED=1` turns on the accessory field and the sale. It stays on after the sale: turning it off hides
  every hat, glove and sweater pattern from everyone (the wearer too, because the client follows `econ_cfg`), though
  the items stay owned.
- `WARDROBE_SALE=0` stops selling at once and changes nothing else. This is the emergency stop for the sale.

## 6. How pieces are drawn

The public build uses the realistic people (`src/real/people/**`). The older block-figure look is not in the public
build; there the new field is ignored and nothing breaks (stated limit, section 12).

Three kinds of avatar exist in the world, and the words below are used for them:
- **Near**: a full avatar closer than 22 m on the high and medium quality tiers. The player's own avatar is always
  near.
- **Far**: a full avatar beyond 22 m, and every other player's full avatar on the low tier (phones).
- **Stand-in**: beyond the nearest 10 (low tier) to 16 (high tier) players, others are drawn as simplified figures
  with no personal detail. They show no pieces. That is unchanged.

Drawing:
- **Hats** (3): one small mesh on the head bone, placed and scaled by the existing skull fit that the old cap and
  beanie use. Hair is pressed under the beanie and the Santa hat (existing code); antlers sit on a headband and press
  nothing. One draw call each, vertex colours, one shared material for all hats of all players. Shown near and far.
- **Elf Shoes**: the shoe area is recoloured green in the people shader; a curled toe with a bell is one small mesh
  per foot. Two draw calls, near only.
- **Gloves and sweaters**: drawn in the people shader, no mesh. Gloves recolour the hand; sweaters paint their own
  base colour and bands on the top. The shader already paints one outfit this way from the body's rest-pose position.
- No accessory casts a shadow.
- Everything above is driven by the accessory ids alone, not by the old colour fields, so a creator edit cannot
  leave a piece half drawn.
- **Other players**: from `look.acc`, re-applied whenever the look changes or a pooled avatar is reused for another
  player (an avatar must never keep the previous player's hat).
- **The wearer**: the client reads its own worn pieces from `econ_state` and lays their colours and accessories over
  its own avatar, old colour pieces included. This is local drawing only and is never sent. It is off when `econ_cfg`
  has no `wardrobe` field.
- An unknown accessory id is ignored. An unknown item kind in the Bag (an old cached client meeting a new piece)
  shows the existing grey "Unknown item" tile.

**The picture in the wear panel** is a still, not a live view: the player's avatar drawn once at about 240 x 400
pixels and copied into a 2D canvas. It is drawn again when the Bag opens and when the worn set or the look changes,
and at no other time. It must not block on a synchronous read-back from the GPU. If drawing fails, the panel shows the
slots without the picture.

## 7. The wear panel and the stall window

**Wear panel** (top of the Bag's scrolling body; it scrolls with the grid):
- Desktop 1440x900: the picture (96 px wide) on the left, the five slots in a 3 + 2 block on the right, the stall
  button under them. About 150 px tall. The Bag's height limit becomes `min(88vh, 880px)` (today `min(88vh, 740px)`).
  At 900 px of window height that is 792 px; if the nine grid rows do not all fit, the body scrolls as it does today.
- Phone portrait 390x844: the same block; the Bag keeps its place and size (its bottom edge stays 236 px above the
  bottom of the screen, so the joystick and the touch buttons stay uncovered); the grid scrolls.
- Phone landscape 844x390: the Bag is only 374 px tall, so the panel is one row: five 44 px slots (as small as 36 px
  where the Bag's own slots are), no picture, the stall button at the end of the row.
- An upright phone up to 780 px tall (375x667, 360x740) gets the same one-row panel: its Bag sheet is too short for
  the picture, and with the tall block no row of the Bag's grid would be in sight when the Bag opens.
- In the one-row panel the stall button reads "Stall" (its spoken name stays "Christmas stall") so that it fits
  beside the slots. Where the Bag is too narrow even for that (under 262 px inside, a 667 px phone on its side), the
  button takes a row of its own while the sale is on.
- Each slot shows its name (Hat, Top, Hands, Bottom, Shoes) under the worn piece's icon in the piece's colour, or
  under the slot's outline when empty. The piece's name is the slot's tooltip and spoken name, and it stands in the
  Bag's action bar when the slot is selected.
- The icon of a wear piece carries a thin light outline, in the panel and in the Bag's grid, so a dark piece shows on
  the dark panel.
- Bag tooltips: an item's name is written in the panel's text colour with a small square of the item's own colour
  before it. A dark piece's name in its own colour could not be read (1.46:1 for the navy pullover); the name now
  measures 17.46:1 in the browser.
- A tap or click on a filled slot selects it; the Bag's action bar then shows the piece's name and **Take off**.
- While an action for a slot is unanswered, that slot is inert (the existing "busy" rule).
- When the holder changes (sign-in, sign-out, switch), the panel empties and redraws from the new state; a selection,
  a drag and a long-press in progress end.

**Stall window** ("Christmas stall", its own layer; Esc closes it):
- Seven rows: icon, name, slot, price, Buy. A row's Buy is disabled with the reason: "Not enough Wolf Bucks", "Walk
  to the stall" or "Bag is full". Buy opens a confirm; the confirm sends one request.
- "At the stall" on the client is the server's own `atJoe` value from `econ_state`, so the button and the server
  agree except in the moments between two state messages; then the server's refusal text says to walk to the stall.
- Header: the player's Wolf Bucks and "Sale ends in 3 d 4 h". Away from the stall: one line, "The stall is at the Joe
  bookstore counter", and a **Show me** button that sets the existing map pin on the bookstore counter.
- After the end, or with the sale stopped: "The stall is closed. Pieces you own are yours to keep." and no Buy
  buttons. The stall button in the wear panel is hidden then.
- Opened by `api.wardrobe.openSeasonShop()`. The wear panel's button calls it; a stall in the world can call the same
  hook.

No new HUD card, prompt or key. Nothing new is drawn outside the two windows.

## 8. Abuse cases

| Case | What stops it |
|---|---|
| A client sends a look with `acc` it does not own | the server removes client `acc` at connect and on every look edit |
| Buying after the end by changing the device clock | only the server clock is read |
| Buying from across campus, in flight, or right after a teleport | the on-foot place test |
| Double click, resend, replay of a request | the request table: a repeat returns the first answer; the button is disabled while unanswered |
| Two tabs spend the same last Wolf Bucks | guarded wallet update in one transaction |
| Changing the price or buying a piece that is not for sale | the client sends only the piece id; the id must be in the season list |
| Buying with a full Bag | refused before any charge |
| A mis-click | the confirm names the piece and the price |
| Scripted buying | bounded by the balance and the rate limit; every purchase burns Wolf Bucks |
| Hoarding to sell next year | allowed; each piece takes a Bag slot and its price; a market sale pays the 8 % tax |
| Guest accounts farm pieces for one main account | items that arrive by a guest merge arrive **bound** (existing rule), so they cannot be sold; unbound pieces move between players only through the market, which is off today and has its own gates (level 5, account age 48 h, 10 own tasks, listing caps) |
| A guest wears a hat, signs in to an account that wears a hat | existing merge rule: the account's worn piece stays; the guest's goes to the Bag (or Pending if full), bound |
| Selling a piece while wearing it | the market refuses a worn piece (`worn`); take it off first |
| A pooled avatar shows the last player's hat | accessories are rebuilt from the look on every reuse; covered by a test |
| The QA build's hook (`window.__wardrobeQA`: dress the local avatar in any pieces, and read the page's Bag and sale state) used by a player | it exists only in builds made with `VITE_WARDROBE_QA=1`; the public build's settings file cannot carry that key (the packer refuses unknown keys); dressing through it changes this screen's picture only and sends nothing; what it lets a page read and ask is what the page's own code already reads and asks, under every server check of section 5 |
| An old cached client meets a new accessory id or item kind | unknown ids are ignored; unknown kinds show "Unknown item" |
| Item names as HTML | names come from the catalogue and are set as text |
| New personal data in logs | none: the module logs error codes and counts only |

## 9. Frame-cost budget

| Item | Draw calls | Triangles | Shadows |
|---|---|---|---|
| Hat (any of 3) | 1, near and far | at most 600 | none |
| Elf Shoes toes | 2, near only | at most 120 each | none |
| Gloves, sweaters, shoe colour | 0 | 0 | n/a |
| Wear-panel picture | 1 extra draw of one avatar per Bag open or wear change, never per frame | n/a | off |

Ceilings that follow:
- A full outfit costs at most 3 draw calls and 840 triangles on a near avatar and 1 draw call on a far one.
- Desktop, high tier: at most 16 full avatars, so at most 48 extra draw calls if every one is near and fully dressed.
- Phone, low tier: every other full avatar is far and at most 10 are drawn, so at most 10 extra draw calls, plus 3 for
  the player.
- The people shader gains a few uniforms and one branch for every person. Its program key changes once (one compile
  at load, where a compile already happens).

**How it is measured** (on the QA GPU host, a real GPU, never software rendering):
- Scene: the player stands at a fixed point on the Quad and, for the second scene, at a fixed point on the path by the
  Knowledge Center; fixed camera heading; fixed hour (2 pm); the weather as the server deals it, the same for both
  builds; ambient crowd on; quality tier fixed per profile. Twelve other players (scripted connections to the same
  server) stand in two rings around the player in every state, so the baseline already pays for their bodies.
- Profiles: desktop 1440x900 on the high tier; phone 390x844 on the low tier with 4x CPU throttling. The throttle
  slows the CPU side only; it is not a phone GPU. The draw-call ceilings above are the guard for the GPU side.
- States: (a) nobody wears anything; (b) the player wears a full outfit (set on this screen by the QA build's hook);
  (c) worst case, the player and all twelve other players in a full outfit; the others own and wear theirs through
  the server, so the pieces arrive by the look as they do in play.
- Counters (exact, from the renderer's own counts; the usual frame is the median of the 300 measured): in state (b)
  at most 3 draw calls and 840 triangles over state (a); in state (c) at most 3 draw calls and 840 triangles per
  near avatar plus 1 draw call and 600 triangles per far avatar over state (a). The largest frame and the number of
  frames that stood 50 draw calls over the usual one are recorded for the release and for the candidate.
- Time: 10 s warm-up, then 300 frames; p95 of the frame times is one run. Five runs of release 73 and five of the
  candidate, alternating. Pass: the median of the candidate's five p95 values is at most the median of the baseline's
  five plus the larger of 1.0 ms and 5 %. This is checked for state (a) and state (b) on both scenes and both
  profiles; state (c) is reported with its counters.
- Bag open: the longest frame in the 1.5 s after the Bag opens is at most 50 ms longer than the same measure on
  release 73 (both profiles).

## 10. Files touched

New, owned by this work:
- `shared/econ-season.js`, `shared/econ-season.test.mjs`
- `server/wardrobe/index.js`, `server/wardrobe/wardrobe.test.js`
- `src/wardrobe/` : `install.js` (the installer and `api.wardrobe`; no 3D imports, so the node tests run it over the
  real economy client), `index.js` (binds the drawing functions to it; the lazy chunk's entry), `panel.js`,
  `preview.js`, `shop.js`, `meshes.js`, `mount.js`, `wardrobe.css`, `shop.css`, tests; `sandbox.html` and
  `sandbox.js` (a builder's page for looking at the meshes; no build includes it)
- `tools/qa/wardrobe-qa.mjs`
- `tools/wardrobe-fit/harness.js` (the layout sweep's wardrobe pass)

Edited, kept to named lines (each is listed with file and line in the pull request):
- `shared/econ.js`: one import, one spread in `ITEMS`.
- `shared/protocol.js`: `acc` kept by `validLook`, removed by `normalizePlayerLook`.
- `shared/econ.test.mjs`: the wear-count test reads the 18 base pieces (season pieces are checked in their own test).
- `server/econ/store.js`: `season_buy` in the ledger kinds; one buy body next to the rack's, with its two wiring
  lines.
- `server/econ/index.js`: attach the wardrobe module the way the market module is attached; route `econ_wd_*`
  messages to it; call its look sync wherever worn looks are applied; one field in `econ_cfg`; colour look writes
  skip slots that have no colour field.
- `server/core/hub.js`: remove a client's `acc` at connect and on a look edit, keep the server's.
- `src/econ/inventory.js` (wear section only): a host for the wear panel above the grid, drag from a wear slot,
  **Take off** in the action bar; one icon for the Hands slot in the icon table.
- `src/econ/character.js`, `src/econ/install.js`: the wear section is not registered when `VITE_WARDROBE=1`. With the
  switch off, the old section also shows a worn hat or gloves with their take-off (so no piece can get stuck).
- `src/econ/client.js`: the slot list gains `hands`; one `wdBuy` action; `cfg.wardrobe`. `src/econ/model.js`: slot
  list.
- `src/econ/errors.js` is not edited: the wardrobe registers its texts for `season_off`, `season_closed` and
  `not_for_sale` through the economy's own `addErrorText` (`not_at_place`, `not_enough_silver` and `bag_full` have
  texts already).
- `src/econ/econ.css`: the Bag tooltip's name (section 7), four lines.
- `src/real/people/avatar.js`, `src/net/render.js`: accessories follow the look on the realistic people.
- `src/real/people/material.js`, `src/real/people/hats.js`: the shader bands and the hat fit, written by builder 1.
- `src/main.js`: the lazy import behind `VITE_WARDROBE`.
- `deploy/public-build.env`, `deploy/pack.sh`: the switch. (`docs/night/integration/SWITCHES.md` is not edited: that
  page stops at broom flight and lists none of the later switches; this switch is documented in this spec's header,
  in the comment of `deploy/public-build.env` and in the pull request.)
- `package.json`: `src/wardrobe/*.test.mjs` in the test list.
- `tools/econ-fit.mjs`, `tools/econ-fit/harness.js`: the `--wardrobe` run of the economy's layout sweep (named
  lines; without the flag the sweep runs as before).

Not touched: `src/mmo/**`, `src/ui/**`, `src/realm/**`, the course path, the market, the database schema.

## 11. Phases

1. This spec, two cold reviews, fixes. (Done: version 2.)
2. Catalogue, look field, the client's `wdBuy` and `cfg.wardrobe`, and the server (buy, look sync), with tests.
3. In parallel, three builders with separate files: accessory meshes and shader; wear panel and picture; stall window.
4. Integration into the Bag; first stills (Bag with slots; the set on a character).
5. Full tests, real-GPU QA on three viewports, frame-time table.
6. Two reviews per part from model families that did not write it; at most two fix rounds.
7. Drift check of the code against this spec; export dry-run; final head.

**If the date is at risk**, parts are cut in this order, and the rest still ships: (1) the picture in the panel;
(2) the elf-shoe toe meshes and the glove shader (those two pieces then ship as colour-only pieces); (3) the Nordic
Sweater's band. The panel, the hats, the Ugly Sweater, the stall window and the server are the core and are not cut.

## 12. Limits of this version

- Realistic people only. The block-figure look ignores `acc`.
- No neck slot and no trousers in the set.
- The picture is a still.
- One stall place (the Joe) until the Quad stall exists.
- No refund and no purchase limit.
- The colour gap named in section 1 (a creator edit drops worn colours) stays for the old colour pieces.
- Next year's sale (same pieces or new ones) is a new decision. The data has a season id so that a second season is a
  list entry.
- Layout limits, found by the layout sweep (section 13) and left as they are:
  - At the Joe the Bag's body is longer by the panel's height: the counter and the store stand between the panel and
    the grid, as they stood above the grid before.
  - A phone on its side under 720 px wide (667x375): while the sale is on the stall button has a row of its own, and
    the Bag's grid starts one swipe down.
  - A keyboard device in a window under 521 px tall: the Bag opens with its focused first slot in sight, which can
    scroll the wear slots partly out; they are one scroll up.
  - A screen on its side under 667 px wide, or under 761 px wide with a notch at both ends, leaves the Bag less than
    the 245 px between the joystick and the touch buttons that the economy's stylesheet is built down to. Neither the
    Bag's own five slots nor the stall's rows are laid out for less, so the sweep counts such screens and does not
    measure them.
  - An upright screen under about 450 px tall leaves the Bag's sheet above the touch controls no body at all (it
    cannot show one of its own slots whole). Counted and not measured, the same way.
  - A build without the game's window shell (no public build is one) keeps the economy's side column in sight beside
    the stall window.

## 13. Test plan

Unit and integration (all in `npm test`):
- Catalogue: seven pieces, unique ids, colours and accessory ids; every piece has a band and a price; none in any
  box, chest or rack pool; `seasonSaleOpen` is true at `endsAt - 1` and false at `endsAt`.
- Look: `validLook` keeps a valid `acc`, drops a malformed one without rejecting the look; `normalizePlayerLook`
  removes it.
- Server buy: success writes one ledger row, the item and the balance; each refusal in the table of section 5 leaves
  every table unchanged; a repeated request charges once; a refused request sent again after the cause is gone
  succeeds; two tabs with money for one piece; `WARDROBE_SALE=0`; a guest buy then merge (the piece arrives bound);
  the store's own invariant check passes after every case.
- Server look: `acc` after wear, swap, take-off, reconnect, sign-out, account switch; a forged `acc` at connect and
  on a look edit is gone; a look edit keeps the server's `acc`.
- Wear panel: slots from state; wear by drop; take off by right-click, long-press, drag to the grid and the action
  bar; busy slot inert; holder change clears it; the Character window has no wear section with the switch on; with
  the switch off it has it, and a worn hat can be taken off there.
- Stall window: rows, disabled reasons, confirm, closed state, one request per confirm, the busy key.
- Avatars: an accessory follows the look; a reused avatar loses it; an unknown id is ignored.
- Layout: the existing fit and layout rules for the Bag still pass; a headless-browser overflow sweep over every CSS
  breakpoint and both windows: `node tools/econ-fit.mjs --wardrobe` (not part of `npm test`; it needs Chromium).
- Both switch states of the full suite: defaults, and `CREDITS_120=1 STORY_ENABLED=1 WARDROBE_ENABLED=1`.

Real-GPU browser QA (desktop 1440x900, phone 390x844, phone 844x390, and the short phone 375x667), with real pointer
and key input, no synthetic clicks, each failed step fails the run:
1. Open the Bag; the panel shows; nothing covers the joystick or the touch buttons.
2. Wear a top by right-click (long-press on phones); the picture and the avatar change.
3. Drag a hat onto the Hat slot; drag it back to the grid (desktop; on the phones the same two moves are made by
   long-press and by the Wear and Take off buttons).
4. Walk to the stall place; buy a piece; the balance drops by the price; the ledger has the row.
5. A second browser sees the first player's hat; after take-off it is gone.
6. Zero page and console errors.
7. Stills of each step, and of all seven pieces on a character.
8. The measurements of section 9, as a before/after table.

## 14. Implementation plan

One writer per file. The lead integrates and writes every file not given to a builder below.

| Step | What | Writer | Depends on |
|---|---|---|---|
| A | `shared/econ-season.js`, the `acc` look field, `client.wdBuy`, `client.cfg.wardrobe`, the slot list, tests | lead | none |
| B | `server/wardrobe/index.js`, the named lines in the economy server and the hub, tests | lead | A |
| C1 | `src/wardrobe/meshes.js`, `mount.js`, and the wardrobe lines of `src/real/people/material.js` and `hats.js` | builder 1 | A |
| C2 | `src/wardrobe/panel.js`, `preview.js`, `wardrobe.css` (panel part) | builder 2 | A |
| C3 | `src/wardrobe/shop.js`, `shop.css` | builder 3 | A |
| D | Bag, Character window, avatar wiring, `src/wardrobe/index.js`, switches | lead | B, C1 to C3 |
| E | QA script, stills, measurements | lead | D |
| F | Reviews, fixes, drift check, export dry-run | lead | E |

Step A lands on the branch before the builders start, so they code against real code, not against this text.
Builders may read the whole repository. They write only their own files.

**Interfaces fixed by this spec.**

Things that exist after step A (all in `src/econ/client.js` unless noted):
- `client.state`: the last `econ_state`, or `null`. Fields used here: `silver` (number), `atJoe` (boolean), `items`:
  `[{ id, kind, qty, bound, place: 'bag' | 'worn' | 'pending' | 'listed', slot, wearSlot }]`.
- `client.cfg.wardrobe`: `null`, or `{ sale: boolean, endsAt: number, skewMs: number }`, where `skewMs` is server time
  minus device time when the message arrived.
- `client.use(itemId, meta)` wears a Bag piece; `client.unwear(wearSlot)` takes one off; `client.wdBuy(kind)` buys.
  Each returns the request id, or `null` when nothing was sent (offline, or the same action still unanswered).
- Busy keys: `'use:' + itemId`, `'wear:' + wearSlot`, `'wd:' + kind`; `client.isBusy(key)`; `client.canAct`.
- `client.on(event, cb)` returns an unsubscribe function. Events: `'state'`, `'holder'`, `'cfg'`, `'pending'`,
  `'result'`. A result is `{ ok, code?, req, action: { t, ...fields }, meta }`; the buy's `action.t` is
  `'econ_wd_buy'` and `action.kind` is the piece id.
- `layers.open(el, id, onClose)`, `layers.close(id)`, `layers.isOpen(id)` (the economy module's window stack).
- `WEAR_SLOT_IDS`, `SEASON_WEAR`, `SEASON_SHOP`, `seasonPiece`, `seasonSaleOpen`, `accOf` from
  `shared/econ-season.js`; `itemInfo(kind)` and `iconFor(info)` from the economy client for names, colours and icons.

Things the builders provide:
- Builder 1:
  - `mountAccessories(person, accIds)`: `person` is the `Person` of `src/real/people/person.js` (it has `bones.head`
    or the head joint the hat code already finds, `bones.lFoot`, `bones.rFoot`, `material`, `lod`, and the hat fit of
    `hats.js`). The call puts the meshes for the known ids on the person and removes any others it put there before.
    Calling it twice with the same ids changes nothing. `mountAccessories(person, [])` removes everything.
  - `setAccessoryLod(person, lod)`: hides the near-only meshes when `lod` is 1.
  - `applyWearShader(material, accIds)`: sets the glove, shoe and sweater uniforms on a person's material; `[]`
    restores the plain look.
  - `ACCESSORY_BUDGET`: `{ [accId]: { draws, triangles } }` for the tests of section 9.
  - The lead calls these from `src/real/people/avatar.js` where the old hat call sits (on every body swap and look
    change).
- Builder 2:
  - `createWearPanel({ client, toast, onSelect, openShop, showShop, renderPicture, showRing, hideRing, doc, win,
    setTimer, clearTimer })` returns `{ el, render(opts), select(slotId | null), selected, onHolder(), dispose() }`.
    As built: `render({ picture: true })` takes the picture again (the Bag's first paint after it opens); `selected`
    is the selected slot's id or `null`; `showRing` and `hideRing` are the Bag's long-press ring.
  - Each slot element carries `data-econ-wear="<slot>"` (the Bag's existing drop target reads it).
  - `onSelect(slotId | null)` tells the Bag which worn slot is selected so its action bar can show **Take off**.
  - `openShop()` opens the stall window; `showShop()` returns whether the stall button shows.
  - `renderPicture(canvas)` returns a promise of `true` or `false`; the panel hides the picture on `false`.
  - `renderAvatarStill(engine, canvas)` in `preview.js` is the function the lead passes as `renderPicture`: it draws
    `engine.avatar` alone, lit from the front, on a transparent background.
- Builder 3:
  - `createSeasonShop({ client, layers, toast, sale, atStall, guideToStall, autoFocus, rack, doc, win, setTimer,
    clearTimer })` returns `{ open(), close(), render(), isOpen, dispose() }`. As built: `autoFocus()` says whether
    the confirm's button takes the keyboard focus (not on a touch device); `rack()` returns the pieces on sale.
  - `sale()` returns `{ on: boolean, open: boolean, endsAt: number, now: number }` (`now` already corrected to server
    time); `atStall()` returns a boolean; `guideToStall()` sets the map pin and returns nothing.
