# Phone HUD: density and overlaps (first-10-minutes report, item 8)

Lane PHONEHUD, 2026-12-09. Base: release 88 (`5c7afa11`). Source of the findings: `first-10-min-REPORT.md` row 8 and
the stills `first-10-min/phone/03-visitor-spawn.jpg`, `10-creator-step2.jpg`, `14-first-quest-nevadafit.jpg`,
`21-controls-help.jpg`.

## What is wrong today

On a 390x844 phone a cold visitor sees about 40% of the screen under controls and panels, and several things lie on
top of each other: the busker bar on the LEVEL UP banner, a tab pill cut mid-word ("UNR outf") in the character
creator, and the Customize drawer over the Character window after a sign-up from the Visitor chip.

## What the player sees after this change

### Phone (390x844), in play

1. **Snowballs only when there is snow.** The `0/5` row and the THROW button are not drawn while the player has no
   snowball and no snow pile in reach. They appear in the same frame in which any of these becomes true: the player
   carries at least one snowball, the owner-granted infinite-snow perk is on (always shown), a snow pile is in scoop
   reach (the Scoop button and the row appear together, as the invitation to scoop), scooping or charging is under way,
   or a duel is running. The tally pill after a hit is unchanged: it is anchored on its own, and is drawn for its full
   time also when the row and THROW have gone again (the last snowball thrown, no pile in reach).
2. **Three thumb buttons, not five.** The right cluster in the idle state is JUMP, RUN and BROOM. EMOTE leaves the
   cluster and becomes a 44 px smiley button directly beside the Chat pill (one social corner: Chat and Emote). It
   opens the same emote wheel. The rule is: the new button is drawn exactly while the resting Chat pill is drawn; in
   every other moment in which the thumb cluster is on screen (for example chat hidden, or the chat panel open beside
   the cluster) the old EMOTE button is in the cluster as today. Where the whole cluster is hidden today (the Menu's
   list open, a window over the screen), nothing changes: the wheel is exactly as reachable as it is today.
3. **Chat lines fade.** In the resting chat strip a line is readable for about 4 seconds after it arrives, then fades
   out (0.4 s) and takes no room; the Chat pill stays. One tap on Chat opens the full panel with every line, as today.
   Applies to every line of the strip (ambient and real alike). No line is dropped from the log.
4. **Top of the screen is one lane.** From the top: clock row, level bar, quest scroll and tracker, then the busker bar
   when the player is near Juno. The LEVEL UP banner and toasts are placed below whatever of these is drawn, never on
   it. Nothing in this lane overlaps the round map or the place name.
5. **Touch targets.** Every control of the in-play HUD and of the surfaces changed here (Chat pill, emote button,
   Visitor chip link, busker bar buttons, errand card buttons, creator tab pills) is at least 44x44 px.
6. **Three small defects.** The infinity glyph of the snow perk is at least 20 px tall. The professor errand card shows the whole "Show me the way" line. "CHILLED!" in the
   Snow Golem fight is drawn above the player's name tag, not on it.

### Phone, outside play

7. **Creator tabs.** In the character creator (step 2) every tab pill is whole at 390 px: the row wraps to a second
   line instead of cutting "UNR outfit".
8. **One window at a time.** Opening a top-level surface closes the top-level surface that was open before it;
   closing the new one does not bring the old one back. Top-level surfaces are the things that take the screen and
   wait for the player: the MMO windows (Character, Quests, Bag and the others of that shell), the classic modals
   (Settings, About, Help), the Full Map, the sign-up modal, the creator and the Customize drawer, and the feature
   windows built on the same window shell (market, wardrobe, pets, quad attractions). A dialog that belongs to a
   window (a confirm, an item detail) is part of it: it is never a top-level surface, it does not close its window,
   and it closes together with its window. Not surfaces, and never closed by this rule: the chat panel, the emote
   wheel, the Menu's list, toasts, banners, NPC talk and errand cards, the quest card. A surface that must not be
   interrupted (the sign-up modal while it holds typed text or a pending code, a running class game, the first-visit
   creator) stays, and the newly opened one yields instead. The table of surfaces as built is in the DRIFT file.
   This holds on phone and desktop. The reported case: signing up from the Visitor chip with the Character window
   open now shows Customize alone.

