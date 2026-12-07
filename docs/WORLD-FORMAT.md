# World data format (v1, FROZEN 2026-11-30 21:00 PST)

Written by the pipeline (`pipeline/`, owner: lead). Read by the engine (`src/engine/`, `src/world/`) and,
through the engine context only, by `src/atmosphere/`, `src/avatar/`, `src/landmarks/`, `src/ui/`.
Changes after freezing are additive only (new optional fields). Removing or renaming a field needs the lead.

All files live in `public/data/` and are served as static files at `data/<name>`.

## Coordinate frame (the only frame anyone uses)

- Local metric frame, Three.js convention, right-handed, Y up.
- `x` = metres east of the origin, `z` = metres **south** of the origin (so north is `-z`), `y` = metres up.
- Horizontal origin: `meta.origin.lat/lon`, which is also `meta.origin.e0/n0` in UTM zone 11N (NAD83, EPSG:26911).
  `x = E - e0`, `z = -(N - n0)`. Conversion helpers live in `src/world/geo.js` (`lonLatToLocal`, `localToLonLat`).
- Vertical: `y = elevation_NAVD88_m - meta.origin.elev0`. Never hard-code `elev0`; read it.
- Ground height anywhere: `ctx.heightAt(x, z)` (see `docs/ENGINE-API.md`). Do not read terrain files directly
  outside `src/world/`.
- Angles: radians, measured from +x toward -z (counter-clockwise seen from above), i.e. `0` = east, `PI/2` = north.

## Files

| file | content | approx size (gzip) |
|---|---|---|
| `world.json` | meta, buildings, roads, areas, places | < 600 KB |
| `terrain.bin` | 2 m ground grid of the world box | < 2 MB |
| `far.bin` | coarse ground grid of the 24 km backdrop | < 250 KB |
| `trees.bin` | lidar trees | < 300 KB |

### `world.json`

```jsonc
{
  "version": 1,
  "generated": "2026-12-01T05:00:00Z",
  "meta": {
    "title": "UNR Simulator",
    "origin": { "lat": 39.543, "lon": -119.816, "e0": 0, "n0": 0, "elev0": 1370, "utmZone": 11, "epsg": 26911 },
    "bounds": { "minX": -1100, "maxX": 1100, "minZ": -1600, "maxZ": 1600 },   // world box (terrain.bin extent)
    "campus": [[x, z], ...],            // UNR campus outline (OSM amenity=university), closed ring, may be absent
    "terrain": { "file": "terrain.bin", "nx": 1101, "nz": 1601, "x0": -1100, "z0": -1600, "cell": 2, "scale": 0.02, "base": -80 },
    "far":     { "file": "far.bin", "nx": 401, "nz": 401, "x0": -12000, "z0": -12000, "cell": 60, "scale": 0.25, "base": -200 },
    "trees":   { "file": "trees.bin", "count": 31000, "stride": 8 },
    "sources": [ { "name": "OpenStreetMap", "licence": "ODbL 1.0", "attribution": "© OpenStreetMap contributors", "date": "..." }, ... ],
    "stats": { "buildings": 0, "named": 0, "lidarMeasured": 0, "unmeasured": 0, "trees": 0 }
  },
  "buildings": [ Building, ... ],
  "roads": [ Road, ... ],
  "areas": [ Area, ... ],
  "places": [ Place, ... ]
}
```

All coordinates in `world.json` are numbers with at most 2 decimals (centimetres).

#### Building
```jsonc
{
  "id": "w123456",            // OSM type letter + id: w = way, r = relation. Stable key used by landmarks.
  "name": "Morrill Hall",     // OSM name, or null
  "alt": ["..."],             // optional: other OSM names (alt_name, short_name, official_name)
  "kind": "university",       // OSM building=* value
  "fp": [[x, z], ...],        // outer ring, counter-clockwise seen from above (+y), NOT closed (first != last)
  "holes": [[[x, z], ...]],   // optional inner rings, clockwise
  "base": 12.3,               // y of the lowest terrain point under the footprint (local y)
  "eave": 24.0,               // y of the wall top / roof start
  "top": 29.5,                // y of the highest roof point (ridge, parapet, or dome top)
  "roof": "flat",             // "flat" | "gabled" | "hipped" | "pyramid" | "dome" | "complex"
  "ridge": 0.52,              // radians (frame convention above), direction of the main ridge; gabled/hipped only
  "h": "lidar",               // height source: "lidar" | "osm" (height/levels tag) | "none" (not measured, see below)
  "pts": 812,                 // lidar points used (0 when h != "lidar")
  "campus": true,             // inside the campus outline
  "levels": 4                 // optional, OSM building:levels
}
```
- `h: "none"` means no lidar and no OSM height: the pipeline gives `eave = base + 7` and `roof = "flat"` and the
  building is listed in `RESULT.md` as unmeasured. Never treat these as real.
