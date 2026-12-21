# Praxis Workflow + Memory Plan

Status: synthesized plan only. No repo edits, no git. Written 2026-12-20.

Sources: `n8n-paperclip.md` (workflow platform research, cited as **A**) and `langchain-hermes.md` (agent runtime + memory research, cited as **B**), plus `docs/praxis/{architecture,capability-gap-map}.md` and repo `AGENTS.md`. Facts marked **UNVERIFIED** in the sources stay marked here.

Assumptions: MVP runs on the T3 TypeScript server (`apps/server`); the Rust core is a future rewrite behind `/v1/*` contracts. Bot-organization redesign is in flight (many-to-many project membership, task-scoped orchestration, front-desk pin removed). n8n is reference-only (Sustainable Use License); Paperclip, LangChain ecosystem and Hermes are MIT. Every branch gets a full Neon review before merging to `main`.

---

## 1. Executive summary

**What we build.** Three pillar slices on the existing server, not a new platform:

| Pillar     | MVP scope                                                                                                                                       | Anchor                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **Argos**  | Bot organization v2, agent-as-step, roster/residency/routines, approvals/budgets, workflow authoring (DAG → forms), connector model, run ledger | `apps/server/src/argos/`, `apps/server/src/workflows/`            |
| **Logos**  | One governed memory service: contract, store, provenance, revisions/revocation, scoped recall, propose-only extraction, skills                  | `apps/server/src/logos/`, `packages/contracts/src/logosMemory.ts` |
| **Techne** | One inbox, workflow surfaces, agent/workforce pages, mobile run views. Presentation only, never a second authority                              | `apps/web/`, `apps/mobile/`                                       |

**In what order.**

1. **Foundations** - Neon gate, `toolAccess` enforced at dispatch, memory contract + `LogosMemoryClient`, bot organization v2, profile `memoryScope`, step-kind registry.
2. **Workflow/agent imports** - cron + trigger policies, DAG/forms, credential-bound HTTP/MCP/knowledge steps, profile-aware agent steps, approvals, budgets, replay/pin/history/templates/metrics, bot residency/inbox/skills/notepad, worker scale-out.
3. **Memory/self-learning** - revisions/revocation, scoped recall, review inbox, memory tools, background extraction, consolidation, policy, revocation propagation, quality harness, export/delete, recall injection, bot isolation, cross-environment read, skill proposals, memory step.

**Differentiator.** Agent-native workflow steps + governed, revocable, provenance-backed memory + capability gating enforced at dispatch + local-first durability. In one line: **LangChain's composability without its storage assumptions, Hermes' learning loop without its trust assumptions, n8n's UX lessons without its license.**

**Scope counts.** 50 source backlog items (24 in A, 26 in B) → 48 after 2 merges → 49 with the added bot-organization item. The Neon gate is a process gate (E0-P01), not a feature. 5 derived E6 mobile surface rows.

---

## 2. Unified architecture

### 2.1 Placement

| Concern                                                                    | Owner         | Where                                                                                                                       | Source |
| -------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| Workflow engine (runs, journal, durable deferreds)                         | Techne/shared | `apps/server/src/workflows/` stays upstream; no rewrite                                                                     | A      |
| Workflow extension layers (step kinds, connector bindings, trigger policy) | Argos         | `apps/server/src/argos/workflows/`                                                                                          | A      |
| Agent identity contract                                                    | Argos         | `packages/contracts/src/agentProfile.ts`; service under `apps/server/src/argos/agentProfiles/`                              | A+B    |
| Agent roster, residency, routines, budgets, approvals                      | Argos         | `apps/server/src/argos/` + `argos_*` tables                                                                                 | A      |
| Memory service (canonical)                                                 | Logos         | `apps/server/src/logos/` (`MemoryStore.ts`, `LogosMemoryClient.ts`)                                                         | B      |
| Memory contract                                                            | Shared        | `packages/contracts/src/logosMemory.ts`                                                                                     | B      |
| Knowledge client                                                           | Logos         | existing `apps/server/src/knowledge/LogosKnowledgeClient.ts` (`knowledge/1`)                                                | B      |
| Memory data                                                                | Logos         | `logos_memory_*` tables via `PraxisMigrations` (`praxis_sql_migrations` ledger)                                             | B      |
| Workflow data                                                              | Techne        | upstream `workflow_*` tables                                                                                                | A      |
| Argos data                                                                 | Argos         | `argos_*` tables via `PraxisMigrations`; existing `agent_profiles`                                                          | A      |
| Wire contracts                                                             | Shared        | `workflow.ts`, `agentProfile.ts`, `logosMemory.ts`, `argos.ts`, `rpc.ts`                                                    | A+B    |
| MCP surfaces                                                               | Shared        | `mcp/toolkits/{workflow,memory,orchestrator}/`                                                                              | A+B    |
| Web UI                                                                     | Techne        | `components/{workflows,argos,logos}/`, one inbox                                                                            | A+B    |
| Mobile UI                                                                  | Techne        | `apps/mobile/src/features/{workflows,inbox,projects}/`                                                                      | A+B    |
| Capability gates                                                           | Shared        | `workspaceContext.ts`, `ThreadCapabilitiesService`, `McpToolAccess`, `RuntimePolicy`                                        | A+B    |
| Event history                                                              | Shared        | `orchestration-v2/` event store; memory events stay Logos-owned, orchestration holds references only                        | A+B    |
| Rust boundary                                                              | Praxis        | `/v1/memories*`, `/v1/agents*`, `/v1/assignments*`, `/v1/approvals*`, later `/v1/workflows*`; thin TS adapters until parity | A+B    |

