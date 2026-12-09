# Wear from the Bag, and the Christmas outfits: drift record

What this is: the plan (`wardrobe-christmas.md`, version 2) read against what was built, section by section, before
the final head. Every difference found is listed here with how it was closed. "Closed in the spec" means version 3 of
the spec now says what the code does. "Closed in the code" means the code was changed to do what the spec says.

After this record there are **no open differences** between `wardrobe-christmas.md` (version 3) and the code.

How it was checked: each numbered section of the spec was read beside the files it names; the numbers were read from
the code or recomputed (prices, the end instant, the look field's limits, the triangle and draw-call budget, the
picture's size, the Bag's height limit); each behaviour was matched to the test or the browser step that shows it.

## 1. Differences closed in the spec

| # | Section | Version 2 said | Built | Why |
|---|---|---|---|---|
| 1 | 7 | A worn slot shows the piece's icon; only an empty slot shows the slot's name. | Every slot shows its name (Hat, Top, Hands, Bottom, Shoes) under the icon. The piece's name is the tooltip, the spoken name and the action bar's line. | A piece's name in a 52 px slot was cut to three letters ("Sno…"); the slot's name always fits and says where a piece goes. |
| 2 | 7 | Nothing about icon outlines. | A wear piece's icon has a thin light outline, in the panel and in the Bag's grid while the panel is there. | A navy or dark red icon could not be seen on the dark panel. |
| 3 | 7 | Three screens: desktop, phone upright 390x844, phone on its side 844x390. | A fourth case: an upright phone up to 780 px tall gets the one-row panel (no picture). | Found by the layout sweep: at 375x667 the picture was cut by 34 px and no row of the Bag's grid was in sight when the Bag opened; at 360x740 the first row showed 1.6 px. With one row the whole first row is in sight. |
| 4 | 7 | The stall button reads "Christmas stall" everywhere. | In the one-row panel it reads "Stall" (spoken name unchanged) and stands in the slots' row where the Bag is wide enough. | "Christmas stall" never fitted beside five slots, so during the sale the panel was two rows (91 px) on every phone on its side. |
| 5 | 7 | Nothing about tooltips. | A Bag tooltip's name is in the panel's text colour, with a square of the item's colour before it. | Asked for during the build: a dark piece's name in its own colour measured 1.46:1. Now 17.46:1, measured in the browser on the Nordic Sweater. Four lines of the economy's stylesheet. |
| 6 | 7 | The desktop panel is about 140 px tall. | 151 px. | The slots' names (difference 1) add a line. |
| 7 | 8, 9 | A QA switch forces every near avatar into a full outfit. | The QA build's hook dresses the local avatar only and lets the QA script read the page's Bag and sale state. The worst case is made of twelve other players who own and wear a full outfit through the server. | The pieces then reach the screen by the look, the way they do in play, so the measurement also covers that path. The hook is in no public build (the packer refuses its key). |
| 8 | 9 | Weather off; the counters of state (c) only; Bag open on the phone profile, one second. | The weather as the server deals it, the same for both builds; twelve other players stand by in every state; the draw budget is checked in states (b) and (c) from the usual frame (the median of 300), and the largest frame is recorded for both builds; Bag open on both profiles over 1.5 s. | The other players have to be there in the baseline too, or the baseline would not pay for their bodies. A single frame's counters can land on a frame with an extra pass of the scene, so the median is the honest figure. |
| 9 | 10 | `src/econ/errors.js` gets three texts. | Not edited: the wardrobe registers its texts through the economy's `addErrorText`. | One file less of the economy's is touched. |
| 10 | 10 | `docs/night/integration/SWITCHES.md` gets the switch. | Not edited. | That page stops at broom flight and lists none of the later switches. The switch is in the spec's header, in the comment of `deploy/public-build.env` and in the pull request. |
| 11 | 10 | The file list. | Also: `src/wardrobe/install.js` (the installer, split from `index.js` so the node tests run it without 3D code), `shop.css`, `sandbox.html` and `sandbox.js` (a page for looking at the meshes; in no build), `tools/wardrobe-fit/harness.js`, named lines in `tools/econ-fit.mjs` and `tools/econ-fit/harness.js`, one line in `package.json` (the test list), four lines in `src/econ/econ.css` (difference 5), one icon line in `src/econ/inventory.js` (the Hands slot). | Each is needed by something the spec asks for (tests in `npm test`, the layout sweep, the Hands slot's empty outline). |
| 12 | 13 | QA on three screens; a hat is dragged on every screen. | QA on four screens (375x667 added for difference 3). The drag is made on the desktop; on the phones the same two moves are made by long-press and by the Wear and Take off buttons. | The fourth screen has its own layout. The spec's player loop gives the phone long-press and the buttons. |
| 13 | 14 | The builders' interfaces. | `createWearPanel` also takes `showRing` and `hideRing` and returns `selected`; `render({ picture: true })` takes the picture again. `createSeasonShop` also takes `autoFocus` and `rack`. | Needed by the Bag's long-press ring, by the action bar, and by the tests. |
| 14 | 12 | Limits. | Six layout limits added (the Bag at the Joe; the stall button's own row on a 667 px phone on its side; a keyboard's focus in a small window; a screen on its side too narrow for the Bag itself; an upright screen too short for the Bag itself; a build without the window shell). | Found by the layout sweep; each is described in section 12 with its size. |

## 2. Differences closed in the code

| # | Section | The spec says | The code did | Fix |
|---|---|---|---|---|
| 15 | 6, 9 | The player's own avatar is always near, so its Elf Shoes toes are drawn. | On the low tier (phones) the player's own toes were hidden with everyone else's. | The player's own near-only pieces are drawn on every tier (`src/real/people/avatar.js`); a test covers both tiers. |
| 16 | 6 | The picture shows the player's avatar. | About two pictures in five showed the hat and the shoes without the body. | The body's bones are brought up to date before the picture is drawn and again after the world is put back (`src/wardrobe/preview.js`). The QA script now takes the picture twenty times in a row and fails if the body is missing once. |
| 17 | 7 | The stall window's rows: icon, name, slot, price, Buy. | Three class names were shared by the panel and the stall, so the stall's rows were 125 px tall with dashed boxes. | The stall's classes were renamed; a test forbids the panel's names in the stall. |
| 18 | 2, 7 | The Bag is as before under the panel. | After the rebase onto the Skill Books change, a test of this branch counted the body's children by position. | The test now names what must come before and after the wear slots. No shipped code changed. |
| 19 | 6 | The picture shows the full standing avatar on every display. | Calling `renderer.setViewport` after `setRenderTarget` multiplied the offscreen viewport by `pixelRatio`, cropping the portrait on Retina desktops (2x) and release 75 phones (1.5x). | Removed the two `renderer.setViewport` calls during the offscreen passes (`src/wardrobe/preview.js`) so `setRenderTarget` keeps each target's exact pixel viewport, nested `finally` so renderer restore still runs if LOD restore throws, and added a DPR 1.5/2 regression test (`src/wardrobe/panel.test.mjs`). |
| 20 | 7 | Nothing behind the Bag or stall sheet bleeds through the wear panel or stall button on phones. | The Bag window (`--panel-bg`, 95% alpha) and stall button (`--m-btn`, 8% white) let HUD wear/purchase toasts (`Wearing Elf Shoes.`, `Bought Santa Hat...`) and 3D labels behind the phone sheet show faintly through the stall button and stall rows. | Closed the alpha of `.econ-inv.mmo-win.wd-on`, `.wd-panel .wd-slot`, `.wd-panel .wd-stall-btn`, and `.wd-shop.mmo-win` to `1` via relative colour syntax (same pattern as `econ.css` slots), hid `.toast` visually behind `.econ-inv.wd-on` / `.wd-shop` on `.compact` phones (leaving DOM `hidden` intact), and added CSS + browser gap/opacity/toast assertions in `panel.test.mjs`, `shop.test.mjs`, and `tools/qa/wardrobe-qa.mjs`. |
| 21 | 3.3, 14 | The Christmas stall stands at the Quad Outfits stall once the Quad market is live, while keeping Joe's counter as a fallback. | The Quad market hub (`VITE_QUADHUB=1`, release 79) landed before Wardrobe shipped, bringing the Tree Ring `OUTFITS` stall (`hub-outfits`) with the `openSeasonShop` conversation-box action. | Added `src/quadhub/outfits-wire.js` (zero `src/wardrobe/` imports) to register `openSeasonShop` and pass the `hub-outfits` spot to `api.wardrobe.setStallSpot` (with `api.wardrobeStallSpot` fallback for late boot), extended `server/wardrobe/index.js` `stallAt` to accept on-foot buys within `14 m` of `campus.hubSpot('hub-outfits')` alongside the Joe fallback, and updated `src/wardrobe/install.js` + `shop.js` away banner and "Show me" pin to point to the Quad Outfits stall when set. |

## 3. Checked and equal

- Section 3.2: seven pieces, their ids, names, slots, prices (350, 380, 450, 500, 550, 600, 650; 3,480 in all),
  accessory ids, `seasonal`, `xmas-2026`, the band 100 to 20,000.
- Section 3.3: the end instant 1798358400000 (2026-12-27 08:00:00 UTC); the three conditions; the countdown from the
  server's clock.
- Section 3.4: one stall place, the Joe, 40 m, the economy's own on-foot test.
- Section 3.5: nothing in the build changes what a player earns; the figures stand. The ledger kind is `season_buy`,
  and the economy's weekly report prints it (a server test reads the report's line).
