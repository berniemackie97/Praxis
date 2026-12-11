# Logos integration: knowledge, memory, learning and skills in Techne

Authority: **Logos** owns knowledge, memory, learning, skills and access (Logos ADR 0059). **Techne** owns the interactive conversation and its lifecycle. This document proposes how Techne presents and contributes to Logos; it does not define Logos's internal schema.

## 1. Constraints

- No direct access to the Logos SQLite catalog, original store or security registry.
- No second canonical memory, knowledge or skill store in Techne.
- Conversation content is not ingested indiscriminately; contributions require provenance, scope, review and deletion semantics.
- Authorization is enforced by Logos at the data boundary, using caller identity and grants supplied by Praxis; Techne passes identity, never decides knowledge permissions itself.
- Logos remains headless; its native workbench is not ported.

Owner direction (2026-12-11): a comprehensive second-brain experience is required. Conversational access is important but **insufficient** as the complete product. Techne owns rendering and interaction; Logos owns canonical knowledge, memory, learning, skills, evidence and authorization at its data boundary. Navigation structure remains subject to usability investigation.

## 2. Integration shape

Proposal: **two complementary contracts**, both owned/coordinated through Praxis.

1. **Knowledge/memory management API** (typed HTTP + event stream) for rich UI: library browsing, source detail, evidence, memory review, skills, graph, import/export, diagnostics. This is what dedicated screens use.
2. **MCP tools** for agent use inside conversations: search knowledge, read a source, propose a memory, look up a skill, inspect evidence. Logos already treats scoped MCP as a product gate; Techne already hosts MCP servers and authenticates clients (`apps/server/src/mcp/`).

Techne never proxies raw database queries. The agent path and the UI path hit the same authorized operations.

### Minimum contract surface (proposal)

```text
Knowledge
  search(query, collections?, kinds?, limit, cursor) -> hits with evidence
  getSource(sourceId) -> metadata, provenance, revisions, excerpt
  getEvidence(citationId) -> source revision, locator, confidence
  listCollections() / getCollection(id)
  importSource(file | url | text, collection, sensitivity) -> job
  export(collection | memoryScope, format) -> artifact
Memory
  listMemories(scope, kind, status, cursor)
  proposeMemory(kind, scope, content, evidence, confidence) -> proposal
  reviewMemory(proposalId, approve | edit | reject)
  correctMemory(memoryId, patch) / forgetMemory(memoryId)
  memoryHistory(memoryId)
Learning / Skills
  listSkills(query?) / getSkill(id) / enableSkill(id, scope)
  learningHistory(cursor)
Graph
  neighbors(entityId, depth, filters)
```

All reads return only what the caller's grants allow, including counts and snippets.

## 3. User-facing surfaces

| Surface              | Placement                                  | Purpose                                            |
| -------------------- | ------------------------------------------ | -------------------------------------------------- |
| Knowledge library    | Global **Knowledge** area                  | Browse collections, sources, graph                 |
| Source detail        | Knowledge detail pane                      | Provenance, revisions, excerpt, citations, actions |
| Evidence panel       | Thread right panel                         | Show citations behind an answer                    |
| Memory review        | Global **Memory** area + inbox cards       | Approve, edit, reject, forget                      |
| Memory search        | Composer action / settings                 | "What do you remember about X?"                    |
| Agent/project memory | Memory area scopes                         | Per-assistant and per-project memory               |
| Learning activity    | Memory area tab                            | What was learned, from where                       |
| Consolidation        | Memory area                                | Merge, dedupe and summarize proposed memories      |
| Skills catalog       | Global **Skills** area + composer mentions | Discover and enable                                |
| Import/export        | Knowledge toolbar + settings               | Ingest documents, export scopes                    |
| Diagnostics/recovery | Settings → Knowledge                       | Status, reindex, backup info                       |

## 4. Interaction flows

