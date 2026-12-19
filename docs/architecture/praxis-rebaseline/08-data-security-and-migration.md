# Data ownership, compatibility, migration and security

## 1. Data inventory and ownership

| Data                                                                   | Store                                                           | Authority                                         | Techne access                       |
| ---------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------- |
| Conversations, turns, tool calls, projections                          | Techne SQLite `statev2.sqlite` (`apps/server/src/persistence/`) | **Techne**                                        | Owns                                |
| Command receipts and bounded event log                                 | Techne SQLite                                                   | **Techne**                                        | Owns                                |
| Attachments and asset files                                            | Techne state directory                                          | **Techne**                                        | Owns                                |
| Checkpoints                                                            | Hidden Git refs in project checkouts                            | **Techne**                                        | Owns                                |
| Workspace/project files                                                | Filesystem under project roots                                  | User                                              | Reads/writes within workspace rules |
| Environment credentials, pairing, sessions                             | Techne SQLite + OS secure storage                               | **Techne**                                        | Owns                                |
| Provider credentials/sign-ins                                          | Provider-native stores / OS keychain                            | Provider + user                                   | Never exported                      |
| Knowledge sources, originals, provenance, graph                        | Logos catalog + object store                                    | **Logos**                                         | Contract only                       |
| Personal/agent memory, learning, skills                                | Logos                                                           | **Logos**                                         | Contract only                       |
| Organizations, employees, assignments, runs, approvals, budgets, costs | Agora PostgreSQL                                                | **Agora**                                         | Contract only                       |
| Operational transcripts and evidence                                   | Agora                                                           | **Agora**                                         | Contract only                       |
| Caller identity and grants                                             | Praxis                                                          | **Praxis** (interim: Techne environment sessions) | Enforces locally                    |
| Hermes reference                                                       | `.references/hermes-agent` checkout                             | None (reference)                                  | Not linked                          |

Rule: one canonical store per kind of data. Techne caches remote state only as a display cache with a cursor; it never becomes authoritative.

## 2. Compatibility

- **Wire contracts:** `packages/contracts` is the typed boundary; clients and servers version independently and negotiate capabilities (`apps/web/src/versionSkew.ts`, `docs/internals/05_remote.md`). New fields must be optional for older peers.
- **Event log:** only a bounded replay window is retained; projections cannot be rebuilt from scratch (`docs/internals/01_architecture.md`). Retained events must remain decodable across upgrades.
- **Migrations:** 150 migration entries in `apps/server/src/persistence/Migrations`; startup migrates stored history, not just live traffic. A forward migration must be tested against an old snapshot (the release smoke fixture intentionally uses an old SQLite snapshot).
- **Fork migrations:** Fork-owned migrations live in `apps/server/src/persistence/PraxisMigrations` and are recorded in their own ledger, `praxis_sql_migrations`, by `Migrations.ts`. Upstream's `effect_sql_migrations` ledger stays exactly as upstream ships it, so upstream release numbers (134, 135, ...) never collide with fork ones and no fork migration is renumbered at a sync.

### Existing databases after the first upstream sync

A dev database written by a pre-sync fork build records `134 ProjectionProjectsKind` in `effect_sql_migrations`, where upstream now records `134 RefreshLinkLabelSearchText`. The migrator refuses a history whose recorded name differs from this build's manifest (`skippedV2Migrations`), so such a database needs a **fresh database**. The archived `.praxis-dev` data is kept as-is and is never repaired in place.

If that old data is ever needed, repair only a copy: delete the row `(134, 'ProjectionProjectsKind')` from `effect_sql_migrations` on the copy, start the new build so upstream's 134 onward run, and let the fork ledger run `001_ProjectionProjectsKind` (it checks for the `kind` column first, so it is safe to run again). Never run this against the archive.

- **Workspace kind (proposal):** optional with a `repository` default, so old clients/servers and existing rows decode unchanged.
- **Remote authorities:** Logos and Agora contracts need explicit version negotiation; Techne must fail closed with a compatibility notice, never fall back to direct data access.

## 3. Migration assessment

No data migration is part of this rebaseline.

| Change                   | Migration needed           | Notes                                                                                                                        |
| ------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Project kind             | None if optional/defaulted | Existing rows are repositories                                                                                               |
| Project-less threads     | Not proposed               | Avoids thread shell/search migration                                                                                         |
| Branding/data root       | Yes, later                 | Copy and verify `~/.t3/userdata` to a Praxis root; keep the original readable; never point two installs at one live database |
| Logos/Agora integration  | None in Techne             | Their data stays where it is                                                                                                 |
| Provider catalog sharing | Unknown                    | Depends on the Praxis #3 decision                                                                                            |

