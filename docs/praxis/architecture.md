# Praxis Architecture, Naming, and Rebrand Foundation

Status: accepted foundation plan (post-`v0.1.17` upstream sync on `main` `2de1cb9f4d`).

This document defines the product naming model, pillar ownership boundaries, monorepo keep/rename/add strategy, centralized branding layer, and the boundary between this repository (`Praxis-frontend`) and the Praxis Rust environment/control-plane core (`/Volumes/EnderChest/Development/Repos/AI/Praxis`).

---

## 1. Naming Model and Glossary

| Name       | Role                                  | Audience                                                             | Scope                                                                                                                                                                                                                                                                                  |
| ---------- | ------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Praxis** | Product & platform                    | User-facing & internal                                               | The shipped application across web, desktop, and mobile, and the Rust environment/control-plane core (`/Volumes/EnderChest/Development/Repos/AI/Praxis`).                                                                                                                              |
| **Techne** | UI & interactive client/session layer | Internal engineering                                                 | Web, desktop, mobile, and mobile-nitro clients (`apps/{web,desktop,mobile,mobile-nitro}`), shared client runtime (`packages/client-runtime`), and the interactive WebSocket/session runtime (`apps/server`).                                                                           |
| **Logos**  | Memory persistence & "second brain"   | Internal engineering (user-facing as Knowledge / Memory / Skills)    | Knowledge library, document ingestion, citations/provenance, semantic/lexical search, graph, personal/agent/project memory, review/correction/revocation, self-learning, consolidation, and skills.                                                                                    |
| **Argos**  | Workforce & orchestration             | Internal engineering (user-facing as Workforce / Agents / Workflows) | Agent creation, personality and job profiles, bots that create bots, delegated assignments, governance/budgets/approvals, and workflow automation (n8n / Paperclip / LangChain style). **Supersedes** the earlier "Agora" working name used in `docs/architecture/praxis-rebaseline/`. |

### Pillar Ownership Boundaries

| Domain                                                     | Owning Pillar | Boundary Rule                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Memory data, retrieval, learning, skills**               | **Logos**     | Logos is the sole canonical store for knowledge sources, originals, embeddings/indexes, provenance, memories, revocation tombstones, and learned skills. Techne consumes and contributes under policy (explicit or governed automatic extraction) and may hold transient display caches only if they honor revocation. Techne never adds a competing memory or knowledge store. |
| **Agent identity, spawning, profiles, workflow execution** | **Argos**     | Argos owns agent definitions, personality/job profiles, recursive agent creation ("bots that create bots"), multi-step workflow DAGs/automations, delegated workforce assignments, budgets, and workforce approval state. Techne presents Argos state, triggers delegation/approvals, and runs interactive single-user conversation turns.                                      |
| **Presentation, client state, interactive UX**             | **Techne**    | Techne owns all user interfaces (web, Electron desktop shell, React Native mobile, Nitro mobile), shared client connection/sync state (`packages/client-runtime`), themes, i18n, and interactive conversation views. Business logic for Logos and Argos never lives in React components or transport handlers.                                                                  |
| **Shared contracts & control-plane boundaries**            | **Praxis**    | Cross-pillar wire contracts live in `/Volumes/EnderChest/Development/Repos/AI/Praxis/contracts` (`openapi.json`, `praxis.schema.json`, `routes.json`). Client-to-Techne-server TypeScript wire contracts live in `packages/contracts` and project backend contracts without inventing divergent domain semantics.                                                               |

### What Does NOT Belong to Any Single Pillar (Shared Infrastructure)

The following capabilities are shared platform infrastructure used by Techne, Logos, and Argos alike and must not be folded into a single pillar's domain folder:

