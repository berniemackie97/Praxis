# Praxis

**An open source workspace for coding agents, with bots you can give a job and call into any thread.**

Praxis runs Claude Code, Codex, Cursor, OpenCode and other coding agents on your own machine and
gives them one app for threads, diffs, terminals and pull requests. You sign in with the
subscriptions or API keys you already have. Praxis adds bots, memory that you approve, and workflows
that continue after a restart.

[Download](https://github.com/berniemackie97/Praxis/releases/latest) ·
[Install](#install) ·
[User guide](docs/user/README.md) ·
[Report a problem](https://github.com/berniemackie97/Praxis/issues)

![A Praxis thread where a coding agent added a helper function. The @ menu offers three bots, Fern, Luma and Pico, above the project's files.](docs/praxis/images/bots-in-a-thread.png)

Praxis is an unofficial fork based on the [T3 Code](https://github.com/pingdotgg/t3code) source code.
It is in beta. T3 Tools, Inc. does not make, endorse or support it.

## What Praxis adds

### Bots with a role

A bot is a saved agent with a name, a role and an ongoing responsibility, such as "Finds edge cases
and suggests a test that would catch each one." Pick one of 12 characters, choose which projects the
bot works in, and give it its own model if you want one.

- **Message a bot directly.** Each bot has a chat in each project, and your other threads keep
  running while you talk to it.
- **Call a bot into a thread.** Type `@` and its name. The bot reads the thread, does its part and
  answers there.
- **Ask for a review.** After an agent changes files, choose **Review changes** and pick a bot. Turn
  on **Second opinion** to get separate answers from two.
- **Set limits.** A profile caps the bot's permission mode, the tools and skills it may use, and how
  many helpers it may create. The server refuses tool calls outside those limits.

![The Create bot dialog with the Luma character selected, a Design role, a responsibility, a project and a model.](docs/praxis/images/create-a-bot.png)

Bots are optional. One switch hides them all and keeps their conversations. See
[Bots and agent profiles](docs/user/bots.md).

### Talk out loud on macOS

Say "Hey Praxis" and talk, interrupt him, and say "bye" when you are done. Your words are recognized
on your Mac, he answers only your voice, and local voices cost nothing. Talking uses the subscription
you already have. Real work goes to the chat and runs there. Every bot can have its own voice. See
[Voice mode](docs/user/voice-mode.md).

### Memory you approve

When a turn finishes, Praxis can propose something worth remembering. The proposal waits in
**Settings → Memory**, and no agent can recall it until you accept it. Memories are stored in the
local database and belong to you, one project or one bot.

### Workflows that survive a restart

A workflow is a TypeScript file that chains agents, code steps, schedules, webhooks and human
approvals. Praxis saves each completed step, so a run continues where it stopped after the server
restarts. You can cap a workflow by agent steps or tokens. At the cap, it stops and asks you. Turn it
on in **Settings → Labs**. See [Workflows](docs/user/workflows.md).

### Computer use on macOS

An agent can read and operate another Mac app through its accessibility tree and screenshots. It is
off by default and works only in local threads with full access. Password managers, Keychain Access
and System Settings are blocked. Turn it on in **Settings → Labs**. See
[Computer use](docs/user/tools.md#computer-use-on-macos).

## What Praxis gets from T3 Code

Praxis merges new T3 Code releases and keeps these features:

![A Praxis thread beside its diff pane, which shows a new test file and four added lines in src/math.ts.](docs/praxis/images/review-changes.png)

- **Parallel threads.** Give each task its own thread, and its own Git worktree when agents should
  not share a checkout. You can also start a thread without a project.
- **Diffs and checkpoints.** See what each turn changed, comment on a line, or rewind.
- **Pull requests and issues.** Work with GitHub, GitLab, Forgejo, Bitbucket, Azure DevOps, Linear
  and Jira.
- **Terminal, browser and devices.** Open a shell, preview a site or drive an iOS Simulator or
  Android emulator next to the conversation. Agents can use the browser and devices too.
- **Permission modes.** Choose for each thread whether an agent asks first, edits files freely or
  runs with full access.
- **MCP servers and skills.** Add a server once and share it with the agents that support it.
- **Scheduled tasks.** Run a prompt on a timer or from a webhook.
- **Voice input.** Dictate a message, with transcription on your own machine if you want it.
- **Remote access.** Pair a browser or phone with your computer over your local network or Tailscale.
- **11 languages**, plus themes and custom keybindings.

## Supported coding agents

| Agent                    | Setup guide                                       |
| ------------------------ | ------------------------------------------------- |
| Claude Code              | [Claude](docs/user/providers-claude.md)           |
| Codex                    | [Codex](docs/user/providers-codex.md)             |
| Cursor                   | [Cursor](docs/user/cursor.md)                     |
| OpenCode                 | [OpenCode](docs/user/providers-opencode.md)       |
| Grok Build               | [Grok](docs/user/providers-grok.md)               |
| Google Antigravity       | [Antigravity](docs/user/providers-antigravity.md) |
| Kiro                     | [Kiro](docs/user/providers-kiro.md)               |
| Pi                       | [Pi](docs/user/providers-pi.md)                   |
| Muse Code                | [Muse Code](docs/user/providers-muse.md)          |
| fx                       | [fx](docs/user/providers-fx.md)                   |
| GitHub Copilot           | [GitHub Copilot](docs/user/providers-copilot.md)  |
| Any ACP-compatible agent | [ACP](docs/user/providers-acp.md)                 |

You can switch agents partway through a thread, or let one agent delegate a task to another.

## Install

You need at least one supported agent. You can install Praxis first and set up an agent from
**Settings → Providers**.

### macOS

Praxis is built for Apple silicon.

1. Download `Praxis-<version>-arm64.dmg` from the
   [latest release](https://github.com/berniemackie97/Praxis/releases/latest).
2. Drag **Praxis (Beta)** into Applications.
3. Open it.

macOS may block the first launch, because the app is signed with a self-signed certificate and not an
Apple Developer ID. If it does, run this once:

```sh
xattr -dr com.apple.quarantine "/Applications/Praxis (Beta).app"
```

Praxis checks this repository for updates and can install them itself.

### Android

Download `Praxis-<version>-arm64.apk` from the
[latest release](https://github.com/berniemackie97/Praxis/releases/latest), open it on your phone and
allow the install. Then pair it with your computer from **Settings → Sharing & access** in the desktop
app.

The APK uses the same package name as the T3 Code app from Google Play, so uninstall that one first.

### Other systems

There are no Windows, Linux, Intel Mac or iOS downloads yet. You can run the server and web app from
source.

## Run from source

Install [Vite+](https://viteplus.dev/guide/), then run:

```sh
git clone https://github.com/berniemackie97/Praxis.git
cd Praxis
vp i          # install dependencies
vp run dev    # start the server and web app
```

The terminal prints a link that signs your browser in. See the
[development guide](docs/operations/00_development.md) for first-run setup.

## Privacy

- Praxis runs on your machine and keeps its data in `~/.praxis`.
- Your prompts and code go from your machine to the agent provider you chose.
- Usage analytics are off, because the published builds have no address to send them to.
- Praxis and T3 Code can run side by side. Praxis does not read or change T3 Code's data. To bring
  your settings over, follow [Moving from T3 Code](docs/praxis/migration-from-t3-code.md).

[Legal and privacy](docs/praxis/legal.md) has the details.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [contributor guide](AGENTS.md) first. Before you
push, run `vp run check:changed`, which formats, lints, type-checks and tests the packages you
changed.

- [Architecture](docs/praxis/architecture.md) explains how the clients, memory and bots are split.
- [Internals](docs/internals/) covers providers, authentication and transport.
- [Releasing](docs/praxis/releasing.md) lists the build, signing and publishing steps.
- [Upstream sync](docs/praxis/upstream-sync.md) describes how T3 Code releases are merged.

## License and attribution

Praxis is available under the [MIT License](LICENSE), which keeps the upstream copyright notice.

Praxis is an **unofficial fork** of T3 Code. T3 Tools, Inc. does not sponsor, endorse or support
Praxis and is not affiliated with it. The T3 Code name, wordmark, logos and app icons are
[trademarks of T3 Tools, Inc.](TRADEMARK.md)

The screenshots show a demo project with a scripted agent.
