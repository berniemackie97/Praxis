# CCC (amirfish1/ccc) → Praxis: what to take

Read 2026-12-20 from `main` via raw.githubusercontent.com. **Docs only: no CCC source code was read or cloned.**
Source is FSL-1.1-MIT, source-available, not OSI (README; see §4). Praxis citations are files in this checkout; the two sibling worktrees were not read.
CCC moves fast: this is a snapshot of its public docs, not a compatibility guarantee.

Verdicts: **ADOPT** take the concept · **ADAPT** take it reshaped · **SKIP** · **ALREADY HAVE**.

Headline: the cheap wins are turn-level UX (structured chips, task strip) and the token governor. The deeper import is the governance trio: a consent ledger for agent-config writes, a minor-decision log with undo, and escalation to a channel the owner can reply from. CCC's attach-to-foreign-sessions posture is the one thing we should deliberately not copy.

---

## 1. Inventory and fit

### 1.1 Session attach / engine coverage

| CCC feature                                    | What CCC does, and how (source)                                                                                                                                                                        | Praxis today (source)                                                                                                                                            | Verdict                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Attach to already-running CLI sessions         | Reads each engine's on-disk transcript, pid registry and approved hook sidecars; terminal, headless and resumed sessions converge on one card model (`docs/session-attach.md`, `docs/architecture.md`) | T3 runs its own provider sessions; outside agents can connect **in** over MCP (`docs/user/outside-agents.md`); no foreign session adoption                       | **SKIP**                                      |
| 13-engine breadth by attach                    | 13 spawnable engines plus read-only Copilot/Devin cloud/eve attach (`docs/engine-support.md`, README)                                                                                                  | ~11 first-class providers and ACP with full session control (`docs/internals/03_providers.md`, `docs/user/README.md`)                                            | **SKIP** (breadth by attach is not our model) |
| Live state via hooks in other agents' settings | Installs 8 Claude hooks and a Codex hook after consent (`docs/architecture.md`, `docs/agent-config-consent.md`)                                                                                        | T3 "never changes those files" in other agents' config (`docs/user/tools.md:13-14`)                                                                              | **SKIP**                                      |
| Durable control-plane worker                   | Idempotency keys, leases, results, parent-child edges; uncertain work is never blindly replayed (`docs/architecture.md`)                                                                               | Event-sourced `orchestration-v2` with EffectWorker and outbox (`docs/internals/01_architecture.md`); `clientRequestId` dedupe (`docs/user/outside-agents.md:41`) | **ALREADY HAVE** (different layer)            |
| Session metadata sidecars                      | JSON sinks for names, archive, verify, issues, order (`docs/architecture.md` §Data sinks)                                                                                                              | SQLite projections (`docs/internals/01_architecture.md`)                                                                                                         | **ALREADY HAVE**                              |
| Read history from agent local stores           | Usage DB ingests Claude/Codex/Kimi stores read-only (`docs/usage-db.md`)                                                                                                                               | Usage page reads agent history with per-agent permission (`docs/user/usage.md:13`)                                                                               | **ALREADY HAVE**                              |

### 1.2 Turn UX (chips, task strip, inline cards)

