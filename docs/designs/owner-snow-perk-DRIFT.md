# Owner Infinite Snow Perk: Spec-vs-Code Drift Audit

Audited against `docs/designs/owner-snow-perk.md` after implementation and cold spec review.

## Reconciled Deltas (all resolved — 0 open discrepancies)

| # | Area | Initial Spec | Implementation | Resolution |
|---|---|---|---|---|
| 1 | Re-grant idempotency (`snow perk <pid> on`) | Described `on` as an upsert overwriting `(granted_at, granted_by)`. | `server/snow/perk-store.js` uses `INSERT ... ON CONFLICT(pid, perk) DO NOTHING`, preserving the original grant timestamp and actor, returning `{ ok: true, changed: false }`, and printing `snow perk already on for <pid>` in `server/admin/cli.js`. | Reconciled in `owner-snow-perk.md` §3 (better audit trail). |
| 2 | Live account deletion via `hub.snow.forget(pid)` | Stated `forget(pid)` revokes live connection state without distinguishing carry retention from admin `off`. | `server/snow/index.js` treats `forget(pid)` on a live connection as a sign-out (clears `infiniteSnow`, resets `snowballs = 0`, sends `{ t: 'snow_carry', n: 0, inf: false }`, updates duel opponent carry to `0`), matching `detach`. | Confirmed intentional; safer fail-closed cleanup. |
| 3 | Opt-out `snow_carry` frame & client sync | Opt-out clears `snowballs = 0` and disables throwing; `snow_carry` carries `inf: true` for perk holders. | `server/snow/index.js` keeps `inf: true` on `{ t: 'snow_carry', n: 0, inf: true }` while opted out (HUD hidden via `wrap.hidden = !on`) and refills to `5` on opt-in; `src/snow/system.js` applies the server's authoritative `n` directly in `onCarrySync` and `onConfig`. | Confirmed consistent; zero carry inflation while opted out. |
| 4 | Cold spec review notes | Initial draft omitted exact DDL comparison in `snowPerkSchemaStatus`, per-side duel start `n`, and explicit early-join reconciliation on `initPerks()`. | All folded into `owner-snow-perk.md` before build and verified in `server/snow/perk-store.js`, `server/snow/index.js`, and `server/snow/perk.test.js`. | Closed pre-build. |

## Unchanged & Verified Contracts

- **Zero client trust**: `server/snow/protocol.js` validators (`hasOnlyKeys`, `SNOW_TYPE_SET`) are untouched; no chat command, URL param, localStorage key, or client setter can grant or toggle the perk.
- **Anti-cheat & Golem paths**: `submitThrow` gates (`cooldownMs = 600`, `throwBucket` `1.5/s` burst `2`, `validSnowThrow`, monotonic `s`, `originSlackH/V`), `submitHit` (parabola, range, visibility, lag comp), and `consumeThrowForGolem` + `server/golem/index.js` (closest-approach, LoS, once-only throw consumption) are completely unchanged.
- **Bots & non-perk players**: Ambient bots and accounts without a `snow_perks` row receive byte-identical `snow_cfg`, `snow_carry`, `snow_throw`, and `snow_duel` frames (no `inf` key) and spend snowballs normally.
- **No deploy switch needed**: Absent perk = existing behaviour; `deploy/public-build.env` and `deploy/pack.sh` are untouched.

**Open discrepancies: 0.**
