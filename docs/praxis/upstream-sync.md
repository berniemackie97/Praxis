# Upstream sync inventory and runbook

Status: inventory and plan. Nothing here has been merged. Analysed on 2026-12-19 with git only: no dependencies were installed and no build or test was run. Conflict counts come from `git merge-tree` simulations.

## Summary

- `main` is 49 commits ahead of upstream (31 changes and 18 merges) and 3,963 commits behind, after 11 days of upstream work.
- **The product name, links, mark and icons are Praxis since the sync to `v0.1.18-nightly.20261220.6533`.** Each merge brings new T3 text, so every sync ends with [the rebrand step](#rebrand). Package names, `T3CODE_*` variables, the `t3` command, app IDs and URL schemes are still upstream's. The inventory in section 3 predates this.
- Merge two upstream release tags in order: `v0.1.16`, then `v0.1.17`. Do not cherry-pick thousands of commits, and do not track upstream's moving `main`.
- **Migration 134 blocks the first merge.** The fork and upstream use the same number for different migrations, and both release tags refuse to open a database whose history differs. See [risk 1](#top-risks).
- Fork `main` is the right sync base. No unmerged branch contains product work.

## 1. Current state

| Item                                             | Value                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------- |
| `origin`                                         | `https://github.com/berniemackie97/Techne.git` (private)                  |
| `upstream`                                       | `https://github.com/pingdotgg/t3code.git`                                 |
| Default branch                                   | `main`                                                                    |
| `HEAD`, `main` and `origin/main` before this doc | `fb9cf369dd391b6e960615d0f94ea022b1df5f75`                                |
| `upstream/main`                                  | `3f3a6d140b9a7f7ae79273099c4bea88d47c8e50`                                |
| Merge base                                       | `4a68c84103da3859d8b363a009216590b1b795ed` (upstream v0.1.15, 2026-12-07) |
| Upstream `v0.1.16`                               | `64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff`                                |
| Upstream `v0.1.17`                               | `7d83e0cad934e53da313b1e4e410695d9706669d`                                |
| Audited archive commit                           | `fb9cf369`, identical to `origin/main`; the fork has not advanced         |

| Target          | Commits behind | Simulated conflicts                   |
| --------------- | -------------- | ------------------------------------- |
| `v0.1.16`       | 1,360          | 35 (13 code, 22 translation catalogs) |
| `v0.1.17`       | 3,922          | 52 (30 code, 22 translation catalogs) |
| `upstream/main` | 3,963          | 52 (the same files)                   |

Each row is a separate merge into today's `main`. After `v0.1.16` is merged, the second step will have a different, smaller delta.

```bash
git remote -v
git symbolic-ref refs/remotes/origin/HEAD
git rev-parse HEAD main origin/main upstream/main
git merge-base --all main upstream/main
git rev-list --left-right --count main...upstream/main     # 49  3963
git rev-list --count --no-merges upstream/main..main       # 31
git rev-list --count main..v0.1.16
git rev-list --count main..v0.1.17
git -c merge.renameLimit=200000 merge-tree --write-tree --name-only --messages main v0.1.17
```

### Fork branches

Only one branch is ahead of `main`.

| Branch                                  | Ahead | Behind | Last commit              | Subject                                                                            |
| --------------------------------------- | ----- | ------ | ------------------------ | ---------------------------------------------------------------------------------- |
| `chore/techne-bootstrap`                | **1** | 49     | `7ff8a6ab8c`, 2026-12-10 | docs: establish Techne product identity                                            |
| `chore/isolate-dev-runtime`             | 0     | 43     | `495d956a48`, 2026-12-11 | fix(scripts): reject unsafe Praxis dev isolation paths canonically                 |
| `docs/praxis-rebaseline`                | 0     | 46     | `3a079a229a`, 2026-12-11 | docs: record Slice 0 baseline and link implementation issues                       |
| `feat/knowledge-desktop-ui`             | 0     | 4      | `dcc7662ece`, 2026-12-11 | feat(web): knowledge search dialog over the transient surface                      |
| `feat/knowledge-rpc-surface`            | 0     | 6      | `98e96675f7`, 2026-12-11 | fix(server): require desktop-bootstrap provenance for knowledge RPC                |
| `feat/knowledge-surface-prep`           | 0     | 9      | `6633c1b76e`, 2026-12-11 | Merge main (knowledge client) into knowledge surface prep                          |
| `feat/logos-knowledge-client`           | 0     | 17     | `e6c25e949b`, 2026-12-11 | fix(server): always complete owned renewal flight; shared transport bounds         |
| `feat/workspace-context-capabilities`   | 0     | 35     | `ee8f4c8489`, 2026-12-11 | fix(server): consistent archived/deleted authorization and verified replay binding |
| `fix/knowledge-surface-acceptance`      | 0     | 1      | `56911910c4`, 2026-12-11 | fix(web): gate knowledge content synchronously; stale poll cannot block polling    |
| `fix/workspace-baseline-regressions`    | 0     | 30     | `c98c5b7ccc`, 2026-12-11 | test(server): cover deleted-project refusal and receipt replay                     |
| `test/workspace-compatibility-baseline` | 0     | 40     | `425ba160a2`, 2026-12-11 | Merge main into test/workspace-compatibility-baseline after #9                     |

`chore/techne-bootstrap` is open PR #1. It replaces the 121-line `README.md` with a short Techne identity page and changes nothing else. It is Praxis work, but it is **not needed before the sync**. It also calls the product Techne, while owner decision 12 says the user-facing name is Praxis, so it needs an edit before it merges.

The archived checkout has the same branch tips as `origin`, a clean worktree and no stash, so no local-only work is missing from this clone.

## 2. Praxis commits ahead of upstream

31 non-merge commits. The fork modifies 110 upstream files and adds 39.

#### Knowledge / Logos (16)

- `8832e6aaf8` feat(server): add Logos knowledge/1 client with Keychain credential store (9 files): `apps/server/package.json`, `apps/server/src/knowledge/LogosKnowledgeClient.test.ts`, `apps/server/src/knowledge/LogosKnowledgeClient.ts`, `apps/server/src/server.ts`, `packages/contracts/src/auth.ts`, `packages/contracts/src/index.ts`, `packages/contracts/src/knowledge.test.ts`, `packages/contracts/src/knowledge.ts`, `pnpm-lock.yaml`
- `5a62108fd4` feat(server): harden Logos transport and credential lifecycle (4 files): `apps/server/src/knowledge/LogosKeychainEvidence.test.ts`, `apps/server/src/knowledge/LogosKnowledgeClient.test.ts`, `apps/server/src/knowledge/LogosKnowledgeClient.ts`, `apps/server/src/knowledge/LogosKnowledgeTransport.test.ts`
- `75eaefa249` fix(server): generation-scoped Logos credentials and complete search validation (5 files): `apps/server/src/knowledge/LogosKeychainEvidence.test.ts`, `apps/server/src/knowledge/LogosKnowledgeClient.test.ts`, `apps/server/src/knowledge/LogosKnowledgeClient.ts`, `apps/server/src/knowledge/LogosKnowledgeTransport.test.ts`, `packages/contracts/src/knowledge.ts`
- `198193ab70` fix(server): single lifecycle state for Logos credentials (3 files): `apps/server/src/knowledge/LogosKnowledgeClient.test.ts`, `apps/server/src/knowledge/LogosKnowledgeClient.ts`, `apps/server/src/knowledge/LogosKnowledgeParity.test.ts`
- `bbbec64509` fix(server): coherent Logos credential lifecycle and shared transport bounds (4 files): `apps/server/src/knowledge/LogosKnowledgeClient.test.ts`, `apps/server/src/knowledge/LogosKnowledgeClient.ts`, `apps/server/src/knowledge/LogosKnowledgeTransport.test.ts`, `packages/contracts/src/knowledge.ts`
- `071e418a8d` fix(server): narrow owned flight type in renewal finally (1 file): `apps/server/src/knowledge/LogosKnowledgeClient.ts`
- `e6c25e949b` fix(server): always complete owned renewal flight; shared transport bounds (2 files): `apps/server/src/knowledge/LogosKnowledgeClient.test.ts`, `apps/server/src/knowledge/LogosKnowledgeClient.ts`
- `1bafa7d496` feat(web): transient knowledge surface state machine (fixture-ready) (2 files): `apps/web/src/knowledge/knowledgeSurface.test.ts`, `apps/web/src/knowledge/knowledgeSurface.ts`
- `c806058c83` fix(web): explicit expiry and request ordering in knowledge surface (2 files): `apps/web/src/knowledge/knowledgeSurface.test.ts`, `apps/web/src/knowledge/knowledgeSurface.ts`
- `31817d6f2d` fix(web): absolute freshness deadline in knowledge surface (2 files): `apps/web/src/knowledge/knowledgeSurface.test.ts`, `apps/web/src/knowledge/knowledgeSurface.ts`
- `7b3a4d1242` fix(web): absolute monotonic freshness deadline in knowledge surface (2 files): `apps/web/src/knowledge/knowledgeSurface.test.ts`, `apps/web/src/knowledge/knowledgeSurface.ts`
- `ca172c8d71` feat(server): knowledge RPC with local-owner session boundary (11 files): `apps/server/integration/wireTransferBenchmark.integration.test.ts`, `apps/server/src/auth/RpcAuthorization.test.ts`, `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/observability/RpcInstrumentation.ts`, `apps/server/src/ws.test.ts`, `apps/server/src/ws.ts`, `apps/web/src/knowledge/knowledgeSurface.ts`, `packages/contracts/src/auth.ts`, `packages/contracts/src/clientRpcPermissions.ts`, `packages/contracts/src/knowledge.ts`, `packages/contracts/src/rpc.ts`
- `98e96675f7` fix(server): require desktop-bootstrap provenance for knowledge RPC (6 files): `apps/server/src/auth/PairingGrantStore.test.ts`, `apps/server/src/auth/PairingGrantStore.ts`, `apps/server/src/auth/RpcAuthorization.test.ts`, `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/ws.test.ts`, `apps/server/src/ws.ts`
- `dcc7662ece` feat(web): knowledge search dialog over the transient surface (17 files): `apps/web/src/components/ChatView.tsx`, `apps/web/src/components/chat/ChatHeader.tsx`, `apps/web/src/knowledge/KnowledgeDialog.browser.test.tsx`, `apps/web/src/knowledge/KnowledgeDialog.tsx`, `apps/web/src/knowledge/knowledgeCommands.ts`, `apps/web/src/knowledge/useKnowledgeSurface.ts`, `apps/web/src/i18n/translations/*.json` (11)
- `c2cd004e51` fix(web): request-start freshness, connection/permission invalidation, re-pairing recovery (17 files): `apps/web/src/knowledge/KnowledgeDialog.browser.test.tsx`, `apps/web/src/knowledge/KnowledgeDialog.tsx`, `apps/web/src/knowledge/knowledgeSurface.test.ts`, `apps/web/src/knowledge/knowledgeSurface.ts`, `apps/web/src/knowledge/useKnowledgeSurface.browser.test.tsx`, `apps/web/src/knowledge/useKnowledgeSurface.ts`, `apps/web/src/i18n/translations/*.json` (11)
- `56911910c4` fix(web): gate knowledge content synchronously; stale poll cannot block polling (4 files): `apps/web/src/knowledge/knowledgeSurface.test.ts`, `apps/web/src/knowledge/knowledgeSurface.ts`, `apps/web/src/knowledge/useKnowledgeSurface.browser.test.tsx`, `apps/web/src/knowledge/useKnowledgeSurface.ts`

#### Contracts (workspace context, thread capabilities) (1)

- `0486c0f2b0` feat: add typed workspace contexts and server-owned thread capabilities (80 files): `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/mcp/McpToolAccess.test.ts`, `apps/server/src/mcp/McpToolAccess.testkit.ts`, `apps/server/src/mcp/McpToolAccess.ts`, `apps/server/src/mcp/toolkits/device/handlers.ts`, `apps/server/src/mcp/toolkits/preview/handlers.ts`, `apps/server/src/mcp/toolkits/pullRequests/handlers.ts`, `apps/server/src/mcp/toolkits/worktree/handlers.ts`, `apps/server/src/observability/RpcInstrumentation.ts`, `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`, `apps/server/src/orchestration-v2/CheckpointCaptureService.ts`, `apps/server/src/orchestration-v2/ProjectCommands.test.ts`, `apps/server/src/orchestration-v2/ProjectCommands.ts`, `apps/server/src/orchestration-v2/ProjectStore.ts`, `apps/server/src/orchestration-v2/RuntimePolicy.test.ts`, `apps/server/src/orchestration-v2/RuntimePolicy.ts`, `apps/server/src/orchestration-v2/ThreadCapabilitiesService.test.ts`, `apps/server/src/orchestration-v2/ThreadCapabilitiesService.ts`, `apps/server/src/orchestration-v2/ThreadLaunchService.test.ts`, `apps/server/src/orchestration-v2/ThreadLaunchService.ts`, `apps/server/src/orchestration-v2/ThreadManagementService.ts`, `apps/server/src/orchestration-v2/ThreadTitleRegenerationService.test.ts`, `apps/server/src/orchestration-v2/http.ts`, `apps/server/src/orchestration-v2/runtimeLayer.ts`, `apps/server/src/persistence/Migrations.ts`, `apps/server/src/persistence/Migrations/134_ProjectionProjectsKind.ts`, `apps/server/src/project/ManagedProjectFolders.ts`, `apps/server/src/project/ProjectMutation.ts`, `apps/server/src/project/ProjectService.ts`, `apps/server/src/workspace/TaskFolders.testkit.ts`, `apps/server/src/workspace/WorkspaceFolders.test.ts`, `apps/server/src/ws.ts`, `apps/web/src/components/BranchToolbar.logic.test.ts`, `apps/web/src/components/BranchToolbar.logic.ts`, `apps/web/src/components/ChatView.tsx`, `apps/web/src/components/CommandPalette.tsx`, `apps/web/src/components/Sidebar.tsx`, `apps/web/src/components/chat/ChatHeader.tsx`, `apps/web/src/components/chat/useChatTerminalActions.ts`, `apps/web/src/components/sidebar/SidebarThreadHeader.tsx`, `apps/web/src/hooks/usePersonalProject.ts`, `docs/architecture/praxis-rebaseline/baseline.md`, `packages/client-runtime/src/state/models.ts`, `packages/client-runtime/src/state/projectCommands.ts`, `packages/client-runtime/src/state/projects.ts`, `packages/contracts/src/applicationEvent.ts`, `packages/contracts/src/index.ts`, `packages/contracts/src/orchestrationProject.ts`, `packages/contracts/src/orchestrationV2.ts`, `packages/contracts/src/orchestrationV2ShellWire.ts`, `packages/contracts/src/project.ts`, `packages/contracts/src/rpc.ts`, `packages/contracts/src/workspaceContext.test.ts`, `packages/contracts/src/workspaceContext.ts`, `packages/provider-acp/src/server/adapter.ts`, `packages/provider-acp/src/server/clientPolicy.test.ts`, `packages/provider-acp/src/server/clientPolicy.ts`, `packages/provider-core/src/server/ProviderAdapter.ts`, `apps/mobile/src/i18n/translations/*.json` (11), `apps/web/src/i18n/translations/*.json` (11)

#### Runtime policy and authorization (3)

- `78a90a06fb` fix(server): fail closed on workspace authorization and restricted execution (6 files): `apps/server/src/orchestration-v2/RuntimePolicy.test.ts`, `apps/server/src/orchestration-v2/RuntimePolicy.ts`, `apps/server/src/orchestration-v2/ThreadCapabilitiesService.test.ts`, `apps/server/src/orchestration-v2/ThreadCapabilitiesService.ts`, `apps/server/src/ws.ts`, `packages/contracts/src/workspaceContext.ts`
- `ee8f4c8489` fix(server): consistent archived/deleted authorization and verified replay binding (5 files): `apps/server/src/orchestration-v2/RuntimePolicy.test.ts`, `apps/server/src/orchestration-v2/RuntimePolicy.ts`, `apps/server/src/orchestration-v2/ThreadCapabilitiesService.test.ts`, `apps/server/src/orchestration-v2/ThreadCapabilitiesService.ts`, `apps/server/src/ws.ts`
- `b142dfba6d` fix(orchestration): require an existing project for thread.create (1 file): `apps/server/src/orchestration-v2/Orchestrator.ts`

#### Desktop identity, userdata, isolation and model manifest (2)

- `42b6abdd3e` chore: isolate development runtime, credentials and upstream services (23 files): `.env.example`, `.gitignore`, `apps/desktop/scripts/electron-launcher.mjs`, `apps/desktop/src/app/DesktopAppIdentity.test.ts`, `apps/desktop/src/app/DesktopAppIdentity.ts`, `apps/desktop/src/app/DesktopConfig.ts`, `apps/desktop/src/app/DesktopEnvironment.ts`, `apps/desktop/src/app/DesktopUserData.test.ts`, `apps/desktop/src/app/DesktopUserData.ts`, `apps/server/src/provider/ModelManifest.ts`, `apps/server/src/telemetry/AnalyticsService.test.ts`, `apps/server/src/telemetry/AnalyticsService.ts`, `apps/web/tsconfig.json`, `docs/architecture/praxis-rebaseline/07-branding-and-distribution.md`, `docs/architecture/praxis-rebaseline/09-roadmap-and-acceptance.md`, `docs/architecture/praxis-rebaseline/baseline.md`, `mise.toml`, `scripts/dev-runner.test.ts`, `scripts/dev-runner.ts`, `scripts/lib/praxis-dev-isolation.test.ts`, `scripts/lib/praxis-dev-isolation.ts`, `scripts/lib/public-config.test.ts`, `scripts/lib/public-config.ts`
- `495d956a48` fix(scripts): reject unsafe Praxis dev isolation paths canonically (7 files): `packages/shared/package.json`, `packages/shared/src/praxisIsolation.test.ts`, `packages/shared/src/praxisIsolation.ts`, `scripts/dev-runner.test.ts`, `scripts/dev-runner.ts`, `scripts/lib/praxis-dev-isolation.test.ts`, `scripts/lib/praxis-dev-isolation.ts`

#### Other: tests (5)

- `ad57f6fd3a` test: establish workspace compatibility and backend authorization regression baseline (3 files): `apps/server/src/auth/WorkspaceAuthorization.regression.test.ts`, `apps/server/src/project/WorkspaceCompatibility.regression.test.ts`, `packages/contracts/src/orchestrationV2ShellWire.test.ts`
- `745b69cc3a` test(server): complete ProjectStore mock in ws layer tests (1 file): `apps/server/src/ws.test.ts`
- `3dc9b143d1` test(server): seed projection projects in orchestration fixtures (5 files): `apps/server/src/orchestration-v2/Orchestrator.control-reads.test.ts`, `apps/server/src/orchestration-v2/Orchestrator.receipt-race.test.ts`, `apps/server/src/orchestration-v2/runtimeLayer.test.ts`, `apps/server/src/orchestration-v2/testkit/ProviderReplayHarness.ts`, `apps/server/src/provider/agentContextBudget.json`
- `c98c5b7ccc` test(server): cover deleted-project refusal and receipt replay (1 file): `apps/server/src/orchestration-v2/runtimeLayer.test.ts`
- `a7eb54ce18` test(server): update agent context budget to measured MCP tool list (1 file): `apps/server/src/provider/agentContextBudget.json`

#### Other: dependencies (1)

- `35ba6ac471` fix(deps): pin Astro peers to locked versions for patch check (2 files): `pnpm-lock.yaml`, `pnpm-workspace.yaml`

#### Other: docs (3)

- `a13e2be30b` docs: rebaseline Techne as the unified Praxis user experience (11 files): `docs/README.md`, `docs/architecture/praxis-rebaseline/01-inventory.md`, `docs/architecture/praxis-rebaseline/02-responsibilities.md`, `docs/architecture/praxis-rebaseline/03-ux-architecture.md`, `docs/architecture/praxis-rebaseline/04-logos-integration.md`, `docs/architecture/praxis-rebaseline/05-agora-integration.md`, `docs/architecture/praxis-rebaseline/06-providers-and-platform.md`, `docs/architecture/praxis-rebaseline/07-branding-and-distribution.md`, `docs/architecture/praxis-rebaseline/08-data-security-and-migration.md`, `docs/architecture/praxis-rebaseline/09-roadmap-and-acceptance.md`, `docs/architecture/praxis-rebaseline/README.md`
- `8c9b15c203` docs: record owner decisions and revise rebaseline gates (9 files): `docs/architecture/praxis-rebaseline/00-owner-decisions.md`, `docs/architecture/praxis-rebaseline/02-responsibilities.md`, `docs/architecture/praxis-rebaseline/04-logos-integration.md`, `docs/architecture/praxis-rebaseline/05-agora-integration.md`, `docs/architecture/praxis-rebaseline/06-providers-and-platform.md`, `docs/architecture/praxis-rebaseline/07-branding-and-distribution.md`, `docs/architecture/praxis-rebaseline/08-data-security-and-migration.md`, `docs/architecture/praxis-rebaseline/09-roadmap-and-acceptance.md`, `docs/architecture/praxis-rebaseline/README.md`
- `3a079a229a` docs: record Slice 0 baseline and link implementation issues (3 files): `docs/architecture/praxis-rebaseline/09-roadmap-and-acceptance.md`, `docs/architecture/praxis-rebaseline/README.md`, `docs/architecture/praxis-rebaseline/baseline.md`

`42b6abdd3e` is also the only commit in the model manifest group: it makes `ModelManifest.ts` stay on the bundled manifest when isolated.

### Merge commits (18)

Only `9eebd191e7` contains a hand resolution, in `packages/contracts/src/index.ts`.

- `97dd495b93` Merge pull request #3 from berniemackie97/docs/praxis-rebaseline
- `fbaec3e258` Merge pull request #9 from berniemackie97/chore/isolate-dev-runtime
- `425ba160a2` Merge main into test/workspace-compatibility-baseline after #9
- `005896339a` Merge pull request #10 from berniemackie97/test/workspace-compatibility-baseline
- `5b56a823f0` Merge main into feat/workspace-context-capabilities after #9 and #10
- `d6bca5a062` Merge pull request #11 from berniemackie97/feat/workspace-context-capabilities
- `9eebd191e7` Merge main into feat/logos-knowledge-client after #11
- `33027c0f38` Merge remediation branch for review stack
- `150a20023b` Merge remediation for review stack
- `ed11502cc9` Merge pull request #16 from berniemackie97/fix/workspace-baseline-regressions
- `a5976e9714` Merge main (remediation) into knowledge client
- `4b39885faf` Merge main into knowledge surface prep
- `242268021c` Merge pull request #12 from berniemackie97/feat/logos-knowledge-client
- `6633c1b76e` Merge main (knowledge client) into knowledge surface prep
- `8c2eb8ee95` Merge pull request #15 from berniemackie97/feat/knowledge-surface-prep
- `75217008c5` Merge pull request #18 from berniemackie97/feat/knowledge-rpc-surface
- `aa743b3d8a` Merge pull request #19 from berniemackie97/feat/knowledge-desktop-ui
- `fb9cf369dd` Merge pull request #20 from berniemackie97/fix/knowledge-surface-acceptance

## 3. Rename and rebrand inventory

Counts are over `main`, excluding `.repos/` and `pnpm-lock.yaml`.

### T3 identity still present

| Pattern                             | Files | Lines  | Class                                                                   |
| ----------------------------------- | ----- | ------ | ----------------------------------------------------------------------- |
| `@t3tools/` package scope           | 5,111 | 12,773 | Load-bearing: module resolution for 47 workspace packages               |
| `T3 Code`                           | 814   | 4,758  | Mostly cosmetic; load-bearing where it names a profile directory or app |
| `T3CODE_*` (174 distinct variables) | 280   | 1,206  | Load-bearing: runtime configuration                                     |
| `pingdotgg`                         | 170   | 672    | Mixed: model manifest, triage playbook, release sources, links          |
| `t3.codes`                          | 141   | 291    | Mixed: service hosts and links                                          |
| `.t3` paths                         | 119   | 306    | Load-bearing: live data root                                            |
| `com.t3tools`                       | 117   | 217    | Load-bearing: OS identity                                               |
| `t3code://` schemes                 | 40    | 117    | Load-bearing: deep links and sign-in return                             |
| `t3.chat`                           | 19    | 36     | Mostly cosmetic; default host in the relay                              |

### Praxis and Techne identity added

`praxis` or `techne`, ignoring case, appears on 339 lines in 53 files. Upstream had none at the merge base, so the fork added all of them.

| Name                                                                                                                              | Where                                                                        | Class                                                           |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `<repoRoot>/.praxis-dev` dev data root                                                                                            | `scripts/dev-runner.ts`, `scripts/lib/praxis-dev-isolation.ts`, `.gitignore` | **Load-bearing** (runtime)                                      |
| `PRAXIS_DEV_ISOLATED`                                                                                                             | dev runner, `public-config.ts`, `ModelManifest.ts`, `electron-launcher.mjs`  | **Load-bearing** (runtime)                                      |
| `T3CODE_DESKTOP_USER_DATA_DIR`                                                                                                    | desktop config and user-data resolution                                      | **Load-bearing** (identity); upstream now has the same variable |
| `T3CODE_DESKTOP_RUNTIME_NAME` = `Praxis Techne Dev`                                                                               | desktop identity                                                             | **Load-bearing** (Keychain namespace)                           |
| `dev.praxis.techne.<repo folder>` bundle ID                                                                                       | `praxis-dev-isolation.ts`                                                    | **Load-bearing** (OS identity)                                  |
| `dev.praxis.techne.logos-knowledge` Keychain service                                                                              | `LogosKnowledgeClient.ts`                                                    | **Load-bearing** (credentials)                                  |
| `T3CODE_SKIP_PROTOCOL_REGISTRATION`, `T3CODE_DISABLE_REMOTE_MODEL_MANIFEST`                                                       | desktop launcher, model manifest                                             | **Load-bearing** (runtime)                                      |
| `X-Praxis-Contract` header and `https://praxis.local/problems/*`                                                                  | Logos client, `contracts/knowledge.ts`                                       | **Load-bearing** (wire contract)                                |
| `@t3tools/shared/praxisIsolation` export                                                                                          | `packages/shared/package.json`                                               | **Load-bearing** (build)                                        |
| Empty telemetry key and host defaults                                                                                             | `AnalyticsService.ts`                                                        | **Load-bearing** (no upstream telemetry)                        |
| Commented-out upstream services                                                                                                   | `.env.example`                                                               | **Load-bearing** when copied to `.env`                          |
| `PRAXIS_DEV_HOME`, `PRAXIS_KEYCHAIN_EVIDENCE`, `PRAXIS_KNOWLEDGE_FIXTURES`, `PRAXIS_LOGOS_FIXTURE_ROOT`, `PRAXIS_LOGOS_SYNTHETIC` | tests and scripts                                                            | Test only                                                       |
| "Pair Techne with Logos…"                                                                                                         | `KnowledgeDialog.tsx`, 11 catalogs                                           | Cosmetic; owner decision 12 says this should read Praxis        |
| `docs/architecture/praxis-rebaseline/` and `docs/README.md`                                                                       | docs                                                                         | Cosmetic                                                        |
| Wordmarks and icons                                                                                                               | none changed                                                                 | Not started                                                     |

Two corrections to common assumptions:

- The dev data root is `<repoRoot>/.praxis-dev`, not `~/.praxis-dev`. No code refers to the home-directory form.
- Because the bundle ID uses the folder name, and the Logos Keychain account is a hash of the state directory, this new `Praxis-frontend` checkout gets a new bundle ID and needs to be paired with Logos again.

### T3 identity that a rebrand must replace

| Surface                                      | Source                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| App ID, Linux desktop files, window class    | `scripts/build-desktop-artifact.ts`, `DesktopEnvironment.ts`, `DesktopEarlyElectronStartup.ts` |
| `t3code` and `t3code-dev` schemes            | `ElectronProtocol.ts`, `electron-launcher.mjs`, `apps/mobile/app.config.ts`                    |
| `~/.t3` root and `t3code-v2` profile         | `DesktopStatePaths.ts`, `DesktopUserData.ts`, `scripts/dev-runner.ts`                          |
| `com.t3tools.t3code.service` launchd label   | `apps/server/src/cloud/bootService.ts`                                                         |
| Managed policy identifiers                   | `policyTemplates.ts`, `managedPolicyFile.ts`                                                   |
| Default hosted app `app.t3.codes`            | `packages/shared/src/connectAuth.ts`, `cloud/publicConfig.ts`, `providerAuthReturnUrl.ts`      |
| Remote model manifest on upstream GitHub     | `ModelManifest.ts`                                                                             |
| Triage playbook fetched from upstream GitHub | `triage/triagePrompt.ts`                                                                       |
| Install scripts and CLI text                 | `cli/install.ts`, `servicePreflight.ts`, `InstallT3Commands.tsx`                               |
| Mobile bundle IDs, Expo project, app links   | `apps/mobile/app.config.ts`, `apps/web/public/.well-known/`                                    |

The isolation that disables auto-update and the remote manifest is applied only by `scripts/dev-runner.ts`. A packaged build of this fork does not get it.

## 4. Upstream commits since the merge base

Grouped by commit scope, or by the directory with the most changed files when there is no scope. `fix` is the correctness column.

| Area           | fix  | perf | feat | refactor | test | chore | ci  | docs | revert | other | Total |
| -------------- | ---- | ---- | ---- | -------- | ---- | ----- | --- | ---- | ------ | ----- | ----- |
| server/shared  | 1136 | 308  | 36   | 6        | 27   | 6     | 0   | 0    | 0      | 2     | 1521  |
| web/client     | 1476 | 248  | 53   | 4        | 20   | 0     | 1   | 0    | 5      | 0     | 1807  |
| mobile         | 247  | 12   | 37   | 2        | 4    | 3     | 2   | 0    | 2      | 0     | 309   |
| desktop        | 76   | 9    | 5    | 0        | 1    | 0     | 0   | 0    | 0      | 0     | 91    |
| providers      | 129  | 6    | 5    | 2        | 10   | 0     | 0   | 0    | 0      | 0     | 152   |
| deps           | 0    | 0    | 0    | 0        | 0    | 1     | 0   | 0    | 0      | 0     | 1     |
| infra/relay/ci | 31   | 25   | 5    | 1        | 1    | 9     | 3   | 0    | 0      | 1     | 76    |
| docs           | 1    | 0    | 1    | 0        | 0    | 0     | 0   | 4    | 0      | 0     | 6     |
| **Total**      | 3096 | 608  | 142  | 15       | 63   | 19    | 6   | 4    | 7      | 3     | 3963  |

| Requested class                | Where to look                                                                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security                       | No upstream commit is labelled as a security fix. The relevant ones are listed below; this was a subject and path search, not an audit of every diff |
| Correctness                    | The `fix` column                                                                                                                                     |
| Server, web, mobile, providers | The matching rows                                                                                                                                    |
| Deps                           | 35 commits change `pnpm-workspace.yaml` or `patches/`; see [appendix C](#appendix-c-dependency-infrastructure-and-docs-commits)                      |
| Infra and docs                 | 76 and 6 commits; see appendix C                                                                                                                     |

Security-relevant commits:

- `200e36b997` hardens pairing, sessions, OAuth and checkpoint restore.
- `2a747b3af6` fixes quoting in generated PowerShell commands.
- `4cca992e4f` moves Electron from 44.10.1 to 44.12.2.
- `04c911946d` stops mobile Nitro deep links accepting injected parameters.
- `af6f625d28` shows real paths and commands in approval cards.
- `7eb91c3ad8` **widens access**: linked environments are always on unless a managed policy disables them. In the fork they default to off.
- `41b0bcbbe1` **widens access**: provider processes can receive a repository's GitHub token.
- `7198bdf27e` **widens access**: the desktop app can load a custom frontend from a folder or dev server.

### Conflict-risk and branding flags

- 608 commits touch a file the fork also modified; 481 of them touch something other than translation catalogs. They are listed by file in [appendix A](#appendix-a-upstream-commits-touching-fork-modified-files).
- 105 commits add T3 names, T3 hosts or T3 service keys on balance. 72 of them do so in product or tooling files; see [appendix B](#appendix-b-upstream-commits-adding-t3-identity).
- The most intrusive are the T3 Connect first-run sign-in steps (`337024ecfd`, `0eba1f173c`), agent feedback available by default (`d81faae746`) and the widget family.
- Upstream's `.env.example` and `AnalyticsService.ts` still contain live T3 values. Git keeps the fork's version of both in the simulated merge, but choosing "theirs" by mistake would restore upstream telemetry.

The full list is not copied here. Use `git log --oneline main..v0.1.17`.

## 5. What to take

**Recommendation: merge the two release tags.** A merge brings in every commit, so the lists below have two uses: the must-have list is the fallback if the merge is postponed, and the skip list is what to leave disabled or unconfigured after the merge.

"Alone on fork main" is a simulated single-commit cherry-pick. Only 12 of 24 must-haves apply cleanly by themselves, and clean does not mean tested.

Everything not listed has a group disposition:

| Group                                                              | Disposition                                                                |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Other server, web, desktop and provider fixes and performance work | Nice: take through the tag merges, never one by one                        |
| Mobile and mobile Nitro                                            | Nice: take through the merge; no separate effort until Praxis ships mobile |
| Relay, marketing, release and CI                                   | Skip: leave the code in place, do not deploy or enable it                  |
| 41 commits after `v0.1.17`                                         | Skip for now: they arrive with the next tag                                |

### Must-have (24)

| Commit       | Release | Alone on fork main | Subject                                                                                                      | Reason                                                                                                                          |
| ------------ | ------- | ------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `4cca992e4f` | v0.1.17 | 1 code conflict    | perf(desktop): skip unchanged SQLite expression index writes with Electron 44.12.2 (#56066)                  | Electron 44.10.1 to 44.12.2; the fork otherwise ships an older Chromium. Not checked against advisories                         |
| `200e36b997` | v0.1.16 | 2 code conflicts   | fix: close races and validation gaps found by tear simulation testing (#53062)                               | Closes races and validation gaps in pairing, sessions, OAuth and checkpoint restore; overlaps the fork's `PairingGrantStore.ts` |
| `2a747b3af6` | v0.1.17 | clean              | fix(provider-core): Windows provider update commands escape every PowerShell single-quote character (#57926) | One-line quoting fix for generated PowerShell update commands (injection hardening)                                             |
| `af6f625d28` | v0.1.16 | clean              | fix(acp): show file paths and commands in approval cards instead of generic summaries (#49833)               | Approval cards show the real path and command, so the user approves what will run                                               |
| `586c0fcf58` | v0.1.17 | 3 code conflicts   | fix(server): Stop clears approvals when the provider turn ends (#54073)                                      | Stop clears approvals left pending by an ended provider turn                                                                    |
| `c2c02575a1` | v0.1.16 | clean              | fix(server): deleting a thread keeps a worktree another thread uses inside it (#50790)                       | Data loss: deleting a thread removed a worktree another thread was using                                                        |
| `8308bf4e07` | v0.1.16 | 2 code conflicts   | fix(server): deleting a thread keeps a worktree another thread uses through a symlink (#53454)               | Same data-loss class, through a symlink                                                                                         |
| `ebfda207d7` | v0.1.16 | 1 code conflict    | fix(server): deleting a thread keeps a worktree a linked project folder still uses (#52116)                  | Same data-loss class, for linked project folders                                                                                |
| `563a6821b7` | v0.1.16 | 3 code conflicts   | fix(server): a worktree removal that fails partway loses nothing (#53508)                                    | A worktree removal that fails partway no longer loses files                                                                     |
| `4d3880a8d5` | v0.1.17 | 3 code conflicts   | fix(server): project delete refuses threads its confirm did not count (#56181)                               | Project delete refuses threads the confirmation did not count                                                                   |
| `335a33ed70` | v0.1.17 | clean              | fix(server): refuse unsupported databases before writing to them (#54688)                                    | Refuses unsupported databases before writing to them. See the migration 134 risk                                                |
| `f307d7f133` | v0.1.17 | 3 code conflicts   | fix(server): keep rollback backups and reduce migration memory use (#57965)                                  | Keeps rollback backups during migration and lowers memory use                                                                   |
| `45b14b7014` | v0.1.17 | 1 code conflict    | fix(server): prevent out-of-memory crashes when switching providers on long threads (#59133)                 | Out-of-memory crash when switching providers on long threads                                                                    |
| `103f22442c` | v0.1.17 | clean              | fix(shared): long runs of "]" no longer freeze the server during Find in thread (#54811)                     | Long runs of `]` froze the server in Find in thread                                                                             |
| `9856991e89` | v0.1.16 | clean              | fix(shared): stop unclosed bracket math from crashing at whitespace EOF (#52925)                             | Crash on unclosed bracket math at end of input                                                                                  |
| `645bb86932` | v0.1.16 | clean              | fix(server): content search during index warmup no longer loads huge files into memory (#52888)              | Content search loaded huge files into memory during index warmup                                                                |
| `34b5f5711e` | v0.1.16 | clean              | fix(server): worktree checkout no longer hangs on large diffs (#51904)                                       | Worktree checkout hung on large diffs                                                                                           |
| `e9eb84cf3f` | v0.1.17 | clean              | fix(server): a process that survives SIGKILL no longer hangs its timeout (#54384)                            | A process that survives SIGKILL hung its own timeout                                                                            |
| `194c4ca3c9` | v0.1.16 | clean              | fix(codex): a stray stdout line no longer kills the shared app-server connection (#52479)                    | A stray stdout line killed the shared Codex connection                                                                          |
| `dd711edf82` | v0.1.17 | 4 code conflicts   | fix(server): Claude turns start without an MCP server that never finishes connecting (#56283)                | Claude turns never started when an MCP server did not finish connecting                                                         |
| `82509d4f59` | v0.1.17 | 1 code conflict    | fix(server): closing a desktop Browser tab during a window reload no longer crashes the backend (#56292)     | Closing a desktop Browser tab during reload crashed the backend                                                                 |
| `1235b0cbba` | v0.1.16 | clean              | fix(server): stop killing LaunchServices macOS apps when a Claude CLI exits (#53073)                         | Exiting a Claude CLI killed unrelated macOS apps                                                                                |
| `f69601c98b` | v0.1.16 | 1 code conflict    | fix(client-runtime): reconnecting with thousands of threads no longer freezes the app (#51628)               | Reconnecting with thousands of threads froze the client                                                                         |
| `77c017e93c` | v0.1.16 | clean              | fix(contracts): images in deeply nested workspace folders open instead of crashing the thread (#52403)       | Images in deeply nested folders crashed the thread view                                                                         |

### Nice (22)

| Commit       | Release | Alone on fork main          | Subject                                                                                               | Reason                                                                                                     |
| ------------ | ------- | --------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `68e94006ff` | v0.1.17 | 100 code conflicts          | refactor(providers): drop the obsolete V2 suffix from adapters (#55591)                               | Structural: drops the V2 suffix from adapters. Merge only                                                  |
| `63e468df07` | v0.1.17 | 112 code conflicts          | test(server): lift stories/, replays/, testkit/, and benchmarks/ to apps/server root (#55708)         | Structural: moves stories, replays, testkit and benchmarks to the server root. Merge only                  |
| `da1c492a3c` | v0.1.17 | 60 code + 11 i18n conflicts | refactor: move shared client code into packages and adopt it in apps/web (#58484)                     | Structural: moves shared client code into packages; adds upstream's own user-data override. Merge only     |
| `67f96926f1` | v0.1.16 | 35 code conflicts           | chore(lint): Effect rules in Oxlint, one suppression syntax, and no warnings (#53486)                 | Structural: Effect lint rules across 610 files. Merge only                                                 |
| `109b4f4f89` | v0.1.17 | 24 code conflicts           | perf(server): lazily load migrations, CLI subcommands, markdown, YAML, and Intl on cold boot (#57461) | Faster cold boot; makes migrations lazy, so the fork's entry must change shape. Merge only                 |
| `9da412e92e` | v0.1.17 | 87 code conflicts           | perf(server): load provider adapters and SDKs on first use (#50768)                                   | Loads provider SDKs on first use. Merge only                                                               |
| `41b0bcbbe1` | v0.1.17 | 5 code conflicts            | fix(agents): use the repository GitHub account in provider sessions (#21583)                          | Passes a repository's GitHub token to provider sessions; accept only with the no-access guard in section 6 |
| `226618c998` | v0.1.17 | clean                       | fix(server): refuse updates whose database backup cannot fit in btrfs metadata (#59121)               | Refuses updates whose database backup cannot fit on btrfs                                                  |
| `3794f6820d` | v0.1.16 | clean                       | fix(server): rolling back a Claude thread forgets auto-memory notes from removed turns (#51298)       | Rolling back a Claude thread forgets auto-memory from removed turns                                        |
| `a8448eff49` | v0.1.17 | 12 code conflicts           | fix(codex): remember approvals for built-in T3 tools across project threads (#56425)                  | Remembers approvals for built-in tools; check it against restricted threads first                          |
| `0c45b40c47` | v0.1.17 | 1 code conflict             | fix(server): apply device settings live and repair device folder permissions (#57306)                 | Device settings apply live and folder permissions are repaired                                             |
| `ed2fccbf22` | v0.1.16 | 1 code conflict             | fix(server): on Windows, ending an agent session also ends the processes it left running (#52705)     | Windows only: ends processes an agent session left running                                                 |
| `919deb0185` | v0.1.16 | 22 i18n conflicts           | fix(auth): report why environment access failed instead of "did not accept this device" (#49759)      | Explains why environment access failed                                                                     |
| `272152df31` | v0.1.17 | 1 code + 22 i18n conflicts  | fix(secrets): secret request cards support optional fields (#55648)                                   | Secret request cards support optional fields                                                               |
| `b8c023b5be` | v0.1.17 | 14 code + 11 i18n conflicts | feat(web): review pasted API keys inline and secure them together (#57906)                            | Detects pasted API keys and stores them as secrets; new RPC `secretsStorePasted`                           |
| `755b2db10f` | v0.1.16 | clean                       | feat(server): let external MCP clients force stop stuck runs (#50935)                                 | Adds `t3_thread_force_stop` for external MCP clients; needs a capability decision                          |
| `54795a9af0` | v0.1.17 | clean                       | fix(docs): pin Blume's MDX so lockfile-free installs pass the peer check (#54344)                     | Upstream's own Blume/MDX pin; should replace the fork's two Astro overrides                                |
| `04c911946d` | v0.1.17 | clean                       | fix(mobile-nitro): URL fragments no longer inject query parameters into deep links (#54338)           | Mobile Nitro deep links no longer accept injected query parameters; must-have if Praxis ships mobile       |
| `b3afee6948` | v0.1.16 | 1 code conflict             | feat(server): dictation cleans English transcripts with the Hex cleanup tagger (#53104)               | Better English dictation cleanup                                                                           |
| `cbbafdc59c` | v0.1.17 | 11 code + 22 i18n conflicts | feat: open threads at your last message (opt-in) (#54974)                                             | Opt-in: open threads at the last message                                                                   |
| `f301016c74` | v0.1.16 | 35 code + 11 i18n conflicts | feat(web): thread pop-outs open files, diffs and the terminal in their own window (#51939)            | Thread pop-outs open files, diffs and the terminal in their own window                                     |
| `5828375cee` | v0.1.17 | 13 code conflicts           | feat(pr): view GitHub artifacts alongside pull request changes (#56933)                               | GitHub artifacts beside pull request changes                                                               |

### Skip or keep disabled (16)

| Commit       | Release | Alone on fork main          | Subject                                                                                     | Reason                                                                                                                |
| ------------ | ------- | --------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `6209a302bb` | v0.1.17 | 12 code + 22 i18n conflicts | feat: agents can make phone Home Screen widgets (#56206)                                    | Phone Home Screen widgets: depends on an upstream-branded mobile app and adds three ungated MCP tools                 |
| `f74c481588` | v0.1.17 | 26 code conflicts           | feat: interactive Home Screen widgets (buttons, checklists, counters) (#56238)              | Interactive widgets: same reason                                                                                      |
| `c03c95b240` | v0.1.17 | 10 code + 22 i18n conflicts | feat: Add to Home Screen card for agent-made widgets (#56597)                               | Add-to-Home-Screen card: same reason                                                                                  |
| `6b9b8460a3` | v0.1.17 | not simulated               | feat(mobile-nitro): App Intents for Siri, Shortcuts and Spotlight on iOS (#56237)           | Siri and Shortcuts intents: T3-named and store-app only                                                               |
| `b99374db6e` | v0.1.17 | not simulated               | ci(mobile-nitro): attach a signed Nitro Android APK to nightly releases (#57005)            | Signed Nitro APK on nightly releases: upstream signing and distribution                                               |
| `3520bf5c44` | v0.1.16 | 22 i18n conflicts           | feat(connect): pair directly over T3 Connect so found routes survive relay outages (#51174) | Pairing over T3 Connect: depends on upstream's hosted relay                                                           |
| `337024ecfd` | v0.1.16 | not simulated               | feat(web): new desktop installs can sign in to T3 Connect first (#53061)                    | Offers T3 Connect sign-in on new desktop installs when cloud settings are configured                                  |
| `0eba1f173c` | v0.1.16 | not simulated               | feat(mobile): put T3 Connect sign-in on the welcome screen (#53908)                         | T3 Connect sign-in on the mobile welcome screen                                                                       |
| `7eb91c3ad8` | v0.1.16 | 6 code conflicts            | feat: linked environments are always on, out of Labs (#52140)                               | Linked environments change from an off-by-default Labs setting to always on; disable by managed policy until reviewed |
| `d81faae746` | v0.1.17 | not simulated               | feat: make agent feedback available by default when requested (#59791)                      | Agent feedback to the T3 team becomes available by default                                                            |
| `7198bdf27e` | v0.1.16 | not simulated               | feat(desktop): load a custom frontend from a build folder or Vite (#51214)                  | Custom desktop frontends: hold until the owner decides (section 8)                                                    |
| `2f622116cc` | v0.1.17 | 3 code conflicts            | chore(deps): bump Clerk, and every Clerk screen uses the iPhone Duo's side rail (#55499)    | Clerk upgrade: only matters with hosted identity                                                                      |
| `321ae585f7` | v0.1.16 | clean                       | fix(release): pick newest nightly by version and block stale release rollbacks (#49411)     | Upstream release and nightly selection                                                                                |
| `ee98fdcf3c` | v0.1.17 | not simulated               | feat(infra): seal Alchemy state secrets with AWS KMS (#56763)                               | Upstream relay state secrets on AWS KMS                                                                               |
| `b41e5d67f2` | v0.1.17 | not simulated               | feat(marketing): link the web app from the site header (#55267)                             | Marketing header link                                                                                                 |
| `3c490b591e` | v0.1.16 | not simulated               | feat(docs): simpler docs site layout, sidebar show more, and a redrawn diagram (#53154)     | T3 docs site layout and branding                                                                                      |

## 6. Conflicts

### Top risks

1. **Migration 134.** The fork has `134 ProjectionProjectsKind`; upstream has `134 RefreshLinkLabelSearchText` and continues to 164. Both release tags refuse a database whose recorded name differs (`skippedV2Migrations` in `v0.1.16`, `checkMigrationHistory` in `v0.1.17`). The archived `.praxis-dev/userdata/statev2.sqlite` does record the fork's 134, so this affects a real database. Proposed fix, not tested:
   - Renumber the fork migration to the next number after the target tag's last one (165 for `v0.1.17`), using upstream's lazy `() => import(...)` form.
   - The `v0.1.16` step needs an interim number, 136, which upstream then uses in `v0.1.17`. Use only a throwaway database between the two merges, and renumber to 165 in the second.
   - For an existing database, wait for the `v0.1.17` step, work on a copy and delete only the row `(134, 'ProjectionProjectsKind')` from `effect_sql_migrations`. The migrator then runs upstream's 134 onward. The fork migration checks for the column first, so running it again is safe.
   - The number will collide again at each sync. A high reserved number does not help, because the migrator skips every number below the highest recorded one. A separate fork migration table would solve it permanently.
2. **Server authorization (`ws.ts`, `RuntimePolicy.ts`, `McpToolAccess.ts`).** The fork adds 28 capability gates in `ws.ts`. Gates are opt-in per handler, so anything new from upstream is ungated. Review these seven new RPC methods: `homeWidgetsApplyEdits`, `homeWidgetsDelete`, `homeWidgetsSubscribe`, `issuesSummaries`, `pullRequestsArtifacts`, `secretsStorePasted`, `sourceControlPublishHost`. Review these new MCP tools: `t3_thread_force_stop`, `t3_thread_group`, `t3_widget_set`, `t3_widget_list`, `t3_widget_delete`. A restricted thread must also never receive the new provider `environment` value, which can hold `GH_TOKEN`.
3. **Structural refactors.** Adapters lose their `V2` suffix (`68e94006ff`), test kits move (`63e468df07`), shared client code moves into packages (`da1c492a3c`), and migrations and provider SDKs load lazily. These cause errors that git does not report as conflicts. The simulated merge leaves at least these broken imports:
   - `ThreadCapabilitiesService.test.ts` imports the removed `Adapters/ClaudeAdapterV2.ts`.
   - `usePersonalProject.ts` imports `m` from `~/i18n/messages`, which no longer exports it.
   - `ws.test.ts` uses a `SecretResolver` member that no longer exists under that name.
   - `ProviderReplayHarness.ts` is deleted upstream.
4. **Upstream services turning on.** Always-on linked environments and default agent feedback change default behaviour. The T3 Connect first-run step shows only when cloud settings are configured, so keep them unset. Knowledge RPC is meant for the local owner only, so re-test it against a linked environment.
5. **Desktop identity and user data.** Upstream added its own `T3CODE_DESKTOP_USER_DATA_DIR`. Keep upstream's implementation and the fork's runtime name, bundle ID and protocol rules. A mistake here could share a profile or Keychain namespace with an installed T3 Code.

### Matrix

Upstream changed 98 of the 110 upstream files the fork modified. 52 conflict in the simulated `v0.1.17` merge. None of the 39 files the fork added exists upstream.

| Fork-modified file                                                        | Upstream commits | Merge result | Resolution                                                                                                                                                                                            |
| ------------------------------------------------------------------------- | ---------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/i18n/translations/*.json` (11)                              | generated        | **conflict** | Take upstream, regenerate, then restore the 25 fork strings per locale from fork main.                                                                                                                |
| `apps/mobile/src/i18n/translations/*.json` (11)                           | generated        | **conflict** | Take upstream, regenerate, then restore the 1 fork string per locale.                                                                                                                                 |
| `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`            | 55               | **conflict** | Renamed to `ClaudeAdapter.ts`. Keep capability-derived disallowed tools and permission mode, keep the new upstream fields, and also gate the new `browserToolsAvailable` by `computerUse`.            |
| `apps/web/src/components/ChatView.tsx`                                    | 49               | **conflict** | One hunk: keep `effectiveCapabilities.computerUse` on `deviceAvailable` and add the upstream subagent props.                                                                                          |
| `pnpm-lock.yaml`                                                          | 44               | **conflict** | Take upstream, then regenerate with the package manager so only `@napi-rs/keyring` is added.                                                                                                          |
| `apps/web/src/components/Sidebar.tsx`                                     | 43               | **conflict** | Import-only; keep `usePersonalProject`, drop `useOrderWhileOpen` if unused.                                                                                                                           |
| `apps/server/src/persistence/Migrations.ts`                               | 37               | **conflict** | **Blocking.** Take upstream, then renumber the fork migration. See section 6, risk 1.                                                                                                                 |
| `apps/server/src/ws.ts`                                                   | 33               | **conflict** | **Security-sensitive.** 1,201 conflicting lines. Take upstream, then re-apply all 28 capability gates and the six fork methods. Review the seven new upstream methods.                                |
| `apps/server/src/orchestration-v2/runtimeLayer.test.ts`                   | 26               | **conflict** | Largest textual conflict (14 hunks, 6,738 lines). Upstream moved cases to stories and pruned the file (`9f49fdc79b`, 13,027 to 5,951 lines). Take upstream, then port only the fork capability cases. |
| `packages/provider-core/src/server/ProviderAdapter.ts`                    | 26               | **conflict** | Keep `capabilities` and the upstream `environment`. Use the renamed `ProviderAdapterRuntimeWorkspace`.                                                                                                |
| `apps/server/src/orchestration-v2/ThreadManagementService.ts`             | 23               | **conflict** | Import-only conflict; keep both lists.                                                                                                                                                                |
| `apps/server/src/provider/agentContextBudget.json`                        | 21               | **conflict** | Generated budget. Take upstream, then re-measure; do not sum by hand.                                                                                                                                 |
| `apps/server/src/orchestration-v2/ThreadLaunchService.test.ts`            | 17               | **conflict** | Take upstream, re-add fork project seeding.                                                                                                                                                           |
| `apps/server/src/orchestration-v2/ThreadLaunchService.ts`                 | 14               | **conflict** | Import-only conflict; keep both lists.                                                                                                                                                                |
| `apps/server/src/ws.test.ts`                                              | 13               | **conflict** | Keep both sides; `SecretResolver` is no longer exported under the name the fork test uses.                                                                                                            |
| `apps/server/src/mcp/toolkits/pullRequests/handlers.ts`                   | 10               | **conflict** | Mostly re-indentation by the fork. Take upstream, re-wrap each handler with the `pullRequests` capability.                                                                                            |
| `apps/server/src/orchestration-v2/runtimeLayer.ts`                        | 10               | **conflict** | Take upstream composition (`layerCore`), then re-add `layerThreadCapabilitiesService`.                                                                                                                |
| `apps/server/src/workspace/WorkspaceFolders.test.ts`                      | 8                | **conflict** | Take upstream, re-add `kind: "repository"` to the fixture.                                                                                                                                            |
| `apps/server/integration/wireTransferBenchmark.integration.test.ts`       | 7                | **conflict** | Moved to `apps/server/benchmarks/`. Take upstream, re-add the Logos client mock.                                                                                                                      |
| `apps/server/src/orchestration-v2/ThreadTitleRegenerationService.test.ts` | 5                | **conflict** | Take upstream, re-add `kind: "repository"` to the fixture.                                                                                                                                            |
| `apps/server/src/orchestration-v2/testkit/ProviderReplayHarness.ts`       | 4                | **conflict** | Deleted upstream (modify/delete). Accept the deletion; move the two fork lines to its replacement under `apps/server/testkit/`.                                                                       |
| `apps/web/src/components/chat/ChatHeader.tsx`                             | 4                | **conflict** | Keep both declarations.                                                                                                                                                                               |
| `apps/desktop/src/app/DesktopEnvironment.ts`                              | 3                | **conflict** | Same: upstream user-data field plus the fork `runtimeNameOverride`.                                                                                                                                   |
| `apps/server/src/orchestration-v2/RuntimePolicy.test.ts`                  | 3                | **conflict** | Keep both sides; rename the V2 identifiers.                                                                                                                                                           |
| `apps/server/src/orchestration-v2/RuntimePolicy.ts`                       | 3                | **conflict** | **Security-sensitive.** Return the no-access policy before upstream resolves `environment`, so a restricted thread never receives `GH_TOKEN`. Apply to both `resolve` and `layerWithOverride`.        |
| `apps/web/src/components/sidebar/SidebarThreadHeader.tsx`                 | 3                | **conflict** | Import-only; keep `MessageSquareIcon`, drop `HistoryIcon` if unused.                                                                                                                                  |
| `apps/desktop/scripts/electron-launcher.mjs`                              | 2                | **conflict** | Keep the fork bundle-id override and protocol skip. Take upstream `LAUNCHER_VERSION = 22`, then bump it because the fork changes launcher output.                                                     |
| `apps/server/src/mcp/McpToolAccess.ts`                                    | 2                | **conflict** | Combine: upstream passes `activeRunId` to the handler, the fork adds the capability check. Run the check first, then `handle(params, activeRunId)`.                                                   |
| `packages/client-runtime/src/state/projectCommands.ts`                    | 2                | **conflict** | Both sides added code at one spot; keep both.                                                                                                                                                         |
| `apps/desktop/src/app/DesktopConfig.ts`                                   | 1                | **conflict** | Both sides read `T3CODE_DESKTOP_USER_DATA_DIR`. Use upstream `userDataDirectoryOverride`, drop the fork duplicate, keep `runtimeNameOverride`.                                                        |
| `apps/desktop/src/app/DesktopUserData.ts`                                 | 1                | **conflict** | Take upstream. It honours the override only in development, which is how the fork uses it. Update the fork test to the new field name.                                                                |
| `apps/server/src/mcp/toolkits/worktree/handlers.ts`                       | 1                | **conflict** | Take the upstream `activeRunId` signature, keep the `worktrees` capability argument.                                                                                                                  |
| `apps/server/src/orchestration-v2/Orchestrator.ts`                        | 72               | auto         | Auto-merges over 72 upstream commits. Confirm `thread.create` still requires an existing project.                                                                                                     |
| `packages/provider-acp/src/server/adapter.ts`                             | 43               | auto         | Confirm both no-access file-system denials remain.                                                                                                                                                    |
| `packages/contracts/src/orchestrationV2.ts`                               | 40               | auto         | Keep `kind` and capability fields optional on the wire.                                                                                                                                               |
| `apps/server/src/server.ts`                                               | 19               | auto         | Keep the Logos and capability layers.                                                                                                                                                                 |
| `apps/server/src/orchestration-v2/Orchestrator.control-reads.test.ts`     | 15               | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `apps/web/src/components/CommandPalette.tsx`                              | 15               | auto         | Keep the knowledge and personal-conversation commands.                                                                                                                                                |
| `packages/shared/package.json`                                            | 15               | auto         | Keep the `./praxisIsolation` export.                                                                                                                                                                  |
| `pnpm-workspace.yaml`                                                     | 14               | auto         | Upstream now pins `blume@2.2.7>@astrojs/mdx`, so the two fork Astro overrides should be removable. Confirm with an install.                                                                           |
| `packages/contracts/src/rpc.ts`                                           | 10               | auto         | Keep the five knowledge methods and `projectsEnsurePersonal`.                                                                                                                                         |
| `apps/server/package.json`                                                | 7                | auto         | Keep `@napi-rs/keyring`.                                                                                                                                                                              |
| `apps/server/src/observability/RpcInstrumentation.ts`                     | 7                | auto         | Keep the knowledge method entries.                                                                                                                                                                    |
| `apps/server/src/project/ProjectService.ts`                               | 6                | auto         | Keep project `kind` handling alongside the upstream delete guard.                                                                                                                                     |
| `apps/server/src/auth/RpcAuthorization.ts`                                | 5                | auto         | Keep `isKnowledgeAuthorizedSession` and knowledge scopes; confirm every new RPC has a scope.                                                                                                          |
| `apps/web/src/components/BranchToolbar.logic.ts`                          | 5                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/client-runtime/src/state/models.ts`                             | 5                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `apps/server/src/orchestration-v2/http.ts`                                | 4                | auto         | Confirm the capability checks remain on every route.                                                                                                                                                  |
| `apps/server/src/workspace/TaskFolders.testkit.ts`                        | 4                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/contracts/src/orchestrationV2ShellWire.ts`                      | 4                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/contracts/src/project.ts`                                       | 4                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `apps/server/src/auth/RpcAuthorization.test.ts`                           | 3                | auto         | Keep both sides.                                                                                                                                                                                      |
| `apps/server/src/mcp/McpToolAccess.test.ts`                               | 3                | auto         | Keep both sides.                                                                                                                                                                                      |
| `apps/server/src/mcp/toolkits/device/handlers.ts`                         | 3                | auto         | Confirm the `computerUse` gates remain.                                                                                                                                                               |
| `apps/server/src/orchestration-v2/Orchestrator.receipt-race.test.ts`      | 3                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `apps/web/tsconfig.json`                                                  | 3                | auto         | Keep the isolation script entry.                                                                                                                                                                      |
| `packages/contracts/src/clientRpcPermissions.ts`                          | 3                | auto         | Keep knowledge permissions; review the new upstream methods.                                                                                                                                          |
| `apps/server/src/project/ManagedProjectFolders.ts`                        | 2                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `apps/web/src/components/BranchToolbar.logic.test.ts`                     | 2                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `apps/web/src/components/chat/useChatTerminalActions.ts`                  | 2                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/provider-acp/src/server/clientPolicy.test.ts`                   | 2                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/provider-acp/src/server/clientPolicy.ts`                        | 2                | auto         | Confirm the no-access check is still first in `acpOperationDisposition`.                                                                                                                              |
| `scripts/dev-runner.test.ts`                                              | 2                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `apps/desktop/src/app/DesktopAppIdentity.test.ts`                         | 1                | auto         | Keep both sides.                                                                                                                                                                                      |
| `apps/server/src/auth/PairingGrantStore.ts`                               | 1                | auto         | Overlaps `200e36b997`. Re-check desktop-bootstrap provenance, which authorizes knowledge RPC.                                                                                                         |
| `apps/server/src/mcp/McpToolAccess.testkit.ts`                            | 1                | auto         | Keep both sides.                                                                                                                                                                                      |
| `apps/server/src/orchestration-v2/CheckpointCaptureService.ts`            | 1                | auto         | Confirm the fork capability check still runs before capture.                                                                                                                                          |
| `apps/server/src/orchestration-v2/ProjectCommands.ts`                     | 1                | auto         | Keep the personal-project command.                                                                                                                                                                    |
| `apps/server/src/project/ProjectMutation.ts`                              | 1                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/client-runtime/src/state/projects.ts`                           | 1                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/contracts/src/applicationEvent.ts`                              | 1                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/contracts/src/auth.ts`                                          | 1                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/contracts/src/index.ts`                                         | 1                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/contracts/src/orchestrationProject.ts`                          | 1                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `packages/contracts/src/orchestrationV2ShellWire.test.ts`                 | 1                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `scripts/dev-runner.ts`                                                   | 1                | auto         | Confirm `applyPraxisDevIsolation` still runs last and seeding stays opt-in.                                                                                                                           |
| `scripts/lib/public-config.test.ts`                                       | 1                | auto         | Auto-merges. Review the result; keep the fork addition.                                                                                                                                               |
| `scripts/lib/public-config.ts`                                            | 1                | auto         | Confirm upstream service values are still stripped.                                                                                                                                                   |

Twelve fork-modified files are untouched upstream, including `AnalyticsService.ts`, `ModelManifest.ts`, `DesktopAppIdentity.ts`, `.env.example` and the preview tool handlers.

## 7. Sync runbook

Do the steps once for `v0.1.16` and again for `v0.1.17`, each on its own branch and pull request. The smaller first step lands before the adapter rename and test moves, so those are handled separately.

### Before starting

1. Get owner answers to decisions 1 to 4 in section 8.
2. Stop Praxis dev servers. Copy `.praxis-dev` somewhere safe. Never use a database from `~/.t3`.
3. Protect upstream and reuse conflict resolutions:

   ```bash
   git remote set-url --push upstream DISABLED
   git config rerere.enabled true
   git config merge.renameLimit 200000
   git fetch origin && git fetch upstream
   git status --short          # must be empty
   ```

   Never run `git push --tags`. The clone holds more than 1,000 upstream tags.

### Merge

1. Tag the rollback point and branch from `main`:

   ```bash
   git switch main && git pull --ff-only origin main
   git tag -a praxis/pre-sync-v0.1.16 -m "main before merging upstream v0.1.16"
   git switch -c sync/upstream-v0.1.16
   git merge --no-ff --no-commit v0.1.16
   ```

2. Resolve in this order, using the matrix:
   1. `packages/contracts`, `packages/shared`, `packages/provider-*`
   2. `Migrations.ts`, including the renumbering
   3. `RuntimePolicy.ts`, `McpToolAccess.ts`, MCP handlers, `ws.ts`, `runtimeLayer.ts`
   4. Claude adapter and launch services
   5. Desktop
   6. Web and `client-runtime`
   7. Tests
   8. Generated files: `pnpm-workspace.yaml`, then the lockfile, translation catalogs and context budget
3. For translation catalogs, take upstream's files, run the generator, then restore the fork's 25 web strings and 1 mobile string in every locale from the rollback tag. Do not merge the JSON by hand.
4. Compare each new upstream RPC method and MCP tool with the capability list and gate it or record why not.

### Rebrand

Upstream's text arrives as T3 Code in every merge. Put it back to Praxis before committing:

1. Where a conflict is only about the product name, take upstream's side. The next step renames it.
2. Run `node scripts/rebrand.ts`. It renames text people read in apps, packages and scripts, replaces
   upstream's mark in vector files, regenerates the translation catalogs and carries existing
   translations over to the reworded strings. It leaves comments, identifiers, recorded fixtures and
   other products such as T3 Chat alone. `scripts/lib/rebrand.ts` lists the exceptions with reasons.
3. If the merge touched an icon or a welcome image, run `vp run icons:render`, which draws them all
   from the Praxis mark.
   `assets/nightly/Assets.car` and `assets/prod/Assets.car` hold compiled icons that neither script
   can write. If the merge changed them, they carry upstream's logo into the macOS app: compile them
   again as [assets/README.md](../../assets/README.md) says.
4. If the merge changed `packages/shared/src/mobileTheme.ts`, run `vp run generate` in `apps/mobile`.
   Upstream's generated theme file has no entry for the Praxis theme's new variables.
5. Look for new links to upstream's repository or sites and point them at `PRAXIS_BRAND.urls` in
   `packages/shared/src/brand.ts`:

   ```bash
   git diff praxis/pre-sync-<version> -- apps packages scripts | grep -E '^\+.*(pingdotgg/t3code|t3\.codes)'
   ```

`scripts/lib/rebrand.test.ts` fails while any upstream name or mark is left. The plain-text
"unofficial fork" notice in About stays: [TRADEMARK.md](../../TRADEMARK.md) requires forks to say it.

### Conflicts git does not report

Git merges these without a conflict, and type checks pass:

- **Index rebuilds.** When an upstream migration adds an expression to an index, check the fork's own
  indexes in `PraxisMigrations` for the same query. `010_AgentProfileWorkflowStepIndex.ts` follows
  upstream's 176. Without it, a bot's conversation list parses every settled thread.
- **New tests that create a thread.** The fork refuses `thread.create` for an unknown project. Seed the
  project first, as the other tests in the file do.
- **Lost fork lines.** Compare the fork's own patch before and after the merge, file by file:
  `git diff <old-base> <old-main> -- <file>` against `git diff <new-tag> HEAD -- <file>`.

### Branding and isolation guard

Run this against the staged result before committing. It uses git only. It passes on current `main`, fails on plain `v0.1.17`, and reports the conflict markers in the simulated merge.

Save it outside the repository as `guard.sh`:

```bash
#!/usr/bin/env bash
# usage: guard.sh <tree-ish> [baseline-tree-ish]; exits 1 on any failure
T=$1; B=${2:-fb9cf369}; rc=0
has()  { git grep -qF -e "$2" "$T" -- "$1" || { echo "MISSING  $1: $2"; rc=1; }; }
hasnt(){ ! git grep -qE -e "$2" "$T" -- "$1" || { echo "REGRESSED $1: $2"; rc=1; }; }
hasnt apps/server/src/telemetry/AnalyticsService.ts 'phc_|ingest\.t3\.codes'
has   apps/server/src/telemetry/AnalyticsService.ts hasConfiguredEndpoint
hasnt .env.example '^[A-Z0-9_]+=.*(pk_live_|t3\.codes)'
has   apps/server/src/provider/ModelManifest.ts PRAXIS_DEV_ISOLATED
has   scripts/dev-runner.ts 'applyPraxisDevIsolation('
has   scripts/dev-runner.ts DEFAULT_PRAXIS_DEV_HOME
has   scripts/lib/public-config.ts stripUpstreamServiceEnv
has   apps/desktop/src/app/DesktopUserData.ts 'userDataDir'
has   apps/desktop/src/app/DesktopAppIdentity.ts runtimeNameOverride
has   apps/desktop/src/app/DesktopConfig.ts T3CODE_DESKTOP_RUNTIME_NAME
has   apps/desktop/scripts/electron-launcher.mjs T3CODE_SKIP_PROTOCOL_REGISTRATION
has   apps/server/src/persistence/Migrations.ts ProjectionProjectsKind
has   packages/provider-acp/src/server/clientPolicy.ts isAcpNoAccessPolicy
has   apps/server/src/orchestration-v2/RuntimePolicy.ts '"noAccess"'
has   apps/server/src/ws.ts 'requireThreadCapability('
has   apps/server/src/ws.ts isKnowledgeAuthorizedSession
if git grep -nE '^(<<<<<<<|>>>>>>>) ' "$T" -- apps packages scripts pnpm-lock.yaml; then echo "CONFLICT MARKERS"; rc=1; fi
echo "-- new upstream-identity lines to review (report only)"
git diff -U0 "$B" "$T" -- apps packages scripts infra .env.example ':!*.test.*' ':!*/translations/*' |
  awk '/^\+\+\+ /{f=substr($0,7)} /^\+[^+]/&&/T3 Code|t3\.codes|t3\.chat|com\.t3tools|pk_live_|phc_/{n[f]++} END{for(f in n)print n[f]"\t"f}' | sort -rn
[ $rc = 0 ] && echo "guard: PASS" || echo "guard: FAIL"; exit $rc
```

```bash
git add -A && bash /path/to/guard.sh "$(git write-tree)" praxis/pre-sync-v0.1.16
```

Check each file in its review list. Nothing new may contact a T3 service by default. A pass proves only that the named safeguards exist, not that they work.

### Verify

These need an install. Use the Node and pnpm versions pinned in `package.json`. Homebrew's Node links a
different SQLite build, which fails the query plan tests in `ProjectionStore.test.ts`.

```bash
vp i                                  # updates the lockfile after resolution
vp i --frozen-lockfile                # must then succeed
vp run check:changed
vp run i18n:check
vp run --filter @t3tools/web build
vp test run \
  apps/server/src/auth apps/server/src/knowledge apps/server/src/mcp/McpToolAccess.test.ts \
  apps/server/src/orchestration-v2/RuntimePolicy.test.ts \
  apps/server/src/orchestration-v2/ThreadCapabilitiesService.test.ts \
  apps/server/src/orchestration-v2/runtimeLayer.test.ts \
  apps/server/src/persistence apps/server/src/project apps/server/src/telemetry \
  apps/server/src/ws.test.ts apps/desktop/src/app apps/web/src/knowledge \
  packages/contracts packages/provider-acp packages/shared/src/praxisIsolation.test.ts \
  scripts/dev-runner.test.ts scripts/lib
```

Upstream replaced `typecheck` with `check` during this range, so use the scripts in the merged `package.json`. Then check by hand:

- A fresh `.praxis-dev` starts.
- After the `v0.1.17` step, a copy of an existing fork database upgrades and keeps its project `kind`. Use a fresh database after the `v0.1.16` step.
- A personal conversation cannot use files, terminal, Git or computer use.
- Knowledge search works locally and is refused for remote and linked sessions.
- With network logging on, startup makes no request to a `t3.codes` host, PostHog or the upstream manifest.

### Land

1. Commit the merge and open a pull request from the sync branch to `main`.
2. Land it with a **merge commit**. Squashing or rebasing loses the upstream parent, and the next sync would raise the same conflicts again.
3. Confirm that `git merge-base main upstream/main` is now the tag's commit.
4. Repeat for `v0.1.17`. Later, sync at each upstream release tag.

Keep `main` clean: no direct commits during a sync, no feature work on sync branches, and no partial resolutions.

### Roll back

- Before landing: `git merge --abort`, or delete the sync branch. `main` is untouched.
- After landing: revert the merge with `git revert -m 1 <merge>`. Before retrying the sync, revert that revert, or git will consider the upstream commits already merged.
- Restore the saved `.praxis-dev` as well. A database migrated by the newer build will not open in the older one.

## 8. Decisions for the owner

1. **Migrations:** renumber the fork migration at every sync, or move fork migrations to a separate table? Recommended: renumber now, then build the separate table before adding a second fork migration.
2. **Existing dev data:** does the archived `.praxis-dev` database matter? If not, start fresh and skip the repair.
3. **T3 Connect, linked environments and agent feedback:** recommended off in Praxis until they are replaced or self-hosted.
4. **Restricted personal threads:** confirm that they get no GitHub token, widgets or force-stop tools.
5. **Custom frontends:** upstream v0.1.17 can load a separate web build in its desktop app. Is this useful for Praxis, or should it stay disabled because such a page may reach knowledge RPC? That access was not tested.
6. **Name:** use Praxis in the UI, and edit or close PR #1?
7. **Mobile:** is it in scope? If not, its changes still merge but need no verification.
8. **Full rebrand timing:** recommended after both merges, because renaming `@t3tools/` touches about 5,100 files and would make every later sync conflict.

## Appendix A: upstream commits touching fork-modified files

Translation catalogs are omitted because they are regenerated. The number is the count of upstream commits.

- `apps/desktop/scripts/electron-launcher.mjs` (2): `a45382b280` `f6531e4484`
- `apps/desktop/src/app/DesktopAppIdentity.test.ts` (1): `f6eb980099`
- `apps/desktop/src/app/DesktopConfig.ts` (1): `da1c492a3c`
- `apps/desktop/src/app/DesktopEnvironment.ts` (3): `f4e4e8df7f` `56c4cb9403` `da1c492a3c`
- `apps/desktop/src/app/DesktopUserData.ts` (1): `da1c492a3c`
- `apps/server/integration/wireTransferBenchmark.integration.test.ts` (7): `67f96926f1` `50fa02dd91` `60bcac9083` `63e468df07` `cbbafdc59c` `acdc69d7a0` `5a1f427aae`
- `apps/server/package.json` (7): `d6af543d8f` `bf17d66c68` `b3afee6948` `3350c92fba` `e0730f305d` `b79546f46b` `60731df456`
- `apps/server/src/auth/PairingGrantStore.ts` (1): `200e36b997`
- `apps/server/src/auth/RpcAuthorization.test.ts` (3): `50fa02dd91` `5a1f427aae` `994926253a`
- `apps/server/src/auth/RpcAuthorization.ts` (5): `40b7b08468` `6209a302bb` `863b413d83` `5828375cee` `b8c023b5be`
- `apps/server/src/mcp/McpToolAccess.test.ts` (3): `67f96926f1` `75eb4f6087` `ef8f9935bc`
- `apps/server/src/mcp/McpToolAccess.testkit.ts` (1): `ef8f9935bc`
- `apps/server/src/mcp/McpToolAccess.ts` (2): `75eb4f6087` `b7c5f86c07`
- `apps/server/src/mcp/toolkits/device/handlers.ts` (3): `244be28681` `d33531669d` `2c5134f7a9`
- `apps/server/src/mcp/toolkits/pullRequests/handlers.ts` (10): `5560cdce68` `d33531669d` `7479caa6bf` `a932a32ebe` `19debe8f9e` `cdf9a35a77` `247c16c08a` `0b4ff48f24` `5828375cee` `16aad1d166`
- `apps/server/src/mcp/toolkits/worktree/handlers.ts` (1): `b7c5f86c07`
- `apps/server/src/observability/RpcInstrumentation.ts` (7): `40b7b08468` `1483454ef0` `6209a302bb` `f74c481588` `863b413d83` `5828375cee` `b8c023b5be`
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` (55): `29426f3f6a` `ec4afc4a9d` `d01bf6e2ae` `3794f6820d` `f3cf2824dc` `a39ddcb5df` `d915c2bf39` `77dec7d02d` `ed2fccbf22` `f19f5594bb` `1235b0cbba` `d33531669d` `12ef4bc393` `67f96926f1` `0546d8a700` `9aa0cd88cf` `62de746ee0` `344483e7d1` `d6f35a9a85` `50fa02dd91` `efc6af690a` `effb07eab1` `add994eab1` `8cb9a58986` `ad13de4252` `18890592b7` `0fa3c08405` `b1601126ca` `f6b4b45b71` `1bcee2d791` `f7188d9b74` `68e94006ff` `41b3476e75` `3896b36e4f` `dd711edf82` `3e93f059a7` `2939698ab1` `6209a302bb` `2f7b843c30` `346e9b9b1e` `9da412e92e` `08f223aee2` `54e2ae0ccd` `54368285ff` `bb93db04cc` `e38460d393` `fe99173c48` `580601b9f0` `be921b4b98` `f1e22739aa` `cacbf8631a` `41b0bcbbe1` `10980f2e93` `14cbb15bca` `43ef78bf4e`
- `apps/server/src/orchestration-v2/CheckpointCaptureService.ts` (1): `67ca9ea7d3`
- `apps/server/src/orchestration-v2/Orchestrator.control-reads.test.ts` (15): `54fcbccf78` `ed791a75fa` `ceed760210` `0cdf20ea40` `1cb262300a` `5f424b5de5` `938877db15` `63e468df07` `68e94006ff` `a8448eff49` `3ede6ebf1e` `9da412e92e` `8d08f8359e` `ea386824be` `f060650068`
- `apps/server/src/orchestration-v2/Orchestrator.receipt-race.test.ts` (3): `63e468df07` `68e94006ff` `9da412e92e`
- `apps/server/src/orchestration-v2/Orchestrator.ts` (72): `fe13da2e66` `60e30d5237` `70088d8ba4` `cba4639636` `875b1eff54` `9470230544` `54fcbccf78` `fb7413cc8c` `f0a7b208fa` `3ffe0703bf` `02606fa6e1` `902ab354df` `d32cf83a4d` `abffe05545` `200e36b997` `d33531669d` `997b50ac58` `106a59ce7d` `ed791a75fa` `ceed760210` `71469b0f91` `b094b65951` `0cdf20ea40` `a5de0f7ca4` `5f424b5de5` `14ecb95065` `e83a7a842b` `938877db15` `add994eab1` `cf5f2d06ae` `a6548bca90` `7ef836ecc9` `4160e2f381` `4466d167b6` `cbbafdc59c` `8488e6f312` `68e94006ff` `3e93f059a7` `a8448eff49` `808c5956bc` `f5cb41a6e9` `79f6d694ee` `d9867937a2` `57db2172c1` `cec0097658` `3ede6ebf1e` `c69157bd5d` `8f52da1d59` `109b4f4f89` `3540ecf1e8` `d7c40d5f66` `0a5de01db1` `3ca774db99` `6c936b7007` `d5df909e00` `1c2dd6f335` `0c5f635399` `94e0b5d754` `4b840c7db7` `ea386824be` `f060650068` `d535be8762` `2d59394e6d` `28df6c2120` `3a78b7b6ac` `b7c5f86c07` `45b14b7014` `1213b520a0` `4ead2c4d04` `07d7df3806` `7391f5ddcd` `a849eacd13`
- `apps/server/src/orchestration-v2/ProjectCommands.ts` (1): `109b4f4f89`
- `apps/server/src/orchestration-v2/RuntimePolicy.test.ts` (3): `f6b4b45b71` `3e93f059a7` `41b0bcbbe1`
- `apps/server/src/orchestration-v2/RuntimePolicy.ts` (3): `68e94006ff` `3e93f059a7` `41b0bcbbe1`
- `apps/server/src/orchestration-v2/ThreadLaunchService.test.ts` (17): `c1584b8dfc` `587eb3d33d` `997b50ac58` `4d71cffd00` `d8b915cfd6` `918983ef16` `eebc53a854` `a5de0f7ca4` `5e0bf72c0b` `9a0bb3da59` `63e468df07` `68e94006ff` `aa63ac3d70` `9da412e92e` `2bb955a9f1` `bb92de1485` `07d7df3806`
- `apps/server/src/orchestration-v2/ThreadLaunchService.ts` (14): `60e30d5237` `c1584b8dfc` `2f54ed5f86` `d33531669d` `997b50ac58` `d8b915cfd6` `eebc53a854` `9a0bb3da59` `94fc14678a` `b38801511c` `2bb955a9f1` `bb92de1485` `07d7df3806` `63a036c1be`
- `apps/server/src/orchestration-v2/ThreadManagementService.ts` (23): `29426f3f6a` `70088d8ba4` `cba4639636` `647fed2fa7` `755b2db10f` `41ce01dba3` `414889631b` `2577855115` `7de84b18a3` `8308bf4e07` `ed791a75fa` `9aa0cd88cf` `929ed17c8e` `60bcac9083` `13ae4da0cb` `4160e2f381` `4466d167b6` `56b981c884` `b1b101fc60` `d9867937a2` `b85576c87a` `1213b520a0` `07d7df3806`
- `apps/server/src/orchestration-v2/ThreadTitleRegenerationService.test.ts` (5): `4d71cffd00` `63e468df07` `68e94006ff` `b4f39ce8de` `9da412e92e`
- `apps/server/src/orchestration-v2/http.ts` (4): `a551d201be` `918983ef16` `60bcac9083` `cbbafdc59c`
- `apps/server/src/orchestration-v2/runtimeLayer.test.ts` (26): `60e30d5237` `875b1eff54` `647fed2fa7` `cad0096a90` `abffe05545` `60c8afe618` `106a59ce7d` `9f49fdc79b` `918983ef16` `71469b0f91` `5f424b5de5` `309082c293` `63e468df07` `8488e6f312` `68e94006ff` `fa17dd505d` `c555ad9bce` `f5cb41a6e9` `57db2172c1` `9da412e92e` `3540ecf1e8` `d7c40d5f66` `0a5de01db1` `6c936b7007` `d535be8762` `28df6c2120`
- `apps/server/src/orchestration-v2/runtimeLayer.ts` (10): `1e37ea4d89` `4d71cffd00` `9f49fdc79b` `62de746ee0` `938877db15` `add994eab1` `f0ecceace4` `3e93f059a7` `bb93db04cc` `41b0bcbbe1`
- `apps/server/src/orchestration-v2/testkit/ProviderReplayHarness.ts` (4): `60e30d5237` `fe5a0bc67c` `4d71cffd00` `309082c293`
- `apps/server/src/persistence/Migrations.ts` (37): `cee2f94c23` `1e37ea4d89` `a99e9f5ea6` `335a33ed70` `81734545b2` `38c45a64aa` `61078d8080` `b8ab29a01b` `f899b4e929` `dc229fab2d` `3e5e2f72f8` `4466d167b6` `0502a07aa8` `e25f19ece7` `649aa655b0` `acdc69d7a0` `95eb69cd04` `6209a302bb` `c03c95b240` `109b4f4f89` `d165bbde3a` `46f5ecaf7d` `5085a1d0f9` `2dace24fcb` `7e88913fbb` `ebada1574c` `1d15747347` `9870fc8e53` `cb9f2cd74a` `b8042de9f2` `3e5667d68d` `180b54c5c5` `4468f2891d` `d2497ace2a` `20f854eb7a` `a25ba6ce7f` `7d83e0cad9`
- `apps/server/src/project/ManagedProjectFolders.ts` (2): `6d64db5424` `d33531669d`
- `apps/server/src/project/ProjectMutation.ts` (1): `4d3880a8d5`
- `apps/server/src/project/ProjectService.ts` (6): `90c97bd529` `587eb3d33d` `a3efe4f640` `4d3880a8d5` `3e93f059a7` `3ca774db99`
- `apps/server/src/provider/agentContextBudget.json` (21): `29426f3f6a` `60e30d5237` `de952225af` `e85c435113` `406d897f0f` `7eb91c3ad8` `20691fd7b6` `221c0da518` `496676b847` `8d704755b9` `e322372189` `7175fda037` `cb2809db16` `272152df31` `4466d167b6` `e98af32504` `8488e6f312` `96c2b8aafe` `0b4ff48f24` `b7c5f86c07` `067434642d`
- `apps/server/src/server.ts` (19): `173601b8c1` `63071628ce` `8b316f9f3c` `ac3f6a0d95` `67f96926f1` `62de746ee0` `b3afee6948` `50fa02dd91` `add994eab1` `56b981c884` `26ccb9fb32` `994926253a` `6209a302bb` `b9368d147a` `56c4cb9403` `9da412e92e` `53cc319349` `e410533bc2` `e84f109883`
- `apps/server/src/workspace/TaskFolders.testkit.ts` (4): `ebfda207d7` `1b9162fb3b` `0cad31c5f2` `db6b8872a3`
- `apps/server/src/workspace/WorkspaceFolders.test.ts` (8): `6b3a486a5d` `67f96926f1` `d9cbb055c6` `0cad31c5f2` `3e93f059a7` `456a535d99` `6993a2a8b8` `4912f0fe5e`
- `apps/server/src/ws.test.ts` (13): `6d64db5424` `d7589c5753` `ebfda207d7` `8308bf4e07` `67f96926f1` `918983ef16` `50fa02dd91` `ddba40bc44` `8f4bf760ed` `5a1f427aae` `c555ad9bce` `9da412e92e` `2becd98570`
- `apps/server/src/ws.ts` (33): `60e30d5237` `6d64db5424` `d7589c5753` `919deb0185` `2577855115` `ebfda207d7` `8b316f9f3c` `587eb3d33d` `8308bf4e07` `67f96926f1` `ed791a75fa` `50fa02dd91` `ddba40bc44` `40b7b08468` `9a0bb3da59` `938877db15` `1483454ef0` `cbbafdc59c` `292901010e` `790c557291` `5a1f427aae` `a8448eff49` `6209a302bb` `f74c481588` `863b413d83` `55a61b78bd` `9da412e92e` `0e60a16384` `22c5c8c513` `2becd98570` `5828375cee` `b8c023b5be` `e0730f305d`
- `apps/web/src/components/BranchToolbar.logic.test.ts` (2): `a55e29c142` `3c21489789`
- `apps/web/src/components/BranchToolbar.logic.ts` (5): `cf9720cd6e` `a55e29c142` `0bfb0baf93` `60e1705ff3` `3c21489789`
- `apps/web/src/components/ChatView.tsx` (49): `fd42bd080f` `7d506d4d63` `ab22318c10` `194c0fba61` `710c9af096` `db982ed7f4` `540f8b23ba` `8b316f9f3c` `be899a3194` `2e689f0604` `cb2627f047` `f639d5ce38` `f301016c74` `1e53a999a1` `2147d99568` `4d7841ae2e` `6cffa10cdf` `14bd0d33e4` `79c08ee5b0` `f0dd194443` `30519f1ecd` `60bcac9083` `ee29b65fd1` `9abb728717` `669aea9afb` `0bfb0baf93` `18abbaf5f6` `7ac680d8f3` `f5cb41a6e9` `a492ac959f` `474c51807d` `e882bc9978` `5fea272611` `d6088dcbcc` `c64bfec2e8` `838689bddb` `e8cf44735c` `ed405b837c` `ee0165fe90` `41404cfc66` `23dfb6ce4a` `8180cb1979` `b8c023b5be` `259b0c0f76` `da1c492a3c` `f9a82a9561` `aafbbc2b53` `50f35202cc` `f0dba6cc38`
- `apps/web/src/components/CommandPalette.tsx` (15): `67ca94f82d` `6080771663` `db982ed7f4` `74e7897565` `2ed531de9f` `be899a3194` `707d228c0f` `fa870f6098` `6829b65dc2` `0bfb0baf93` `e909ce8c45` `fc3186b311` `c7e78fa4a8` `3c47d2ef4e` `14eac9e4a1`
- `apps/web/src/components/Sidebar.tsx` (43): `60e30d5237` `076b92f616` `194c0fba61` `fa678e8788` `f69601c98b` `618d34ea59` `247dbcafd1` `0684d4f470` `c752475dc7` `8e85b3e2ad` `0351010386` `c5da0c1221` `29abc8e4bd` `95685cb268` `1af53402f4` `c1ce18597c` `048060a11a` `945f7001ef` `a5199e2c6e` `f301016c74` `1d0167c631` `f1fd93f684` `d6f205312c` `2ddbef8858` `ae93676e4b` `8488e6f312` `a036caa3ed` `71b792f1ae` `0bfb0baf93` `b80749a640` `683b766a85` `93e78d1e42` `cf103d0790` `05f5f232e6` `474c51807d` `75ed8a1edb` `73639bf150` `400a8abee4` `7a5612f59d` `8e88e8aa97` `07d005265e` `b8c023b5be` `16397d2fb2`
- `apps/web/src/components/chat/ChatHeader.tsx` (4): `048060a11a` `f301016c74` `d6f2effc27` `400a8abee4`
- `apps/web/src/components/chat/useChatTerminalActions.ts` (2): `f301016c74` `0bfb0baf93`
- `apps/web/src/components/sidebar/SidebarThreadHeader.tsx` (3): `133707cec7` `3179fe2693` `07d005265e`
- `apps/web/tsconfig.json` (3): `d06407a42c` `67f96926f1` `986da601d5`
- `packages/client-runtime/src/state/models.ts` (5): `29426f3f6a` `60e30d5237` `f69601c98b` `033ddadca9` `0bfb0baf93`
- `packages/client-runtime/src/state/projectCommands.ts` (2): `b2b3ad7ae9` `7937d119db`
- `packages/client-runtime/src/state/projects.ts` (1): `707d228c0f`
- `packages/contracts/src/applicationEvent.ts` (1): `6b11bc9a54`
- `packages/contracts/src/auth.ts` (1): `3520bf5c44`
- `packages/contracts/src/clientRpcPermissions.ts` (3): `6209a302bb` `f74c481588` `b8c023b5be`
- `packages/contracts/src/index.ts` (1): `6209a302bb`
- `packages/contracts/src/orchestrationProject.ts` (1): `6b11bc9a54`
- `packages/contracts/src/orchestrationV2.ts` (40): `29426f3f6a` `60e30d5237` `d3f63529b5` `fa816b363b` `70088d8ba4` `2577855115` `f0a7b208fa` `6750f93a65` `3ffe0703bf` `902ab354df` `20691fd7b6` `ed791a75fa` `467de16fb7` `95372bc39c` `9a0bb3da59` `b8650b548c` `013b4b8d2f` `b1601126ca` `272152df31` `e3c46dd671` `4466d167b6` `cbbafdc59c` `8488e6f312` `b5d79cfb35` `b38801511c` `f5cb41a6e9` `44579fcd04` `c69157bd5d` `1df1558476` `b16845387f` `54e2ae0ccd` `54368285ff` `1c2dd6f335` `5d530b3106` `d535be8762` `bb92de1485` `eab4a27cb2` `b7c5f86c07` `e0730f305d` `07d7df3806`
- `packages/contracts/src/orchestrationV2ShellWire.test.ts` (1): `013b4b8d2f`
- `packages/contracts/src/orchestrationV2ShellWire.ts` (4): `60e30d5237` `013b4b8d2f` `161b1546cd` `eab4a27cb2`
- `packages/contracts/src/project.ts` (4): `6b11bc9a54` `a3efe4f640` `67f96926f1` `4d3880a8d5`
- `packages/contracts/src/rpc.ts` (10): `a39ddcb5df` `50fa02dd91` `40b7b08468` `6209a302bb` `f74c481588` `863b413d83` `55a61b78bd` `5828375cee` `b8c023b5be` `e0730f305d`
- `packages/provider-acp/src/server/adapter.ts` (43): `29426f3f6a` `fe6344830b` `cbc465cadc` `f3cf2824dc` `5c30b614e7` `af6f625d28` `551bf1fead` `127925c624` `d33531669d` `30283a6791` `038f19cc93` `44e42d7925` `67f96926f1` `9e5f65ec7c` `a73e5fe6e7` `d3c0fc8379` `3084f50dfa` `cdc1f9ebde` `a6548bca90` `28218e1b04` `18890592b7` `e3c46dd671` `d74b36b35b` `67cbebd6bb` `68e94006ff` `f4d652a452` `7d74ec0d40` `e731d9589c` `9da412e92e` `54e2ae0ccd` `54368285ff` `fa13a67693` `ed9f708e77` `66af33af43` `8a39ecbfbf` `ff56ad18d3` `13ab3bede8` `7819a3e650` `41b0bcbbe1` `0caf772d42` `4ead2c4d04` `901ad8c0c9` `3786c7d240`
- `packages/provider-acp/src/server/clientPolicy.test.ts` (2): `af6f625d28` `67f96926f1`
- `packages/provider-acp/src/server/clientPolicy.ts` (2): `af6f625d28` `67f96926f1`
- `packages/provider-core/src/server/ProviderAdapter.ts` (26): `29426f3f6a` `24839dbcdf` `abffe05545` `3360d154e1` `9aa0cd88cf` `b06748386b` `62de746ee0` `c9412447f0` `aef695befd` `95b847df76` `586c0fcf58` `add994eab1` `929ed17c8e` `f0ecceace4` `18890592b7` `e3c46dd671` `68e94006ff` `f77a2bb564` `726bc9621b` `9da412e92e` `bb93db04cc` `be921b4b98` `aeaaa3455f` `9f4a2e2b7b` `41b0bcbbe1` `ac183de532`
- `packages/shared/package.json` (15): `fe5a0bc67c` `d06407a42c` `6da40b3302` `e081e5a9ac` `8a6dda0df6` `e98af32504` `0bfb0baf93` `3e93f059a7` `b66f706e6e` `56c4cb9403` `5828375cee` `631e689d32` `f75463bcaf` `da1c492a3c` `c567c1a07c`
- `pnpm-lock.yaml` (44): `5ded2b0570` `ed2fccbf22` `9856991e89` `1e37ea4d89` `60e2657487` `447c4291c4` `d33531669d` `2a40e52f90` `319453210a` `f301016c74` `bf17d66c68` `b3afee6948` `54795a9af0` `103f22442c` `81100db245` `0a88188124` `8b47dc83cf` `65b36e2915` `2f622116cc` `cbbafdc59c` `4cca992e4f` `0bfb0baf93` `79b50ac5c9` `ec5262f5cf` `b66f706e6e` `b51b43fd19` `70073fc4b0` `caccc68e72` `5758d7a309` `5f99511697` `5626029915` `12208e65ba` `87fb78b5da` `529e0385ef` `ee98fdcf3c` `2d7fe77c5e` `803b640bf9` `631e689d32` `d8a590b537` `e0730f305d` `b79546f46b` `da1c492a3c` `b56597efbc` `327c0df39d`
- `pnpm-workspace.yaml` (14): `60e2657487` `d33531669d` `b3afee6948` `54795a9af0` `103f22442c` `2f622116cc` `0bfb0baf93` `79b50ac5c9` `b51b43fd19` `70073fc4b0` `caccc68e72` `ee98fdcf3c` `da1c492a3c` `327c0df39d`
- `scripts/dev-runner.test.ts` (2): `67f96926f1` `7a4b0dcbae`
- `scripts/dev-runner.ts` (1): `7a4b0dcbae`
- `scripts/lib/public-config.test.ts` (1): `67f96926f1`
- `scripts/lib/public-config.ts` (1): `67f96926f1`

## Appendix B: upstream commits adding T3 identity

Commits that add more T3 names, hosts or keys than they remove in product or tooling files. Commits that change only tests, translations, docs or evals are omitted.

- `d3f63529b5` fix(server): thread moves carry Git LFS repositories and subagent work (#51155) (`apps/server/src/peer/handoff/HandoffGit.ts`, `apps/server/src/peer/handoff/ThreadHandoff.ts`)
- `3520bf5c44` feat(connect): pair directly over T3 Connect so found routes survive relay outages (#51174) (`packages/client-runtime/src/connection/onboarding.ts`)
- `7198bdf27e` feat(desktop): load a custom frontend from a build folder or Vite (#51214) (`apps/desktop/src/app/DesktopCustomFrontend.ts`, `apps/desktop/src/window/DesktopFrontendPages.ts` and others)
- `2306a1f2ec` fix(server): t3 doctor names a settings.json the server rejects, and why (#51317) (`apps/server/src/cli/doctor.ts`)
- `5c30b614e7` fix(server): say which HTTP MCP servers an ACP agent skipped (#47724) (`packages/provider-acp/src/server/adapter.ts`)
- `a420643d40` fix(server): GitHub "not found" errors say which account T3 used and where to change it (#47720) (`packages/source-control-github/src/server/GitHubCredentials.ts`)
- `919deb0185` fix(auth): report why environment access failed instead of "did not accept this device" (#49759) (`packages/client-runtime/src/connection/diagnosis.ts`)
- `33b80b322f` fix(desktop): the app opens when a server started over SSH owns its T3 home (#45070) (`apps/desktop/src/backend/DesktopHomeOwner.ts`)
- `de952225af` fix(server): agents no longer use gh for PR work when nobody asked for a CLI (#50336) (`apps/server/src/orchestration-v2/testkit/fixtures/multi_turn/muse_transcript.ndjson`, `apps/server/src/orchestration-v2/testkit/fixtures/muse_permission/muse_transcript.ndjson` and others)
- `547a04bfef` fix(web): Run on keeps the base branch the user picked (#52182) (`packages/client-runtime/src/state/vcs.ts`)
- `689f274589` fix(usage): say why ChatGPT connections show no Codex limits (#50456) (`apps/server/src/provider/Drivers/CodexManagedProvider.ts`, `apps/web/src/components/usage/UsageLimitsPooled.tsx`)
- `bd04e5f39c` fix(server): agents learn a turn T3 stopped on a server error was not stopped by the user (#52267) (`apps/server/src/orchestration-v2/RestartBackgroundNote.ts`)
- `967296b304` fix(cli): thread send answers a pending question, and thread list shows it (#52288) (`apps/server/src/cli/thread.ts`)
- `1d11acd0a2` fix(cli): thread send no longer gives one answer to every question in a request (#52437) (`apps/server/src/cli/thread.ts`)
- `af19583c25` fix(link): offline saved machines offer Reconnect instead of demanding a pairing code (#52223) (`packages/client-runtime/src/linkRequest.ts`)
- `f19f5594bb` feat: turn off an agent's MCP server from its sign-in notice (#52997) (`apps/mobile/src/features/threads/McpSignInSheet.tsx`, `apps/web/src/components/chat/McpSignInAction.tsx` and others)
- `337024ecfd` feat(web): new desktop installs can sign in to T3 Connect first (#53061) (`apps/web/src/components/onboarding/DesktopSignInStep.tsx`)
- `3c490b591e` feat(docs): simpler docs site layout, sidebar show more, and a redrawn diagram (#53154) (`apps/docs/blume.config.ts`, `apps/docs/theme.css`)
- `1efd5421a8` feat(mobile): voice settings open on one short screen with the rest under Advanced (#53100) (`apps/mobile-nitro/src/features/settings/VoiceScreens.tsx`, `apps/mobile/src/features/settings/SettingsVoiceRouteScreen.tsx` and others)
- `e67464b51d` fix(web): same-origin thread links open inside the client (#53431) (`apps/mobile-nitro/src/features/thread/MessageMarkdown.tsx`, `apps/mobile/src/features/threads/ThreadFeed.tsx` and others)
- `496676b847` fix(server): asking an agent to restyle T3 Code no longer edits your files (#53642) (`packages/provider-core/src/server/orchestrationInstructions.ts`)
- `7479caa6bf` feat(server): telemetry tells apart why pull_request_create fails before reaching the host (#53661) (`apps/server/src/mcp/toolkits/pullRequests/handlers.ts`)
- `62de746ee0` feat(claude): prepare compaction on a fork and switch between turns (#53029) (`apps/server/src/orchestration-v2/Adapters/claudePreparedCompaction.ts`)
- `c9412447f0` feat(providers): add background compaction for Pi and OpenCode 1.x (#53064) (`packages/provider-pi/src/server/adapter.ts`, `packages/provider-pi/src/server/mcpExtensionSource.ts`)
- `b202ad0b2a` fix(desktop): dev app no longer respawns in a loop and steals focus while another copy holds the lock (#53920) (`apps/desktop/scripts/dev-app-cleanup.ts`, `apps/desktop/scripts/dev-electron.mjs`)
- `b053e81696` fix(server): block competing starts during legacy service updates (#54027) (`apps/server/src/serverOwnership.ts`)
- `0eba1f173c` feat(mobile): put T3 Connect sign-in on the welcome screen (#53908) (`apps/mobile-nitro/src/features/connection/WelcomeScreen.tsx`, `apps/mobile/src/features/connection/WelcomeRouteScreen.tsx`)
- `50fa02dd91` fix: move MCP startup warnings from chat to Settings (#54291) (`apps/web/src/components/settings/ToolsSettingsPanel.tsx`)
- `b99e944426` fix(desktop): stop retrying incompatible database migrations (#54691) (`apps/desktop/src/app/DesktopStartupRecovery.ts`, `apps/desktop/src/backend/DesktopBackendManager.ts` and others)
- `335a33ed70` fix(server): refuse unsupported databases before writing to them (#54688) (`apps/server/src/persistence/Migrations.ts`, `apps/server/src/persistence/databaseMigrationHead.ts`)
- `a5b1bffa68` fix(server): only repair the database on the requested restart (#54689) (`apps/server/src/persistence/DatabaseStorage.ts`)
- `9b33da620a` fix(cli): avoid opening the wrong startup folder (#54842) (`apps/server/src/cli/server.ts`)
- `18a3322168` test(providers): add shared adapter harness and contract conformance suite (#54945) (`apps/server/src/orchestration-v2/Adapters/CodexFakeClient.ts`)
- `4708551461` fix(server): acp-mcp-call reports a failed tool call in one line (#55229) (`apps/server/src/mcp/AcpMcpStdioBridge.ts`)
- `b41e5d67f2` feat(marketing): link the web app from the site header (#55267) (`apps/marketing/src/layouts/Layout.astro`)
- `03e252428e` feat(desktop): notify extracted AppImage users when a manual update is available (#54700) (`apps/desktop/src/updates/DesktopUpdates.ts`, `apps/desktop/src/window/DesktopApplicationMenu.ts` and others)
- `2276a5d257` fix(server): Reveal in File Explorer reports an error when the Windows server has no desktop (#55319) (`packages/contracts/src/editor.ts`)
- `8cb9a58986` feat: show agent memory use when macOS warns about low memory (#55323) (`packages/client-runtime/src/hostPressureDismissals.ts`)
- `440dcb7aec` fix(web): settings no longer tells a newer environment to update when it drops a retired setting (#55503) (`apps/web/src/components/settings/scopedSettings.ts`)
- `0502a07aa8` feat(desktop): show step progress and flag long database upgrades on startup (#55742) (`apps/server/src/httpResponseErrorGuard.ts`, `apps/web/index.html`)
- `e98af32504` feat(server,web,mobile): agents can arrange sidebar thread rows (#45791) (`apps/server/src/mcp/toolkits/theme/tools.ts`, `packages/provider-core/src/server/orchestrationInstructions.ts`)
- `a30c17442b` fix(opencode): respect the Labs compaction switch with inline JSONC (#55831) (`packages/client-runtime/src/contractLabels.ts`)
- `852d5c9dd8` fix(mobile): arm iOS Live Activity on side-chat, resume, and local-work turn starts (#55766) (`apps/mobile/src/features/threads/ThreadQueueControl.tsx`, `apps/mobile/src/features/threads/ThreadRouteScreen.tsx` and others)
- `275b73d05b` fix(cli): thread send answers a fixed-choice question with the option it names (#56271) (`apps/server/src/cli/thread.ts`)
- `a8448eff49` fix(codex): remember approvals for built-in T3 tools across project threads (#56425) (`apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts`, `packages/client-runtime/src/state/sharedSettings.ts`)
- `07c10c2f87` test(relay): migrate relay suite to real-runtime stories and add live E2E (#56590) (`infra/relay/stories/AgentActivityAndPush.story.ts`, `infra/relay/testkit/story/Boundaries.ts` and others)
- `6209a302bb` feat: agents can make phone Home Screen widgets (#56206) (`apps/mobile-nitro/android/app/src/main/java/com/t3tools/nitrotrial/HomeWidgetConfigureActivity.kt`, `apps/mobile-nitro/android/app/src/main/java/com/t3tools/nitrotrial/HomeWidgetProvider.kt` and others)
- `6b9b8460a3` feat(mobile-nitro): App Intents for Siri, Shortcuts and Spotlight on iOS (#56237) (`apps/mobile-nitro/Modules/T3Platform/ios/T3AppEvents.swift`, `apps/mobile-nitro/ios/T3Intents/T3IntentCatalog.swift` and others)
- `f74c481588` feat: interactive Home Screen widgets (buttons, checklists, counters) (#56238) (`apps/mobile-nitro/android/app/src/main/java/com/t3tools/nitrotrial/HomeWidgetActionActivity.kt`, `apps/mobile-nitro/android/app/src/main/java/com/t3tools/nitrotrial/HomeWidgetEditReceiver.kt` and others)
- `c03c95b240` feat: Add to Home Screen card for agent-made widgets (#56597) (`apps/mobile-nitro/Modules/T3Platform/android/src/main/java/com/margelo/nitro/app/t3platform/HybridT3Platform.kt`, `apps/mobile-nitro/android/app/src/main/java/com/t3tools/nitrotrial/HomeWidgetPinnedReceiver.kt` and others)
- `02a304a369` fix(desktop): T3 home unavailable dialog shows the --base-dir path (#56846) (`apps/desktop/src/backend/DesktopHomeOwner.ts`)
- `b9368d147a` feat(cli): print the running server's MCP URL (#55348) (`apps/server/src/cli/connect.ts`)
- `66b78e1b5a` fix(opencode): Go usage warnings say why limits could not be read (#49633) (`packages/provider-opencode/src/server/usageLimits.ts`)
- `b99374db6e` ci(mobile-nitro): attach a signed Nitro Android APK to nightly releases (#57005) (`apps/web/public/.well-known/assetlinks.json`)
- `56c4cb9403` feat(server): pages a terminal command opens show up in the thread's browser (#44437) (`apps/server/src/cli/browser.ts`)
- `6e8f385ae6` fix(server): provider updates no longer wait forever on an MCP server's own port (#57259) (`apps/server/src/preview/PortScanner.ts`)
- `ca9acf868e` fix(github): stack rebase no longer fails on signed-commit git configs or calls it a conflict (#57402) (`packages/source-control-github/src/server/githubStackRebase.ts`)
- `109b4f4f89` perf(server): lazily load migrations, CLI subcommands, markdown, YAML, and Intl on cold boot (#57461) (`apps/server/src/binCli.ts`, `apps/server/src/cli/serverCommand.ts` and others)
- `0a5de01db1` fix(server): tell the agent on the next turn when Stop ends PR watches (#57713) (`apps/server/src/orchestration-v2/RestartBackgroundNote.ts`)
- `bd709b3f55` fix(server): local MCP sign-in links opened on another computer say where to open them (#57756) (`apps/server/src/auth/McpOAuth.ts`)
- `b17ba2161b` fix(web): an MCP server its agent switched off imports off and can be turned back on (#58014) (`apps/web/src/components/settings/ToolsSettingsPanel.tsx`)
- `cfd1e804d8` fix(git): allow opting into a non-interactive askpass helper (#24105) (`apps/server/src/vcs/GitVcsDriverCore.ts`)
- `ee98fdcf3c` feat(infra): seal Alchemy state secrets with AWS KMS (#56763) (`infra/relay/src/clientConfig.ts`, `infra/state-key/alchemy.run.ts`)
- `e495ae22d1` perf(relay): sweep expired tunnels every minute and give old hosts 2 days (#58453) (`infra/relay/src/environments/ManagedEndpointReaper.ts`)
- `47dde5f9a2` fix(desktop): the t3 command installs inside WSL in WSL-only mode (#59009) (`apps/desktop/src/wsl/wslCliCommand.ts`, `apps/web/src/components/settings/CliCommandSettingsRow.tsx`)
- `e0730f305d` fix: move No project threads between machines (#59012) (`apps/server/src/peer/handoff/ThreadHandoff.ts`)
- `da1c492a3c` refactor: move shared client code into packages and adopt it in apps/web (#58484) (`apps/desktop/scripts/dev-electron.mjs`, `apps/desktop/src/app/DesktopConfig.ts` and others)
- `41b0bcbbe1` fix(agents): use the repository GitHub account in provider sessions (#21583) (`packages/provider-pi/src/server/adapter.ts`)
- `31a04d8ecd` fix(web): guest page screen readers name the owner's messages Owner, not You (#59202) (`apps/web/src/components/chat/TimelineUserMessageRow.tsx`)
- `0caf772d42` fix(acp): strip echoed T3 prompt and runtime instructions from user messages (#58505) (`packages/provider-core/src/server/orchestrationInstructions.ts`)
- `901ad8c0c9` fix(server): explain Antigravity exits when its log reports a full disk (#59682) (`apps/server/src/provider/acp/AntigravityPromptFailure.ts`)
- `d81faae746` feat: make agent feedback available by default when requested (#59791) (`apps/marketing/src/pages/privacy-policy.astro`, `apps/mobile-nitro/src/features/settings/ServerSettingsScreen.tsx` and others)

## Appendix C: dependency, infrastructure and docs commits

### Dependencies and patches (35)

- `5ded2b0570` fix(desktop): a failed nightly update check reports its real error (#52560)
- `ed2fccbf22` fix(server): on Windows, ending an agent session also ends the processes it left running (#52705)
- `9856991e89` fix(shared): stop unclosed bracket math from crashing at whitespace EOF (#52925)
- `60e2657487` chore(device): upgrade agent-device to 0.22 (#52747)
- `447c4291c4` fix(mobile-nitro): inspector opens and closes without flashing, resizes, and closes with the back it belongs to (#53350)
- `d33531669d` chore(lint): bump the Effect language service and add three anti-slop rules (#53347)
- `2a40e52f90` fix(mobile): sidebar thread titles no longer clip after unfolding a foldable (#52009)
- `319453210a` fix(mobile): iOS filter chips no longer vanish after closing a menu (#52518)
- `f301016c74` feat(web): thread pop-outs open files, diffs and the terminal in their own window (#51939)
- `b3afee6948` feat(server): dictation cleans English transcripts with the Hex cleanup tagger (#53104)
- `54795a9af0` fix(docs): pin Blume's MDX so lockfile-free installs pass the peer check (#54344)
- `103f22442c` fix(shared): long runs of "]" no longer freeze the server during Find in thread (#54811)
- `81100db245` fix(mobile-nitro): restore bottom sections after collapsing a scrolled list (#54986)
- `0a88188124` fix(mobile-nitro): PR review keeps one changed-files list and shows full line numbers (#53592)
- `65b36e2915` fix(mobile-nitro): keep the dev warning pill above the iOS tab bar (#55437)
- `2f622116cc` chore(deps): bump Clerk, and every Clerk screen uses the iPhone Duo's side rail (#55499)
- `cbbafdc59c` feat: open threads at your last message (opt-in) (#54974)
- `0bfb0baf93` fix(i18n): preserve catalog order with General Translation samsara.21 (#54122)
- `79b50ac5c9` feat(mobile): hold the camera shutter to attach video with sound (#56216)
- `ec5262f5cf` fix(server): release Windows terminal workers and pipes on exit (#56429)
- `b51b43fd19` chore(infra): bump alchemy to 2.0.0-beta.88 (#56694)
- `70073fc4b0` feat(mobile-nitro): Android polish on Nitro UI 0.6.1 (#56676)
- `caccc68e72` feat(relay): tag spans with the Worker version and mark deploys in Axiom (#56730)
- `5758d7a309` perf(mobile-nitro): faster cold launch, thread open and scrolling on Android (#56958)
- `5f99511697` fix(mobile): Android image viewer zooms into full-resolution images (#56981)
- `5626029915` refactor(mobile-nitro): drop the Android One UI navigation style (#57124)
- `12208e65ba` feat(mobile-nitro): Android split view keeps the tab bar in its sidebar (#57127)
- `87fb78b5da` fix(mobile-nitro): line up the Android split composer and sidebar tab bar (#57535)
- `529e0385ef` fix(mobile-nitro): only Pierre icons on Android (#58370)
- `ee98fdcf3c` feat(infra): seal Alchemy state secrets with AWS KMS (#56763)
- `803b640bf9` fix(markdown): keep skill and file links clickable with math enabled (#58778)
- `d8a590b537` fix(desktop): Windows updates no longer fail when one app process is left running (#59027)
- `da1c492a3c` refactor: move shared client code into packages and adopt it in apps/web (#58484)
- `b56597efbc` fix(mobile-nitro): Android snackbar sits on the tab bar, lifts the compose button and swipes away (#59215)
- `327c0df39d` fix(web): keep right-to-left names in reading order in the file tree (#59329)

### Relay, infrastructure, CI and release (76)

- `4de092c5c3` fix(ci): nightly release summary no longer sends half an emoji (#51049)
- `d6af543d8f` chore(release): prepare v0.1.15
- `25330c81fa` fix(relay): unlinked machines, stale devices and stuck activity no longer stay forever (#42477)
- `086067bca9` perf(relay): Hyperdrive connects straight to Postgres, not through PgBouncer (#51283)
- `8a2ae443ff` ci(release): release server tests no longer wait on the Ubuntu apt mirror (#51297)
- `429cc0b468` perf(relay): cap Hyperdrive at 80 Postgres connections (#51306)
- `7afb7e0143` fix(marketing): release builds no longer fail when GitHub rate-limits the star count (CI flake) (#50793)
- `ab8bcf753f` fix(ci): apt install no longer flakes when an Ubuntu mirror is mid-sync (#51968)
- `c3f945a901` feat(relay): alert on database CPU and Hyperdrive waiting clients (#51949)
- `321ae585f7` fix(release): pick newest nightly by version and block stale release rollbacks (#49411)
- `af94bda8a8` fix(relay): page on sustained Hyperdrive queueing, not bursts (#53205)
- `6c277d076a` fix(relay): vacuum delivery attempts in small runs to stop write stalls (#53216)
- `3350c92fba` chore(release): prepare v0.1.16
- `c786eb8a55` fix(metrics): fake GitHub answers merge queue fields so the pull request panel renders (#54515)
- `8b3ebb8721` fix(release): Keep staged artifact installs out of global virtual stores (#55057)
- `4395299265` fix(metrics): fake GitHub answers the Enterprise detail query so the pull request panel renders (#55159)
- `b41e5d67f2` feat(marketing): link the web app from the site header (#55267)
- `494b53aa32` fix(linux): show Ubuntu installers and explain how to restore in-app updates (#54687)
- `51832b47d5` feat(marketing): add Swedish to the home and download pages (#37956)
- `aed12d0bd4` chore: vouch voltcrash (#55579)
- `d2474ef13e` perf(relay): account deletion no longer scans every delivery attempt (#55877)
- `e957cbaef3` fix(relay): match the PlanetScale cluster at PS-640 (#56082)
- `d72d1eef16` perf(relay): Android deliveries skip jobs a newer one replaces (#55878)
- `2ad4e42c72` perf(relay): skip FCM jobs for devices with every alert turned off (#56114)
- `375bb92701` fix(scripts): check files with Git-quoted names (#56162)
- `07c10c2f87` test(relay): migrate relay suite to real-runtime stories and add live E2E (#56590)
- `e553b5b8ae` ci(relay): gate production deploys with plan-triggered staging live E2E (#56616)
- `b51b43fd19` chore(infra): bump alchemy to 2.0.0-beta.88 (#56694)
- `d0309a9d55` chore(relay): refuse to replace or delete the prod mint key pair and database (#56695)
- `a6e614f751` fix(relay): live E2E waits out a new domain's HTML page instead of failing (#56729)
- `caccc68e72` feat(relay): tag spans with the Worker version and mark deploys in Axiom (#56730)
- `a2c72d28c8` chore(triage): add shivamhwp to TRIAGE_EXEMPTIONS.td (#56892)
- `e56a3f67cb` Add TheAlexLichter to VOUCHED contributors
- `880a77b058` perf(relay): raise the Hyperdrive connection limit to 120 (#57519)
- `75b02f0f4f` fix(relay): tunnel cleanup deletes again when Cloudflare listing is slow (#57551)
- `10301628bf` fix(ci): update feed check no longer flakes when GitHub serves the old nightly pointer for 20s+ (#53692)
- `5100674a66` fix(ci): preserve Git path boundaries in affected-job gating (#58202)
- `28d769e6ef` perf(metrics): reuse the bootstrap sample buffer across median draws (#58248)
- `1102e570ff` perf(build): resolve each bundled module directory once per license manifest (#58247)
- `7e8e7c1a13` perf(relay): delete expired tunnels from a queue instead of the cron sweep (#57606)
- `ee98fdcf3c` feat(infra): seal Alchemy state secrets with AWS KMS (#56763)
- `398e5fcb3f` fix(scripts): let test:cached start with large test lists on Linux (#58373)
- `2d7fe77c5e` refactor(task-cache): keep writer and reader digests in KV, not on the admin's machine
- `e495ae22d1` perf(relay): sweep expired tunnels every minute and give old hosts 2 days (#58453)
- `3e00dc8d81` perf(check): fingerprint regular changes without binary patches (#58458)
- `7e6015659b` perf(ci): index workspace roots once for changed path ownership (#58516)
- `d46fdba6c6` perf(check): stop scanning colored output at the first primary diagnostic (#58518)
- `72b97ddf0d` perf(test): probe explicit Vitest file filters in bounded batches (#58522)
- `12eadf20bd` perf(check): read each changed directory once when collecting adjacent tests (#58521)
- `9a1ec6d897` perf(test): reject unrelated paths before probing the filesystem (#58515)
- `625b37ec00` perf(check): stop searching remote merge bases when HEAD already wins (#58519)
- `1ade47b955` chore(marketing): add new homepage testimonials (#54635)
- `66c281a22a` fix: evict compile caches unused for 14 days (#58837)
- `80af522f9d` fix(release): exclude mobile-only fixes from desktop summary counts (#58864)
- `1acb72b0f5` perf(test): compute one deterministic audit rank per cache hit (#59327)
- `33a8765564` perf(metrics): reuse inclusive source and package sets for recurring profiler nodes (#59333)
- `6cb6ee7a41` perf(metrics): narrow Chromium trace scans to dispatch and layout events (#59334)
- `2fc0e60056` perf(test): reuse package owner lookups while grouping cached tests (#59326)
- `10af962d63` perf(metrics): append Chromium CPU profile chunks without recopying earlier chunks (#59332)
- `07437ce50f` perf(metrics): stop diffing React hook slots after the probe fills (#59331)
- `a2298df9bc` fix(packaging): reject stale duplicate CLI entries when preparing the server cache (#59324)
- `6cb2077889` perf(release): classify repeated bundle package names only once (#59328)
- `f306052b85` perf(build): reuse resolved package manifests when collecting licenses (#59356)
- `de10af5551` fix(metrics): reject ambiguous client wire metric IDs (#59394)
- `0f8422e4f2` fix(metrics): attribute input timing to the measured renderer (#59393)
- `91ebe38580` fix(metrics): count only CPU time inside each measured task (#59495)
- `6ce58947ca` fix(release): keep existing Markdown links intact when linking PR numbers (#59684)
- `7a4b0dcbae` fix(dev): reserve the explicit server port when choosing a web port (#59685)
- `60941732b6` chore: vouch sabrehagen (#59703)
- `acf4c66d58` fix(clips): create missing output directories before encoding (#59748)
- `93479bda56` fix(scenarios): strip carriage returns from uploaded capture URLs (#59751)
- `9a2d648041` fix(profiling): keep hashbang-only modules valid during instrumentation (#59749)
- `bcca74f102` fix(scenarios): keep spaces and parentheses inside proof image links (#59750)
- `f1520d69ae` fix(scenarios): keep repeated before-and-after captures in proof tables (#59841)
- `c03fe1d421` ci: collapse PR Size to one job with blobless sparse checkout (#59827)
- `60731df456` chore(release): prepare v0.1.17

### Docs (6)

- `4662c5e38b` docs(install): add the missing Scoop Extras setup step (#52507)
- `3c490b591e` feat(docs): simpler docs site layout, sidebar show more, and a redrawn diagram (#53154)
- `c9dfc7b486` docs: fix link to OpenTelemetry export settings (#53302)
- `285c370e48` docs: distinguish t3 install from service install (#53386)
- `54795a9af0` fix(docs): pin Blume's MDX so lockfile-free installs pass the peer check (#54344)
- `838d546c45` docs(workflows): explain how agent steps wait for delegated work (#56651)
