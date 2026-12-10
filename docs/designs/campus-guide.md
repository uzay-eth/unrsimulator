# Campus Guide (first-10-minutes report, row 7)

In two cold ten-minute playthroughs no character spoke to the new player, and both times the player asked chat
"Where do I go for my first class?" nobody answered. This adds one greeter on the Quad and a scripted "Campus Guide"
that answers help questions in chat. Nothing about the ambient simulated students changes.

## 1. Switch

- Server: `CAMPUS_GUIDE=1` (default off). `server/index.js` attaches `server/campusguide/index.js` like quadfun/golem.
- Advertised the way the funnel is: after `welcome`, the server sends `{t:'cg_cfg', on:true, v:1}` to every connection
  (already-connected ones at attach). No `VITE_` line, no `/health` key, no client-to-server frame.
- Client: `src/campusguide/` is always in the build and does nothing until a `cg_cfg {on:true}` arrives on the current
  connection. A connection whose welcome is not followed by it (switch off, older server) removes the greeter again.
- Off means: no greeter, no chat reply, the chat pill exactly as today.
- Unswitched parts, all inert without the switch: the chat module's accepted-line event carries the cleaned text
  (server-internal, section 4); two funnel milestone ids exist (section 6); the display name "Campus Guide" is
  reserved, so no player can pose as the guide (section 3); a character can be marked as transparent to snowballs
  (only Sage is).

## 2. The greeter

- One standing character, id `hub-guide` (client-only, like the other `hub-` people: no XP, no server talk claim),
  name **Sage**, role **Campus Guide**.
- Where: Quad-local `lx -2.9, lz 14.4`, facing the arrival point (`faceDeg 191`), from `shared/campus-guide.js`
  (`CG_GREETER`); world position through `quadFrame`, so no second copy of a coordinate. No greeter when the map
  has no Quad outline. `shared/quad-hub.js` is not edited (both `HUB_FREE_SPOTS` are taken by the claw and the photo
  booth on the live set).
- Why there: it is on the walking line from the arrival point to the market arch. From every spawn candidate of the
  QUICKWINS arc (3.2-5.4 m around the origin; 47 candidates on the released map) and from the exact origin it is
  inside a phone's field of view without touching the camera (worst case 14.8 degrees off axis, phone half-angle
  18.6; a phone's view is 37 degrees wide, so only a spot on this line is seen from every spawn point); 9.3 m and
  more from every spawn candidate; 26.6 m from the Snow Golem spot, so outside the 9.2 m shockwave ring, outside
  the Golem's 25 m label-hide radius and behind the players who face the Golem; 18 m and more from the four Quad
  attractions; 5 m and more from the snow forts and snowman targets, off the line between the two forts. This is
  on the snowball lawn (lz 8..24, which the market keeps clear), so Sage is transparent to snowballs: no aim
  assist, no collision, no flinch. A test checks these distances against the map.
- Sage is always a full 3D body (never one of the square's baked cards, which are hidden on a phone until they are
  baked), and is removed again when the switch goes off.
- Cue: its name tag ("Sage · Campus Guide") shows from 40 m, and a bobbing speech bubble floats above its head that
  reads "CAMPUS GUIDE / Hi! Tap to talk" on a phone and "... Click to talk" on a desktop, sized so it stays readable
  from the spawn point (one draw call, drawn on a canvas, no asset file). The bubble is itself a tap target. Once this browser has talked to Sage the bubble shrinks to
  a small "?". Neither the tag nor the bubble is a world label, so an active Golem (which hides building labels and
  the 3D guide beam within 25 m) does not hide them; talking works during a fight.
- Talking: tap or click Sage or the bubble (the game walks you there), or stand within 3.5 m and press E / tap Talk, as for every
  other character. It opens the conversation box (`src/npcdialog`):

  > Hi, I'm Sage, the Campus Guide. What do you need?
  > 1 Where is my first class? · 2 How do I fly? · 3 What is there to do here? · 4 Goodbye

- Each of the three answers is at most two short lines, names one place and sets the pointer to it at once
  (`api.guide.setPin`: the "Map target" card in the tracker's place, the minimap arrow, the full-map pin, the
  beam; cleared on arrival or with its ×). The game treats a target within 14 m as reached, so when the player is
  already within 16 m of the place no pin is set and a short "<place> is right here." appears instead. Then
  "Something else" (back) or "Thanks" (close).

