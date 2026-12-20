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
  10 tests passed (key parsing, aliases, UTF-16 selection, ambiguity)

vp test run packages/contracts/src/computerUse.test.ts
  4 tests passed (input exclusivity, bounds, snapshot decoding, tagged error)

vp test run apps/server/src/computerUse/ComputerUseAudit.test.ts
  1 test passed (redacted JSONL + recent-app catalog)

vp test run apps/server/src/mcp/McpHttpServer.test.ts apps/server/src/mcp/toolkits/core.test.ts
  44 tests passed

vp test run apps/server/src/provider/AgentContextBudget.test.ts
  2 tests passed; MCP tool-list budget raised 67,117 -> 71,144 bytes for 10 tools

node native/computer-use/conformance.ts --write
  11/11 scenarios passed
```

Final `vp run check:changed` matrix:

| Task                  | Result | Note                                                                           |
| --------------------- | ------ | ------------------------------------------------------------------------------ |
| unused patches        | pass   |                                                                                |
| format                | pass   |                                                                                |
| check                 | pass   | full lint/type pass                                                            |
| knip                  | pass   |                                                                                |
| graphql (apps/server) | pass   |                                                                                |
| HTML preview assets   | pass   |                                                                                |
| i18n                  | pass   |                                                                                |
| astro check           | pass   |                                                                                |
| react compiler        | pass   |                                                                                |
| test (74 files)       | FAIL   | 6 unrelated `OrchestratorMcpService` fixtures and a missing Playwright browser |

The test failures are outside this change: `OrchestratorMcpService.test.ts`
fails because its fixture projects (`project:mcp-providers`, `project:mcp-stop`,
`project:task-cancel-and-list`) are absent, and the browser project cannot launch
because `chromium_headless_shell-1248` is not installed. A standalone
`vp run check` additionally reports a pre-existing formatting issue in
`docs/praxis/upstream-sync.md`, a file this change does not touch.

## Not covered

- Reference action behavior, outputs and error taxonomy (host authentication).
- Windows/UIAutomation.
- Per-app approval UI.
- Long-running or multi-display scenarios.
- Apps that refuse AX actions; the helper falls back to mouse only where the
  click path allows it.