### Desktop (1440x900)

Unchanged, except: (8) one window at a time, and "CHILLED!" above the name tag (world-space, same fix). The snowball
row, THROW, the key list, the chat panel, the busker bar and the level-up banner keep today's places unless the
extended overlap check finds them overlapping at 1440x900: such an overlap is fixed in this lane and listed in
`docs/designs/phone-hud-DRIFT.md` with its before/after pair.

## How coverage is measured

`tools/qa/hud-density.mjs` (new), in the running game: every element under the UI root that is drawn (not hidden, not
`visibility: hidden`, opacity above 0) and paints something (a background, a border, text, an image or an icon) counts
with its border box; the boxes are rasterised on a 1 px grid and the covered pixels divided by the viewport's pixels.
Not counted: the full-screen touch layers that draw nothing, and world-anchored labels (name tags, place labels over
buildings), which belong to the scene. Circles count as their square boxes (an overestimate, the same before and
after). The idle walking state is measured for a visitor and for a signed-in student with the quest tracker, 20 s
after entering play (the one-time Help chip, the drag hint and the loading chip have left), as 20 samples one second
apart; the report gives median and maximum. Before and after are measured by the same script, on release 88 and on
this branch, at 390x844 CSS pixels with device pixel ratio 1, same spawn, same server settings (ambient people and
their chat stream on, as live: the chat lines are part of what a cold player sees, so they are part of both numbers;
a fading line counts until it is gone). Target: median 25% or less in both states.

## The overlap check

`tools/qa/corner.mjs` is the existing check (boxes via `tools/qa/lib.mjs`). Its region list gains the busker bar, the
level-up banner (both the MMO banner and the classic card), and the toasts; a new driver `tools/qa/hud-states.mjs`
puts the game into each state of this lane (idle, near snow, golem fight with CHILLED, busker + level up, errand card,
sign-up from the Visitor chip) at 390x844 touch and 1440x900, and exits 1 on any overlap between two HUD regions, any
region leaving the screen, any interactive HUD element under 44 px on the phone, or more than one top-level surface
open. A pure planner for the top lane has unit tests, so the busker / level-up / toast overlap fails `npm test` too.

## Switch

None. Every part is client presentation: no server message, save, price or rule changes, and nothing is added to
`deploy/public-build.env`. The part with the widest reach is "one window at a time"; it is covered by unit tests of
its rule and by the state driver's count of open surfaces.

## Not touched

The Welcome and sign-up screens' contents, the Full Map, the Menu's contents and order, shared CSS token values
(`--tj`, `--tr`, `--ts`, `--tg`, `--joy-*`, `--touch-*` keep their values; new rules use new names), ambient bots.

## Acceptance

- Coverage before and after, both idle states, method as above; median after is 25% or less.
- `hud-states.mjs`: zero overlaps, nothing off screen, one surface at most, in all six states, phone and desktop.
- Every touch target of the in-play HUD and of the surfaces named in item 5 is at least 44x44 px on the phone.
- THROW is on screen in the render after the first snowball is carried, and from the first render of play for a perk
  holder (the QA stack grants the perk to the test account before it enters play; the rule itself has unit tests).
- Emote wheel, chat panel, snow tally, scoop, busker actions: all reachable as before.
- Before/after pairs for the six states, phone and desktop, outside the repository.

## Cold read

One cold read of this text by Mistral Large 4 (2026-12-09, before the build): two blockers in the wording (whose
dialog closes with what; where EMOTE is when the Chat pill is not drawn) and eight notes; all ten are worked into the
text above.
