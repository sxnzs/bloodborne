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

# The build has a store of its own, so it can run beside the tests. Its output is held back to keep the two apart.
tmp="$(mktemp -d)"
build=""
cleanup() {
	[[ -z "$build" ]] || kill "$build" 2>/dev/null || true
	rm -rf "$tmp"
}
trap cleanup EXIT
blood --db .blood/store-release build app --release -o out/bloodborne >"$tmp/build.log" 2>&1 &
build=$!
blood test
built=0
wait "$build" || built=$?
build=""
cat "$tmp/build.log"
[[ "$built" == 0 ]] || die "the release build failed"

# The smoke run gets an empty home, so it neither reads nor writes the profile of whoever runs it.
home="$tmp/home"
mkdir "$home"
version="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne --version)"
grep -qxF "    version: \"$version\"" app/package.blood || die "the binary reports version '$version', which is not the one in blood/app/package.blood"
help="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne --help)"
[[ "$help" == *"Usage: bloodborne "* ]] || die "bloodborne --help prints no usage"
doctor="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne doctor)"
[[ "$doctor" == *"[ok] bloodborne $version"* && "$doctor" == *"claude-go:"* ]] || die "bloodborne doctor output looks wrong"
bash_comp="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne completions bash)"
[[ "$bash_comp" == *"complete -F _bloodborne bloodborne"* ]] || die "bloodborne completions bash failed"
zsh_comp="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne completions zsh)"
[[ "$zsh_comp" == *"#compdef bloodborne"* ]] || die "bloodborne completions zsh failed"
fish_comp="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne completions fish)"
[[ "$fish_comp" == *"complete -c bloodborne"* ]] || die "bloodborne completions fish failed"

# Live PTY harness: checks alt-screen, scrollback, resize, search, themes, images, and terminal teardown.
blood build front_harness.main -o "$tmp/front-harness"
"$tmp/front-harness" drive

echo "verify-native: ok (bloodborne $version, $(wc -c <out/bloodborne | tr -d '[:space:]') bytes)"
