#!/usr/bin/env bash
# The CPU-preview set of the player character (soft-render.mjs: no GPU, no browser, not the game's shader):
#   src/real/people/tools/soft-set.sh <outDir> [personId=m04]      run from the repository root
# Stills: idle from behind-side and from the front, face and hat, head from the side, feet, sit; strips of 8 frames
# 100 ms apart: the walk key (3.6 m/s), the run key (7.2 m/s), a stop, a turn on the spot.
set -euo pipefail
OUT="$1"; ID="${2:-m04}"; R="node src/real/people/tools/soft-render.mjs"; mkdir -p "$OUT"; T="$(mktemp -d)"
for v in behind front face head-side feet; do $R "$T/$v.png" --id "$ID" --scene idle --view $v >/dev/null; done
$R "$T/sit.png" --id "$ID" --scene sit --view front >/dev/null
ffmpeg -loglevel error -y -i "$T/behind.png" -i "$T/front.png" -i "$T/sit.png" -filter_complex hstack=inputs=3 -q:v 3 "$OUT/cpu-$ID-idle-behind-front-sit.jpg"
ffmpeg -loglevel error -y -i "$T/face.png" -i "$T/head-side.png" -i "$T/feet.png" -filter_complex hstack=inputs=3 -q:v 3 "$OUT/cpu-$ID-face-hat-feet.jpg"
for s in walk run stop turn; do
  $R "$T/$s.png" --id "$ID" --scene $s --view side --strip 8 --step 0.1 --size 300x440 >/dev/null
  ffmpeg -loglevel error -y -i "$T/$s.png" -q:v 3 "$OUT/cpu-$ID-$s-strip.jpg"
done
rm -rf "$T"; ls "$OUT" | grep "cpu-$ID" | tr '\n' ' '; echo
