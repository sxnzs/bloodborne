#!/usr/bin/env bash
# Runs Bloodborne's repo-specific gates (smoke checks, RPC scaling gate, and live PTY harness)
# against an already-built blood/out/bloodborne. Safe to invoke from any working directory.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BLOOD_VERSION="$(sed -n 's/^[[:space:]]*toolchain:[[:space:]]*"\([^"]*\)".*/\1/p' "$ROOT/blood/workspace.blood" | head -n1)"

die() {
	echo "bloodborne-gates: $*" >&2
	exit 1
}

[[ -n "$BLOOD_VERSION" ]] || die "missing toolchain version in blood/workspace.blood"
command -v blood >/dev/null || die "blood is not on PATH; install v$BLOOD_VERSION from https://github.com/anomalyco/blood/releases"
found="$(blood --version)"
[[ "$found" == "blood $BLOOD_VERSION" || "$found" == "blood $BLOOD_VERSION "* ]] || die "needs blood $BLOOD_VERSION, found: $found"

cd "$ROOT/blood"
exec blood run verify -- bloodborne-gates --ci "$@"
