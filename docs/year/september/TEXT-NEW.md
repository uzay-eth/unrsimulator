# September · approved chapter text

Can approved this wording on 2026-12-03. The chapter test compares the text in the game with this table word for word.

Every line that states a fact has its source row in `docs/year/september/FACTS.md` (column "facts"). Lines marked
"none" state no fact. Placeholders: `{building}` (the college's building, the university's name for it, from
August's table) and `{m}` (minutes).

| id | text | facts | where |
|---|---|---|---|
| `ch2.kicker` | September · 2 of 10 | none | title card |
| `ch2.title` | Up at dawn | none (the design's title) | title card |
| `ch2.body` | Class starts when the bell rings. Arrive on foot before then or retry from your hall. Then visit the library and catch the Dawn Patrol at the park. | S11, K1, B2, B3 | title card |
| `ch2.t1` | Walk to {building} | C1–C7 | checklist, chip |
| `ch2.t1.unsure` | Walk to the Advising Center in the Pennington Student Achievement Center | C8 | checklist, chip ("Not sure yet") |
| `ch2.t2` | Find the Mathewson-IGT Knowledge Center | K1, K2 | checklist, chip |
| `ch2.t3` | Be in Rancho San Rafael Regional Park at dawn | P1, P3, B3 | checklist, chip |
| `ch2.t3.wait` | Dawn is in {m} min. | none | chip, when in the park before the window |
| `ch2.t3.skip` | Skip to dawn | none | button, in the park (local sky only, like "Skip to sunset") |
| `ch2.say.building` | You know the way now. | none | on reaching the college's building |
| `ch2.say.advising` | The Advising Center is still in here, for when you choose. | C8 | on reaching the Achievement Center ("Not sure yet") |
| `ch2.say.kc` | The Knowledge Center was completed in 2008. It has five stories. | K1 | on reaching the Knowledge Center |
| `ch2.say.park` | The Great Reno Balloon Race is held at Rancho San Rafael Regional Park each September. On race mornings the gates open before dawn, and the Dawn Patrol balloons rise into the dark sky. | B1, B2, B3, B4 | on the park tick (this is `balloonFact`) |
| `ch2.done` | That's September. | none | on finishing |

## Rules for this text (from the facts)

- The dawn visit is always a **race morning**. Washoe County parks are open sunrise to sunset unless posted, and
  being in one outside its hours is trespassing (FACTS.md P3). On race mornings the gates open at 3:30 a.m. (B3). No
  line suggests going to the park at dawn on another day.
- The chapter illustrates the Dawn Patrol with original procedural balloons. Their colours, patterns and arrangement are illustrative.
- The marker is a lawn inside the park. It is **not** said to be the launch field, and no line calls it accessible:
  the organisers say the field is not wheelchair accessible (FACTS.md B6).
- The race is not called "the largest" anything (organiser claim, B5), and no weekday rule ("first Friday") is
  repeated: the two sources disagree (B2).
- "Your building", never "your classes are there" (design section 2).
- No year is in `balloonFact`, so the line stays true each September.
