# Provider, execution and shared platform assessment

## 1. What Techne has today (verified)

- **Adapter boundary:** `packages/provider-core/src/server/ProviderAdapter.ts`, `ProviderHost.ts`, `driver.ts`, `ModelCatalog.ts`, `capabilities` via `compatibility.ts`, `usage.ts`, `usageLimits.ts`.
- **Drivers:** `packages/provider-*` for ACP, ACP registry, Cursor, fx (Grok), Kiro, Muse, OpenCode, Pi; server-side Claude (Agent SDK), Codex (`effect-codex-app-server`), Antigravity (`apps/server/src/provider/AntigravityProvider.ts`).
- **Instances:** credentials and session state are per provider instance, not per driver kind (`docs/internals/03_providers.md`).
- **Model discovery:** bundled `apps/server/src/provider/model-manifest.json` plus remote refresh; provider catalogs where available.
- **Session lifecycle:** open/resume/stop, startup phases, cancellation gated on turn-started, subagent routing, terminal settlement.
- **Tools and MCP:** per-thread authenticated MCP server injected into agents; ACP MCP bridge.
- **Usage:** `apps/server/src/usage`, provider usage limits.
- **Auth:** provider-native sign-ins (ChatGPT/Codex, Claude, Cursor, API keys, ACP agents) are separate from environment sessions.

## 2. Assumptions embedded in the current design

| Assumption                                                    | Consequence                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A provider is a coding-agent harness with a working directory | General assistant turns still need a workspace context                       |
| Provider capabilities are declared, not emulated              | Non-coding providers degrade cleanly, but a missing capability is visible    |
| Sessions belong to a thread and are resumable                 | Memory/context across threads must come from Logos, not the provider         |
| Credentials are per instance and stripped of ambient env      | Multiple accounts are safe; global credential sharing is not assumed         |
| Consumer CLI subscriptions are the user's own                 | Unattended execution, credential redistribution and proxying are not implied |
| Local and remote environments behave the same                 | Provider execution stays on the environment that owns the workspace          |

## 3. Provider authority for Praxis

Techne has the most complete working provider layer today; Agora has its own adapters and provider catalogs (Agora rebaseline §2.4); Logos is retiring its model/provider management (Logos ADR 0059 item 3). This creates a real decision for Praxis #3:

- **Option A (recommended for review):** Praxis owns a _provider catalog and credential policy_ contract; Techne keeps the interactive adapter implementation; Agora keeps execution adapters for workforce runs. Shared metadata (driver ids, capabilities, model catalog) is coordinated, not duplicated.
- **Option B:** Techne's provider layer becomes a shared Praxis service consumed by Agora. Larger change; risks coupling interactive latency to workforce load.
- **Option C:** each component keeps independent adapters. Rejected: three catalogs and credential stores diverge.

No option is chosen here. Techne recommends A as the smallest change that removes duplication without a new resident service.

### Rules that should survive any choice

- Provider-specific features (reasoning effort, permission modes, steering, subagents, usage limits) remain available through capabilities.
- Never fake a permission mode the provider does not enforce (`docs/internals/03_providers.md`).
- Never reuse upstream OAuth client identities or distribution credentials.
- A subscription is not a license for unattended or redistributed execution.
- Credentials never leave the environment that owns them; clients never receive raw provider secrets.

## 4. Shared platform requirements for the Praxis workstream

This is Techne's input to Praxis #3, not a binding decision. Owner direction (2026-12-11): coordinate assistant profiles, provider configuration, execution identities, agent identities, automation, scheduling, authentication and authorization through Praxis #3. Do not establish another competing platform-wide registry, credential store, scheduling system or execution engine. Techne owns interactive conversation state and the user experience while consuming shared capabilities through appropriate contracts. A unified approvals inbox is a presentation of authoritative approval records from their owning subsystems, not a new approval authority.

1. **Identity and authorization.** One caller identity across Techne, Logos and Agora, with scoped grants; local-first owner identity; no shared mutable database required. Techne's environment sessions (`apps/server/src/auth/`) are a working local model but not a platform identity.
2. **Service contracts and versioning.** Typed, versioned APIs plus event streams for knowledge/memory and workforce; capability negotiation like Techne's client/server version skew handling (`apps/web/src/versionSkew.ts`).
3. **Provider and credential ownership.** A single decision per provider kind, with explicit terms for subscriptions versus API keys; no credential copying between components.
4. **Execution ownership.** Interactive runs in Techne; workforce runs in Agora; no duplicate orchestration engine. Shared harnesses only where licensing and terms permit.
5. **Configuration.** Environment, project, organization and personal scopes with explicit ownership; no silent fallback between environments (`docs/internals/01_architecture.md`).
6. **Observability.** Local-first logs and metrics; no mandatory cloud telemetry. Techne's analytics is opt-out and server-owned (`08_product-analytics.md`).
7. **Resource limits.** One machine, 16 GB, multiple runtimes; concurrency caps, idle compaction and bounded queues are required by every component.
8. **Recovery.** Durable stores with backup/restore proof (Logos already has recovery sets); no cross-component transaction assumed.
9. **Extensions.** MCP for tools, plugins where a component already has a plugin boundary; no universal plugin framework prematurely.
10. **Synchronization transport.** Praxis owns device identity and transport; Logos owns knowledge-specific sync semantics; Agora owns operational sync. Do not build a shared message bus without measured need.
11. **Transport shape (owner direction).** Typed management interfaces for application workflows, scoped MCP tools for agent workflows and versioned events for asynchronous updates. Both interfaces invoke the same authoritative operations and authorization policies; no duplicate business logic. Wire protocol, identity, discovery, event semantics and compatibility remain provisional pending Praxis #3.

## 5. Execution topology constraints

- Techne's server is one Node process per environment; desktop bundles it (`apps/desktop/src/backend/DesktopBackendPool.ts`).
- Agora's baseline runs an Express server with embedded PostgreSQL and many workers (Agora rebaseline §2.1).
- Logos is a .NET modular monolith with SQLite (Logos ADR 0059).
- These are three different runtimes. A single shared process would create deployment and trust coupling with no proven benefit. Prefer separate processes with explicit contracts, measured on the target machine.

## 6. Provider integration for non-engineering work

- Use the same provider session and adapter where the provider supports general conversation.
- For providers that only expose coding harnesses, a personal thread is still a normal session with a personal workspace directory.
- Assistant profiles select model and instructions; they do not create a second provider stack.
- Usage and cost reporting stays per environment/provider instance; Agora owns workforce accounting.

## 7. Open questions

1. Which provider catalog is authoritative for Praxis?
2. Are provider credentials ever shared between interactive and workforce execution?
3. Does Praxis need a local model gateway, or are per-component adapters sufficient?
4. How are subscription-backed CLIs treated for scheduled/unattended work?
5. Which component owns model discovery refresh and offline manifests?
