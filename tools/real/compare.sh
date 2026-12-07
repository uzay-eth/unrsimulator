#!/usr/bin/env bash
# Compare captures made with stills.mjs; no third-party images enter the sheets.
set -euo pipefail
if [[ $# != 3 ]]; then
  echo "Usage: $0 CLASSIC_SHOTS REAL_SHOTS OUTPUT_DIR" >&2
  exit 2
fi
mkdir -p "$3"
for size in 1440x900 390x844; do
  width=640
  [[ $size == 390x844 ]] && width=260
  inputs=()
  graph=""
  i=0
  for view in quad stadium lake avatar; do
    for skin in classic real; do
      dir=$1
      [[ $skin == real ]] && dir=$2
      inputs+=(-i "$dir/$view-$size.jpg")
      graph+="[$i:v]scale=$width:-2,pad=iw:ih+32:0:32,drawtext=text='$view  /  $skin':fontsize=19:fontcolor=white:x=8:y=4[v$i];"
      i=$((i+1))
    done
  done
  graph+='[v0][v1][v2][v3][v4][v5][v6][v7]xstack=inputs=8:layout=0_0|w0_0|0_h0|w0_h0|0_h0+h2|w0_h0+h2|0_h0+h2+h4|w0_h0+h2+h4'
  ffmpeg -loglevel error -y "${inputs[@]}" -filter_complex_threads 1 -filter_complex "$graph" -frames:v 1 -q:v 4 "$3/compare-$size.jpg"
done
