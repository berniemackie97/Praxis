# Cross-repository responsibilities and general assistant architecture

## 1. Responsibility matrix

Sources: this audit, Logos ADR 0059 and `docs/architecture/rebaseline.md` (Logos `53790046`), Agora `doc/architecture/agora-rebaseline.md` (Agora `48d7da97`), Praxis bootstrap branch.

| Capability                                 | Authority                                                       | Techne role                                 | Logos                         | Agora                               | Praxis                           |
| ------------------------------------------ | --------------------------------------------------------------- | ------------------------------------------- | ----------------------------- | ----------------------------------- | -------------------------------- |
| Interactive conversation UI and lifecycle  | **Techne**                                                      | Owns                                        | none (headless)               | none                                | none                             |
| Agent orchestration, subagents, tool loops | **Techne** (interactive); Agora for workforce runs              | Owns interactive                            | does not own chat runtime     | Owns workforce run execution        | shared contracts only            |
| Provider adapters and model catalogs       | **Praxis-coordinated**; Techne has the working implementation   | Retains adapters behind capability boundary | no provider authority         | has its own adapters to reconcile   | reconciles ownership/credentials |
| Knowledge sources, originals, provenance   | **Logos**                                                       | Consumes                                    | Owns                          | operational evidence only           | none                             |
| Personal and agent memory                  | **Logos**                                                       | Consumes/contributes under approval         | Owns                          | task-scoped operational memory only | none                             |
| Learning and skills                        | **Logos**                                                       | Discovers/uses skills                       | Owns                          | has a skills catalog to reconcile   | none                             |
| Workforce, employees, org structure        | **Agora**                                                       | Presents                                    | none                          | Owns                                | none                             |
| Assignments, approvals, budgets, costs     | **Agora**                                                       | Presents and requests                       | none                          | Owns                                | none                             |
| Voice input/output                         | **Techne**                                                      | Owns                                        | does not own                  | has some voice code to retire       | none                             |
| Scheduled tasks and automations            | **Techne** (personal); Agora routines (workforce)               | Owns personal automation surface            | none                          | Owns workforce routines             | no duplicate scheduler           |
| Identity and sessions                      | **Praxis** platform identity; Techne environment sessions today | Enforces local auth                         | has its own security registry | has Better Auth/JWT                 | owns cross-component identity    |
| Cloud relay and remote access              | **Techne** today                                                | Owns                                        | none                          | Tailscale broker                    | shared transport decision        |
| Shared data synchronization                | **Praxis transport**                                            | client                                      | knowledge sync contract       | operational sync                    | owns transport                   |

### Duplication to resolve (not in this PR)

- Logos currently contains a full chat/agent/model platform (`docs/architecture/rebaseline.md` §1); it is being retired in Logos #562.
- Agora contains chat, voice, provider catalogs, memory connectors and a skills studio (Agora rebaseline §2.4); these are candidates to retire or relocate.
- Techne and Agora both have agent adapters and provider catalogs; Praxis #3 owns the reconciliation, not Techne alone.
- Techne must not add a knowledge/memory/skill store. Logos must not add a chat runtime.

## 2. What "general-purpose" means for Techne

A non-engineering conversation needs the same durable machinery as a coding thread: a conversation record, a provider session, turns, streaming, tool calls, approvals, attachments, cancellation, checkpoints for recovery, history and search. Nothing in that list requires Git or a repository.

The difference is **context**, not conversation:

| Concern           | Engineering thread                    | Personal assistant thread                                    |
| ----------------- | ------------------------------------- | ------------------------------------------------------------ |
| Working directory | repository checkout / worktree        | optional personal workspace directory                        |
| Tools             | shell, Git, test runners, code review | documents, knowledge search, memory, delegation, automations |
| Panels            | diff, terminal, PR, files             | citations, sources, memory review, employee status           |
| Permissions       | repository and command approvals      | data-scope and external-side-effect approvals                |
| Provider          | coding harness                        | same provider session where possible                         |

## 3. Constraint in the current model

Verified: `OrchestrationProjectShell` requires `workspaceRoot` (`packages/contracts/src/orchestrationProject.ts:14`), and thread shell records carry `projectId` (`packages/contracts/src/orchestrationV2.ts`, e.g. ~568, ~2579, ~5018). The server's checkpoint, worktree, diff and review services assume a Git workspace (`apps/server/src/checkpointing`, `git`, `workspace/TaskFolders.ts`).

Therefore a general assistant cannot be added cleanly as "another app". It either needs a synthetic project per conversation (works, but misrepresents the domain and invites empty-repo edge cases) or a first-class context abstraction.

## 4. Proposed general assistant architecture

**Proposal, not implemented.** Keep one orchestration runtime, one thread model, one event store, one provider boundary.

