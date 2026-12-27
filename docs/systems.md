# System files

A system file carries a reusable setup from one Noyau to another: chosen agents, skills and automations. It is not a backup (`docs/backup-design.md`): it holds no conversation and no account, and personal data only if a person ticks it. Noyau blocks what looks like a secret, but it cannot recognise every one: read the file before sharing it.

In the app: **Settings › Import and export**, administrator only. Agent tokens and API tokens are refused.

## Format, version 1

One UTF-8 JSON file of 20 MB at most. `apps/server/systems/format.js` is the reference: it copies the fields below one by one, both when writing and when reading, so anything else is dropped. A file with another `version` is refused.

```json
{ "format": "noyau-system", "version": 1, "exportedAt": "2026-12-27T10:00:00.000Z",
  "agents": [], "skills": [], "automations": [], "connections": { "mcpServers": [], "vaultEntries": [] }, "facts": [] }
```

| Part | Fields | Limit |
|---|---|---|
| `agents` | `name`, `description`, `engine`, `model`, `effort`, `fullAccess` (shown, never applied), `project` (label), `skills` | 50, 30 skills each |
| `skills` | `name`, `content` (SKILL.md), `files` (`path`, `base64`) | 100; 100 files, 5 MB each |
| `automations` | `name`, `prompt`, `project` (label), `engine`, `model`, `mode`, `worktree`, `fullAccess` (shown, never applied), `trigger`, `webhook` | 100 |
| `automations[].webhook` | `filters`, `dedupKey`, `coalesce`, `signature` (header, prefix, encoding): no address, no secret | |
| `connections` | names of MCP servers and vault entries, nothing else | 100 each |
| `facts` | `subject`, `kind`, `text`, `project` (label) | 200 |

Never written: account ids, session ids, transcripts, working folders, goals, profiles, MCP commands, addresses or headers, vault values, private or expiring facts.

## Export

Nothing is ticked beforehand. Before saving, the screen shows everything the file will carry, and its raw text.

- Home folders in text (`/Users/name`, `/home/name`, `C:\Users\name`, `/root`) are rewritten to `~`.
- Email addresses are pointed out and kept.
- Text that looks like a secret, including this Noyau's webhook addresses and secrets, blocks the export until it is removed or its item is left out. The server enforces this, and the warning never repeats the secret.

The scan reads patterns. It cannot recognise every secret, so read what you save before sharing it.

## Import

A system file is outside input: size and count caps, no links, no absolute or `..` paths, and nothing in it is run while importing.

The screen shows each item in full, then the person picks a target project and, where an engine or model is missing, another one.

- **Skills cannot grant themselves anything** (`apps/server/systems/skill-safety.js`). The front matter is rebuilt from these keys only: `name` (the folder's), `description`, `when_to_use`, `argument-hint`, `arguments`, `disable-model-invocation`, `disable-slash-command`, `user-invocable`, `disallowed-tools`, `paths`, `license`, `compatibility`. So `allowed-tools`, `hooks`, `shell`, `model`, `context`, `agent` and anything else are dropped. The `!` of ``!`command` `` and ```` ```! ```` is removed, since Claude Code runs those without asking, and so is `agents/openai.yaml` (Codex MCP dependencies). A skill whose front matter cannot be read safely is refused. Hidden files and folders and a second `SKILL.md` refuse the whole file. The screen shows the text as it will be written and what was removed.
- A leading `!` in an automation's instructions is removed: typed into an agent, it would run as a shell command.
- **Agents** are never ticked beforehand. A ticked agent is created and started, because Noyau has no stopped creation, and it asks before it acts: no full access, vault, terminal, screen or Chrome grant. Its own skills go with it.
- **Skills** go to the shared skills. A different skill under the same name is added as `name-imported`; nothing is overwritten.
- **Automations** arrive off and ask before they act. A webhook gets a new address and a new secret. A one-time date already past is refused.
- **Connections** are listed as already here or to connect. They are never created.
- **Facts** are added to the chosen project, never replacing one.

Importing the same file again creates nothing new.
