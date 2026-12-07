# September screens: UI copy inventory (approved by Can on 2026-12-03)

Every new player-facing string authored by `src/year/screens/` for Month 2 (September, design #99), including accessible labels.

- Style matches `docs/designs/first-year-TEXT.md`: short, second person, plain words, no exclamation marks, no hype words.
- September title card prose, checklist lines, along-the-way captions, and verified library and park facts come from the chapter data documented in `docs/year/september/TEXT-NEW.md` via `opts.september.text`, `opts.september.fact`, and `chapter().lines`.
- Existing approved strings from `docs/designs/first-year-TEXT.md` are reused verbatim wherever possible.

## New UI-only strings authored in `src/year/screens/september-text.js`

| id | text | where shown | accessible / notes |
|---|---|---|---|
| `sept.start` | Start September | Title Door 1 after August completion; August completion card primary action; August-done checklist action; Your year page September row button | Button accessible name is `Start September` (Door 1 combines title `Start September` and subtitle `August · done`) |
| `sept.mon` | Sep | HUD chip short month token (`{mon}` in approved `chip` template `Sep · {place} · {n} m`) | Also fills chip `aria-label`: `Sep · {place} · {n} m. Tap for the list` (or `Sep · {place}. Tap for the list` before first distance sample) |
| `ch2.chip.advising` | Advising Center | First HUD chip destination for the undecided college choice | The checklist still names the Pennington Student Achievement Center |
| `ch2.chip.kc` | Knowledge Center | Library destination in the HUD chip | The checklist uses Mathewson-IGT Knowledge Center |
| `ch2.chip.park` | Rancho San Rafael | Park destination in the HUD chip | The checklist uses Rancho San Rafael Regional Park |
| `ch2.chip.ride` | Broom allowed. Get off to finish. | Second line of the park HUD chip, wrapping as needed | Included in the chip's accessible name while the park is the destination |
| `ch2.chip.groundRide` | Get off to finish. | Park chip when broom is switched off | Same dismount rule |
| `ch2.bell.wait` | Bell in {time} | HUD bell bar and checklist step 1 while `bellSeconds > 0` (`{time}` formatted `m:ss`, e.g. `1:45`) | Not placed in an `aria-live` region so per-second ticks do not spam screen readers |
| `ch2.bell.missed` | Missed the bell. | HUD bell bar and checklist step 1 when `bellSeconds <= 0` | Announced once in HUD bell bar via `role="status"` and `aria-live="polite"` |
| `ch2.bell.retry` | Retry | HUD bell bar button and checklist step 1 button when bell is missed; invokes `opts.september.retryBell()` | Visible button label serves as accessible name; >= 44 px target |
| `next.oct.soon` | October opens soon. | September completion card fallback when the event fact is unavailable; September-done checklist note; September-done title Door 1 subtitle | Announced inside `.yr-done-card` (`role="status"`, `aria-live="polite"`) on completion |
| `year.row.ready` | {month}: {title} | Your year page September row when August is done and September has not begun (`September: Up at dawn`) | Paired in the same list item with the `Start September` button |

## Checked chapter preview strings consumed at runtime (from `docs/year/september/TEXT-NEW.md`)

Not duplicated in `src/year/screens/` as draft narrative; read from `opts.september.text`, `opts.september.fact`, and `chapter().lines` (with minimal structural fallbacks for non-narrative UI labels only if `opts.september.text` is omitted):

| source | keys / fields | where shown | accessible / notes |
|---|---|---|---|
| `opts.september.text` | `ch2.kicker`, `ch2.title`, `ch2.body` | September title card (`Up at dawn`) and checklist header (`ch2.kicker`, `ch2.title`); Your year September row `{title}` | `ch2.title` is also set as `aria-label` on `.yr-title-card` and `.yr-list`; `tcBody` falls back to `opts.september.fact` if `ch2.body` is absent, or hides if both are empty |
| `opts.september.text` / `opts.september.fact` | `ch2.say.building`, `ch2.say.advising`, `ch2.say.kc`, `ch2.say.park` | Class and library captions appear along the way. The park fact appears in the completion card. | The card keeps the fact available until the player dismisses it. |
| `opts.september.text` | `ch2.t3.wait`, `ch2.t3.skip` | HUD dawn bar and checklist step 3 while `atPark` is true (`Skip to dawn`, plus `Dawn is in {m} min.` when minutes > 0) | Visible `Skip to dawn` button (>= 44 px target) invokes `opts.september.skipDawn()` only while `atPark` is true |
| `opts.september.text` | `ch2.done` | September completion card heading (`That's September.`) | Announced inside `.yr-done-card` (`role="status"`, `aria-live="polite"`), paired with `Your year` and `Keep walking` actions |
| `chapter().lines[0..2]` | `ch2.t1`, `ch2.t1.unsure`, `ch2.t2`, `ch2.t3` | September 3-step checklist items | Preferred over `opts.september.text` and structural fallback labels |
| `chapter().target(0)` | `.building` / `.label` | HUD chip `{place}` for a chosen college's building | Falls back to the selected college's building or label if `target()` is unavailable |

## Reused approved strings from `docs/designs/first-year-TEXT.md` (verbatim)

- `door.year.continue` (`Continue: {month}` -> `Continue: September`), `door.year.sub`, `door.walk`, `door.walk.sub`
- `chip` (`{mon} · {place} · {n} m`), `chip.done` (`{month} · done` -> `August · done`, `September · done`), `chip.open` (`Tap for the list`)
- `who.back` (`Back`, used for close button `aria-label`)
- `ch1.title` (`Move-in`), `ch1.done` (`That's August.`)
- `year.title` (`Your year`), `year.row.done` (`{month}: {title}, done on {date}`), `year.row.now` (`{month}: {title}, now`), `year.row.soon` (`{month}: opens soon`), `year.reset`, `year.reset.ask`, `year.reset.yes`, `year.reset.no`, `year.saved`, `off.storage`
- `next.walk` (`Keep walking`)
- Month label `September` (in desktop `.yr-month` pill and `MONTHS` list)