Owner direction (2026-12-11): proceed with this direction, but **do not make a real filesystem directory or repository a permanent domain requirement for every Praxis conversation**. A personal workspace directory is at most an initial compatibility mechanism for existing coding harnesses; the longer-term separation of conversational context, execution context and filesystem access must be investigated. Do not create directories, repositories or project records merely to satisfy legacy assumptions. Capability descriptors must change backend behavior and authorization, not only hide UI.

### 4.1 Typed workspace context

Replace "project is always a repository" with a project-level `kind` (or an equivalent capability descriptor) while keeping `workspaceRoot`:

```text
Project
  id, title, workspaceRoot          (always present; a real directory)
  kind: "repository" | "personal" | "knowledge" | "workforce"
  repositoryIdentity?              (repository only)
  defaultModelSelection
  scripts?, trackedFolders?        (repository only)
```

- `repository` preserves today's behavior exactly: worktrees, checkpoints, diffs, PRs, terminals.
- `personal` is a plain directory (e.g. `~/Praxis/Workspace`); Git panels and worktree actions are hidden by capability, not by forking the thread.
- `knowledge` and `workforce` are optional anchors for dedicated management conversations; the dedicated screens do not need to be threads.

Alternative considered: make `projectId` optional on threads. Rejected for the first slice because it touches the durable thread shell, search, sidebar grouping and many server projections at once; a project kind is a smaller, reversible change with the same user-visible result. The owner direction keeps this as a **compatibility step**, not the permanent model: a later slice should allow a conversation to exist without a filesystem project, separating conversational context from execution context and filesystem access.

### 4.2 Thread context capabilities

Expose a derived capability set on the thread (server-owned, rendered by clients):

```text
thread.capabilities = {
  filesystem, terminal, git, worktrees, checkpoints, diffs,
  pullRequests, knowledge, memory, workforce, automations
}
```

Orchestration and UI read capabilities, never the project kind directly, mirroring the provider capability pattern (`docs/internals/03_providers.md`). This prevents `if (kind === ...)` branching across the UI.

### 4.3 Assistant profiles

An assistant profile is a reusable, named bundle of instructions, model preference, tool policy and memory scope. It is Techne-owned configuration (not a canonical memory store). The existing agent/thread configuration and skills mechanisms can host it; provider instances remain per-account.

### 4.4 Persistent context

- Personal preferences and durable memory: **Logos**, read and written through its contract.
- Conversation history: **Techne** (SQLite projections and event log).
- Learned procedures: **Logos** skills.
- Employee execution history: **Agora** operational state.

Techne may cache retrieved context for a session but is never the canonical store.

### 4.5 Non-engineering tools

- Document analysis: existing attachment pipeline and previews.
- Knowledge-grounded answers: Logos retrieval contract returning evidence and citations.
- Delegation: Agora assignment contract.
- Automations: existing scheduled tasks/webhooks, generalized beyond projects.
- Voice: existing speech services.
- Multimodal: provider capability-driven; no new runtime.

## 5. Capability enforcement and authorization

Owner direction: a capability descriptor is a **server-side policy input**, not a UI hint.

- The server checks the thread's capabilities before starting terminals, filesystem writes, Git operations, worktree creation, checkpoints, computer-use tools or MCP tools that reach them.
- A personal thread does not inherit terminal/filesystem/Git/computer-use permissions merely because its provider harness supports them.
- The effective set is the intersection of the thread capability set, the caller's scopes and the runtime mode (same narrowing pattern as provider capabilities and peer-link mode ceilings).
- Clients render the effective set; hiding a control is never the boundary (`docs/internals/04_environment-auth.md`).
- Unknown capabilities fail closed.

## 6. Migration and compatibility

- Existing projects decode as `kind: "repository"`; no data migration is required if the field is optional with a repository default.
- Existing threads keep their `projectId`; no thread table change in slice 1.
- Clients negotiate the field through contracts (`packages/contracts`), with older-server compatibility.
- Sidebar grouping continues to group by project; personal projects simply have no repository identity.
- Validate against **all existing project types**, including non-Git directories, multi-folder projects and archived projects. Preserve old clients, historical threads, event replay, projections and persisted data compatibility.
- The longer-term no-project conversation model requires its own migration assessment before implementation.

## 7. Acceptance for the architecture

- A personal thread runs with no Git repository present and shows no diff/worktree/PR/terminal affordances it cannot use.
- The server denies terminal, filesystem write, Git and computer-use operations for a personal thread even when the provider could execute them.
- An engineering thread is behaviorally unchanged: project scripts, worktrees, checkpoints, diffs, review, terminals, PRs.
- Both use the same orchestration, event store, provider adapters and connection runtime.
- No second conversation runtime, database or provider catalog is introduced.
- Existing non-Git and multi-folder projects still load, replay and render.
