# Praxis

Praxis is an agent workspace: a local-first control plane for coding agents with a persistent
memory system, a workforce of configurable agents, and workflow automation. It is built on a fork
of [T3 Code](https://github.com/pingdotgg/t3code).

> **Unofficial fork.** Praxis is not affiliated with, endorsed by, or supported by T3 Tools, Inc.
> "T3 Code", its wordmark, logos and app icons are trademarks of T3 Tools, Inc. The upstream source
> is MIT-licensed; this fork keeps that license and its copyright notices. See
> [TRADEMARK.md](./TRADEMARK.md) and [LICENSE](./LICENSE).

## Architecture

The product is named **Praxis**; its internal pillars are:

- **Techne** - the UI: web, desktop and mobile clients.
- **Logos** - memory, knowledge, the "second brain", and self-learning.
- **Argos** - workforce and orchestration: agent identity and personalities, bots creating bots,
  delegation, and workflow automation.

Shared infrastructure - provider adapters, Git and worktrees, terminals, checkpoints,
authentication and transport - sits outside the pillars. The architecture and repository map live
in [docs/praxis/architecture.md](./docs/praxis/architecture.md); the upstream sync strategy is in
[docs/praxis/upstream-sync.md](./docs/praxis/upstream-sync.md).

## Install

### macOS desktop app

Download the latest `Praxis-<version>-arm64.dmg` from
[Releases](https://github.com/berniemackie97/Praxis/releases) and drag `Praxis (Beta).app` into
Applications (or any app folder you use).

The app is signed with a **local self-signed certificate**, not an Apple Developer ID, because this
fork has no Apple Developer account. Consequences:

- Gatekeeper may refuse the first launch. Right-click the app and choose **Open** once, or run
  `xattr -dr com.apple.quarantine "/Applications/Praxis (Beta).app"`.
- The in-app updater checks this repository's releases and downloads updates by itself. On macOS it
  only _installs_ an update when the installed app and the update are signed with the **same local
  certificate**. The certificate lives in `~/.praxis-signing` - back it up. If it is lost, updates
  keep downloading but stop installing, and you reinstall from the DMG once.
- A build made from source without signing (`scripts/sign-local-mac.sh`) is ad-hoc signed and
  cannot install its own updates.

### Android

Download `Praxis-<version>-arm64.apk` from [Releases](https://github.com/berniemackie97/Praxis/releases)
and open it on the device (allow installing unknown apps), or
`adb install Praxis-<version>-arm64.apk`.

The APK keeps upstream's `com.t3tools.t3code` package name and is signed with the local Android
debug keystore: uninstall the Play Store build first if it is installed, and the APK only updates
over itself.

```sh
cd apps/mobile
APP_VARIANT=production T3CODE_MOBILE_UPDATES_ENABLED=0 ./node_modules/.bin/expo prebuild --clean --platform android --no-install
cd android && ORG_GRADLE_PROJECT_reactNativeArchitectures=arm64-v8a \
  ./gradlew assembleRelease -x lintVitalAnalyzeRelease -x lintVitalRelease
# app/build/outputs/apk/release/app-release.apk
```

## Releases

Releases are published to this repository's GitHub Releases and are what the app updaters read.

```sh
# 1. Bump the version in every releasable package.
node scripts/update-release-package-versions.ts <version>

# 2. Build the macOS app with the update feed baked in.
T3CODE_DESKTOP_UPDATE_REPOSITORY=berniemackie97/Praxis vp run dist:desktop:dmg:arm64

# 3. Re-sign with the local certificate and regenerate latest-mac.yml.
scripts/sign-local-mac.sh

# 4. Publish.
gh release create v<version> --repo berniemackie97/Praxis \
  release/Praxis-<version>-arm64.dmg release/Praxis-<version>-arm64.zip release/latest-mac.yml
```

The updater follows the **stable** channel: the release must be a normal (non-prerelease) GitHub
release with a higher version than the installed app. Nightly-format versions
(`<version>-nightly.<date>.<build>`) would need the `update-feed`/`nightly.json` pointer release that
the upstream release workflow maintains; this fork does not run that.

The marketing site is a static Astro build, also attached to the release as
`Praxis-<version>-site.tar.gz`:

```sh
vp run --filter @t3tools/marketing build   # output: apps/marketing/dist
npx vercel --prod                          # after `vercel login`, or with VERCEL_TOKEN set
```

`apps/marketing/vercel.ts` holds the Vercel project configuration, so a Vercel deploy needs only
credentials. Any static host works with the `dist` folder.

## Development

Requirements and the first-checkout runbook: [docs/operations/00_development.md](./docs/operations/00_development.md).
Repository conventions for contributors (human or agent): [AGENTS.md](./AGENTS.md).

```sh
vp i                  # install workspace dependencies
vp run dev            # run the dev server and web app
vp run check:changed  # format, lint, types and tests for changed packages
```

## License

MIT. Upstream T3 Code copyright and license notices are preserved. Praxis branding and
modifications are separate from T3 Tools, Inc.