- Section 4: no table and no schema change; the look's `acc` is at most 8 distinct ids matching
  `^[a-z][a-z0-9-]{1,23}$`, sorted, never stored.
- Section 5: the refusals in the spec's order (`season_off`, `season_closed`, `not_for_sale`, `not_at_place`,
  `not_enough_silver`, `bag_full`); one transaction on success; `econ_cfg.wardrobe = { sale, endsAt, now }`; a client's
  `acc` removed at connect and on a look edit.
- Section 6: hats one draw call each (Santa Hat 450, Snowflake Beanie 530, Reindeer Antlers 430 triangles; the limit is 600); Elf Shoes toes two draw calls,
  108 triangles each (the limit is 120); gloves and sweaters in the shader, no mesh; near within 22 m; the picture is
  240 x 400 pixels and is not read back from the GPU synchronously.
- Section 7: the Bag's height limit `min(88vh, 880px)`; the stall window's rows, reasons, confirm and closed state.
- Section 9: measured on a real GPU, five alternating rounds per profile; the table is in the pull request.
- Section 10: `src/mmo/**`, `src/ui/**`, `src/realm/**`, the course path, the market and the database schema are not
  touched.
- Switches: `VITE_WARDROBE` (client, default on in the public build, allowed by the packer), `WARDROBE_ENABLED` and
  `WARDROBE_SALE` (server).

## 4. Told to other owners, not differences

- The economy module: a look edit in the character creator still drops the old colour pieces' colours until the next
  reconnect (spec section 1; unchanged here). The new pieces do not have the gap.
- The economy module: its stylesheet hides its side column while one of its own windows is open in a build without
  the window shell; the stall window is not in that rule (spec section 12, last limit).
- The Quad work: a stall in the world calls `api.wardrobe.openSeasonShop()` and adds its place to
  `shared/econ-season.js` (spec section 3.4).
