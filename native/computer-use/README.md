# Computer Use helper

A Swift Package for macOS accessibility, screenshots and synthetic input. It is
driven by the T3 Code MCP toolkit over newline-delimited JSON on stdio.

```sh
./build.sh                 # helper + AppKit conformance fixture
swift test                 # parser and text-selection unit tests
node conformance.ts --write  # real macOS scenarios; macOS only
```

`T3_COMPUTER_USE_HELPER` overrides the helper path for the T3 server. The helper
needs Accessibility and Screen Recording permission from the process that hosts
T3 Code. It never reads a target's source and has no dependency on another
vendor's binary.

Protocol: one `{id,op,params}` object per stdin line, one `{id,ok,result}` or
`{id,ok:false,error}` object per stdout line. Logs go to stderr. Operations are
`ping`, `list_apps`, `get_app_state`, `click`, `perform_secondary_action`,
`set_value`, `select_text`, `scroll`, `drag`, `press_key`, `type_text` and
`shutdown`. An optional `threadId` parameter scopes app sessions to one agent
thread. Snapshots batch AX attribute reads, prefer visible children above the
child cap, and stop at the node/depth/byte caps or an 8-second deadline. A
locked Mac returns `screen_locked` before any AX or input work.
