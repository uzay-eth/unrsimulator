#!/usr/bin/env bash
# Part E evidence: each class from the front and from behind on the Quad, the horse, at 1440x900 and 390x844.
# usage: bash tools/parte-shots.sh [baseUrl]   (serve the build first: npm run build && npm run preview)
set -u
BASE=${1:-http://127.0.0.1:4173/}
OUT=shots/m2e
mkdir -p $OUT
Q="play&hud=0&time=14&weather=0&nobanner&closecam&shot&shotframes=8"
i=0
for cls in warden pathfinder sage mender; do
  for size in 1440x900 390x844; do
    node tools/snap.mjs "${BASE}?${Q}&look=adventurer:${cls}:$((i % 4)):$((i * 3 % 13))&face" $OUT/class-${cls}-front-${size}.png $size 400000 > /dev/null
    node tools/snap.mjs "${BASE}?${Q}&look=adventurer:${cls}:$((i % 4)):$((i * 3 % 13))" $OUT/class-${cls}-back-${size}.png $size 400000 > /dev/null
  done
  i=$((i + 1))
done
for size in 1440x900 390x844; do
  node tools/snap.mjs "${BASE}?${Q}&look=adventurer:warden:1:4&horse&face" $OUT/horse-adventurer-${size}.png $size 400000 > /dev/null
  node tools/snap.mjs "${BASE}?${Q}&look=student&horse" $OUT/horse-student-back-${size}.png $size 400000 > /dev/null
done
ls $OUT
