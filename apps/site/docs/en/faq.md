# FAQ

Short answers to the questions people ask most often. Each answer links to the page with the details.

## Where does my data live?

On your machine. Accounts, settings, conversations, notes, tasks, shared files and passkeys are in one data folder (`~/.noyau/data` with the installer). Your projects' code stays in its Git repositories. Your agents talk to the AI providers you connect (Anthropic, OpenAI, Google and others) under their terms, or to local models through Ollama. See [Backups](backups.md).

## Does Noyau send telemetry?

No. Noyau has no account with us, no usage analytics, no ads and no trackers. The code of the version you run is open: **Settings > General > Source code** links to it.

## Which engines does Noyau support?

Claude Code, Codex and Antigravity are built in. Noyau can also run Gemini CLI, OpenCode, Cursor, GitHub Copilot CLI, Grok Build, Kiro CLI, Pi, any ACP agent, or a custom command. Administrators choose the allowed engines in **Administration > Engines**.

## Do I need to pay for AI?

Noyau resells no access. It runs the agent CLIs you already use, with your own subscriptions or API keys. With a powerful enough machine, you can also run local models with Ollama at no cost per message.

## What does it cost?

The software is free and complete, under the AGPL-3.0 licence. Paid offers only cover what costs money to run or to guarantee: the hosted relay and notifications of Noyau Connect (not open yet) and a commercial licence for businesses.

## What does the AGPL licence mean for me?

You can use, modify and host Noyau for yourself, your family or your company, for free. If you modify it and let other people use it over a network, you must share your changes under the same licence. Building a proprietary product or a closed hosted service on Noyau requires the commercial licence, which lifts that obligation. The name and logo are covered by a trademark policy: forks are welcome under another name.

## Which systems does it run on?

| System | Notes |
|---|---|
| Linux | Full support, `systemd --user` service |
| macOS | LaunchAgent service, Homebrew must be present |
| Windows 10 (2004+) or 11 | Through WSL2; the installer sets up WSL2 and Ubuntu if needed |
| Any system with Node 22.13+, git and tmux | `npx github:getnoyau/noyau start` |
| Server | Docker or `docker compose` |

See [Install](install.md).

## Does the sandbox work everywhere?

No. The per-member sandbox needs Linux with user namespaces (`bwrap`). On macOS, Windows or a container without namespaces, there is no sandbox: only give agent rights to members you trust. Administrator agents run outside the sandbox unless you turn on "Isolate my own agents" (Settings > Administration > Security), or choose it for one project. See [Multi-user security](securite-multi-utilisateurs.md).

## How does Noyau manage multiple accounts and engines?

You can connect several accounts of the same engine (such as Claude or Codex) and configure per profile how Noyau routes an agent when a quota is reached: stay on the current account, move to another configured account of the same engine, or switch to another engine while keeping the agent's shared memory.

## Can I use Noyau from my phone?

Yes. Open Noyau in the phone's browser or use the app: same agents, same conversations, and notifications when an agent waits for you. At home, scan the QR code shown by `noyau qr` or by the setup assistant. Away from home, use WireGuard, Tailscale, a tunnel or a reverse proxy, at no cost. See [Remote access](remote-access.md).

## Can I use local models or work offline?

Cloud engines need their provider's servers. For local models, **Administration > Ollama** manages the Ollama models served by your machine. They are offered to OpenCode agents and to the [Model gateway](gateway.md), so other local tools can use them too. Local models need more memory than cloud agents.

## How do I update?

Run `noyau update`: it pulls the new version, installs dependencies, rebuilds the interface and restarts the service. Engines are updated in **Administration > Engines**, and also automatically when no agent is working. See [Updates](updates.md).

## How do I uninstall Noyau?

```bash
noyau uninstall           # removes the service, the command and the application; keeps your data
noyau uninstall --purge   # also deletes the data folder
```

Add `--yes` to skip the confirmation in a script. A folder the installer did not create, such as a development clone, is never deleted. On Windows, set `$env:NOYAU_UNINSTALL = "1"` and run the same `irm ... | iex` command as for installing; WSL and Ubuntu stay in place.

## I lost the setup code. What now?

Until the administrator account exists, the code is printed in the terminal where Noyau started and kept in the `setup-code` file of the data folder. `noyau open --setup` opens the first-run screen again. With Docker, run `docker compose logs noyau`. See [First run](first-run.md).

## How do I control Claude Code and Codex from my phone?

Install Noyau on your Linux, macOS or Windows (WSL2) machine, run `noyau qr` to pair your phone, add the web app to your home screen, and connect over WireGuard, Tailscale or a Cloudflare Tunnel. Noyau turns tmux agent sessions into mobile-friendly threads with tool cards, git diffs, Face ID/passkey unlock and push notifications. See [Remote access](remote-access.md).

## What happens when Claude Code or Codex hits a quota limit?

When you connect multiple accounts of the same engine in **Settings**, Noyau watches each 5-hour and 7-day window and automatically moves the agent to the next available account in the same thread. If no account is left, one click moves the agent to another engine (such as Codex or Gemini CLI) while keeping the agent's shared memory. See [Agent memory](agent-memory.md).

## How does Noyau compare to Open WebUI, T3 Code and LibreChat?

Open WebUI and LibreChat focus primarily on chatting with model APIs and local Ollama models, while T3 Code is an MIT-licensed coding agent app without automatic account pooling. Noyau is an AGPL-3.0 self-hosted control room built for coding agent CLIs in `tmux`, combining automatic quota switching, shared cross-engine memory, Linux `bwrap` sandboxing per team member, notes/tasks/files and an OpenAI-compatible `/v1` gateway. See [Why Noyau](why-noyau.md).
