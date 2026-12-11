# Implementation roadmap, work items and acceptance

Status: revised for the owner decisions of 2026-12-11 ([00-owner-decisions.md](00-owner-decisions.md)). No slice starts before the rebaseline is reviewed. Shared contracts are coordinated with Praxis #3, Logos #562 and Agora #38.

## 1. Gates

- **G0:** this rebaseline reviewed and accepted.
- **G1:** Techne baseline builds, tests and launches on the target machine (Apple M4, 16 GB), with a recorded baseline. **Slice 0.**
- **G2:** Praxis identity and contract shape agreed with Logos and Agora. Slice 1 does **not** depend on G2; it must work without unfinished Logos, Agora or Praxis contracts.
- **G3:** Engineering parity suite green after every slice.
- **G4:** Owner approval before any data migration, visual rebranding or distribution.

## 2. Slice 0: reproducible baseline verification

Evidence to record in `docs/architecture/praxis-rebaseline/baseline.md` (added with the results, not claimed in advance):

1. Exact source revision (`git rev-parse HEAD`) and clean/dirty tree; repository-specific toolchain (Node, pnpm, vp, Rust/Cargo, Xcode/Android where applicable).
2. Preservation of the installed upstream T3 application and owner data: the live `~/.t3/userdata` is only read/copied, never started against or modified. All development uses an isolated T3 home.
3. Dependency installation result (frozen lockfile), build results per app/package, formatting check, and the test commands actually run with pass/fail counts.
4. Existing failures recorded separately from regressions; no test deleted or skipped to make the baseline green.
5. Deterministic fixture/replay providers used where a real provider is unnecessary.
6. Existing engineering workflows exercised: conversation persistence, provider selection, cancellation, checkpoints, worktrees, terminal behavior, remote connectivity, voice where available.
7. Resource measurements on the M4/16 GB machine: desktop startup, idle CPU/memory, renderer/server memory, and any relevant performance counters.
8. Explicit list of which desktop, web and mobile surfaces were actually verified. **No mobile acceptance without device or simulator evidence.**
9. Heavyweight builds/tests coordinated with the other workstreams; commands recorded for reproducibility.

## 3. Ordered slices

| #   | Slice                              | Scope                                                                                                                                               | Depends on         | Acceptance                                                                                                                                  |
| --- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Baseline verification              | As §2                                                                                                                                               | G0                 | Baseline report with commands and numbers                                                                                                   |
| 1   | Workspace context and capabilities | Optional project `kind` (`repository` default); server-owned capability descriptor; backend and authorization enforcement; hide inapplicable panels | G0, G1             | Personal thread runs without Git and is denied terminal/fs/Git/computer-use; engineering unchanged; non-Git/multi-folder projects preserved |
| 2   | General assistant surface          | Personal conversation, assistant profiles, composer actions, documents, voice                                                                       | 1                  | New thread with no repository; attachments and voice; history/search                                                                        |
| 3   | Logos management contract          | Typed client for library, source, evidence, memory list, skills, graph, import/export, diagnostics                                                  | G2, Logos contract | Comprehensive Knowledge/Memory/Skills areas, not composer-only                                                                              |
| 4   | Governed memory and learning       | Explicit contributions plus configurable automatic extraction; review, correction, deletion, consolidation; citation revocation                     | 3                  | Policy-configurable extraction with provenance and revocation                                                                               |
| 5   | Agora workforce release            | Complete management plus end-to-end bounded delegated assignment: employee selection, progress, governance, approval, cancellation, evidence        | G2, Agora contract | First complete workforce release accepted; Paperclip parity gate agreed                                                                     |
| 6   | Preauthorized policies             | Owner-defined bounded policies for routine work; explicit approval outside them                                                                     | 5                  | A valid limited authorization runs without per-action confirmation; out-of-policy work waits                                                |
| 7   | Unified home and activity          | Home feed, approvals inbox (presentation only), command palette entities, notifications                                                             | 3, 5               | One inbox clears all pending items without becoming an authority                                                                            |
| 8   | Automations                        | Generalize scheduled tasks/webhooks beyond projects; shared scheduling coordination                                                                 | 1, G2              | Personal automation runs and reports                                                                                                        |
| 9   | Early isolation                    | Praxis dev data root, credentials, telemetry/relay/update/OAuth isolation                                                                           | G0                 | Development build uses no upstream service or identity                                                                                      |
| 10  | Shared provider/platform           | Adopt the Praxis #3 provider decision; remove duplication                                                                                           | Praxis #3          | No second catalog or credential store                                                                                                       |
| 11  | Visual branding and distribution   | Identity, packaging, channels (private/self-hosted first)                                                                                           | G4                 | Renamed artifact uses no upstream identity; no public release                                                                               |
| 12  | Performance hardening              | Measurements, budgets, concurrency limits                                                                                                           | 0, 7               | Budgets met on the target machine                                                                                                           |

