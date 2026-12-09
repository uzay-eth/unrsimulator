# Owner Infinite Snow Perk — Design Spec

## 1. Goal & Scope
Give a designated account unlimited snowballs so the account holder never needs to stop and gather from snow piles, while keeping every anti-cheat, throw-rate, range, line-of-sight, duel, Golem, bot, and non-perk player rule unchanged.

- **No feature switch required.** Absent a perk row, behaviour is byte-for-byte identical to today. Works automatically whenever `SNOW_ENABLED=1` (server) and `VITE_SNOWBALL=1` (client) are active; no changes to `deploy/public-build.env` or `deploy/pack.sh`.
- **Server-authoritative only.** No client-side trust, no URL/localStorage flag, no chat command, no player-facing grant path, no new client-to-server wire keys.

## 2. Persistence (`year.sqlite`)
Stored in `DATA_DIR/year.sqlite` through YEAR's `yearStore` (`db` + `tx`) in a dedicated module `server/snow/perk-store.js`:

```sql
CREATE TABLE snow_perks (
  pid        TEXT NOT NULL,
  perk       TEXT NOT NULL CHECK (perk IN ('infinite_snow')),
  granted_at INTEGER NOT NULL,
  granted_by TEXT NOT NULL,
  PRIMARY KEY (pid, perk)
) WITHOUT ROWID
```

- **Schema check (`snowPerkSchemaStatus(db)`):** Inspects `sqlite_master` for `snow_%` objects (`'none' | 'ok' | 'other'`), matching exact object list and exact `CREATE TABLE` DDL (same fail-closed pattern as `golemSchemaStatus`). Refuses (`SnowPerkSchemaError`, nothing written) in both server and CLI if unexpected `snow_%` objects exist.
- **Server creates on start:** `attachSnow` creates `snow_perks` on startup once `hub.year?.store` is available (`server/index.js` invokes `snow?.initPerks?.()` synchronously after `bootYearEcon`, plus lazy init in `attachSnow` / `onJoin` / `onTick`, reconciling any connection that joined before `initPerks()`). When `YEAR_ENABLED` is off, snow stays zero-disk and perks stay inactive.
- **Account deletion cleanup:** `hub.snow.forget(pid)` deletes any `snow_perks` row for `pid` and revokes any live connection state; called from `server/chat/index.js` (`dropDeleted` and `reconcileYear`) and `server/admin/cli.js` (`delete-account` when `year.sqlite` has `snow_perks`).

## 3. Admin CLI (`server/admin/cli.js` + `server/snow/admin.js`)
Works with the server running or stopped against `DATA_DIR/year.sqlite` and `DATA_DIR/chat.sqlite`. Never creates `year.sqlite` or `snow_perks` (exits 2 if absent or schema mismatch):

- `snow perk <pid> on` — validates `<pid>` against `PID_RE`, requires a live (non-deleted) account in `chat.sqlite`, inserts `(pid, 'infinite_snow', now, actor)` with `ON CONFLICT(pid, perk) DO NOTHING` (idempotent; preserves original grant timestamp and actor), writes a `chat.sqlite` audit row (`snow_perk_on`), and prints confirmation (live server applies within 2 s).
- `snow perk <pid> off` — validates `<pid>`, deletes `(pid, 'infinite_snow')` (allowed even if account was deleted), audits `snow_perk_off`, and prints whether a row was removed.
- `snow perk list [--json]` — lists all granted `snow_perks` rows ordered by `(granted_at, pid)` with account display name (sanitized via `safeForTerminal`), timestamp, and actor.