| CCC feature                         | What CCC does, and how (source)                                                                                                            | Praxis today (source)                                                                                                              | Verdict                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Next-step chips                     | One-tap progression chips at the end of every turn; how they are generated is not documented → **UNVERIFIED** (README, `docs/features.md`) | One predicted next prompt as tab-complete (`docs/user/composer.md:86-92`)                                                          | **ADAPT**                            |
| Task strip above composer           | One line per session; agent records asks with `ccc tasks add` and ticks them with `ccc tasks done` (`docs/features.md`, README)            | `/goal` and queued messages, but no per-session task list (`docs/user/composer.md:158-187`)                                        | **ADOPT**                            |
| Inline question cards               | Options and summaries rendered in the conversation when an agent stops to ask (README, `docs/oncall.md`)                                   | Rich questions and approval cards, including workflow choices (`docs/user/permission-modes.md:14`, `docs/user/workflows.md:75-77`) | **ALREADY HAVE**                     |
| Compaction card                     | Stages, live clock, tokens freed instead of a spinner (`docs/features.md`)                                                                 | Compaction exists (`/compact`, auto, background, idle, cache-aware chip) but no such card (`docs/user/providers-claude.md:31-38`)  | **ADAPT** (UI polish)                |
| Clickable subagent/background chips | Working / Waiting chips for subagents and background commands (README)                                                                     | Subagent tab, thread details, lineage (`docs/user/subagents.md`, `docs/user/thread-sidebar.md:124`)                                | **ADAPT**                            |
| AI-assisted titles                  | Regenerate a title via `claude -p` (`docs/features.md`)                                                                                    | Regenerate title plus title instructions (`docs/user/thread-sidebar.md:46`)                                                        | **ALREADY HAVE**                     |
| Inline permission prompts           | Answer Claude approval prompts in the dashboard (`docs/features.md`)                                                                       | Permission modes and in-thread approvals (`docs/user/permission-modes.md`)                                                         | **ALREADY HAVE**                     |
| Desktop handoff                     | Focus terminal by TTY, open Claude Desktop via deep link (`docs/features.md`)                                                              | Terminal drawer and open-in flows (`docs/user/terminal.md`); TTY focus **UNVERIFIED**                                              | **ALREADY HAVE** (detail unverified) |

### 1.3 Previews and panes

| CCC feature                          | What CCC does, and how (source)                                                 | Praxis today (source)                                                                                                          | Verdict          |
| ------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| Live browser/app preview beside chat | Streams a live preview, `ccc pane open <url>` (README)                          | Right-panel Browser tab, local or streamed, shared across devices (`docs/user/browser.md`)                                     | **ALREADY HAVE** |
| Agent-driven preview                 | Agents open and inspect pages in the pane (README)                              | `preview_*` tools: open, navigate, click, type, snapshot, screenshot (`docs/user/browser.md:28`)                               | **ALREADY HAVE** |
| Diffs, PDFs, HTML, images inline     | Inspect diffs, preview PDFs and renders (README)                                | Diff pane, PDF/HTML previews, images (`docs/user/diffs.md`, `docs/user/composer.md:220`)                                       | **ALREADY HAVE** |
| iOS simulator snapshots              | Preview iOS simulator output (README)                                           | Live iOS Simulator / Android Emulator control via device panel (`docs/user/devices.md`)                                        | **ALREADY HAVE** |
| Desktop window capture               | Not a CCC feature                                                               | SnapShot captures a window plus its accessibility tree (`docs/user/snap-shot.md`)                                              | **ALREADY HAVE** |
| Version artifacts                    | Version artifacts in the preview (README)                                       | Hidden-ref checkpoints exist (`docs/praxis/architecture.md:34`); an artifact-version UI was not found → **UNVERIFIED**         | **ADAPT**        |
| Split two conversations              | Drag a session to an edge; both panes keep their input bar (`docs/features.md`) | Right-panel tabs, side chats, pop-outs, subagent tabs; no two-conversation split found (`docs/user/thread-sidebar.md:132,143`) | **ADAPT**        |
| Jump to `file:line`                  | Inline jump in the transcript (README)                                          | File chips and diff pane open sources (`docs/user/composer.md:191`); exact line jump **UNVERIFIED**                            | **ADAPT**        |

### 1.4 Queues and inbox