- A footprint in OSM that has no lidar returns because it was built after the survey gets `h: "osm"` or `"none"`.

#### Road (lines)
```jsonc
{ "id": "w1", "kind": "footway", "name": "N Virginia St", "w": 2.5, "pts": [[x, z], ...], "bridge": false, "tunnel": false, "layer": 0 }
```
`kind` is one of: `motorway primary secondary tertiary residential service track footway path cycleway steps pedestrian rail`.
`w` is the drawing width in metres (from OSM `width`, else a per-kind default).

#### Area (polygons)
```jsonc
{ "id": "w2", "kind": "lawn", "name": "The Quad", "ring": [[x, z], ...], "holes": [[[x, z], ...]] }
```
`kind` is one of: `parking lawn pitch track water wood scrub garden paved sand playground cemetery construction stadium`
(`stadium` added 2026-12-01, additive: the outline of an open-air stadium such as Mackay Stadium; the engine does not paint it).
Rings follow the same winding rule as building footprints.

#### Place
```jsonc
{ "name": "Morrill Hall", "kind": "building", "x": 0, "z": 0, "ref": "w123456" }
```
Every named building appears here once (`kind: "building"`), plus named areas (`lawn`, `water`, `pitch`, ...) and
named points (`kind: "poi"`, e.g. statues). `ref` points at a building or area id when there is one.
The search box lists `places`.

#### Additive meta fields (added 2026-12-01)
- `meta.skyline`: tall OSM buildings outside the world box (downtown Reno), `{id, name, fp, base|null, height}`,
  heights from OSM `height`/`building:levels` tags only (no lidar). Drawn as plain extrusions on the far terrain.
- `meta.backdrop`: named OSM monuments of the wider ring, `{name, kind: "hillside-letter"|"monument", x, z, ref}`;
  the hillside "N" on Peavine is `kind: "hillside-letter"`.
- Building `added: "lidar"` (added 2026-12-01, M2): a structure with building-class lidar returns and no OSM footprint
  (a building missing from OSM). Footprint = outline of the 1 m lidar cells, heights and roof from the same fit as OSM
  buildings, `name: null`, id `lidarN`. Listed with positions in `pipeline/report.json` `addedFromLidar`.
- Building `h: "none"` records carry no reason in `world.json`; the reasons are in `pipeline/report.json`.

### `terrain.bin` and `far.bin`

Little-endian `Uint16`, row-major, `nz` rows of `nx` samples. Row `j` is `z = z0 + j * cell`, column `i` is
`x = x0 + i * cell`. Height `y = base + value * scale`. `65535` = no data (engine treats it as the nearest valid sample).
`terrain.bin` is bare-earth ground (buildings and trees removed). `far.bin` covers the backdrop at low resolution;
the engine draws it only outside `meta.bounds`.

#### Packed copies in the build (added 2026-12-05, issue #180)
The build (`tools/build/gridpack.mjs`) also writes `dist/data/<stem>.<h>.grad.bin` for both grids, `<h>` = the first
16 hex digits of the SHA-256 of the original file. Same size and layout, but each sample is stored as its difference
(mod 2^16) from the prediction left + up - upleft (first row: left; first column: up), `src/world/gradcode.js`.
Only the served `dist/data/world.json` names them, in an optional first key that `public/data/world.json` never has:
`"packed": {"v": 1, "terrain": {"file": "...", "sum": <uint32>}, "far": {...}}`, `sum` = 32-bit FNV-1a of the
unpacked samples' little-endian bytes. Readers may ignore it; the originals stay next to them.

### `trees.bin`

`count` records of `stride` = 8 bytes, little-endian:

| offset | type | meaning |
|---|---|---|
| 0 | Int16 | x in decimetres |
| 2 | Int16 | z in decimetres |
| 4 | Uint8 | height above ground, in units of 0.25 m |
| 5 | Uint8 | crown radius, in units of 0.1 m |
| 6 | Uint8 | type: 0 broadleaf, 1 conifer, 2 shrub (< 3 m) |
| 7 | Uint8 | reserved (0) |

Tree base is `heightAt(x, z)` at run time.
