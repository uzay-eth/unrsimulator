# Sign-up: compact consent and a calmer email-code step

Report item 2 of `docs/designs/first-10-min-REPORT.md`: pressing Sign up opens a 1,581-word terms box (16 phone
screens of scrolling), then an emailed code. 4 accounts against 199 guests.

Two parts with different release rules.

| Part | What | Switch |
|---|---|---|
| A | The email-code step: edit the address in place, resend with a visible timer, clear errors, close and come back without starting over | none: ships on |
| B | The consent step as a three-bullet summary with the full text one tap away and one checkbox | `SIGNUP_COMPACT`, off by default; the owner has read the wording, and the switch is turned on at a release |

The wording of the summary is in `docs/designs/signup-compact-COPY.md` (two variants, each bullet next to the sentence
of the full text it summarises). The owner chose variant B; the code ships it as the text shown when the switch is on.

## What stays unchanged

- `docs/chat/TERMS.md`, `docs/chat/PRIVACY.md`, `TERMS_VERSION`, `AGE_LINE`: not edited.
- What the client sends (`auth_start` and `auth_code` with `terms: TERMS_VERSION, age: true`) and what the server
  records as consent (terms version and time, `store.signIn`): identical in both states of the switch.
- With the switch off, the consent step is today's, element for element.
- The "New chat rules" dialog (a signed-in account accepting a new version, `openAccept`): today's full presentation
  in both states. A changed text is read in full.
- The UNR-verify dialog, the About page, the Welcome screen, the HUD.

## Part B: consent, with `SIGNUP_COMPACT=1`

Phone (390x844) and desktop (1440x900) show the same card (420 px wide at most), top to bottom:

1. Title "Before you sign in". Today's intro paragraph ("... then tick both boxes.") is hidden on this step: the
   lead-in line replaces it.
2. One lead-in line, then three bullets (18+; chat and whispers are logged and moderated; no cash value). 60 to 80
   words in the bullets.
3. A button "Read full Terms & Privacy" (`aria-expanded`). One tap shows the box that today is always open: the same
   element, filled by the same loader from the same two files, so its text is today's byte for byte. The button then
   reads "Hide full Terms & Privacy". The texts are fetched when the step opens, not on the tap.
4. One checkbox: "I'm 18+ and I agree to the Terms & Privacy."
5. "Continue" (disabled until the box is ticked and the full texts have loaded) and "Not now".

The small print under the dialog ("Chat is logged. Abuse gets you banned. ...") is hidden on this step only, because
the second bullet says it; it shows on the email and code steps as today.

Collapsed, the whole card fits 390x844 without scrolling. Expanded, the text box scrolls inside itself as today and
the card may scroll.

If the texts cannot be loaded, the box opens by itself with today's "Could not load the texts" line and Continue stays
disabled: nobody consents to a text that could not be shown. This is today's rule.

A `terms` refusal from the server returns to this step with today's error line, the box unticked and the full text
collapsed.

### The switch

Server environment `SIGNUP_COMPACT=1` (default off) is read in `server/chat/config.js`. While sign-in is available the
server adds `signupCompact: true` to the `features` it already advertises (the way `openSignup` travels: left out
when false, so the default wire shape is unchanged). The client shows the compact step only when
`net.features.signupCompact === true`. No `VITE_` line; the client code is always in the build. It is turned on at a
release after the owner's reading.

## Part A: the email-code step (no switch)

Today: after "Send code" the dialog shows a code field, "Sign in" and "Use a different email". Closing the dialog
throws everything away and the next attempt starts at the consent step again.

After:

1. "We sent a six-digit code to **you@example.com**" with an **Edit** button beside the address. Edit turns the
   address into a field in place, with "Send new code" and "Cancel". A new code goes to the new address; the address
   on screen changes only when the server says the code was sent. An error (not an address, disposable, rate) shows
   under the field and the earlier address stays in force. The code field and "Sign in" stay usable meanwhile.
2. The code field as today (six digits, submits by itself on the sixth).
3. "Sign in", and **"Resend code"** with a visible countdown: "Resend code in 0:42", disabled, until the server's
   resend window has passed, then "Resend code". The server sends the window with every `code_sent`
   (`resendS`, today 60 s) and how long the code lives (`ttlS`, today 600 s); a `cooldown` answer corrects the timer
   from its `retryS`. The countdown follows the clock, so it is right after the dialog was closed and reopened.
