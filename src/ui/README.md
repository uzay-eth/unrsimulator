# src/ui

DOM + CSS over the canvas (no framework). Contract: `docs/ENGINE-API.md`, section "UI".

| file | what |
|---|---|
| `index.js` | `createUI(root, api)`; also `openMap()` / `closeMap()` (additive) |
| `loading.js` | loading screen (animated bar, stage label, tips, "still working" counter) and a thin strip if progress continues behind the title |
| `title.js` | title screen + character customiser (localStorage `unr-sim-look-v1`), Play (button or Enter) |
| `hud.js` | in-game HUD: chips (mode, Reno time, weather), top search, minimap, tool buttons, caption, settings + about modals, key handling (M, /, Esc) |
| `minimap.js`, `mapdraw.js` | minimap (world pre-rendered once to an offscreen canvas, rotated each frame) and the shared map drawing |
| `fullmap.js`, `search.js`, `places.js` | full-screen map (pan, zoom, labels, tap to pick) and type-ahead search |
| `touch.js` | joystick, drag-look layer, jump / bike / run buttons (only created when `api.isMobile`) |
| `modal.js`, `icons.js`, `util.js`, `ui.css` | helpers and styles |
| `sandbox.html`, `sandbox.js`, `fakenet.js` | stand-alone page with a fake engine api and a fake `api.net`: `/src/ui/sandbox.html?scene=title|loading|hud|map|search|settings|about|error&mobile=1` (uses `/data/world.json` when present). Extra params: `net=off|alone|online|retry`, `players=N`, `chat=1`, `pm=1`, `stream=1`, `signed=1`, `later=1` (features switch on after 2.5 s), `style=adventurer|student`, `cls=`, `cw=`, `banner=`, `lv=`, `nobanner=1` |

### Milestone 2 (shared campus, chat, Adventurer look)

| file | what |
|---|---|
| `presence.js`, `netutil.js` | player counter chip ("Just you on campus right now" / "12 on campus", banner counts on tap); safe helpers for `api.net`, `api.events`, `api.progress` (re-bind when they appear late) |
| `wheel.js` | expression wheel: 8 emotes (radial on desktop, grid on phones) + 12 phrases; key `G`, keys `1`-`8`, phone Emote button |
| `dialogue.js` | NPC dialogue panel (`ui.showDialogue`), talk hint / Talk button (`ui.setTalkHint`), toasts (`ui.showToast`) |
| `chat.js`, `chatmodals.js` | chat panel (Campus / Nearby / Messages), sign-in (email -> six-digit code), report, block, PM preference; hidden until `api.net.features` turn it on (protocol: `docs/SAFETY.md` section 3) |
| `lookstore.js`, `title.js`, `banner.js`, `sheet.js`, `levelup.js` | Part E: shared look (style, cls, colourway, banner), customiser with Student / Adventurer toggle and class picker, banner pick (first entry, once), character sheet (key `C`), level-up flourish and XP pops |
| `quickbar.js`, `target.js` | Part E2 (Adventurer only): quick bar slots 1-8, target frame; the four control toggles live in the settings modal |
| `social.css`, `adventurer.css` | styles; everything under `.is-adv` is the old-client interface tone |

### Launch (living campus, guests in the chat, About, phone fixes)

| file | what |
|---|---|
| `about.js` | About panel (`createAboutModal(api, onChange)`, also `fillAbout`): what it is, the not-affiliated line, "Some of the people you meet on campus are simulated.", privacy ("No accounts, no cookies, no tracking." while sign-in is off) with the one-sentence `SERVER_KEEPS`, data credits with licence links (OSM / ODbL, USGS 3DEP, Open-Meteo / CC BY 4.0, three.js and the rest of `THIRD-PARTY.md`), controls. Opened from the title screen ("About this project") and from the info button in the game |
| `stopped.js` | the net layer's `stopped` event (`{code: banned|kicked|version|replaced, until?}`): one calm panel per reason (reload button where it helps), the player chip says so; the game stays playable |

Chat panel at launch: it shows when any of `features.chat`, `.pm`, `.stream` is on. `stream` = the ambient lines for everybody (Campus and Nearby, history requested on join, guests included). With `chat` off the text field is replaced by a scrolling row of emotes and the 12 quick phrases and one line, "Typing is off for now. Use quick phrases to say hi." (no sign-in prompt; the "chat is logged" notice only shows while typing exists). Every phrase said through `api.phrase` (this row, the wheel) is echoed as a line under the player's own name in the open channel; `phrase` events from players nearby are lines in Nearby. The Messages tab exists only while `features.pm` is on. Signed-in typing is unchanged.

