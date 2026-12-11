# Techne architecture inventory and engineering baseline

Baseline: Techne `main` at `4a68c84103da3859d8b363a009216590b1b795ed` (T3 Code v0.1.15). Counts were measured from the checked-out tree; no build or runtime measurement was executed in this audit.

## 1. Repository shape

pnpm monorepo (`pnpm-workspace.yaml`, Node `26.14.0`, pnpm `12.26.0`).

**Applications** (`apps/`)

| App                 | Package              | What it is                                                                                                                   |
| ------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `apps/server`       | `t3`                 | The environment: HTTP/WebSocket server, orchestration, providers, Git, terminals, MCP, auth, persistence, speech, scheduling |
| `apps/web`          | `@t3tools/web`       | React 19 + Vite web client, also served by the local server and hosted at `app.t3.codes`                                     |
| `apps/desktop`      | `@t3tools/desktop`   | Electron shell; can host the bundled server and act as a remote host                                                         |
| `apps/mobile`       | `@t3tools/mobile`    | React Native/Expo client (iOS, Android, tablets)                                                                             |
| `apps/mobile-nitro` | Nitro UI client      | Second mobile client built on Nitro modules                                                                                  |
| `apps/docs`         | `@t3tools/docs`      | Documentation site (blume)                                                                                                   |
| `apps/marketing`    | `@t3tools/marketing` | Marketing site                                                                                                               |

**Shared packages** (`packages/`, 34 total) include `contracts` (Effect Schema wire contracts), `client-runtime` (connection and domain state shared by web and mobile), `shared`, `provider-core` plus `provider-acp`, `provider-acp-registry`, `provider-cursor`, `provider-fx`, `provider-kiro`, `provider-muse`, `provider-opencode`, `provider-pi`, `provider-testing`; `source-control-*` (GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo, Gitea/gitcafe, Cursor Origin, TanStack Source); `ssh`, `tailscale`, `secret-provider-*`, `effect-acp`, `effect-codex-app-server`, `issue-tracker-jira`, `issue-tracker-linear`, `audio-cpp`.

**Other:** `native/resource-monitor` (Rust), `infra/relay` (T3 Connect relay), `evals/`, `scripts/`, `packaging/aur`, `patches/`, `third-party-licenses/`.

Measured source size (TS/TSX including tests): `apps/server/src` 766,668 lines; `apps/web/src` 502,872; `apps/mobile/src` 233,979; `packages/client-runtime/src` 164,818; `apps/desktop/src` 79,520; `packages/contracts/src` 40,194.

## 2. Runtime architecture

Documented in `docs/internals/01_architecture.md`, `00_glossary.md`, `09_connection-runtime.md`.

- **Environment/server owns execution.** `apps/server` owns provider processes, terminals, Git, checkpoints, durable state and project files. Remote clients must never substitute their own filesystem or credentials.
- **Clients are thin controllers.** `packages/client-runtime` owns connection supervision, retries, caches and subscriptions for web, desktop and mobile.
- **Contracts are the wire boundary.** `packages/contracts/src/rpc.ts` (~2,965 lines) defines the `WsRpcGroup`; `orchestrationV2.ts` defines the durable command/event/projection schemas.
- **Orchestration is event-sourced.** `apps/server/src/orchestration-v2/Orchestrator.ts` serializes commands and decides events without I/O; `EventSink.ts` commits events, projections, command receipts and outbox effects in one transaction; `EffectWorker.ts` runs post-commit side effects and feeds results back as commands.
- **Persistence is SQLite.** `apps/server/src/persistence/` with `Migrations/` (150 migration entries) and `statev2.sqlite` under the T3 home (`~/.t3/userdata` by default; `apps/server/src/config.ts`).
- **Desktop process isolation.** Native modules never load on the Electron main startup path (`docs/internals/01_architecture.md`). `apps/desktop/src/backend/DesktopBackendPool.ts` manages bundled server processes; `apps/desktop/src/electron/` wraps Electron APIs.

## 3. Domain model: environment → project → thread → turn

