# Behavioral specification

## 1. Target identity

| Fact              | Value                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Reference product | Codex Computer Use                                                                                                       |
| Version           | 26.1217.1002610 (`CFBundleVersion` 1002610)                                                                              |
| Host platform     | macOS, arm64                                                                                                             |
| MCP entry         | `Codex Computer Use.app/Contents/SharedSupport/SkyComputerUseClient.app/Contents/MacOS/SkyComputerUseClient mcp` (stdio) |
| Native service    | `Codex Computer Use.app/Contents/MacOS/SkyComputerUseService`                                                            |
| Signing identity  | Developer ID Application: OpenAI OpCo, LLC (2DC432GLL2)                                                                  |
| Service SHA-256   | `af2742d55df7a6647319b86c14cd98622cb9ffdf850df7007fa2a3bf00147192`                                                       |
| Client SHA-256    | `80e435d6e6d06674720940897075e4a1e0ed4e5616973f9b2ff666e93fad4d35`                                                       |

The target was analyzed only. Nothing from it is shipped or required at
runtime.

## 2. Method and evidence

1. Spoke MCP over the documented stdio entry point: `initialize`, then
   `tools/list`, then one `tools/call` probe.
2. `initialize` succeeded: protocol `2024-11-05`, server name
   `Computer Use`, and an opaque version hash.
3. `tools/list` returned exactly ten tools with JSON input schemas.
4. `tools/call list_apps` returned an error result with code `-10000` because the
   sender process was not authenticated outside the host application. We did
   not attempt to bypass the host's XPC sender checks.
5. REA inspected the Mach-O layout, signature and typed Objective-C/Swift
   dispatch metadata. REA's native provider is available here even though no
   decompiler provider is configured; the analysis therefore stays at
   interface and metadata facts, not source reconstruction.
6. A second static pass read the shipped symbol tables (`nm`, demangled with
   the platform Swift demangler), the compiled string literals (`strings`),
   the load commands and the linked frameworks. It confirms the internal IPC
   data model, the AX strategy and the session lifecycle recorded in section 3.5.
   No code was executed and the sender-authentication boundary was not touched.

Evidence IDs from the REA records:

| Operation                      | Evidence ID                                                           |
| ------------------------------ | --------------------------------------------------------------------- |
| `inspect_macho` on the app     | `ev_36aade2c0114d5a4f104e8c0cf01dcbf2a0c95b352b785f7d439aac992c8b5fc` |
| `inspect_signature` on the app | `ev_5451d4d83a99d3b2e0806bb8af00830ef05f27ec35eeb139782cf146ad2b9200` |
| dispatch metadata, client      | `ev_7882759c8a20c01ffbd0d81653c74d6e68437647a9e2389538caeea906a16c62` |
| dispatch metadata, service     | `ev_2bffd15a2114f0726aae4d2d15e8513d76a754dc878cf7a5e3526764a58280c2` |
| `inspect_macho`, client binary | `ev_bc0d20f3bc016d79d80990d117816fffe686e1e08745f1570c7667f0aaeae7d1` |
| `inspect_plist`, client bundle | `ev_7ca06b629a8d2ce474793ae089f352b170304075571be84e28dc83fe0de5eb98` |

## 3. Advertised MCP surface

The reference advertises these exact names and input fields. All tools set
`openWorldHint:false`; the annotation differences are shown in the reference
surface file.

| Tool                       | Input fields                                                    | Required fields                     | Advertised kind       |
| -------------------------- | --------------------------------------------------------------- | ----------------------------------- | --------------------- |
| `list_apps`                | none                                                            | none                                | read-only, idempotent |
| `get_app_state`            | `app`                                                           | `app`                               | read-only, idempotent |
| `click`                    | `app`, `element_index`, `x`, `y`, `click_count`, `mouse_button` | `app`                               | mutating              |
| `perform_secondary_action` | `app`, `element_index`, `action`                                | `app`, `element_index`, `action`    | mutating              |
| `set_value`                | `app`, `element_index`, `value`                                 | `app`, `element_index`, `value`     | mutating              |
| `select_text`              | `app`, `element_index`, `text`, `prefix`, `suffix`, `selection` | `app`, `element_index`, `text`      | mutating              |
| `scroll`                   | `app`, `element_index`, `direction`, `pages`                    | `app`, `element_index`, `direction` | mutating              |
| `drag`                     | `app`, `from_x`, `from_y`, `to_x`, `to_y`                       | `app`, and all four coordinates     | mutating              |
| `press_key`                | `app`, `key`                                                    | `app`, `key`                        | mutating              |
| `type_text`                | `app`, `text`                                                   | `app`, `text`                       | mutating              |

