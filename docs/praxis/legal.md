# Legal and privacy

## Unofficial fork

Praxis is an unofficial fork based on the [T3 Code source code](https://github.com/pingdotgg/t3code).
It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code", "T3 Connect",
the T3 wordmark, logos and app icons belong to T3 Tools, Inc. See [TRADEMARK.md](../../TRADEMARK.md).

## License

The source code is available under the [MIT License](../../LICENSE), without warranty of any kind.
Third-party notices are in the app under **Settings > About > Open source licenses**.

## Your data

Praxis runs on your machine. Threads, settings and credentials stay there unless you connect a
service that needs them.

- **Coding agents.** Prompts, files and tool results go to the agent providers you sign in to, under
  their terms.
- **Product analytics.** Off. The server sends usage events only when whoever builds or runs it sets
  `T3CODE_TELEMETRY_HOST`. Until then Settings shows telemetry as Off. `T3CODE_TELEMETRY_ENABLED=false`
  or `DO_NOT_TRACK=1` turns it off even with a host.
- **Relay and hosted sign-in.** Off until whoever builds or runs Praxis configures their own relay.
- **GitHub.** The app reads release and model lists from the Praxis repository on GitHub.

Report problems in the [issue tracker](https://github.com/berniemackie97/Praxis/issues).
