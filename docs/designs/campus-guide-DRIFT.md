# Campus Guide: where the build left the brief or the spec

Spec: `docs/designs/campus-guide.md`. Each line says what changed and why.

## Against the lane brief

- **Not on `HUB_FREE_SPOTS`.** The brief suggested one of the two free ring spots. On the live set both are taken by
  the claw machine and the photo booth (`shared/quadfun.js`), and they are 33 m and more from the arrival point, out
  of a phone's view. Sage stands at Quad-local (-2.9, 14.4), from `shared/campus-guide.js`; `shared/quad-hub.js` is
  untouched.
- **On the snowball lawn.** A phone sees 37 degrees. Only a spot on the line straight ahead of the arrival point, 12 m
  or more out, is on screen from every spawn point of the QUICKWINS arc; that line runs through the snowball lawn
  (lz 8..24, which the market keeps clear). Sage is therefore transparent to snowballs (no aim assist, no hit, no
  flinch; `userData.noSnow`, one filter in `src/snow/system.js`) and stands off the line between the two forts.
- **"First session" is the account's first 24 hours** on the server (`CAMPUS_GUIDE_NEW_HOURS`), because signing up
  reloads the page and a reconnect must not end it. The greeter is for everyone.
- **A fourth chat answer, `ask`.** A new player who only writes "help" or "i'm lost" gets "I can help with your first
  class, flying, or things to do" and a pointer to Sage. It says nothing Sage's greeting does not say.
- **The chat reply goes to the asker only**, not to the channel. Nobody else sees it, so no player can make the
  server write into other people's chat.

## Against the first spec (after the cold read by Gemini 4 Neon)

- Spot moved from (-2.2, 12.6) to (-2.9, 14.4): the first one sat on the line between the two snow forts and inside
  the Golem's 25 m label-hide radius.
- The spec said snowballs do not collide with characters. They do; hence the filter above.
- Sage is added with `addCampusPerson`, not `addHubPerson`: a hub person is turned into a baked card on a phone and is
  hidden until the cards are baked (up to 20 s). `TalkableManager.removePerson` is new, so the switch can go off.
- The bubble is a press target of its own: the game's pick point is chest height, 44 px, and misses a bubble.
- A pin within 14 m counts as reached and clears at once. The Market answer points at the market's tree (25 m from
  Sage), and within 16 m of a target the game says "<place> is right here." instead of setting a pin.
- The reply also shows as a card above the chat pill: sending a line closes the chat panel, and the passive feed
  cannot be pressed.
- "Campus Guide" is a reserved display name (`shared/names.js`).
- `guide_chat` is counted by the server, not reported by the client; `guide_talk` is counted only while the switch
  is on. Server-wide cap 300 a minute instead of 30 (30 let five new accounts starve everyone else).
- Wording: no "gold pointer" (the pin is blue); the phone line names BROOM and hold CLIMB, the desktop line T and
  hold Space, as the code has them.

## Against the builders' briefs

- Client tests are in `src/npc/campus-guide*.test.mjs`, a folder the test script already globs, so `package.json`
  (one line shared by six lanes) is not edited.
- After a reconnect the client keeps the switch state for 3 s and turns it off only if that connection's `cg_cfg`
  does not arrive; turning it off at every welcome would rebuild Sage on every reconnect.
- Sage's answer shows its two lines as two sentences of one paragraph: the conversation box ignores line breaks.
- The bubble keeps a constant size on screen and is hidden beyond 45 m; it is a press target within 30 m.
- In a build without the chat box (`VITE_CHAT_BOX=0`, not the live build) the one-line strip shows the reply without
  a button; the card carries the button.
- Per-account limit entries live until their 30-minute window ends, also across sign-out, so signing out and in does
  not reset them.
- When a line fits two topics, "things" wins over "ask".
- Extra files touched for the seams, each a few lines: `src/npc/index.js` (pass-through for `removePerson`),
  `src/net/overlay.js` (Sage's tag is never one of those a phone drops), `src/snow/system.js`.

## After the first review and the QA run

- A press on the bubble while the player is mounted (broom, horse, bike) is taken and does nothing, as a tap on any
  other character does while mounted. Walking up and pressing E or Talk still works after dismounting.
- The bubble is not a press target while a panel is open (conversation, typing in chat, directory, player menu, the
  Menu), so it cannot open Sage underneath one.
- The Enter pill also pulses for a visitor (who cannot post but can read); the first version pulsed only signed in.
- The help matcher takes first-person and impersonal questions only ("where do I…", "how do you fly", "what is
  there to do"), so a line about somebody else ("where does she go for class") gets no reply.
- The reply card's button wraps a long place name on a phone; the first version cut it at "Show me: Paul Laxalt Min".
  This two-line stylesheet change and its test were made by the lead, not by a builder.
- After the rebase onto the quick-wins `main`: the onboarding tutorial there drops every toast that is not forced. The
  "<place> is right here." line is the answer to the player's own press, so it is sent forced (one line, by the lead).

## At the release rebase (onto b306ee1f: PLAY_FIRST, FIRST_CLASS, SIGNUP_COMPACT)

- The cue bubble slides sideways (in sixteenths of its width, at most a quarter) to stay 8 px inside the screen, and
  its tail is drawn the same amount the other way so it still points at Sage. On a 390 px phone a spawn that put Sage
  15 degrees off centre cut the text at "Hi! Tap to tal".
- "Menu > Classes" is offered when `api.academics.firstClass` is set: FIRST_CLASS adds its Classes tile in
  `src/mmo/index.js` from exactly that, so the tile is not in the plain Esc menu model the Guide looked at before.
- `server/stats/stats.test.js` (not the Guide's file; changed at the release coordinator's request): the integration test stops the hub's real
  tick timer before it jumps its clock 90 s, so a tick can no longer finish the 100 ms class before the server sees
  the dropped socket. Assertions unchanged.
- Funnel milestones are now 34: the 32 of main plus `guide_talk` and `guide_chat`, placed after `first_chat`.
