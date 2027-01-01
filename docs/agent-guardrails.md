# Agent guardrails

Project settings (`permissionPreset`, `agentSecrets`, `finishRules`, `autoMode`, `taskReview`), editable by the owner only; agents and API tokens get 403.

## Presets

| Preset | Engine mode | Deny rules | Finish rules |
|---|---|---|---|
| `safe` | supervised (engine asks) | secrets (if `ask`) + dangerous commands | yes |
| `auto` | full: Claude's native auto mode (`--permission-mode auto`), yolo for the other engines | secrets (if `ask`) + dangerous commands | yes |
| `free` | full (`--dangerously-skip-permissions`, yolo) | none | none |

Projects without a saved preset: `auto` when their mode is empty or `full`, `safe` otherwise. An agent may override the project preset.

Auto mode: a classifier built into Claude Code reviews each action. Noyau asks the installed CLI once whether it has it (`claude --help`, `apps/server/claude-auto-mode.js`); an older CLI keeps `--dangerously-skip-permissions`. The deny rules and the PreToolUse guard run before the classifier. Running agents move to it at their next restart.

A refused action reaches Noyau through the `PermissionDenied` hook (tool and reason, never the command). When the turn ends, the owner gets a ringing notification, even for a turn another agent started; a reply that names the action lets Claude do it. After 3 refusals in a row Claude asks in the terminal, which rings as any permission prompt.

Project rules (`autoMode`: `environment`, `allow`, `softDeny`, `hardDeny`; 30 sentences per list, 500 characters each) are written into the agent's runtime settings as Claude's `autoMode` block, always after `$defaults` so Claude's own rules stay. Only the owner sees and edits them.

## Blocked commands

`safe` and `auto` refuse commands whose effect cannot be undone (`apps/server/command-guard.js`, run by the PreToolUse hook):

| Command | Still allowed |
|---|---|
| `git reset --hard` | `git reset`, `--soft`, `--mixed` |
| `git checkout` of files, `-f`; `git switch --discard-changes` | changing or creating a branch |
| `git restore` on the working tree | `git restore --staged` |
| `git clean` | `git clean -n` |
| `git stash drop`, `clear` | `git stash`, `pop`, `list` |
| `git push --force`, `-f`, `+ref` | `--force-with-lease` |
| `rm -r` on `/` or the home folder, `tmux kill-server` | any other folder, a private tmux socket (`-L`, `-S`) |

The command text is parsed: options before the subcommand, wrappers (`sudo`, `env`, `timeout`, `xargs`), `sh -c`, `eval`, substitutions and heredocs given to a shell are covered; text in quotes or in a heredoc that only mentions a command passes. Not covered: scripts and git aliases, `git checkout <file>` without `--` (same syntax as a branch), commands run over SSH.

## Secrets

- `ask` (new projects): `.env*` (not `.example/.sample/.template/.dist`), `.data/**`, `~/.ssh/**`, `release-keys/**`, `cv-secret get`, `vault inject` blocked. The agent runs `node scripts/noyau-secrets.mjs request "<why>"`; the owner approves in « À valider »; access lasts 1 h, the agent restarts with it.
- `plugins connect` (a vault value handed to a plugin, never to the agent) follows the same rule, then always needs the owner's Allow on a card ([ADR 0010](adr/0010-agents-manage-catalogue-plugins.md)).
- `changes comments`, `changes playbook`, `changes browser` and `changes social` (a change of Useful comments, the start of a playbook, a Chrome of the project's own or the accounts followed in Social, the agent prepares): only the kinds and fields listed by `apps/server/change-requests.js` and its kinds. The owner allows the effect the server worked out on a card, whatever the autonomy mode; a refusal holds until they write to that agent again.
- `allow`: no secret rule. Existing projects were migrated to `allow` (`agent-secrets` marker).

## Per engine

| | Claude | Codex | Antigravity |
|---|---|---|---|
| Deny rules | `permissions.deny` + PreToolUse hook | none written (no deny config) | none |
| Vault inject blocked | server | server | server |
| Finish rules | `Stop` hook, exit 2, 3 blocks max | server check after each turn, failures sent as next message; skipped when sandboxed | none |

Finish checks share the machine-wide lock of the repository's own Stop hook (`apps/server/check-lock.js`, `os.tmpdir()/noyau-stop-check.lock`): one test, build or command run at a time. A result is kept per HEAD and working-tree content: a failing check is not run again until a file changes, and after 3 refusals for the same state the agent may stop. When the lock stays busy for 5 min the check steps aside without caching.

The Claude hook runs at most 580 s (Claude cancels hooks after 10 min) and the whole check, lock included, at most 9 min: what did not fit is reported as a failure, or left for the next turn when the time went into waiting for the lock. A refusal exits 2 with the reasons on stderr and one line on stdout.

A repository with its own Claude Stop hook (`.claude/settings.json` or `settings.local.json`) gets no guardrail Stop hook, to avoid running checks twice; project settings show it (`ownStopHook`). Codex agents still get the server check.

Known gaps: indirect reads (`grep -r` over a folder, scripts that read files) are not caught; a secret grant ends at the next restart, not exactly after 1 h.

## In this repository

Noyau's own `.claude/settings.json` applies to every Claude session here, whatever the preset: deny rules, plus `scripts/hooks/git-guard.mjs`, which refuses git commands that destroy uncommitted work in the forms deny rules miss (`git -C dir clean`, `env` or `sh -c` wrappers).

## Starter packs

`apps/server/project-stack.js`:
- `detectProjectStack(dir)` → `{ stacks, finishRules }` from `package.json` scripts, `composer.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`.
- `guardrailPack({ preset, secrets, rules, review })` → project body fields to merge into a create or PATCH body.