| CCC feature               | What CCC does, and how (source)                                                                                                            | Praxis today (source)                                                                                                                                             | Verdict          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Durable ticket queue      | WatchTower queues outlive sessions; workers drain in parallel (`docs/features.md`)                                                         | Durable workflow runs with checkpoints (`docs/user/workflows.md`); no general ticket queue                                                                        | **ADAPT**        |
| Queue inbox               | Decisions needed, per-queue AI briefs, GitHub-backed queues, plan-to-fleet (`docs/features.md`)                                            | Workflow Inbox with questions and run screens (`docs/praxis/capability-gap-map.md` §1.4)                                                                          | **ADAPT**        |
| Decision Inbox            | Strategy board, queue ages, idle sessions; max 5 cards/run; dedupe by `source:source_id`; file-card API; Q-tags (`docs/decision-inbox.md`) | Activity & Approvals inbox is a proposal, not an authority (`docs/architecture/praxis-rebaseline/03-ux-architecture.md` §7; owner decision 16)                    | **ADAPT**        |
| Token governor            | Flags repeated tool errors, 45 min without edits, 85% context without compaction; Nudge / Pause / Kill (`docs/decision-inbox.md`)          | None found; usage and context views only (`docs/user/usage.md`)                                                                                                   | **ADOPT**        |
| Board view                | Drag-and-drop columns over session state; backlog cards from GitHub/TODO (`docs/features.md`)                                              | Thread groups and sidebar sections (`docs/user/thread-sidebar.md`); Assignments board is planned (`docs/architecture/praxis-rebaseline/03-ux-architecture.md:28`) | **ADAPT**        |
| Production issue auto-fix | GitHub issue queue wizard; Vercel error polling deduped by SHA (`docs/features.md`)                                                        | Issue/PR toolkits plus scheduled tasks and webhooks (`docs/praxis/capability-gap-map.md` §2.4; `docs/user/project-settings.md:53-72`)                             | **ADAPT**        |
| Self-attaching agents     | Discovers parents through process ancestry (`docs/features.md`)                                                                            | No process-ancestry model; threads have explicit lineage (`docs/praxis/capability-gap-map.md` §1.2)                                                               | **SKIP**         |
| System status and restart | Fleet health, restart-all, process cleanup, delivery receipts (`docs/features.md`)                                                         | Diagnostics plus background service controls (`docs/user/diagnostics.md`, `docs/user/background-service.md`)                                                      | **ALREADY HAVE** |

### 1.5 On-call decisions and escalation

| CCC feature                                   | What CCC does, and how (source)                                                                                                                 | Praxis today (source)                                                                                                                 | Verdict                           |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Multi-channel escalation with reply-to-resume | Telegram, email, ntfy, iMessage, SMS, WhatsApp, own command; no public webhook, CCC polls; reply in thread resumes the agent (`docs/oncall.md`) | Mobile push, Live Activities and widgets through T3 Connect (`docs/user/mobile-notifications.md`); no external channels found in docs | **ADAPT** (one channel first)     |
| Minor reversible decisions auto-decided       | Agent states recommendation and undo, carries on; log lists each with undo (`docs/oncall.md`)                                                   | Approval system exists (`docs/user/permission-modes.md`); no minor-decision record or undo log                                        | **ADOPT**                         |
| Always-escalate categories                    | Customer sends, production changes, money, public posts, irreversible actions always reach the owner (`docs/oncall.md`)                         | Runtime mode ceilings and managed policy (`docs/user/managed-policy.md`), but no risk-category policy                                 | **ADOPT**                         |
| Automatic bug sources                         | GitHub, Sentry, PostHog, support mail/SMS/WhatsApp, HTTP check, command (`docs/oncall.md`)                                                      | Webhooks and scheduled tasks (`docs/user/project-settings.md:53-72`); GitHub issue surfaces exist                                     | **ADAPT**                         |
| Customer intake and reporter messaging        | Unknown senders need `go`/`no`; `ask`/`tell` reporter with approval (`docs/oncall.md`)                                                          | Guest links only, a different shape (`docs/user/guest-links.md`)                                                                      | **SKIP** (v1)                     |
| Trust rules                                   | Report text quoted as data, email thread tokens, nonce-bound structured answers (`docs/oncall.md`)                                              | Scopes and per-RPC authorization (`docs/internals/04_environment-auth.md`)                                                            | **ADAPT** (reuse our auth)        |
| Quiet hours and rate cap                      | Window with timezone; 12 messages/hour (`docs/oncall.md`)                                                                                       | None found                                                                                                                            | **ADOPT** (part of channel slice) |

### 1.6 Group chat and agent-to-agent