Glossary (`docs/internals/00_glossary.md`) and `packages/contracts/src/orchestrationProject.ts`:

- **Environment** – one running server, its machine, credentials, workspace access and state.
- **Project** – an environment-local workspace record with a required `workspaceRoot` filesystem directory, optional repository identity, scripts, tracked folders, default model and worktree mode.
- **Thread** – the durable conversation and work history for a project; survives provider process exits.
- **Turn** – one user-to-agent run.
- **Checkpoint** – a hidden Git ref snapshot of the workspace used for diffs and restore.
- **Worktree** – an optional separate Git checkout for a thread.

This is the central architectural constraint for general-purpose use: **the conversation is rooted in a filesystem project**, and several contracts make `projectId` required (for example `packages/contracts/src/orchestrationV2.ts` thread shell fields at lines ~568, ~2579, ~5018). Some related fields are optional for compatibility, but the product model assumes a project.

## 4. Client surfaces

**Web** (`apps/web/src`): TanStack Router (`routes/`), Effect Atom + zustand state, Tailwind v4, `components/ui` primitives, React Compiler enforced (`docs/internals/10_web-ui.md`). Existing routes include chat/thread views (`_chat.$environmentId.$threadId.tsx`, `_chat.issues.tsx`, `_chat.pull-requests.tsx`, `_chat.workflows.tsx`, `_chat.usage.tsx`), settings (`_chat.settings.*`, 25 pages including providers, projects, source control, tools, voice, worktrees, storage), pairing/connection and welcome.

**Desktop** (`apps/desktop/src`): Electron main (`main.ts`), preload, IPC, backend pool, window management, updater, safe storage, permissions, screen capture, SSH/Tailscale helpers, telemetry.

**Mobile** (`apps/mobile/src`): React Navigation native stack, workspace shell with phone/tablet/foldable layouts (`docs/internals/11_mobile-layout.md`), features for threads, diffs, terminal, voice, notifications, offline SQLite persistence.

**Composer and media:** rich-text composer (`apps/web/src/composer-*`), attachments and previews for Markdown, images, PDF, DOCX, PPTX and XLSX (`apps/web/package.json` dependencies `@betteroffice/*`, `pdfjs-dist`, `@pierre/*`), diffs (`@pierre/diffs`).

## 5. Agents, providers and model discovery

- Adapter boundary: `packages/provider-core/src/server/ProviderAdapter.ts`, `ProviderHost.ts`, `ModelCatalog.ts`, `driver.ts`.
- Server adapters: `apps/server/src/provider/` includes Claude (`ClaudeProvider.ts`, Claude Agent SDK), Codex (`effect-codex-app-server`), Antigravity (`AntigravityProvider.ts`), plus ACP registry and the `provider-*` packages (Cursor, Grok/fx, Kiro, Muse, OpenCode, Pi).
- Model manifest: `apps/server/src/provider/model-manifest.json`, bundled for offline startup and refreshed remotely (`docs/internals/03_providers.md`).
- Provider authentication belongs to each provider (ChatGPT/Codex and Claude sign-ins, API keys, ACP registry agents), separate from environment auth.
- Capabilities, not provider names, drive orchestration (`03_providers.md`): models, reasoning effort, permission modes, steering, fork/rollback, subagents.

## 6. Authentication, remote access and identity

Documented in `docs/internals/04_environment-auth.md`, `05_remote.md`, `06_t3-connect.md`.

- Environment-issued scoped sessions (pairing, bearer, DPoP, WebSocket tickets, per-RPC authorization in `apps/server/src/auth/RpcAuthorization.ts`).
- Cloud identity for T3 Connect uses **Clerk**; the relay lives in `infra/relay` (Cloudflare Workers/Alchemy, Axiom observability). Relay traffic is not in the data path except automation webhooks.
- Remote routes: direct HTTP/WebSocket, Tailscale (`packages/tailscale`), SSH (`packages/ssh`), T3 Connect managed tunnels.
- Guest links, peer links (`apps/server/src/peer/`), MCP OAuth for outside agents.
- Hosted web (`app.t3.codes`) stores its connection catalog in the browser.

