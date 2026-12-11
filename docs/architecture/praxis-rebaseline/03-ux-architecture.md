# Unified Praxis UX and information architecture

Status: proposal. No screens are implemented by this document.

## 1. Principles

1. **Conversation is the primary surface.** Praxis is an assistant platform; the thread canvas stays the center. Management areas support it rather than compete with it.
2. **One shell, contextual depth.** A small number of persistent areas, with context-specific navigation inside each, instead of a sidebar listing every capability.
3. **Progressive disclosure.** Everyday actions are immediate; provenance, settings, budgets and diagnostics appear when relevant.
4. **Same pattern everywhere.** Entity previews, citation cards, approval cards, activity rows and command palette entries look and behave the same across knowledge, workforce and engineering.
5. **Preserve T3 immediacy.** Keep the fast composer, keyboard-first flow, command palette, and the engineering panels exactly where engineers expect them.
6. **No embedded foreign application.** Logos and Agora are authoritative services; Techne renders their state in its own design language, not a webview of another UI.
7. **Mobile is a first-class controller**, not a reduced desktop: conversation, approvals, knowledge search and employee status must work on a phone.

## 2. Proposed areas

These are capability groupings, not a mandated sidebar.

| Area                     | Purpose                                                                         | Primary shape                             |
| ------------------------ | ------------------------------------------------------------------------------- | ----------------------------------------- |
| **Home**                 | Resume, recent threads, pending approvals, employee activity, suggested actions | Feed + command palette                    |
| **Conversations**        | All threads across workspaces; search, tags, archive                            | Thread list + chat canvas                 |
| **Engineering**          | Repository workspaces: diffs, terminals, PRs, review, worktrees                 | Existing chat + right-panel layout        |
| **Knowledge**            | Library, sources, collections, search, graph, evidence                          | Dedicated browsing + conversational entry |
| **Memory**               | Personal and agent memory, review queue, corrections, learning history          | Review inbox + scoped search              |
| **Skills**               | Discover, inspect, enable and manage reusable skills                            | Catalog + detail                          |
| **Workforce**            | Organizations, employees, org chart, goals, projects                            | Management area                           |
| **Assignments**          | Task board, delegation, run progress, evidence                                  | Board + detail                            |
| **Automations**          | Scheduled tasks, routines, webhooks, workflows                                  | List + run history                        |
| **Activity & Approvals** | Unified inbox of agent actions, approvals, budget alerts, failures              | Inbox with filters                        |
| **Providers**            | Model/provider instances, credentials, usage                                    | Settings-style                            |
| **Integrations**         | MCP servers, source control, issue trackers, secrets                            | Settings-style                            |
| **Settings**             | Platform, environment, project and personal preferences                         | Settings tree                             |

## 3. Navigation model

```text
┌ Global rail ────────────────┐
│ Home                       │
│ Conversations              │
│ Knowledge                  │
│ Workforce                  │
│ Automations                │
│ Activity            (badge)│
│ ─────────────              │
│ Workspace switcher         │
│ Settings                   │
└────────────────────────────┘
          │
          ▼
   Context pane (list / tree / filters for the selected area)
          │
          ▼
   Canvas (thread, detail, board, document, approval)
```

- **Global rail:** 5–7 destinations maximum, icon + label on wide screens, icons only on narrow ones.
- **Context pane:** changes with the area (thread list, knowledge tree, employee list, assignment board filters). This is where richness lives.
- **Canvas:** the working surface. For a thread it is the chat plus optional right panel (diff, terminal, citations, employee status).
- **Workspace switcher:** Personal / each repository project / each organization. Switching changes the context pane, not the global areas.
- **Command palette (Cmd/Ctrl+K):** universal entry for navigation, actions, entities and threads; also the fallback when a capability has no dedicated screen.
- **Search (Cmd/Ctrl+F in lists, `/` in palette):** global entity search with scoped filters.

### Contextual navigation, not a capability dump

