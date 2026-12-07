#!/usr/bin/env bash
# Download the public inputs into pipeline/.cache (git-ignored). Safe to re-run: skips files already present.
set -euo pipefail
cd "$(dirname "$0")"
PY=.venv/bin/python
mkdir -p .cache/laz .cache/dem
UA="unr-simulator-pipeline/0.1 (offline build script)"
read -r E0 N0 MINX MAXX MINZ MAXZ CELL FARH FARN < <($PY -I -c "import sys; sys.path.insert(0,'.'); import config as C; print(int(C.E0), int(C.N0), C.MIN_X, C.MAX_X, C.MIN_Z, C.MAX_Z, C.CELL, C.FAR_HALF, C.FAR_N)")
# 1. OSM: Geofabrik Nevada extract (ODbL). Overpass was unreliable when this was written.
if [ ! -s .cache/nevada-latest.osm.pbf ] && [ "${SKIP_OSM:-0}" != 1 ]; then
  curl -sSfL -A "$UA" -o .cache/nevada-latest.osm.pbf.part https://download.geofabrik.de/north-america/us/nevada-latest.osm.pbf
  mv .cache/nevada-latest.osm.pbf.part .cache/nevada-latest.osm.pbf
fi
# 2. 3DEP bare-earth DEM, resampled by the USGS service exactly onto the 2 m world grid (pixel centres on grid nodes).
NX=$(python3 -c "print(int(round(($MAXX-($MINX))/$CELL))+1)"); NZ=$(python3 -c "print(int(round(($MAXZ-($MINZ))/$CELL))+1)")
BB=$(python3 -c "e0,n0=$E0,$N0; c=$CELL; print(f'{e0+($MINX)-c/2},{n0-($MAXZ)-c/2},{e0+($MAXX)+c/2},{n0-($MINZ)+c/2}')")
SVC=https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage
if [ ! -s .cache/dem/terrain.tif ]; then
  curl -sSf -A "$UA" -o .cache/dem/terrain.tif "$SVC?bbox=$BB&bboxSR=26911&imageSR=26911&size=$NX,$NZ&format=tiff&pixelType=F32&noData=-9999&interpolation=RSP_BilinearInterpolation&f=image"
fi
FB=$(python3 -c "e0,n0,h=$E0,$N0,$FARH; c=2*h/($FARN-1); print(f'{e0-h-c/2},{n0-h-c/2},{e0+h+c/2},{n0+h+c/2}')")
if [ ! -s .cache/dem/far.tif ]; then
  curl -sSf -A "$UA" -o .cache/dem/far.tif "$SVC?bbox=$FB&bboxSR=26911&imageSR=26911&size=$FARN,$FARN&format=tiff&pixelType=F32&noData=-9999&interpolation=RSP_BilinearInterpolation&f=image"
fi
if [ "${SKIP_LIDAR:-0}" = 1 ]; then echo "skipping lidar download"; exit 0; fi
# 3. 3DEP lidar tiles (NV_USFSR4_D23, 2025). The USGS server serves one download at a time per client.
BASE=$($PY -I -c "import sys; sys.path.insert(0,'.'); import config as C; print(C.LIDAR_BASE)")
for t in $($PY -I -c "import sys; sys.path.insert(0,'.'); import config as C; print(' '.join(C.LIDAR_TILES))"); do
  f=.cache/laz/USGS_LPC_NV_USFSR4_D23_$t.laz
  for try in 1 2 3 4 5 6; do
    if [ -s "$f" ] && head -c 4 "$f" | grep -q LASF; then break; fi
    if curl -sSf -A "$UA" -o "$f.part" "$BASE$(basename "$f")" && head -c 4 "$f.part" | grep -q LASF \
       && $PY -I -c "import laspy,sys; h=laspy.open(sys.argv[1]).header; assert h.point_count > 0" "$f.part" 2>/dev/null; then
      mv "$f.part" "$f"
    else rm -f "$f.part"; echo "retry $t"; sleep 20; fi
  done
  if [ ! -s "$f" ]; then echo "FAILED to download lidar tile $t" >&2; MISSING=1; fi
done
if [ "${MISSING:-0}" = 1 ]; then echo "fetch incomplete: missing lidar tiles (see above)" >&2; exit 1; fi
echo "fetch complete"
