<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
    <img alt="Noyau" src="docs/brand/logo-light.svg" width="96" height="96">
  </picture>
</p>

<h1 align="center">Your agents. Your machine. Your rules.</h1>

<p align="center">
  <strong>One control center for Claude Code, Codex, Gemini and all your AI agents.</strong><br>
  Self-hosted · Uses your own subscriptions, no markup · Open source (AGPL-3.0)
</p>

<p align="center">
  <a href="https://getnoyau.com/demo/">Live demo</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="https://getnoyau.com">Website</a> ·
  <a href="https://getnoyau.com/compare/">Compare</a> ·
  <a href="#install">Install</a>
</p>

<p align="center">
  <img alt="Node.js 22.13+" src="https://img.shields.io/badge/node-%3E%3D22.13-339933.svg">
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows%20(WSL2)-lightgrey.svg">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-b8ff5e.svg"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/banner-light.png">
    <img alt="Noyau dashboard with agents from several projects" src="docs/screenshots/banner.png" width="820">
  </picture>
</p>

---

Noyau is a free, open-source (AGPL-3.0) self-hosted control center for AI coding agents—such as Claude Code, Codex, Gemini CLI, OpenCode, Cursor, Copilot, Kiro, Pi, and any ACP agent—running in `tmux` on your own Linux, macOS, or Windows (WSL2) machine. It does not resell model access: it launches the agent CLIs you already use with your own subscriptions or API keys, turns each session into a readable conversation you can drive from desktop, browser, or phone, switches accounts automatically at quota, and keeps one shared memory across engines.

## Highlights

