# Storage maintenance audit (2026-11-30)

Read-only measurements on the live instance (`du`, `find -mtime`), no write to its `.data`.

## Before

Disk: 248 GB, 224 GB used, **12 GB free (96 %)**.

| Area | Size | Changed in 7 days | Notes |
|---|---|---|---|
| `.data` total | 8.4 GB | | |
| `.data/project-files` | 3.7 GB | 2 GB | user data, never touched |
| `.data/llm` | 3.1 GB | | local models |
| `.data/project-files-trash` | 1.1 GB | | already purged after 30 days (FileSortService) |
| `.data/voice` / `sandbox-homes` / `mobile-builds` | 211 / 136 / 103 MB | | 2 APK + 1 IPA |
| `.data/agent-memory` | 86 MB (47 MB apparent) | | 10,178 history files, already pruned |
| `.data/uploads` / `vite` / `quota-stats` | 45 / 45 / 19 MB | | |
| `.data/e2e-results` + `e2e-artifacts` + `captures` + `share-shots` | 12.6 MB | | test leftovers |
| Claude transcripts (Noyau accounts) | 7.8 GB | 4.7 GB | single files up to 509 MB |
| `~/.claude/projects` | 3.6 GB | | 481 MB older than 30 days |
| `~/.codex/sessions` | 1.3 GB | 148 MB | 709 MB older than 30 days |
| `~/.codex/.tmp` | 86 MB | | |
| Antigravity logs | 260 MB / 9,905 files | 223 MB | |
| Antigravity conversations (`.db`) | 3.5 GB | | not touched (SQLite, not rebuildable) |
| `/tmp/claude-1000` (Claude Code scratch) | 6.7 GB / 98k files | almost all | |
| tmux history | memory only (`history-limit 20000`) | | |
| journald | user 424 MB, system 671 MB | | already capped |

Transcripts (top level) by owner: active agents 712 MB, archived agents 988 MB (719 MB idle > 7 days), no Noyau agent 9,048 MB (5,353 MB idle > 7 days).

**Growth: about 5 GB/week**, mostly engine transcripts and scratch. At that rate the 12 GB left would be gone in under three weeks.

## Job

`server/storage-maintenance.js`, Settings > Stockage. First automatic pass is a dry run; then every 24 h.

| Category | Scope | Action | Default |
|---|---|---|---|
| Archived agents' transcripts | profile | gzip, still readable, inflated on restore | 30 days |
| Uploads | profile | delete (irreversible) | off, 180 days |
| Transcripts without a Noyau agent | machine | gzip, still listed and importable | 14 days |
| Old compressed transcripts | machine | delete (irreversible) | off, 365 days |
| Antigravity logs | machine | delete, newest kept | 14 days |
| Claude Code / Codex scratch | machine | delete idle session folders | 7 days |
| Test leftovers | machine | delete | 14 days |
| Thumbnails, Vite cache | machine | delete (rebuilt) | 30 days |
| Mobile builds | machine | keep newest N + published | keep 1 |
| Shared trash, agent memory | machine | info (own purge already) | |

Never touched: active agents' transcripts and their subagents, project files, models, Antigravity `.db`, anything modified during the run (mtime re-checked before each action).

## After (dry-run estimate on live data)

| Category | Due | Estimated freed |
|---|---|---|
| Orphan transcripts (30 d) | 140 files, 1,092 MB | ~961 MB |
| Orphan transcripts (14 d default) | more: every transcript idle > 14 days | ~4.7 GB of the 5.3 GB idle > 7 days, once 14 days old |
| Archived transcripts | 16 files, 49 MB | ~43 MB |
| Mobile builds | 1 APK | 22 MB |
| Test leftovers | 2 | 1 MB |
| Logs / scratch / caches | young today | 0 now; caps steady state |

Plan computation on live data: about 6.4 s.

Steady state with defaults: transcripts cost about 12 % of their size once 14 days idle; scratch bounded by 7 days of activity; logs by 14 days. Expected weekly net growth drops from ~5 GB to about 1.5 GB (fresh transcripts and scratch, then compressed or removed), and total engine data levels off instead of growing.

## Outside the job (recommendations)

- `.noyau-worktrees`: 14 GB; remove merged worktrees (`git worktree prune`).
- `~/.cache`: 18 GB (a project cache 6.5 GB, huggingface 4.2 GB, ms-playwright 1.3 GB): review by hand.
- Antigravity `.db` conversations (3.5 GB): not rebuildable, left alone.
- Enabling "Old compressed transcripts" removes what Claude Code's own 30-day cleanup no longer sees once compressed.
