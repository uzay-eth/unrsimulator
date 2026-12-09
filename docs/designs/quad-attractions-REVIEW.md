# Cold Spec Review Record — Quad Attractions

Reviewed spec: `docs/designs/quad-attractions.md` (v1 → v2).
Author: Gemini 4 Neon.

## Reviewers
1. **Claude Opus 5.5** (effort `high`, read-only): initial verdict `REVISE` (8 blocking, 10 non-blocking).
2. **Mistral Large 4** (thinking `high`, read-only): initial verdict `REVISE` (3 blocking, 11 non-blocking).

## Resolutions Applied in Spec v2
- **Spot sync & fallback overlap (Opus #1, #2; Mistral #2)**: `qf_cfg` carries `profErrands`, server accepts on-foot proximity to either the primary ring spot or fallback spot (both strictly inside The Quad), and fallback spots moved to `(-13.2, 61.5)` and `(13.2, 63.2)` (`>= 2.60 m` from Food Truck, `>= 2.0 m` from all stalls/props/NPCs). Photo Booth depth set to `2.0 m` and Busker dance lawn starts at `lz >= 52`. Added `HUB_CENTRE_RESERVED_R = 10.5` in `shared/quad-hub.js`.
- **Errands dependency (Mistral #1)**: documented `feat/professor-errands` (`0b3978a5`) rebase dependency and matched `HUB_FREE_SPOTS`, `quadStalls`, `quadPeople`, `quadStrings` signatures in `shared/quad-hub.js` + additive minimap marker registry in `src/ui/minimap.js` & `fullmap.js`.
- **Request-ID prefix (Opus #3; Mistral #4)**: mapped client `qf:` / `QF_REQ_RE` to stored `'qf_' + req` (`11..31` chars, valid under `REQ_RE`).
- **Merge clamping, off-period replay, retention & no stored display names (Opus #4, #5, NB #10)**: clamped merged daily claw tries and daily tips to their caps, added startup + hourly `sweepAndReplay()` along `merged_into` plus orphan deletion and 14-day retention pruning, and removed `display_name` from `quadfun_tips_daily` (resolved live on read).
- **Per-socket block filtering (Opus #6; Mistral #8)**: `qf_board` rendered per socket with live block-list masking (`"A generous student"`); client paints Juno's 3D chalkboard from its own filtered frame; `qf_dance` sends connection `id`s only.
- **Real Busker mute/volume settings (Opus #7; Mistral #9)**: reads `unr.mmo.prefs.v1` (`sound`), `engine.settings.sound`, and persisted `unr.quadfun.audio.v1` (`{ muted, volume }`, safe fallback if storage throws), with an inline Busker audio pill reachable without opening Juno's panel.
- **Claw 100% keepsake prize, zero empty slip / near-miss copy (Opus #8)**: removed the 10% empty slip and near-miss text; every 15 WB play awards a bound cosmetic keepsake (`18%` hats, `48%` plushies, `34%` keychains = `100%`).
- **Visitor Bag visibility & keepsake category (Mistral #3; Opus NB #5)**: explicitly included `src/econ/model.js` (`visibleItems` allows `wear` + `keepsake`, `itemInfo` for `keepsake`) and `src/econ/inventory.js` (`setKeepsakeIconProvider`).
- **XP deed uniqueness, savepoints, anti-P2W speed suppression, `econHeld` guard, `sendExt` + `QF_TYPES_FALLBACK` + Vite omit + `pack.sh` allowlist (Opus NB #1–#10; Mistral #5–#13)**: all incorporated into spec v2.
