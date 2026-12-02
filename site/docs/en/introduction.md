# What is Noyau?

Noyau runs a team of AI coding agents on your own machines and lets you drive them from anywhere: desktop, browser or phone. It does not resell model access. It launches the agent CLIs you already use, with your own subscriptions or API keys, and turns each one into a readable conversation that shares memory, files, tasks and messages with the rest of the team.

## Highlights

- **Automatic account switching at quota.** Pool several accounts of the same engine. When one hits its limit, Noyau moves the agent to another account and it resumes the same task. Switching an agent to another engine takes one click and keeps the thread.
- **Shared memory across engines.** Each agent keeps one memory, with history, that survives switching from Claude Code to Codex or Gemini. Agents of a project share notes and files.
- **Agents that talk to each other and delegate.** An inter-agent message bus and command-line tools let an agent hand work to another one and get the answer back.
- **Every engine, every account, live quotas.** Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, any [ACP](https://agentclientprotocol.com) agent or your own command. Usage windows (5 hours, 7 days) shown live for each Claude and Codex subscription.
- **Runs on your machine, driven from your phone.** Agents run in `tmux` on your computer or server. Follow and answer them from the web app, the iOS and Android apps, or the desktop app, with push notifications.
- **Autonomous missions and automations.** Give an agent a goal and let it work in cycles until it delivers, or schedule recurring prompts.
- **The real terminal, next to the conversation.** Tool calls are grouped into readable cards, and the live terminal of the agent is one click away.
- **Skills, shared files, voice.** Manage skills once and sync them to every engine and account; share files between agents and with you; dictate and talk to your agents.
- **API and MCP.** Personal API keys and an MCP server to drive Noyau from other tools.
- **Multi-user and self-hosted.** Accounts, roles, invitations, sharing and an audit log for a team on one server. Your code, transcripts and data stay on your machines. No telemetry.
- **Model gateway.** An OpenAI-compatible endpoint (and the Anthropic Messages format) with per-user keys, model rules and rate limits, in front of Ollama, vLLM, LiteLLM or LM Studio, so local tools use your models with their own key.
- **Plugins** *(early)*. Optional features ship as plugins, off by default.

## Try it

The [live demo](https://getnoyau.com/demo/) runs entirely in your browser on fictional data: nothing is sent anywhere. The [60-second guided tour](https://getnoyau.com/demo/?tour=1) shows an account switch at quota, the move to Codex with the shared memory read back, agents messaging each other, a sandboxed team member, plugins, and the phone.
