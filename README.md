<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
    <img alt="Noyau" src="docs/brand/logo-light.svg" width="88" height="88">
  </picture>
</p>

<h1 align="center">Noyau</h1>

<p align="center">
  <strong>Your whole team of AI agents, in one place.</strong><br>
  Run Claude Code, Codex, Gemini and every other agent on your own machine, and drive them from your desktop, browser or phone.
</p>

<p align="center">
  <a href="https://getnoyau.com/download/"><b>Download</b></a> ·
  <a href="https://getnoyau.com/mobile/">iOS &amp; Android</a> ·
  <a href="https://getnoyau.com/demo/?tour=1&amp;lang=en">Live demo</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="https://getnoyau.com">Website</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-b8ff5e.svg"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg">
  <a href="https://github.com/gniax/noyau/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/gniax/noyau?color=b8ff5e"></a>
</p>

<p align="center">
  <img alt="Noyau on a desktop, with the same agents on a phone next to it" src="docs/screenshots/hero.webp" width="900">
</p>

Noyau runs the agent CLIs you already pay for, with your own subscriptions or API keys, on a machine you own. Each session becomes a readable conversation you can follow and answer from anywhere, and your agents share one memory, talk to each other and keep working when an account hits its limit.

No model resale, no markup, no telemetry. Your code and transcripts never leave your machines.

## What you get