**Data rule.** One writer per table family. Memory tables are Logos-owned even though they share the MVP SQLite file; Argos tables are Argos-owned; workflow tables stay Techne's. Cross-pillar reads go through contracts/services, never SQL.

### 2.2 Memory model (Logos)

| Element    | Values                                                                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kinds      | `semantic.fact`, `semantic.profile`, `episodic.summary`, `episodic.example`, `procedural.rule`, `procedural.skill_ref`                                                     |
| Scopes     | `personal`, `profile` (bot), `project`, `thread`, `environment`                                                                                                            |
| Namespace  | `(environmentId, scopeKind, scopeRef, kind)`                                                                                                                               |
| Narrowing  | Child effective read set = own scopes ∪ parent-granted; never siblings. Same rule as `resolveChildAgentProfile`                                                            |
| Recall     | Two-tier: small always-on pack + on-demand search. FTS5 lexical first, optional local embeddings                                                                           |
| Write flow | Turn settles → extraction (debounced, idempotent) → proposal (evidence required) → review or policy auto-approve → record + revision + evidence + event in one transaction |
| Revocation | Append-only revisions, status change + tombstone; recall filters revoked at query time; citations redact                                                                   |

Status values: `active`, `superseded`, `revoked`. Proposals never enter recall. Every activated memory has ≥1 evidence row (thread/message, knowledge citation, tool call, URL, manual).

### 2.3 Shared infra (build once)

| Primitive                      | Serves                                                    | Rule                                                                                    |
| ------------------------------ | --------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Agent profile / identity       | bots, memory scope, workflow agent steps, voice persona   | One profile entity; extend, never fork                                                  |
| Capability descriptor + scopes | all pillars                                               | Reuse the fail-closed `ThreadCapabilities` functions; `toolAccess` enforced at dispatch |
| Event-sourced state            | bots, workflows, memory references, inbox                 | One event store; memory keeps its own event log inside Logos                            |
| MCP toolkit pattern            | memory, knowledge, workflow, agent profiles               | Declare access statically; refuse outside callers where thread-only                     |
| Milestones / activity feed     | memory review, workflow questions, bot approvals, budgets | One presentation inbox; authorities stay in Logos/Argos/engine                          |
| Provider abstraction           | agent steps, extraction, voice                            | Providers stay at the adapter boundary; no Praxis-owned loop in MVP                     |
| Secret providers               | workflow credentials, connectors                          | Named entries only; never inline in definitions or run logs                             |
| Client-runtime state slices    | profiles, workflows, memory, inbox                        | One pattern shared by web and mobile                                                    |

### 2.4 Reconciliation: where the documents disagree

