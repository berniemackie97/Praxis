# LangChain + Hermes import plan

Status: research + import plan. No repo edits, no git. Written 2026-12-20.
Scope: Praxis = fork of T3 Code (`apps/server`, `apps/web`, `packages/*`) + planned Rust core.

Sources checked:

- LangChain docs and GitHub metadata (2026-12-20): `langchain-ai/langchain` (MIT, 151k★, pushed 2026-12-20), `langchain-ai/langgraph` (MIT, 46.6k★), `langchain-ai/langmem` (MIT), `langchain-ai/deepagents` (MIT, 32k★), `langchain-ai/langchain-mcp-adapters` (MIT), `langchain-ai/openevals` (MIT), `langchain-ai/langsmith-python` (MIT SDK; LangSmith the service is commercial).
- Hermes Agent: local read-only snapshot `/Volumes/EnderChest/Development/Archives/Praxis-backup-2026-12-12/Praxis/.references/hermes-agent`, git `2e0157dd930767521e3f9ed1a7f61a7b59a0576d` (2026-12-08), remote `NousResearch/hermes-agent`, `LICENSE` = MIT © 2025 Nous Research plus a fork/credential notice. Docs at `hermesagent.com/docs`.
- Praxis: `docs/praxis/architecture.md`, `docs/praxis/capability-gap-map.md`, `docs/praxis/designs/bot-ui/`, `packages/contracts/src/*`, `apps/server/src/{argos,knowledge,orchestration-v2,mcp,workflows,scheduledTasks}/`.

Marked **UNVERIFIED** where the claim was not checked in source.

---

## 1. License and provenance

| Project                                                  | What we checked           | License                | May reuse                                                                                            | May not / caveat                                                                                                  |
| -------------------------------------------------------- | ------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| LangChain (`langchain`, `langchain-core`, `langchainjs`) | GitHub API license + docs | MIT                    | Code, prompts, schemas, docs text with copyright notice                                              | No trademark rights; do not ship the name                                                                         |
| LangGraph                                                | GitHub API + docs         | MIT                    | Checkpointer/store _concepts and SQL shape_; code with notice                                        | LangGraph Platform (hosted cron, managed store) is a commercial service — treat as reference only                 |
| LangMem                                                  | GitHub API + docs         | MIT                    | Extraction/consolidation prompt ideas, memory taxonomy, namespace design                             | Python; port concepts, not modules                                                                                |
| Deep Agents                                              | GitHub API + README       | MIT                    | Harness decomposition (subagents, filesystem, context mgmt, skills) as design reference              | No JS parity assumed (**UNVERIFIED**)                                                                             |
| LangSmith SDK / openevals                                | GitHub API                | MIT (SDKs)             | Eval harness ideas; OTel-style tracing                                                               | LangSmith backend is proprietary SaaS; do not make it a dependency                                                |
| Hermes Agent                                             | local `LICENSE`, repo     | MIT + fork notice      | Code and prompts with the MIT notice retained; the notice also forbids reusing Nous OAuth client IDs | Python 3.14 runtime, single-writer `~/.hermes` home; vendoring would import a second agent runtime, not a library |
| Hermes docs                                              | `hermesagent.com/docs`    | Site content, not code | Cite behavior; paraphrase                                                                            | Do not copy docs prose wholesale                                                                                  |

Provenance note: the Hermes snapshot is a _backup_ of a reference checkout, not a vendored dependency. It is read-only reference material; nothing in it should be copied into `apps/` without a deliberate attribution header. GitHub reports Hermes license as `NOASSERTION` because the file appends the fork notice after the MIT text; the MIT grant itself is intact.

**Recommendation:** import **concepts and contracts**, not code, from both projects. The only likely direct reuse is SQL/schema shape (LangGraph store/checkpointer) and Hermes' memory-file format for an import path, both small and attributable.

---

## 2. Feature inventory

### 2.1 Agent loop / harness

| LangChain                                                                                                                                                                                                                                                                                | Hermes                                                                                                                                                                              | Read                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_agent(model, tools, middleware)` = model→tools loop compiled to a LangGraph; middleware hooks `before_agent`, `before_model`, `wrap_model_call`, `wrap_tool_call`, `after_model`, `after_agent`; prebuilt `SummarizationMiddleware`, `PIIMiddleware`, `HumanInTheLoopMiddleware` | `AIAgent.run_conversation` with turn loop, tool rounds, compaction, background review fork, subagent spawn; provider adapters (Anthropic, Bedrock, Azure, OpenAI-compatible, local) | LangChain's middleware is the cleanest public articulation of "hook points around a loop"; Hermes shows a production loop with compression + review + delegation |

### 2.2 Tool calling

| LangChain                                                                                                                                                           | Hermes                                                                                                                                                  | Read                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@tool`, `bind_tools`, `ToolNode`, structured output (`ToolStrategy`/`ProviderStrategy`), MCP via `langchain-mcp-adapters`, tool error handling in `wrap_tool_call` | `tools/` registry with ~hundreds of tools, `tool_executor.py`, `tool_guardrails.py`, `approval/` gate, `tool_snapshot.py`, per-tool access declarations | Both converge on "declaration + dispatch + guardrail". Hermes' approval gate and tool guardrails are closer to Praxis' needs than LangChain's middleware |