- **Provider process supervision & adapters** (`packages/provider-*`, `packages/effect-acp`, `packages/effect-codex-app-server`, `apps/server/src/provider/`) — capability-driven harnesses (Codex, Claude, Cursor, ACP, OpenCode, Pi, Kiro, Muse, fx).
- **Git, worktrees, diffs & source control** (`apps/server/src/git/`, `apps/server/src/workspace/`, `packages/source-control-*`).
- **Terminals & PTYs** (`apps/server/src/terminal/`, `packages/terminal-ghostty`).
- **Checkpointing** (`apps/server/src/checkpointing/`) — hidden Git refs for workspace snapshots.
- **Transport, auth, remote access & relay** (`apps/server/src/auth/`, `apps/server/src/cloud/`, `packages/ssh`, `packages/tailscale`, `apps/server/src/ws.ts`).
- **Event store, orchestration plumbing & capability enforcement** (`apps/server/src/persistence/`, `apps/server/src/orchestration-v2/`).
- **Secrets, issue trackers, observability & dev isolation** (`packages/secret-provider-*`, `packages/issue-tracker-*`, `packages/shared/src/praxisIsolation.ts`).

---

## 2. Repository and Workspace Organization

### Default Strategy: Keep Upstream Paths, Add Praxis Domains

This repository stays mergeable with upstream `pingdotgg/t3code` release tags (see `sync/upstream-inventory:docs/praxis/upstream-sync.md`). Therefore:

1. **Default is `keep`** for every upstream-owned directory and `@t3tools/*` package name.
2. **Add Praxis-owned domains** in dedicated modules/folders rather than scattering fork edits across upstream files.
3. **No global `@t3tools/*` rename.** Renaming `@t3tools/*` across 42 workspace packages would create merge conflicts in `package.json`, lockfiles, `tsconfig.json`, bundler configs, and thousands of import lines on every upstream release sync (~3,900 commits between `v0.1.15` and `v0.1.17`) while delivering zero user-facing benefit (package scope names are internal). Any future package rename (such as retiring or renaming the npm launcher package `t3` if Praxis ever publishes a public CLI) requires an explicit owner distribution decision justified by registry/trademark collision, not cosmetic uniformity.

### Complete `apps/*` and `packages/*` Keep / Rename / Add Table

#### `apps/*`