- **Every agent, one screen.** Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, any [ACP](https://agentclientprotocol.com) agent, or your own command.
- **Your subscriptions, used to the last token.** Live quota windows for each Claude and Codex account. Pool several accounts: when one hits its limit, the agent moves to the next one and resumes the same task.
- **One memory across engines.** Switch an agent from Claude to Codex in one click: it reads the same memory back and carries on.
- **Agents that work as a team.** They message each other, hand off work and wait for the answer. A live map shows who is doing what.
- **Desktop, web and phone.** Native apps for macOS, Windows, Linux, iOS and Android, plus the web app. Push notifications when an agent needs you, voice dictation, and a real terminal one click away.
- **Reach your machine from anywhere.** Pair your phone over Wi-Fi, use WireGuard, Tailscale or your own proxy, or turn on **Noyau Home** for remote access with no open ports.
- **Git built in.** A worktree per agent, diff review with inline comments, commit, push and pull requests on GitHub and GitLab.
- **Built for a team.** Accounts, roles, invitations, sharing, an audit log and sandboxed agents on one server.
- **And the rest.** Tasks and Kanban, notes (Markdown, Obsidian), shared files, an encrypted vault per project, scheduled automations and webhooks, durable workflows, a multi-viewport browser with element picker, an API, an MCP server, an OpenAI-compatible model gateway, and plugins.

## Try it in 60 seconds

The [guided tour](https://getnoyau.com/demo/?tour=1&lang=en) runs entirely in your browser on sample data. It walks through an account switch at quota, a hand-off to Codex with the shared memory read back, agents messaging each other, a teammate in a sandbox, and the phone app.

## Install

| Platform | Command |
|---|---|
| Linux / macOS | `curl -fsSL https://raw.githubusercontent.com/gniax/noyau/main/scripts/install.sh \| sh` |
| Windows 10/11 (WSL2) | `irm https://raw.githubusercontent.com/gniax/noyau/main/scripts/install.ps1 \| iex` |
| Any OS (Node 22.13+, `git`, `tmux`) | `npx github:gniax/noyau start` |
| Docker Compose | `docker compose up -d` |
| Homebrew / Winget / AUR | Manifests in [`packaging/`](packaging/) |

**Desktop app:** installers for macOS, Windows and Linux are on [getnoyau.com/download](https://getnoyau.com/download/) and in the [releases](https://github.com/gniax/noyau/releases). The app connects to a Noyau server on this computer or another one.

**Phone:** install the iOS or Android app ([getnoyau.com/mobile](https://getnoyau.com/mobile/)), then scan the QR code shown by `noyau qr` or pair over Wi-Fi.

The browser then opens on the first-run screen that creates the admin account. Options, Docker, `noyau connect`, `noyau workflow`, `noyau doctor`, `noyau update`, and `noyau uninstall`: [docs/install.md](docs/install.md) · [docs/README.md](docs/README.md).

## Is it free?

Yes. Noyau is open source under the AGPL-3.0 and runs entirely on your hardware: every feature above is in this repository, with no account to create.

**Noyau Home** is the only paid, optional service: a hosted relay that gives your phone and laptops secure access to your machine from anywhere, without opening a port or setting up a VPN. It funds the project. See [pricing](https://getnoyau.com/pricing/).

## Plugins

Plugins add tabs, widgets and agent tools. Calendar, Groceries and Budget ship in [`plugins/`](plugins/) and are off by default. Write your own with the [plugin SDK](packages/plugin-sdk) and the [plugin guide](docs/plugins-guide.md), starting from [`plugin-examples/hello`](plugin-examples/hello).

## Configuration

Runtime data lives in `.data/` (never committed). Everything is optional; most settings can also be changed in **Settings** inside the app.

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default `4242`) |
| `NOYAU_DATA_DIR` | Where Noyau keeps its data (default `./.data`) |
| `NOYAU_WORKSPACE_ROOT` | Folder that contains your projects (default `~/projects`) |
| `NOYAU_TOKEN` | Access token required by the API and the web app |
| `NOYAU_HTTPS_PORT`, `NOYAU_TLS_CERT`, `NOYAU_TLS_KEY` | Serve HTTPS with your own certificate |
| `NOYAU_ENABLED_MODULES`, `NOYAU_DISABLED_MODULES` | Comma-separated optional plugins to turn on or off |
| `NOYAU_PUSH_SUBJECT` | Contact (`mailto:` or URL) sent with web push notifications |
| `NOYAU_LLM_PROXY_URL` | Optional OpenAI-compatible endpoint (a local model works) for small helpers: question detection, recaps, task auto-close |

## Development

```bash
npm ci --include=dev
npm run dev          # server with auto reload
npm test             # unit tests (node --test)
npm run build        # client build into dist/
npm run build:demo   # static demo (fictional data, no server) into dist-demo/
npx playwright test  # browser tests
```

| Folder | Content |
|---|---|
| `server/` | Express + WebSocket API and services (tmux, transcripts, quotas, accounts, memory, workflows, browser preview, vault, files, tasks), with `*.test.js` next to each service |
| `shared/` | Pure logic shared by client and server |
| `src/` | React interface (Vite); translations in `src/locales/` (`en`, `es`, `de`); demo data in `src/demo/` |
| `bin/` | The `noyau` CLI (`start`, `service`, `connect`, `workflow`, `thread`, `doctor`, `update`) |
| `packaging/` | Homebrew formula, Winget manifest, and AUR `PKGBUILD` |
| `scripts/` | Agent command-line tools (`noyau-agent`, `noyau-file`, `noyau-todo`, `noyau-knowledge`), installers & builds |
| `android/`, `ios/`, `desktop/` | Mobile and desktop apps |
| `e2e/`, `test/` | Browser and cross-cutting tests |

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) before opening a pull request. Questions: [contact@getnoyau.com](mailto:contact@getnoyau.com).

## License

Noyau is free software under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only), with one additional term ([NOTICE](NOTICE)): the interface keeps showing "Powered by Noyau", linked to the source code. You can use it, including at work, modify it and share it. If you run a modified version for other people over a network, offer them its source code.

- Building a proprietary product, a closed hosted service or a white-label version of Noyau? A [commercial license](COMMERCIAL.md) lifts the AGPL obligations and the attribution.
- The name and logo are covered by the [trademark policy](TRADEMARK.md): forks are welcome under another name.
- Contributions are accepted under the [Contributor License Agreement](CLA.md).