## 7. Engineering capabilities (regression baseline)

Retain and protect:

| Capability                                         | Where                                                                                                                              |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Repository-aware conversations and project scripts | `apps/server/src/project`, `workspace/TaskFolders.ts`, `apps/web/src/projectScripts.ts`                                            |
| Coding agents and provider-specific controls       | `apps/server/src/provider`, `packages/provider-*`                                                                                  |
| Git operations, branches, worktrees                | `apps/server/src/git/GitManager.ts`, `GitWorkflowService.ts`, `worktreesDirectory.ts`                                              |
| Checkpoints, diffs, restore                        | `apps/server/src/checkpointing`, `orchestration-v2/Checkpoint*`                                                                    |
| Terminal sessions                                  | `apps/server/src/terminal/Manager.ts` (node-pty)                                                                                   |
| Code review, pull requests                         | `apps/server/src/pullRequest`, `review`, `packages/contracts/src/pullRequest.ts`, web `components/pullRequest`, `components/diffs` |
| Agent tool execution and MCP                       | `apps/server/src/mcp/`, `AgentMcpServers.ts`                                                                                       |
| Session history, search, archived threads          | `orchestration-v2`, `packages/contracts/src/threadSearch.ts`, settings pages                                                       |
| Model selection and reasoning effort               | `packages/contracts/src/modelSelection.ts`, `model.ts`, web `modelSelection.ts`                                                    |
| Approvals and permission modes                     | runtime modes and `CommandPolicy.ts`, `McpToolAccess.ts`, docs `permission-modes.md`                                               |
| Parallel workflows                                 | worktrees, subagents, scheduled tasks, workflows                                                                                   |

## 8. Already-general capabilities usable for non-engineering work

- Attachments and document previews (PDF, DOCX, PPTX, XLSX, images, EPUB).
- Voice input and output: server speech (`apps/server/src/speech/`), web capture (`apps/web/src/speech/`), Apple speech on desktop.
- Scheduled tasks, cron and webhooks (`apps/server/src/scheduledTasks`, `scheduling`, `workflows`).
- MCP tool surface, including scheduled/automation tools.
- Search, command palette, prompt stash, thread tags, issue trackers.
- Multi-surface clients, offline caches, remote access.

## 9. Constraints on non-engineering workflows

1. Threads require a project rooted at a directory; there is no first-class project-less conversation.
2. Worktree, checkpoint, diff, review and pull-request panels assume Git.
3. Navigation is thread/sidebar-centric; there is no area for knowledge, memory or workforce.
4. Provider adapters are coding-agent harnesses; general assistant conversation still needs a provider session.
5. Identity is environment + T3 Connect only; no Praxis-wide identity, Logos or Agora authorization.
6. No knowledge or memory UI and no canonical store for it; adding one inside Techne would duplicate Logos.
7. Settings are environment/project scoped; there is no personal-assistant profile concept.
8. Branding, updater, relay, analytics and package identities are upstream T3.

## 10. Tests and quality gates

2,130 test files: `apps/server` 550, `apps/web` 580, `apps/mobile` 277, `packages/client-runtime` 197, `apps/desktop` 124, `packages/contracts` 24 (plus packages and evals). `docs/internals/15_testing.md` defines unit, browser, mobile and real-app scenario tests. CI workflows in `.github/workflows/` include `ci.yml`, desktop/mobile/release pipelines. `vp run check:changed` is the per-change gate; repo-wide checks are CI-owned.

## 11. Performance and resources

- `native/resource-monitor` (Rust) plus `apps/server/src/resourceTelemetry/` tracks host and process-group usage.
- `docs/internals/16_performance-regressions.md` defines wire budgets and metrics; `scripts/metrics/` reports server/client/wire metrics.
- Target machine: Apple Silicon M4 MacBook Air, 16 GB unified memory. No measurement was performed in this audit; [09-roadmap-and-acceptance.md](09-roadmap-and-acceptance.md) defines the measurement plan.
