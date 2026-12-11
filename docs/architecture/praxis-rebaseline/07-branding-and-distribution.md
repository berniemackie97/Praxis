# Coordinated branding and distribution plan

Status: inventory and plan only. **No runtime rebranding is performed here.** The product is Praxis; Techne is the constituent technology and repository.

## 1. Verified identity surfaces

### Names and package identities

| Surface                  | Current value                                                | Source                      |
| ------------------------ | ------------------------------------------------------------ | --------------------------- |
| Root workspace           | `@t3tools/monorepo`                                          | `package.json`              |
| Server/CLI package       | `t3` (npm launcher)                                          | `apps/server/package.json`  |
| Desktop package          | `@t3tools/desktop`, product name `T3 Code (Beta)`            | `apps/desktop/package.json` |
| Web/mobile/docs packages | `@t3tools/web`, `@t3tools/mobile`, `@t3tools/docs`           | app `package.json` files    |
| Display name             | `T3 Code` (desktop branding injected; hosted channel labels) | `apps/web/src/branding.ts`  |
| Mobile app names         | `T3 Code`, `T3 Code Dev`, `T3 Code Preview`                  | `apps/mobile/app.config.ts` |
| AUR                      | `t3code-bin`, `t3code-nightly-bin`                           | `packaging/aur/`            |

### Identifiers and protocols

| Surface                  | Current value                                                                | Source                                                                  |
| ------------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Desktop app id           | `com.t3tools.t3code`                                                         | `scripts/build-desktop-artifact.ts:66`                                  |
| Dev desktop bundle id    | `com.t3tools.t3code.dev.techne`                                              | `apps/desktop/.electron-runtime/metadata.json`                          |
| iOS/Android ids          | `com.t3tools.t3code`, `.dev`, `.preview`; widgets/sharing extensions         | `apps/mobile/app.config.ts`                                             |
| Expo project             | id `d763fcb8-d37c-41ea-a773-b54a0ab4a454`, owner `pingdotgg`, slug `t3-code` | `apps/mobile/app.config.ts`                                             |
| Mobile URL schemes       | `t3code`, `t3code-dev`, `t3code-preview`                                     | `apps/mobile/app.config.ts`                                             |
| Desktop protocol handler | registered via `setAsDefaultProtocolClient`; Linux `.desktop` URL handler    | `apps/desktop/src/electron/ElectronApp.ts`, `DesktopLinuxUrlHandler.ts` |
| Linux capture D-Bus      | `com.t3tools.SnapShot`, `com.t3tools.T3Code.KdeCapture.desktop`              | `apps/desktop/src/snapShot/`                                            |
| Runtime data root        | `~/.t3/userdata` (`statev2.sqlite`, secrets, settings)                       | `apps/server/src/config.ts`, docs                                       |

### Assets and documentation

- Brand assets: `assets/{prod,nightly,dev}/app-icon.icon`, `scripts/export-brand-icons.ts`, `apps/desktop/resources/`, `apps/web/public`/brand assets, mobile icon sets.
- README, `docs/`, `apps/docs`, `apps/marketing`.
- Third-party notices: `third-party-licenses/`, `third-party-licenses.config.json`, `scripts/sync-third-party-license-notices.ts`.

### Services, distribution and telemetry

| Surface            | Current value                                                              | Source                                                          |
| ------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Hosted web         | `app.t3.codes`, `latest.app.t3.codes`, `nightly.app.t3.codes`              | `docs/operations/03_release.md`                                 |
| Relay              | `relay.t3.codes`                                                           | `.env.example`                                                  |
| Cloud identity     | Clerk instance at `clerk.t3.codes`                                         | `.env.example`, `packages/shared/src/relayAuth.ts`              |
| Marketing          | `apps/marketing`, t3.codes                                                 | `apps/marketing`                                                |
| npm                | `t3` with trusted publishing                                               | `docs/operations/03_release.md`                                 |
| Desktop updates    | electron-updater channels `stable`/`nightly`/`preview` via GitHub Releases | `apps/desktop/src/electron/ElectronUpdater.ts`, release runbook |
| Server self-update | GitHub Release CLI archives / `npx t3@<version>`                           | release runbook                                                 |
| Mobile updates     | Expo OTA (`expo-updates`) + App Store / Google Play                        | `apps/mobile/app.config.ts`, `eas.json`                         |
| Telemetry          | server-owned product analytics; Axiom traces; mobile OTLP                  | `docs/internals/08_product-analytics.md`, `.env.example`        |

