#!/usr/bin/env bash
# Local installer, not the release pipeline. Run from the checkout with make installer.
set -euo pipefail
cd "$(dirname "$0")/.."

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) arch=arm64; lipo_arch=arm64 ;;
  Darwin-x86_64) arch=x64; lipo_arch=x86_64 ;;
  *) echo "Run make installer on a Mac with native Node and Xcode Command Line Tools." >&2; exit 2 ;;
esac
for program in node pnpm swift codesign lipo hdiutil; do
  command -v "$program" >/dev/null || { echo "Missing build prerequisite: $program" >&2; exit 2; }
done
test "$(node -p process.arch)" = "$arch" || { echo "Use native Node for this Mac, not Rosetta." >&2; exit 2; }
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=4096}"

# Local Swift can reject the pinned Pointer manifest. Use the same audited helper
# as the manual 0.1.212 build only when all Pointer source matches the known tree.
build_pointer() (
  if swift package --package-path native/pointer dump-package >/dev/null; then
    pnpm build:pointer
    exit
  fi
  local known_tree=d28a7afbc12035d50aae9a2c70ae3424213560dd
  if [ "$(git rev-parse HEAD:native/pointer)" != "$known_tree" ] ||
     ! git diff --quiet HEAD -- native/pointer ||
     [ -n "$(git ls-files --others --exclude-standard -- native/pointer)" ]; then
    echo "Pointer source differs from the pinned helper. Select an Xcode toolchain that can build it." >&2
    exit 1
  fi
  echo "Swift cannot read the unchanged Pointer manifest; using its verified v0.1.211 helper."
  local digest=a17871e6fdb7a3256193407950717d9441742cfaffa60d939558155332a4b2b1
  local cache=release/.installer-cache/OpenMausBot-0.1.211-arm64.dmg
  local dmg="${POINTER_HELPER_DMG:-$cache}"
  local scratch
  scratch="$(mktemp -d "${TMPDIR:-/tmp}/omb-pointer.XXXXXX")"
  trap 'hdiutil detach "$scratch/mount" >/dev/null 2>&1 || true; rm -rf -- "$scratch"' EXIT
  if [ ! -f "$dmg" ] && [ "$dmg" = "$cache" ]; then
    mkdir -p "$(dirname "$cache")"
    curl --proto '=https' --proto-redir '=https' -fsSL --max-time 600 \
      'https://github.com/milind-soni/openmausbot-releases/releases/download/v0.1.211/OpenMausBot-0.1.211-arm64.dmg' \
      -o "$scratch/pinned.dmg"
    printf '%s  %s\n' "$digest" "$scratch/pinned.dmg" | shasum -a 256 -c
    mv "$scratch/pinned.dmg" "$cache"
  fi
  printf '%s  %s\n' "$digest" "$dmg" | shasum -a 256 -c
  mkdir "$scratch/mount"
  hdiutil attach -readonly -nobrowse -mountpoint "$scratch/mount" "$dmg" >/dev/null
  local app="$scratch/mount/OpenMausBot.app"
  local name="OpenMausBot Pointer.app"
  codesign --verify --deep --strict "$app"
  spctl --assess --type execute "$app"
  lipo -verify_arch "$lipo_arch" "$app/Contents/Resources/$name/Contents/MacOS/pointer-helper"
  ditto "$app/Contents/Resources/$name" "electron/resources/$name"
  codesign --verify --deep --strict "electron/resources/$name"
)

pnpm install --frozen-lockfile
build_pointer
pnpm package:prepare
pnpm build:speech
pnpm build:cua
# Ad-hoc local builds have no Apple Team/App Group for the optional widget.
pnpm exec electron-builder --config electron-builder.local.yml --mac dmg "--$arch" --publish never

version="$(node -p "require('./package.json').version")"
out=release/local-mac
app="$out/mac-$arch/OpenMausBot.app"
# electron-builder names the Intel unpacked output "mac".
if [ "$arch" = x64 ]; then app="$out/mac/OpenMausBot.app"; fi
dmg="$out/OpenMausBot-$version-$arch-local.dmg"
codesign --verify --deep --strict "$app"
test ! -e "$app/Contents/Resources/app-update.yml" || { echo "Unexpected auto-update feed in local app" >&2; exit 1; }
hdiutil verify "$dmg"
printf '\nInstaller ready: %s/%s\n' "$PWD" "$dmg"