1. **Ask what is remembered.** User asks in a personal thread; the assistant calls `search`/`listMemories` through MCP; the answer includes memory cards with scope and provenance, and an "edit" action opens the review sheet.
2. **Import a document.** User attaches a PDF in the composer and chooses "Add to Knowledge"; Techne uploads through the contract with collection and sensitivity; a job card shows progress; the source opens when indexed.
3. **Explore evidence.** A citation in an answer opens the evidence panel: source, revision, locator, confidence, graph neighbors, "ask about this".
4. **Correct a preference.** User edits a memory; Techne submits `correctMemory` with reason; the old value remains in history.
5. **Review learned knowledge.** Proposed memories from conversations appear in the Memory inbox; approve/edit/reject; nothing becomes canonical without review (owner policy).
6. **Find documents and decisions.** Knowledge search with filters; results open in the detail pane or as thread context.
7. **Discover skills.** Skill catalog search; enabling a skill scopes it to the current assistant profile or workspace.
8. **Inspect relationships.** Graph view from a source or entity; selecting a node filters the library.
9. **Conversation contribution.** A thread's "Save to memory" action proposes scoped memories (preference, decision, observation) with provenance; the user reviews before commit.
10. **Permissions.** A source or memory that the caller cannot read is absent from lists, counts and snippets, and direct access fails closed.

## 5. Conversation-grounded answers

The thread flow stays Techne-owned:

```text
user turn -> provider -> MCP tool call -> Logos contract -> evidence
          -> provider answer -> citation cards persisted with the turn
```

- Retrieval results are scoped to the thread's caller grants.
- Citations are stored with the turn (not re-fetched to render), so history remains stable if a source is later revoked; opening a revoked source fails closed.
- The assistant must be able to answer without Logos (offline or denied) and say what it could not access.

## 6. Governed automatic extraction

Owner direction: do not reduce Logos integration to a manual "Save to Memory" button. Support both explicit contributions and **configurable, governed automatic extraction** of useful information from authorized interactions.

- Extractable kinds: user preferences, decisions, observations, project knowledge, task outcomes and learned procedures.
- Policy is per user/workspace: off, propose-only, auto-accept for low-risk kinds, or review-required.
- Every proposal carries provenance (thread, turn, source), confidence, scope and a sensitivity classification.
- Credentials, secrets, sensitive tool output and unprotected third-party content are never proposed.
- Review, retention, correction, deletion and consolidation are coordinated with Logos and Praxis.
- Automatic extraction never becomes canonical without the configured policy; default is propose-only until the owner changes it.
- The assistant can say what it extracted and where it came from.

## 7. Data ownership, privacy and revocation

- Techne stores conversation content and citation references in its own SQLite state (`apps/server/src/persistence/`).
- Logos stores accepted sources, memories and skills; it owns retention, deduplication, correction and deletion.
- Contributions follow the configured extraction policy; automatic extraction is governed, not indiscriminate.
- Secrets and sensitive tool output are never proposed as memories.
- Export and deletion flows are Logos-owned; Techne only invokes them.

**Citations and caches.** A citation kept in Techne history must not remain a permanently readable copy of content the user later loses access to.

- Store citation references plus the minimum renderable metadata (title, locator, timestamp, a short excerpt only if policy allows).
- On revocation or deletion, Techne revalidates references and redacts protected excerpts and cached source text; the audit trail keeps that a citation existed and was revoked, without the protected content.
- Distinguish **audit metadata** (who asked, when, which source id, outcome) from **protected source content** (excerpts, cached pages, embeddings).
- Display caches are keyed by authorization scope and invalidated on revocation; they are never authoritative.
- Exported conversations follow the same redaction rules.

## 8. Failure and offline behavior

- Logos unavailable: knowledge actions are disabled with an explanation; conversations continue with provider and local tools.
- Contract version mismatch: Techne shows a compatibility notice; no silent fallback to direct data access.
- Partial import: job status is durable in Logos; Techne can resume watching.
- Revoked access mid-thread: citations remain readable as stored text, but source opening and new retrieval fail closed.

## 9. Open questions for Logos and Praxis

1. Final transport (HTTP/JSON + SSE versus gRPC/other) and versioning.
2. Identity representation: which Praxis caller identity and grant model Logos accepts.
3. Whether memory proposals are created by the assistant, the client, or both.
4. Sensitivity classification: who assigns it and how it is displayed.
5. Streaming versus job-based import and indexing.
6. Offline mode: whether Techne can queue contributions.
7. Skill execution: does Techne execute a skill, or does Logos return instructions?