Phones (390x844): Jump 80 px with Run above it; Bike, Horse and Emote in one column to its left, all at least 50-56 px with 12 px gaps, right of the joystick (narrow phones and landscape shrink the set but keep 50 px); the chat, dialogue and talk hint sit above that column; the level-up card is smaller and sits mid-screen below the chips and the top-right buttons.

Chat rules the UI follows: names and texts are always `textContent`; guests see no chat text (S2 sends none); the "chat is logged" banner is always shown; on phones the chat is a slim bar above the stick and buttons and an expanded sheet that rides above the on-screen keyboard.
Keys: `G` wheel, `C` character sheet, `H` help, `I` bag (R is the horse, in the engine), `Enter` focus chat, `1`-`8` quick bar (Adventurer) or emotes, `E`/`Enter` advance a dialogue (the engine opens it on `E`), `Esc` closes the top layer.

Rules the UI follows: `root` is `pointer-events:none`, only panels and buttons take pointer events; the full-screen look layer exists only on mobile;
all `api.world`, `api.places` and `api.input` reads are lazy (the engine fills them in after `createUI`); no network calls; localStorage in try/catch.


### Hunt (help, bag, standing, toasts, unlocked looks)

Contracts: `docs/HUNT.md` ("Client seams"), `shared/hunt.js`. The UI reads `api.hunt` (`bag()`, `season()`, `standing() -> Promise`, `on(ev, cb)`, `unlocked(id)`) and `api.net.features.auth` (sign-in offered). Both may appear late or never: nothing here assumes them.

| file | what |
|---|---|
| `help.js` | help panel (`createHelpModal`; tabs Controls / The screen / Levels / Collecting / Riding; keyboard + mouse and touch both listed) and the one-time hint (`createHelpHint`: "Press H for help", a Help chip on phones; localStorage `unr-sim-help-seen-v1`, shown once, never blocks). Key H in the game and on the title screen, toolbar button, title link |
| `bag.js` | the bag (key I, toolbar button, hidden while there is no hunt): Things (what you hold, count, where found, tap to expand), Sets (progress, missing pieces are dark shapes with only the set's area, what each set opens), Looks (opened and locked, link to the character sheet = the look picker). Button to the standing |
| `standing.js` | standing panel from the bag: season name, time left, rule in plain words, `SEASON_TEXT` verbatim when sent, top list, your row, guest reason (only when `features.auth`), neutral empty states |
| `hunttoast.js` | pickup toasts ("+1 Autumn Leaf", "+1 Ivy Sprig - Quad Keepsakes 4/5") and the set-complete card; top of the screen, pointer-events none, same kind within 2.6 s counts up |
| `lookpick.js` | choice rows for colourways 4-5, saddle cloth, banner trim: locked ones show a lock and the set that opens them; used by the title customiser (tab "Horse and banner" on phones) and the character sheet ("Looks you can wear"). `lookstore.js` keeps `saddle`/`trim`, `clampToUnlocks(api)` puts back anything not unlocked once the bag is known |
| `huntutil.js`, `huntart.js`, `hunt.css` | api.hunt access and a watcher that survives it appearing late, bag view model, season time text; flat SVG pictures (and silhouettes) for the 8 kinds and the set pieces; styles for both tones (`.is-adv` = inventory slots, serif, ornate frame) |
| `fakehunt.js` | sandbox only: fake `api.hunt` |

Sandbox: `?scene=help|bag|sets|looks|standing` (`tab=` for help/bag), `hunt=off|empty|half|set|all`, `season=points|first|none`, `seasontext=...`, `standing=entries|empty|error`, `signin=1` (sets `features.auth`), `signed=1`, `me=far`, `nosets=1` (bag without `sets`/`unlocked`), `nobanner=1`. Hooks: `__hunt.got('leaf')`, `__hunt.piece('quad')`, `__hunt.everything()`, `__hunt.reset('half')`.

Words never used in any text (docs/HUNT.md): prize, money, dollars, USD, WolfBucks, Wolf Card, win, winner, reward, gift card, raffle, contest.
