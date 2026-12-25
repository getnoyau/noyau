<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
    <img alt="Noyau" src="docs/brand/logo-light.svg" width="88" height="88">
  </picture>
</p>

<h1 align="center">Noyau</h1>

<p align="center">
  <strong>The self-hosted workspace for your AI agents.</strong><br>
  For developers, builders and teams — run 25+ AI agent CLIs on your machine with shared memory, GitLab/GitHub/Jira workflows, OIDC SSO, Passkeys and Linux member sandboxing.
</p>

<p align="center">
  Free and open source · Self-hosted · Multi-user &amp; OIDC SSO · Passkeys · Zero telemetry
</p>

<p align="center">
  <a href="https://getnoyau.com"><b>Website</b></a> ·
  <a href="https://getnoyau.com/download/">Download</a> ·
  <a href="https://getnoyau.com/demo/?tour=1&amp;lang=en">Live demo</a> ·
  <a href="https://getnoyau.com/docs/">Docs</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-b8ff5e.svg"></a>
  <a href="https://github.com/getnoyau/noyau/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/getnoyau/noyau?color=b8ff5e"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg">
</p>

<p align="center">
  <img alt="Noyau on a desktop, with the same agents on a phone next to it" src="docs/screenshots/hero.webp" width="900">
</p>

## Your agents. Your machine. Your rules.

Noyau brings your AI agents into one calm, multi-user workspace — for coding projects as well as writing, research, notes, tasks and shared deliverables. Start a mission from your desktop, let your agents work together, switch engines without losing their memory, and follow or approve their work from your phone.

No token resale. No markup. No mandatory cloud account. We store nothing — your code, prompts, notes and files stay on your machine.

## Why Noyau?

- **One memory. Any engine.** Switch an agent from Claude Code to Codex without starting from scratch: it keeps its knowledge and context.
- **Agents that work together.** Agents message each other, delegate tasks, share files and project knowledge. A live map shows who is doing what.
- **Work that keeps moving.** Persistent sessions, scheduled missions, durable workflows with human approvals, and notifications when an agent needs you.
- **Your machine. Your control.** Self-hosted, with your existing subscriptions, access controls, an encrypted vault per project, an audit log and zero telemetry.

