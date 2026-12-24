#!/usr/bin/env bash
# Packages the native Blood port as blood/out/release/bloodborne-<os>-<arch>.tar.gz
# and writes SHA256SUMS beside it.
# Usage: scripts/build-blood-release.sh [--skip-build]
#   --skip-build   Package the existing blood/out/bloodborne instead of building it.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="$ROOT/blood/out/bloodborne"
RELEASE_DIR="$ROOT/blood/out/release"
STAGE_PARENT="$RELEASE_DIR/stage"

die() {
	echo "$*" >&2
	exit 1
}

skip_build=0
for arg in "$@"; do
	case "$arg" in
		--skip-build) skip_build=1 ;;
		*) die "Unknown option: $arg (usage: scripts/build-blood-release.sh [--skip-build])" ;;
	esac
done

if [[ "$skip_build" == 0 ]]; then
	(cd "$ROOT/blood" && blood build app --release -o out/bloodborne)
fi
[[ -x "$BIN" ]] || die "Missing executable: $BIN (run without --skip-build)"

VER="$("$BIN" --version | tr -d '[:space:]')"
[[ "$VER" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-+.][0-9A-Za-z.+-]+)?$ ]] || die "Unexpected version from $BIN: '$VER'"
OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m | tr '[:upper:]' '[:lower:]')"
case "$ARCH" in
	x86_64) ARCH=x64 ;;
	aarch64 | arm64) ARCH=arm64 ;;
esac

NAME="bloodborne-v$VER-$OS-$ARCH"
# The file name has no version, so that a link to the latest release stays the same. The folder inside has it.
ARCHIVE="$RELEASE_DIR/bloodborne-$OS-$ARCH.tar.gz"
trap 'rm -rf "$STAGE_PARENT"' EXIT
rm -rf "$STAGE_PARENT"
mkdir -p "$STAGE_PARENT/$NAME"
install -m 755 "$BIN" "$STAGE_PARENT/$NAME/bloodborne"
install -m 644 "$ROOT/README.md" "$STAGE_PARENT/$NAME/README.md"
install -m 644 "$ROOT/blood/README.md" "$STAGE_PARENT/$NAME/blood-README.md"
install -m 644 "$ROOT/LICENSE" "$STAGE_PARENT/$NAME/LICENSE"

# Keep the builder's user name out of the archive. GNU tar and bsdtar (macOS) spell that differently.
if [[ "$(tar --version)" == *"GNU tar"* ]]; then
	owner=(--owner=0 --group=0 --numeric-owner)
else
	owner=(--uid 0 --gid 0)
fi
# COPYFILE_DISABLE stops macOS tar from adding ._ metadata files.
COPYFILE_DISABLE=1 tar -C "$STAGE_PARENT" "${owner[@]}" -czf "$ARCHIVE" "$NAME"

if command -v sha256sum >/dev/null; then
	sha256=(sha256sum)
else
	sha256=(shasum -a 256)
fi
# Cover the archive of every platform, so archives of this version that were built elsewhere can be added before a rerun.
cd "$RELEASE_DIR"
"${sha256[@]}" bloodborne-[!v]*.tar.gz >SHA256SUMS
"${sha256[@]}" -c SHA256SUMS

read -r digest _ < <("${sha256[@]}" "${ARCHIVE##*/}")
echo "Archive: $ARCHIVE"
echo "Size:    $(wc -c <"$ARCHIVE" | tr -d '[:space:]') bytes"
echo "SHA256:  $digest"
