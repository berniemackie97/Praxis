# Conformance and verification

## Reference capture

The reference was probed only through its public stdio MCP entry point. The
capture recorded `initialize` and `tools/list`; one `list_apps` call established
that a process launched outside the host is refused by sender authentication
(code `-10000`). The host was not modified and the check was not bypassed.

Therefore the reference column below proves the **advertised surface**, not the
reference's action results. The machine-readable capture is
[`native/computer-use/reference-surface.json`](../../../native/computer-use/reference-surface.json).

## Tool matrix

| Tool                       | Reference observation                            | Ours (scripted macOS fixture)                              | Result |
| -------------------------- | ------------------------------------------------ | ---------------------------------------------------------- | ------ |
| `list_apps`                | Surface captured; runtime blocked by sender auth | Fixture discovered among running apps                      | pass   |
| `get_app_state`            | Surface captured; runtime blocked                | 20-node AX tree, untruncated, 1720x1344 PNG                | pass   |
| `click`                    | Surface captured; runtime blocked                | AX press, pixel click and stale-index error                | pass   |
| `perform_secondary_action` | Surface captured; runtime blocked                | `AXShowMenu` on a window button                            | pass   |
| `set_value`                | Surface captured; runtime blocked                | Editable field changed to `Praxis conformance`             | pass   |
| `select_text`              | Surface captured; runtime blocked                | Unique `Line 5:` selected at UTF-16 location 212, length 7 | pass   |
| `scroll`                   | Surface captured; runtime blocked                | Scroll origin moved from 0 to 260                          | pass   |
| `drag`                     | Surface captured; runtime blocked                | One drag recorded; target label updated                    | pass   |
| `press_key`                | Surface captured; runtime blocked                | `super+a` chord followed by typing replaced the field      | pass   |
| `type_text`                | Surface captured; runtime blocked                | Literal text typed and observed in the field               | pass   |

Eleven scenarios ran; all ten tools are covered. `click` has three scenarios,
and `press_key` and `type_text` share one combined scenario. The exact observed
values are in [conformance.json](conformance.json).

## What the fixture proves

The fixture is a real AppKit app built by this repository. It exposes:

- a pressable button and an editable text field,
- a scrollable text view with selection reporting,
- an accessibility-labeled drag target,
- a window whose zoom button exposes `AXShowMenu`.

The conformance driver launches the fixture, speaks the helper protocol, and
asserts real AX/UI state changes. It does not mock AX, CGEvent or
ScreenCaptureKit. Accessibility and Screen Recording were granted on the test
host.

## Commands and results

```text
swift test --package-path native/computer-use
  27 tests passed (key parsing, aliases, UTF-16 selection, ambiguity, batched
  AX attribute/sentinel decode, typed elementArray filtering, visible-children
  subset selection, monotonic deadline, fail-closed screen-lock checks across
  all 9 AX/input ops, per-thread LRU session isolation, reveal decision,
  action-name ordering)

vp test run packages/contracts/src/computerUse.test.ts packages/contracts/src/settings.test.ts
  4 + the computer-use Labs default/patch test passed

vp test run apps/server/src/computerUse/ComputerUse.test.ts apps/server/src/computerUse/ComputerUseAudit.test.ts
  bridge correlation, thread forwarding, invalid-result decode, interrupt/crash/timeout/limit
  handling; redacted JSONL + recent-app catalog

vp test run apps/server/src/mcp/toolkits/computerUse/handlers.test.ts
  5 tests passed (outside client, personal vs repository, denied modes, Labs
  off/unset direct + McpServer.callTool, state formatting)

vp test run apps/server/src/mcp/McpInvocationContext.test.ts apps/server/src/mcp/McpToolAccess.test.ts apps/server/src/mcp/McpHttpServer.test.ts
  passed, including end-to-end /mcp Labs off/on, settings-read fail-closed,
  managed policy lock override, and tool_search/tool_call hiding

vp test run apps/server/src/policy/ManagedPolicy.test.ts
  passed with computerUseEnabled in the manageable-settings fixture

node native/computer-use/conformance.ts --write
  11/11 scenarios passed (previous run; not re-run here)
```

### Static interface evidence

Section 3.5 of [behavioral-spec.md](behavioral-spec.md) records what the
artifact's own metadata declares: the IPC data model, the AX strategy, the
session lifecycle and the internal error names. It is marked as declared
interface facts, never as observed runtime behavior. The evidence is the
Mach-O load commands, the demangled symbol table and compiled literals of the
two shipped binaries; no reference text is reproduced in this repository.

Final `vp run check:changed` matrix (exit 0):

| Task                  | Result | Note                                  |
| --------------------- | ------ | ------------------------------------- |
| format                | pass   |                                       |
| check                 | pass   | full lint/type pass                   |
| knip                  | pass   |                                       |
| graphql (apps/server) | pass   |                                       |
| HTML preview assets   | pass   |                                       |
| i18n                  | pass   | catalogs regenerated with new strings |
| astro check           | pass   |                                       |
| test (11 files)       | pass   | 155 tests                             |
| react compiler        | pass   | 4 files                               |

`native/` changes make the changed-file check run everything, so this is the
full lint/type pass, not a subset. The scripted macOS conformance run was not
repeated in this environment; the last recorded run is 11/11.

### Claude input and capture

- `swift test --package-path native/computer-use` passed 41/41 tests, including
  capture configuration, downscaled point mapping, edge rejection, key aliases,
  Unicode keyboard event payloads, click limits and signed scroll distances.
- `vp run check:changed` passed format, lint and type checks, HTML preview
  assets, i18n, Astro and two tests in one file.
- The fixture matrix above predates normalization. This pass did not run the GUI
  driver or verify live ScreenCaptureKit output and event delivery.

## Not covered

- Reference action behavior, outputs and wire error taxonomy (host
  authentication). The internal error names and IPC model are declared facts
  only; no reference call was executed.
- The reference's exact text-tree rendering, diffing, settling and approval
  prompt flow.
- Windows/UIAutomation.
- Per-app approval UI.
- Long-running, idle-timeout or multi-display scenarios.
- Apps that refuse AX actions; the helper falls back to mouse only where the
  click path allows it.
