#!/usr/bin/env bash
# Verifies the native Blood port in blood/ via the native `verify` package.
# Usage: scripts/verify-native.sh [verify|bench|upstream|smoke-archive|help] [options...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BLOOD_VERSION="$(sed -n 's/^[[:space:]]*toolchain:[[:space:]]*"\([^"]*\)".*/\1/p' "$ROOT/blood/workspace.blood" | head -n1)"

die() {
	echo "verify-native: $*" >&2
	exit 1
}

[[ -n "$BLOOD_VERSION" ]] || die "missing toolchain version in blood/workspace.blood"
command -v blood >/dev/null || die "blood is not on PATH; install v$BLOOD_VERSION from https://github.com/anomalyco/blood/releases"
found="$(blood --version)"
[[ "$found" == "blood $BLOOD_VERSION" || "$found" == "blood $BLOOD_VERSION "* ]] || die "needs blood $BLOOD_VERSION, found: $found"

cd "$ROOT/blood"
if [[ $# -gt 0 ]]; then
	exec blood run verify -- "$@"
fi
exec blood run verify
