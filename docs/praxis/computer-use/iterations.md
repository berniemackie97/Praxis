# Iteration log

Each record is one analysis -> design -> implement -> test -> compare -> fix
loop. Records describe decisions, not a chronological transcript.

## 0001 - Capture the reference surface without crossing the host boundary

- **Question:** What is the reference's MCP contract?
- **Evidence:** `initialize` and `tools/list` over the public stdio entry;
  `tools/call list_apps` refused with sender-authentication error `-10000`;
  REA Mach-O/signature/dispatch metadata.
- **Decision:** Record the ten tool names, fields and annotations as the only
  reference behavior we can claim. Do not attempt to launch or authorize the
  host's XPC service.
- **Output:** [`native/computer-use/reference-surface.json`](../../../native/computer-use/reference-surface.json)
  and the target section of [behavioral-spec.md](behavioral-spec.md).
- **Verification:** The MCP probe is reproducible with the documented stdio
  entry; the REA evidence IDs are recorded in the spec.
- **Next:** Choose an implementation boundary.

## 0002 - Put the native boundary behind T3's MCP toolkit

- **Question:** TypeScript in `apps/server`, a package, or a native helper?
- **Alternatives:** pure AppleScript/TypeScript; standalone Swift MCP server;
  package with a native helper; Node addon.
- **Decision:** Swift helper for AX/CGEvent/ScreenCaptureKit, Effect bridge and
  MCP toolkit in `apps/server`, wire contracts in `packages/contracts`. This
  reuses T3's thread capability, audit context and MCP registration without
  putting native UI work in Node.
- **Evidence:** Existing T3 toolkit and native-helper patterns; the reference's
  own metadata separates an MCP client from a native service.
- **Output:** [architecture.md](architecture.md).
- **Next:** Build the smallest native operation set.

## 0003 - Build the helper core and its pure tests

- **Decision:** Implement app/window resolution, bounded AX snapshotting,
  screenshot capture, mouse/keyboard synthesis and typed errors in a Swift
  Package.
- **Fix during the loop:** The first key event implementation created one event
  with modifier flags and then posted a second event without them. The
  `super+a` conformance scenario exposed it; the code now sets flags and posts
  the same event.
- **Fix during the loop:** The fixture's custom drag view was invisible to AX.
  It now declares `AXGroup` and a stable label, which lets conformance address
  it by frame.
- **Verification:** `swift test --package-path native/computer-use` -> 10/10.
- **Next:** Put it behind MCP.

## 0004 - Add contracts, MCP tools, capability gate and audit

- **Decision:** Ten tools with the reference names and snake_case input fields.
  Every tool is thread-only and requires `computerUse`. Mutating tools go
  through `McpToolAccess` write checks. Audit records contain no text, values or
  keys.
- **Implementation:** `packages/contracts/src/computerUse.ts`,
  `apps/server/src/mcp/toolkits/computerUse/`,
  `apps/server/src/computerUse/{ComputerUse,ComputerUseAudit}.ts`, toolkit
  registration in `McpHttpServer`.
- **Verification:** Targeted `vp run check` passes on the new server, contract,
  shared presentation and registration files.
- **Next:** Prove it against a real app.

## 0005 - Build the scripted macOS fixture and conformance driver

- **Decision:** A real AppKit fixture rather than AX mocks. The driver asserts
  state through the fixture's own AX tree and state file.
- **Scenarios:** app listing, state/screenshot, AX click, set value, select text,
  scroll, drag, key chord + typing, secondary action, pixel click and a typed
  stale-index error.
- **Fix during the loop:** A coordinate click after opening a menu was flaky;
  the menu scenario now runs after coordinate input. Contract field names were
  corrected to the reference's snake_case spelling.
- **Verification:** `node native/computer-use/conformance.ts --write` -> 11/11.

## 0006 - Polish, document and run the full gate

- **Decision:** Keep the reference runtime unobserved rather than overclaiming
  semantic parity. Document every inferred versus observed fact.
- **Changes:** Bounded audit/usage catalog, shared limit table, MCP presentation
  entries, user docs, provenance and risk records.
- **Verification:** Contract tests 4/4, audit test 1/1, Swift tests 10/10,
  conformance 11/11, and the full lint/type pass is clean. The 10 tools raise
  the MCP tool-list budget from 67,117 to 71,144 bytes. Final
  `vp run check:changed` passes every task except the shared test task, whose
  six `OrchestratorMcpService` fixture failures and missing Playwright browser
  are unrelated to this change.
- **Next:** Owner decisions in [risks.md](risks.md).
