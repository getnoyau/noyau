# Using Noyau

Daily use comes down to three things: projects, agents and conversations. This page covers each screen you will use, with the same names as in the interface. The help panel (press `?` outside a text field) has a card for each topic and a **Show me** button that plays a short tour.

## Projects

A project groups a code folder, its agents, its files, its tasks and its map of exchanges between agents. Agents in the same project message each other and share their memory.

- Create one with **New project**: a name is enough, or point to an existing code folder.
- Project settings stored with the code (worktrees, scripts, repositories) are described in [noyau.json](noyau-json.md).

## Agents

Click **New agent** and choose:

- an engine (Claude Code, Codex, Antigravity and others),
- a folder or project,
- an instruction.

Each agent has its own terminal and works with your own subscription. It works on its own; you follow along and reply when it asks. **Launch a team** starts several agents on one mission: they split the work and talk to each other.

## The conversation

Write to the agent in the conversation. Three characters open helpers:

| Character | Effect |
|---|---|
| `@` | Mentions another agent or a note |
| `/` | Opens commands |
| `#` | Links a pull request |

Messages sent while the agent is working are not lost: they wait their turn and go out when it is free.

## Terminal view

The terminal view shows the same session as a raw terminal. It is handy to follow a long command, to see every command the agent runs, or to answer an interactive program. On the phone, the ••• menu switches to the terminal, changes engine and shows how much context is still free.

## Project files

Drop documents into the project: agents read them and leave their deliverables there. You can upload, preview and hand a file to an agent. A trash keeps deleted files for 30 days. On the phone, project files are in the ••• menu of a thread.

## Subscription quotas

Noyau shows what is left on each subscription, per 5-hour and 7-day window. Click the quotas for the daily detail. Noyau warns you before the limit. When several accounts of the same engine are connected, it can move an agent to another account at the limit, and the agent resumes the same task.

## Search and commands

Press **Ctrl K** anywhere to open the command palette. From the keyboard you can:

- jump to an agent or a project,
- search conversations,
- open a settings section,
- run an action, such as starting a new agent or opening the setup assistant.

## On the phone

Install the app or open Noyau in the phone's browser: same agents, same conversations, and notifications when an agent is waiting for you. To reach Noyau away from home, see [Remote access](remote-access.md). On a phone, settings and help are in the **More** tab.

## Settings

**Settings** groups everything you can change. Sections depend on your role and on the modules turned on.

| Group | Sections |
|---|---|
| General | General (language, confirmations, interface update), Help and getting started, Home, Appearance, Notifications |
| Agents | Accounts and engines, Agent behaviour, Skills, Threads, AI workers, Automations |
| Access | API and MCP access, Model gateway, Runners, This device, My account, Administration, Plugins |
| System | Machine |

A few useful entries:

- **Settings > Accounts and engines**: providers and connected accounts. Installing and updating engines happens in Administration.
- **Settings > My account**: your name, theme, password, passkeys and connected devices.
- **Settings > API and MCP access**: tokens to drive Noyau from other tools. See [API and MCP](api.md).
- **Settings > Model gateway**: an OpenAI-compatible API for local tools. See [Model gateway](gateway.md).

## Administration

Administrators also see **Administration**, which covers the whole installation:

| Section | Content |
|---|---|
| Overview | Health, accounts, agents, quotas, disk and updates at a glance |
| Accounts | Roles, rights, limits, invitations, sign-ups, resets, suspension and deletion |
| Security | Connected sessions and devices, passkeys, sign-in attempts |
| Log | Every administration action, timestamped and not erasable |
| Engines | Allowed engines, installing and updating Claude Code, Codex and Antigravity |
| Ollama | Local models served by this machine |
| Model gateway | Providers, models, rules and keys of the OpenAI-compatible API |
| Plugins and modules | What the installation offers, and to whom |
| Remote access | Local network, VPN, tunnel or direct access, then server ports and listen address |
| Storage and backups | Disk space used and what to back up |

Running Noyau for several people is covered in [Multi-user security](securite-multi-utilisateurs.md).

## Related pages

- [First run](first-run.md)
- [Agent memory](agent-memory.md)
- [Plugins](plugins.md)