## 4. GitHub work items

Focused issues exist for the next work; the remainder are proposed until their slices are approved.

| Title                                                                   | Slice | Issue                                                   | Notes                                                                                 |
| ----------------------------------------------------------------------- | ----- | ------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `feat: project kind and server-owned thread capability descriptor`      | 1     | [#6](https://github.com/berniemackie97/Techne/issues/6) | Contracts, projection, backend authorization, web/mobile rendering                    |
| `test: workspace compatibility and capability authorization regression` | 1     | [#4](https://github.com/berniemackie97/Techne/issues/4) | Matrix, replay, old clients, authorization denial                                     |
| `chore: isolate development runtime, credentials and upstream services` | 9     | [#5](https://github.com/berniemackie97/Techne/issues/5) | Data root, telemetry, relay, update feed, OAuth                                       |
| `feat: personal workspace and assistant profiles`                       | 2     | proposed                                                | No Git panels; profile config                                                         |
| `feat: composer knowledge, memory and delegation actions`               | 2/3/5 | proposed                                                | Shared action surface                                                                 |
| `feat: Logos management contract client`                                | 3     | proposed                                                | Typed client, auth, versioning                                                        |
| `feat(web): Knowledge, Memory and Skills areas`                         | 3     | proposed                                                | Library, evidence, graph, review, learning, consolidation, import/export, diagnostics |
| `feat: governed memory extraction and review`                           | 4     | proposed                                                | Policy, provenance, revocation                                                        |
| `feat: Agora workforce contract client`                                 | 5     | proposed                                                | Org, employees, assignments, costs, approvals                                         |
| `feat: end-to-end delegated assignment`                                 | 5     | proposed                                                | Selection, progress, approval, cancel, evidence                                       |
| `feat: preauthorized bounded work policies`                             | 6     | proposed                                                | Confirmation only when not authorized                                                 |
| `feat(web): unified Activity and Approvals inbox`                       | 7     | proposed                                                | Presentation of authoritative records                                                 |
| `feat: generalize automations beyond projects`                          | 8     | proposed                                                | Scheduled tasks and webhooks                                                          |
| `perf: baseline and budgets on M4/16GB`                                 | 0/12  | proposed                                                | Resource-monitor evidence                                                             |
| `docs: Praxis branding decision record`                                 | 11    | proposed                                                | Owner-approved identity                                                               |

## 5. Engineering regression baseline

Every slice keeps these passing. The existing suite is the first line (2,130 test files; `vp run check:changed` per change, full suite in CI), plus manual/scenario flows:

- Create a repository project, thread, worktree; run an agent; produce a diff; checkpoint and restore; open a PR; review.
- Terminal open/close, long output, cancellation.
- Provider selection, model switch, reasoning effort, permission modes, approvals.
- Remote client (web/desktop/mobile) connects to a desktop-hosted server; reconnect; multi-environment.
- Scheduled task and webhook.
- Voice input and read-aloud.
- Migration from an old SQLite snapshot.

No test may be deleted to make a slice pass. Counts and commands are recorded in the baseline report.

## 6. Integration acceptance (end to end)

The unified slice:

1. From a personal thread, delegate a bounded audit to an Agora employee with a budget cap and an approval requirement.
2. The employee's run reads authorized Logos knowledge; the thread shows progress and evidence.
3. The approval appears in the inbox and thread; the owner approves; Agora executes within budget.
4. Findings cite Logos sources; the owner opens evidence and asks a follow-up.
5. A memory extracted from the conversation is reviewed, then corrected and deleted; the citation no longer exposes protected content.
6. Cancel a second assignment; Agora records the outcome; Techne shows it.
7. Restart Techne and Agora clients; state and cursors recover; no duplicate assignment or approval.
8. An unauthorized employee or budget is denied with an explicit error.
9. A preauthorized routine assignment runs without a per-action confirmation; an out-of-policy one waits.

Prerequisites: Praxis identity, Logos and Agora contracts, and a fixture adapter with no real spending or external side effects.

## 7. Resource measurement plan

Target: Apple Silicon M4 MacBook Air, 16 GB unified memory, coexisting with Logos, Agora and normal development workloads.

| Measure                         | Method                                                         | Budget                                                                |
| ------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------- |
| Cold startup to interactive     | Timestamped launch trace; `scripts/profile-startup.mjs`        | Set after baseline                                                    |
| Idle memory (desktop + server)  | `native/resource-monitor`, `apps/server/src/resourceTelemetry` | Set after baseline                                                    |
| Renderer memory                 | Electron/Chromium metrics, web perf harness                    | Set after baseline                                                    |
| Large conversation (10k turns)  | Seeded fixture; scroll and search timing                       | No unbounded growth; wire budgets per `16_performance-regressions.md` |
| Streaming responsiveness        | Long output with markdown/code/diff                            | No event-loop stalls; measure p95                                     |
| Background processes            | Agent sessions, speech, terminals, resource monitor            | Bounded; idle compaction                                              |
| Concurrent workflows            | N threads with agents + one workforce run                      | Degrade predictably; document N                                       |
| Knowledge/workforce large views | 10k sources; 1k employees/assignments                          | Virtualized lists; p95 render                                         |
| Offline behavior                | Disconnect all remote services                                 | Cached read-only state; no data loss                                  |
| Failure recovery                | Kill server/agent/remote mid-run                               | Reconnect, no duplicate effects                                       |

Claims require measurements; budgets are set from the baseline, not invented.

## 8. Risks

| Risk                                                | Mitigation                                                                    |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| Workspace abstraction leaks into every UI branch    | Capability descriptor, not kind checks; server enforcement                    |
| Legacy assumptions force empty projects/directories | Investigate context/execution/filesystem separation; no permanent requirement |
| Contract churn with Logos/Agora                     | Version negotiation; thin adapters; fail closed                               |
| Automatic memory capture over-collects              | Propose-only default; sensitivity filters; review; revocation                 |
| UI overload                                         | IA review with progressive disclosure; user testing                           |
| Performance regression from extra areas             | Lazy routes, code splitting, measurement gates                                |
| Duplicate authority reintroduced                    | Responsibility matrix enforced in review                                      |
| Rebranding breaks data/updates                      | Isolated root, migration proof, separate channels, early isolation            |
| Paperclip UI retired too early                      | Agora parity gate                                                             |

## 9. Definition of done

- All 15 deliverables reviewed and accepted with owner decisions recorded.
- Engineering parity suite green; unified slice demonstrated.
- Contracts versioned and documented with Logos, Agora and Praxis.
- Resource budgets measured and met.
- Branding/distribution decision recorded; no upstream identity or service in use.
- No canonical store duplicated; each data kind has one authority.