| CCC feature              | What CCC does, and how (source)                                                                                                                                                       | Praxis today (source)                                                                                         | Verdict                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Group chat across agents | Post once, every participating session is pinged (`docs/features.md`)                                                                                                                 | Thread groups and side chats, but no multi-agent chat found (`docs/user/thread-sidebar.md`)                   | **ADAPT** (later; needs loop guards) |
| Orchestration API        | Spawn, inject, ask over local HTTP with `report_to` (`docs/orchestration.md`)                                                                                                         | `delegate_task`, `create_threads`, `t3_thread_send` (`docs/user/subagents.md`, `docs/user/outside-agents.md`) | **ALREADY HAVE**                     |
| Skill pack               | 12 workflow skills: pair-verify, standup, second-opinion, dogfood, docs-drift, handoff, threat-model, bug-race, release-audit, press-room, a-b-copy, voice-guard (`skills/README.md`) | Workflow engine plus `t3-workflows` skill (`docs/user/workflows.md`, `skills/t3-workflows/SKILL.md`)          | **ADOPT** as workflow templates      |

### 1.7 Flow canvas

| CCC feature                            | What CCC does, and how (source)                                                 | Praxis today (source)                                                                                   | Verdict  |
| -------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------- |
| Nestable Flow objects and project tree | Group sessions under named Flow objects, drag to rearrange (`docs/features.md`) | Projects, thread groups, pinned/active/settled/snoozed, project folders (`docs/user/thread-sidebar.md`) | **SKIP** |

### 1.8 Phone and remote

| CCC feature                   | What CCC does, and how (source)                                                                                       | Praxis today (source)                                                                                                           | Verdict                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Tailscale phone access wizard | One button runs `tailscale serve`, picks a free port, shows QR, live test, PIN; never Funnel (`docs/phone-access.md`) | T3 Connect, Tailscale HTTPS, LAN pairing with QR (`docs/user/remote-access.md:37-56`)                                           | **ALREADY HAVE**         |
| PIN and local-only admin      | PIN for non-loopback callers; settings only from the computer (`docs/phone-access.md`)                                | Scoped tokens, pairing, device approval (`docs/user/remote-access.md:137-143`)                                                  | **ALREADY HAVE**         |
| Multi-node fleet control      | Fleet lists each node's phone URL and runs the wizard per node (`docs/phone-access.md`)                               | Linked environments, routes, thread handoff (`docs/user/remote-access.md`)                                                      | **ALREADY HAVE** (ahead) |
| Phone client                  | Web dashboard on the phone (`docs/phone-access.md`)                                                                   | Native iOS/Android apps, push, live activities, widgets (`docs/user/mobile-notifications.md`, `docs/praxis/architecture.md:14`) | **ALREADY HAVE** (ahead) |

### 1.9 Cost and free-model routing

| CCC feature                   | What CCC does, and how (source)                                                                                             | Praxis today (source)                                                                                                         | Verdict                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Managed free-model router     | Serves FreeLLMAPI on `127.0.0.1:3017`, injects env into one child, fails over across free providers (`docs/free-models.md`) | Providers such as OpenRouter can be chosen by the user (`docs/user/composer.md:131`); no bundled router                       | **SKIP** (bundle)                          |
| Limit-hit "continue free"     | When a paid plan caps, offer to continue on the free runtime (`docs/free-models.md`)                                        | None found                                                                                                                    | **ADAPT** (user-configured fallback chain) |
| `$0` badge and savings ticker | Shows $0 runs and API-price value (`docs/free-models.md`)                                                                   | API-equivalent cost and cache savings in Usage (`docs/user/usage.md:10-12`)                                                   | **ALREADY HAVE** (in spirit)               |
| Free-model leaderboard        | Benchmarks free models on small coding tasks (`docs/free-models.md`)                                                        | None                                                                                                                          | **SKIP**                                   |
| Cost-aware composer           | For a large stale session, offers a fresh continuation or history search before a priced full resume (`docs/features.md`)   | Compaction, cache-expiry chip, portable handoffs (`docs/user/providers-claude.md:31-38`, `docs/user/portable-handoffs.md:16`) | **ADAPT** (low priority)                   |
| Usage DB                      | Per-call SQLite, versioned price table, list vs real cost, breakeven, read-only SQL (`docs/usage-db.md`)                    | Usage page with pooled limits, custom prices, model mapping, CLI JSON (`docs/user/usage.md`); plan-fee breakeven not found    | **ADAPT**                                  |

