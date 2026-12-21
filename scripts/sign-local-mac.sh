#!/usr/bin/env bash
# Signs the packaged macOS app with a local self-signed certificate and
# regenerates the electron-updater manifest (latest-mac.yml), so in-app updates
# can install without an Apple Developer ID. macOS Squirrel validates an update
# against the installed app's designated requirement: with a self-signed cert
# that requirement is the certificate hash, which stays the same across builds.
# Every released build must be signed with the same certificate, or the
# installed app rejects the update. Back up ~/.praxis-signing.
#
# Usage: scripts/sign-local-mac.sh [release-dir]
# Run after: T3CODE_DESKTOP_UPDATE_REPOSITORY=<owner>/<repo> vp run dist:desktop:dmg:arm64
set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
release_dir=${1:-"$repo_root/release"}
signing_dir=${PRAXIS_SIGNING_DIR:-"$HOME/.praxis-signing"}
identity="Praxis Local Signing"
app_name="Praxis (Beta).app"

version=$(node -p "require('$repo_root/apps/desktop/package.json').version")
zip_name="Praxis-$version-arm64.zip"
dmg_name="Praxis-$version-arm64.dmg"

if [ ! -f "$release_dir/$zip_name" ]; then
  echo "Missing $release_dir/$zip_name. Run the desktop build first." >&2
  exit 1
fi

# 1. One local certificate, reused for every build.
mkdir -p "$signing_dir"
chmod 700 "$signing_dir"
if [ ! -f "$signing_dir/praxis-local.p12" ]; then
  echo "Creating a local code-signing certificate in $signing_dir"
  openssl req -x509 -newkey rsa:2048 -keyout "$signing_dir/praxis-local.key" \
    -out "$signing_dir/praxis-local.crt" -days 3650 -nodes \
    -subj "/CN=$identity/O=Praxis Local" \
    -addext "extendedKeyUsage=codeSigning" -addext "keyUsage=digitalSignature" 2>/dev/null
  printf 'praxis-local' > "$signing_dir/p12-password"
  # macOS cannot import OpenSSL 4's default PKCS#12 encryption; -legacy works.
  openssl pkcs12 -export -legacy -inkey "$signing_dir/praxis-local.key" \
    -in "$signing_dir/praxis-local.crt" -out "$signing_dir/praxis-local.p12" \
    -passout "file:$signing_dir/p12-password" 2>/dev/null
  chmod 600 "$signing_dir"/praxis-local.* "$signing_dir/p12-password"
fi

work_dir=$(mktemp -d "${TMPDIR:-/tmp}/praxis-sign.XXXXXX")
keychain="$work_dir/sign.keychain-db"
keychain_password=$(cat "$signing_dir/p12-password")
cleanup() {
  security delete-keychain "$keychain" 2>/dev/null || true
  rm -rf "$work_dir"
}
trap cleanup EXIT

# 2. A throwaway keychain holds the identity while codesign runs.
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$signing_dir/praxis-local.p12" -k "$keychain" -P "$keychain_password" \
  -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" \
  "$keychain" >/dev/null

# 3. Sign the app from the ZIP the build produced, then repackage it.
ditto -x -k "$release_dir/$zip_name" "$work_dir/"
codesign --force --deep --keychain "$keychain" -s "$identity" "$work_dir/$app_name"
codesign --verify --deep --strict "$work_dir/$app_name"

rm -f "$release_dir/$zip_name" "$release_dir/$dmg_name" "$release_dir/latest-mac.yml"
(cd "$work_dir" && ditto -c -k --sequesterRsrc --keepParent "$app_name" "$release_dir/$zip_name")

mkdir "$work_dir/dmg"
ditto "$work_dir/$app_name" "$work_dir/dmg/$app_name"
ln -s /Applications "$work_dir/dmg/Applications"
hdiutil create -volname "Praxis $version Installer" -srcfolder "$work_dir/dmg" \
  -ov -format UDZO "$release_dir/$dmg_name" >/dev/null

# 4. Rewrite the manifest to match the new artifacts.
node -e '
  const crypto = require("crypto"), fs = require("fs"), path = require("path");
  const [dir, version, zip, dmg] = process.argv.slice(1);
  const sha = (f) => crypto.createHash("sha512").update(fs.readFileSync(f)).digest("base64");
  const file = (name) => ({ name, sha: sha(path.join(dir, name)), size: fs.statSync(path.join(dir, name)).size });
  const z = file(zip), d = file(dmg);
  const yml = [
    "version: " + version, "files:",
    "  - url: " + z.name, "    sha512: " + z.sha, "    size: " + z.size,
    "  - url: " + d.name, "    sha512: " + d.sha, "    size: " + d.size,
    "path: " + z.name, "sha512: " + z.sha, "releaseDate: " + JSON.stringify(new Date().toISOString()),
  ].join("\n") + "\n";
  fs.writeFileSync(path.join(dir, "latest-mac.yml"), yml);
' "$release_dir" "$version" "$zip_name" "$dmg_name"

echo "Signed $app_name with '$identity'."
echo "Artifacts in $release_dir:"
echo "  $zip_name"
echo "  $dmg_name"
echo "  latest-mac.yml"
echo "Upload them with: gh release upload v$version --repo <owner>/<repo> --clobber $zip_name $dmg_name latest-mac.yml"