## 4. Server Runtime & Wire Protocol (`server/snow/index.js`)
- **Identity:** Only real signed-in connections (`hub.conns`, `conn.account?.pid` matching `PID_RE`) can hold the perk. Guests and ambient bots never receive it.
- **Polling & live sync:** Server caches active perk PIDs and refreshes every `PERK_POLL_MS = 2000` in `onTick` (overridable via `opts.perkPollMs` for tests), applying live grant/revoke transitions to every connected socket immediately on refresh. Also binds `hub.chat?.onEvent` (`'auth'`, `'sign_out'`) and checks `conn.account?.pid` transitions on tick.
- **Join & opt-in:** On `onJoin`, a signed-in perk holder is checked directly against `perkStore.hasPerk(pid)`, starts with `st.snowballs = SNOW_LIMITS.maxCarry` (5), and receives `inf: true` on `snow_cfg`. Non-perk players receive the exact existing `snow_cfg` without `inf`. Opting out (`snow_opt { on: false }`) clears `st.snowballs = 0` and disables throwing/hits as usual; opting back in (`snow_opt { on: true }`) refills to `SNOW_LIMITS.maxCarry` and sends `snow_carry` with `inf: true` (perk holders only; non-perk opt-in sends no extra frame).
- **Throw & anti-cheat:** In `submitThrow`, every existing gate runs unchanged: `optIn`, `isHiddenEntity`, broom check, season check, `cooldownMs` (600 ms), `throwBucket` (`1.5/s`, burst `2`), `validSnowThrow`, monotonic `s`, `originSlackH`/`originSlackV`. After acceptance, a perk holder's `st.snowballs` stays at `SNOW_LIMITS.maxCarry` (never decreases below cap) instead of decrementing, and `sendCarry` sends `{ t: 'snow_carry', n: 5, inf: true }`. Hit validation (`submitHit`), lag comp, visibility, range, and Golem hits (`consumeThrowForGolem` + `server/golem/index.js` parabola/LoS/rate gates) are completely unchanged.
- **Duels:** In `startDuel` and `onDuel('solo')`, a perk holder's carry stays `SNOW_LIMITS.maxCarry` (overriding `duelStartSnowballs = 3` and MMO invite `snowballs: 3`). `sendDuelFrame` `ev: 'start'` sends each side's own `n` (`stA.snowballs` vs `stB.snowballs`) without adding `inf` to `snow_duel` frames; `tellDuelCarry` reports integer `5` to the opponent.
- **Live revoke & sign-out:** Revoking `off` while online sets `st.infiniteSnow = false`, keeps `st.snowballs` capped at `<= maxCarry` (now finite and decrementing on throws), and sends `{ t: 'snow_carry', n: st.snowballs, inf: false }`. Signing out (`detach`) sets `st.infiniteSnow = false`, resets `st.snowballs = 0` (guests never inherit owner perk ammo), and sends `{ t: 'snow_carry', n: 0, inf: false }`.

## 5. Client HUD (`src/snow/net.js`, `src/snow/system.js`, `src/snow/ui.js`, `src/snow/snow.css`)
- `src/snow/net.js`: forwards `inf: m.inf === true` from `snow_cfg` and `inf: typeof m.inf === 'boolean' ? m.inf : null` from `snow_carry`.
- `src/snow/system.js`: tracks server-only `infiniteSnow` (default `false`; reset to `false` on `onOffline`; no setter or persistence). While `infiniteSnow` is true, `triggerOverarmThrow` skips local `carry.spend()` (so HUD never flickers to `4/5`), `canGatherNow()` returns `false`, and `getState()` exposes read-only `infinite`.
- `src/snow/ui.js` & `src/snow/snow.css`: when `snap.infinite` is true, `.snow-carry-row` gets `.is-infinite`, `aria-label="Snowballs carried: unlimited"`, all 5 snowball dots filled, and `.snow-carry-num` displays `∞` instead of `0/5` (compact width <= `0/5`, safe on desktop `1440x900` and portrait/short phone `390x844`). Tally card shows `Carrying: ∞`. Scoop button and pile hint stay hidden while infinite.

## 6. Verification Plan
1. Unit & integration tests (`server/snow/perk.test.js`, `src/snow/snow.test.mjs`): schema refusal, CLI `on|off|list`, audit & `delete-account` cleanup, full carry on join, carry stays at cap across many throws, strict proof a perk holder cannot exceed `cooldownMs`/`throwBucket` rate, Golem hit path unchanged, duel carry preserved, live grant/revoke & sign-in/sign-out transitions, client spoofing ignored, bots & non-perk players untouched, client HUD `∞` rendering & revocation.
2. Full `npm test` twice: default env and full live env (`CREDITS_120=1 ... SNOW_GOLEM=1`) — 0 fail.
3. Real `deploy/pack.sh` (keeping `release-out`) and local `docs/oss/export.sh` (6/6).
4. Real-GPU Metal browser QA on desktop (`1440x900`) and phone (`390x844`) showing the `∞` ammo HUD after several throws.