| Path                | Current Name            | Proposed Name                                | Decision                                  | Rationale & Upstream-Sync Cost                                                                                                                          |
| ------------------- | ----------------------- | -------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`          | `@t3tools/web`          | `@t3tools/web`                               | **keep**                                  | Core Techne web UI; high upstream churn (1,800+ commits/sync). Rebrand user-facing titles/copy via `@t3tools/shared/brand`.                             |
| `apps/desktop`      | `@t3tools/desktop`      | `@t3tools/desktop`                           | **keep**                                  | Core Techne Electron shell; keep path/package name. Rebrand window/menu/identity via `@t3tools/shared/brand` (Phase 2 switches OS bundle/protocol IDs). |
| `apps/mobile`       | `@t3tools/mobile`       | `@t3tools/mobile`                            | **keep**                                  | Techne React Native mobile client; keep path/package name. Wire app display name via `@t3tools/shared/brand`; bundle/Expo IDs gated on Phase 3.         |
| `apps/mobile-nitro` | `@t3tools/mobile-nitro` | `@t3tools/mobile-nitro`                      | **keep**                                  | Techne Nitro UI mobile client; high upstream velocity. Keep path/package name.                                                                          |
| `apps/server`       | `t3`                    | `t3` (internal); public CLI package deferred | **keep** (add `src/logos/`, `src/argos/`) | Core interactive server. Keep package name until a public CLI distribution decision exists; add Praxis domains inside `apps/server/src/`.               |
| `apps/docs`         | `@t3tools/docs`         | `@t3tools/docs`                              | **keep** (content replaced in Phase 4)    | Keep workspace path to avoid root config conflicts; replace user docs with Praxis docs in Phase 4.                                                      |
| `apps/marketing`    | `@t3tools/marketing`    | `@t3tools/marketing`                         | **keep** (unused/replaced in Phase 4)     | Private/local-first product does not deploy upstream marketing site; keep path inert until Phase 4.                                                     |

#### `packages/*`

| Path                                      | Current Name                              | Proposed Name                             | Decision                          | Rationale & Upstream-Sync Cost                                                                                                                       |
| ----------------------------------------- | ----------------------------------------- | ----------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared`                         | `@t3tools/shared`                         | `@t3tools/shared`                         | **keep** (add `./brand`)          | Subpath-exported utility package shared by all apps; ideal home for `src/brand.ts` (already hosts `src/praxisIsolation.ts`). Zero upstream conflict. |
| `packages/contracts`                      | `@t3tools/contracts`                      | `@t3tools/contracts`                      | **keep** (add `logos*`, `argos*`) | Wire contracts shared by server and all clients; already holds `src/knowledge.ts`. Keep name; add Praxis domain schemas as new files.                |
| `packages/client-runtime`                 | `@t3tools/client-runtime`                 | `@t3tools/client-runtime`                 | **keep**                          | Shared web/desktop/mobile connection and domain state; high upstream churn.                                                                          |
| `packages/audio-cpp`                      | `@t3tools/audio-cpp`                      | `@t3tools/audio-cpp`                      | **keep**                          | Native audio helper; upstream-owned.                                                                                                                 |
| `packages/effect-acp`                     | `effect-acp`                              | `effect-acp`                              | **keep**                          | Shared ACP protocol library; upstream-owned.                                                                                                         |
| `packages/effect-codex-app-server`        | `effect-codex-app-server`                 | `effect-codex-app-server`                 | **keep**                          | Shared Codex protocol library; upstream-owned.                                                                                                       |
| `packages/issue-tracker-jira`             | `@t3tools/issue-tracker-jira`             | `@t3tools/issue-tracker-jira`             | **keep**                          | Shared infrastructure adapter; upstream-owned.                                                                                                       |
| `packages/issue-tracker-linear`           | `@t3tools/issue-tracker-linear`           | `@t3tools/issue-tracker-linear`           | **keep**                          | Shared infrastructure adapter; upstream-owned.                                                                                                       |
| `packages/provider-acp`                   | `@t3tools/provider-acp`                   | `@t3tools/provider-acp`                   | **keep**                          | Shared provider adapter (carries fork `isAcpNoAccessPolicy` guard); upstream-owned.                                                                  |
| `packages/provider-acp-registry`          | `@t3tools/provider-acp-registry`          | `@t3tools/provider-acp-registry`          | **keep**                          | Shared provider adapter; upstream-owned.                                                                                                             |
| `packages/provider-core`                  | `@t3tools/provider-core`                  | `@t3tools/provider-core`                  | **keep**                          | Shared provider capability boundary; upstream-owned.                                                                                                 |
| `packages/provider-cursor`                | `@t3tools/provider-cursor`                | `@t3tools/provider-cursor`                | **keep**                          | Shared provider adapter; upstream-owned.                                                                                                             |
| `packages/provider-fx`                    | `@t3tools/provider-fx`                    | `@t3tools/provider-fx`                    | **keep**                          | Shared provider adapter; upstream-owned.                                                                                                             |
| `packages/provider-kiro`                  | `@t3tools/provider-kiro`                  | `@t3tools/provider-kiro`                  | **keep**                          | Shared provider adapter; upstream-owned.                                                                                                             |
| `packages/provider-muse`                  | `@t3tools/provider-muse`                  | `@t3tools/provider-muse`                  | **keep**                          | Shared provider adapter; upstream-owned.                                                                                                             |
| `packages/provider-opencode`              | `@t3tools/provider-opencode`              | `@t3tools/provider-opencode`              | **keep**                          | Shared provider adapter; upstream-owned.                                                                                                             |
| `packages/provider-pi`                    | `@t3tools/provider-pi`                    | `@t3tools/provider-pi`                    | **keep**                          | Shared provider adapter; upstream-owned.                                                                                                             |
| `packages/provider-testing`               | `@t3tools/provider-testing`               | `@t3tools/provider-testing`               | **keep**                          | Shared provider testkit; upstream-owned.                                                                                                             |
| `packages/secret-provider-core`           | `@t3tools/secret-provider-core`           | `@t3tools/secret-provider-core`           | **keep**                          | Shared secret provider core; upstream-owned.                                                                                                         |
| `packages/secret-provider-definitions`    | `@t3tools/secret-provider-definitions`    | `@t3tools/secret-provider-definitions`    | **keep**                          | Shared secret provider metadata; upstream-owned.                                                                                                     |
| `packages/secret-provider-onepassword`    | `@t3tools/secret-provider-onepassword`    | `@t3tools/secret-provider-onepassword`    | **keep**                          | Shared secret provider adapter; upstream-owned.                                                                                                      |
| `packages/source-control-azure-devops`    | `@t3tools/source-control-azure-devops`    | `@t3tools/source-control-azure-devops`    | **keep**                          | Shared SCM adapter; upstream-owned.                                                                                                                  |
| `packages/source-control-bitbucket`       | `@t3tools/source-control-bitbucket`       | `@t3tools/source-control-bitbucket`       | **keep**                          | Shared SCM adapter; upstream-owned.                                                                                                                  |
| `packages/source-control-core`            | `@t3tools/source-control-core`            | `@t3tools/source-control-core`            | **keep**                          | Shared SCM core; upstream-owned.                                                                                                                     |
| `packages/source-control-cursor-origin`   | `@t3tools/source-control-cursor-origin`   | `@t3tools/source-control-cursor-origin`   | **keep**                          | Shared SCM adapter; upstream-owned.                                                                                                                  |
| `packages/source-control-definitions`     | `@t3tools/source-control-definitions`     | `@t3tools/source-control-definitions`     | **keep**                          | Shared SCM metadata; upstream-owned.                                                                                                                 |
| `packages/source-control-forgejo`         | `@t3tools/source-control-forgejo`         | `@t3tools/source-control-forgejo`         | **keep**                          | Shared SCM adapter; upstream-owned.                                                                                                                  |
| `packages/source-control-gitcafe`         | `@t3tools/source-control-gitcafe`         | `@t3tools/source-control-gitcafe`         | **keep**                          | Shared SCM adapter; upstream-owned.                                                                                                                  |
| `packages/source-control-github`          | `@t3tools/source-control-github`          | `@t3tools/source-control-github`          | **keep**                          | Shared SCM adapter; upstream-owned.                                                                                                                  |
| `packages/source-control-gitlab`          | `@t3tools/source-control-gitlab`          | `@t3tools/source-control-gitlab`          | **keep**                          | Shared SCM adapter; upstream-owned.                                                                                                                  |
| `packages/source-control-tanstack-source` | `@t3tools/source-control-tanstack-source` | `@t3tools/source-control-tanstack-source` | **keep**                          | Shared SCM adapter; upstream-owned.                                                                                                                  |
| `packages/source-control-testing`         | `@t3tools/source-control-testing`         | `@t3tools/source-control-testing`         | **keep**                          | Shared SCM testkit; upstream-owned.                                                                                                                  |
| `packages/ssh`                            | `@t3tools/ssh`                            | `@t3tools/ssh`                            | **keep**                          | Shared remote SSH transport; upstream-owned.                                                                                                         |
| `packages/tailscale`                      | `@t3tools/tailscale`                      | `@t3tools/tailscale`                      | **keep**                          | Shared Tailscale transport; upstream-owned.                                                                                                          |
| `packages/terminal-ghostty`               | `@t3tools/terminal-ghostty`               | `@t3tools/terminal-ghostty`               | **keep**                          | Shared terminal renderer; upstream-owned.                                                                                                            |

#### Praxis-Owned Additions

| Path                                      | Proposed Name / Export  | Decision                                                   | Owner Pillar | Purpose                                                                                                                                       |
| ----------------------------------------- | ----------------------- | ---------------------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/brand.ts`            | `@t3tools/shared/brand` | **add** (this slice)                                       | Praxis       | Single source of truth for product identity, wordmark, client labels, URLs, and planned system identifiers.                                   |
| `packages/shared/src/brand.guard.test.ts` | test only               | **add** (this slice)                                       | Praxis       | Automated ratchet that fails if any wired user-facing surface hardcodes T3 identity or upstream URLs.                                         |
| `apps/server/src/logos/`                  | internal server domain  | **add** (next slice; evolves `apps/server/src/knowledge/`) | Logos        | Typed Effect client and RPC/MCP adapters talking to the Praxis Rust core `/v1/documents`, `/v1/knowledge/*`, and `/v1/memories*` endpoints.   |
| `apps/server/src/argos/`                  | internal server domain  | **add** (future slice)                                     | Argos        | Typed Effect client and RPC/MCP adapters talking to `/v1/agents`, `/v1/assignments*`, `/v1/approvals*`, and workflow orchestration endpoints. |
| `packages/contracts/src/logos.ts`         | `@t3tools/contracts`    | **add** (next slice; complements `knowledge.ts`)           | Logos        | Wire schemas for memory items, search, correction, history, and skills.                                                                       |
| `packages/contracts/src/argos.ts`         | `@t3tools/contracts`    | **add** (future slice)                                     | Argos        | Wire schemas for agent profiles, delegated assignments, workforce approvals, and workflow runs.                                               |

---

## 3. Centralized Branding Layer

### Single Source of Truth: `@t3tools/shared/brand`

All product identity lives in `packages/shared/src/brand.ts` (exported as `@t3tools/shared/brand`, zero runtime dependencies, safe to import from server, Electron main, Vite config, web renderer, Expo config, and React Native).

```ts
PRAXIS_BRAND = {
  // User-facing identity (active in Slice 1)
  productName: "Praxis",
  shortName: "Praxis",
  wordmark: "Praxis",
  clientLabels: {
    web: "Praxis Web",
    desktop: "Praxis Desktop",
    mobile: "Praxis Mobile",
  },
  // Non-upstream URLs (empty/null until self-hosted endpoints are configured; never t3.codes)
  urls: { ... },
  // Internal pillar names (never rendered as the top-level product title)
  pillars: {
    ui: "Techne",
    memory: "Logos",
    workforce: "Argos",
  },
  // Target system/OS identifiers (documented here; OS cutover gated on Phase 2/3)
  identifiers: {
    desktopAppId: "dev.praxis.app",
    desktopDevAppId: "dev.praxis.app.dev",
    iosBundleId: "dev.praxis.mobile",
    androidPackage: "dev.praxis.mobile",
    urlScheme: "praxis",
    urlSchemeDev: "praxis-dev",
    urlSchemePreview: "praxis-preview",
    userDataDirName: ".praxis",
    devUserDataDirName: ".praxis-dev",
  },
  // i18n interpolation convention
  i18n: {
    appNameParam: "appName",
  },
}
```

### User-Facing Identity vs. Internal Names

- **User-facing surfaces** (HTML `<title>`, PWA manifest, Electron window/menu/About panel, mobile app name, accessibility labels, client auth labels, i18n copy) **must** present **Praxis** via `PRAXIS_BRAND`.
- **Internal names** (`Techne`, `Logos`, `Argos`, `@t3tools/*` package scopes, `T3CODE_*` environment variables, `statev2.sqlite` migration history, local dev isolation markers) remain internal engineering identifiers so upstream merges and existing dev isolation (`packages/shared/src/praxisIsolation.ts`) stay intact.
- **i18n rule**: Per `docs/internals/14_i18n.md`, product names stay English and are interpolated into translatable strings as `${{ appName: PRAXIS_BRAND.productName }}` (e.g., ``msg`${{ appName }} ${{ version }} is available.` ``). This keeps translation catalogs brand-agnostic and prevents future brand changes from invalidating every locale entry.

### User-Facing Brand Guard Test Design

To prevent upstream merges or new code from silently reintroducing `"T3 Code"` or `t3.codes` into migrated surfaces:

1. **Brand invariants test (`packages/shared/src/brand.test.ts`)**: Asserts that `PRAXIS_BRAND` exports valid Praxis identity values, helper formatting (`formatAppDisplayName`, `formatMobileAppName`), and contains zero forbidden upstream strings (`T3 Code`, `t3.codes`, `t3.chat`, `com.t3tools`, `pingdotgg`, `phc_`, `pk_live_`).
2. **Surface guard test (`packages/shared/src/brand.guard.test.ts`)**: Maintains an explicit `GUARDED_USER_FACING_SURFACES` list of migrated files (starting with web `index.html`, `manifest.webmanifest`, `branding.ts`, `vite.config.ts`; desktop `DesktopEnvironment.ts`, `DesktopApplicationMenu.ts`; mobile `app.config.ts` app-name config, `CompactBrandTitle.tsx`, `authClientMetadata.ts`) and fails if any guarded file contains hardcoded `T3 Code` or `t3.codes` / `t3.chat` user-facing strings.
3. **Ratchet workflow**: Every subsequent rebrand PR adds its newly migrated user-facing files to `GUARDED_USER_FACING_SURFACES`. This runs automatically under `vp test` and `vp run check:changed`, complementing the git-level isolation guard in `docs/praxis/upstream-sync.md`.

### Desktop Application Identity

`packages/shared/src/brand.ts` (`PRAXIS_BRAND.identifiers`) is the only source for the desktop's OS identity. The build script, the development launcher, the Electron protocol handlers and the dev-isolation guard read it; none of them carries its own `com.t3tools.*` or `t3code*` scheme literal.

| Surface                       | Praxis value                                                           | Upstream T3 Code value (never ours) |
| ----------------------------- | ---------------------------------------------------------------------- | ----------------------------------- |
| macOS bundle id (packaged)    | `dev.praxis.app`                                                       | `com.t3tools.t3code`                |
| macOS bundle id (development) | `dev.praxis.app.dev` (a worktree slug may suffix it)                   | `com.t3tools.t3code.dev.*`          |
| URL scheme                    | `praxis://` (development `praxis-dev://`, preview `praxis-preview://`) | `t3code://`, `t3code-dev://`        |
| Electron profile directory    | `praxis` / `praxis-dev`                                                | `t3code-v2`, `t3code-dev`           |
| Linux desktop entry           | `dev.praxis.app.desktop` / `dev.praxis.app.dev.desktop`                | `com.t3tools.T3Code.desktop`        |
| Windows app user model id     | `dev.praxis.app` / `dev.praxis.app.dev`                                | `com.t3tools.t3code`                |
| Default server port           | 3773 + 1000 = **4773** (the desktop scans upward from there)           | 3773                                |

The macOS Keychain item Electron's `safeStorage` uses is named after the runtime application name, so Praxis owns **`Praxis Beta Safe Storage`** (or `Praxis Dev Safe Storage`) rather than an upstream item. `resolveMacSafeStorageServiceName` in the brand module documents and tests that derivation.

`packages/shared/src/praxisIsolation.ts` deliberately still lists upstream's names (`UPSTREAM_USER_DATA_DIRECTORY_NAMES`, `UPSTREAM_RUNTIME_NAMES`, `UPSTREAM_BUNDLE_ID_PREFIX`). They are the isolation guard's deny list, not Praxis identity: do not remove them when rebranding.

### Data Roots

Praxis keeps its home separate from T3 Code's so both can run at once. `T3CODE_HOME` remains the internal override name (upstream environment variable names are kept for mergeability), but its default is Praxis-owned:

| Location               | Path                                                                 | Notes                                                                     |
| ---------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Praxis home            | `~/.praxis` (`T3CODE_HOME` overrides)                                | Server worktrees, workflows, device state and runtime records live here.  |
| Server/desktop state   | `~/.praxis/userdata` (packaged), `~/.praxis/dev` (implicit dev)      | SQLite database, settings, logs, secrets, attachments, browser artifacts. |
| Development home       | `<repo>/.praxis-dev` (dev runner default)                            | Set by the dev runner, never T3's `~/.t3`.                                |
| Electron profile       | `~/Library/Application Support/praxis` (`praxis-dev` in development) | Chromium caches, Local Storage and safeStorage metadata.                  |
| Upstream home (denied) | `~/.t3` and its `userdata`                                           | Read-only at most, and only through an explicit one-time import.          |

Rules:

1. Praxis never points its default home, Electron profile or Keychain service at an upstream T3 Code location.
2. Any import from T3's home is one-time, read-only on the source and explicit (see `docs/praxis/migration-from-t3-code.md`). It becomes Praxis's own copy; T3's home is never a second authority consulted at runtime.
3. The home ownership lock (`server-owner.sqlite`) and Electron's single-instance lock are per home/profile, so separate roots let both applications run side by side.

---

## 4. Rust Backend, Contracts, and Server Boundary

### Praxis Rust Core (`/Volumes/EnderChest/Development/Repos/AI/Praxis`)

The Rust backend is the authoritative environment/control-plane core, defined by versioned contracts in `/Volumes/EnderChest/Development/Repos/AI/Praxis/contracts/`:

- `routes.json`, `openapi.json`, `praxis.schema.json`, and `validate.mjs`

Its `/v1/*` surface covers:

- **Runtime, grants, sessions & approvals**: `/v1/runtime`, `/v1/grants`, `/v1/sessions`, `/v1/grants/{id}/revoke`, `/v1/approvals`, `/v1/approvals/{id}/decision`, `/v1/operations/{id}`.
- **Logos (knowledge & memory)**: `/v1/documents`, `/v1/documents/{id}/revisions`, `/v1/knowledge/search`, `/v1/knowledge/open`, `/v1/memories`, `/v1/memories/search`, `/v1/memories/{id}/correct`, `/v1/memories/{id}/history`.
- **Argos (workforce & agents)**: `/v1/agents`, `/v1/assignments` (create, list, get, start, cancel, retry).
- **Environment primitives**: `/v1/conversations`, `/v1/runs`, `/v1/providers`, `/v1/workspaces`, `/v1/workspaces/{id}/git/{status,diff}`, `/v1/terminals`.

Current maturity (`backends/rust/STATUS.md`): macOS arm64 passes 43/43 full acceptance with a single-writer SQLite `praxis-db` thread; Linux has container evidence only; Windows is compile-only; real Codex provider execution is not yet enabled in the prototype.

### What `apps/server` (T3/Techne Server) Keeps Owning

Until the Rust core reaches cross-platform and live-provider parity, `apps/server` remains the active interactive runtime and owns:

1. **WebSocket RPC & client sync** (`ws.ts`, subscriptions, pairing, multi-device and remote/relay connectivity for web, desktop, and mobile).
2. **Interactive conversation orchestration** (`orchestration-v2/Orchestrator.ts`, `EventSink.ts`, `EffectWorker.ts`) and local SQLite projections.
3. **Production provider adapters** (`packages/provider-*`) and capability negotiation.
4. **Workspace engineering tooling**: hidden-ref Git checkpoints, worktrees, diffs, code review, local PTY terminals, voice/speech, and MCP server/tool bridges.
5. **Server-side capability enforcement** (`RuntimePolicy.ts`, `ThreadCapabilitiesService.ts`, `McpToolAccess.ts`) ensuring personal/knowledge/workforce threads do not inherit coding-harness permissions.
6. **Thin pillar adapters**: `apps/server/src/knowledge/LogosKnowledgeClient.ts` (and future `src/logos/` and `src/argos/` services) translate authenticated Techne WS/MCP requests into Rust core `/v1/*` calls without duplicating canonical Logos or Argos state.

### Bot Storage

"Bot" is the one name people and models see. Code and the wire keep the older `AgentProfile` names for
the same thing. Bots are stored by the Techne server in its local SQLite database
(`apps/server/src/argos/agentProfiles/AgentProfileStore.ts`), not in the Praxis Rust core. This is
the MVP authority: a profile, its lineage, audit rows and spawn receipts are local to one
environment, which is why a profile id from another environment is simply not found. The Rust
core is the planned future home (`/v1/agents`); when it lands, `apps/server` keeps only the thin
Effect client and the local store becomes an import source, never a second authority.

### Bot Permission Modes

A bot has one ceiling: the highest mode its threads may run in. Newly created unscoped bots (`projectIds` empty) default to `approval-required`; project-scoped bots default to the narrowest `defaultRuntimeMode` across their assigned projects (clamped to managed policy and, for `bot_save`, to the calling thread's mode). Existing stored bots keep their saved ceiling. The owner moves a bot's ceiling up or down for new threads in **Edit bot → Role → Permissions in new chats** or **Settings → Bots**, or for one chat (draft or running) via that chat's **Permissions** menu, which raises only that thread's ceiling when the new mode is above it. An ordinary thread acts for the owner, so `bot_save` may set a ceiling up to the mode that thread runs in. A bot never raises a ceiling, its own or another's. Every bot an agent creates and every thread it starts stays at or below the mode it runs in now, and an agent may not rewrite a bot whose ceiling is above that mode, because the new instructions would later run there. For the same reason a bot may not rewrite one with tools it lacks. Arranging teams is not limited by mode: whoever ends up leading a bot still needs that mode to change it. An administrator's `limits.maxRuntimeMode` still caps both.

### Bot Organization

A bot is an identity, not a slot in a hierarchy. It may belong to no project, one project, or many:
`agent_profile_projects` (a fork migration in its own ledger) holds the pairs, and an empty set
means unassigned/global. Project membership is organizational scope only. The server enforces it
where a bot is chosen (thread launch, bot call-in, `bot_list`/`bot_get`), not just in pickers, but it
never widens or narrows a bot's authority.

Teams do carry authority, over bots only: a group leads its subgroups and a higher tier leads lower
ones. A bot may manage and arrange the bots it leads, and those it created until they get a place in a team, and `botTeamsRefusal` judges the
whole resulting arrangement, not each step, so no mix of moves can put a bot above where the owner
placed it. A led bot given work keeps its own model, but takes its mode, tools and spawn budget from
the thread that asked. Spawn lineage stays separate: moving a bot between teams never changes it.

A bot's identity is its id, never a model. Instructions travel with the thread and are sent again to
each new provider session, and Logos memory is scoped by bot id, so both survive a model or provider
switch. New per-bot state belongs behind that same id.

Orchestration is hierarchical and scoped to a task: the bot running a coordinating thread is that
task's orchestrator, planning and spawning helpers within its authority. There is no global lead bot
and no front-desk singleton. The profile's `orchestration` hint (`preferred` | `capable` | `never`)
only orders pickers and explains intent; hard authority stays `spawnPolicy`, attenuation, and the
capability gates.

### Evolution Rule

New Logos and Argos capabilities are implemented in the Praxis Rust core behind versioned `/v1/*` contracts first, then exposed to Techne clients through thin Effect services in `apps/server` and typed schemas in `packages/contracts`. Techne never builds a parallel memory database, workflow engine, or approval authority.
