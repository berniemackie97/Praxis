# Clean-room provenance

## Statement

Praxis Computer Use is an original implementation. Its design comes from the
public MCP interface and from observed macOS behavior. No third-party source,
asset, bundled code, documentation prose or internal implementation was copied
into this repository.

## Permitted inputs used

| Input                                                        | Use                                                                                          |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| MCP `initialize` / `tools/list` from the installed reference | Tool names, input field names, required sets and MCP annotations                             |
| One `tools/call` probe                                       | Established the host-authentication boundary; no action was performed                        |
| REA Mach-O, signature and dispatch metadata                  | Binary identity, signing/entitlement facts, class/protocol structure and architectural roles |
| Shipped symbol tables and compiled literals (static, no run) | Declared IPC data model, AX strategy, session lifecycle and internal error names             |
| Apple public frameworks                                      | AppKit, ApplicationServices/AX, CoreGraphics and ScreenCaptureKit APIs                       |
| Praxis's own fixture app and conformance run                 | Our behavior, limits and error semantics                                                     |

The reference tool descriptions were read to understand the interface but are
not reproduced. Praxis tool descriptions were written independently.

## Deliberately not used

- No decompiled reference source was copied, and no decompiler provider was
  available in this environment.
- No strings, assets, nibs, plists or bundled libraries from the reference were
  copied into the build. Compiled literals were read as evidence; the only
  reference vocabulary that appears in Praxis is the public MCP tool and field
  names, plus the protocol-visible AX action names defined by Apple.
- No attempt was made to bypass code signing, XPC sender authentication, TCC,
  licensing or payments.
- The reference binary is not required, loaded, linked or invoked by Praxis at
  runtime or by the conformance suite.

## Interface identifiers

The MCP tool names (`list_apps`, `get_app_state`, `click`,
`perform_secondary_action`, `set_value`, `select_text`, `scroll`, `drag`,
`press_key`, `type_text`) and input field names are the public protocol surface.
Keeping them is necessary for callers and is not a copy of implementation.

## Independence checks

- The runtime is two Praxis artifacts: a Swift helper and a TypeScript MCP
  toolkit. Neither links the reference.
- The helper speaks a Praxis-defined newline-delimited JSON protocol, not the
  reference's XPC protocol.
- The conformance driver embeds only sanitized interface facts in
  [`native/computer-use/reference-surface.json`](../../../native/computer-use/reference-surface.json);
  it does not discover or launch the reference.
- Searching the shipped paths for the reference application path or bundle
  identifier should return no runtime dependency.

## Review rule for future changes

New behavior needs evidence from one of: the public interface, an observable
behavior we are authorized to exercise, Apple's public API, or our own tests.
Do not paste reference documentation or decompiler output into code comments,
tests, fixtures or docs.
