#!/usr/bin/env bash
# Verifies the native Blood port in blood/: locked packages, type check, every test, the release build and a smoke run of the binary.
# Needs Blood, Clang and lld, and no Node.
# Usage: scripts/verify-native.sh
set -euo pipefail

# The packages in blood/package.lock come from this release.
BLOOD_VERSION=0.0.19

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() {
	echo "verify-native: $*" >&2
	exit 1
}

command -v blood >/dev/null || die "blood is not on PATH; install v$BLOOD_VERSION from https://github.com/anomalyco/blood/releases"
found="$(blood --version)"
[[ "$found" == "blood $BLOOD_VERSION" || "$found" == "blood $BLOOD_VERSION "* ]] || die "needs blood $BLOOD_VERSION, found: $found"

cd "$ROOT/blood"
# A machine that has not built the port before lacks the locked packages, and the other commands do not fetch them.
blood pkg fetch
blood check
blood test
blood build app --release -o out/bloodborne

# The smoke run gets an empty home, so it neither reads nor writes the profile of whoever runs it.
home="$(mktemp -d)"
trap 'rm -rf "$home"' EXIT
version="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne --version)"
grep -qxF "    version: \"$version\"" app/package.blood || die "the binary reports version '$version', which is not the one in blood/app/package.blood"
help="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne --help)"
[[ "$help" == *"Usage: bloodborne "* ]] || die "bloodborne --help prints no usage"

echo "verify-native: ok (bloodborne $version, $(wc -c <out/bloodborne | tr -d '[:space:]') bytes)"