| Topic | Says (phone / desktop wording where keys differ) | Pointer |
|---|---|---|
| `first_class` | "Your first class is GEOL 101 at Paul Laxalt Mineral Engineering." + "Follow the pointer and start the class at the door." With a Menu "Classes" entry present: "...or open Menu > Classes." For a visitor the second line is "Follow the pointer. Sign up to take the class." | the geology building (`Paul Laxalt Mineral Engineering`) |
| `fly` | the real controls of the device (phone: the BROOM button, then hold CLIMB; desktop: T, then the climb key) + "The Broom Master at the BROOMS stall upgrades it." | `Broom Master` (fallback: `The Quad`) |
| `things` | "The Quad Market is past the arch: stalls, games and people to meet." + "Snowball targets are on the lawn right here." | the middle of the Quad Market, at its tree (fallback: `Morrill Hall`, with a line that names it) |
| `ask` (chat only) | "I can help with your first class, flying, or things to do." + "Or come talk to me on the Quad." | Sage |

  The wording lives in one table in `shared/campus-guide.js`; the greeter and the chat reply both read it, so the two
  cannot drift apart. A variant is used only when its place resolves; a test proves every topic resolves to a pointer
  on the released map with the live switches.
- "Classes" entry: the FIRSTCLASS lane builds it. Sage detects it at run time (a registered `openClasses` action or a
  menu-model item with id `classes`, never the page's DOM) and otherwise uses the wording without it.

## 3. Campus Guide in chat

- When a signed-in player whose account is younger than 24 hours (`CAMPUS_GUIDE_NEW_HOURS`, server clock) sends a
  campus or nearby line that the chat module accepted, the server runs `matchHelpIntent(text)` (pure, in
  `shared/campus-guide.js`): lower-case, strip accents and punctuation, then fixed patterns that need both a question
  shape (where/how/what/which/can I/help/lost ...) and a topic word. It returns one of the four topic ids or null.
  No model, no network, no storage.
- On a match the server sends **only to the asker** `{t:'cg_reply', topic, ch}` about 0.7 s later (after their own
  line). The frame holds a topic id and the channel, never text: the client renders the table's wording, so player
  text cannot be echoed. Nothing is stored in chat history and nobody else receives anything, so it cannot be used
  to fill other people's chat.
- Limits, per account (not per connection): the same topic at most once in 5 minutes, at least 10 s between two
  replies, at most 6 replies in 30 minutes; server-wide a safety valve of 300 a minute. A refused or unmatched line
  gets nothing at all (no "please wait"). When the 0.7 s timer fires the reply is sent only if that connection is
  still open and still signed in to the same account; timers die with the connection.
- The client shows the reply twice: as a line from **Campus Guide** in the chat log (its own colour and a "GUIDE"
  tag; not tappable for Block/Report/Message) with the two lines and a button "Show me: <place>", and, because
  sending a line closes the chat panel and the passive feed cannot be pressed, as one card above the chat pill with
  the same button, for 25 seconds or until pressed or closed. The button sets the same pointer as the greeter's
  answer.
- No player can take the display name "Campus Guide" (reserved with the other character roles).
- Visitors cannot post, so they never get a chat reply; everything the Guide can say is behind Sage's choices (the
  `ask` reply is Sage's greeting).

## 4. The one change inside the chat module

`server/chat/index.js` `onChat`: `emitEvent('chat', { conn, ch, text })` (the cleaned, accepted text is added).
Listeners today (stats, snow, econ) read only `conn`/`pid`; the stats privacy tests stay as they are.

## 5. Desktop chat hint

With the Guide on, the desktop pill that today reads a dim "Enter" becomes a full-contrast pill with a key cap:
`[Enter] to chat`, and it pulses gently until the player has opened chat once in this browser. Phone label ("Chat")
and all positions are unchanged.

## 6. Funnel

Two milestones, counters only: `guide_talk` (Sage's box opened; reported by the client, counted only while the
switch is on) and `guide_chat` (counted by the server when it sends a Campus Guide reply; a client cannot claim it).

## 7. Unchanged

Ambient students (behaviour, look, labels, reply limits); the quest tracker and quest chain; the first-class quest;
HUD layout; chat rules (sign-in, rate limits, filters, history); the Quad's stalls, attractions, arena and Golem.

## 8. Acceptance

1. Cold phone (390x844) and desktop (1440x900): Sage and the bubble are on screen at spawn without moving the camera.
2. Each of the three choices sets a pointer (card, minimap, map pin) to the named place.
3. A new account types "where do i go for my first class": exactly one Campus Guide line with a working pointer
   within 3 s; the same question again inside 5 minutes: none; "nice weather today": none.
4. `CAMPUS_GUIDE` unset: no greeter, no `cg_cfg`, no reply, the pill as before.
5. During an active Golem fight Sage's tag and bubble are still drawn and the talk still opens.