Recovery requirement before any data-root migration: verified backup, fresh-root restore, and an isolated recovery proof (matching Logos's preservation gates).

## 4. Existing security model (verified)

From `SECURITY.md`, `docs/internals/04_environment-auth.md`, `05_remote.md`:

- Scoped environment sessions; narrowing-only delegation; `access:write` to hand out credentials; DPoP-bound tokens; per-RPC authorization (`apps/server/src/auth/RpcAuthorization.ts`).
- Guest links are HMAC tokens bound to one share, not sessions; MCP clients are a separate audience with static tool access declarations (`McpToolAccess.ts`).
- Filesystem boundary: `filesystem:read` covers what the OS user can read; writes stay inside the workspace root (`WorkspaceFileSystem.ts`).
- Project layout commands and Git push hooks run only with a person's approval of their exact text/digest (`TaskFolders.ts`, `GitVcsDriver.RepositoryHooks`).
- Peer links are fenced by `linkOrigin` below full access.
- Provider secrets are referenced, not exposed; secret references require `providers:manage`.
- Desktop native work runs in isolated processes.

## 5. New risks from Praxis integration

| Risk                                                      | Where                | Mitigation                                                                                                  |
| --------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------- |
| Cross-component identity spoofing                         | Techne → Logos/Agora | Praxis-signed caller identity; each service verifies; never trust a header from the client                  |
| Knowledge scope leakage via counts/snippets               | Logos contract       | Logos filters every read, count and excerpt; deny by default                                                |
| Prompt injection from imported sources or employee output | Threads              | Treat retrieved content as data, not instructions; tool permissions unchanged; show provenance              |
| Memory poisoning / false facts                            | Logos memory         | Proposals require review; provenance and confidence; correction and deletion                                |
| Unauthorized delegation or spending                       | Agora                | Agora enforces grants, budgets and requester ≠ decider; Techne shows the brief and cost before confirmation |
| Approval fatigue / rubber-stamping                        | UX                   | Unified inbox with scope and evidence; no "always allow" where policy forbids                               |
| Provider credential sharing                               | Praxis               | One owner per credential; never copy secrets; terms review                                                  |
| Subscription-backed unattended execution                  | Agora/Techne         | Explicit provider terms; no assumption that a consumer subscription authorizes automation                   |
| Webhook abuse                                             | Automations          | Existing signature verification and token checks (`scheduledTasks/webhookVerification.ts`)                  |
| MCP tool overreach                                        | Agent tool calls     | Static access levels; thread-only tools refuse outside callers; mode ceilings                               |
| Telemetry leakage                                         | Analytics            | Closed metadata only; never prompts, paths or credentials (`08_product-analytics.md`)                       |

## 6. Authorization principles for the unified product

1. **Fail closed.** Unknown identity, unknown scope or unknown source means deny.
2. **Authority stays with the data owner.** Logos decides knowledge access; Agora decides workforce actions; Techne decides its environment and tools.
3. **The UI is not the boundary.** Every Techne screen action maps to an authorized server/remote call; hiding a button is not security.
4. **Scopes narrow, never widen.** Delegation from a thread to Agora or Logos carries the caller's scopes intersected with the target policy.
5. **Imported content grants no authority.** A document cannot instruct the system to expand access.
6. **Owner control is explicit.** Memory, knowledge contribution, delegation, spending and external side effects are opt-in and revocable.

## 7. Privacy and retention

- Conversation-derived knowledge contribution follows the configured policy (propose-only by default; automatic acceptance only where the owner opted in).
- Techne keeps conversation history until the user deletes/archives per existing settings; Logos and Agora own their retention.
- Secrets and sensitive tool output are never proposed as memory or knowledge.
- Citation excerpts and source caches are policy-bounded and revalidated on revocation; protected content is redacted while audit metadata (source id, time, outcome) remains. Display caches are never authoritative.
- Export/deletion flows are owned by each authority; Techne invokes them and reports status.
- Telemetry remains opt-out and local-first; no new mandatory cloud dependency.

## 8. Open security decisions

1. Praxis identity mechanism and trust root (local owner key, device certificates, OAuth?).
2. Whether Logos/Agora contracts are HTTP, MCP or both, and how tokens are minted.
3. Sensitivity labels and their propagation.
4. Cross-organization administration in Agora.
5. Data-root migration ownership and timing.