Knowledge, Workforce and Automations are areas only when the user opens them. Inside a conversation, the same capabilities appear as composer actions, citations, mention targets and approval cards. A user should never need to leave a thread to ask what an assistant remembers or to approve an employee action.

### Progressive disclosure rules

| Always visible                       | On demand                                               |
| ------------------------------------ | ------------------------------------------------------- |
| Send, stop, model, attachments       | Reasoning effort, permission mode, provider instance    |
| Citations inline                     | Evidence panel, source provenance, graph neighbors      |
| Pending approval cards               | Full run transcript, budget details, policy explanation |
| Employee status in delegation result | Org chart, cost history, assignment board               |

## 4. Workspace-specific layouts

- **Engineering:** current T3 layout is the target. Left: project/thread sidebar. Center: chat. Right: diff, files, terminal, PR, browser preview. Keep every existing panel and shortcut.
- **Personal:** no right panel by default. Optional citations/memory panel. Composer exposes documents, knowledge search, memory and delegation.
- **Knowledge:** three-pane browse (collections tree, item list, item detail/evidence) with "Ask about this" opening a thread anchored to the selected sources.
- **Workforce:** management layout (org/employee list, detail with tabs for profile, assignments, runs, costs, approvals). Delegation from a thread opens a compact assignment composer.
- **Activity:** inbox list with detail pane; filters by area, severity, status and approval type.

## 5. Routing sketch

Existing routes are chat-centric (`_chat.*`). A compatible extension:

```text
/                         Home
/chat/:environmentId/:threadId        existing thread route (keep)
/chat/new                            existing
/knowledge                 library
/knowledge/:collectionId   collection
/knowledge/:sourceId       source detail
/memory                    review queue
/memory/:memoryId          memory detail
/skills                    catalog
/workforce                 organizations
/workforce/:orgId          org overview
/workforce/:orgId/employees/:employeeId
/workforce/:orgId/assignments
/workforce/:orgId/assignments/:assignmentId
/automations
/activity
/settings/...
```

Environment scoping stays explicit where it matters; cross-environment entities (Logos, Agora) are addressed through Praxis service identity, not an environment ID.

## 6. Unified interaction patterns

- **Citation card:** source title, type, snippet, provenance badge, "open source", "why this".
- **Approval card:** what will happen, who asked, scope, cost/budget, approve/decline/always-allow (where policy allows), and a link to evidence.
- **Memory proposal:** proposed memory, kind, scope, evidence, approve/edit/reject.
- **Delegation result:** employee, assignment, status, progress, evidence, cancel.
- **Activity row:** actor (person/employee/agent), area, summary, time, outcome, link.
- **Entity preview:** hover/long-press preview of a thread, source, employee, assignment or automation.

## 7. Notifications and attention

- One **Activity & Approvals** inbox is the authority for what needs a human.
- Desktop and mobile notifications deep-link to the inbox item or thread.
- Badges aggregate; they never require visiting each area to clear.
- Budget alerts, failed runs and expired approvals are distinct severities.

## 8. Mobile IA

- Global rail collapses to a bottom tab bar or drawer with Home, Conversations, Activity and More.
- Knowledge and Workforce use drill-down stacks; inspectors become sheets (`docs/internals/11_mobile-layout.md`).
- Approvals and memory review are first-class phone tasks; long-form management remains desktop-oriented but readable.

## 9. What not to do

- Do not add fifteen sidebar items because Praxis has fifteen capabilities.
- Do not embed the Paperclip or Logos UI in a webview.
- Do not duplicate chat inside Knowledge or Workforce.
- Do not hide engineering panels behind a "mode" toggle; engineering stays the default for repository workspaces.
- Do not introduce a second design system; extend `apps/web/src/components/ui` and the mobile design system.

## 10. Open UX decisions

1. Whether Home is a feed or a command surface.
2. Whether Knowledge is a global area or a per-project panel first.
3. How much workforce management is conversational versus dedicated screens.
4. Whether the global rail is always visible or collapses with the canvas.
5. Whether personal and repository workspaces share one thread list or separate filters.