`mouse_button` is `left | right | middle`. `selection` is
`text | cursor_before | cursor_after`. `direction` is advertised as a string.

The reference's returned payloads, error taxonomy, screenshot encoding and tree
shape were not observable. No claim is made about them.

## 3.5 Static interface evidence (REA, symbols and compiled literals)

This pass did not decompile code. It read shipped metadata: the symbol table,
the compiled string literals and the linked frameworks. The facts below are
therefore **observed declarations**, not observed runtime behavior. They say
what the binary is built to represent, not what a given call returns.

### Process split and IPC model

- The MCP server (`ComputerUseMCPServer`) lives in the nested
  `SkyComputerUseClient` (`com.openai.sky.CUAService.cli`). The app-control
  work is in `SkyComputerUseService` (`com.openai.sky.CUAService`).
- The client speaks an XPC protocol with a generic request envelope
  (request type name, request data, Codex metadata, file descriptors) plus
  foreground-context subscribe/unsubscribe. The service answers it.
- The client's IPC types describe app sessions: start, stop, and modify with
  activate/deactivate. App state is an `active` flag plus a current app
  (pid, bundle identifier, optional path).
- A discovered app carries display name, bundle identifier, optional path,
  optional last-used date, optional use count, running and frontmost flags.
- An app-policy result carries a decision (allowed, denied, forbidden), a
  target descriptor (bundle identifier, display name, path, risk level,
  optional warning subtitle) and an `allowPersistentApproval` flag.
- A capture update carries a type, the app, optional rendered text, an optional
  screenshot, an optional transition-snapshot URL, an optional failure reason,
  and an optional appshot selection. The selection carries the window id,
  window bounds and elements with frame, text and an `isControl` flag.
- A screenshot is a file URL plus a MIME type, not inline bytes, at the IPC
  layer. A skyshot result is rendered text plus an optional screenshot and
  optional observed hostnames.
- Capture updates carry thread and turn identifiers, and the service has a
  session tracker that can deactivate a thread's apps when its turn ends.

### Accessibility and element strategy

- Children are read in navigation order when available, with a visible-children
  subset used for very large child arrays.
- Attribute reads are batched: the AX layer exposes a "values for several
  attributes" primitive and a subtree transaction, rather than one call per
  attribute.
- The AX tree is cached, refetchable, and diffed between revisions with a line
  budget. Element IDs are integers assigned by the tree, and an element handle
  can be re-fetched and validated before use.
- Clicking locates a clickable point, scrolls the element into view when
  needed, focuses the field when needed, and supports hold duration, a held
  modifier key and drag-to for one click.
- Text selection maps rendered (possibly truncated) text back to a source
  range, which is why the reference can select text that the model sees in
  shortened form.
- Synthesized mouse events are targeted into a window and take the window
  bounds and a flipped-coordinate flag. The controller tracks a scaled screen
  size and a cursor position in scaled coordinates, with a virtual cursor
  overlay.

### Bounds observed in the artifact

- Foreground-context subscriptions are limited to 16 per connection.
- The capture path has a maximum pixel dimension.
- An idle-timeout path exists (an analytics event carries the timeout in
  seconds), so the reference does not keep an idle session forever.

### Internal error taxonomy

The service's error enum declares: app not allowed, running application not
found, accessibility error, invalid app, no active session, user stopped
session, blocked URL, user intervened, ambiguous app, server error, could not
find service app, screen locked, permissions pending, permissions not granted,
incompatible client version, request rejected, request timed out, invalid
argument and unknown tool. These are internal names, not MCP wire codes; only
the sender-authentication refusal (`-10000`) has been observed on the wire.

## 4. Praxis semantics

Our MCP names and input field spellings match the table above. Internally the
handler translates the snake_case MCP fields to the helper's camelCase protocol.
All tools are thread-only: they are hidden from outside MCP clients and require
the calling thread's `computerUse` capability. Every call is audited.

### Shared app semantics

- `app` accepts a running app name, a full `.app` path, or an unambiguous bundle
  identifier.
- `get_app_state` may start a named or path-addressed app. Other tools require
  it to be running.
- Duplicate running names are refused as `app_ambiguous`; callers then pass a
  bundle identifier or path.
- Elements are addressed by a string path such as `0.6.0`. The reference set is
  replaced on every `get_app_state`; using an old index gives `stale_element`.
