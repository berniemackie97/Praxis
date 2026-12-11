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

| Document                                                               | Deliverables                                                                        |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [01-inventory.md](01-inventory.md)                                     | Techne architecture inventory; engineering capability baseline; tests; performance  |
| [02-responsibilities.md](02-responsibilities.md)                       | Cross-repository responsibility matrix; general-purpose assistant architecture      |
| [03-ux-architecture.md](03-ux-architecture.md)                         | Unified Praxis information architecture and interaction model                       |
| [04-logos-integration.md](04-logos-integration.md)                     | Logos knowledge, memory and skills integration requirements and flows               |
| [05-agora-integration.md](05-agora-integration.md)                     | Agora workforce integration requirements and flows                                  |
| [06-providers-and-platform.md](06-providers-and-platform.md)           | Provider/execution assessment; shared platform requirements for Praxis              |
| [07-branding-and-distribution.md](07-branding-and-distribution.md)     | Coordinated branding, identity and distribution plan (not executed)                 |
| [08-data-security-and-migration.md](08-data-security-and-migration.md) | Data ownership, compatibility, migration, security and authorization                |
| [09-roadmap-and-acceptance.md](09-roadmap-and-acceptance.md)           | Ordered implementation slices, proposed work items, regression and acceptance gates |

## Summary

Techne is already a strong engineering workstation: an Electron desktop shell around a WebSocket environment server, a React web client, two React Native mobile clients, 34 shared packages, provider adapters behind a capability-based boundary, durable event-sourced conversations, Git checkpoints and worktrees, terminals, MCP, voice, scheduled tasks and remote access. It is also **structurally a coding tool**: every conversation hangs off a `Project` rooted at a filesystem directory, and most panels assume a Git checkout.

The recommended direction is **not** a rewrite and **not** a second chat runtime. It is:

1. Keep the environment/server, contracts, connection runtime, orchestration and provider adapters.
2. Generalize the conversation anchor from "repository project" to a typed **workspace context** (engineering repository, personal workspace, knowledge workspace) without forking thread infrastructure.
3. Add Logos and Agora as **remote authorities rendered by Techne** through Praxis-coordinated contracts; never access their databases or duplicate their stores.
4. Grow the information architecture from the existing chat/thread core with contextual areas (Knowledge, Memory, Workforce, Automations) rather than a capability-per-sidebar-item dump.
5. Rebrand and repackage only after these contracts are reviewed, as a separate coordinated slice.

## Owner decisions requested before implementation

1. **Workspace model:** approve the typed workspace-context abstraction (or choose a different shape) in [02-responsibilities.md](02-responsibilities.md#4-proposed-general-assistant-architecture).
2. **Knowledge UX depth:** which Logos workflows are conversational first versus dedicated screens ([04-logos-integration.md](04-logos-integration.md)).
3. **Workforce scope in Techne:** read/oversight only first, or delegation and approvals from day one ([05-agora-integration.md](05-agora-integration.md)).
4. **Integration transport:** Praxis-owned HTTP/event contracts versus MCP-style tool contracts for Logos and Agora ([06-providers-and-platform.md](06-providers-and-platform.md)).
5. **Distribution:** private/self-hosted only initially, or retain App Store/Play/npm channels under Praxis identity ([07-branding-and-distribution.md](07-branding-and-distribution.md)).

Verified facts are marked by source paths. Proposals are labeled as proposals.
