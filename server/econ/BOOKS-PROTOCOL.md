# Books that pass courses: protocol note for the client

These rules hold when ECON is on and the dormant `ECON_BOOK_GATE` is unset; that is every release. With ECON off nothing here is sent, and YEAR keeps its old rule of 4 sessions plus the campus quest.

## New messages, client to server

| frame | fields | answer |
|---|---|---|
| `econ_read` | `kind: "book.<dept>"` **or** `itemId: <int>`, optional `courseId`, `req` | `econ_result` |
| `econ_guide_done` | `req` | `econ_result {ok:true, done:true}`, plus `already:true` when it was already done. Idempotent; works for guests and accounts. |

- `econ_read` picks the stack itself, bound books first. Without `courseId` the server picks the default course: the most books read, then the lowest tier, then the course id. That order is the one `bookTargets()` and `defaultBookTarget()` in shared/econ.js return.
- `econ_use` on a Skill Book does the same read with the default course, so the old "Use" button still works.

A successful read answers:
```json
{ "t":"econ_result", "req":"…", "ok":true, "kind":"book.math", "deptId":"math", "courseId":"math-1",
  "books":7, "booksPerCourse":20, "bound":true, "completed":[] }
```
- `books` is the count for that course after this read.
- `completed` lists `{courseId, …}` for every course this read passed. It is usually empty, and holds one course on the 20th book.

When `completed` is not empty, the same tabs also get:
- YEAR's usual `year_course {state:"completed", courseId}` notice;
- a `year_state` with `reason:"econ_read"`, carrying the new credits;
- a fresh `econ_state` in which the course has left `courses`.

## Error codes (`econ_result {ok:false, code, …}`)

| code | extra fields | meaning / text to show |
|---|---|---|
| `no_course` | `deptId`, `kind`, `full` (only when true) | Nothing to read this book for. Show `noCourseText(deptId)`: "Enrol in a <Department> course to read this, or sell it at the bookstore counter in the Joe." With `full:true` the player is declared and has 4 courses on the plan: say e.g. "Your plan is full (4 courses): drop one to read Nursing books". |
| `not_target` | `courseId`, `deptId`, `kind` | The `courseId` sent cannot take this book now: it is locked, finished, or not enrolled while the player is declared. |
| `course_full` | `courseId`, `deptId`, `kind` | That course already has 20 books. This cannot happen while YEAR uses the books rule, but handle it anyway. |
| `no_item` | `kind` (when sent by kind) | No book of that kind in the bag, or the item is not in the bag. |
| `bad_args` | | The kind is not a book, the item id is malformed, or the courseId is unknown. |
| `visitor` | | A Visitor, when STUDENT_GATE is on, cannot study. |
| `no_use` | `reason:"book_gate"` | Only under the dormant gate. `econ_read` is refused and `econ_use` keeps the class-pass read. |
| `retired`, `rate` | | As for every ECON frame. |

The counter sell now refuses **bound** books with code `bound`. Lesson books and leftover passes returned at launch are bound, so they cannot be sold.

## YEAR answers that changed

- Once a course has had its 4 counted lessons, `year_class_start` (and the legacy start) answers `year_err {code:"lessons_done", deptId, courseId}`. There is no `questId` with it.
  - Show: "Lessons done. Read Skill Books to finish the course."
  - With ECON off, or under the gate, the old `needs_course_quest` with its `questId` is still sent.
- A lesson (a passed mini-game, or a legacy timed class) no longer gives a Book Chest. It gives 3 bound Skill Books of its department to every player, declared or not. `year_class_feedback.sessionGranted` stays as it was.
- A declared player's lesson for a course not on their plan puts it on the plan, when the plan allows it: prerequisite finished, course unfinished, no other course of that department on the plan, fewer than 4 courses. Its study tasks top up at the same time.
  - The `econ_state` pushed after the lesson then has `lastLessonBooks.enrolled = courseId`. Toast e.g. "NURS 101 is on your degree plan now".
  - With a full plan the lesson still counts and gives its books, and nothing is enrolled. Reading those books answers `no_course` with `full:true`.
  - Undeclared players have no plan: their lessons enrol nothing, and their books read for any unlocked course.
