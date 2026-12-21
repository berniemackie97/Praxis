# Architecture and stack choice

## Decision

Build a **native macOS helper behind a TypeScript MCP toolkit**:

1. `native/computer-use` is a Swift Package. `ComputerUseCore` owns AX
   traversal, app/window resolution, screenshot capture, mouse and keyboard
   synthesis, permissions and bounded session state. The `t3-computer-use`
   executable speaks newline-delimited JSON over stdio.
2. `apps/server/src/computerUse/ComputerUse.ts` supervises that helper with
   Effect, correlates requests by id, enforces one in-flight request and a
   30-second timeout, and exposes one typed method per operation on the
   `ComputerUse` service (plus a raw `call` for protocol probes).
3. `apps/server/src/mcp/toolkits/computerUse/` declares the ten MCP tools and
   their handlers using T3's existing toolkit/access pattern.
4. `packages/contracts/src/computerUse.ts` holds input bounds, result schemas,
   AX node shape, error codes and the shared limit table.
5. `ComputerUseAudit` writes the bounded audit log and recent-app catalog.

This is the smallest design that can honestly control a Mac. The MCP surface is
not native code, and AX/CGEvent/ScreenCaptureKit are not reachable safely from
Node without a native bridge.

## Alternatives considered

| Option                                  | Why not                                                                                                                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pure TypeScript using AppleScript/JXA   | No reliable AX tree, no pixel mapping, weak event control, and one process per script. It cannot implement the tool surface faithfully.                                                                                              |
| Standalone Swift MCP server             | Duplicates MCP lifecycle, auth, thread capability, audit and tool presentation outside T3. It also makes the cross-platform boundary the MCP surface instead of a narrow native protocol.                                            |
| TypeScript package with a native helper | Workable, but T3's MCP server is already the one place every provider session reaches. Putting the toolkit in `apps/server` reuses capability checks, audit context and presentation; the helper remains a separate native boundary. |
| In-process Node native addon (N-API)    | Ties the helper ABI to Node and Electron, complicates signing/notarization, and makes a crashed AX call a server crash. A supervised child process is easier to bound and restart.                                                   |

## Components and data flow

```
agent session
  -> T3 MCP HTTP server (thread capability + MCP client scope)
    -> computerUse toolkit handlers
      -> ComputerUse Effect service (request ids, timeout, one-at-a-time)
        -> t3-computer-use helper (NDJSON stdio)
          -> AppKit / NSWorkspace / AXUIElement / CGEvent / ScreenCaptureKit
            -> target macOS app
      -> ComputerUseAudit (redacted JSONL + app usage catalog)
```

The helper is per MCP server registration. It keeps at most four app sessions,
keyed by calling thread and process id, each with the elements from its latest
snapshot. The handler never exposes raw AX objects to TypeScript; it exchanges
schema-decoded JSON.

## Helper protocol

Requests are one JSON object per line:

```json
{ "id": 1, "op": "get_app_state", "params": { "app": "com.example.Editor" } }
```

Responses are one line each, correlated by `id`:

```json
{ "id": 1, "ok": true, "result": {} }
{ "id": 2, "ok": false, "error": { "code": "stale_element", "message": "..." } }
```

Operations are `ping`, `list_apps`, `get_app_state`, `click`,
`perform_secondary_action`, `set_value`, `select_text`, `scroll`, `drag`,
`press_key`, `type_text` and `shutdown`. The protocol has no text or field-value
echo in failures.

## MCP registration

The tools are registered in T3 Code's own MCP server through
`layerComputerUseToolkit` in `apps/server/src/mcp/McpHttpServer.ts`, alongside
the preview, device and thread toolkits. T3 already gives that server to every
provider session that supports MCP; a separate `mcpServers` entry would be a
second, weaker path and would lose the thread capability context. The user
documentation in `docs/user/tools.md` says this explicitly.

Tool names and MCP input field spellings match the reference surface:
`element_index`, `click_count`, `mouse_button`, `from_x`, `from_y`, `to_x`,
`to_y`. The typed bridge maps them to the helper's internal camelCase fields.

The tools are also behind a Labs opt-in: `computerUseEnabled` (default off) is
read per `/mcp` request, the tools are hidden from discovery while it is off,
and the handler refuses direct calls with `capability_denied`.

## Permissions and consent

- Accessibility and Screen Recording remain macOS TCC grants for the host
  process. The helper reports them; it never silently requests them.
- Every tool is thread-only and requires the thread's `computerUse`
  capability. Mutating tools additionally pass through `McpToolAccess`'s
  read-only client refusal.
- The server-scoped `computerUseEnabled` Labs setting must be on. It is an
  additional gate for the desktop tools; the browser and device toolkits keep
  their existing `computerUse` capability behavior.
- The helper refuses unknown apps, ambiguous names, stale element indices and
  unsupported AX actions with typed errors.
- A future UI approval layer can sit at the handler boundary without changing
  the native protocol.

## Bounded work

| Resource           | Bound                                                          |
| ------------------ | -------------------------------------------------------------- |
| AX tree            | 2,500 nodes, depth 20, 100 children per node, 512 KiB estimate |
| Screenshot         | 8 MiB PNG                                                      |
| Sessions           | 4, oldest unused evicted                                       |
| Helper concurrency | 1 request at a time, 8 pending maximum                         |
| Request time       | 30 s                                                           |
| Typed text         | 4,000 characters                                               |
| Set value          | 16,000 characters                                              |
| Selection target   | 2,000 characters                                               |
| Scroll             | 0.01-20 pages, 10,000 points maximum                           |
| Drag               | 4,000 points, 160 interpolation steps                          |
| Click count        | 1-3                                                            |
| Audit log          | 5 MiB, one rotated file                                        |
| Recent app catalog | 200 entries, 14 days                                           |

## Cross-platform boundary

`ComputerUse` is a service interface over JSON operations. The macOS helper is
one implementation. A future Windows implementation can speak the same
operations from a UIAutomation helper, and the MCP toolkit/contracts stay
unchanged. Platform detection returns a typed `unsupported_platform` or
`helper_unavailable` failure rather than pretending to support a host.

## Build and packaging

- `native/computer-use/build.sh` builds the Swift helper and the AppKit fixture.
- `T3_COMPUTER_USE_HELPER` selects an explicit helper path. Otherwise the bridge
  checks the repository release/debug build paths.
- The desktop packaging path still needs an owner decision for placing the
  helper in `Contents/Resources/computer-use/`; see [risks.md](risks.md).
