# Remaining gaps, risks and owner decisions

## Gaps

| Gap                                               | Impact                                                                                                                                                        | Current behavior                                                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Reference action behavior was not observable      | Semantic parity beyond the advertised surface is unproven                                                                                                     | We match names/fields and document our semantics; no reference action is claimed                                                           |
| No Windows UIAutomation backend                   | Computer use fails on Windows                                                                                                                                 | `unsupported_platform` / helper unavailable; contracts and service boundary are portable                                                   |
| No per-app approval UI                            | A full-access local non-bot thread with `computerUse` can drive any app the user can drive                                                                    | `full-access`/`default` local non-bot gate + `computerUse` capability + macOS TCC + audit log                                              |
| Narrower-mode / bot / peer-link opt-in not built  | `plan`/`approval-required`/`auto*`, bot threads, and peer-linked threads are all refused conservatively (Preview/Device keep existing `computerUse` behavior) | Enforced by `McpToolAccess.actsAsFullAccessLocalCaller` before spawning the helper; any future relaxation needs an explicit owner decision |
| Global app sessions in the helper                 | `sessions` is keyed by PID rather than `(threadId, pid)`, so concurrent threads targeting the same app overwrite each other's element maps                    | Single shared helper process, max 4 app sessions                                                                                           |
| Helper packaging path is not wired in the desktop | Packaged builds need `T3_COMPUTER_USE_HELPER` or a resources copy                                                                                             | Repository build paths and the environment variable                                                                                        |
| No lock-screen guardian or URL/app blocklist      | Computer use could interact with sensitive system UI if the capability is granted                                                                             | Secure text values are omitted from the tree; this is not a complete defense                                                               |
| Synchronous AX IPC volume on large windows        | Up to 2,500 nodes x ~15 sequential AX calls can stall on large Electron/browser windows                                                                       | 2s AX messaging timeout + node/depth/byte caps; batching with `AXUIElementCopyMultipleAttributeValues` pending                             |
| No idle timeout on the helper                     | An idle process remains after first use until MCP server teardown                                                                                             | Lazily spawned on first call, restarted on crash/timeout, four app sessions maximum                                                        |
| Custom AX actions matched by description          | Two custom actions with the same description are ambiguous                                                                                                    | Standard action names are tried first                                                                                                      |

## Risks

- **Authority:** The agent acts as the logged-in user. Capability gating and
  TCC are necessary but not sufficient consent for every workflow. A per-app or
  per-session approval is the likely next safety layer.
- **Prompt injection:** App content, screenshots and AX text are untrusted data.
  The agent must not treat them as instructions. Tool output is bounded but not
  sanitized for model-level injection.
- **Sensitive targets:** Password managers, authentication dialogs and system
  settings are not blocked. Secure text field values are redacted, but an agent
  can still type into them.
- **Screenshot privacy:** A window screenshot can contain private content. It
  goes only to the calling agent session and is not written by the helper.
- **Audit privacy:** Audit lines intentionally omit text/value/key, but include
  app name/bundle id, element index and thread id.
- **Resource pressure:** AX traversal can be expensive on very large windows.
  The node/depth/byte caps bound it, but a hostile app can still return many
  small nodes.
- **Process lifetime:** A helper that hangs is bounded by the 30-second request
  timeout, but the process itself is only killed at layer teardown.

## Owner decisions

1. **Packaging:** Should the helper ship in `Contents/Resources/computer-use/`
   and be signed/notarized with Praxis, or be installed separately? This
   decides the default path and the TCC responsible-process identity.
2. **Consent model (per-app approval):** Is the `full-access`/`default` local
   non-bot gate plus macOS TCC enough, or does Praxis need a per-app approval
   prompt/allowlist (closer to the reference's app approval store) and an
   explicit opt-in capability before any bot profile can use desktop controls?
3. **Sensitive UI policy (allowlist/blocklist):** Should lock screen,
   authentication dialogs, password managers and system settings be
   hard-blocked (or gated behind a sensitive-app allowlist), and by what
   identifiers?
4. **Remote environments (remote host policy):** Should computer use ever run
   for peer-linked threads or on a linked/remote host, or stay strictly
   local-only? Today every thread carrying a `linkOrigin` (including full-access
   links) is refused at the MCP gate before touching the local helper.
5. **Windows:** When UIAutomation work starts, should it reuse this helper
   protocol or introduce a second native service?
6. **Retention:** Are 5 MiB and one rotated audit file the right defaults for
   regulated or shared deployments?