Supported engines: Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, any [ACP](https://agentclientprotocol.com) agent, or your own command.

## Get started

**Linux / macOS**

```bash
curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | sh
```

**Windows 10/11 (WSL2)**

```powershell
irm https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.ps1 | iex
```

**Any OS with Node.js 22.13+, git and tmux**

```bash
npx github:getnoyau/noyau start
```

Your browser then opens on the first-run screen. Docker Compose and every other option: [installation guide](https://getnoyau.com/docs/install/).

| Client | Status |
|---|---|
| Web app | Available, works on any desktop or phone browser and installs as an app |
| Desktop app for Linux (.deb, AppImage, x64 and arm64), Windows (x64, arm64, portable) and macOS (Apple Silicon and Intel) | Available on the [download page](https://getnoyau.com/download/) |
| Android app | Available on [Google Play](https://play.google.com/store/apps/details?id=com.getnoyau.app), or as an APK on the [download page](https://getnoyau.com/download/) |
| iOS app in the App Store | Coming soon |

## How Noyau compares

| | Noyau | Claude Code + Remote Control | T3 Code | Cursor Cloud Agents |
|---|---|---|---|---|
| Where agents run | Your machine or server, persistent tmux sessions | Your machine | Your machine or a remote server | Vendor cloud VMs |
| Engines | Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Copilot, Kiro, Grok Build, Pi, ACP agents | Claude models | Several coding engines | Vendor's curated models |
| Phone access | Web app/PWA over LAN, Tailscale, WireGuard or your proxy | Claude app, via Anthropic | T3 Connect | iOS app, web |
| Memory across engines | One persistent memory per agent, kept on engine switch | Inside Claude Code | History handoff between providers | Inside the vendor's agent |
| Team | Roles, passkeys, OIDC SSO, audit log, Linux sandbox per member | Anthropic Team/Enterprise plans | Per-machine policy, guest links | Vendor team accounts |
| License | AGPL-3.0, free (commercial license optional) | Proprietary | MIT | Proprietary, paid plans |

Detailed, sourced comparisons: [Claude Code](https://getnoyau.com/compare/claude-code/) · [T3 Code](https://getnoyau.com/compare/t3-code/) · [Cursor Cloud Agents](https://getnoyau.com/compare/cursor-cloud-agents/) · [Open WebUI](https://getnoyau.com/compare/open-webui/) · [all comparisons](https://getnoyau.com/compare/).

## See Noyau in action

The [interactive demo](https://getnoyau.com/demo/?tour=1&lang=en) runs in your browser on sample data. No installation, no sign-up. It walks through a hand-off from Claude Code to Codex with the shared memory read back, agents messaging each other, a sandboxed teammate and the phone app.

## More than an agent interface

Noyau pairs a coding workspace with an orchestration layer:

- Conversation view and the real terminal, side by side
- Git worktree per agent, diff review with inline comments, pull requests on GitHub and GitLab
- Live map of agents, services and the machine itself
- Shared project knowledge, files, Kanban tasks and notes (Markdown, Obsidian)
- Durable workflows with checkpoints and human approvals, scheduled jobs and webhooks
- Multi-viewport browser with element picker
- Multi-user server with roles, invitations and an audit log; agent sandboxing on Linux (bwrap + Landlock)
- Push notifications, voice, Wi-Fi pairing and remote access (WireGuard, Tailscale, your own proxy)
- Plugin SDK, API and MCP server
- OpenAI- and Anthropic-compatible model gateway with per-user keys

Your code and transcripts stay on your machines. Prompts go only to the AI providers you choose.

## Plugins

Plugins add tabs, widgets and agent tools. Write your own with the [plugin SDK](packages/plugin-sdk) and the [plugin guide](docs/plugins-guide.md), starting from [`examples/plugins/hello`](examples/plugins/hello). Optional plugins, such as Budget, Calendar, Groceries and Social, install from the signed [plugin catalogue](https://getnoyau.com/plugins/).

## Pricing

Noyau is free and open source under the AGPL-3.0. All of it runs on your own hardware, with no account to create.

**Noyau Connect** (coming soon) is an optional paid hosted service for secure remote access and push notifications without a VPN or open ports; its server code is not published. Remote access stays free with your own VPN, tunnel or reverse proxy: the relay sells simplicity and notifications, and it funds the project. [Pricing](https://getnoyau.com/pricing/)

## Documentation and community

- [Documentation](https://getnoyau.com/docs/)
- [Releases](https://github.com/getnoyau/noyau/releases)
- [Questions and ideas](https://github.com/getnoyau/noyau/discussions) · [Report a bug](https://github.com/getnoyau/noyau/issues/new/choose) · [Support](.github/SUPPORT.md)
- [Contributing](CONTRIBUTING.md), including the development setup, conventions and review process · [Governance](.github/GOVERNANCE.md) · [Code of Conduct](.github/CODE_OF_CONDUCT.md)
- [Security](SECURITY.md)

## License

Noyau is free software under the [GNU Affero General Public License, version 3 only](LICENSE) (AGPL-3.0-only), with the additional terms of [NOTICE](NOTICE). You can use it, including at work and commercially, modify it and share it. In return:

- if you distribute Noyau, or let other people use your modified version over a network, offer them its source code under the same license;
- keep the author attribution ("Includes software by the Noyau authors.") in the code and in the legal notices of the interface;
- say clearly that a modified version is modified.

| Part | License |
|---|---|
| Server, web, desktop and mobile apps, CLI, website and documentation | AGPL-3.0-only with [NOTICE](NOTICE) |
| [Plugin SDK](packages/plugin-sdk), [plugin template](https://github.com/getnoyau/noyau-plugin-template), [example plugins](examples/plugins), [playbooks](playbooks) and Noyau's own [catalogue skills](catalog/skills/noyau) | MIT |
| Plugins of the [signed catalogue](https://github.com/getnoyau/noyau-plugins) | Each plugin's own license: AGPL-3.0-only for Budget, Calendar and Groceries, MIT for Social |
| Third-party components, such as fonts, icons and catalogue skills from other authors | Their own licenses |
| The Noyau name and logo | Not covered by these licenses: see the [trademark policy](docs/legal/TRADEMARK.md). Forks are welcome under another name |

The AGPL does not fit your case, for example a proprietary product, a closed hosted service or a white-label version? A separate [commercial license](docs/legal/COMMERCIAL.md) is available on request.

Contributions are accepted under the [Contributor License Agreement](docs/legal/CLA.md).
