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

## 0007 - Read the shipped interface model statically

- **Question:** What can the artifact itself establish without running it?
- **Evidence:** Mach-O load commands, linked frameworks, the demangled symbol
  table and compiled string literals of the client and service. No decompiler
  provider was available, so no code was reconstructed.
- **Findings:** The client is an MCP front end over XPC. Its IPC model has app
  start/stop/modify, app policy and approval, capture updates with thread and
  turn ids, screenshot file URLs, rendered skyshot text, and a rich internal
  error enum. The AX layer batches attribute reads, prefers navigation-order
  and visible children, caches and diffs the tree, enforces focus, scrolls to
  visible, and targets synthesized events into windows with flipped-coordinate
  handling.
- **Decision:** Record these as declared interface facts in
  [behavioral-spec.md](behavioral-spec.md) §3.5 and change no runtime behavior
  from them alone. The sender-authentication boundary stays untouched.
- **Next:** Apply the facts that answer an already-known Praxis weakness.

## 0008 - Harden the helper from the static evidence

- **Question:** Which known weaknesses do the declared facts actually support
  fixing?
- **Changes:** Per-thread app sessions keyed by `(threadId, pid)`;
  batched multi-attribute AX reads; visible-children preference above the child
  cap; a per-element AX messaging timeout and an 8-second traversal deadline;
  scroll-to-visible before a mouse click; a `screen_locked` error before AX
  work on a locked Mac.
- **Verification:** `swift test --package-path native/computer-use` -> 22/22.
- **Next:** Turn the feature on behind an explicit opt-in.

## 0009 - Gate computer use behind Labs and type the bridge

- **Question:** How does a user opt in, and how do handlers stop passing
  arbitrary operation strings?
- **Decision:** Add the server-scoped `computerUseEnabled` setting (default
  off). The MCP auth scope carries it per request; all ten tools are hidden
  from discovery while it is off, and direct calls are refused with
  `capability_denied` in addition to the existing thread/full-access gate. The
  Labs switch ships on web, `apps/mobile` and `apps/mobile-nitro`. The bridge
  now exposes one typed method per operation, built from the same raw `call`
  the tests use, and thread ids flow into the helper protocol.
- **Verification:** See [conformance.md](conformance.md).

## 0010 - Hard-block sensitive apps at resolution

- **Question:** Which sensitive targets can never be driven, whatever is approved?
- **Decision:** Credential stores, the system authentication dialog and System
  Settings are refused by bundle identifier in both `resolveApp` and `runningApp`,
  before any AX read, screenshot, event or launch. The list is static and no approval
  can lift it.
- **Verification:** `swift test --package-path native/computer-use` -> 31/31.
- **Next:** App-scope approval (session + persistent allowlist), per-action
  approval, and the approval card.

## 0011 - Adapt Claude input and capture behavior

- **Question:** Which [Claude actions](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
  and [executor behaviors](https://github.com/anthropics/claude-quickstarts/blob/main/computer-use-demo/computer_use_demo/tools/computer.py)
  fit the ten [Praxis tools](behavioral-spec.md#4-praxis-semantics)?
- **Decision:** Keep the Codex MCP schemas, result shapes and consent checks.
  Skip full-display capture and global input targeting because they would lose
  the selected app and AX window boundary. Use the lower documented image
  budget across providers because the helper receives no model identifier.

| Claude action or mechanism                                                  | Praxis decision                                                                                                                                                                    |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `screenshot` and coordinate scaling                                         | Adapted in `get_app_state`. Fit the shadow-free window within 1,568 px per side and 1,150,000 pixels. Map `click` and `drag` using actual PNG dimensions, excluding the far edges. |
| `key`                                                                       | `press_key` already handles `Return`, `KP_0`, `ctrl+s` and `alt+Tab`. Added punctuation and keypad aliases.                                                                        |
| `type`                                                                      | Adapted `type_text` chunking to keep graphemes together when they fit. Larger clusters split at scalar boundaries.                                                                 |
| `left_click`, `right_click`, `middle_click`, `double_click`, `triple_click` | Covered by `click.mouse_button` and `click_count` (1–3). Invalid counts fail.                                                                                                      |
| `left_click_drag`                                                           | Covered by `drag` with explicit endpoints.                                                                                                                                         |
| `scroll`                                                                    | All four directions covered. Keep element-relative `pages` (0.01–20, capped at 10,000 points). Reject invalid amounts and geometry. Wheel ticks and point targeting have no field. |
| `zoom`, `wait`, `hold_key`, key repeat, pointer modifiers                   | Skipped. No region, duration, repeat or pointer modifier fields.                                                                                                                   |
| `cursor_position`, `mouse_move`, `left_mouse_down`, `left_mouse_up`         | Skipped. No cursor query, standalone move or held-button state across calls.                                                                                                       |
| Batch actions                                                               | Skipped. Ordered execution with stop-on-error needs a batch boundary.                                                                                                              |
| Praxis-only operations                                                      | `list_apps`, `perform_secondary_action`, `set_value` and `select_text` stay unchanged.                                                                                             |

- **Verification:** See [conformance.md](conformance.md#claude-input-and-capture).