- Screenshot coordinates are pixels in the returned PNG, with the top-left as
  origin. Click and drag convert them to screen points using the captured
  window frame and the screenshot scale.

### Per tool

| Tool                       | Praxis behavior                                                                                                                                                                                                                                                                                        | Success result                                                                              | Principal errors                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `list_apps`                | Lists up to 200 running apps from NSWorkspace plus apps used by this environment in the last 14 days. Recent use is kept in a bounded catalog.                                                                                                                                                         | `{apps:[{name,bundleIdentifier,path,pid,running,active,lastUsedAt,useCount}]}`              | `helper_unavailable`, `permission_denied`, `internal_error`                                                         |
| `get_app_state`            | Resolves or starts the app, activates its session, reads its key window and returns a flat AX tree plus a bounded PNG. Tree limits: 2,500 nodes, depth 20, 512 KiB. Screenshot limit: 8 MiB.                                                                                                           | Image content plus metadata `{app,window,permissions,rootIndex,nodes,truncated,screenshot}` | `app_not_found`, `app_launch_failed`, `permission_denied`, `window_unavailable`, `capture_failed`, `resource_limit` |
| `click`                    | Exactly one of `element_index` or `x`+`y`. Left single element clicks use `AXPress` when available; otherwise the element center is clicked. Right/middle and multi-clicks use synthesized mouse events. `click_count` is 1-3.                                                                         | `{app,action:"click",elementIndex?,dispatch,message}`                                       | Above, plus `stale_element`, `action_not_supported`, `invalid_coordinates`                                          |
| `perform_secondary_action` | Runs a named standard AX action, or matches a custom action by its exposed name.                                                                                                                                                                                                                       | `{app,action:"perform_secondary_action",elementIndex,dispatch:"accessibility",message}`     | `stale_element`, `action_not_supported`                                                                             |
| `set_value`                | Writes a string to `AXValue` only when the element says the attribute is settable.                                                                                                                                                                                                                     | `{app,action:"set_value",elementIndex,dispatch:"accessibility",message}`                    | `value_not_settable`, `stale_element`                                                                               |
| `select_text`              | Finds `text` in the element's exact AX value. `prefix` and `suffix` disambiguate repeats. Ranges are UTF-16, matching AX. `text` selects; `cursor_before`/`cursor_after` place a zero-length caret. Ambiguous or absent matches fail rather than guessing.                                             | `{app,action:"select_text",elementIndex,dispatch:"accessibility",message}`                  | `text_not_found`, `ambiguous_text`, `action_not_supported`                                                          |
| `scroll`                   | Direction is `up/down/left/right`; `pages` defaults to 1 and is limited to 0.01-20. Scroll distance derives from the element's on-screen span, capped at 10,000 points, and is posted as pixel wheel events at its center.                                                                             | `{app,action:"scroll",elementIndex,dispatch:"mouse",message}`                               | `invalid_argument`, `action_not_supported`, `stale_element`                                                         |
| `drag`                     | Left-button drag between two screenshot points. The path is interpolated (up to 160 steps) and the distance is capped at 4,000 screen points.                                                                                                                                                          | `{app,action:"drag",dispatch:"mouse",message}`                                              | `invalid_coordinates`, `stale_element`                                                                              |
| `press_key`                | xdotool-style single chord. Supported modifiers: `ctrl`, `shift`, `alt`, `super` (aliases `control`, `option`, `cmd`, `command`, `meta`). Supports letters, digits, punctuation, `Return`, `Tab`, `Escape`, arrows, paging, function keys, keypad names and common aliases. Unknown names fail closed. | `{app,action:"press_key",dispatch:"keyboard",message}`                                      | `invalid_argument`, `app_not_running`                                                                               |
| `type_text`                | Sends Unicode keyboard events in bounded chunks. `\n` becomes Return and `\t` becomes Tab. At most 4,000 characters per call. The result reports the character count, never the text.                                                                                                                  | `{app,action:"type_text",dispatch:"keyboard",characters,message}`                           | `invalid_argument`, `app_not_running`                                                                               |

### Shared permissions and consent

- **Accessibility** is required for the AX tree and all AX actions. It is a
  macOS TCC grant for the process hosting T3 Code.
- **Screen Recording** is required for the PNG and therefore for coordinate
  mapping. Without it, `get_app_state` still returns the tree with
  `permissions.screenRecording:false` and `screenshot:null`.
- **Labs opt-in**: the desktop tools are registered only while the
  server-scoped `computerUseEnabled` setting is on (Settings → Labs →
  Computer use, default off). Off hides the tools from discovery and refuses
  direct calls with `capability_denied`; it is an additional gate, not a
  replacement for the checks below.
