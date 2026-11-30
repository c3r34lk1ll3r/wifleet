#!/usr/bin/env bash
#
# Build the Karma-patched hostapd from the pinned submodule and (optionally)
# install it. For authorized security testing only.
#
# Usage:
#   ./scripts/build-hostapd.sh            # build into third_party/hostapd-karma/hostapd/hostapd
#   ./scripts/build-hostapd.sh --install  # build, then `sudo cp` to /usr/local/bin/hostapd
#
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sub="$repo_root/third_party/hostapd-karma"
build_dir="$sub/hostapd"
install=0
[ "${1:-}" = "--install" ] && install=1

# 1. Make sure the submodule is checked out.
if [ ! -f "$build_dir/Makefile" ]; then
  echo ">> Submodule not initialized; fetching it..."
  git -C "$repo_root" submodule update --init third_party/hostapd-karma
fi

# 2. Basic toolchain check (fail early with a clear message).
missing=()
command -v make >/dev/null 2>&1 || missing+=("make")
command -v cc >/dev/null 2>&1 || command -v gcc >/dev/null 2>&1 || missing+=("cc/gcc")
command -v pkg-config >/dev/null 2>&1 || missing+=("pkg-config")
if [ "${#missing[@]}" -gt 0 ]; then
  echo "!! Missing build tools: ${missing[*]}" >&2
  echo "   On Debian/Ubuntu/Kali: sudo apt install -y build-essential pkg-config libnl-3-dev libnl-genl-3-dev libssl-dev" >&2
  exit 1
fi

# 3. Create a .config that enables CONFIG_KARMA (idempotent).
cd "$build_dir"
if [ ! -f .config ]; then
  echo ">> Creating hostapd/.config from defconfig"
  cp defconfig .config
fi
if grep -qE '^\s*#?\s*CONFIG_KARMA=y' .config; then
  # Ensure it is enabled (uncommented).
  sed -i 's/^\s*#\s*CONFIG_KARMA=y/CONFIG_KARMA=y/' .config
else
  echo "CONFIG_KARMA=y" >> .config
fi
echo ">> CONFIG_KARMA is: $(grep -E '^CONFIG_KARMA=y' .config || echo 'NOT SET (error)')"

# 4. Build.
echo ">> Building hostapd (this can take a minute)..."
make -j"$(nproc 2>/dev/null || echo 2)"

bin="$build_dir/hostapd"
echo ">> Built: $bin"
"$bin" -v 2>&1 | head -1 || true

# 5. Optional install.
if [ "$install" -eq 1 ]; then
  echo ">> Installing to /usr/local/bin/hostapd (needs sudo)"
  sudo cp "$bin" /usr/local/bin/hostapd
  echo ">> Installed. Verify karma support: hostapd -v  (and test a karma_* config)"
else
  echo ">> Not installed. Re-run with --install, or copy it onto PATH:"
  echo "     sudo cp '$bin' /usr/local/bin/hostapd"
fi