| #   | Topic                | A says                                                                                       | B says                                                                                     | Pick                                                                                                                     | Why                                                                                                                        |
| --- | -------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | Scheduler            | Enrich triggers now; fold `scheduledTasks` into workflows later as one scheduler             | Adapt existing scheduled tasks with notepad + ledger + delivery outcomes; no new scheduler | Enrich `ScheduledTaskService` now, converge behind workflow triggers later, never run a third scheduler                  | Both avoid duplication; enriching first is cheap and the merge needs trigger policies that do not exist yet                |
| 2   | Knowledge transport  | One MCP/HTTP connector model shared by chat, bots and workflows                              | Open decision: keep `knowledge/1` HTTP local-owner vs move to MCP/Praxis transport         | MCP for agent-facing tools; HTTP `knowledge/1` for the internal Logos client                                             | Agents already speak MCP; the Logos client is a service adapter, not a tool. Shared capability gating keeps them one model |
| 3   | Inbox authority      | One inbox for workflow questions, bot approvals, budgets                                     | Logos owns memory review (propose/approve/reject)                                          | One inbox UI; per-pillar authority: Logos memory, Argos workforce/budgets, engine run questions                          | Matches architecture boundary and capability-gap-map open decision 12: inbox is presentation, never a second authority     |
| 4   | Agent loop ownership | Implement Paperclip's agent-as-employee on `AgentProfile` + threads                          | Adopt middleware hook points; keep provider-owned loop                                     | Argos owns identity/residency; provider adapter keeps the loop; memory/policy hooks at a middleware seam                 | Avoids a second runtime and a second agent entity at once                                                                  |
| 5   | Rust cutover         | Workflow runs stay in Techne until the core has a workflow contract; Argos state moves later | TS Logos service now, Rust behind the same contract later                                  | Contract-first: TS adapters now, Rust behind the same contract only after conformance + revocation parity; no dual-write | The Rust core is not at provider/runtime parity yet; blocking the MVP on it inverts the dependency                         |
| 6   | Extraction default   | (no stance)                                                                                  | Propose-only by default                                                                    | Propose-only; auto only for `episodic.summary` after a trial                                                             | One bad autonomous write poisons every future turn                                                                         |
| 7   | Vector retrieval     | (no stance)                                                                                  | Lexical first, optional local embeddings                                                   | Lexical first, embeddings optional and local                                                                             | Local-first forbids a mandatory vector service                                                                             |
| 8   | Bot residency        | Event-driven default, timers opt-in                                                          | One bot per profile, trigger-bound, no autonomous spawning beyond `spawnPolicy`            | Same: event-driven default, timer opt-in, trigger-bound                                                                  | The two agree; one item (`E2-A07`)                                                                                         |

---

## 3. Deduplicated backlog

49 feature items: `E2` 12, `E3` 14, `E4` 23. Source column: A, B, A+B merged, ADDED.

### 3.1 E2 - Argos (agents, workforce, bot organization)

| ID     | Item                                          | Acceptance (one line)                                                                                                               | Source                |
| ------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| E2-A00 | Bot organization v2                           | A bot belongs to many projects, orchestration is task-scoped, the front-desk pin is gone, and web/mobile read one membership model. | ADDED                 |
| E2-A01 | `memoryScope` on `AgentProfile` and binding   | Profile carries scope; resolution narrows under the parent; absent scope means personal and fails closed.                           | B                     |
| E2-A02 | Bot memory isolation                          | Two sibling bots cannot read each other's profile memory; a parent reads a child's scope only if granted.                           | B                     |
| E2-A03 | Pre-turn recall injection                     | Recall block is injected as configuration, not user text, budgeted, and cites memory ids.                                           | B                     |
| E2-A04 | Per-profile write policy                      | A child cannot widen write scope or extraction mode beyond its parent.                                                              | B                     |
| E2-A05 | Activity inbox                                | Memory proposals, questions and approvals appear in one feed with actor/profile; ack clears without deleting the record.            | B                     |
| E2-A06 | Call-time tool capability enforcement         | A tool disabled by profile policy is refused at dispatch, proven by a test that a stored-but-disabled tool cannot run.              | B                     |
| E2-A07 | Bot wakeup triggers + trigger-bound residency | A bot bound to a trigger wakes on inbox item, assignment or mention, survives restart, and produces no duplicate turns or effects.  | A+B (merged E4-WF-21) |
| E2-A08 | Praxis skill store v1                         | List/view/load with progressive disclosure; full skill text never in the base prompt.                                               | B                     |
| E2-A09 | Skill proposal from completed work            | A proposed skill is staged by default and cannot load before approval.                                                              | B                     |
| E2-A11 | Scheduled task notepad + delivery outcome     | Cursor survives runs; execution and delivery are recorded separately with distinct statuses.                                        | B                     |
| E2-A12 | Cross-environment memory read                 | Paired-environment recall returns only authorized scopes and honors owner-side revocation.                                          | B                     |

### 3.2 E3 - Logos (memory)

