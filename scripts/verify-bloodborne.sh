#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if command -v rustup >/dev/null; then
	rustc=$(rustup which rustc)
	export PATH="${rustc%/*}:$PATH"
fi
export BLOODBORNE_BLOODC="$PWD/compiler/target/release/bloodc"
compiler/scripts/verify
npm run check
node scripts/verify-blood.mjs
node scripts/verify-dream-graph.mjs
python3 scripts/verify-native-dream.py
node scripts/verify-splice.mjs
node scripts/verify-turn.mjs
node scripts/verify-dream.mjs
node scripts/verify-hunt.mjs
