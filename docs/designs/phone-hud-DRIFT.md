# Phone HUD: where the build left the spec

Spec: `phone-hud.md`. Every entry: what the spec says, what was built, why.

## Density (items 1-3, 5, 6)

1. **Emote opens on `click`, not on `pointerdown`** like the old thumb button. The wheel's scrim lies over the new
   button; opened on pointerdown the same touch closed the wheel again.
2. **The snowball row and THROW keep their room while the tally pill is up.** After the last snowball is thrown and
   hits, the row and THROW are not drawn and not touchable, but their boxes stay (`visibility`) until the tally pill
   and its card have gone, so the pill above them does not move. Otherwise they have no box at all.
3. **"A pile in reach" includes an empty pile.** The row then shows with the "Pile depleted" hint, as today.
4. **44 px boxes with today's look.** The Chat pill, the Visitor chip and the round map's rotate button keep their
   drawn size; the tap box around each is 44 px (the drawn part moved to a pseudo-element). The Visitor chip's box
   being taller, the space above and below it in the left column grows by about 7 px. The rotate button's box takes
   the lower middle of the round map: a tap there turns the map instead of opening it.
5. **The new emote button also steps aside** while chat typing is under way or a window is open; in each of those
   moments the old EMOTE button is back in the cluster, so exactly one of the two is drawn whenever the cluster is.
6. **Chat lines are keyed by author and words**, not by element (the chat redraws its strip): the n-th repeat of the
   same words by the same person gets its own 4 seconds.

## Top lane (item 4)

7. **Desktop 1440x900 changed.** The extended check found Juno's busker bar drawn over the clock at the top centre
   (bar 551,12-889,56 on clock 618,16-822,56). The bar now sits one gap under the clock (top 64), and a toast that
   would then meet the bar moves from 68 to 116. Everything else on desktop keeps its own place.
8. **A thing with no room waits.** Below the middle of the screen nothing of the lane is drawn: near Juno on short
   phones (360x640: the toast; 320x568: banner and toast) the words are held and shown, in order, once there is
   room. A party invite never waits (it has buttons and a timer): it is placed under the lane even past the middle.
9. **Below 360 px wide** the "Juno" label leaves the busker bar so its four 44 px controls fit one row.
10. **The errand card is fixed in the shared conversation box**, from this lane's stylesheet: on phones a page with a
    card no longer caps its list of choices at 100 px, and so that the card above the choices is not squeezed, the box
    of such a page may grow up to 64 px from the top (just under the clock row; other pages keep 184 px). For the
    length of that page it lies over the level bar, the quest scroll and tracker, the Visitor chip and the round map,
    and what it lies on is not drawn meanwhile (no map corner beside the box); it is back when the page or the box
    closes. Where that is still not enough the words and the card scroll, then the whole box. Every conversation with a card gets this (the Quad market answers
    too), not only professors' errands. The box's own sheet is loaded later than this lane's and has the same
    selector for the cap, so the class is written twice in ours (`.npcdlg.npcdlg`) to win whatever the order. The
    desktop box is not changed: an active errand's fourth choice is still reached by scrolling the list there.
11. **An open conversation box ends the lane on a phone.** A toast or banner with no room above the box waits and is
    shown when the box has closed; Juno's bar is not drawn while the box lies on its place.
12. **Pops that cannot be shown again go first.** Under the banner the order is the "+30 XP" pop, the Golem's toast,
    the hunt's toasts, and last the plain toast: when the lane is full it is the toast that waits, because its words
    can be shown again and theirs cannot.
