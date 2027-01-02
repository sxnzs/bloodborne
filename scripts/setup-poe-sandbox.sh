#!/usr/bin/env bash
# Linux CI: bubblewrap with overlay mounts, user namespaces, and a user systemd bus.
# Poe refuses to run a check unless those are present. macOS has none of them.
set -euo pipefail

die() {
	echo "setup-poe-sandbox: $*" >&2
	exit 1
}

[[ "$(uname -s)" == Linux ]] || die "this script is for Linux"

BWRAP_VERSION=0.13.1
BWRAP_SHA256=0e85c8702248b8dd64144f594147553650cdd0e4c951690345faace79c217c4d

need_bwrap=1
if [[ -x /usr/bin/bwrap ]] && /usr/bin/bwrap --help 2>/dev/null | grep -q -- '--tmp-overlay'; then
	# Overlay mounts are refused when bubblewrap is installed setuid.
	if [[ ! -u /usr/bin/bwrap ]]; then
		need_bwrap=0
	fi
fi

if [[ "$need_bwrap" == 1 ]]; then
	sudo apt-get update -qq
	sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq meson ninja-build libcap-dev pkg-config xz-utils
	tmp="$(mktemp -d)"
	trap 'rm -rf "$tmp"' EXIT
	archive="$tmp/bubblewrap-${BWRAP_VERSION}.tar.xz"
	curl -fsSL --retry 3 -o "$archive" \
		"https://github.com/containers/bubblewrap/releases/download/v${BWRAP_VERSION}/bubblewrap-${BWRAP_VERSION}.tar.xz"
	echo "$BWRAP_SHA256  $archive" | sha256sum -c -
	tar -xf "$archive" -C "$tmp"
	meson setup "$tmp/build" "$tmp/bubblewrap-${BWRAP_VERSION}" --prefix=/usr -Dman=disabled -Dtests=false
	ninja -C "$tmp/build"
	sudo install -m 755 "$tmp/build/bwrap" /usr/bin/bwrap
	trap - EXIT
	rm -rf "$tmp"
fi

[[ -x /usr/bin/bwrap ]] || die "/usr/bin/bwrap is missing"
/usr/bin/bwrap --help | grep -q -- '--tmp-overlay' || die "bubblewrap is older than 0.11 and cannot mount the throwaway overlay"
[[ ! -u /usr/bin/bwrap ]] || die "setuid bubblewrap cannot mount the throwaway overlay"

if [[ -f /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]]; then
	sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
fi

# systemd-run --user needs a user manager and its bus.
[[ -d /run/systemd/system ]] || die "systemd is not running"
sudo loginctl enable-linger "$(id -un)"
uid="$(id -u)"
runtime="/run/user/$uid"
for _ in $(seq 1 50); do
	[[ -S "$runtime/bus" ]] && break
	sleep 0.1
done
[[ -d "$runtime" ]] || die "user runtime directory $runtime did not appear"
[[ -S "$runtime/bus" ]] || die "user D-Bus socket $runtime/bus did not appear"
export XDG_RUNTIME_DIR="$runtime"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$runtime/bus"

/usr/bin/systemd-run --user --scope --quiet --collect -- /usr/bin/true \
	|| die "systemd-run --user cannot start a scope"

# Same binds Poe uses, including the overlay and the amd64 loader path.
probe="$(mktemp -d /tmp/poe-sandbox-probe.XXXXXX)"
chmod 700 "$probe"
/usr/bin/bwrap --die-with-parent --new-session --unshare-all --unshare-user --disable-userns --cap-drop ALL \
	--ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/bin /sbin --symlink usr/lib /lib --ro-bind-try /lib64 /lib64 \
	--proc /proc --dev /dev --tmpfs /tmp --dir /etc --ro-bind /etc/ld.so.cache /etc/ld.so.cache \
	--overlay-src "$probe" --tmp-overlay /work \
	--chdir /work -- /usr/bin/true \
	|| die "bubblewrap cannot start Poe's overlay sandbox"
rm -rf "$probe"

if [[ -n "${GITHUB_ENV:-}" ]]; then
	echo "XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR" >> "$GITHUB_ENV"
	if [[ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ]]; then
		echo "DBUS_SESSION_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS" >> "$GITHUB_ENV"
	fi
fi

echo "setup-poe-sandbox: ok ($(/usr/bin/bwrap --version))"
