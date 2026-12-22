#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if command -v rustup >/dev/null; then
	rustc=$(rustup which rustc)
	export PATH="${rustc%/*}:$PATH"
fi
export BLOODBORNE_BLOODC="$PWD/compiler/target/release/bloodc"
export BLOODBORNE_BREAD="$PWD/.artifacts/dream/bread"
export BLOODBORNE_BWRITE="$PWD/.artifacts/dream/bwrite"
export BLOODBORNE_SPLICE="$PWD/.artifacts/dream/splice"
compiler/scripts/verify
npm run check
node --test scripts/agent-metrics.test.mjs
BLOODBORNE=1 node node_modules/vitest/dist/cli.js --run --root packages/coding-agent test/suite/blood-cli.test.ts test/suite/precision-edit.test.ts
BLOODBORNE_BREAD="$PWD/.artifacts/dream/no-such-reader" \
	node --import ./scripts/bloodborne-loop.mjs --import ./scripts/bloodborne-reader.mjs scripts/verify-blood.mjs
node --import ./scripts/bloodborne-loop.mjs scripts/verify-scout.mjs
node --permission --disallow-code-generation-from-strings \
	--allow-fs-read=./scripts --allow-fs-read=./packages --allow-fs-read=./node_modules \
	--allow-fs-read=./package.json --allow-fs-read=./.artifacts/dream/turn.table \
	--allow-fs-read=./.artifacts/dream/agent.table scripts/verify-agent-loop.mjs
node scripts/verify-dream-graph.mjs
python3 scripts/verify-native-dream.py
node scripts/verify-splice.mjs
node scripts/verify-bread.mjs
node --import ./scripts/bloodborne-reader.mjs scripts/verify-bread.mjs
node scripts/verify-bwrite.mjs
node --permission --disallow-code-generation-from-strings \
	--allow-fs-read=./scripts --allow-fs-read=./packages --allow-fs-read=./node_modules \
	--allow-fs-read=./package.json --allow-fs-read=./.artifacts/dream/turn.table scripts/verify-turn-table.mjs
node scripts/verify-turn.mjs
node scripts/verify-dream.mjs
node scripts/verify-hunt.mjs
