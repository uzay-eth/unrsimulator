# MMO-API (lane U, `feat/mmo-shell`)

Contract for the other lanes. Everything here exists only while the MMO switch is on (`VITE_MMO=1` at build; there is
no per-visit override); with it off `api.mmo` is `undefined` and none of `src/mmo/**` is fetched.
Code against it with optional chaining: `api.mmo?.menu.register(...)`.

`api` is the object `src/main.js` hands every module (the one that carries `api.snow`, `api.net`, `api.progress`).
The MMO module also sets `window.__mmo = api.mmo` for tests and stills.

## 1. Person picking: which person is under the pointer

```js
api.mmo.people.pick(clientX, clientY) // -> Person | null   (nearest head on screen within 44 CSS px, max 120 m)
api.mmo.people.list()                 // -> Person[]        (everyone a provider returns, nearest first)
api.mmo.people.get(key)               // -> Person | null   (fresh position for a key you kept)
api.mmo.people.register(provider)     // -> unregister()    provider: () => Person[]
```

```ts
type Person = {
  key: string,          // stable for the session: 'player:<net id>', 'npc:<talkable id>', '<your prefix>:<id>'
  kind: 'player' | 'npc' | string,
  id: number | string,  // net id for players, talkable id for npcs, your id for yours
  name: string,         // shown at the top of the menu
  level: number,        // 1..MAX_LEVEL
  x: number, y: number, z: number, // feet position in world metres
  head: number,         // metres from feet to the point the pointer must be near (players 1.7, npcs 1.6)
  simulated: boolean | null, // true = known to be simulated (client npcs, crowd); null = a presence player:
                             // the server never tells a guest from an ambient player, and the menu does not either
  blockKey: string,     // what a block is stored under (pid for signed-in players, name otherwise)
}
```

Built-in providers: presence players (`net.players`, ambient players included) and the talkable npcs
(`engine.npcs.talkables()`). **Lane P**: if crowd walkers become pickable, register a provider with
`kind: 'crowd'`, `simulated: true`, a stable `key` per walker for the session and a generic `name` (for example
"Student"); nothing else is needed for them to get the full menu (whisper answers with scripted lines, duel by
temperament, block hides them).

## 2. The person menu registry (right-click, touch long-press)

```js
api.mmo.menu.register({
  id: 'snow-throw-at',            // unique
  label: 'Throw a snowball at',   // or (person) => string
  order: 35,                      // built-ins: Whisper 10, Duel invite 20, Add friend 30, View profile 40, Block 80, Report 90
  when: (person) => true,         // optional: false hides the row for this person
  enabled: (person) => true,      // optional: true, or a short string = shown greyed with that string as the reason
  run: (person) => {},            // called after the menu closes
}) // -> unregister()
api.mmo.menu.open(person, clientX, clientY) // open it yourself (for example from a list)
api.mmo.menu.close()
```

The menu belongs to the Esc stack (section 4): Esc or a click outside closes it. Rows for a blocked person are
reduced to Unblock and Report; registered rows are hidden for a blocked person.

## 3. Events

`api.mmo.events` is an `EventTarget`. `detail` is shown after each name.

| event | detail | when |
|---|---|---|
| `menu` | `{ person }` | the person menu opened |
| `block` / `unblock` | `{ blockKey, name }` | the local block list changed (it persists in `localStorage` `unr.mmo.blocks.v1`) |
| `duel-start` | `{ person, firstTo, seconds, inviteId }` | a duel began: the panel is up (`inviteId`: the accepted invite's id for a duel between two players, `'sim'` for one with a campus character, `null` only when the server named no invite) |
| `duel-end` | `{ person, result: 'win' \| 'lose' \| 'abort', reason, score: {me, them} }` | the duel finished (`reason` as SNOW-API.md section 3) |
| `quest` | `{ id, state: 'offered' \| 'accepted' \| 'done' }` | a quest scroll changed |

`api.mmo.blocks.has(personOrBlockKey)` answers whether someone is blocked. Lane S: please check it before showing a
snowball fight invite or bot throw-back aimed at a person (blocked people should not get your prompts either).

## 4. Windows and Esc

`api.mmo.windows.open(el, { onClose })` pushes your element onto the MMO window stack; the top one closes on Esc.
`api.mmo.windows.close(el)`; `api.mmo.windows.top()`. With nothing open, Esc opens the system window.

## 5. Duels: a snowball fight and nothing else (lane S's SNOW-API)

There is no stand-in. `src/mmo/duel.js` asks `api.snow.canDuel(person.key)` for the menu row; without snow the row
is greyed with its reason. A duel with a campus character is started here after it accepted
(`api.snow.startDuel({ opponentId: person.key, firstTo: 3, seconds: 60, opponentName })`). A duel with a presence
player (a real person or a simulated player) is started by the server when the invite is accepted: `src/snow` gets
the server's start frame and fires its `duel` event, and the panel follows `api.snow.activeDuel` (SNOW-API.md
sections 3 and 5). If no duel arrives within 4 s of an accepted invite the player reads that it could not start.

