# October screens: UI copy inventory (preview only, not approved)

Every new player-facing string authored by `src/year/screens/` for Month 3 (October, "The N"), including accessible labels. The same strings appear in `TEXT-NEW.md` for Can’s review.

- Style matches `docs/designs/first-year-TEXT.md`: short, second person, plain words, no exclamation marks, no hype words.
- October title card prose, checklist lines and captions come from the chapter (`opts.october.text`, `chapter().lines`, `chapter().target(k).say`). Screens holds no narrative or facts.
- Existing approved strings are reused verbatim wherever possible.

## New UI-only strings authored in `src/year/screens/october-text.js`

| id | text | where shown | accessible / notes |
|---|---|---|---|
| `oct.start` | Start October | Title Door 1 after September completion; September completion card primary action; September-done checklist action; Your year October row button | Button accessible name is `Start October` (Door 1 pairs it with subtitle `September · done`) |
| `oct.mon` | Oct | HUD chip short month token (`{mon}` in approved `chip` template `Oct · {place} · {n} m`) | Also fills chip `aria-label`: `Oct · {place} · {n} m. Tap for the list` |
| `ch3.chip.cfa` | Church Fine Arts | First HUD chip destination | |
| `ch3.chip.trail` | N trailhead | Second HUD chip destination | |
| `ch3.chip.n` | The N | Third HUD chip destination | |
| `ch3.chip.foot` | Paint on foot. | Second line of the chip while the N is the destination | Included in the chip's accessible name at that step |
| `oct.ride` | Ride to the foothills | Optional button at Church Fine Arts after its caption | Uses the normal teleport and leaves the approach on foot |
| `ch3.paint` | Paint the N | HUD paint bar button and checklist step 3 button, shown only while the player is at the N (`update({atN:true})`) | Visible label is the accessible name; >= 44 px target; disabled with `aria-disabled="true"` while `opts.october.paint()` is pending |
| `ch3.view` | View the hillside N | Trailhead action and final checklist item when group painting is off | Completes a visit on foot |
| `ch3.local` | Group painting is off. You can still visit the N. | Trailhead chip in the place-only route | |
| `next.nov.soon` | November opens soon. | October completion card when the chapter gives no final caption; October-done checklist note; October-done title Door 1 subtitle | Announced inside `.yr-done-card` (`role="status"`, `aria-live="polite"`) |

## Chapter strings consumed at runtime (from `opts.october.text`, defined by the chapter)

| source | keys / fields | where shown | fallback in screens |
|---|---|---|---|
| `opts.october.text` | `ch3.kicker`, `ch3.title`, `ch3.body` | October title card and checklist header; Your year October row `{title}` | `October · 3 of 10`, `The N`; body hidden when absent |
| `chapter().lines[0..2]` | — | October 3-step checklist | `ch3.t1`–`ch3.t3` from text, then `Walk to Church Fine Arts`, `Walk to the N trailhead`, `Paint the N` |
| `chapter().target(k).say` → `opts.october.text` | `ch3.say.cfa`, `ch3.say.trail`, `ch3.say.n` | Captions after steps 1 and 2; step 3 caption is the completion card body | none (no caption shown) |
| `opts.october.text` | `ch3.done` | October completion card heading | `That's October.` |

## Reused approved strings (verbatim)

- `door.year.continue` (`Continue: October`), `door.year.sub`, `chip`, `chip.done` (`September · done`, `October · done`), `chip.open`
- `year.row.done`, `year.row.now`, `year.row.soon`, `year.saved`, `off.storage`, `next.walk`
- September `year.row.ready` (`{month}: {title}` → `October: The N`) and `ch2.title` for the September row
- Month label `October` (in the `.yr-month` pill and `MONTHS` list)
