# Slice 0 baseline verification

Status: **Partial engineering baseline** (not full runtime or product acceptance).

Date: 2026-12-11. Machine: Apple M4 MacBook Air, 10 cores, 16 GB unified memory, macOS 27.2.1 (build 26B131).

Scope: bounded, reproducible partial engineering baseline for Techne. This establishes initial contract/server/web/persistence build and unit baselines only; full runtime, desktop, mobile, voice, remote-access, real-provider, and packaging acceptance remain open and are tracked in §11 below. Every number below was produced by the commands listed.

## 1. Source and toolchain

| Item            | Value                                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Baseline source | `main` at `4a68c84103da3859d8b363a009216590b1b795ed` (T3 Code v0.1.15); rebaseline merged at `97dd495b`                      |
| Node            | Repository-local `mise.toml` pins `26.14.0` (exact match to `package.json` `engines.node`; global host `v26.12.1` untouched) |
| pnpm            | 12.26.0 (declared `packageManager`: matches)                                                                                 |
| vp              | CLI 1.10.0; local `vite-plus` 1.9.0                                                                                          |
| Rust            | cargo/rustc 1.100.0                                                                                                          |
| OS architecture | darwin arm64                                                                                                                 |

## 2. Isolation and preservation

- All server execution used `T3CODE_HOME=/private/var/folders/bb/.../opencode/praxis-baseline-home` and `--base-dir` on the same isolated directory.
- The live `~/.t3/userdata` was not started against, opened read-write, cleaned or modified.
- The installed upstream T3 Code application was not modified.
- No real provider account, credential or subscription was used.

## 3. Dependency installation

Command: `vp i --frozen-lockfile`

Result: success in 4.2 s; lockfile up to date; supply-chain policy passed; `prepare` ran. The Node engine mismatch produced one warning. Two packages (`blume`, `e2e` skills) await approval; this does not block the work below.

## 4. Formatting

Command: `vp fmt --check docs/architecture/praxis-rebaseline docs/README.md`

Result: pass, 12 files.

Command: `vp run check:changed` → `format pass`; unused-patch and knip checks skipped (no dependency or code changes).

## 5. Tests (focused slices)

Command shape: `vp test run <files>`

| Area                                                                      | Files | Tests   | Result       | Duration |
| ------------------------------------------------------------------------- | ----- | ------- | ------------ | -------- |
| Contracts (`orchestrationV2`, `orchestrationV2ShellWire`)                 | 2     | 34      | pass         | 1.94 s   |
| Server (workspace `TaskFolders`, terminal `Manager`, `CheckpointService`) | 3     | 99      | pass         | 49.04 s  |
| Persistence (`Migrations`)                                                | 1     | 6       | pass         | 5.39 s   |
| Web (`session-logic`, `threadRoutes`)                                     | 2     | 44      | pass         | 5.90 s   |
| **Total**                                                                 | **8** | **183** | **all pass** |          |

No existing failure was observed in these slices. The full suite (2,130 test files) was **not** run; no claim is made about it. No test was skipped or deleted.

## 6. Build

Command: `vp run --filter @t3tools/web build`

Result: success in 53.06 s. Warnings are pre-existing and non-fatal: several chunks exceed 500 kB, and `speech-rule-engine` uses direct `eval`. No desktop, server bundle, mobile or Rust build was run.

## 7. Server startup and idle resources

Measured with a captured PID in an isolated home, port 47999, `--no-browser`, after HTTP readiness plus 3 s idle:

| Measure                               | Value                 |
| ------------------------------------- | --------------------- |
| Startup to HTTP 200                   | 5.19 s                |
| Main process RSS                      | 178,288 KB (~174 MiB) |
| Process-tree RSS (main + descendants) | 368,320 KB (~360 MiB) |
| Direct child processes                | 3                     |

This is the source-run Node server only. The interrupt trace at shutdown is the expected result of stopping the process, not a startup failure.

## 8. Engineering workflows exercised

Covered by the tests above: workspace/task folders, terminal session management, checkpoint service, persistence migrations, orchestration contracts, web thread routing and session logic.

Not exercised: real provider execution, remote connectivity (Tailscale/SSH/T3 Connect), voice input/output, desktop UI, mobile clients, PR creation against a real forge, installer/update flows.

## 9. Surfaces actually verified

| Surface                            | Verified                                  |
| ---------------------------------- | ----------------------------------------- |
| Server (source run, isolated home) | Yes: startup, HTTP, idle memory           |
| Web                                | Build + unit tests only; UI not inspected |
| Contracts                          | Yes: focused tests                        |
| Desktop                            | **No**: not launched                      |
| Mobile (React Native / Nitro)      | **No**: no device or simulator evidence   |
| Remote access                      | **No**                                    |
| Voice                              | **No**                                    |

Mobile acceptance is explicitly **not claimed**.

## 10. Reproduce

```sh
cd /Volumes/EnderChest/Development/Repos/AI/Praxis/Techne
git rev-parse HEAD
node -v && pnpm -v && vp --version && cargo --version
vp i --frozen-lockfile
vp fmt --check docs/architecture/praxis-rebaseline docs/README.md
vp test run packages/contracts/src/orchestrationV2.test.ts packages/contracts/src/orchestrationV2ShellWire.test.ts
vp test run apps/server/src/workspace/TaskFolders.test.ts apps/server/src/terminal/Manager.test.ts apps/server/src/orchestration-v2/CheckpointService.test.ts
vp test run apps/server/src/persistence/Migrations.test.ts
vp test run apps/web/src/session-logic.test.ts apps/web/src/threadRoutes.test.ts
vp run --filter @t3tools/web build
```

