# Play first: where the build left the spec, and why

Spec: `docs/designs/play-first.md`. Each line is a place the build differs from it or reads into it.

## Switch and wire
- `PLAY_FIRST=1` alone advertises nothing: the server reads it as on only together with `STUDENT_GATE=1`
  (`server/core/config.js isPlayFirstOn`). Without the gate nobody is a visitor.
- `GET /health` gains `openSignup` only while `playFirst` is on, not always: with the switch off `/health` is
  byte-for-byte as before.
- The visitor allowance is for guest holders only. A signed-in account that the gate still refuses gets nothing new.
- `year_arrive` stays refused for visitors: NevadaFIT never uses it.

## Welcome and tutorial
- The broom nudge says "press T" (the real broom key), not "press F".
- The nudge only arms for a visitor who skipped the tutorial and has not ridden 40 s into play, once a session.
- If `GET /health` has not answered when the Welcome card first paints (or page and socket are on different hosts, as on
  a two-port dev stack), today's card shows until the socket's features arrive, then switches. In production page and
  socket share a host and the probe answers seconds before the card appears.
- Desktop: Play now takes the keyboard focus on the Welcome card (today's card focuses nothing).
- A visitor who skipped the tutorial and then signs up has the account's tutorial stored as `skipped`, not `done`;
  either stops it running again.
- Closed-sign-up server: the card is 37 words (the UNR label is two words longer).

## Visitor play
- The Quest Complete card's last page for a visitor reads "Next: sign up free for classes, credits and more quests.
  Your progress comes with you." (a string the spec did not list).
- A server with no chat stream has nothing for a visitor to read, so there the chat bar says "Sign up to read and
  join campus chat." instead of "You can read campus chat."; compact chat on a closed-sign-up server keeps today's line.
- Chat button labels are unchanged ("Sign in to write" / "Sign in").
- Refusal fallback: `year_err visitor` carries no quest id, so the page treats it as NevadaFIT's refusal only while
  that claim is unpaid and under 15 s old; the visit then behaves as before the switch. A NevadaFIT the page had already
  marked done stays marked in that browser.
- Without the guide build switch (`VITE_GUIDE`, on in the public build) NevadaFIT is not in the quest line, so a
  visitor sees only the "next" line.

## Save card
- Cap: 3 automatic shows per tab session (sessionStorage `unr.playfirst.v1`: a count and a timestamp), each return
  6 minutes after a dismissal. "Save my progress" counts as a dismissal, so the card can return if sign-up is abandoned.
- `save_prompt` is counted once per page load (the funnel client sends each id once), not once per show.
- A moment's reconnect hides the card and brings it back without counting another show.
- A hidden card comes back only into a calm moment, never over an open Quest Complete card (first review's note).
- Phone: the card sits 82px above the touch buttons, clear of the Throw button and the snowball pill (the first
  playthrough had it over the top of both).
- Phone: the HUD's Visitor chip is hidden for a play-first visitor. The quest tracker takes the slot under the level
  bar where the chip sits (a student has no chip), and a play-first visitor has both; the first playthrough showed the
  tracker over the chip. Sign-up stays on the tracker's last line, the Quests window, the menu and the card. Desktop
  keeps the chip. A rule in `src/playfirst/prompt.css`, on a class the card's module sets; no HUD file changed.

## Merge
- The amount withheld is the guest's own `quest_reward` amount for that note (under 30 if its wallet was nearly full),
  bounded by what the guest still holds; nothing withheld, no `merge_cap` row.
- One QUICKWINS expectation changed (`server/econ/nevadafit-starter-wb.test.js`, "account already paid"): it asserted
  the guest's 30 carry anyway; it now asserts they do not.
- No new invariant check was added: the new `merge_cap` rows move 0 Wolf Bucks and the existing checks cover them.

## Funnel
- `first_reward` counts the first quest deed of a first session, whatever the quest (as `first_quest` is counted).

## Not done here (other lanes' files or follow-ups)
- The Quest Complete card's XP badge shows the page's own number (+60 XP), not the server's 80 and +1 credit, and the
  finished line in the Quests window says 60 XP too (QUICKWINS's rendering). The toast says "+1 credit · +30 WB".
- After the first chapter the tracker's box keeps its second, now empty, line under "Sign up to keep going"
  (QUICKWINS's tracker).
- Phone chat bar: the line says "Sign up to chat." and the button beside it still says "Sign in" (labels unchanged).
- Welcome: the card itself is 36 words. The whole screen is 60 with the fixed footer (the fan-project disclaimer and
  three links, 24 words, not this lane's text); it was 95.
- Visitor-facing lines elsewhere still say "for students" (Visitor chip tooltip, building banner, market, errands,
  Broom Master, Help standing). None says play does not count; listed in the lane's final message.
- A legacy guest who is already Level 5+ and undeclared has its NevadaFIT claim held (`must_declare_major`) and paid
  once after sign-up and Declare, not at once. Deferred, never doubled; a fresh visitor is never in that state.
- The Bag's store, counter and pet stall show their own generic `visitor` line ("... are for students, not visitors")
  to a play-first visitor who tries to spend there; only the Quad attractions got the new sentence (those files are
  other areas').

## Spending lock (added after the first review, Gemini 4 Neon's blocking finding)
- First build: the spec said "no spending" but the server did not enforce it. The store, pages, the wardrobe stall,
  the Quad attractions and pets had no visitor check, so with the switch on a visitor could have turned the 30 WB
  starter into claw keepsakes, buffs or tips, and a guest's keepsakes carry on an account's first merge: the starter
  once as the account's Wolf Bucks and once more as a guest's prizes. Now closed on the server while the switch is on
  (`server/econ/index.js` `visitorLocked`, tests in `server/econ/play-first-spend.test.js`).
- The lock is a list of allowed frames, not of refused ones, so a frame added later is closed to visitors by default.
- The lock also closes, for the time the switch is on, things a visitor's guest could do before it: buy at the store
  or the wardrobe stall, sell at the counter, play the attractions, buy a pet, with Wolf Bucks from older play or from
  the Snow Golem (which pays guest holders, as before). Those Wolf Bucks are kept and merge as before. Wearing, using,
  moving and throwing away what the guest holds still work.
- Left as it is: `quadfunHooks.onMergeInTx` also runs for a guest whose assets a later merge drops (QUAD_FUN's own
  design). With the switch on a visitor can no longer create attraction rows, so nothing new feeds it; guests that
  played attractions before the switch keep today's behaviour.
