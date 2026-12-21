# Praxis

Praxis is a local-first workspace for coding agents, built on [T3 Code](https://github.com/pingdotgg/t3code).
Give a bot a recurring job, such as reviewing diffs, and bring it into a project thread with `@`.

![Praxis shows Reviewer and Scout in the sidebar and in a thread’s mention menu.](docs/praxis/images/hero.png)

## Working with bots

- Create a bot from the sidebar and give it a name and instructions.
- Type `@` in a thread to choose a bot alongside files from the project.
- Open **Settings → Agent profiles** to edit a bot’s role, set its permissions, or archive it.

![Agent profiles for Reviewer, which flags risks in diffs, and Scout, which researches docs and APIs.](docs/praxis/images/agent-profiles.png)

## Run locally

With [Vite+](https://viteplus.dev/guide/) installed, run these commands from the repository root.

```sh
vp i
vp run dev
```

This starts the server and web app. See the [development guide](docs/operations/00_development.md)
for first-run setup and the [contributor guide](AGENTS.md) for repository conventions.

## Architecture and docs

The [architecture plan](docs/praxis/architecture.md) divides Praxis into three pillars.
**Techne** covers the clients and interactive sessions, **Logos** covers memory and knowledge,
and **Argos** covers agent profiles, delegation, and workflows.

Browse [Praxis design and planning docs](docs/praxis/) or read the
[internals guides](docs/internals/) for provider integration, authentication, and transport.

## Attribution and license

Praxis is an **unofficial fork** of T3 Code. T3 Tools, Inc. does not sponsor, endorse, or support
Praxis and is not affiliated with it. The T3 Code name, wordmark, logos, and app icons are
[trademarks of T3 Tools, Inc.](TRADEMARK.md)

The source retains the upstream [MIT license](LICENSE) and copyright notice.