Server measurement used `T3CODE_HOME=<isolated dir> node apps/server/src/bin.ts --no-browser --port 47999 --base-dir <isolated dir>`, capturing the PID at spawn and stopping that exact PID.

## 11. Remaining acceptance requirements

These items are tracked explicitly so verified evidence is never conflated with unverified surfaces:

| Requirement                              | Current status | Tracking / Gate                                                                                                         |
| ---------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Repo-local Node `26.14.0` pin            | **Verified**   | `mise.toml` (global host toolchain unchanged)                                                                           |
| Dev runtime & upstream service isolation | **Verified**   | PR #9 / [#5](https://github.com/berniemackie97/Techne/issues/5); zero non-loopback sockets & untouched `~/.t3/userdata` |
| Typecheck, lint & regression suite       | **Verified**   | 45/45 workspace typechecks, `vp lint`, `knip-check`, `i18n:check`, 162 focused tests pass                               |
| Isolated desktop launch & renderer RAM   | **Verified**   | Recorded in §12 below (isolated Electron desktop + owned backend on M4/16 GB)                                           |
| Deterministic fixture provider flows     | **Verified**   | Recorded in §12 below (`Replay (dev)` ACP fixture, zero paid credentials)                                               |
| Rust resource-monitor build & test       | **Pending**    | Required before Slice 12 performance budgets                                                                            |
| Mobile clients (device / simulator)      | **Unverified** | Do not claim mobile acceptance without device or simulator evidence                                                     |
| Voice input / output                     | **Unverified** | Tracked separately; requires audio hardware/fixture verification                                                        |
| Remote access (Tailscale / SSH / relay)  | **Unverified** | Tracked separately; no upstream T3 Connect relay in dev                                                                 |
| Real-provider smoke                      | **Unverified** | Requires explicit authorization (no paid/real credentials in fixtures)                                                  |
| Packaging & updater smoke test           | **Unverified** | Deferred until G4 distribution approval                                                                                 |

## 12. Slice 1 isolated desktop and deterministic fixture proof

Verified on Apple M4 MacBook Air (16 GB unified memory, macOS 27.2.1, Node `v26.14.0` via `mise.toml`) using built `apps/web/dist`, `apps/server/dist`, and `apps/desktop/dist-electron` under `PRAXIS_DEV_ISOLATED=1` with isolated `T3CODE_HOME` and `T3CODE_DESKTOP_USER_DATA_DIR` inside `.praxis-dev/verify-slice1` and the deterministic `Replay (dev)` ACP provider (`apps/server/scripts/dev-replay-agent.ts`):

- **Desktop + owned backend startup**: `8.58 s` cold launch to interactive workspace; `7.92 s` restart on the same isolated home.
- **Idle memory (Electron + owned backend tree)**: `1,695.7 MiB` total across 8 processes in dev mode (Electron main `198.5 MiB`, app renderer `205.5 MiB`, auto-opened DevTools renderer `888.4 MiB`, backend Node process `196.9 MiB`, helpers `127.0 MiB`, `t3-resource-monitor` `4.9 MiB`, idle Codex probe `74.7 MiB`; excluding DevTools, app + backend tree is `~807 MiB`).
- **Network & host isolation**: `lsof` across all 8 processes showed `0` non-loopback sockets; `0` upstream mentions (`ingest.t3.codes`, `relay.t3.codes`, `raw.githubusercontent.com/pingdotgg`, `clerk.t3.codes`) in logs; `~/.t3/userdata` mtime was unchanged.
- **All 8 acceptance checks passed live**:
  1. Single-folder Git engineering repo (`kind: "repository"`) ran a `Replay (dev)` turn with terminal and right-panel controls enabled.
  2. Personal workspace (`projects.ensurePersonal`, `kind: "personal"`, no `.git` directory) ran a `Replay (dev)` turn (`"Hello from Praxis personal assistant"` → `"first fixture turn complete"`).
  3. Full Electron + backend shutdown and restart preserved both engineering and personal conversations, messages, and capability badges without leaking enclosing Git repository identity.
  4. Direct authenticated WebSocket RPC calls on the personal thread/workspace were denied at the backend execution boundary with `EnvironmentAuthorizationError`: `terminal.open` (`capability:terminal`), `projects.writeFile` (`capability:filesystemWrite`, file not created on disk), `vcs.init` (`capability:git`), and `preview.open` (`capability:computerUse`).
  5. Historical projects/threads remain compatible (`WorkspaceCompatibility.regression.test.ts` + contract wire tests).
  6. Non-Git folder and multi-folder (`trackedFolders`) engineering projects created and loaded with `kind: "repository"`.
  7. Desktop UI and server capabilities agreed (`Personal` badge rendered; terminal drawer and right panel toggles disabled on personal threads and enabled on engineering threads).
  8. Engineering regression tests (`CheckpointCaptureService`, `WorkspaceFolders`, `ThreadTitleRegenerationService`, `Migrations`, `McpToolAccess`, `RuntimePolicy`, `clientPolicy`) all passed.
