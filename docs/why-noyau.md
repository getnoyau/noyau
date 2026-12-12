# Why Noyau

Noyau runs a team of AI coding agents on your own machine and lets you drive them from any device. It launches the agent CLIs you already pay for (Claude Code, Codex, Gemini CLI, OpenCode and others) and adds what a team needs around them: accounts and quotas, one memory per agent, agents that talk to each other, members with their own sandbox, plugins and a model gateway.

This page compares it with the tools people usually weigh it against. Facts come from each project's own README and docs as of November 2026; sources are listed at the end. "Not documented" means we did not find it, not that it cannot exist. Corrections are welcome through an issue.

## At a glance

| | Noyau | Open WebUI | T3 Code | Claude Code alone |
|---|---|---|---|---|
| What it is | Control room for agent CLIs | Self-hosted chat for models, with an agent terminal | App that drives agent CLIs | Anthropic's agent |
| Runs on your machine | Yes | Yes | Yes | Yes (CLI, desktop); cloud sessions also available |
| Uses your own subscriptions | Yes | Agent CLIs as installed; mostly API keys for models | Yes | Claude plans or API |
| Engines | Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, any ACP agent, any command | Ollama and OpenAI-compatible models; Codex, Claude Code, Pi and ACP agents in Open Terminal | Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, any ACP agent | Claude models only |
| Automatic account switch at quota | Yes | Not documented | Manual instances (`CLAUDE_CONFIG_DIR`); no auto-switch | Not documented |
| Same thread moves to another engine | Yes, with the agent's memory | Model switch inside a chat | Yes, with a budgeted history handoff | Between Claude models only |
| Agents that message and delegate to each other | Yes | Sub-agents launched by a model | Yes (`delegate_task`, MCP) | Yes, experimental agent teams |
| Multi-user server with roles and audit log | Yes | Yes (roles, groups) | Admin policy per machine, guest links | Team and Enterprise plans |
| Per-member sandbox for agents | Yes on Linux (`bwrap`); optional for your own agents | Separate per-user containers (`Terminals`) with Enterprise licence | No: projects are not filesystem sandboxes, and the default mode is full access | Sandboxed Bash, containers or cloud VMs |
| Plugins | Early | Yes (Tools, Functions, MCP) | Loads Claude Code's plugins | Yes, with marketplaces |
| OpenAI-compatible API for your local tools | Yes, per-user keys and model rules | Yes | Not documented (MCP server) | Not documented |
| Git worktree per agent | Yes | Not documented | Yes | Yes |
| Phone | Web app (PWA); iOS and Android apps in the repo | PWA | iOS and Android apps | Claude mobile app |
| Licence | AGPL-3.0, commercial licence available | Open WebUI License (BSD-3 with a branding clause) | MIT | Proprietary |

## Where Noyau is different

- **Agents keep working when a quota runs out.** Put several accounts of the same engine in a pool; when one hits its window, Noyau moves the agent to the next one and it carries on with the same task. When no account is left, one click moves the agent to another engine.
- **One memory per agent, whatever the engine.** The memory lives in Noyau, not in the CLI, so Codex reads back what Claude wrote. The demo shows exactly this.
- **Built for a household or a small team on one machine.** Members get their own login, rights, notes, tasks and files. On Linux, their agents run in a sandbox with their own home folder, away from your keys and other projects. An audit log records who did what.
- **More than a coding window.** Notes, tasks, calendar, shared files and an agent map live next to the agents, and agents can read and write them.
- **Your models for your other tools.** The `/v1` gateway gives each member a key for OpenAI-compatible tools (and the Anthropic Messages format), in front of Ollama, vLLM, LiteLLM or LM Studio.

## Where others are ahead

- **Open WebUI** is the mature choice for chatting with models, with a large plugin ecosystem and community. If you mostly want a chat interface over local models, start there.
- **T3 Code** has polished native apps and portable handoffs between providers, and keeps a small, focused scope with manual multi-instance support (`CLAUDE_CONFIG_DIR`). Noyau adds configurable multi-account pools and cross-engine switching with shared memory.
- **Claude Code** is the reference agent for Claude models, with first-party cloud sessions, plugins and enterprise administration. Noyau runs it; it does not replace it.
- **Noyau is young.** It moves fast, plugins are early, and the member sandbox needs Linux with user namespaces. On macOS and Windows, only give agent rights to members you trust.

## Sources

- Open WebUI: [README and licence](https://github.com/open-webui/open-webui), [features](https://docs.openwebui.com/features/), [agents in Open Terminal](https://docs.openwebui.com/features/open-terminal/agents), [multi-user](https://docs.openwebui.com/features/open-terminal/advanced/multi-user), [roles](https://docs.openwebui.com/features/authentication-access/rbac/roles), [as an app](https://docs.openwebui.com/getting-started/open-webui-as-app), [sub-agents](https://docs.openwebui.com/features/chat-conversations/chat-features/subagents), [extensibility](https://docs.openwebui.com/features/extensibility), [API endpoints](https://docs.openwebui.com/getting-started/api-endpoints)
- T3 Code: [README](https://github.com/pingdotgg/t3code), [user docs](https://github.com/pingdotgg/t3code/tree/main/docs/user) (FAQ, permission modes, portable handoffs, sub-agents, outside agents, Claude provider, guest links, managed policy)
- Claude Code: [docs index](https://code.claude.com/docs/llms.txt), [remote control](https://code.claude.com/docs/en/remote-control), [mobile](https://code.claude.com/docs/en/mobile), [on the web](https://code.claude.com/docs/en/claude-code-on-the-web), [agent teams](https://code.claude.com/docs/en/agent-teams), [worktrees](https://code.claude.com/docs/en/worktrees), [plugins](https://code.claude.com/docs/en/plugins/overview), [sandboxing](https://code.claude.com/docs/en/sandboxing), [admin setup](https://code.claude.com/docs/en/admin-setup), [licence](https://github.com/anthropics/claude-code/blob/main/LICENSE.md)
- Noyau: [model gateway](gateway.md), [multi-user security](securite-multi-utilisateurs.md), [agent memory](agent-memory.md)
