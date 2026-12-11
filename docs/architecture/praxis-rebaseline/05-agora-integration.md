# Agora integration: workforce management and delegation in Techne

Authority: **Agora** owns workforce and operational state: organizations, employees, assignments, run lifecycle, approvals, budgets, costs, activity and evidence (Agora rebaseline, Agora #38). **Techne** presents that state and requests actions. Techne does not recreate the workforce engine.

## 1. Constraints

- No direct access to Agora's PostgreSQL database or internal services.
- No duplicate assignment, approval, budget or cost state in Techne.
- No embedding of the Paperclip UI in a webview; render Agora state in Techne's design language.
- Agora's operational transcripts and evidence stay in Agora; they are not personal memory.
- Techne never authorizes spending or external side effects on its own; Agora enforces budget and approval policy.
- Consumer model subscriptions do not imply unattended execution rights; provider authorization is a Praxis/Agora concern.

Owner direction (2026-12-11): the intended final experience is **comprehensive management and operational interaction** inside Techne. Read-only management may be an initial slice but is **not the final integration**. The first complete workforce release must support an end-to-end bounded delegated assignment: employee selection, progress, governance, approval, cancellation and evidence review. Direct management interaction and conversational delegation are both required. Initial delegation may require confirmation, but the eventual platform must support explicit preauthorized policies for routine bounded work; do not require confirmation where a valid limited authorization already exists. Agora remains the policy, budget, permission and state authority. Paperclip UI retirement is gated on verified Techne parity.

## 2. Integration shape

Agora already exposes a REST API, an MCP server (44 tools at baseline), a CLI and an event/activity model (Agora rebaseline §2.4). Proposal:

1. **Workforce management API** (typed HTTP + event stream) for screens: organizations, employees, assignments, runs, approvals, budgets, costs, activity.
2. **MCP tools** for delegation inside conversations (assign task, check status, request approval, read evidence), scoped by caller identity and the thread's runtime mode.

Techne is a client with Praxis-supplied identity and grants. Agora remains authoritative for every decision.

### Minimum contract surface (proposal)

```text
Org
  listOrganizations() / getOrganization(id)
  listEmployees(orgId, filters) / getEmployee(id)
  orgChart(orgId)
Assignments
  listAssignments(orgId, filters, cursor)
  createAssignment(orgId, { title, brief, employeeId?, projectId?, priority, budgetCap })
  getAssignment(id) -> status, assignee, progress, evidence refs
  cancelAssignment(id, reason)
  approveRequest(approvalId, decision, note)
Approvals
  listApprovals(orgId, status) / getApproval(id)
Runs / evidence
  listRuns(assignmentId) / getRun(id) -> events, tool calls, artifacts
  getEvidence(assignmentId) -> bounded transcript and artifacts
Costs
  listCosts(orgId, period) / getBudget(id)
Activity
  listActivity(orgId, cursor)
```

Every list is filtered by the caller's grants; counts included.

## 3. Surfaces

| Surface             | Placement                  | Purpose                                  |
| ------------------- | -------------------------- | ---------------------------------------- |
| Organizations       | Workforce area             | Switch/manage organizations              |
| Org overview        | Workforce                  | Chart, headcount, activity, costs        |
| Employees           | Workforce                  | List, profile, capabilities, status      |
| Employee detail     | Workforce                  | Assignments, runs, cost, approvals       |
| Assignments         | Workforce + Home           | Board/list, filters, create              |
| Assignment detail   | Workforce                  | Progress, evidence, approvals, cancel    |
| Approvals           | Activity inbox + Workforce | Approve/decline with scope and cost      |
| Budgets & costs     | Workforce tab + settings   | Caps, usage, alerts                      |
| Activity            | Activity inbox             | Operational history                      |
| Delegation composer | Thread                     | Create an assignment from a conversation |

## 4. Interaction flows

1. **Delegate an audit.** In a thread: "Have the security auditor review this repo." The assistant proposes an assignment card (employee, brief, project, budget cap, approvals required); the user confirms; Agora creates and runs it; the thread receives a delegation card with status and a link to evidence.
2. **Inspect progress.** The user opens the assignment detail or asks in-thread; status, run events and artifacts come from Agora.
3. **Review findings.** Evidence is presented in Techne; the user can open artifacts, ask a follow-up in the thread, or request a new assignment.
4. **Approve an action.** An approval card shows what, who, scope, cost and evidence; approve/decline is sent to Agora, which enforces requester ≠ decider.
5. **Budget stop.** When a cap is hit, the run stops per Agora policy; Techne shows the incident and options (raise cap if authorized, cancel, reassign).
6. **Cancel and recover.** Cancel requests go to Agora, which owns authority and recovery; Techne renders the resulting state.
7. **Manage people.** Create/edit employees, reporting lines, goals and projects in the Workforce area.
8. **Cost review.** Period costs and per-assignment usage are rendered read-only; Techne never edits accounting records.
9. **Preauthorized routine work.** An owner-defined policy (employee, task class, budget cap, expiry, allowed projects) lets a bounded assignment start without a per-action confirmation. Agora evaluates and enforces the policy; Techne shows what was authorized and what ran. Anything outside the policy returns to explicit approval.

## 5. Conversation delegation contract

```text
user turn -> assistant proposes delegation (tool call)
          -> Techne renders confirmation (employee, brief, budget, approvals)
          -> user confirms
          -> Agora assignment API -> assignment id
          -> Techne subscribes to assignment events
          -> cards update; approvals surface in the thread and inbox
```

- The assistant may propose, never silently delegate.
- The brief sent to Agora is shown verbatim before confirmation.
- The thread stores the assignment reference and a snapshot of the brief; Agora stores the authoritative run.
- Unauthorized employees or budgets fail closed with an explanation.

## 6. Data ownership

| Data                                                | Owner                                    |
| --------------------------------------------------- | ---------------------------------------- |
| Organizations, employees, reporting lines           | Agora                                    |
| Assignments, runs, approvals, budgets, costs, audit | Agora                                    |
| Conversation and delegation intent                  | Techne                                   |
| Knowledge used by employees                         | Logos (through Agora's authorized reads) |
| Personal memory                                     | Logos                                    |

Techne keeps only references and display caches; caches are never authoritative and are refetched on reconnect.

## 7. Failure and offline behavior

- Agora unavailable: workforce screens show cached read-only state with a clear staleness marker; delegation and approvals are disabled.
- Assignment event stream interrupted: reconnect with cursor; never infer completion from absence.
- Approval expired or already decided: the card updates from Agora; the local decision is discarded.
- Unauthorized action: explicit error, no optimistic state.

## 8. Open questions for Agora and Praxis

1. Identity and grant model shared with Logos and Techne.
2. Event stream transport and cursor semantics.
3. Which Agora MCP tools are safe for interactive use versus management-only.
4. How much workforce UI must exist in Techne before the Paperclip UI can be retired (Agora's parity gate).
5. Budget currency and provider accounting ownership.
6. Whether employees are visible across organizations or scoped.
7. Notification delivery (desktop/mobile) for approvals and failures.