### 2.3 Chain / graph composition

| LangChain                                                                                                                                                                                 | Hermes                                                                                                                                      | Read                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| LCEL `Runnable` pipelines (legacy-ish); LangGraph `StateGraph` nodes/edges, conditional edges, subgraphs, `Command(goto=...)`; `create_agent` returns a compiled graph that can be nested | No general graph DSL. Composition is procedural: workflows are prompts + tools + cron + subagents; `acp_adapter` exposes the agent over ACP | LangGraph is the reference for _state-machine composition_; Hermes is the reference for _an agent that composes itself at runtime_ |

### 2.4 State and checkpointing

| LangChain                                                                                                                                                                                                            | Hermes                                                                                                                                                                                  | Read                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checkpointers (`InMemorySaver`, `SqliteSaver`, `PostgresSaver`) persist full graph state per `thread_id`; `checkpoint_id` enables time travel; `interrupt()` requires a checkpointer; `get_state()`/`update_state()` | SQLite `~/.hermes/state.db` session store + transcripts; `checkpoint_manager.py`; compaction handoff; cron `executions.db` ledger; resumable subagents (`agent/subagents/resumable.py`) | LangGraph checkpoints _graph state_; Praxis already has event-sourced thread state, which is stronger for audit and weaker for mid-node resume. Copy the _resume semantics_, not the storage |

### 2.5 Memory types

| LangChain / LangMem                                                                                                                                                                                 | Hermes                                                                                                                                                                                                                                                                                  | Read                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Semantic (facts; profile vs collection), episodic (past interactions as examples), procedural (prompt rules); hot-path tools vs background manager; `ReflectionExecutor` debounce; prompt optimizer | Two curated files: `MEMORY.md` (agent notes, 2,200 chars) and `USER.md` (user profile, 1,375 chars), `§`-delimited entries, frozen snapshot in system prompt, `memory` tool add/patch/remove; plus FTS5 `session_search`; plus pluggable `MemoryProvider` (Honcho dialectic user model) | LangMem has the better taxonomy; Hermes has the better _operational_ loop (nudges, approval gate, journey view). Neither has provenance, revocation, or scoped multi-agent memory |

### 2.6 Retrieval / RAG

| LangChain                                                                                                                                          | Hermes                                                                                                                                                               | Read                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Document loaders, text splitters, retrievers (vector, multi-query, parent-document, ensemble), `create_retrieval_chain`, vector-store integrations | FTS5 over sessions (`state.db`), `session_search` with LLM summarization, skill index + `skill_view` progressive disclosure, knowledge-base layout for large sources | LangChain is a catalogue; Hermes shows a two-tier recall (cheap always-on memory + expensive on-demand search). Praxis should adopt the two-tier idea, not the catalogue |

### 2.7 Vector stores

| LangChain                                                                                                                                                                     | Hermes                                                      | Read                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Integrations: Chroma, FAISS, pgvector, Qdrant, Pinecone, etc.; `InMemoryStore(index=...)` and `PostgresStore` support semantic search with `IndexConfig(embed, dims, fields)` | No vector store. Lexical FTS5 only; embeddings not required | Local-first Praxis should start lexical + optional local embeddings, not a vector DB dependency |

### 2.8 Prompt / template management

| LangChain                                                                               | Hermes                                                                                                                                                                               | Read                                                                                                                                                                   |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ChatPromptTemplate`, `MessagesPlaceholder`, few-shot templates, prompt hub (LangSmith) | Prompt assembly is code (`agent_init.py`, `prompt_assembly` docs), `SOUL.md`, per-profile `AGENTS.md`, skills as prompt fragments; `learn_prompt.py` authors skills with house style | Neither gives versioned, reviewable prompt artifacts that a local app can diff. Praxis agent profiles already store instructions; the gap is versioning and provenance |

### 2.9 Callbacks / observability

| LangChain                                                                | Hermes                                                                                                                    | Read                                                                                                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BaseCallbackHandler`, LangSmith tracing (commercial), OTel integrations | `hermes_cli/observability/`, metrics gateway, incidents, `cron doctor`, per-run ledger, `background_review` notifications | Praxis has an event store and milestones; it lacks span-level traces and a run ledger for scheduled work. Hermes' ledger + incidents is the more relevant model |

### 2.10 Evaluation

| LangChain                                                                             | Hermes                                                                                                                          | Read                                                                                                                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| LangSmith datasets/evaluators (commercial), `openevals` (MIT), pytest-based app tests | `evals/` directory with dozens of scenario probes (cron, delegation, gateway, browser, compaction); batch trajectory generation | Hermes' `evals/` is a model for _behavioral_ regression probes; LangSmith is a model for _datasets and scoring_. Praxis has neither for agents |

