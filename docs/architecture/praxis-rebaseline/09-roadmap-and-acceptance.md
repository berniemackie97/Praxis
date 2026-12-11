# Implementation roadmap, work items and acceptance

Status: proposal. No slice starts before the rebaseline is reviewed and the owner decisions in [README.md](README.md) are resolved. Shared contracts are coordinated with Praxis #3, Logos #562 and Agora #38.

## 1. Gates

- **G0:** this rebaseline reviewed and accepted.
- **G1:** Techne baseline builds, tests and launches on the target machine (Apple M4, 16 GB), with a recorded baseline.
- **G2:** Praxis identity and contract shape agreed with Logos and Agora.
- **G3:** Engineering parity suite green after each slice.
- **G4:** Owner approval before any data migration, rebranding or distribution.

## 2. Ordered slices

| #   | Slice                     | Scope                                                                                           | Depends on         | Acceptance                                                       |
| --- | ------------------------- | ----------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------- |
| 0   | Baseline verification     | Install, build, run tests, launch desktop/web/mobile, record metrics                            | G0                 | Baseline report with commands and numbers                        |
| 1   | Workspace context         | Optional project `kind` (`repository` default), capability descriptor, hide inapplicable panels | G0, G1             | Personal thread runs without Git; engineering behavior unchanged |
| 2   | General assistant surface | Personal workspace, assistant profiles, composer actions, documents, voice                      | 1                  | New thread with no repo; attachments and voice; history/search   |
| 3   | Logos read contract       | Client for search/source/evidence/memory list/skills; Knowledge area v1                         | G2, Logos contract | Search, open source, evidence panel, memory list                 |
| 4   | Logos write/review        | Import, memory proposal/review/correct/forget, skills enable                                    | 3                  | Reviewed contribution with provenance and deletion               |
| 5   | Agora read contract       | Organizations, employees, assignments, approvals, costs; Workforce area v1                      | G2, Agora contract | Read-only parity for core screens                                |
| 6   | Agora delegation          | Assign from thread, status cards, approvals, cancel                                             | 5                  | Bounded task delegated and tracked end to end                    |
| 7   | Unified home and activity | Home feed, unified approvals inbox, command palette entities, notifications                     | 3, 5               | One inbox clears all pending items                               |
| 8   | Automations               | Generalize scheduled tasks/webhooks beyond projects                                             | 1                  | Personal automation runs and reports                             |
| 9   | Shared provider/platform  | Adopt the Praxis provider decision; remove duplication                                          | Praxis #3          | No second catalog or credential store                            |
| 10  | Branding and distribution | Isolated data root, identity, packaging, channels                                               | G4                 | Renamed artifact uses no upstream service or identity            |
| 11  | Performance hardening     | Measurements, budgets, concurrency limits                                                       | 0, 7               | Budgets met on the target machine                                |

## 3. Proposed GitHub work items

Not filed pending review. Each is intended to become a focused Techne issue.

| Title                                                 | Type    | Notes                                                      |
| ----------------------------------------------------- | ------- | ---------------------------------------------------------- |
| `feat: project kind and thread capability descriptor` | slice 1 | Contracts, server projection, web/mobile capability gating |
| `feat: personal workspace and assistant profiles`     | slice 2 | No Git panels; profile config                              |
| `feat: composer knowledge and memory actions`         | 2/3     | Search, cite, propose memory                               |
| `feat(web): Knowledge area v1`                        | 3       | Library, source detail, evidence                           |
| `feat(web): Memory review inbox`                      | 4       | Approve/edit/reject/forget                                 |
| `feat: Logos contract client`                         | 3       | Typed client, auth, retries, compatibility                 |
| `feat(web): Workforce area v1`                        | 5       | Org, employees, assignments, costs                         |
| `feat: delegate assignment from thread`               | 6       | Confirm card, event subscription                           |
| `feat(web): unified Activity & Approvals inbox`       | 7       | All areas                                                  |
| `feat: generalize automations beyond projects`        | 8       | Scheduled tasks and webhooks                               |
| `test: engineering parity regression suite`           | all     | Worktrees, checkpoints, diffs, PRs, terminal               |
| `perf: baseline and budgets on M4/16GB`               | 0/11    | Resource monitor evidence                                  |
| `docs: Praxis branding decision record`               | 10      | Owner-approved identity                                    |

## 4. Engineering regression baseline

Every slice must keep these passing. The existing test suite is the first line (2,130 test files; `vp run check:changed` per change, full suite in CI), plus manual/scenario flows:

- Create a repository project, thread, worktree; run an agent; produce a diff; checkpoint and restore; open a PR; review.
- Terminal open/close, long output, cancellation.
- Provider selection, model switch, reasoning effort, permission modes, approvals.
- Remote client (web/desktop/mobile) connects to a desktop-hosted server; reconnect; multi-environment.
- Scheduled task and webhook.
- Voice input and read-aloud.
- Migration from an old SQLite snapshot.

No test may be deleted to make a slice pass. Counts and commands are recorded in the baseline report.

## 5. Integration acceptance (end to end)

The unified slice:

1. From a personal thread, delegate a bounded audit to an Agora employee with a budget cap and an approval requirement.
2. The employee's run reads authorized Logos knowledge; the thread shows progress and evidence.
3. The approval appears in the inbox and thread; the owner approves; Agora executes within budget.
4. Findings cite Logos sources; the owner opens evidence and asks a follow-up.
5. A proposed memory from the conversation is reviewed, then corrected and deleted.
6. Cancel a second assignment; Agora records the outcome; Techne shows it.
7. Restart Techne and Agora clients; state and cursors recover; no duplicate assignment or approval.
8. An unauthorized employee or budget is denied with an explicit error.

Prerequisites: Praxis identity, Logos and Agora contracts, and a fixture adapter with no real spending or external side effects.

## 6. Resource measurement plan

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

## 7. Risks

| Risk                                             | Mitigation                                          |
| ------------------------------------------------ | --------------------------------------------------- |
| Workspace abstraction leaks into every UI branch | Capability descriptor, not kind checks              |
| Contract churn with Logos/Agora                  | Version negotiation; thin adapters; fail closed     |
| UI overload                                      | IA review with progressive disclosure; user testing |
| Performance regression from extra areas          | Lazy routes, code splitting, measurement gates      |
| Duplicate authority reintroduced                 | Responsibility matrix enforced in review            |
| Rebranding breaks data/updates                   | Isolated root, migration proof, separate channels   |

## 8. Definition of done

- All 15 deliverables reviewed and accepted.
- Engineering parity suite green; unified slice demonstrated.
- Contracts versioned and documented with Logos, Agora and Praxis.
- Resource budgets measured and met.
- Branding/distribution decision recorded; no upstream identity or service in use.
- No canonical store duplicated; each data kind has one authority.