13. **The Snow Golem panel moves down for a visitor** (found by the check, not in the lane's list): on a phone it was
    drawn on the Visitor chip. It now sits one gap under the chips of the left column (52 px lower while the Visitor
    chip is up), and the "Chilled" chip goes with it. The "Chilled" chip is a fixed box of the lane on both sizes, so
    a toast is no longer drawn on it. A toast under the panel then ends where CHILLED! now starts (above the name
    tag): in a Golem fight the hit pops are drawn over a toast, not under it (0.9 s each, on their own dark pill).
14. **The resting chat strip is narrower in two places** (found by the check). Phone: it ended 12 px inside the Scoop
    button's box and now ends one gap before it (20 px narrower, always). Desktop: its lines ran 6 px into the key
    panel at 1440x900; while that panel is drawn on the same rows the strip ends one gap before it (338 px instead of
    352 at 1440). "Open the Market" on the market board's prompt card is 44 px tall on phones (was 40).

## One window at a time (item 8)

15. **A window opened from inside a window stays with it.** Menu -> Character, Character -> "Browse UNR courses",
    Quests -> a quest letter, the Advisor -> Departments: a surface that opens within 0.9 s of a tap or click inside
    another open surface is that surface's child. Both stay (Esc goes back, as today), they close together, and the
    pair counts as one. A hotkey is not a tap: C then I on a desktop gives the Bag alone.
    Only a window of the window layer can be such a child. A classic modal, the Full Map, Customize and the rename
    box are drawn under that layer, so one opened from inside a window (the sign-up from Character's enrol button)
    is a surface of its own and the window closes: as a child it would have opened hidden behind its parent.
16. **More surfaces must not be interrupted than the spec names.** Besides the sign-up modal with input, a running
    class game and the first-visit creator: the "shared campus stopped" notice, the rename modal, the Declare gate,
    the Advisor conversation, and UNR verify and Report while they hold input. While one of these is open a newly
    opened surface closes again after 0.35 s (the short wait lets a sign-up that is itself finishing hand over to
    Customize). A blocking surface protects its whole family (a parent is not closed while its child holds
    input). Report's reason buttons are not input: it blocks once a note is typed.
17. **The Menu window is a surface; the Menu's list is not.** "The Menu's list" of the spec is read as the calm HUD's
    list of tools. The window titled Menu of the MMO shell is a window like the others.
18. **"Choose your banner" is left out of the table**: the HUD already closes the others when it opens.
19. **Two lines outside this lane's files** (commit `seam:`): `src/mmo/index.js` `openWin` does not close the HUD's
    panels while a blocking surface is open (it would wipe a typed e-mail before the rule could act), and
    `src/ui/hud.js` gains `closeMap()` (the map's own close button closes every HUD panel, the one that just won
    included, so the rule always closes the map through `closeMap()`).
20. **Surfaces as built**: the table is `SURFACES` and `MMO_TOP` in `src/ui/calm/phone/one-surfaces.js` (name,
    selector, close path, when it blocks). Not surfaces, never touched: chat, the emote wheel, the conversation box,
    the person menu, the invite, toasts, banners, the quest card.

## Small defects (item 6)

21. **CHILLED is placed in screen space and stays with the player.** The name tag has a fixed height on screen at
    every camera distance, so a fixed height in the world cannot clear it at every zoom: the pop's anchor is lifted by
    tag height + 8 px + half the pop, turned into metres at the player's depth. The wave throws the player (a hop and
    a slide), and a pop left where the player stood was passed by the rising tag in its first frames, so the anchor is
    asked anew each frame: `showEventPop` (src/snow/system.js, src/snow/throw2-ui.js) takes a function for that.
22. **The infinity sign** is 50 px type on an 11 px line (its ink is 21 px tall); the row keeps today's height.

## Measurement

23. **The base is 25-29%, not "about 40%".** The report's still was taken in the first seconds (loading chip, Help
    chip, drag hint and three chat lines still up) and estimated by eye; the tool counts text by its own lines and
    measures 20 s after entering play. The same state moves about 3 points between runs with the number of ambient
    chat lines, so every number is given as three runs.
24. **A first visit is measured** (the Help chip not yet seen), as a cold player has it; on desktop this is what
    shows the key list.
25. **The first quest's note card is outside this lane** (quest tracker and chain belong to another lane of this
    release). Open, it alone is about 20% of a phone screen; the idle state of the spec is the student with the
    tracker and the card closed, and the card-open number is reported beside it.
26. **The check allows half a pixel** on the 44 px rule (a 44 px box under a running transform measures 43.99: the
    bobbing quest scroll).
27. **The creator's own controls are reported, not failed.** The name box (38 px), the two person buttons (32), the
    body cards (41.8), the colour swatches (34), "Surprise me" (29.2) and "← Name & person" (28.4) are under 44 px on
    a phone, in the first-visit creator and the in-game Customize drawer alike. The spec names the creator's tab pills
    only (they are 44 now); the rest is the creator's layout and is listed by the check under `scopedOut`.