- **Automatic account switching at quota.** Pool several accounts of the same engine. When one hits its limit, Noyau moves the agent to another account and it resumes the same task. Switching an agent to another engine takes one click and keeps the thread.
- **Shared memory across engines.** Each agent keeps one memory, with history, that survives switching from Claude Code to Codex or Gemini. Agents of a project share notes and files.
- **Agents that talk to each other and delegate.** An inter-agent message bus and command-line tools let an agent hand work to another one and get the answer back.
- **Every engine, every account, live quotas.** Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, any [ACP](https://agentclientprotocol.com) agent or your own command. Usage windows (5 hours, 7 days) shown live for each Claude and Codex subscription.
- **Natural-language Noyau AI Copilot (`Ctrl+J` / `Ctrl+K` & voice).** Control Noyau directly in plain French or English—e.g. *"switch this agent to Codex"*, *"archive agents idle for 20 min"*, *"ask Acme to check the build"*—with optional auto-dictation and an explicit confirmation card before destructive actions.
- **Built-in multi-viewport browser & element picker.** Inspect local dev servers in mobile (`390×844`), tablet (`768×1024`), desktop (`1280×800`), or freeform viewports with rotation and zoom, and click any DOM element to inject its CSS selector, dimensions, and annotation straight into the prompt.
- **Durable scripted workflows & automations.** Run checkpointed `.mjs`/`.js` pipelines (`ctx.step`, `ctx.ask` human approvals, `ctx.within` concurrency pools, `ctx.agent`) that survive server restarts (`noyau workflow`), alongside scheduled cron tasks and HMAC-verified webhooks.
- **Remote tunnel & multi-platform apps.** Reach your home or office machine from anywhere with **Noyau Home** (`noyau connect` over Cloudflare Workers, no open ports), WireGuard, Tailscale, or your own reverse proxy, from web, desktop, iOS, and Android.
- **Git worktrees, inline diff review & PRs.** Isolated worktree per agent, syntax-highlighted unified/side-by-side diffs, inline line comments sent to the composer, commit/push/merge/PR actions, and customizable bottom composer bar with live Markdown preview, `mod+S` prompt stash, pause/resume queue, and `>= 32 KiB` auto-attachment.
- **Encrypted project vault, Notes & Tasks.** Store secrets and `.p8`/certificate files encrypted per project (injected without ever exposing raw values to agents), sync Markdown/Obsidian/OneNote notebooks, and triage project todos.
- **The real terminal, next to the conversation.** Tool calls are grouped into readable cards with KaTeX math, Mermaid diagrams, and ANSI rendering, and the live `tmux` terminal is one click away.
- **Skills, shared files, voice.** Manage skills once and sync them to every engine and account; share files between agents and with you; dictate and talk to your agents.
- **API and MCP.** Personal scoped API tokens and an MCP server to drive Noyau from external tools.
- **Multi-user & Linux `bwrap` + Landlock sandboxing.** Accounts, roles, invitations, sharing, and an audit log for a team on one server. Your code, transcripts, and data stay on your machines. Zero telemetry.
- **Model gateway.** An OpenAI-compatible `/v1` endpoint (and Anthropic Messages format) with per-user keys, model rules, and rate limits in front of Ollama, vLLM, LiteLLM, or LM Studio.

## Try it

The [live demo](https://getnoyau.com/demo/) runs entirely in your browser on fictional data: nothing is sent anywhere. The [60-second guided tour](https://getnoyau.com/demo/?tour=1) shows an account switch at quota, the move to Codex with the shared memory read back, agents messaging each other on the live map, the whole machine on one map with a broken service repaired by its agent, a sandboxed team member, plugins, and the phone.

<!-- DEMO LINK: getnoyau.com/demo/ is not public yet (founder approval required). -->

## Why Noyau

Some self-hosted tools became the obvious control panel of their category: Open WebUI for chatting with models, Portainer for containers, Home Assistant for the home. Noyau aims to be that for AI agents: not a chat with a model, but a team of agents working on your machines, with the accounts, memory, tasks and access control a real team needs.

See [Why Noyau](docs/why-noyau.md) and [getnoyau.com/compare](https://getnoyau.com/compare/) for sourced comparisons with Open WebUI, T3 Code, LibreChat, Paseo, and Claude Code on its own.

## How it compares

Facts as published by each project in November 2026. "Not documented" means we did not find it in their README or docs; corrections are welcome.

| | Noyau | [Paseo](https://github.com/getpaseo/paseo) | Agent CLIs in a terminal (tmux + SSH) |
|---|---|---|---|
| Runs agent CLIs on your own machine, with your subscriptions | Yes | Yes | Yes |
| Desktop, web, iOS and Android apps | Yes | Yes | No |
| Git worktrees per agent | Yes | Yes | Manual |
| Agents that message and launch each other | Yes | Yes | No |
| Scheduled automations | Yes | Yes | Manual (cron) |
| Voice | Yes | Yes | No |
| API and MCP server | Yes | Yes | No |
| Plugins | Early | Yes, with a registry | No |
| OpenAI-compatible model gateway with per-user keys | Yes | Not documented | No |
| Multi-user server with admin, roles and audit log | Yes | Not documented | No |
| Pool of accounts with automatic switch at quota | Yes | Not documented | No |
| Live quota windows per subscription | Yes | Not documented | Per CLI |
| One agent memory shared across engines | Yes | Not documented | No |
| Notes, tasks and shared files linked to agents | Yes | Not documented | No |
| Built-in multi-viewport browser & element picker | Yes | Not documented | No |
| Durable checkpointed workflows (`ctx.step` / `ctx.ask`) | Yes | Not documented | No |
| Encrypted project vault (secrets & key files) | Yes | Not documented | No |
| Remote tunnel relay | Yes (**Noyau Home** `noyau connect`), WireGuard, Tailscale | Yes | Manual SSH |
| Community & plugins | Early plugin system, fast moving | Public registry (`paseo.sh/plugins`), Discord & Reddit | Battle tested |

Paseo is an excellent project with active Discord/Reddit channels, a public plugin registry, and a multi-platform experience. Noyau focuses on teams and on keeping agents productive: shared server with access control, account pools and quotas, and one memory whatever the engine.

## Screenshots

All screenshots use the built-in demo data.

| | |
|---|---|
| ![Conversation with an agent](docs/screenshots/conversation.png) | ![Dashboard](docs/screenshots/dashboard.png) |
| **Conversation**: Codex takes over from Claude and reads the shared memory back; another agent asks for an example | **Dashboard**: active agents, quotas per engine and machine resources |
| ![Agent map](docs/screenshots/agent-map.png) | ![Projects](docs/screenshots/projects.png) |
| **Agent map**: which agents, services, timers and external APIs a project uses | **Projects**: agents, tasks and modules per project |
| ![Tasks](docs/screenshots/tasks.png) | ![Settings](docs/screenshots/settings.png) |
| **Tasks**: a task list grouped by project, linked to agents | **Settings**: engines, accounts, access and plugins |

<details>
<summary>Light theme</summary>

![Conversation, light theme](docs/screenshots/conversation-light.png)
![Dashboard, light theme](docs/screenshots/dashboard-light.png)
![Tasks, light theme](docs/screenshots/tasks-light.png)

</details>

## Install

| Platform | Command |
|---|---|
| Linux / macOS | `curl -fsSL https://raw.githubusercontent.com/gniax/noyau/main/scripts/install.sh \| sh` |
| Windows 10/11 (WSL2) | `irm https://raw.githubusercontent.com/gniax/noyau/main/scripts/install.ps1 \| iex` |
| Any OS (Node 22.13+, `git`, `tmux`) | `npx github:gniax/noyau start` |
| Docker Compose | `docker compose up -d` |
| Homebrew / Winget / AUR | Manifests in [`packaging/`](packaging/) |

The browser then opens on the first-run screen that creates the admin account. Options, Docker, `noyau connect`, `noyau workflow`, `noyau doctor`, `noyau update`, and `noyau uninstall`: [docs/install.md](docs/install.md) · [docs/README.md](docs/README.md).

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
| `relay/` | Cloudflare Workers + Durable Objects + D1 relay for **Noyau Home** (`relay.getnoyau.com`) |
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