### 1.10 Worker learnings

| CCC feature            | What CCC does, and how (source)                                                                                                                       | Praxis today (source)                                                                                                                                                                           | Verdict   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Queue-scoped learnings | A worker reads its queue's shared learnings before starting and writes back afterwards, so the next agent starts smarter (`docs/features.md`, README) | No equivalent in this checkout. Logos memory is listed as absent (`docs/praxis/capability-gap-map.md` §1.3; owner decisions 5-6); the brief says memory v0 is in progress → **UNVERIFIED here** | **ADAPT** |

### 1.11 Consent and config

| CCC feature                     | What CCC does, and how (source)                                                                                                                                                                                 | Praxis today (source)                                                                                                                                                      | Verdict                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Consent ledger for agent config | Never edits outside its own dir until approved; per-item diffs; approval pinned to a hash and re-asked on change; backups (last 30); revoke all; symlink- and JSON-safe writes (`docs/agent-config-consent.md`) | Managed policy (`docs/user/managed-policy.md`); T3 never edits other agents' config (`docs/user/tools.md:13-14`); skills are copied manually (`docs/user/workflows.md:15`) | **ADAPT** (for Argos-managed installs) |
| Headless consent CLI            | `ccc consent list/show/approve/decline` (`docs/agent-config-consent.md`)                                                                                                                                        | `t3` CLI exists (`docs/user/cli.md`)                                                                                                                                       | **ADAPT**                              |

### 1.12 Telemetry and sharing

| CCC feature                      | What CCC does, and how (source)                                                                             | Praxis today (source)                                                                                                                                                       | Verdict                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Anonymous telemetry with opt-out | One anonymous daily ping; env var disables it (README)                                                      | Product usage events with opt-out, managed policy, OTLP export (`docs/user/telemetry.md`). Endpoints still point at upstream T3/Axiom today: retarget per owner decision 13 | **ALREADY HAVE**                       |
| Share a run                      | Redacted local HTML/PNG replay, nothing uploaded; known redaction limits are documented (`docs/sharing.md`) | Guest links share a live thread with approval of guest messages (`docs/user/guest-links.md`); no local replay export found                                                  | **ADAPT** (only with a redaction gate) |
| Weekly card and badge            | Totals-only card, static badge (`docs/sharing.md`)                                                          | None                                                                                                                                                                        | **SKIP**                               |
| Own observability export         | Not CCC                                                                                                     | OTLP endpoints and diagnostics (`docs/user/telemetry.md:34-38`)                                                                                                             | **ALREADY HAVE**                       |

---

## 2. Where CCC is ahead and where we are

### CCC is ahead on

| Area                         | Why (source)                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Cross-engine presence        | One live list for sessions started anywhere on the machine, across 13 engines (`docs/session-attach.md`, `docs/engine-support.md`) |
| Turn-level UX                | Next-step chips, task strip, compaction card, clickable subagent chips (README, `docs/features.md`)                                |
| Durable work queue           | Tickets outlive sessions; parallel workers; queue learnings (`docs/features.md`)                                                   |
| Decision sourcing            | The inbox actively finds work that needs a human: queue ages, idle sessions, token governor (`docs/decision-inbox.md`)             |
| Owner escalation             | Reaches the owner on channels outside the app and takes a reply back into the agent (`docs/oncall.md`)                             |
| Consent-managed config edits | Precise, hash-pinned, reversible writes into other agents' homes (`docs/agent-config-consent.md`)                                  |
| Limit resilience             | Sessions keep moving on free models at a usage cap (`docs/free-models.md`)                                                         |
| Local share export           | Redacted replay as a file, nothing uploaded (`docs/sharing.md`)                                                                    |