4. **"Keep playing"** (in the game) or **"Enter it later"** (on the Welcome screen): closes the dialog and keeps the
   pending sign-up. On the Welcome screen "Enter it later" then enters the game the way the card's play button does
   ("Play now" with play-first on, "Explore as a visitor" otherwise); it does nothing more when the Welcome card is no
   longer showing, the game is already running or the page is signed in. The close button and a tap outside only close,
   on both screens. A short toast says where to go back: "Code sent to you@example.com. Tap Sign up / sign in when you
   have it." The line lives in one place (`src/ui/signup/codesent.js`) and is sent with `{ force: true }`, so the
   first-visit tutorial's toast gate lets it through. In the game it shows on every close of the code step; on the
   Welcome screen it shows once, after "Enter it later" has entered the game. Any sign-in button then reopens the
   dialog on the code step, with the address, the countdown and the accepted terms intact.
5. Errors, each naming what to do next, in the same red line (`role="alert"`):
   - wrong code: "That code is not right (4 tries left). Check the six digits." The field is cleared and focused.
   - expired, or too many wrong tries on one code: "That code has expired. Tap Resend code for a new one." Resend is
     enabled at once.
   - locked, rate: today's lines with the wait in minutes; the field or the resend button is disabled.
   - mail failure: "We could not send the email. Check the address or try again in a moment."
   - no answer in 25 s, or not connected: today's lines; the buttons come back so the player can retry.
   - banned, and anything else: today's lines and today's behaviour. The Junk-folder hint stays as today.
6. Signed in: the dialog closes and the game goes on in place.

The pending sign-up (address, accepted terms version, when the code was sent, when it expires) lives in the page's
memory only, never in storage, for as long as the code is valid (10 minutes at most). It is dropped when the code
expires, on sign-in, when the server asks for the terms again and when the page is closed. Decided trade-off: on a shared computer the next person
within those minutes who opens sign-in sees the address on the code step; "Edit" replaces it.

A first-session funnel step `signup_code_sent` ("Sign-up code sent") is added between `signup_prompt` and
`signup_done`, reported by the client when the first `code_sent` arrives. It carries no address (counter only).

### The page reload after sign-in

Measured on release 88 (Metal rig, phone profile, new address): a first-time sign-up does not reload the page on
either path (Welcome screen or in the game as a visitor). The session upgrades in place 84 to 108 ms after the code is
submitted and the player stands where they stood. Nothing to build for that case; the receipts are in the handoff.

The page does restart (`src/onboard/owner.js`) when an account that already has saved progress in this browser signs
in over a guest page: the page swaps to the account's own save slot and reloads so nothing of the guest stays in
memory. That is a returning player, not a sign-up. Doing that swap without a reload means every module that keeps a
person's save in memory (quests, progress, three First Year chapters) reloading it live, under the shared-browser
privacy rule. It is not part of this change; see DRIFT.

## Files

- New: `src/ui/signup/` (summary text, pending sign-up, countdown, the code-sent toast line, tests),
  `src/onboard/signup-later.test.mjs`, `server/chat/signup-compact.test.js`.
- Changed: `src/ui/chatmodals.js` (`createSignIn` and one optional argument of `authErrorText`), `src/ui/social.css`
  (appended rules), `server/chat/config.js`, `server/chat/index.js` (`features()`), `server/chat/auth.js`
  (`resendS`, `ttlS` on `code_sent`).
- Seams (smallest addition): `server/core/hub.js` `pickFeatures`, `src/net/link.js` `featuresOf`,
  `shared/funnel.js` (one milestone), `src/ui/chat.js` (pass `keepPlaying` and the toast with its options),
  `src/ui/hud.js` (pass the toast options on), `src/onboard/controller.js` (the Welcome dialog's `onLater`),
  `package.json` (one test glob).

## Acceptance

1. Switch on, 390x844: the consent card's bottom edge is inside the screen and nothing in it scrolls; one tap on
   "Read full Terms & Privacy" shows the full text; its text equals the text shown by release 88, compared as strings.
2. Switch on, 1440x900: the same.
3. Switch off: the consent step's markup equals release 88's, and a still of it matches.
4. Both states: Edit, the countdown, Resend, each error line, Keep playing and coming back to the code step.
5. Both states: the frames sent (`auth_start`, `auth_code`) carry `terms` and `age` exactly as on release 88, and the
   stored account has the same terms version and a time.
6. Time from pressing Sign up to being back in control of the character, before and after, phone and desktop.
7. Full suite green with defaults and with the live switch set plus `SIGNUP_COMPACT=1`.