- **Thread capability and local full-access gate**: Every desktop computer-use
  tool (both observation and mutation) requires a live local non-bot calling
  thread holding `computerUse` (`repository` workspace, not read-only), running
  in `full-access` runtime mode with `default` interaction mode and no narrower
  administrator `runtimeModeCeiling`, and carrying no peer `linkOrigin`. Any
  narrower mode (`plan`, `approval-required`, `auto-accept-edits`, `auto`), bot
  thread, or peer-linked thread is refused with `capability_denied` before
  spawning the helper or calling AX/ScreenCaptureKit. Preview browser and
  device tools share the `computerUse` capability flag and keep their existing
  capability behavior unchanged; this stricter gate is enforced at the desktop
  computer-use MCP boundary (`McpToolAccess.actsAsFullAccessLocalCaller`).
- **No per-app approval prompt** is implemented yet. The full-access local gate
  plus macOS TCC is the current consent boundary; see [risks.md](risks.md).

### Native helper hardening

- **Per-thread sessions**: app sessions are keyed by `(threadId, pid)`, not pid
  alone, so two threads driving the same app keep separate element maps. At
  most four sessions exist in total, evicted least-recently-used.
- **Batched AX reads**: one `AXUIElementCopyMultipleAttributeValues` call per
  node for role, subrole, title, description, placeholder, value, enabled,
  focused, selected, position, size, children, navigation-order children,
  visible children and custom actions, plus one action-name call. The 2-second
  messaging timeout is applied to every visited element, not only the app.
- **Bounded traversal**: a node cap, depth cap, byte cap and an 8-second
  wall-clock deadline; hitting any of them marks the snapshot truncated.
- **Visible children first**: when a container has more than 100 children and
  exposes a smaller visible subset, the visible children fill the cap.
- **Scroll into view**: a mouse click first asks the app to perform
  `AXScrollToVisible` when the element's center is outside the window.
- **Locked screen**: a locked session fails with `screen_locked` before AX or
  input work instead of surfacing an opaque AX error.
- **Typed bridge**: the TypeScript bridge exposes one typed method per
  operation (`listApps`, `getAppState`, `click`, …), so a handler cannot pair
  an operation with another tool's fields. Results are still schema-decoded at
  the bridge.

### Resource and audit behavior

- One helper process per MCP server registration, at most four app sessions
  (per thread and app), one request at a time, 30-second request timeout, at
  most eight pending requests.
- Audit records go to `<logs>/computer-use/audit.ndjson`, rotate at 5 MiB and
  retain one previous file. They contain time, thread, tool, app, element index,
  outcome and error code. They never contain typed text, field values, selected
  text or key names.
- App usage is a bounded 200-entry catalog at
  `<state>/computer-use/app-usage.json`, pruned to 14 days.

## 5. Observed, inferred, unknown

**Observed**

- Ten tools, their names, fields, required sets and annotations.
- The MCP server identifies itself and completes `initialize`.
- A tool call launched outside the host is refused by sender authentication.
- The client implements MCP and an XPC transport; the service exposes an XPC
  protocol with request, foreground-context subscribe and unsubscribe methods.
- Service metadata includes AppKit, Accessibility and ScreenCaptureKit classes
  such as app controllers, AX tree refetching, window observation and capture.
- The declared IPC data model in section 3.5: app sessions and policy results,
  capture updates with thread and turn ids, screenshot file URLs, batched AX
  values, tree diffing, per-app approval storage and the internal error enum.

**Inferred**

- The client translates MCP calls into XPC requests handled by the service.
- The service owns app sessions, AX traversal, screenshots and low-level input.
- Element indices are snapshot-scoped handles rather than durable identifiers.
- The model-facing result is the rendered text tree plus an optional screenshot,
  since a skyshot is text plus an optional screenshot.

**Unknown**

- Exact reference output text format, screenshot format and truncation rules.
- Reference MCP error codes besides the authentication failure.
- How the reference ranks apps or decides risk levels, and the exact approval
  prompt flow.
- How click, drag, scroll and key synthesis behave at runtime, and how the
  reference's diffing and settling interact in practice.

## 6. Clean-room boundary

Only interface facts, metadata, and our own runtime observations of macOS were
used. We did not copy source, assets, bundled code, documentation text or
proprietary strings into Praxis. The names of MCP tools and input fields are
necessary protocol identifiers. See [provenance.md](provenance.md).
