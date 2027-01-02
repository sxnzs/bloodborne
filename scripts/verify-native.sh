#!/usr/bin/env bash
# Verifies the native Blood port in blood/: locked packages, type check, every test, the release build and a smoke run of the binary.
# Needs Blood, Clang and lld, and no Node.
# Usage: scripts/verify-native.sh
set -euo pipefail

# The packages in blood/package.lock come from this release.
BLOOD_VERSION=0.0.24

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() {
	echo "verify-native: $*" >&2
	exit 1
}

command -v blood >/dev/null || die "blood is not on PATH; install v$BLOOD_VERSION from https://github.com/anomalyco/blood/releases"
found="$(blood --version)"
[[ "$found" == "blood $BLOOD_VERSION" || "$found" == "blood $BLOOD_VERSION "* ]] || die "needs blood $BLOOD_VERSION, found: $found"

cd "$ROOT/blood"
if [[ -z "${BLOOD_JOBS:-}" ]]; then
	if [[ -r /proc/meminfo ]]; then
		mem_kb="$(awk '/^MemTotal:/ { print $2; exit }' /proc/meminfo)"
		if [[ -n "$mem_kb" && "$mem_kb" -le 16777216 ]]; then
			export BLOOD_JOBS=4
		fi
	elif command -v sysctl >/dev/null 2>&1; then
		mem_bytes="$(sysctl -n hw.memsize 2>/dev/null || true)"
		if [[ -n "$mem_bytes" && "$mem_bytes" -le 17179869184 ]]; then
			export BLOOD_JOBS=4
		fi
	fi
fi
# A machine that has not built the port before lacks the locked packages, and the other commands do not fetch them.
blood pkg fetch
blood check
if blood map --sig --in vm '*' | grep -q 'needs {'; then
	die "vm must stay capability-free (found a needs clause)"
fi
if grep -rnE 'std\.(sys|os)\.' vm/ --exclude='*_tests.blood'; then
	die "vm must not reference std.sys or std.os"
fi

# Default to sequential test then release build to keep peak compiler RSS down and reuse .blood store.
# Set VERIFY_PARALLEL=1 on larger machines to overlap them with a separate .blood/store-release.
tmp="$(mktemp -d)"
build=""
cleanup() {
	[[ -z "$build" ]] || kill "$build" 2>/dev/null || true
	rm -rf "$tmp"
}
trap cleanup EXIT
if [[ "${VERIFY_PARALLEL:-0}" == "1" ]]; then
	blood --db .blood/store-release build app --release -o out/bloodborne >"$tmp/build.log" 2>&1 &
	build=$!
	blood test
	built=0
	wait "$build" || built=$?
	build=""
	cat "$tmp/build.log"
	[[ "$built" == 0 ]] || die "the release build failed"
else
	blood test
	blood build app --release -o out/bloodborne
fi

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

# Poe runs without a model: the offline walkthrough, then one reminder through a real state folder.
demo="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne poe demo)"
[[ "$demo" == *"restarted at verify"* ]] || die "bloodborne poe demo failed"
env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne poe remind add smoke --due 1 --state-dir "$tmp/poe" >/dev/null
today="$(env -i HOME="$home" PATH=/usr/bin:/bin ./out/bloodborne poe run --once --state-dir "$tmp/poe")"
[[ "$today" == *"reminder:smoke"* && "$today" == *"model calls: 0"* ]] || die "bloodborne poe run --once failed"

# What a session costs must not grow faster than the session. Sizes are compared with each other, so the speed of the
# machine does not matter.
write_session() { # path, turns
	awk -v turns="$2" -v cwd="$tmp" 'BEGIN {
		words = "The hunter reads the file and finds two faults in the way it keeps the light. "
		for (i = 0; i < 4; i++) words = words words
		time = "\"timestamp\":\"2026-01-01T00:00:00.000Z\""
		printf "{\"type\":\"session\",\"version\":3,\"id\":\"scaling\",%s,\"cwd\":\"%s\"}\n", time, cwd
		parent = "null"
		for (i = 1; i <= turns; i++) {
			printf "{\"type\":\"message\",\"id\":\"u%d\",\"parentId\":%s,%s,\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"%s\"}],\"timestamp\":1}}\n", i, parent, time, words
			printf "{\"type\":\"message\",\"id\":\"a%d\",\"parentId\":\"u%d\",%s,\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"%s\"}],\"api\":\"x\",\"provider\":\"p\",\"model\":\"m\",\"usage\":{\"input\":%d,\"output\":5,\"cacheRead\":0,\"cacheWrite\":0,\"totalTokens\":%d,\"cost\":{\"input\":0,\"output\":0,\"cacheRead\":0,\"cacheWrite\":0,\"total\":0}},\"stopReason\":\"stop\",\"timestamp\":1}}\n", i, i, time, words, i, i + 5
			parent = "\"a" i "\""
		}
	}' >"$1"
}
# Opens a session in RPC mode and runs 200 engine jobs. Sets `peak` to the most memory it took to open, in KB, and `took` to
# the milliseconds from the open session to the exit.
measure_session() { # path
	local line pid start out in
	coproc RPC { exec env -i HOME="$home" PATH=/usr/bin:/bin ANTHROPIC_API_KEY=x ./out/bloodborne --mode rpc --session "$1"; }
	pid=$RPC_PID out=${RPC[0]} in=${RPC[1]}
	echo '{"type":"get_state","id":"open"}' >&"$in"
	while IFS= read -r line <&"$out" && [[ "$line" != *'"id":"open"'* ]]; do :; done
	peak="$(awk '/^VmHWM/ { print $2 }' "/proc/$pid/status")"
	start="${EPOCHREALTIME/[.,]/}"
	for ((i = 0; i < 200; i++)); do echo '{"type":"set_auto_compaction","enabled":true}'; done >&"$in"
	exec {in}>&-
	cat <&"$out" >/dev/null
	wait "$pid" || die "bloodborne failed on a session of $(wc -c <"$1") bytes"
	took=$(((${EPOCHREALTIME/[.,]/} - start) / 1000))
}
if [[ -r /proc/self/status ]]; then
	write_session "$tmp/small.jsonl" 400
	write_session "$tmp/large.jsonl" 4000
	measure_session "$tmp/small.jsonl"
	small_peak=$peak small_took=$took
	measure_session "$tmp/large.jsonl"
	added=$((($(wc -c <"$tmp/large.jsonl") - $(wc -c <"$tmp/small.jsonl")) / 1024))
	echo "verify-native: $added KB more session took $((peak - small_peak)) KB more memory; 200 jobs took $small_took ms and $took ms"
	((peak - small_peak <= 4 * added + 40000)) || die "opening a session takes more than 4 times its size and 40 MB in memory"
	((took <= 3 * small_took + 100)) || die "an engine job gets slower as the session grows"
fi

# Live PTY harness: checks alt-screen, scrollback, resize, search, themes, images, and terminal teardown.
blood build front_harness.main -o "$tmp/front-harness"
"$tmp/front-harness" drive

echo "verify-native: ok (bloodborne $version, $(wc -c <out/bloodborne | tr -d '[:space:]') bytes)"