| ID     | Item                                                                       | Acceptance (one line)                                                                                                                  | Source |
| ------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| E3-M01 | Memory contract v1 (`packages/contracts/src/logosMemory.ts`)               | Schemas decode/encode, reject excess keys, enforce bounds, and have table-driven tests.                                                | B      |
| E3-M02 | Memory store + migrations + `LogosMemoryClient`                            | Create/read/update commit with their event row in one transaction; migration replays idempotently; the client is the only entry point. | B      |
| E3-M03 | Provenance requirement                                                     | A write with no evidence ref is rejected with a typed error; every read returns its evidence.                                          | B      |
| E3-M04 | Revisions, supersession, revocation                                        | History returns the full chain; revoking removes the memory from recall in the same query and leaves a tombstone.                      | B      |
| E3-M05 | Scoped recall API                                                          | Scope filtering is server-side; a cross-scope read fails, with a leak test proving no sibling/profile bleed.                           | B      |
| E3-M06 | Recall context pack                                                        | Deterministic order, token budget respected, every line carries a memory id and citation.                                              | B      |
| E3-M07 | Review inbox (propose/approve/reject)                                      | Pending proposals never enter recall; approve commits, reject tombstones with actor and reason.                                        | B      |
| E3-M08 | Hot-path memory tools (`memory_propose`, `memory_search`, `memory_forget`) | Calls without the `memory` capability are refused at dispatch; tools declare access like existing toolkits.                            | B      |
| E3-M09 | Background extraction pipeline                                             | One extraction per settled turn, idempotent by turn id, debounced, cancellable, never blocks the turn.                                 | B      |
| E3-M10 | Consolidation and dedupe                                                   | Duplicate facts collapse to one active record; the prior record is superseded, not deleted.                                            | B      |
| E3-M11 | Memory policy object                                                       | Extraction mode, retention days and sensitivity ceiling apply to the next turn and are visible in the UI.                              | B      |
| E3-M12 | Revocation propagation                                                     | A revoked memory redacts in thread citations and the knowledge panel within one refresh.                                               | B      |
| E3-M13 | Memory quality harness                                                     | Golden recall/extraction set; precision@5 and extraction precision gates fail CI on regression.                                        | B      |
| E3-M14 | Export and delete                                                          | Export all scopes to JSON; delete removes content and keeps only tombstones and audit ids.                                             | B      |

### 3.3 E4 - Argos workflows (engine + Techne surfaces)

| ID       | Item                                | Acceptance (one line)                                                                                                        | Source                |
| -------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| E4-WF-01 | Step-kind registry                  | A step kind declares name, params schema, return schema and docs; `step()` runs a registered kind by id.                     | A                     |
| E4-WF-02 | Step catalog browser                | The Workflows page lists registered kinds with search, docs and example params.                                              | A                     |
| E4-WF-03 | Read-only run DAG                   | A definition or run renders as a graph of steps, waits and branches from definition metadata.                                | A                     |
| E4-WF-04 | Form-based step configuration       | Selecting a node edits params in a form and writes a validated TS diff to the definition.                                    | A                     |
| E4-WF-05 | Step-output picker                  | The editor inserts a typed reference to a prior step's output without hand-writing the path.                                 | A                     |
| E4-WF-06 | Cron + timezone triggers            | `cron("0 9 * * 1-5", { timezone })` fires on schedule and is listed with its next run time.                                  | A                     |
| E4-WF-07 | Trigger catch-up/concurrency policy | Each trigger declares `skip_missed`, `coalesce` or `queue`, and a missed tick behaves as declared.                           | A                     |
| E4-WF-08 | Error-handler workflow hook         | A workflow declares `onError: "name"`; a failed run invokes it with run, step and error payload.                             | A                     |
| E4-WF-09 | Replay/retry from step              | A failed or completed run re-runs from a chosen step with prior results pinned.                                              | A                     |
| E4-WF-10 | Pinned/mock step output             | A step's JSON output can be pinned for dev runs; production runs ignore pins.                                                | A                     |
| E4-WF-11 | Credential binding per step         | A step references a named secret-provider entry resolved at run time, never stored in the definition or run log.             | A                     |
| E4-WF-12 | HTTP request step                   | `http({ method, url, headers, body, credential })` runs with timeouts, retries and a size cap.                               | A                     |
| E4-WF-13 | MCP tool step                       | Any configured MCP tool is callable as a typed step under the same access declarations as chat.                              | A                     |
| E4-WF-14 | Knowledge search/open step          | `knowledge.search` / `knowledge.open` return Logos results with citation ids usable as later inputs.                         | A                     |
| E4-WF-15 | Memory read/propose step            | `memory.read` / `memory.propose` go through Logos; failure pauses the run with a typed error.                                | A+B (absorbed E2-A10) |
| E4-WF-16 | Agent-profile step option           | `agent({ brief, profile })` resolves the profile's model, tools, instructions and memory scope, never widening the caller's. | A                     |
| E4-WF-17 | Approval policy on `ask`            | `ask` accepts approver roles, timeout and escalation; the inbox shows only eligible approvers.                               | A                     |
| E4-WF-18 | Definition history and restore      | Every saved version lists with a diff and restores; runs keep their starting version.                                        | A                     |
| E4-WF-19 | Run metrics                         | Per-step queue time, duration, attempts and outcome are queryable and export as JSON.                                        | A                     |
| E4-WF-20 | Workflow templates                  | A gallery of starter definitions previews and installs into `~/.t3/workflows/`.                                              | A                     |
| E4-WF-22 | Workflow and agent budgets          | A workflow or agent declares a token/cost budget; runs pause at the cap with a visible reason and a raise approval.          | A                     |
| E4-WF-23 | Worker scale-out                    | Runs execute on a second server process sharing the store, with at-most-once step execution proven by tests.                 | A                     |
| E4-WF-24 | Run transcript export               | A run exports as Markdown/JSON including steps, agent replies, questions and artifacts.                                      | A                     |

