# Praxis

Praxis is a local-first workspace for coding agents, built on [T3 Code](https://github.com/pingdotgg/t3code).
Give a bot a recurring job, such as reviewing diffs, and bring it into a project thread with `@`.

![Praxis shows Reviewer and Scout in the sidebar and in a thread’s mention menu.](docs/praxis/images/hero.png)

## Working with bots

- Create a bot from the sidebar and give it a name and instructions.
- Type `@` in a thread to choose a bot alongside files from the project.
- Open **Settings → Agent profiles** to edit a bot’s role, set its permissions, or archive it.

![Agent profiles for Reviewer, which flags risks in diffs, and Scout, which researches docs and APIs.](docs/praxis/images/agent-profiles.png)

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

## Run locally

With [Vite+](https://viteplus.dev/guide/) installed, run these commands from the repository root.

```sh
vp i                  # install workspace dependencies
vp run dev            # run the dev server and web app
vp run check:changed  # format, lint, types and tests for changed packages
```

This starts the server and web app. See the [development guide](docs/operations/00_development.md)
for first-run setup and the [contributor guide](AGENTS.md) for repository conventions.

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

## Architecture and docs

The [architecture plan](docs/praxis/architecture.md) divides Praxis into three pillars.
**Techne** covers the clients and interactive sessions, **Logos** covers memory and knowledge,
and **Argos** covers agent profiles, delegation, and workflows.

Browse [Praxis design and planning docs](docs/praxis/) or read the
[internals guides](docs/internals/) for provider integration, authentication, and transport.

## Attribution and license

Praxis is an **unofficial fork** of T3 Code. T3 Tools, Inc. does not sponsor, endorse, or support
Praxis and is not affiliated with it. The T3 Code name, wordmark, logos, and app icons are
[trademarks of T3 Tools, Inc.](TRADEMARK.md)

The source retains the upstream [MIT license](LICENSE) and copyright notice.
