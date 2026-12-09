# The Broom Master: cold review of the spec

2026-12-08. Two readers with no context, from two different model families, were each given only the first draft of
`broom-master.md` (commit 2630d9fa). Each had to explain the feature back, list its top objections and say what was
unclear. Both explained the feature back correctly; the guesses they had to make are in the last table.

| reader | verdict | main reason |
|---|---|---|
| A | NEEDS-CHANGES | the replay promise could not happen in the order written; the 12-week table pooled finds by tier |
| B | NEEDS-CHANGES | a crash between taking the finds and the commit lost a press's rare finds for good |

The spec was revised for every finding below that is marked fixed. A second cold read was not run: the changes are
the readers' own remedies, and the build is reviewed again on the code.

## Fixed

| # | reader | finding | what changed |
|---|---|---|---|
| 1 | A | The level/misses check ran before the request replay, so a retry after a lost answer got `stale`, `max_level` or `owned` instead of its stored result. | Section 5: only checks that read no broom state run first; the replay is answered inside `spendFor` before any state check. Section 11 tests a retry after an up, a stay, a drop, reaching +9 and a purchase. |
| 2 | B | Finds were taken (committed in the hunt's database) before the economy's commit; a crash in between lost them, and rare finds return once a week. | Section 5: the count is checked inside the press, and the finds are taken only after the commit. The remaining crash window now favours the player (they keep one press's finds). Failure table rewritten. |
| 3 | A, B | The sim pooled finds by tier, but the server takes one named kind; the 12-week table and the prose ("a day or two", "one to four weeks") were too optimistic. | The sim counts finds per kind and plays two plans. Presses from +6 take rare finds of any one kind (the player chooses), so rare supply is the 24 weekly spots, not 6. Section 3.4 has the new tables and prose; the assumptions about what players earn are stated as assumptions. |
| 4 | A | Brooms bought as a guest carried past the economy's cap on guest WB at sign-in, once per guest browser and across woods. | Section 2: signed-in players only. Guests can read the panel but not buy, press or equip. The whole carry-on-merge rule is gone, and with it readers A6 and B4 (order dependence; a deleted guest row before the carry). |
| 5 | A | Patience could push "goes up" past 100% at +0. | Section 3.2: `ok = min(10000, ...)`, stated; section 11 tests +0 with 5 misses. |
| 6 | A | "Needed 40.00 or less, rolled 40.00" would be a miss under `r1 < ok`. | Section 3.2: the panel shows `(r1 + 1) / 100`, so the sentence is exact at the boundary; tested. |
| 7 | A | The sweep could run while the module was closed, or against an empty `holders` table, and delete every broom. | Section 4: the sweep runs only while open, never on an empty `holders`; both cases tested. |
| 8 | A | "Academic-year database" read as if brooms might vanish at a year's end. | Section 4 says the database does not roll over and brooms are kept until the account is deleted. |
| 9 | B | No test pinned the decision that the server does not check the distance to the Master. | Section 11 adds the test; section 6 says it is pinned. |
| 10 | B | What `broom_hello` answers when closed or without a holder was not defined. | Section 5: a table of the four `broom_state` shapes and what the panel shows for each. |
| 11 | B | "Within 5 s" and "once a second" had no test. | Section 11: both, driven by an injected clock. |
| 12 | A, B | Undefined words: held, the join and settle lock, the hunt can take finds, simulated students, release 73, stall, silver. | Section 1 has a word list; "stall" is now "workbench"/"the Master is moved"; the lock is described by what it does. |
| 13 | A | "Out of scope: any rule that reads the upgrade level" contradicted section 3.3. | Reworded: no race, quest, reward or score reads the level. |
| 14 | A | The `bm_` sentence could not be parsed; is the request table per holder? | Section 5: one table for all holders; an id stored for another holder is refused; a stored result that is not a broom result is answered `bad_args`. |
| 15 | A | How does the server know a request id is older than 7 days? | Section 5 failure table: the economy keeps a marker for 400 days; and a client never re-sends an answered id. |
| 16 | A | Two quick presses at 5 misses both charge: intended? | Section 6: yes, each is an honest press on what it was shown; the button is disabled while one is in flight (section 2). |
| 17 | B | Does the panel show a 0% third row below +7? | Section 2: two rows and "cannot drop at this level". |
| 18 | A | The column "upgrade finds +6..+8" was ambiguous. | Section 3.2's first column is now "press from". |

## Not changed, and why

| reader | finding | why not |
|---|---|---|
| B | Add a cheap server-side proximity check instead of documenting its absence. | No money rule depends on where the player stands, and the Master's place is owned by another piece of work that may move him; a check that drifts from his real place refuses honest players. The decision is now pinned by a test. |
| A | N guests as N parallel tries at +8 to +9. | Gone with finding 4 (guests cannot press). |
| A | One player's `req` colliding with another's. | Ids are random, 8 to 29 characters, made per press; a collision is refused and nothing runs (finding 14). No further change. |

## What the readers had to guess

| guess | true? |
|---|---|
| "silver" in code names means WB | yes (now in the word list) |
| "held" means the economy is paused | yes, at start-up (now in the word list) |
| a "miss" for patience means a stay, since a drop resets the counter | yes |
| the hunt's own merge of a guest's finds is outside this spec | yes |
