# Praxis

Praxis is an agent workspace: a local-first control plane for coding agents with a persistent
memory system, a workforce of configurable agents, and workflow automation. It is built on a fork
of [T3 Code](https://github.com/pingdotgg/t3code).

> **Unofficial fork.** Praxis is not affiliated with, endorsed by, or supported by T3 Tools, Inc.
> "T3 Code", its wordmark, logos and app icons are trademarks of T3 Tools, Inc. The upstream source
> is MIT-licensed; this fork keeps that license and its copyright notices. See
> [TRADEMARK.md](./TRADEMARK.md) and [LICENSE](./LICENSE).

## Architecture

The product is named **Praxis**; its internal pillars are:

- **Techne** - the UI: web, desktop and mobile clients.
- **Logos** - memory, knowledge, the "second brain", and self-learning.
- **Argos** - workforce and orchestration: agent identity and personalities, bots creating bots,
  delegation, and workflow automation.

Shared infrastructure - provider adapters, Git and worktrees, terminals, checkpoints,
authentication and transport - sits outside the pillars. The architecture and repository map live
in [docs/praxis/architecture.md](./docs/praxis/architecture.md); the upstream sync strategy is in
[docs/praxis/upstream-sync.md](./docs/praxis/upstream-sync.md).

## Development

Requirements and the first-checkout runbook: [docs/operations/00_development.md](./docs/operations/00_development.md).
Repository conventions for contributors (human or agent): [AGENTS.md](./AGENTS.md).

```sh
vp i                  # install workspace dependencies
vp run dev            # run the dev server and web app
vp run check:changed  # format, lint, types and tests for changed packages
```

## License

MIT. Upstream T3 Code copyright and license notices are preserved. Praxis branding and
modifications are separate from T3 Tools, Inc.
