# Sign-up summary: the wording (the owner chose variant B)

This is the text a new player sees instead of the 1,581-word box when `SIGNUP_COMPACT` is on. The full Terms of use and
Privacy notice stay as they are, one tap away, and they are what the player accepts. Nothing here is live until the
switch is turned on at a release.

Two variants. Under each bullet is the sentence of the full text it stands for (`T` = `docs/chat/TERMS.md`,
`P` = `docs/chat/PRIVACY.md`, version `v2-2026-12-07c`), so you can check each line against its source.

The owner chose **variant B** on 2026-12-09, and the code ships variant B. To go back to A, change the one `SHOWN`
line in `src/ui/signup/summary.js`; nothing else moves.

## Shared by both variants

| Where | Text |
|---|---|
| Lead-in line above the bullets | The short version. The full text is one tap away, and it is what you agree to. |
| Button | Read full Terms & Privacy |
| Same button, open | Hide full Terms & Privacy |

Today's two checkboxes read: "I am 18 or older." and "I accept the terms of use and the privacy notice above."

## Variant A (75 words in the bullets): stays inside what the full text says

1. **You must be 18 or older to sign in and use chat.**
   - T, Who can sign in: "You must be 18 or older."
   - P, Age and changes: "Accounts and chat are for people 18 or older."

2. **Everything you write in chat and whispers is logged. The people who run the game can read it, and a moderator
   can mute or ban you for breaking the rules.**
   - T, What happens if you do: "Chat is logged."
   - P, What we keep: "Every chat line and whisper you send: text, time, channel, your id and name, the receiver of a
     whisper | so moderators can act on abuse | 30 days"
   - P, Who can read it: "Only the people who run UNR Simulator. They read reports and, when needed, the chat log."
   - T, What happens if you do: "A moderator can mute you (you cannot write) or ban you (you cannot sign in or play),
     for a while or for good."

3. **The game is free. Wolf Bucks are an in-game reward only: they have no real-world cash value and cannot be bought,
   sold, transferred or exchanged for real money or anything of monetary value.**
   - T, The game: "The game is free."
   - T, Your account, tiers and perks: "Wolf Bucks are an in-game virtual reward only. They have no real-world cash
     value and cannot be bought, sold, transferred or exchanged for real money or anything of monetary value."

Checkbox: **I'm 18 or older and I accept the Terms of use and the Privacy notice.** (15 words)

## Variant B (67 words in the bullets): shorter, in your words ("nothing in the game has cash value")

1. **Adults only: you confirm you are 18 or older.**
   - T, Who can sign in: "You must be 18 or older."

2. **Chat is logged and moderated, whispers included. Break the rules and a moderator can mute or ban you, for a while
   or for good.**
   - T, What happens if you do: "Chat is logged."
   - P, What we keep: "Every chat line and whisper you send ... | so moderators can act on abuse | 30 days"
   - T, What happens if you do: "A moderator can mute you (you cannot write) or ban you (you cannot sign in or play),
     for a while or for good."

3. **Nothing in the game has cash value. The game is free, and Wolf Bucks are in-game rewards only: they cannot be
   bought, sold, transferred or exchanged for real money or anything of monetary value.**
   - T, The game: "The game is free."
   - T, Your account, tiers and perks: "Wolf Bucks are an in-game virtual reward only. They have no real-world cash
     value and cannot be bought, sold, transferred or exchanged for real money or anything of monetary value."
   - **No source sentence for the first six words.** The full text says "no cash value" about Wolf Bucks only. It does
     not say it about outfits, pets, Skill Books, Market goods or anything else. See point 1 below.

Checkbox: **I'm 18+ and I agree to the Terms & Privacy.** (9 words)

## Three things to decide while reading

1. **"Nothing in the game has cash value" (variant B) says more than the Terms do.** It does not contradict them and
   it does not bind the player to less. But it is a statement from you that the Terms back only for Wolf Bucks. If you
   want that sentence, the clean way is variant A now, and one sentence added to the Terms in their next version
   ("Nothing you earn or hold in the game has real-world cash value"), which asks every account to accept again.
   The owner read this point and chose variant B.
2. **Neither variant gives a number of days for the chat log.** The Privacy notice keeps a chat line 30 days, but a
   copy inside a report is kept 30 days from the report, so a line can live longer than 30 days. A summary saying
   "kept 30 days" would promise less than the full text does.
3. **The checkbox drops the word "above".** Today's line says "the privacy notice above" because the text sits above
   the boxes. In the compact step the text is behind the button, so the line names the two documents instead.

## What the summary leaves to the full text (said there, not repeated here)

Independent fan project, not endorsed by UNR. Simulated students on campus. The list of what is not allowed. The word
filter, blocking, reports, the 10-minute automatic mute, bans that cover a connection. How the e-mail address is used
and hashed. The table of what is kept and for how long. Deleting the account and what stays. Visitors, students and
UNR-verified perks. That the game can change, pause or end.

None of the six bullets says anything those sections contradict.

## What the server records

The same as today, in both states of the switch: the terms version (`v2-2026-12-07c`) and the time of acceptance on
the account. Which presentation the player saw (full box or summary) is not recorded. If you want it recorded, that is
a new stored field and one line in the Privacy table ("which version of these rules you accepted, and when" is today's
wording), so it would come with the next version of the texts.