### We are ahead on

| Area                      | Why (source)                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mobile                    | Native iOS/Android clients, push, Live Activities, widgets; CCC is a phone web page (`docs/user/mobile-notifications.md` vs `docs/phone-access.md`)                                               |
| Multi-machine             | Relay, linked environments, SSH, route switching, and moving a live thread with its code (`docs/user/remote-access.md`)                                                                           |
| Provider depth            | First-class adapters that spawn, resume, steer, switch models and effort; CCC mostly reads transcripts (`docs/internals/03_providers.md` vs `docs/engine-support.md`)                             |
| Durable workflows         | Typed multi-stage engine with questions, signals, stores, versioning, triggers (`docs/user/workflows.md`)                                                                                         |
| Conversation durability   | Event-sourced orchestration, projections, idempotent control plane (`docs/internals/01_architecture.md`)                                                                                          |
| Computer use              | Browser and device automation, desktop SnapShot, a written desktop-control spec (`docs/user/browser.md`, `docs/user/devices.md`, `docs/user/snap-shot.md`, `docs/praxis/computer-use/README.md`)  |
| Permissions               | Runtime modes, capability descriptors, scopes, managed policy, fail-closed enforcement (`docs/user/permission-modes.md`, `docs/user/managed-policy.md`, `docs/praxis/capability-gap-map.md` §2.2) |
| Workforce substrate       | Bot profiles with helper depth/count, call-ins, project membership, task-scoped orchestration (`docs/user/bots.md`; `docs/praxis/architecture.md` §Agent Profile Storage)                         |
| Usage across environments | Pooled subscription limits, reset credits, custom prices (`docs/user/usage.md`)                                                                                                                   |
| Local-first isolation     | Own data root and upstream isolation guard (`docs/praxis/architecture.md` §Data Roots)                                                                                                            |

Honest caveat: CCC is a single-user local dashboard with no multi-user auth (`docs/architecture.md`); Praxis is a platform. CCC's attach breadth comes from being downstream of CLIs, which we are not.

---

## 3. Top adoptions for Praxis

Ranked by value per unit of work. Effort S/M/L is a rough slice size, not an estimate.

| #   | Adoption                        | Pillar | Effort | User-visible benefit                                                         |
| --- | ------------------------------- | ------ | ------ | ---------------------------------------------------------------------------- |
| 1   | Next-action chips               | Techne | S      | One tap to the next step, on every turn, especially on mobile                |
| 2   | Token governor                  | Argos  | M      | Runaway or thrashing agents are nudged, paused or stopped                    |
| 3   | Consent ledger for agent config | Argos  | M      | Installing skills/MCP/hooks is reviewable, reversible and trustworthy        |
| 4   | Minor-decision log with undo    | Argos  | M      | Agents keep moving on small choices; the owner can still see and undo each   |
| 5   | Session task strip              | Techne | S      | Multi-part asks stop getting lost                                            |
| 6   | Queue-scoped learnings          | Logos  | M      | Repeated work gets cheaper and better each run                               |
| 7   | Pair-verify workflow template   | Argos  | S      | A fix is only accepted when a skeptic reproduces the bug and proves it moved |
| 8   | Reply-to-resume channel         | Argos  | M      | Answer agent questions from a phone channel, not only the app                |

### 1. Next-action chips

- **Benefit:** fewer typed follow-ups; a turn ends with the 2-4 likely next moves.
- **Pillar:** Techne.
- **First slice:** a contracts field (or a fenced footer convention) for `nextActions?: { label, prompt }[]` on assistant messages; render as chips above the composer on web and mobile; tapping fills the composer, never auto-sends. No model call: parse only what the agent emitted. CCC's own generation method is undocumented, so copy the UX, not an unverified mechanism.
- **Dependencies:** none beyond message contracts and i18n. Later, an agent profile can set the convention per bot (`docs/user/bots.md`).

### 2. Token governor

