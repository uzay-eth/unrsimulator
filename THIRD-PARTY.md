# Third-party software and data

UNR Simulator's own source code is licensed under the MIT License ([`LICENSE`](./LICENSE)), and original artwork, screenshots, and dataset licence terms are summarised in [`LICENSE-ASSETS.md`](./LICENSE-ASSETS.md). This file lists third-party software, data, and asset notices.

## Shipped in the web app
| what | version | licence | use |
|---|---|---|---|
| three.js | 0.170.0 | MIT | rendering (the only browser runtime dependency) |

## Presence server (Milestone 2, `server/`)
| what | version | licence | use |
|---|---|---|---|
| ws | 8.23.1 | MIT | WebSocket server (also used by tests and the load test) |
| node:sqlite | built into Node 24 | MIT (Node.js) | chat/auth storage (only when chat is switched on) |

## Build and tooling only (not shipped)
| what | version | licence | use |
|---|---|---|---|
| Vite | 6.3.5 | MIT | dev server and build |
| Playwright | 1.65.1 | Apache-2.0 | headless screenshots (`tools/`) |
| numpy | 2.5.5 | BSD-3-Clause | pipeline |
| SciPy | 1.18.1 | BSD-3-Clause | pipeline (tree detection, filters) |
| laspy | 2.7.0 | BSD-2-Clause | pipeline (LAS/LAZ reading) |
| lazrs | 0.8.2 | MIT OR Apache-2.0 | pipeline (LAZ decompression) |
| pyproj | 3.8.0 | MIT | pipeline (coordinate transforms) |
| Shapely | 2.2.0 | BSD-3-Clause | pipeline (geometry) |
| pyosmium (osmium) | 4.3.2 | BSD-2-Clause | pipeline (OSM extract reading) |
| tifffile | 2026.11.26 | BSD-3-Clause | pipeline (DEM GeoTIFF reading) |
| imagecodecs | 2026.11.11 | BSD-3-Clause | pipeline (TIFF codecs) |

## Data
| source | licence | attribution / notes |
|---|---|---|
| OpenStreetMap, via the Geofabrik Nevada extract | ODbL 1.0 | "© OpenStreetMap contributors" shown on the title screen and in the in-game credits. `public/data/world.json` is a derived database and stays under ODbL. |
| USGS 3D Elevation Program lidar, project `NV_USFSR4_D23` (2025) | Public domain (U.S. Government work) | Building heights, roof forms, trees. Credited on screen. |
| USGS 3DEP bare-earth DEM (3DEPElevation ImageServer) | Public domain | Ground surface and the 48 km backdrop. Credited on screen. |
| Open-Meteo current weather (fetched by the presence server every 15 minutes and relayed to clients; the public build makes no request to it from the browser; dev builds may fetch directly) | CC BY 4.0 | Credited on screen and in the About panel. No key, no account. |

No code, data, shaders, models, textures or text were taken from Stanford Simulator or Longhorn Simulator.
No official University of Nevada, Reno logos, wordmarks, seals or athletics artwork are used; building names are plain text from OSM.

## Optional real skin

`ASSETS.md` lists each transformed file, its original source and author,
license, conversion, SHA-256, byte length and quality tiers.

### Microsoft Rocketbox avatars and animations

Source and license: https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md

MIT License

Copyright (c) 2020 Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