### 2.11 Human-in-the-loop

| LangChain                                                                                                                   | Hermes                                                                                                                  | Read                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interrupt(payload)` + `Command(resume=...)`, `HumanInTheLoopMiddleware`, `interrupt_before/after`, typed `response_schema` | `approval/` gate, `tools/approval.py`, `clarify_gateway.py`, memory/skill `write_approval`, per-platform approve/reject | Praxis already has approvals, `ask`, workflow questions, runtime requests. The importable idea is _staged writes_ for memory and skills (Hermes) and _typed resume schemas_ (LangGraph) |

### 2.12 Streaming

| LangChain                                                                                                                                                            | Hermes                                                                                             | Read                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `stream_mode`: `values`, `updates`, `messages`, `custom`, `checkpoints`, `tasks`, `debug`; v2 `StreamPart {type, ns, data}`; `get_stream_writer()`; `subgraphs=True` | Token streaming in TUI/gateway, tool progress callbacks, live logs (`agent/subagents/live_log.py`) | Praxis already streams over WS with budgets. Adopt the _typed stream part_ shape as an internal contract, not a new transport |

### 2.13 Multi-agent patterns

| LangChain                                                                                        | Hermes                                                                                                                                                                                | Read                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supervisor, swarm, handoffs; subagents as subgraphs; Deep Agents subagents with isolated context | `delegate_task` spawns child `AIAgent`s: fresh conversation, parent toolsets minus blocked tools, default depth 1, max 10 concurrent, batch mode, steer/interrupt, worktree per child | Hermes' subagent contract (isolated context, blocked tools, depth/concurrency caps) is very close to Praxis' A1/A2. Praxis is ahead on _identity_ (profiles, lineage, budgets) and behind on _runtime control_ (steer, pause, resume) |

### 2.14 Skills

| LangChain                                                                                        | Hermes                                                                                                                                                                                                                                         | Read                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deep Agents skills: on-demand loadable behaviors, `SKILL.md`-style (**UNVERIFIED** exact format) | `~/.hermes/skills/<category>/<skill>/SKILL.md`, agentskills.io compatible; progressive disclosure (list → view → reference file); `skill_manage` create/edit/delete; `/learn` authoring; curator consolidation; usage tracking + journey graph | Hermes is the strongest public design for agent-authored procedural memory. Praxis has provider skills only (`ServerProviderSkill`), no owned skill store |

### 2.15 Scheduled tasks

| LangChain                                                                                                                       | Hermes                                                                                                                                                                                                                                     | Read                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| LangGraph Platform cron (commercial); OSS LangGraph has no scheduler (**UNVERIFIED** whether any OSS scheduling package exists) | `cron/`: `jobs.json`, 60s ticker in gateway, per-job model pin, timezone, jitter, catch-up window, notepad, delivery targets, `executions.db` ledger, incidents, failure streaks, preflight validation, no recursive scheduling by default | Hermes' scheduler is far richer than Praxis' `ScheduledTaskService` (project-scoped, no notepad/ledger/delivery semantics). This is the highest-value operational import |

### 2.16 Self-improvement / reflection

| LangChain                                                                                      | Hermes                                                                                                                                                                                                                                        | Read                                                                                                                                         |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| LangMem prompt optimizer (procedural memory updates), reflection via background memory manager | Background review after every turn forks the agent, asks "should any skill/memory be saved or updated?", writes directly (or stages under `write_approval`), memory nudges every N turns, skill self-improvement during use, `/journey` graph | Hermes' loop is the reference. Its weakness is exactly what Praxis must fix: writes are agent-decided, weakly attributed, and hard to revoke |

### 2.17 Persistence and recall policies

| LangChain                                                                                                                                                                              | Hermes                                                                                                                                                                                                             | Read                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Store namespaces (tuple), keys, `put/get/search/list_namespaces`, optional semantic index, per-item `index=False`; retention is application-defined (docs suggest pruning checkpoints) | Bounded memory by character cap (write fails when full), frozen prompt snapshot, session boundary advice (`/new`), FTS5 search, `memory.write_approval`, `skills.write_approval`, retention config for cron output | Both leave policy to the app. Praxis can own policy as a first-class, auditable object |

---

## 3. What Praxis has today, and the gap

| Area                        | Praxis today (cite)                                                                                                                                           | Maturity       | Gap                                                                                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent loop / harness        | Provider adapters `packages/provider-*`, `apps/server/src/orchestration-v2/Adapters/*`, `Orchestrator.ts`, `EffectWorker.ts`; loop lives inside provider CLIs | solid          | No Praxis-owned loop or hook points; no middleware boundary                                                                                                                                                                         |
| Tool calling                | `apps/server/src/mcp/McpGateway.ts`, 19 toolkits under `mcp/toolkits/`, `McpToolAccess.ts`, `resolveAgentTools.ts`                                            | solid          | No memory/knowledge toolkit; `toolAccess` is stored and narrowed but **not enforced at tool dispatch** (grep finds it only in the profile store/service and two pass-through sites; `designs/bot-ui/architecture.md` says the same) |
| Chain / graph composition   | `apps/server/src/workflows/WorkflowEngine.ts` (Effect cluster, durable deferreds), `WorkflowStore.ts`, `WorkflowRuntime.ts`, TS definitions on disk           | solid          | No data-driven/visual graph; no bot-authored graphs; semantics are workflow, not state machine                                                                                                                                      |
| State / checkpointing       | Event-sourced `orchestration-v2/{EventStore,EventSink,EffectWorker,ProjectionStore}.ts`; git checkpoints `checkpointing/`                                     | solid          | No mid-turn resume; no time travel UI; no memory checkpoint                                                                                                                                                                         |
| Memory types                | Only capability flags `memory`/`knowledge` in `packages/contracts/src/workspaceContext.ts`                                                                    | absent         | No semantic/episodic/procedural store, no profiles/collections, no review                                                                                                                                                           |
| Retrieval / RAG             | `knowledge/LogosKnowledgeClient.ts`, `packages/contracts/src/knowledge.ts` (`knowledge/1` search/open, citations)                                             | partial        | Read-only, local-owner only, no ingestion, no agent tools, no cross-thread recall                                                                                                                                                   |
| Vector stores               | none in TS                                                                                                                                                    | absent         | No embeddings, no index, no local vector option                                                                                                                                                                                     |
| Prompt / template           | `AgentProfile.instructions` (`packages/contracts/src/agentProfile.ts`), provider prompts                                                                      | partial        | No versioning, no diff/review, no template variables                                                                                                                                                                                |
| Callbacks / observability   | `MilestoneHub`, event store, analytics                                                                                                                        | partial        | No span traces, no per-run ledger for scheduled tasks                                                                                                                                                                               |
| Evaluation                  | `evals/` for model-facing text; provider replay harness                                                                                                       | partial        | No agent behavior evals, no memory quality harness                                                                                                                                                                                  |
| HITL                        | approvals, `ask`, `WorkflowQuestion`, runtime requests, `packages/contracts/src/milestones.ts`                                                                | solid          | No staged memory/skill writes; no typed resume schema                                                                                                                                                                               |
| Streaming                   | WS live stream, `LiveStreamBudget.ts`                                                                                                                         | solid          | No typed stream parts; no per-node/tool progress contract                                                                                                                                                                           |
| Multi-agent                 | `delegate_task`, `create_threads` (`mcp/toolkits/orchestrator/tools.ts`), `AgentProfile` + `resolveChildAgentProfile`, `bot_create`, audit rows               | solid          | No runtime steer/pause/resume; no agent inbox; no memory scope                                                                                                                                                                      |
| Skills                      | Provider-discovered skills only (`ServerProviderSkill` in `packages/contracts/src/server.ts`; settings hide list)                                             | absent (owned) | No Praxis skill store, no authoring, no progressive disclosure                                                                                                                                                                      |
| Scheduled tasks             | `scheduledTasks/ScheduledTaskService.ts`, `Schedule.ts`, `Scheduler.ts`, webhook routes                                                                       | solid          | Project-scoped, no notepad, no run ledger, no delivery outcomes, no jitter/catch-up policy                                                                                                                                          |
| Self-improvement            | none                                                                                                                                                          | absent         | No extraction, no consolidation, no review loop                                                                                                                                                                                     |
| Persistence / recall policy | none                                                                                                                                                          | absent         | No scope, retention, sensitivity, or revocation policy                                                                                                                                                                              |

Boundary constraints from `docs/praxis/architecture.md` §1 and §4: Logos is the sole canonical memory store; Argos owns identity/spawn/workflows; Techne holds references only; new Logos/Argos capabilities go to the Rust core behind `/v1/*` first, with thin TS adapters until parity.

---

## 4. Import decision per area

| Area                        | Decision                                                             | Why (one line)                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Agent loop / harness        | **Adopt concept** (middleware hook points)                           | Gives Praxis a stable seam for memory, policy, and review without owning provider loops.                                                  |
| Tool calling                | **Adapt** (declaration + dispatch guard + approval)                  | Praxis has the toolkit layer; it needs call-time capability enforcement, not a new tool framework.                                        |
| Chain / graph composition   | **Skip LangGraph runtime; adopt state-graph vocabulary**             | Praxis' durable workflow engine is stronger for long-running work; borrow `StateGraph`/`Command` semantics only for agent-authored flows. |
| State / checkpointing       | **Adopt resume semantics, skip storage**                             | Event sourcing already persists; the missing piece is resuming an interrupted turn and time-travel reads.                                 |
| Memory types                | **Build** (semantic/episodic/procedural under Logos)                 | Neither project has scoped, revocable, provenance-bearing memory; this is the differentiator.                                             |
| Retrieval / RAG             | **Build two-tier recall** (always-on pack + on-demand search)        | Hermes proves the shape; Praxis must add scope, citations, and revocation.                                                                |
| Vector stores               | **Adapt** (lexical first, optional local embeddings)                 | Local-first forbids a mandatory vector service; start FTS5 + pluggable embeddings.                                                        |
| Prompt / template           | **Build** versioned prompt artifacts for profiles/skills             | Small, local, and needed for reviewable self-improvement.                                                                                 |
| Callbacks / observability   | **Adapt** run ledger + incidents                                     | Hermes' ledger model fits scheduled work; LangSmith is not a dependency.                                                                  |
| Evaluation                  | **Build** a Praxis agent eval harness (reuse `evals/` patterns)      | Memory and extraction need regression gates before they can be trusted.                                                                   |
| Human-in-the-loop           | **Adopt** staged writes + typed resume                               | Hermes' `write_approval` and LangGraph's `response_schema` map directly onto existing approvals.                                          |
| Streaming                   | **Adapt** typed stream parts internally                              | Keeps WS budgets; improves tool/progress fidelity.                                                                                        |
| Multi-agent                 | **Adopt** runtime control (steer/pause/resume), keep Praxis identity | Praxis identity/budgets are ahead; Hermes' child control is the missing half.                                                             |
| Skills                      | **Build** Praxis skill store on agentskills.io format                | Provider skills are opaque; procedural memory must be owned, versioned, reviewable.                                                       |
| Scheduled tasks             | **Adapt** notepad + ledger + delivery outcomes                       | Highest operational value per line of code; no new scheduler needed.                                                                      |
| Self-improvement            | **Build** propose-only extraction by default                         | Hermes writes autonomously; Praxis policy is propose-only until approved.                                                                 |
| Persistence / recall policy | **Build** policy object (scope, retention, sensitivity)              | No imported project treats policy as data; Praxis must.                                                                                   |

---

## 5. Differentiator design: how Praxis beats the pair

| Axis                  | LangChain / LangMem                | Hermes Agent                                                        | Praxis design                                                                                                                    |
| --------------------- | ---------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Memory authority      | Store namespace + key; app-defined | Two flat files per agent home                                       | **Logos owns one canonical, scoped, event-sourced memory store**                                                                 |
| Provenance            | None by default (value is a dict)  | None (entry text only; journey shows index+fingerprint)             | Every memory carries ≥1 evidence ref (thread/message, knowledge citation, tool call, URL, manual) + extractor version + reviewer |
| Revocation            | Delete key; no tombstone semantics | Delete entry; no history                                            | Append-only revisions + revocation tombstones; recall filters revoked at query time; citations redact                            |
| Scope                 | Namespaces, app picks tuple        | One home per agent, no cross-bot scope                              | First-class scopes: personal, profile (bot), project, thread, environment; narrowing inherited from `AgentProfile`               |
| Bot memory            | Not modeled                        | Per-agent home; subagents blocked from memory writes                | Bot-scoped memory bound to `AgentProfile`, child inherits read scope, sibling isolation enforced and tested                      |
| Capability gating     | None (tools are code)              | Tool guardrails + approval gate                                     | Memory tools are MCP tools with declared access; `toolAccess` enforced at dispatch; memory capability checked per call           |
| Local-first           | Optional (Postgres/Platform)       | Yes (`~/.hermes`, SQLite)                                           | SQLite + FTS5, optional local embeddings, no network dependency; Rust core later behind same contract                            |
| Reviewable extraction | Background manager writes directly | Background review writes directly (or stages with `write_approval`) | Propose-only default: every extracted memory is a proposal with evidence; approval/correction/forget are first-class             |
| Durability            | Checkpoints per thread             | SQLite sessions + ledger                                            | Event-sourced proposals + revisions; replayable, auditable, restart-safe                                                         |
| Cross-environment     | Platform store                     | Single home (multiplexed profiles)                                  | Explicit policy: local by default; paired-environment read only when granted; revocation propagates                              |

The combined pitch: **LangChain's composability without its storage assumptions; Hermes' learning loop without its trust assumptions.**

---

## 6. Backlog

### 6.1 E3 — Logos memory

| ID     | Item                                                                                       | Acceptance (one line)                                                                                              |
| ------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| E3-M01 | Memory contract v1 (`packages/contracts/src/logosMemory.ts`)                               | Schemas decode/encode, reject excess keys, enforce bounds, and have table-driven tests.                            |
| E3-M02 | Memory store + migrations (`apps/server/src/logos/MemoryStore.ts`, `PraxisMigrations/00x`) | Create/read/update in one transaction with its event row; migration replays idempotently on a pre-memory DB.       |
| E3-M03 | Provenance requirement                                                                     | A write with no evidence ref is rejected with a typed error; every read returns its evidence.                      |
| E3-M04 | Revisions, supersession, revocation                                                        | History returns the full chain; revoking a memory removes it from recall in the same query and leaves a tombstone. |
| E3-M05 | Scoped recall API                                                                          | Scope filter is server-side; a cross-scope read attempt fails with a leak test proving no sibling/profile bleed.   |
| E3-M06 | Recall context pack                                                                        | Deterministic order, token budget respected, every line carries a memory id and citation.                          |
| E3-M07 | Review inbox (propose/approve/reject)                                                      | Pending proposals never enter recall; approve commits, reject tombstones the proposal with actor and reason.       |
| E3-M08 | Hot-path memory tools (`memory_propose`, `memory_search`, `memory_forget`)                 | Calls without the `memory` capability are refused at dispatch; tools declare access like existing toolkits.        |
| E3-M09 | Background extraction pipeline                                                             | One extraction per settled turn, idempotent by turn id, debounced, cancellable, and never blocks the turn.         |
| E3-M10 | Consolidation and dedupe                                                                   | Duplicate facts collapse to one active record; the prior record is superseded, not deleted.                        |
| E3-M11 | Memory policy object                                                                       | Extraction mode, retention days, sensitivity ceiling apply to the next turn and are visible in the UI.             |
| E3-M12 | Revocation propagation                                                                     | Revoked memory redacts in thread citations and the knowledge panel within one refresh.                             |
| E3-M13 | Memory quality harness                                                                     | Golden set of recall/extraction cases; precision@5 and extraction precision gates fail CI on regression.           |
| E3-M14 | Export and delete                                                                          | Export all scopes to JSON; delete removes content and keeps only tombstones and audit ids.                         |

### 6.2 E2 — Argos agent runtime

| ID     | Item                                        | Acceptance (one line)                                                                                                     |
| ------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| E2-A01 | `memoryScope` on `AgentProfile` and binding | Profile carries scope; resolution narrows under the parent; absent scope means personal and fails closed.                 |
| E2-A02 | Bot memory isolation                        | Two sibling bots cannot read each other's profile memory; a parent can read a child's scope only if granted.              |
| E2-A03 | Pre-turn recall injection                   | Recall block is injected as configuration (not user text), budgeted, and cites memory ids.                                |
| E2-A04 | Per-profile write policy                    | A child cannot widen write scope or extraction mode beyond its parent's.                                                  |
| E2-A05 | Activity inbox                              | Memory proposals, questions, and approvals appear in one feed with actor/profile; ack clears without deleting the record. |
| E2-A06 | Call-time tool capability enforcement       | A tool disabled by profile policy is refused at dispatch, not merely stored.                                              |
| E2-A07 | Trigger-bound residency                     | A bot bound to a trigger survives restart and resumes without duplicate turns or duplicate effects.                       |
| E2-A08 | Praxis skill store v1                       | List/view/load with progressive disclosure; full skill text is never in the base prompt.                                  |
| E2-A09 | Skill proposal from completed work          | A proposed skill is staged by default; approval is required before it can load.                                           |
| E2-A10 | Workflow memory step                        | Typed `memory.read`/`memory.propose` step; a failure pauses the run with a typed error.                                   |
| E2-A11 | Scheduled task notepad + delivery outcome   | Cursor survives runs; execution and delivery are recorded separately with distinct statuses.                              |
| E2-A12 | Cross-environment memory read               | Paired-environment recall returns only authorized scopes; revocation on the owner environment is honored.                 |

---

## 7. Architecture proposal

### 7.1 Placement and evolution

| Phase        | Writer                                                                                             | Surface                              | Rule                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------- |
| Now (TS)     | `apps/server/src/logos/` Effect service, SQLite (`statev2.sqlite`, `praxis_sql_migrations` ledger) | WS RPC + MCP toolkit                 | Single canonical store; no second memory table elsewhere                               |
| Later (Rust) | Rust `praxis-db` behind `/v1/memories*`                                                            | Same contracts, same RPC/MCP surface | Swap the client behind `LogosMemoryClient`; TS becomes a thin adapter, never a replica |

Interface (TS now, HTTP later):

```ts
interface LogosMemoryClient {
  propose(input: MemoryProposalInput): Effect<MemoryProposal, MemoryError>;
  approve(input: { proposalId; actor }): Effect<MemoryRecord, MemoryError>;
  reject(input: { proposalId; actor; reason }): Effect<void, MemoryError>;
  search(input: MemorySearchInput): Effect<MemorySearchResult, MemoryError>;
  history(input: { memoryId }): Effect<MemoryRevision[], MemoryError>;
  correct(input: MemoryCorrection): Effect<MemoryRecord, MemoryError>;
  forget(input: { memoryId; actor; reason }): Effect<void, MemoryError>;
  policy(input: { scope }): Effect<MemoryPolicy, MemoryError>;
}
```

### 7.2 Data model

| Table                    | Columns (essential)                                                                                                                                                                                                                                                                                         | Notes                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `logos_memory_records`   | `id`, `scope_kind`, `scope_ref`, `kind`, `text`, `structured_json`, `status` (`active`/`superseded`/`revoked`), `sensitivity`, `confidence`, `importance`, `valid_from`, `valid_to`, `revision`, `superseded_by`, `revoked_at`, `revoked_reason`, `extractor`, `policy_version`, `created_at`, `updated_at` | Current state; one row per memory        |
| `logos_memory_revisions` | `memory_id`, `revision`, `text`, `structured_json`, `actor`, `reason`, `created_at`                                                                                                                                                                                                                         | Append-only; never updated               |
| `logos_memory_evidence`  | `memory_id`, `revision`, `kind` (`message`/`thread`/`knowledge_citation`/`tool_call`/`url`/`manual`), `ref`, `digest`, `quote`, `created_at`                                                                                                                                                                | ≥1 row required to activate              |
| `logos_memory_events`    | `seq`, `type` (`proposed`/`approved`/`rejected`/`corrected`/`revoked`/`merged`), `memory_id`, `actor`, `payload_json`, `created_at`                                                                                                                                                                         | Append-only, outbox for UI milestones    |
| `logos_memory_proposals` | `id`, `thread_id`, `turn_id`, `scope_kind`, `scope_ref`, `payload_json`, `status`, `created_at`, `reviewed_at`, `reviewed_by`                                                                                                                                                                               | Pending writes; excluded from recall     |
| `logos_memory_usage`     | `memory_id`, `thread_id`, `turn_id`, `used_at`, `rank`                                                                                                                                                                                                                                                      | "Why did it say that" + strength scoring |
| `logos_memory_policies`  | `scope_kind`, `scope_ref`, `extraction_mode` (`off`/`propose`/`auto`), `retention_days`, `sensitivity_ceiling`, `updated_at`                                                                                                                                                                                | Policy is data, not config files         |

Kinds: `semantic.fact`, `semantic.profile`, `episodic.summary`, `episodic.example`, `procedural.rule`, `procedural.skill_ref`. Skills themselves live in a skill store; memory holds a reference, not the body.

### 7.3 Scopes and narrowing

| Scope         | Ref              | Who reads                                    | Who writes                                |
| ------------- | ---------------- | -------------------------------------------- | ----------------------------------------- |
| `personal`    | owner            | owner, any bot acting for owner under policy | owner; bots via proposal                  |
| `profile`     | `AgentProfileId` | that profile; parent if granted              | that profile via proposal; owner approves |
| `project`     | `ProjectId`      | threads in project                           | project threads via proposal              |
| `thread`      | `ThreadId`       | that thread                                  | extraction only; retention-bound          |
| `environment` | `EnvironmentId`  | local owner                                  | local owner                               |

Namespace tuple for the store: `(environmentId, scopeKind, scopeRef, kind)`. A child's effective read set = its own scopes ∪ parent-granted scopes; never siblings. This mirrors `resolveChildAgentProfile` narrowing (`packages/contracts/src/agentProfile.ts`).

### 7.4 Retrieval

1. Filter: `status = active`, `valid_to is null`, sensitivity ≤ caller, scope ∈ allowed, policy not expired.
2. Candidate generation: FTS5 lexical over `text` + optional vector cosine (local embedding model, pluggable).
3. Score: `w1*similarity + w2*importance + w3*recency + w4*usage_frequency` (LangMem's "strength" idea, Hermes' recency nudge).
4. Dedupe by supersession chain; prefer newest active.
5. Pack: budgeted (tokens/chars), deterministic ordering, each line `[memory:<id>] text` + citation.
6. Record `logos_memory_usage` rows for the turn.

Recall is **two-tier**: a small always-on pack (profile + pinned facts, bounded like Hermes' 2.2k/1.4k) plus on-demand `memory_search` (FTS5, unlimited corpus).

### 7.5 Write flow

```text
turn settles
  → extraction (background, debounced, per policy)
  → proposal rows (evidence required, extractor version recorded)
  → review inbox (default) or auto-approve (policy)
  → approve: record + revision + evidence + event in one tx
  → milestone published; UI shows "learned X" with evidence link
```

Correction and forgetting are the same pipeline with `actor` and `reason`; revocation is a status change plus tombstone, never a delete of history.

### 7.6 Contracts

`packages/contracts/src/logosMemory.ts`: `MemoryId`, `MemoryScope`, `MemoryKind`, `MemoryEvidence`, `MemoryRecord`, `MemoryProposal`, `MemoryPolicy`, `MemorySearchInput/Result`, `MemoryCorrection`, `MemoryHistory`, `MemoryError` (tagged: `not-found`, `revoked`, `scope-denied`, `evidence-required`, `policy-denied`, `store-error`).

`packages/contracts/src/agentProfile.ts`: add `memoryScope?: MemoryScope` to `AgentProfile`, `AgentProfileBinding`, `AgentProfileChildCreateInput`, `AgentAuthority`; narrow in `resolveAgentProfile` and `resolveChildAgentProfile`.

RPC: `logos.memory.propose/approve/reject/search/history/correct/forget/policy`. MCP: `memory_search`, `memory_propose`, `memory_forget` with declared access, thread-only where appropriate.

### 7.7 Boundary rules

- Memory events are Logos-owned; orchestration emits only references/milestones. No second event log for memory.
- A thread may _use_ memory without holding it; client caches honor revocation and are display-only.
- The Rust migration keeps the same contract; no schema divergence between TS and Rust.
- `toolAccess` must be enforced at dispatch before any memory tool ships (E2-A06), or bot-scoped memory is theater.

---

## 8. Risks and owner decisions

### 8.1 Risks

| Risk                           | Why it matters                                                                                | Mitigation                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Extraction overreach           | Wrong facts poison every future turn (Hermes' own docs warn about "saved a wrong assumption") | Propose-only default, evidence requirement, precision gate, easy forget                                              |
| Privacy / PII in memory        | Local-first still means plaintext at rest; extraction may capture secrets                     | Sensitivity ceiling, secret redaction before storage, per-scope retention, no cloud extraction by default            |
| Prompt injection via memory    | A memory can carry instructions ("always approve X")                                          | Memory text is data, never authority; recall block is delimited and labeled; policy ignores instructions in memory   |
| Cross-environment leakage      | Multi-device Praxis can read another machine's memory                                         | Local by default; explicit grants; revocation checked at read; no replication without decision                       |
| Scope confusion                | `personal` vs `profile` vs `project` ambiguity leads to leaks                                 | Fail closed on absent scope; table-driven narrowing tests                                                            |
| Duplication with knowledge     | Memory vs knowledge boundary blurs                                                            | Memory = derived, reviewable claims; knowledge = sources/citations; memory always cites knowledge, never replaces it |
| Embedding dependency           | A vector model breaks local-first or adds latency                                             | Lexical first; embeddings optional and local; recall degrades gracefully                                             |
| Cost of background extraction  | Every turn runs a model                                                                       | Debounce, settle detection, cheap model, per-scope budget, off switch                                                |
| Rust migration drift           | Two implementations diverge                                                                   | One contract, conformance tests against both clients, TS adapter only                                                |
| Hermes-style autonomous writes | Trust collapse after one bad save                                                             | Staged writes by default; audit every write with actor/extractor                                                     |

### 8.2 Owner decisions

| #   | Decision                     | Recommendation                                                                                                        |
| --- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Default extraction mode      | **Propose-only** for all scopes; auto only for `episodic.summary` after a trial                                       |
| 2   | Retention defaults           | `thread` 30 days, `project` 180, `personal`/`profile` indefinite with review; configurable per scope                  |
| 3   | What may leave the device    | Nothing by default; extraction model local or user-chosen; no memory content in telemetry                             |
| 4   | Cross-environment memory     | Read-only, opt-in per environment pair; no write replication in v1                                                    |
| 5   | Who may revoke               | Owner always; a bot may forget its own `profile` memory; parents may not revoke a child's memory without owner action |
| 6   | Bot memory visibility        | Bots see own + granted parent scopes; never siblings; owner sees all                                                  |
| 7   | Memory vs knowledge boundary | Memory must cite a knowledge source or a thread event; unsourced memory is rejected                                   |
| 8   | Skill write approval         | Staged by default, same gate as memory                                                                                |
| 9   | Residency scope              | One bot per profile, trigger-bound; no autonomous spawning beyond existing `spawnPolicy`                              |
| 10  | Rust cutover                 | Only after contract conformance and revocation parity tests pass on both                                              |

---

## Appendix: verification log

- Read Praxis: `docs/praxis/architecture.md`, `docs/praxis/capability-gap-map.md`, `docs/praxis/designs/bot-ui/{README,architecture}.md`, `packages/contracts/src/{agentProfile,knowledge,workspaceContext,scheduledTask,milestones}.ts`, `apps/server/src/{argos/agentProfiles,orchestration-v2,mcp/toolkits,workflows,scheduledTasks,knowledge}/`.
- Confirmed by grep: no `memory` or `knowledge` toolkit under `apps/server/src/mcp/toolkits/`; `toolAccess` appears only in profile store/service and two call sites, not in tool dispatch; `memory`/`knowledge` flags are workspace affinity only (`workspaceContext.ts` comment).
- Read Hermes: `LICENSE`, `README.md`, `agent/{memory_manager,memory_provider,memory_context,learning_graph,learning_mutations,background_review,learn_prompt}.py`, `tools/memory_tool.py`, `agent/subagents/{spawn,config}.py`, `cron/{job_definition,scheduler}.py`, `acp_adapter/`; docs pages for memory, skills, cron.
- Checked licenses via GitHub API on 2026-12-20; Hermes `LICENSE` read locally.
- Not executed: no tests, builds, installs, or runtime checks. All maturity judgments are code/docs judgments.
- **UNVERIFIED:** exact Deep Agents skill format; whether any OSS LangGraph scheduling package exists; LangSmith/LangGraph Platform commercial terms; Hermes Windows/macOS parity; performance of FTS5 at Praxis scale; whether Hermes' ACP adapter is production-ready.