- The course quest no longer completes a course while ECON is on.

## `econ_state`: new fields

```json
{
  "booksPerCourse": 20,
  "progress": { "geology-1": 6, "math-1": 20 },
  "courses": [
    { "courseId": "cse-1", "books": 0, "target": true },
    { "courseId": "geology-1", "books": 6, "target": true }
  ],
  "guide": { "done": false },
  "lastLessonBooks": { "id": 812, "kind": "book.geology", "courseId": "geology-1", "enrolled": "geology-1" }
}
```
- `progress` holds every row of books read, including courses at 20 and courses that are locked.
- `courses` is the list of bars to draw, in catalogue order. Passed courses are left out.
  - `target:true` means a book of that department can be read for the course now.
  - An undeclared player gets a bar for every unlocked course.
  - A declared player gets their enrolled courses, plus any course with books read (with `target:false` when it is not readable now).
- `guide.done` becomes true at the second book read, on `econ_guide_done`, after a merge where either side was done, or at launch for anyone who had read a book.
- `lastLessonBooks` is the newest lesson-books grant. It is absent until the first one. `id` is a ledger row id, so the client can tell "new since I last looked" by comparing it. `enrolled` is present only when that lesson put its course on the plan, and it stays while that enrolment row is the one the lesson wrote.

## Texts in shared/econ.js

- `BOOK_LOOP_TEXT`: "Study tasks and lessons give Book Chests and Skill Books. Read a Skill Book and it counts for your course in that department. 20 books read = course passed (+3 credits)."
- `noCourseText(deptId)`.
- `BOOKS_PER_COURSE` (20) and `LESSON_BOOKS` (3).

## Book Chest picks (server only, no message change)

- A Book Chest holds 2, 3 or 4 books (30/40/30). `NEED_SHARE_PERMILLE` is 800: each pick comes from the need list 80 % of the time, otherwise from any department.
- A department's room is 20 minus the books read for its most-read course with room. Its pull is `max(room, 21 − room)`, so a fresh course and a nearly finished one pull the hardest, and the last books of a course are not drowned out by newer courses.
- The need weight is the pull minus the department's books held, and 0 once the books held cover the room. Pity: when no department with room has a book held, the first pick comes from those departments, weighted by pull.
- This replaces the earlier weight, `20 − books read − books held` at a 700 share, so that the four courses of a first plan each pass on Reno day 5-7 in the server simulation (`server/econ/sim.test.js`).

## Merge, sign-in and launch, as the client sees them

- Signing in with a guest's progress adds the books per course, capped at 20. A course that reaches 20 passes on the account at once, with its reward.
- A course the guest already passed arrives passed. Its reward came with the guest's carry, so the account is not paid again.
- The first boot with this release writes books read from YEAR's record: 20 for a finished course, and 5 per counted lesson for a course under way.
- Every boot outside the legacy mode converts any class passes still held (the old ones, or ones read under the legacy mode since): +5 books each toward their course. Leftover passes come back as 1 bound Skill Book each, so a player may see new bound books in the bag or in Pending, and courses may complete right after a boot.

## Legacy ticket mode

`ECON_BOOK_GATE=1` is a legacy ticket mode that no release sets. It keeps the old path: lessons give a session chest, a read gives a class pass, and courses complete on sessions plus the quest. The books rule is inert under it: no lesson books, no books-based completion, no launch pass, and `econ_read` answers `no_use` with `reason:"book_gate"`. Books read before it stay as they are; a merge under it carries them (summed, capped at 20, completing nothing). The boot logs `econ_legacy_gate`.

## Client test touched by the supply change

`src/econ/ci3-slot.test.mjs:47` now expects `qty: 2`, the smallest Book Chest under the 2/3/4 weights, because the test's rng always draws 0.
