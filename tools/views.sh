#!/bin/bash
# Capture every preset available in each year. Usage: tools/views.sh OUTDIR year1 year2 ...
set -eu
if [ "$#" -lt 2 ]; then echo "Usage: $0 OUTDIR YEAR [YEAR...]" >&2; exit 1; fi
out=$1
shift
mkdir -p "$out"
for year in "$@"; do
  VIEW=all node "$(dirname "$0")/shot.mjs" "$out" "$year"
done
