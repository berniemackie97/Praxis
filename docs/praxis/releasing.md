# Releasing Praxis

Releases are published to this repository's GitHub Releases. The app updaters read them from there.

## macOS and the update feed

```sh
# 1. Bump the version in every releasable package.
node scripts/update-release-package-versions.ts <version>

# 2. Build the macOS app with the update feed baked in.
T3CODE_DESKTOP_UPDATE_REPOSITORY=berniemackie97/Praxis vp run dist:desktop:dmg:arm64

# 3. Re-sign with the local certificate and regenerate latest-mac.yml.
scripts/sign-local-mac.sh

# 4. Rebuild the blockmaps, because signing replaced the ZIP and DMG they describe.
node -e 'const {buildBlockMap}=require(process.argv[1]);(async()=>{for(const f of process.argv.slice(2))await buildBlockMap(f,"gzip",f+".blockmap")})()' \
  "$(ls -d "$PWD"/node_modules/.pnpm/app-builder-lib*/node_modules/app-builder-lib/out/targets/blockmap/blockmap.js | head -1)" \
  "$PWD"/release/Praxis-<version>-arm64.zip "$PWD"/release/Praxis-<version>-arm64.dmg

# 5. Publish.
gh release create v<version> --repo berniemackie97/Praxis \
  release/Praxis-<version>-arm64.{dmg,zip}{,.blockmap} release/latest-mac.yml
```

The updater follows the **stable** channel. The release must be a normal GitHub release, not a
prerelease, with a higher version than the installed app. Nightly versions
(`<version>-nightly.<date>.<build>`) would need the `update-feed`/`nightly.json` pointer release that
the upstream release workflow maintains. This fork does not run that workflow.

### Signing certificate

The app is signed with a local self-signed certificate in `~/.praxis-signing`. Back it up. macOS
installs an update only when the installed app and the update are signed with the same certificate. If
it is lost, updates still download but stop installing, and everyone has to reinstall from the DMG
once. A build that skips `scripts/sign-local-mac.sh` is ad-hoc signed and cannot install its own
updates.

### Before publishing

Turn voice mode on once in `vp run dev:desktop` and leave it on for a minute. That runs the real
microphone helper. Tests replace it, so they pass even when it crashes at once, as in 0.1.26. Crash reports are in `~/Library/Logs/DiagnosticReports/t3-apple-speech-*.ips`.

## Android

```sh
cd apps/mobile
APP_VARIANT=production T3CODE_MOBILE_UPDATES_ENABLED=0 ./node_modules/.bin/expo prebuild --clean --platform android --no-install
cd android && ORG_GRADLE_PROJECT_reactNativeArchitectures=arm64-v8a \
  ./gradlew assembleRelease -x lintVitalAnalyzeRelease -x lintVitalRelease
# app/build/outputs/apk/release/app-release.apk
```

The APK keeps upstream's `com.t3tools.t3code` package name and is signed with the local Android debug
keystore. It cannot install over the Google Play build and only updates over itself.

The Nitro client is a separate app, `com.t3tools.nitrotrial`. Raise the version code by one each release:

```sh
vp run --filter @t3tools/mobile-nitro prepare:native
cd apps/mobile-nitro/android && ./gradlew :app:assembleRelease \
  -PnitroUIAbis=arm64-v8a -PnitroVersionCode=<code> -PnitroVersionName=<version>
```

## Marketing site

The site is a static Astro build, attached to the release as `Praxis-<version>-site.tar.gz`:

```sh
vp run --filter @t3tools/marketing build   # output: apps/marketing/dist
npx vercel --prod                          # after `vercel login`, or with VERCEL_TOKEN set
```

`apps/marketing/vercel.ts` holds the Vercel project configuration, so a Vercel deploy needs only
credentials. Any static host works with the `dist` folder.
