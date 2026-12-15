#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
compiler="${DREAM_BLOODC:-$root/compiler/target/release/bloodc}"
[[ "$compiler" = /* && -x "$compiler" ]] || {
	echo "Expected an absolute, executable DREAM_BLOODC" >&2; exit 1
}
out="$root/.artifacts/dream"
mkdir -p "$out"
for program in lower schedule splice bread bwrite; do
	"$compiler" build "$root/packages/agent/blood/$program.blood" -o "$out/$program"
done
node "$root/scripts/build-turn-table.mjs" >&2
printf '%s\n' "$out"
