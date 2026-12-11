# Techne rebaseline: the unified Praxis user experience

Status: **Proposed architecture rebaseline for [Techne #2](https://github.com/berniemackie97/Techne/issues/2)**. Documentation only. This set authorizes no runtime rebranding, code removal, data migration, packaging change or release automation.

Baselines inspected (2026-12-11):

| Repository    | Revision                                                             | Role                                             |
| ------------- | -------------------------------------------------------------------- | ------------------------------------------------ |
| Techne        | `4a68c84103da3859d8b363a009216590b1b795ed` (T3 Code v0.1.15, `main`) | Primary interaction layer; subject of this audit |
| Praxis (root) | `b565e50c` `main`; bootstrap branch `docs/ecosystem-bootstrap`       | Platform composition and shared contracts        |
| Logos         | `537900461d2ce16f3748f50206b40dccab13e592`                           | Knowledge, memory, learning, skills              |
| Agora         | `48d7da97d1fa84bb22ee7fca5310bb9836028426`                           | Workforce and operational execution              |
| Hermes Agent  | `2e0157dd930767521e3f9ed1a7f61a7b59a0576d`                           | Selective capability reference                   |

Techne is a maintained private derivative of T3 Code (MIT source license; T3 Code trademarks and branding are not covered). Upstream history, copyright notices and third-party notices are preserved. Techne is not yet rebranded or distributable.

## What this set contains

| Document                                                               | Deliverables                                                                       |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [00-owner-decisions.md](00-owner-decisions.md)                         | Owner direction recorded 2026-12-11                                                |
| [01-inventory.md](01-inventory.md)                                     | Techne architecture inventory; engineering capability baseline; tests; performance |
| [02-responsibilities.md](02-responsibilities.md)                       | Cross-repository responsibility matrix; general-purpose assistant architecture     |
| [03-ux-architecture.md](03-ux-architecture.md)                         | Unified Praxis information architecture and interaction model                      |
| [04-logos-integration.md](04-logos-integration.md)                     | Logos knowledge, memory and skills integration requirements and flows              |
| [05-agora-integration.md](05-agora-integration.md)                     | Agora workforce integration requirements and flows                                 |
| [06-providers-and-platform.md](06-providers-and-platform.md)           | Provider/execution assessment; shared platform requirements for Praxis             |
| [07-branding-and-distribution.md](07-branding-and-distribution.md)     | Coordinated branding, identity and distribution plan (not executed)                |
| [08-data-security-and-migration.md](08-data-security-and-migration.md) | Data ownership, compatibility, migration, security and authorization               |
| [09-roadmap-and-acceptance.md](09-roadmap-and-acceptance.md)           | Ordered implementation slices, work items, regression and acceptance gates         |
| [baseline.md](baseline.md)                                             | Slice 0 reproducible baseline results (2026-12-11)                                 |

## Summary

Techne is already a strong engineering workstation: an Electron desktop shell around a WebSocket environment server, a React web client, two React Native mobile clients, 34 shared packages, provider adapters behind a capability-based boundary, durable event-sourced conversations, Git checkpoints and worktrees, terminals, MCP, voice, scheduled tasks and remote access. It is also **structurally a coding tool**: every conversation hangs off a `Project` rooted at a filesystem directory, and most panels assume a Git checkout.

The recommended direction is **not** a rewrite and **not** a second chat runtime. It is:

1. Keep the environment/server, contracts, connection runtime, orchestration and provider adapters.
2. Generalize the conversation anchor from "repository project" to a typed **workspace context** (engineering repository, personal workspace, knowledge workspace) without forking thread infrastructure.
3. Add Logos and Agora as **remote authorities rendered by Techne** through Praxis-coordinated contracts; never access their databases or duplicate their stores.
4. Grow the information architecture from the existing chat/thread core with contextual areas (Knowledge, Memory, Workforce, Automations) rather than a capability-per-sidebar-item dump.
5. Rebrand and repackage only after these contracts are reviewed, as a separate coordinated slice.

## Owner decisions recorded

The owner reviewed this rebaseline on 2026-12-11 and approved the direction. The full record is in [00-owner-decisions.md](00-owner-decisions.md). In summary:

1. **Workspace model:** proceed with typed workspace contexts and server-owned capability descriptors. Keep one runtime, event store, session lifecycle and provider architecture. Do not make a filesystem directory or repository a permanent requirement for every conversation; a personal directory is at most an initial compatibility mechanism. Capability descriptors must change backend behavior and authorization, not merely hide UI. Validate compatibility against all existing project types, including non-Git directories.
2. **Logos UX:** a comprehensive knowledge/memory/skills experience with dedicated screens, not only conversation.
3. **Memory and learning:** governed, configurable automatic extraction as well as explicit contributions; consent, review, retention, correction, deletion and consolidation coordinated with Logos/Praxis; no indiscriminate ingestion; revocation must reach citations and caches.
4. **Agora scope:** comprehensive final workforce experience; read-only is only an initial slice. The first complete release is an end-to-end bounded delegated assignment. Preauthorized policies are required eventually; Paperclip UI retirement waits for verified Techne parity.
5. **Transport:** typed management interfaces + scoped MCP tools + versioned events, all invoking the same authoritative operations. Wire details remain with Praxis #3.
6. **Distribution:** Praxis identity, private/local-first/self-hosted initially. No public releases or upstream publishing. Isolate runtime, credentials, telemetry, relay, update feeds and OAuth identities early.
7. **Shared platform:** coordinate identities, providers, scheduling and authorization through Praxis #3; no competing registry, credential store, scheduler or execution engine. The approvals inbox is a presentation, not an authority.

Verified facts are marked by source paths. Proposals are labeled as proposals.
