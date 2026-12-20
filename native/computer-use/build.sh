#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
build="$root/.build"
mkdir -p "$build"

swift build --package-path "$root" -c release

fixture="$build/Fixture.app"
rm -rf "$fixture"
mkdir -p "$fixture/Contents/MacOS"
swiftc "$root/Fixtures/FixtureApp.swift" \
  -o "$fixture/Contents/MacOS/ComputerUseFixture" \
  -framework AppKit
cat > "$fixture/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>ComputerUseFixture</string>
  <key>CFBundleIdentifier</key><string>com.t3tools.computer-use-fixture</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Computer Use Fixture</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - "$fixture" >/dev/null 2>&1 || true
printf 'helper: %s\nfixture: %s\n' "$build/release/t3-computer-use" "$fixture"
