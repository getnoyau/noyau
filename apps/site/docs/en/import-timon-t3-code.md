# Switch from Timon or T3 Code

Noyau reads the setup of Timon, T3 Code, Claude Code and Codex on the machine it runs on and brings it over in one step. Nothing is written until you check what to import.

## Run the import

1. Open **Settings → Import from another tool** (administrators), or the **Import from another tool** card at the end of the setup guide.
2. Click **Look for my tools**. Each tool found shows what it holds and what stays behind.
3. Review the checklist. New items are checked; items already in Noyau are greyed out; a name already taken is imported under a new name.
4. Click **Import**. The summary links to each created project, agent, MCP server, skill and automation.

Running it again creates nothing twice: projects are matched by folder, MCP servers by what they run, automations by their prompt, skills by name.

## What is imported

| Source | Noyau |
|---|---|
| Timon projects (`~/.timon/timon.db`) with their icon | Projects with the same folder and logo |
| Timon agents (`agents/*/config.json`, `system-prompt.md`) | Agents with the same engine, model, folder and prompt |
| Timon triggers that start a task (cron or webhook) | Automations |
| Timon MCP servers (`mcp/*.json`) and skills (`skills/*/SKILL.md`) | MCP servers and global skills |
| T3 Code projects and threads (`~/.t3/userdata/state.sqlite`) | Projects (with favicon) and agents in the thread's worktree |
| T3 Code scheduled tasks (interval, fixed time, once, webhook) | Automations, with the same destination, worktree and webhook filters |
| T3 Code MCP servers (`settings.json`, global and per project) | MCP servers, scoped to the matching projects |
| Claude Code projects and MCP servers (`~/.claude.json`), skills | Projects, MCP servers, global skills |
| Codex projects and MCP servers (`~/.codex/config.toml`), skills and prompts | Projects, MCP servers, global skills |

Agents are never checked by default: each one starts a real engine session. Imported automations start paused; turn them on after a check.

## What stays behind

| Item | Why |
|---|---|
| API keys, tokens, vault and `secrets.env` values | Never copied. Their names are listed so you can add them again in Noyau. |
| Engine logins (Claude, Codex accounts) | Sign in again under **Settings → Accounts and engines**. |
| Webhook URLs and secrets | Noyau gives each webhook automation a new URL and secret to paste in the sender. |
| Conversation and mission history | No shared format; it stays in the old tool. |
| `CLAUDE.md`, `AGENTS.md`, `~/.claude/agents`, commands, Codex profiles | The engines already read them; Noyau launches the same engines. |
| Keybindings, default model, Timon global instructions and plugins | No matching Noyau setting. |

Secret values never leave the files they are in: the import reads names only.