- **Benefit:** stops token waste and stuck loops; gives the owner a cheap control between "wait" and "kill the thread".
- **Pillar:** Argos (governance), surfaced in Techne.
- **First slice:** server-side detectors over live session projections: N repeated identical tool errors, 45 min without a file edit, context ≥85% without compaction. Emit cards with **Nudge / Pause / Kill**; actions map to steering, queue pause and stop. Ship with a dry-run mode and no unattended kill.
- **Dependencies:** live session events and context usage, the approvals inbox (or Workflow Inbox as temporary host), unattended-agent policy (gap-map open question 8, `docs/praxis/capability-gap-map.md` §6).

### 3. Consent ledger for agent config

- **Benefit:** Praxis can install skills, MCP servers or hooks into a bot's home without that being an invisible edit.
- **Pillar:** Argos.
- **First slice:** a consent item record `{id, engine, target, diff, proposedHash, status}`; Settings → Agent config access with per-item approve/decline; re-ask when the hash changes; backup before write; revoke-all. Start with skills only, not hooks.
- **Dependencies:** whatever performs installs (skills/MCP), managed policy, secrets, the `t3` CLI for headless.

### 4. Minor-decision log with undo

- **Benefit:** fewer interruptions, with an audit trail instead of trust.
- **Pillar:** Argos.
- **First slice:** an MCP tool `record_minor_decision({title, question, choice, rationale, undo})` plus a projection, a thread card and an inbox list. Undo is text instructions only; Praxis never executes it. A policy list of always-escalate categories is enforced server-side, not in the prompt.
- **Dependencies:** bot profiles and policy, approval authority decision (owner decision 16, `docs/architecture/praxis-rebaseline/00-owner-decisions.md`), Activity inbox.

### 5. Session task strip

- **Benefit:** the user sees what a long turn is doing and what is left.
- **Pillar:** Techne.
- **First slice:** `task_add` / `task_done` MCP tools, a projection, and one line above the composer; tap opens the list. Web and mobile in the same change (client parity, `docs/internals/18_client-parity.md`).
- **Dependencies:** MCP toolkit pattern, projection store, client-runtime state.

### 6. Queue-scoped learnings

- **Benefit:** each worker run starts with what earlier runs learned; repeated bug classes get cheaper.
- **Pillar:** Logos (with Argos workers).
- **First slice:** a per-queue `learnings` entry in the workflow store, injected into the worker brief and appended by the agent at the end, capped and human-readable. Not canonical memory. Later, deltas become Logos memory proposals under review.
- **Dependencies:** workflows store (exists), bot profiles, the Logos memory/review contract before anything is promoted (owner decisions 5-7).

### 7. Pair-verify workflow template

- **Benefit:** a fix is not "done" because the same agent says so.
- **Pillar:** Argos (workflow execution), Techne surface.
- **First slice:** a workflow taking a fix commit and a bug repro; spawns a skeptic on a clean worktree; requires the bug to reproduce before the fix and to fail after it; returns verdict plus evidence. Refuse to pass without both.
- **Dependencies:** workflows and `delegate_task` (exist), worktrees, optional bot profile.

### 8. Reply-to-resume channel

- **Benefit:** the owner can unblock an agent from a phone without opening the app.
- **Pillar:** Argos (escalation) with a Techne surface.
- **First slice:** one adapter (ntfy or Telegram): outbound for question, permission, and stopped events; inbound replies matched by thread token and question nonce; quiet hours and a rate cap. No customer intake.
- **Dependencies:** authoritative question/approval records, Activity inbox, secrets, trust rules from `docs/internals/04_environment-auth.md`, and an owner decision on third-party channels.

---

## 4. License and provenance rules