### Legal

- `LICENSE`: MIT, Copyright (c) 2026 T3 Tools Inc.
- `TRADEMARK.md`: T3 Code trademarks and branding are not licensed with the source.
- Upstream history and notices must be preserved (Praxis bootstrap decision).

## 2. Principles

1. **One product identity: Praxis.** Techne is the technology/repository name used in engineering contexts; the shipped application is Praxis.
2. **Preserve attribution, replace identity.** Keep MIT notices and upstream history; stop presenting T3 Code as the product name.
3. **Isolate runtime state.** A renamed application must not read or write `~/.t3/userdata` as if it were the same install; migration or a new root is required with a recovery path.
4. **Never impersonate upstream services.** Do not reuse `t3.codes` domains, Clerk instance, relay, npm package, update feed, App Store listing or signing identities.
5. **No search-and-replace rebrand.** Every identifier in §1 needs an explicit disposition.

## 3. Disposition table

| Surface                              | Disposition           | Notes                                                             |
| ------------------------------------ | --------------------- | ----------------------------------------------------------------- |
| Display name / app titles            | Replace               | `Praxis`, with a stage label for dev/preview                      |
| Workspace package names `@t3tools/*` | Rename later          | Internal only; large mechanical change; do after integration      |
| npm `t3`                             | Retire or new package | Never publish over the upstream package; new Praxis package name  |
| Desktop app id `com.t3tools.t3code`  | Replace               | New Praxis id; coordinate signing/provisioning                    |
| Mobile bundle ids / Expo project     | Replace               | New Praxis ids; new Expo project; App Store/Play listing decision |
| URL schemes                          | Replace               | New `praxis` schemes; keep dev/preview variants                   |
| `~/.t3` data root                    | Migrate or new root   | Explicit migration with backup; do not silently share             |
| Relay / hosted web / Clerk           | Replace or self-host  | New domains and identity; no upstream credentials                 |
| Update feed                          | Replace               | Own release channel                                               |
| Icons/assets                         | Replace               | New visual identity; keep upstream notices                        |
| Docs/marketing                       | Rewrite               | Praxis product docs; keep upstream attribution page               |
| Telemetry endpoints                  | Replace or disable    | Owner choice; local-first default                                 |

## 4. Phased plan

**Phase 0 – Now (this PR):** inventory only; no changes.

**Phase 1 – Identity decision:** owner approves product name usage, icon direction and distribution scope (private/self-hosted versus public). Output: branding decision record.

**Phase 2 – Isolated runtime:** introduce a Praxis data root and migration from `~/.t3/userdata` with verified backup/restore; keep the old install readable for comparison. No user data loss.

**Phase 3 – Desktop identity:** new app id, product name, protocol scheme, icons, updater feed, signing identities; build and smoke-test a Praxis-named desktop artifact that does not contact T3 services.

**Phase 4 – Web/mobile identity:** hosted web domain (or local-only), Clerk/identity replacement or removal, mobile bundle ids, Expo project, store listings, URL schemes.

**Phase 5 – Distribution:** npm package, AUR, release channels, docs and marketing. Public release only with owner approval and license/trademark review.

## 5. Verification

- No binary, bundle or installer references T3 Code as its product identity.
- No runtime path, keychain entry, protocol handler or update feed is shared with an upstream install.
- MIT and third-party notices are present in packaged artifacts.
- The renamed app launches, migrates a copied database, connects to its own server and updates from its own feed.
- Repository history and upstream attribution remain intact.