### 3.4 E6 - Mobile surfaces (derived, not new features)

| ID        | Parent             | Acceptance (one line)                                                              |
| --------- | ------------------ | ---------------------------------------------------------------------------------- |
| E6-MOB-01 | E2-A00             | Mobile project screens show many-to-many membership and no front-desk pin.         |
| E6-MOB-02 | E2-A05             | Mobile inbox lists and acks approvals/questions, covered by tests.                 |
| E6-MOB-03 | E4-WF-03, E4-WF-17 | Mobile run screens render progress and answer policy-gated asks, covered by tests. |
| E6-MOB-04 | E4-WF-24           | A finished run can be shared/exported from mobile.                                 |
| E6-MOB-05 | E4-WF-22           | A run paused at budget shows the reason and an approval action on mobile.          |

### 3.5 Merged or dropped from the source lists

| Item                        | Disposition          | Why                                                              |
| --------------------------- | -------------------- | ---------------------------------------------------------------- |
| E2-A10 Workflow memory step | Merged into E4-WF-15 | Same feature under two ids                                       |
| E4-WF-21 Bot wakeup trigger | Merged into E2-A07   | Trigger and residency are one mechanism                          |
| E3-M07 vs E2-A05            | Kept separate        | M07 is the Logos review authority; A05 is the inbox presentation |
| E4-WF-19 vs E2-A11          | Kept separate        | WF-19 is per-step metrics; A11 is notepad + delivery outcome     |

Nothing else dropped; the remaining 48 source items are all in the tables above.

---

## 4. Sequencing

### Phase 1 - Foundations

| Items                                             | Depends on         | Exit criterion                                                                                      |
| ------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------- |
| `E0-P01` Neon gate (standing, every branch)       | -                  | Every branch has a full Neon review before `main`.                                                  |
| `E2-A00` bot organization v2                      | in-flight redesign | Many-to-many membership, task-scoped orchestration, no front-desk pin, one model across web/mobile. |
| `E2-A06` `toolAccess` at dispatch                 | -                  | Stored-but-disabled tools cannot run.                                                               |
| `E3-M01` memory contract                          | -                  | Contract decodes/encodes and is test-covered.                                                       |
| `E3-M02` store + migrations + `LogosMemoryClient` | M01                | One transactional write path; idempotent migration; client is the only entry point.                 |
| `E3-M03` provenance requirement                   | M02                | Unsourced writes rejected; reads return evidence.                                                   |
| `E2-A01` `memoryScope` on profile                 | M01                | Scope narrows under the parent and fails closed when absent.                                        |
| `E4-WF-01` step-kind registry                     | -                  | A registered step kind runs from `step()`.                                                          |

Dependency rules: A06 before any memory/agent tool ships (M08, WF-13, WF-15/16). M01 → M02 → M03 → M05/M06. A00 before A05/A07 and before project-scoped automation changes. WF-01 before every other E4 item. The Neon gate applies to every branch in every phase, not just Phase 1.

### Phase 2 - Workflow/agent imports

| Items                                    | Depends on                                           | Exit criterion                                                                                                                                                                                  |
| ---------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E4: WF-02..14, WF-16..20, WF-22..24 (21) | Phase 1 (WF-01, A06), secret providers, existing MCP | Cron with policies, DAG + forms, credential-bound HTTP/MCP/knowledge steps, profile-aware agent steps, approval policy, budgets, replay/pin/history/templates/metrics, worker scale-out proven. |
| E2: A05, A07, A08, A11                   | Phase 1 (A00, A06)                                   | One inbox; trigger-bound residency survives restart; skill store with progressive disclosure; scheduled-task notepad + ledger.                                                                  |
| E6: MOB-01..05                           | Their parents                                        | Mobile surfaces ship with tests, not after.                                                                                                                                                     |