What the player sees for every duel: one panel (both names, the score, the clock, Leave duel), a start count
("3, 2, 1, Go!"), a marker over the opponent (an arrow on the screen edge with the distance when they are out of
view), and an end card that stays until it is clicked or six seconds pass: you won, they won, time with the lead, a
draw, the other side left, you left.

## 6. Server messages (`server/mmo`, env `MMO_ENABLED=1`)

Client -> server: `mmo_hello {blocks:[key...], part, of, sync}`: the whole block list, sent on every join and after
every change, in up to 8 parts of at most 4096 bytes each (part 0 starts a new list, the last part replaces the old
one; a part out of order or with another `sync` than its part 0 drops the half-built list). A list that would need more
than 8 parts is never cut short: the client refuses the block that would make it so. Keys are 1..32 characters, at most 400 per list: every blocked
player's key (account pid, or display name for a guest) first, then their display names. Also `mmo_block {key, sync}`,
`mmo_unblock {key, sync}` (single changes; the client itself sends whole lists), `mmo_invite {kind:'duel', to:<net id>, req}` (`req`: the client's request number, echoed back),
`mmo_answer {inv, ok}`, `mmo_cancel {inv}`. Any other `mmo_` frame is dropped above 512 bytes.
Server -> client: `mmo_cfg {on:true, realInvites}` on join, `mmo_blocks {n, sync}` after a whole list or a change (the list's size
and the client's number; a client without a matching answer within a few seconds sends the list again),
`mmo_sent {inv, to, kind, ttl, req}` to the inviter (`ttl`: seconds before an unanswered invite expires), `mmo_invite {inv, kind, from:{id,name,level}}` to a real target,
`mmo_result {inv, to:<the other side's id>, state}` with state `accepted | declined | expired | cancelled |
unavailable | limited | blocked | off | notready | nostart` (`inv: null` and the request's `req` when the invite was refused before it existed; `to: null` when the
request's `to` was not an integer id).
Rules: **fail closed**: until a connection's first whole list has arrived (after a connect or reconnect) it neither
sends nor receives invites (`unavailable`, like an absent target). The sender is always the socket's own entity, never a field. The target must exist, be live, be known to the
sender and be within `NEAR_RADIUS`; anything else, including a `to` that is not an integer or a kind other than
`duel`, answers `unavailable`. A target that has the sender blocked (by name or account pid) answers `unavailable`,
exactly like an absent one; a sender who blocked the target gets `blocked`. At most one open invite per sender; 4
attempts per minute per connection and 8 per address (every attempt counts, refused ones too, and a reconnect does not
reset them); one invite per target per 30 s from anyone (another sender then sees `unavailable`; when the target could not duel
at that invite, so a person was not shown it, this holds only while they still cannot: a sender who can duel then gets
through, one who cannot still sees `unavailable`); a person who does not
answer expires after 30 s (`MMO_INVITE_TTL_S`); ambient players accept about 7 in 10 (each 0.7 ± 0.15) after 2 to 5 s,
and every one of them answers (`botSilentP`, default 0, is the share that never answers and expires like a person). **`MMO_REAL_INVITES`** (default off): while off, an invite
between two real players answers `off` ("Duel invites between players are off in this version of the game.");
ambient players still answer. The client matches every reply to its open invite by `req`, then by `inv`, and drops
the rest; an invite given up before its `mmo_sent` is cancelled the moment that `mmo_sent` arrives. A cancelled invite
is remembered by its own `req`/`inv` until its `mmo_result` arrives or the connection drops (the last 32): a duel
start that still reaches the sender for that invite is left at once, however late it comes; an invite the same two
exchange afterwards is not affected. The start names its invite (the snow start frame's `inv`, set by the server from
the accepted invite), and the client decides by that id: the start of a cancelled invite is left even while a new
invite to the same person is already out; a start that names no invite (an older server) falls back to the person.
An invite this side gives up by its own fallback timer ("did not answer", 5 s past the server's `ttl`) is cancelled
and remembered the same way. When a duel begins that is not the open invite's own (the player accepted someone
else's invite, or the same person's crossed one), the open invite is cancelled on the server and the player reads
"Your duel invite to <name> was cancelled: a duel began.": it would otherwise stay open with no Cancel button and
could start a second duel later.
The duel is a snowball fight, so when snow is loaded the server asks it first (`hub.snow.canDuel(a, b)`): a sender who
cannot fight one now (snowball fights off, on the broom, already in a duel, also one with a campus
character) gets `notready`. A
target who cannot is answered the same way whether it is a person or a simulated player, so the first answer never
tells them apart: the sender gets `mmo_sent` and, 2 to 5 s later, `declined`. A person in that state is never shown
the invite and is not told how it ended; a simulated player busy with something that must finish (a hunt find it was
sent to, logging off) declines the same way. On an accepted answer the server calls `hub.snow.startDuel(a, b, {snowballs: 3,
firstTo: 3, seconds: 60, inv: <the invite's id>})` **before** it tells anyone, and when that fails both sides get `nostart` instead of
`accepted`. From there the duel is lane S's (SNOW-API.md section 5).
