#!/usr/bin/env bash
# Verifies the native Blood port in blood/ via the native `verify` package.
# Needs Blood, Clang and lld, and no Node.
# Usage: scripts/verify-native.sh [verify|bench|upstream|help] [options...]
set -euo pipefail

# The packages in blood/package.lock come from this release.
# Release SHA-256s (keep in step with .github/workflows/verify-native.yml and upstream-watch.yml):
#   linux-x86_64: 634709a5df3dcea0b6922ad6d48c426cfe92987f1457c4a13e678ab4915cf1ab
#   linux-arm64:  db755c912a1de54152ba1cb7bebcc0cf7266356416df4f29e650df3bae96a387
#   macos-arm64:  302e8fa1c7cdf15822870f8c4577eb7fd1f4796f06beedba6f545f2ac55007ed
BLOOD_VERSION=0.0.30

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() {
	echo "verify-native: $*" >&2
	exit 1
}

command -v blood >/dev/null || die "blood is not on PATH; install v$BLOOD_VERSION from https://github.com/anomalyco/blood/releases"
found="$(blood --version)"
[[ "$found" == "blood $BLOOD_VERSION" || "$found" == "blood $BLOOD_VERSION "* ]] || die "needs blood $BLOOD_VERSION, found: $found"

cd "$ROOT/blood"
if [[ $# -gt 0 ]]; then
	exec blood run verify -- "$@"
fi
exec blood run verify
