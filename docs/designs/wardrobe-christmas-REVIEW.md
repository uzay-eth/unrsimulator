# Review record: wear from the Bag, and the Christmas outfits

Spec: `wardrobe-christmas.md`. Version 1 (commit `8ad11da5`) was read cold; version 2 is the answer to it.

Process: two readers from two different model families, neither the family that wrote the spec. Each was given only
the spec file, with no access to the code, and was asked to explain it back, list its top objections with a concrete
case each, list what was unclear, and give a verdict.

| Reader | Verdict on version 1 | Asked to be fixed first |
|---|---|---|
| Reader 1 | READY WITH FIXES | its objections 1 to 5 and 7 |
| Reader 2 | READY WITH FIXES | its objections 1 to 4, and the arithmetic of 5 |

## Explain-back (did the spec read as intended?)

Yes, from both. Each described the wear panel on top of the Bag with five slots and a still picture, the three ways
to wear and to take off, the Character window losing its wear section, the wearer seeing their own pieces, seven
pieces sold for earned Wolf Bucks at a stall that can be browsed anywhere but bought from only on foot at the place,
no purchase limit, pieces kept forever, zero Wolf Bucks minted, and the end at 2026-12-26 23:59:59 Reno time by the
server clock. Both checked the end instant `1798358400000` and found it right. Neither misread a rule.

## Top objections and what version 2 did

| # | Objection (who) | Decision | Change in version 2 |
|---|---|---|---|
| 1 | The builders cannot work from the interfaces: the shader file was outside builder 1's files, the client action and `cfg` field did not exist yet, `person`, `layers`, `atStall` and the result shape were undefined (both) | Fixed | Section 14: builder 1 is the one writer of the wardrobe lines in `material.js` and `hats.js`; step A now includes `client.wdBuy` and `cfg.wardrobe` and lands before the builders start; every object and return shape the builders use is written out |
| 2 | Arithmetic in 3.5: day counts one short, "two up to 861" false (two sweaters cost 870), the percentage did not follow, and at those prices the regular player afforded 2 to 3 pieces, not 1 to 2 (both) | Fixed | Prices raised (350 to 650, set 3,480). Tables redone with the launch day counted, "by Christmas Day" stated, a defined regular player (75 to 100 WB a day), and the cheapest sums shown. The sink table gives spend and per-week figures per launch date. The query has both time bounds and the division |
| 3 | Turning the server switch off (the stated rollback) hides every accessory, against "pieces stay forever" (reader 1) | Fixed | Two server switches: `WARDROBE_ENABLED` (stays on after the sale) and `WARDROBE_SALE=0` (emergency stop of selling only). The wearer's local drawing follows the same state, so nobody sees a piece others cannot |
| 4 | Abuse table gaps: guest merge with a worn piece in the same slot; farm accounts feeding a main account; mis-clicks; trading a worn piece (both) | Fixed | Four rows added. Merged items arrive bound and the account's worn piece wins (both existing rules, now stated). The market refuses a worn piece (existing). A confirm before every buy |
| 5 | The replay lookup was missing from the check order; storing refusals would return a stale `not_at_place` (reader 1) | Fixed (text) | Section 5 states the existing behaviour: lookup first, ids scoped to the holder, only successes stored. A test sends a refused request again after the cause is gone |
| 6 | Elf Shoes and sweaters would inherit the creator-edit colour gap through the old colour fields (reader 1) | Fixed | Section 6: every new piece is drawn from its accessory id alone, shoe green and sweater base included |
| 7 | Frame budget not measurable: undefined spread, no fixed scene, throttle is not a phone GPU, hat shadows uncounted, no ceiling, read-back stall at Bag open (both) | Fixed | Section 9: no accessory casts a shadow; ceilings stated (48 desktop, 13 phone); exact counter check; fixed scenes, 5 alternating runs, pass rule "median p95 at most baseline + max(1.0 ms, 5 %)"; a Bag-open limit; no synchronous read-back |
| 8 | The QA switch that dresses every avatar was not gated (reader 2) | Fixed | It is compiled only with `VITE_WARDROBE_QA=1`, which the public settings file cannot carry; row added to the abuse table |
| 9 | "880 px, still at most 88 %" contradicts itself at 900 px of height (reader 2) | Fixed | The limit is `min(88vh, 880px)`, 792 px at 1440x900; the body scrolls if rows do not fit |
| 10 | The Quad stall was an active buy zone with no prop, and an untracked dependency (both) | Fixed | One stall place in this version (the Joe). The Quad stall is named as outside work: one data line and one hook call when it exists |
| 11 | Client switch off with the server on: a worn hat could not be taken off (reader 2) | Fixed | With the client switch off, the old Character section shows a worn hat or gloves with take-off |
| 12 | Old cached client and unknown item kinds (reader 1) | Fixed (text) | Section 6 and the abuse table: the existing "Unknown item" tile |

## Further findings and what version 2 did

- "Opens when both switches are on" could not be enforced (reader 1): section 3.3 now says the server switch opens
  the sale and the client switch only draws.
- `silver` against Wolf Bucks, "Pending", "revision", "release 73", "nearest 10 to 16" against "22 m" (both): defined
  in the word list and in section 6.
- "Five places" against seven events (reader 1): the count is gone; the rule is "wherever worn colours are applied".
- Why 6 accessory ids for 5 slots (reader 2): now 8, with the reason.
- How the client learns the server state and time (both): `econ_cfg.wardrobe = { sale, endsAt, now }`.
- Which refusal texts are new (reader 1): the three named in section 10.
- What ships if the date slips (reader 1): the cut order in section 11.
- Reader 2 called the QA switch a way to slow other players. It never could: it changed only the local picture. It is
  gated all the same.

## Not fixed, and why

- **No purchase limit and no refund** (reader 1, as part of objection 4). Kept: the stall is a sink, each piece costs
  its price and a Bag slot, and merged or farmed pieces arrive bound. The confirm covers mis-clicks.
- **Savings are not in the forecast** (reader 1). The live balances cannot be read from the build machine. Prices were
  set from income during the sale; question 1 below asks for the live numbers.
- **A phone GPU is not measured** (both). There is no phone in the QA rig. The exact draw-call and triangle ceilings
  stand in for it and are stated as such.

## Product questions for the owner (each has a default that is being built)

1. What are the median and the 90th-percentile Wolf Bucks balances of holders active in the last 7 days? The prices
   assume little saved. If the median is above about 800 WB, the default is to raise every price by the same factor
   (one data table).
2. May guests (not signed in) buy at the stall? Default: yes, as at the weekly rack; their pieces become bound when
   they sign in.
3. No scarf and no neck slot, because the free gift scarf would overlap. Default: keep it out of this version.
4. The Quad stall's coordinates, when that work lands. Default: the Joe only.

## Not re-reviewed

Version 2 was not sent back to the cold readers. Its changes are the ones in the tables above; the code reviews of
phase 6 read the spec again against the code, and the drift check compares the two line by line.