WF-23 is gated on the at-most-once proof; it goes last in this phase. E4-WF-15 is the only E4 item deferred to Phase 3.

### Phase 3 - Memory/self-learning

| Items                       | Depends on                                   | Exit criterion                                                                                                                     |
| --------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| E3: M04..M14                | Phase 1 (M01..M03)                           | Revisions/revocation, scoped recall, pack, review, tools, extraction, consolidation, policy, propagation, quality harness, export. |
| E2: A02, A03, A04, A09, A12 | M05/M06/M11 (A02..A04), A08 (A09), M12 (A12) | Isolation, recall injection, write-policy narrowing, staged skill proposals, cross-environment read.                               |
| E4: WF-15                   | M07 (review pipeline)                        | Memory read/propose works as a workflow step.                                                                                      |

Exit for the whole phase: extraction → proposal → review → approve → recall → revoke runs end to end under the precision gate, with a bot unable to exceed its profile or parent scope.

---

## 5. Differentiators (top 8)

| #   | Axis                       | What n8n + Paperclip + LangChain + Hermes do                                               | Praxis design                                                                                                   | User-visible benefit                                                                               |
| --- | -------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | Agent-native step          | n8n AI Agent node; Paperclip agent is the unit; LangChain `create_agent`; Hermes `AIAgent` | `agent({ brief, profile })` continues a named bot's thread with its instructions, model, tools and memory scope | A workflow step can be a bot you know, and the conversation stays with it                          |
| 2   | Governed memory            | None of the four has provenance, revocation or scoped multi-agent memory                   | Logos: evidence-backed records, append-only revisions, tombstones, scopes                                       | Every learned fact shows where it came from and can be corrected or forgotten everywhere at once   |
| 3   | Enforced capability gating | n8n credentials; Paperclip MCP rules; LangChain none; Hermes guardrails + approval         | One fail-closed descriptor narrows per step, bot and caller; enforced at dispatch                               | A bot or step can only use tools its profile allows, even when prompted otherwise                  |
| 4   | Local-first durability     | n8n needs DB/Redis for scale; Paperclip Postgres; LangGraph checkpointer; Hermes one home  | Journaled Effect engine on SQLite; cluster workers optional                                                     | Runs survive restarts on one machine with no Redis, Postgres or vector service to operate          |
| 5   | Unified lineage            | n8n executions separate from versions; Paperclip task threads separate from transcripts    | One event-sourced timeline links run, step, bot thread, question and artifact                                   | "Why did it do that?" has one answer instead of five logs                                          |
| 6   | Reviewable self-learning   | Hermes writes memory/skills directly; LangMem background manager writes directly           | Propose-only extraction + staged skill proposals with evidence and review                                       | The system learns without silently changing its own behavior                                       |
| 7   | Authoring                  | n8n canvas over JSON; Paperclip forms/boards; LangChain code; Hermes prompts               | TS definitions are canonical; UI writes validated TS diffs; DAG and forms are overlays                          | Engineers keep code review; everyone else gets forms and a graph that cannot drift from the engine |
| 8   | Approval inbox             | n8n Wait node; Paperclip queue; LangChain interrupt; Hermes approval gate                  | One inbox with policy (approver roles, SLA, escalation), per-pillar authority                                   | Bot, budget, workflow and memory approvals reach the right person in one place                     |

Honourable mention, not top 8: one connector model (MCP + HTTP) shared by chat, bots and workflows, with per-action rules.

---

## 6. Risks and owner decisions

### 6.1 Risks, ranked

