# Asset and Data Licensing

The **source code** of UNR Simulator (`src/`, `server/`, `shared/`, `pipeline/`, `tools/`, build configuration, and HTML entrypoints) is licensed under the **MIT License** — see [`LICENSE`](./LICENSE).

Non-code assets, datasets, and third-party media ship under their own licences as listed below.

## Original project artwork and documentation

Original visual assets created for this project — including `public/favicon.svg`, `public/favicon-32.png`, `public/apple-touch-icon.png`, `public/icons/*.png`, `public/card.jpg`, `public/share.jpg`, showcase screenshots in `shots/`, and project documentation — are licensed under the **Creative Commons Attribution 4.0 International License (CC BY 4.0)**.

- Full text: <https://creativecommons.org/licenses/by/4.0/>
- Attribution: `UNR Simulator contributors` with a link to this repository.
- Rendered campus screenshots and share cards (`public/card.jpg`, `public/share.jpg`, `shots/*.png`) depict OpenStreetMap-derived geometry (ODbL 1.0 Produced Work — retain `© OpenStreetMap contributors` attribution) and Microsoft Rocketbox avatar models (retain the Microsoft MIT notice in [`THIRD-PARTY.md`](./THIRD-PARTY.md)).

## Map and elevation data (`public/data/`)

- **OpenStreetMap derived data (`public/data/world.json`):** Licensed under the **Open Database License (ODbL) 1.0** (<https://opendatacommons.org/licenses/odbl/1-0/>), built from OpenStreetMap via the Geofabrik Nevada extract. `public/data/world.json` is a derived database and **remains under ODbL 1.0** (share-alike applies to adaptations of this database; it is not covered by the MIT License). Required attribution: `© OpenStreetMap contributors`.
- **Elevation, lidar, and aerial imagery (`public/data/terrain.bin`, `public/data/far.bin`, `public/data/trees.bin`, and `public/real/ground/` USDA NAIP tiles):** **Public Domain** (U.S. Government works from the USGS 3D Elevation Program and USDA Farm Service Agency / NAIP).

## Third-party 3D models and textures (`public/real/`)

Every file under `public/real/` is catalogued with its upstream source, author, licence, transformations, and SHA-256 checksum in [`ASSETS.md`](./ASSETS.md):

- **3D avatars, animations, and horse mount (`public/real/people/`, `public/real/mounts/`):** Derived from the [Microsoft Rocketbox Avatar Library](https://github.com/microsoft/Microsoft-Rocketbox), licensed under the **MIT License** (`Copyright (c) 2020 Microsoft`). The full copyright and license notice is preserved in [`THIRD-PARTY.md`](./THIRD-PARTY.md).
- **PBR textures and tree/foliage textures (`public/real/pbr/`, `public/real/trees/`, procedural ground textures):** Derived from Poly Haven and ambientCG assets (plus procedural build outputs), licensed under **CC0 1.0 Universal** (<https://creativecommons.org/publicdomain/zero/1.0/>).

## Live runtime data (not shipped in repository)

- **Weather:** When running the presence server (or dev builds with direct weather enabled), current Reno weather is fetched from [Open-Meteo](https://open-meteo.com/) under **CC BY 4.0**.

## Trademarks and non-affiliation

UNR Simulator is an independent fan project. It is not affiliated with, sponsored by, or endorsed by the University of Nevada, Reno. No official University of Nevada, Reno logos, seals, wordmarks, or athletics marks are included in this repository.
