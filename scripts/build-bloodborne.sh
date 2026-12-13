#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if command -v rustup >/dev/null; then
	rustc=$(rustup which rustc)
	export PATH="${rustc%/*}:$PATH"
fi
cargo build --locked --release --manifest-path compiler/Cargo.toml
bash scripts/build-dream.sh
for pkg in telemetry schema tui codemode mcp; do
	npm -w "packages/$pkg" run build
done
npm -w packages/ai run build:offline
npm -w packages/agent run build
npm -w packages/coding-agent run build:unbundled
