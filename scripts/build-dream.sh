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
# Build the checked Blood code separately from the small Node-API adapter.
stage=$(mktemp -d "$out/.bread-XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
flags=(--edition=2024 -Dwarnings -C overflow-checks=yes -C opt-level=3 -C codegen-units=1)
"$compiler" emit-lib "$root/packages/agent/blood/bread.blood" > "$stage/bread.rs"
rustc "${flags[@]}" -Funsafe-code --crate-type=rlib "$stage/bread.rs" -o "$stage/libbread.rlib"
if [[ $(uname -s) == Darwin ]]; then
	flags+=(-C link-arg=-Wl,-undefined,dynamic_lookup)
fi
rustc "${flags[@]}" -C strip=symbols --crate-type=cdylib --extern "bread=$stage/libbread.rlib" \
	"$root/scripts/dream/bread-node.rs" -o "$stage/bread.node"
mv -f "$stage/bread.node" "$out/bread.node"
node "$root/scripts/build-turn-table.mjs" >&2
printf '%s\n' "$out"