| Rule                      | Detail                                                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| License                   | FSL-1.1-MIT: source-available, not OSI. Each release converts to MIT two years after it ships (README, `LICENSE`). Do not assume a release is MIT today.         |
| What we may read          | Public README, docs, skills text, issues/discussions, and the product's observable behavior. This analysis read docs only.                                       |
| What we must never copy   | Source code, comments, identifiers, SQL schemas, JSON sidecar formats, skill prompt text, doc prose beyond short attributed quotes, file layout or naming.       |
| Reimplementation          | Write our own spec and tests from behavior and docs, then implement against our spec. Do not translate their code line by line.                                  |
| Read-only reference clone | Only if unavoidable: `/Volumes/EnderChest/Development/References/ccc-readonly`, never modified or pushed, never inside a repo.                                   |
| Third-party pieces        | CCC bundles others: WatchTower is a separate repo and FreeLLMAPI is MIT (`docs/free-models.md`). Check each project's own license; CCC's FSL does not decide it. |
| Quotes                    | At most a short quote with attribution and a link. No paraphrase that tracks the original sentence structure.                                                    |

**Provenance record** (proposal: one ledger entry per imported concept, kept in the design doc or PR):

```md
Source: https://github.com/amirfish1/ccc/blob/main/docs/decision-inbox.md (read 2026-12-20)
Concept: token-governor thresholds (repeated tool errors; 45 min without edits; 85% context)
Copied: none (no CCC code or prose)
Our design: <link>; differs by <one line>
```

---

## 5. Risks and open owner decisions

### Risks

| Risk                           | Why it matters                                                                                                                                                                                  | Mitigation                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Scope creep from CCC's breadth | CCC covers attach, queues, on-call, canvas, free models; copying breadth dilutes the three-pillar plan                                                                                          | Import UX and governance concepts only; keep the SKIP list explicit                    |
| A second memory store          | Queue learnings could become a parallel memory DB, against `docs/praxis/architecture.md` (Evolution Rule) and owner decisions 5-7 (`docs/architecture/praxis-rebaseline/00-owner-decisions.md`) | Learnings live in the workflow store as ephemeral; promotion goes through Logos review |
| A second approval authority    | Decision cards could become a competing source of truth (owner decision 16)                                                                                                                     | Inbox only presents records owned by Argos/workflows/MCP/Techne                        |
| Unattended agents              | Pause/kill and budgets touch gap-map open question 8; subscriptions may not permit unattended use                                                                                               | No unattended kill in v1; dry-run governor first                                       |
| Third-party channels           | Telegram/ntfy/email send data off the machine, against a local-first posture                                                                                                                    | One adapter, explicit consent, secrets in the vault, owner decision first              |
| Redaction false confidence     | `docs/sharing.md` itself lists what survives redaction                                                                                                                                          | Do not ship share-run export without a human preview gate and a "known limits" notice  |
| Mobile parity rule             | Every UI adoption must ship on web, desktop, mobile and mobile-nitro (`docs/internals/18_client-parity.md`)                                                                                     | Budget the mobile work inside each slice                                               |
| Upstream merge cost            | New Praxis domains should not scatter edits through upstream files (`docs/praxis/architecture.md` §2)                                                                                           | Put each slice in its own module and fork migration ledger                             |
| License contamination          | Reading FSL code and re-deriving it is hard to prove clean                                                                                                                                      | Docs-only reading; provenance ledger; no code in the design docs                       |

### Open decisions for the owner

1. **Attach posture:** does Praxis ever ingest a foreign CLI session, or is "own sessions plus inbound MCP" (`docs/user/outside-agents.md`) the product line?
2. **Escalation channels:** may Praxis send agent questions to Telegram/ntfy/email at all, or is mobile push through T3 Connect the only channel?
3. **Model fallback:** do we want a user-configured fallback chain on usage limits (the useful half of CCC's free routing) without bundling any router?
4. **Approval authority:** which subsystem owns each decision record so the Activity inbox stays a presentation (owner decision 16)?
5. **Agent config writes:** may Argos install anything into a managed agent's home, and if so does every write go through a consent ledger?
6. **Learnings vs memory:** are queue learnings ephemeral workflow state or proposals into Logos (owner decisions 5-7)?
7. **Share export:** is a redacted local replay worth it when guest links already share a live thread (`docs/user/guest-links.md` vs `docs/sharing.md`)?
8. **Unattended authority:** what may a bot do while the owner is away, and who can pause or kill it?