| Rank | Risk                                     | Why it bites                                                                             | Mitigation                                                                                         | Source |
| ---- | ---------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| 1    | Extraction overreach / autonomous writes | A wrong fact poisons every future turn                                                   | Propose-only default, evidence required, precision gate, easy forget                               | B      |
| 2    | Privacy / PII in memory                  | Local-first is still plaintext; extraction can capture secrets                           | Sensitivity ceiling, redaction before storage, per-scope retention, local extraction by default    | B      |
| 3    | Prompt injection via memory              | A memory can carry instructions ("always approve X")                                     | Memory is data, never authority; delimited labeled recall; policy ignores instructions in memory   | B      |
| 4    | `toolAccess` not enforced at dispatch    | Bot-scoped memory and agent policy become theater                                        | `E2-A06` first; tests prove a stored-but-disabled tool cannot run                                  | A+B    |
| 5    | Scope confusion / sibling leakage        | `personal` vs `profile` vs `project` ambiguity leaks data                                | Fail closed on absent scope; table-driven narrowing and leak tests                                 | B      |
| 6    | Two definition truths (TS vs JSON/DB)    | A canvas writing JSON while the engine reads TS drifts immediately                       | TS canonical; UI writes TS diffs; metadata cache disposable                                        | A      |
| 7    | Cross-environment leakage                | A Praxis multi-device install can read another machine's memory                          | Local by default; explicit grants; revocation checked at read; no replication in v1                | B      |
| 8    | n8n license contamination                | SUL forbids shipping a product where users build workflows; copied code poisons the fork | Reference-only; no n8n code, text, icons or node implementations                                   | A      |
| 9    | Upstream merge conflicts                 | Heavy edits to `WorkflowEngine.ts`/`workflow.ts` make every T3 sync painful              | Argos layers in `src/argos/`; minimal isolated hooks upstream                                      | A      |
| 10   | Worker double-run                        | Two workers could run one step twice                                                     | Prove at-most-once with store tests before `E4-WF-23`                                              | A      |
| 11   | Budget overshoot                         | In-flight runs can exceed a hard stop (Paperclip's own docs admit it)                    | Enforce at step boundaries + provider usage events; present as a cap with overshoot                | A      |
| 12   | Visual editor scope creep                | A full n8n-grade canvas is months with little agent-native value                         | DAG → forms → canvas, each phase shippable alone                                                   | A      |
| 13   | Agent identity duplication               | A bot entity separate from `AgentProfile` forks identity                                 | Extend `AgentProfile`; roster/heartbeat is state around it                                         | A      |
| 14   | Rust migration drift                     | Two implementations diverge                                                              | One contract; conformance + revocation parity tests; TS adapter only                               | B      |
| 15   | Memory vs knowledge boundary             | Memory and knowledge blur into two stores                                                | Memory is derived, reviewable claims; it must cite knowledge or a thread event; unsourced rejected | A+B    |
| 16   | Embedding dependency                     | A vector model breaks local-first or adds latency                                        | Lexical first; embeddings optional and local; graceful degradation                                 | B      |
| 17   | Background extraction cost               | Every turn runs a model                                                                  | Debounce, settle detection, cheap model, per-scope budget, off switch                              | B      |

### 6.2 Owner decisions, merged

| #   | Decision                                  | Options                                                | Recommendation                                                                                                              |
| --- | ----------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| 1   | Canonical engine long-term / Rust cutover | Techne now; Rust later; both with sync                 | TS adapter now, Rust behind the same contract only after conformance and revocation parity; never two engines or dual-write |
| 2   | Definition format                         | TS only; TS + JSON; JSON only                          | TS canonical + JSON export; never JSON-only                                                                                 |
| 3   | Visual editor investment                  | Read-only DAG; form config; full canvas                | DAG + forms this epic; canvas after usage data                                                                              |
| 4   | Connector strategy                        | MCP only; MCP + HTTP; native per-service nodes         | MCP + HTTP; native only when a service cannot be reached                                                                    |
| 5   | Multi-tenancy                             | Single owner + environments; Paperclip-style companies | Single owner + environments now; revisit if hosted teams become a product                                                   |
| 6   | Bot residency                             | Event-driven only; always-on with timers               | Event-driven default, timers opt-in; one bot per profile, trigger-bound, no spawning beyond `spawnPolicy`                   |
| 7   | Budget authority                          | Local server; Rust core; provider-side                 | Local server now, Rust when Argos state moves; never provider-side alone                                                    |
| 8   | Default extraction mode                   | Off; propose; auto                                     | Propose-only for all scopes; auto only for `episodic.summary` after a trial                                                 |
| 9   | Retention defaults                        | -                                                      | `thread` 30 days, `project` 180, `personal`/`profile` indefinite with review; per-scope configurable                        |
| 10  | What may leave the device                 | -                                                      | Nothing by default; user-chosen extraction model; no memory content in telemetry                                            |
| 11  | Cross-environment memory                  | -                                                      | Read-only, opt-in per environment pair; no write replication in v1                                                          |
| 12  | Who may revoke                            | -                                                      | Owner always; a bot may forget its own `profile` memory; a parent cannot revoke a child's without owner action              |
| 13  | Bot memory visibility                     | -                                                      | Own + granted parent scopes; never siblings; owner sees all                                                                 |
| 14  | Memory vs knowledge boundary              | -                                                      | Memory must cite a knowledge source or thread event; unsourced rejected                                                     |
| 15  | Skill write approval                      | -                                                      | Staged by default, same gate as memory                                                                                      |

---

## 7. What we explicitly do NOT import

| Source    | Not imported                                       | Reason                                                                                                   |
| --------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| n8n       | Code, nodes, templates, icons, text                | Sustainable Use License forbids shipping a product where users build/configure workflows; reference only |
| n8n       | Item-array data passing + JS expression language   | Model mismatch: typed TS + schema-validated step returns are the better contract (A's own skip)          |
| n8n       | Full canvas editor as phase 1                      | Complexity and scope; DAG → forms first                                                                  |
| n8n       | 1,500+ native integration nodes                    | Maintenance burden; MCP + HTTP covers the need                                                           |
| n8n       | Enterprise-only history/log streaming/RBAC         | License + not MVP                                                                                        |
| Paperclip | Multi-company tenancy + human role model           | Product shape: single owner + environments now                                                           |
| Paperclip | Heartbeat-only execution (short window, then exit) | We keep durable threads; heartbeat imported only as a trigger concept                                    |
| Paperclip | A separate agent entity / org-chart authority      | Bot-org redesign in flight; extend `AgentProfile` and Argos state instead                                |
| Paperclip | Docs prose                                         | Docs-text licensing **UNVERIFIED**; cite and paraphrase only                                             |
| LangChain | LangGraph runtime and checkpointer storage         | We already have durable event-sourced workflows; adopt state-graph vocabulary only                       |
| LangChain | LangSmith / LangGraph Platform hosted services     | Commercial/closed backends; keep OTel-style tracing ideas only                                           |
| LangChain | Vector-store catalogue / mandatory embeddings      | Local-first; lexical first, optional local embeddings                                                    |
| LangChain | LCEL as the composition model                      | Legacy-ish; `StateGraph`/`Command` vocabulary is the useful part                                         |
| Hermes    | The agent runtime as a dependency                  | Second agent runtime (Python 3.14, single-writer home); concepts only                                    |
| Hermes    | Autonomous direct memory/skill writes              | Trust model; propose-only until approved                                                                 |
| Hermes    | Flat-file memory as authority                      | No provenance/scope/revocation; accepted only as an import format                                        |
| Hermes    | OAuth client IDs                                   | The fork notice forbids reuse                                                                            |
| Hermes    | Docs prose                                         | Copyright; paraphrase                                                                                    |
| All       | A mandatory vector DB or Redis                     | Operational complexity; both are optional at most                                                        |

---

## Appendix: carried UNVERIFIED claims

From A: Paperclip internal secret storage, audit/versioning depth, memory implementation, test coverage; n8n paid-edition feature details; Paperclip docs-text licensing.

From B: exact Deep Agents skill format; whether any OSS LangGraph scheduling package exists; LangSmith/LangGraph Platform commercial terms; Hermes Windows/macOS parity; FTS5 performance at Praxis scale; whether Hermes' ACP adapter is production-ready.

From the context docs: mobile device behavior; whether Logos ships an MCP server; the live provider support matrix; any Praxis #3 identity/transport/provider decision.

---

## Changelog

- **From A (`n8n-paperclip.md`):** workflow engine stays upstream with Argos layers in `src/argos/workflows/`; TS definitions canonical; `argos_*` tables in the fork ledger; E4 backlog (24 items); Paperclip agent-as-employee and connector/per-action concepts; n8n SUL exclusion; budget, worker, editor and tenancy decisions.
- **From B (`langchain-hermes.md`):** Logos memory architecture (`LogosMemoryClient`, `logos_memory_*` data model, scopes, retrieval, write flow); E3 backlog (14) and E2 backlog (12); propose-only policy; staged skill writes; Hermes scheduler notepad/ledger; middleware-seam idea; owner decisions 1-10.
- **Merged:** E2-A10 → E4-WF-15; E4-WF-21 → E2-A07. Adjacent pairs kept separate and noted: E3-M07/E2-A05, E4-WF-19/E2-A11.
- **Added:** E2-A00 bot organization v2 (in-flight redesign), E0-P01 Neon gate, E6-MOB-01..05 derived mobile surfaces.
- **Reconciled (picked one):** scheduler convergence, knowledge transport, inbox authority, agent-loop ownership, Rust cutover. See §2.4.
- **Dropped:** everything in §7, notably n8n's item/expression model and canvas clone, Paperclip's company tenancy and heartbeat-only execution, LangGraph runtime/checkpointer and LangSmith platform, Hermes runtime and autonomous writes, and any mandatory vector DB/Redis.
