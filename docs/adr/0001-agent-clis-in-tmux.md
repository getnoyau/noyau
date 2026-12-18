# 0001 Run the vendors' agent CLIs in tmux

## Context
Users already pay for Claude Code, Codex, Gemini CLI and others. Each CLI keeps improving its own tools, prompts and limits; reimplementing an agent loop would always lag and would need API keys instead of subscriptions.

## Decision
Noyau launches each engine's own CLI in a tmux pane (`apps/server/tmux.js`, `engine-registry.js`) and drives it like a person would: keystrokes in, screen and transcript files out. The tmux server runs in its own systemd scope so a Noyau restart does not kill agents.

## Consequences
- Any CLI is an engine once declared in the registry; subscriptions and quotas stay the vendor's.
- Noyau parses screens and transcripts, which change between CLI versions: parsers need tests per engine and tolerate unknown output.
- Memory, account switching and engine switching live in Noyau, outside the CLI.
