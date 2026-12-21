# Moving from T3 Code to Praxis

Praxis is an independent desktop application now: it has its own macOS bundle
identifier (`dev.praxis.app`), URL scheme (`praxis://`), Electron profile
(`praxis`) and home (`~/.praxis`). T3 Code and Praxis can run at the same time.

## What does not carry over

Credentials and state do **not** move automatically:

- T3 Connect / Clerk sign-in
- Provider sign-ins (Claude, Codex, Grok, …) stored in T3's home or Keychain
- Threads, projects and settings in T3's `statev2.sqlite`
- Saved environments, window layout and browser session

That is deliberate. T3's home is never a second authority for a running
Praxis: Praxis never reads or writes `~/.t3/userdata` by default.

## Before you start

1. Quit T3 Code (not required, but it keeps the old home still while you copy).
2. Optional: back up T3's home, read-only:
   `mkdir -p ~/t3-backup && cp -a ~/.t3/. ~/t3-backup/`
3. Install Praxis (`Praxis (Beta).app`) and launch it. It creates `~/.praxis`.

## Importing settings by hand (explicit, one-time)

Only copy what you need, and always **into** Praxis's home. Never point Praxis
at T3's home, and never copy back.

```sh
# Read-only on the source: copy a few settings documents into a staging area.
mkdir -p ~/praxis-import
cp ~/.t3/userdata/settings.json ~/praxis-import/ 2>/dev/null || true
cp ~/.t3/userdata/keybindings.json ~/praxis-import/ 2>/dev/null || true

# Quit Praxis, review the files, then merge them by hand into:
#   ~/.praxis/userdata/settings.json
#   ~/.praxis/userdata/keybindings.json
```

Do **not** copy `statev2.sqlite`, `server-owner.sqlite`, `server-runtime.json`,
`secrets/` or `clerk/`: a database from another home can be migrated past this
build, and the ownership records would claim a home that another server owns.
Sign in to Praxis again instead; your provider CLIs keep their own sign-ins.

## Environment overrides

| Variable                       | Meaning                                                              |
| ------------------------------ | -------------------------------------------------------------------- |
| `T3CODE_HOME`                  | Praxis home (default `~/.praxis`). Internal name kept from upstream. |
| `T3CODE_PORT`                  | Server port (default starts at 4773).                                |
| `T3CODE_DESKTOP_USER_DATA_DIR` | Electron profile, development only.                                  |

Never set `T3CODE_HOME` to `~/.t3` (or a directory inside it) for Praxis.

## Going back

T3 Code is untouched: its home and profile are exactly where they were. Quit
Praxis and open T3 Code as usual. Remove `~/.praxis` only if you are sure you
do not need the imported settings.

## The old Praxis (Beta) build

Earlier Praxis builds shared T3's bundle id and profile (`t3code-v2`). The new
build does not read that profile; it stays where it is for T3 Code. Sign in
again in the new Praxis, then delete the old profile only if T3 Code does not
need it.
