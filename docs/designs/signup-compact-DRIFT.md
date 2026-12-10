# Sign-up compact: where the build left the spec, and why

Spec: `docs/designs/signup-compact.md`. Wording: `docs/designs/signup-compact-COPY.md`.

## 1. The page reload after sign-in is not removed for returning accounts

The lane text asked for "no 4-second page reload after sign-in". Measured on release 88 (Metal rig, new address each
run):

| Case | Reload | Code submitted to next screen |
|---|---|---|
| First-time sign-up on the Welcome screen, phone | none | 84 ms (Creator step 1) |
| First-time sign-up on the Welcome screen, desktop | none | 83 ms |
| First-time sign-up in the game as a visitor, phone | none | 108 ms (dialog closed, same spot) |
| First-time sign-up in the game as a visitor, desktop | none | 127 ms |
| An account that already has a save in this browser signs in over a guest page, phone | **page restarts** | 3.7 s (start screen again) |

So the wall in the report's table ("Code submit to Character Creator Step 1: 4,094 ms, full page reload") is the last
row: the report's harness signed in with an address that already had a save in that browser. A new player never meets
it.

The restart is `src/onboard/owner.js`: each person who plays in a browser has their own save slot, and when the page's
slot changes hands the page starts again so nothing of the previous person stays in memory. Removing it means the
quests, the local progress and the three First Year chapters each reloading their save live, under that file's
shared-browser privacy rule. Only the quest save has such a path today. That is a change to a hard invariant across
three subsystems, wants its own job with two outside reviews, and was not built here.

A read-only study of the code (this job) found:

- The general case (signing in while playing, or a guest who has any progress) needs each of the three modules to
  replace its memory, not merge it. Today's merge paths would write the guest's state into the account's save
  (`src/year/engine.js` `takeIn`, `src/progress/index.js` `absorb`, `src/mmo/index.js` `storeQ`). About 140 lines of
  high-risk change in `src/progress`, `src/year` and `src/mmo`.
- A narrow case is small (about 120 lines plus tests): the player is still on the start screen and the guest page has
  provably done nothing (empty slot, and each module reports empty memory). Then the existing merges start from
  nothing and give exactly the stored save. Everything else keeps today's restart.
- Even the narrow case edits `src/onboard/owner.js`, `src/main.js` and the start-up of `src/mmo/index.js`, which two
  other lanes are changing tonight, and it decides what one person sees of another's save. It needs two outside
  reviews and a clean-copy replay of its own. It is follow-up 1 in the handoff, not part of this branch.

## 2. "Not locked out while the code is on its way" on the Welcome screen

Built. In the game the code step has "Keep playing". On the Welcome screen the same button reads "Enter it later": it
closes the dialog, keeps the pending sign-up and enters the game by pressing the Welcome card's own play button
("Play now" with play-first on, "Explore as a visitor" otherwise), so the visitor set-up and the visitor tutorial are
exactly that button's. Then one toast says where the code went. The dialog calls its `onLater` option only for that
button, never for the close button, a tap outside or Escape; the Welcome screen's handler does nothing when the card is
not on Welcome, the game is already running or the page is signed in, so a second press never enters twice or toasts
twice. The sign-in button in the game reopens the code step.

## 3. No pending-code chip in the HUD

While a code is pending and the dialog is closed, nothing new is drawn on the HUD (the PHONEHUD lane owns its layout).
A toast says where to go back, and every existing sign-in button reopens the code step.

## 4. The server sends `signupCompact: false` to the hub instead of leaving the key out

`features()` in `server/chat/index.js` returns `signupCompact: accountsOn()` when the switch is on. The hub keeps the
previous value when a key is missing, so leaving it out would keep a stale `true` after sign-in is switched off at
runtime. The hub drops a false value before anything is sent, so the wire is as specified: no key unless on.

## 5. One existing server test changed

`server/chat/chat.test.js` pinned the exact `code_sent` frame; it now expects `resendS: 60, ttlS: 600` with it.

## 6. Small things the dialog does that the spec did not spell out

- On the code step today's sentence "It can take a minute to arrive." is gone: the address line with Edit and the
  unchanged Junk-folder hint stand in for it. The intro line shows only on a test server (the echoed code).
- "Resend code" and "Send new code" run beside the code check, so the code field and "Sign in" stay usable while a new
  code is asked for. Answers are routed by what can send them (`server/chat/auth.js`): a wrong-code, expired or banned
  answer comes only from the code check and always goes to it, even when the check is no longer waiting; a cooldown,
  rate, disposable, domain or mail answer comes only from a code request and goes to "Resend code" / "Send new code"
  when one is waiting, otherwise to the email step's "Send code"; a locked or invalid answer goes to the code check when
  it is waiting, else to the new-code request, else to the email step's "Send code"; a terms answer ends both. An answer
  given to the code check also ends an email-step "Send code" still waiting, so no answer leaves the form on
  "Sending..." or "Checking..." for 25 s. A refusal of a new code never locks, clears or
  focuses the code field, and a cooldown for another address leaves the current address's countdown alone. While "Send
  new code" is on its way, Cancel and the edit field are off.
- A `code_sent` answer is the dialog's only while its own code request is on its way and its consent is valid: the
  in-game and the Welcome dialogs both get every answer, and a late answer after a reopen on the consent step changes
  nothing. An answer that comes while the dialog is closed is kept, so opening lands on the code step (also for the
  first "Send code"). A 25 s wait with no answer while closed ends without a message.
- `signed_out` does not drop the pending sign-up: it says this page is a guest (after a hello with a session the server
  no longer accepts, or after a sign-out). A pending sign-up exists only on a guest page and is cleared at `signed_in`,
  so there is nothing for `signed_out` to clear, and a late one must not wipe a sign-up the guest has just started.
- After a `rate` answer "Resend code" stays disabled, with no countdown, for the wait the server names (10 minutes if
  it names none).
- If the code expires while the dialog is open, the expired line shows, "Resend code" turns on at once and the pending
  sign-up is dropped (reopening then starts at the consent step unless a new code was asked for).
- The edit field has its own classes (`si-code-field`, `si-code-err`, `si-code-row`) and repeats the look of
  `si-input` in CSS: existing tests pick `si-input` by position.
- Every close on the code step toasts once while a sign-up is pending; closing because of a sign-in never does. The
  toast is sent with `{ force: true }`, and `src/ui/chat.js` and `src/ui/hud.js` pass it on, so the first-visit
  tutorial's toast gate (`toastGateOpen` in `src/ui/dialogue.js`) does not swallow it.
- Three assertions in `src/ui/social/signin-dialog.test.js` changed: "Use a different email" is now Edit; the
  "code to <address>" text is read from the new address line; the test helper clears the pending sign-up first.
- `src/ui/social/menu.test.js` (the test server's echoed code) now asks for its codes through the dialog, and the
  dialog tests that fed a second `code_sent` to unlock the code field press Resend first: a `code_sent` nobody in this
  dialog asked for is ignored.
