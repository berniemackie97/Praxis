# Remaining gaps, risks and owner decisions

## Gaps

| Gap                                                                 | Impact                                                                                                                                                        | Current behavior                                                                                                                                                                                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reference action behavior was not observable                        | Semantic parity beyond the advertised surface is unproven                                                                                                     | We match names/fields and document our semantics; no reference action is claimed                                                                                                                                                       |
| No Windows UIAutomation backend                                     | Computer use fails on Windows                                                                                                                                 | `unsupported_platform` / helper unavailable; contracts and service boundary are portable                                                                                                                                               |
| No per-app approval UI                                              | A full-access local non-bot thread with `computerUse` can drive any app the user can drive; the reference keeps session and persistent per-app approvals      | `full-access`/`default` local non-bot gate + `computerUse` capability + Labs opt-in + macOS TCC + audit log                                                                                                                            |
| Narrower-mode / bot / peer-link opt-in not built                    | `plan`/`approval-required`/`auto*`, bot threads, and peer-linked threads are all refused conservatively (Preview/Device keep existing `computerUse` behavior) | Enforced by `McpToolAccess.actsAsFullAccessLocalCaller` before spawning the helper; any future relaxation needs an explicit owner decision                                                                                             |
| No AX tree diffing or settling                                      | Each `get_app_state` returns the whole tree and actions do not wait for the UI to settle, while the reference diffs revisions and waits on AX notifications   | Full snapshots, bounded by nodes/depth/bytes/time; element paths are snapshot-scoped                                                                                                                                                   |
| Helper packaging path is not wired in the desktop                   | Packaged builds need `T3_COMPUTER_USE_HELPER` or a resources copy                                                                                             | Repository build paths and the environment variable                                                                                                                                                                                    |
| No URL blocklist; sensitive-app guardian is a static bundle-id list | Computer use could interact with sensitive system UI or password managers not on the list when unlocked and granted                                           | Credential stores, `SecurityAgent` and System Settings are hard-blocked at app resolution (no approval can lift it); locked or off-console sessions fail closed with `screen_locked`, and secure text values are omitted from the tree |
| No idle timeout on the helper                                       | An idle process remains after first use until MCP server teardown; the reference has an idle-timeout path                                                     | Lazily spawned on first call, restarted on crash/timeout, four app sessions maximum                                                                                                                                                    |
| Screenshot resolution is not normalized                             | The reference has a point-resolution normalization option and a max pixel dimension; ours sends native-pixel PNGs                                             | 8 MiB PNG cap; coordinate mapping uses the captured size against the window frame                                                                                                                                                      |
| Custom AX actions matched by description                            | Two custom actions with the same description are ambiguous                                                                                                    | Standard action names are tried first                                                                                                                                                                                                  |

## Risks

- **Authority:** The agent acts as the logged-in user. Capability gating and
  TCC are necessary but not sufficient consent for every workflow. A per-app or
  per-session approval is the likely next safety layer.
- **Prompt injection:** App content, screenshots and AX text are untrusted data.
  The agent must not treat them as instructions. Tool output is bounded but not
  sanitized for model-level injection.
- **Sensitive targets:** Password managers, authentication dialogs and system
  settings are hard-blocked by bundle identifier at app resolution, but the list
  is static. Secure text field values are redacted, yet a sensitive app missing
  from the list can still be typed into.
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
   non-bot gate plus the Labs opt-in and macOS TCC enough, or does Praxis need
   a per-app approval prompt/allowlist (closer to the reference's app approval
   store) and an explicit opt-in capability before any bot profile can use
   desktop controls? The static evidence now confirms the reference stores
   session and persistent approvals by bundle identifier and asks through MCP
   elicitation, so this is a product decision rather than an unknown.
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
