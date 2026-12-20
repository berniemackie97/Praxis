# Praxis Computer Use

Praxis-owned desktop computer use, implemented first for macOS. The agent gets
the same ten MCP tool names as the analyzed reference: `list_apps`,
`get_app_state`, `click`, `perform_secondary_action`, `set_value`,
`select_text`, `scroll`, `drag`, `press_key` and `type_text`.

The implementation is original. It is a Swift accessibility/input helper behind
a TypeScript MCP toolkit in T3 Code's own MCP server, with wire contracts in
`packages/contracts`. It never loads, links or ships the analyzed third-party
binary. The tools sit behind a Labs opt-in (`computerUseEnabled`, default off)
on top of the thread's full-access local non-bot gate.

## Documents

| Document                                 | Answers                                                          |
| ---------------------------------------- | ---------------------------------------------------------------- |
| [behavioral-spec.md](behavioral-spec.md) | What the reference exposes, what was observed, and our semantics |
| [provenance.md](provenance.md)           | Clean-room sources, exclusions and the independence statement    |
| [architecture.md](architecture.md)       | Stack choice, alternatives, components and cross-platform seam   |
| [conformance.md](conformance.md)         | Reference-to-ours matrix and verification commands               |
| [iterations.md](iterations.md)           | One decision record per implementation loop                      |
| [risks.md](risks.md)                     | Remaining gaps, risks and decisions the owner must make          |
| [conformance.json](conformance.json)     | Machine-written run of the current conformance suite             |

The sanitized reference interface facts live in
[`native/computer-use/reference-surface.json`](../../../native/computer-use/reference-surface.json).

## Run it

```sh
vp run build:computer-use        # builds the Swift helper and the test fixture
vp run test:computer-use         # Swift unit tests for parsing and selection
vp run conformance:computer-use  # drives the real helper against a real macOS app
```

The helper is found through `T3_COMPUTER_USE_HELPER`, then the repository build
paths. The MCP tools are built into T3 Code's MCP server, so no `mcpServers`
entry is needed. See [Tools](../../user/tools.md#computer-use-on-macos).

## Current result

- Reference MCP surface: 10 tools captured from `tools/list`.
- Reference runtime actions: **not observable** in this environment. The client
  refuses calls launched outside its host with sender-authentication error
  `-10000`. We did not bypass that boundary.
- Ours: 11/11 scripted macOS conformance scenarios pass, covering all ten
  tools. `click` has three scenarios; `press_key` and `type_text` share one.
- Static interface facts: the IPC model, AX strategy and session lifecycle in
  [behavioral-spec.md](behavioral-spec.md) §3.5 come from shipped metadata only.
- Swift unit tests: 22/22.
- Contract tests: 4/4, plus the computer-use Labs setting test.
- Audit test: 1/1.
- Full `check:changed`: every task passes except the repository test task,
  whose remaining failures are unrelated fixtures and a missing Playwright
  browser. See [conformance.md](conformance.md).
