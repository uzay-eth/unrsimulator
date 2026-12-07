# UNR Simulator

A walkable 3D **University of Nevada, Reno** campus in the browser — built from OpenStreetMap footprints, USGS 3DEP lidar, and Three.js (WebGL 2), with an optional Node.js presence server for shared multiplayer campus play.

> **Disclaimer:** Independent fan project. Not affiliated with or endorsed by the University of Nevada, Reno. No official university logos, seals, wordmarks, or athletics artwork are used.

![Morrill Hall at dusk in UNR Simulator](public/card.jpg)

| The Quad & Morrill Hall | Manzanita Lake | Campus Overview |
|---|---|---|
| ![The Quad toward Morrill Hall](shots/02-quad-morrill-1440x900.png) | ![Manzanita Lake](shots/03-manzanita-lake-1440x900.png) | ![Campus overview from the south](shots/07-overview-1440x900.png) |

## Quick Start (Local, No Private Services Required)

Everything runs locally with **Node.js 24+** and **npm** — no API keys, external accounts, or private servers are needed.

```sh
npm ci
npm run dev        # development server at http://127.0.0.1:5173/ (offline single-player)
```

### Build, Preview, and Test

```sh
npm test           # controller, collision, server, and client unit tests (Node 24, no browser)
npm run build      # production static build into dist/
npm run preview    # serve dist/ at http://127.0.0.1:4173/
```

Public build matching the live feature switches (`deploy/public-build.env`) with a built-in presence server URL and strict Content Security Policy (CSP):

```bash
set -a && source <(grep -E '^[A-Z][A-Z0-9_]*=[A-Za-z0-9]+$' deploy/public-build.env) && set +a
VITE_PRESENCE_URL=wss://unrsimulator.com/ws npm run build
```

### Run with the Local Presence Server (Multiplayer)

Start the WebSocket presence server in a second terminal:

```sh
npm run server     # listens on ws://127.0.0.1:8510/ws and http://127.0.0.1:8510/health
```

Then open the game pointed at your local server:

```text
http://127.0.0.1:5173/?server=ws://127.0.0.1:8510/ws
```

- Without `?server=` (or `VITE_PRESENCE_URL`), the game runs completely offline as a single-player campus walk.
- Free-text chat, private messages, and email sign-in are **off by default** (`CHAT_ENABLED=0`, `PM_ENABLED=0`, `AUTH_ENABLED=0`).
- To test sign-in or chat locally with no external mail provider, run with `MAIL_MODE=dev` (default): sign-in codes are printed to your local server terminal and nothing is emailed. See [`server/README.md`](server/README.md) and [`docs/SAFETY.md`](docs/SAFETY.md) for all environment variables.
- By default, the local server also runs simulated ambient campus students (`AMBIENT=1`, `AMBIENT_CHAT=1`) using written chat templates in `server/ambient/corpus/`. Set `AMBIENT=0` to disable them, or `AMBIENT_WEATHER=0` to disable server-side Open-Meteo weather polling.

## Controls & Useful URL Parameters

- **Desktop:** `WASD` / Arrow keys to move, `Shift` to run, `Space` to jump, hold right mouse button and drag to orbit the camera, left click to walk to a point or interact with a person, `Q`/`E` to turn, scroll wheel to zoom, `M` for map, `/` for search, `Esc` for menu.
- **Touch / Mobile:** On-screen stick, drag to look, and touch action buttons.
- **URL Parameters:**
  - `?play` — skip the start screen
  - `?at=Morrill Hall` — start at a named campus place
  - `?time=16.8` — fix Reno local time (hours)
  - `?weather=61` — force a WMO weather code
  - `?quality=low|high` — override rendering quality tier
  - `?skin=classic|realm|real` — switch visual skin
  - `?debug` — show draw call and triangle counters
  - `?hud=0` — hide the HUD

## World Data Pipeline (Optional)

Pre-built world data is already checked into `public/data/`, so you do **not** need to run the pipeline to develop or play. To regenerate `public/data/{world.json, terrain.bin, far.bin, trees.bin}` from upstream public datasets (requires Python 3):

```sh
npm run pipeline   # creates pipeline/.venv, downloads into pipeline/.cache/, builds public/data/
```

Data sources:
- **OpenStreetMap** via the Geofabrik Nevada extract (`nevada-latest.osm.pbf`, **ODbL 1.0**)
- **USGS 3DEP** bare-earth DEM and classified lidar (`NV_USFSR4_D23`, **Public Domain**)

## Repository Layout

| Path | Contents |
|---|---|
| `src/` | Browser game client (Three.js engine, world, landmarks, player controller, UI, skins, mini-games) |
| `server/` | Node 24 WebSocket presence server, ambient simulation, hunt, chat/moderation, and server tests |
| `shared/` | Wire protocol constants, validators, names, and rules shared between client and server |
| `public/` | Static assets, world data (`public/data/`), and catalogued real-skin assets (`public/real/`) |
| `pipeline/` | Python pipeline that builds `public/data/` from OSM and USGS 3DEP inputs |
| `tools/` | Build checks, controller tests, performance checks, and asset tooling |
| `docs/` | Architecture & contracts (`ENGINE-API.md`, `PROTOCOL.md`, `WORLD-FORMAT.md`, `SAFETY.md`) |

## Contributing & Community

- Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.
- Participation is governed by our [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
- To report a security issue privately, follow [`SECURITY.md`](SECURITY.md) — **do not** open a public GitHub issue.

## Licensing & Attribution

- **Source code:** [MIT License](LICENSE).
- **Original artwork, icons, screenshots & documentation:** [CC BY 4.0](LICENSE-ASSETS.md).
- **Map data (`public/data/world.json`):** Derived from OpenStreetMap and licensed under **ODbL 1.0** (`© OpenStreetMap contributors`).
- **Elevation, lidar & aerial imagery:** Public Domain (USGS 3DEP, USDA NAIP).
- **Third-party 3D models, textures & dependencies:** MIT (Three.js, ws, Microsoft Rocketbox avatars/animations) and CC0 1.0 (Poly Haven, ambientCG) — full notices and per-file provenance in [`LICENSE-ASSETS.md`](LICENSE-ASSETS.md), [`THIRD-PARTY.md`](THIRD-PARTY.md), and [`ASSETS.md`](ASSETS.md).
