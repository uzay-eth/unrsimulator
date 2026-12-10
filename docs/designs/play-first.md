# Play first (report item #1: "Visitor mode is a locked-out dead end")

Lane PLAYFIRST, 2026-12-09. Switch: `PLAY_FIRST=1` on the server, default off, no build flag.

## Why
186 of 199 guest saves did nothing. Today the Welcome screen leads with sign-up, a visitor gets no tutorial and no
quest, and within 45 seconds three screens say their play does not count (Quests, Bag, Chat).

## What the player sees (phone 390x844 and desktop 1440x900, same steps)
1. **Welcome**, about 35 words: eyebrow "University of Nevada, Reno", title "Welcome to campus", one line "Walk the
   Quad, fly a broom and finish your first quest. No sign-up needed.", primary button **Play now**, secondary button
   "Sign up / sign in" ("Sign in with your UNR email" on a closed-sign-up server), small note "Sign up any time to save
   your progress." The secondary label is right at first paint (from `GET /health`), so nothing flips on the way in.
2. **Play now**: no typing. Random look, the server's "Visitor N" name, straight onto the Quad.
3. **Compact tutorial** starts at once for a visitor: walk, look around, then the broom (mount, fly, land). Run and
   jump are left out for visitors so the broom comes inside the first 60 seconds. It runs once per browser.
4. **First quest**: NevadaFIT opens exactly as for a student (card, tracker, ring). Finishing it shows the usual
   Quest Complete card with the real reward: +80 XP, +1 credit, +30 Wolf Bucks, kept in the visitor's own save.
5. **After the reward** a small dismissible card: "Save your student & progress" / "Sign up free to keep your level,
   Wolf Bucks and NevadaFIT credit on any device, and to unlock classes, chat and the market." Buttons "Save my
   progress" (opens the existing sign-up) and "Keep playing". It returns at most twice more in a session: 6 minutes
   after a dismissal, and once at the start of a later visit that has progress. Never during the tutorial, a flight, a
   modal or a class. The Visitor chip, the Quests window and the Bag always offer the same sign-up on request.
6. **The three walls, softened** (only while PLAY_FIRST is on and the player is a visitor):
   - Quests window: the first quest and its state, then "Next: classes, credits and more quests. Sign up free to keep
     going. Your progress comes with you."
   - Bag: "Your Wolf Bucks and items are saved in this browser. Sign up to keep them on any device and to trade at the
     market."
   - Chat stays read-only: "You can read campus chat. Sign up to join in." (and, with nothing to read: "Campus chat
     opens when you sign up. Emotes and quick phrases (G) work right now.")
7. **Sign up** from any of these: the existing consent and code screens (SIGNUP lane), then the same XP, credit, Wolf
   Bucks and quest state are on the account, and the quest line continues.

Edge states:
- Closed-sign-up server: every "Sign up free" sentence above reads "Sign in with your UNR email" and the buttons use
  the existing enrol label.
- Returning visitor: Play now goes straight to play (no second tutorial); a finished NevadaFIT is not offered again.
- Switch turned off while a visitor plays (or an older server): the server answers `visitor`; the page drops back to
  today's visitor screens without an error.
- Storage blocked: the browser keeps no visitor token, so each load is a new visitor (as today); the save card's
  bookkeeping never throws.
- Two tabs: both show the same visitor save; the quest pays once.

## Server rules
- `PLAY_FIRST=1` needs `STUDENT_GATE=1` (without the gate nobody is a visitor and nothing changes). It is advertised as
  `playFirst: true` in the welcome / features frames and in `GET /health` (which also gains `openSignup: true`).
- A visitor stays a visitor: `canStudy` is still false. The only new allowance is `year_quest` (and its kept walk
  claim) for the ids in `shared/playfirst.js` `PLAY_FIRST_QUEST_IDS` (`nevadafit`), with every existing server check
  (on foot, at the place). No walking or minute XP, no discoveries, no classes, no Declare, no market, no spending.
- So everything a visitor can earn is keyed and once per holder: the deed `q:nevadafit` (XP, credit) and the ledger
  row `quest_reward nevadafit` (+30 WB, QUICKWINS).
- **A visitor keeps Wolf Bucks, an account spends them.** While the switch is on, a visitor's guest holder may open
  its Bag and handle what it already holds (`econ_hello`, `econ_move`, `econ_sort`, `econ_use`, `econ_unwear`,
  `econ_destroy`, `econ_guide_done`; none moves Wolf Bucks). Every other economy frame, also one added later, is answered `visitor`:
  the store, the counter, pages, the wardrobe stall, courses and tasks, pending claims; and so are the Quad
  attractions (claw, food truck, tips) and pets, at their one door into the books (`runQuadFunRequest`,
  `runPetRequest`). The market keeps its own account check. So a guest's Wolf Bucks reach an account only as Wolf
  Bucks under the merge's rules, never as prizes, buffs, collection entries or tips. The attractions show
  "Spending Wolf Bucks comes with an account. Yours are kept for it." With the switch off this lock refuses nothing.

## Merge (money)
The existing merge is kept: YEAR marks the guest merged in one conditional UPDATE inside one transaction (idempotent,
two-tab and retry safe), deeds arrive by key (never twice), ECON carries Wolf Bucks only on an account's first
carrying merge, capped, and drops every later guest's. One rule is added, unswitched because it is a money invariant:
- **The NevadaFIT starter is once per player.** If the account already holds its own `quest_reward nevadafit` row, the
  guest's copy of those Wolf Bucks does not arrive: it is taken off the carried amount and logged as a `merge_cap` row
  (`quest_reward nevadafit dropped N`). A guest's row still closes the reward for an account that has none (existing).
Farming check: N guests into one account pay once (first carrying merge, deed by key); N guests into N accounts is N
verified e-mail accounts each paid once, the same as playing NevadaFIT on each.

## Unchanged
With `PLAY_FIRST` off (or unknown to the page) every screen, frame and refusal is as today. Students are untouched
either way. Chat posting still needs an account with the 18+ consent. Legal text, prices, `econ-released-1`, bots.

## Funnel
Two counters, no personal data: `first_reward` (server, the first quest deed of a first session) and `save_prompt`
(page, the save card shown). `onb_visitor` keeps counting the Play now click.

## Acceptance
Cold, fresh storage, phone and desktop: page open to moving with zero typing; on a broom inside 60 s; NevadaFIT
finished as a visitor with the reward on screen; the save card after it; sign up; the account shows the same XP, WB
and quest state once; a second merge attempt adds nothing. `PLAY_FIRST` off: today's Welcome and today's three walls.
Tests: the visitor allowance and its refusals, the merge cases (retry, two tabs, second guest, account already paid,
guest then account), econ invariants clean after each.
