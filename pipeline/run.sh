#!/usr/bin/env bash
# One command: npm run pipeline  (creates the venv, downloads inputs, builds public/data/*)
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
fi
bash fetch.sh
.venv/bin/python -I osm_extract.py
.venv/bin/python -I build_world.py
node clean-terrain.mjs ../public/data
node build-curb-aprons.mjs ../public/data
node build-tree-sites.mjs ../public/data
