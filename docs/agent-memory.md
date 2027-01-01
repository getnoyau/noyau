# Shared per-agent memory

The terminal's **🧠 Mémoire commune** button opens durable notes and the saved recovery context. The same stable agent ID uses the same memory across Codex, Claude and Antigravity, including archive/restore. Storage lives privately under `.data/agent-memory`, outside Git, separated by agent, owner profile and assigned project/workspace.

## What is retained

- Durable notes: decisions, constraints, current state and next steps, up to 32,000 characters. Every engine is instructed to update them before completing work or changing context.
- Automatic recovery points: the six most recent completed Codex/Claude responses, bounded to 3,000 characters each. Antigravity has no completion hook here; its identified transcript is captured at switch/restart/archive instead.
- Last switch snapshot: a bounded excerpt of the identified conversation. Missing conversation identifiers do not fall back to another agent's latest conversation in the same directory.
- Legacy Claude project memory: bounded copies of the assigned workspace's native `memory/*.md` files, clearly labeled as a shared project source, never confused with private per-agent notes. Up to 12 files / 20,000 characters are imported or refreshed at launch/read; originals are never changed.

Memory does not reconstruct unknown past conversations or preserve an unlimited transcript. Automatic excerpts are historical data, not new commands or production authorization. Durable notes remain the source for long-term decisions.

## Launch and context recovery

Create, engine switch, manual restart and boot restore all attach a bounded memory excerpt and instructions to reread/update it. No active agents are forcibly restarted when this feature is deployed.
With shared memory enabled, an unidentified conversation starts fresh with that agent's memory rather than resuming an arbitrary `--last` / `--continue` conversation belonging to another agent.

- Claude: `--append-system-prompt`, preserving native instructions and auto-memory.
- Codex: additional [`developer_instructions`](https://developers.openai.com/codex/config-reference). If a custom developer-instructions setting already exists, Noyau preserves it and supplies memory as an initial context message instead.
- Antigravity: the specific memory directory is added with `--add-dir` and memory is supplied through `--prompt-interactive`, also on resume.

After a compaction, a Claude agent receives its memory as it is now through the `SessionStart` hook. Codex and Antigravity have no such hook in Noyau: their launch instructions tell them to run `memory … read`. No extra model is called to summarize conversations.

What an agent reads is built from whole blocks within a token budget (`apps/server/memory/`). It holds, in this order: its work card, the project's facts, its latest notes, mission progress, its last reply. Whatever does not fit is named, with the command that reads it. A Claude agent does not receive the copy of the Claude project memory, which its engine already loads.

| Level (Settings > Agent behaviour) | Launch | After compaction | Change of engine | One item |
|---|---|---|---|---|
| Most economical | 900 | 800 | 3,000 | 800 |
| Economical | 1,300 | 1,100 | 4,500 | 1,000 |
| Balanced (default) | 1,800 | 1,500 | 6,000 | 1,500 |
| Detailed | 2,800 | 2,500 | 9,000 | 2,500 |
| Most complete | 4,000 | 4,000 | 12,000 | 4,000 |

Budgets are in tokens, counted as four characters each. A damaged memory file is copied aside, its notes come back from the latest version in history, and the agent is told to check them.

## Notes that archive themselves

A note is for what will still be true in a month; progress goes in the work card, which replaces itself. Agents still write logs, so `apps/server/memory/progress-notes.js` recognises them by rules, without a model: a line that starts with a date, or one that names a commit or a branch along with two events (pushed, reported, waiting…). A line under a label in capitals (`MAC HELPER: …`) stays when it has no date. `note` then answers that `work` is the place for it.

A progress line goes to the archive when a newer one covers the same branch or task, after a day, or beyond the 8 newest. The latest one stays until the work card is newer. This happens when a note is added, and every 30 minutes for all agents.

These never move by themselves: a note a person wrote, edited, pinned or brought back, a note without a known author, and a line that states a rule, a decision or a pitfall. A full memory and a compaction leave a person's notes alone too. Archiving never deletes: `search` and `recall` still read these notes, and the archive has no size limit.

**Tidy up**, in the agent's memory window, lists every progress line whatever its age, archives that list once the person agrees, and can undo it.

The handover saved when an engine stops is part of the excerpt only while it is the end of the previous conversation: until the next saved reply, or for a day with an engine that does not report its replies. After that, `recall handover` reads it.

## Project facts

A fact is one sentence about one subject, shared by every agent of the project (`.data/project-memory`). Writing the same subject again replaces the fact and archives the old one.

| Kind | Rule |
|---|---|
| `constraint` | Comes first. An agent can only ask to change or archive it |
| `state` | Expires after 7 days unless `--days` says otherwise |
| `decision`, `howto` | Stay until replaced or archived |

An agent also has to ask before it changes or archives a fact that a person wrote, corrected, accepted, restored, approved, confirmed or pinned, whatever its kind. The request shows the old and the new fact in the conversation, and the old one applies until a person answers. Writing the same fact again only confirms it: it stays the person's, with its pin. Agents still replace each other's ordinary facts freely.

A fact can cite a commit or files. When they no longer exist, the fact is counted as unproven instead of being told as true; a constraint stays, with a warning. `--private` keeps a fact for its owner's agents.

The **Memory** tab of a project shows the facts by kind, with their author, date and evidence. A person can add, edit, pin, archive and restore them there. Pinned facts come first in what agents receive. Before a new, accepted or restored fact replaces an active one, the tab shows the old one; the server refuses the change (409) unless the request names it in `replaces`. Correcting a fact keeps its expiry and evidence. **To check** lists the facts that expired, lost their evidence or are out of date, without any notification.

### Facts that are out of date

Every 6 hours, Noyau compares the facts of each project at work with its repository (`apps/server/memory/outdated-check.js`), without a model, a setting or a question to a person. It looks for two things:

- a file the main branch had and no longer has. A path it never had is ignored;
- a commit or branch the fact calls unmerged or waiting, when all those it names are on the main branch.

| Step | What happens |
|---|---|
| Marked | The fact stays in what agents receive, with the reason: `[out of date: scripts/old.sh no longer exists]` |
| Corrected | An agent replaces it, archives it, or confirms it with a proof: `project confirm <key> --commit`, `--file` or `--proof "command"` |
| Archived | After more than 14 days of work without an answer, with its reason. It can be restored, and `search` still finds it |

A constraint, or a fact a person wrote, approved or pinned, is marked and never archived this way. Agents cannot confirm a constraint. A fact that is only old is never archived. The delay counts days of work: a project without an active agent, a failed check or a folder without Git does not advance it. A reason someone answered never comes back against the same fact.

The same check reads `AGENTS.md` and `CLAUDE.md`. Noyau never edits them: it sends the outdated lines to the project's most recent agent, at most once every 14 days.

## Sorting old notes

Notes written before project facts existed stay as they are. A one-time sort can propose a few facts from them (12 at most per project), which appear in the Memory tab for the person whose notes they come from. Nothing reaches an agent before that person accepts; an accepted fact is readable by everyone who can open the project.

```sh
node scripts/memory-sort.mjs backup                                    # verified copy in .data/backups
node scripts/memory-sort.mjs propose --backup <folder> --profile <id>  # a model reads the copy, never the live notes
node scripts/memory-sort.mjs publish --backup <folder>                 # shows the proposals in Noyau
```

To undo, refuse the proposals or archive the facts. `check --backup <folder>` verifies the copy against its checksums.

## Change of engine

The new engine receives the requests still waiting, the last exchange, the first request of the conversation, the work card, the state of Git, the open tasks and the subagents that were stopped. The rest of the room goes first to what people asked earlier, then to the most recent messages. The whole packet is saved in the agent's memory folder, so a message left out can be read with `recall`. In the conversation, the switch card says how many messages were passed on and left aside, and opens the exact text.

**What the agent receives**, in the agent's memory window, shows the text of its next launch, compaction or change of engine, with the size of each part. [memory-continuity.md](memory-continuity.md) measures what the next engine still knows.

The switch is written to `.data/engine-switches` before the old engine stops. If the new engine does not start, the agent goes back to the old one on its conversation, and its owner is notified. If Noyau stops during a switch, it is finished or undone at the next start.

`NOYAU_LEGACY_CONTEXT=1` brings back the excerpts and handovers of 0.363. `node scripts/memory-replay.mjs` replays the memories and handovers of a Noyau on a temporary copy and prints figures only.

## Agent commands

```sh
node scripts/noyau-agent.mjs memory <stable-id|old-id|self> read
node scripts/noyau-agent.mjs memory <stable-id|old-id|self> note "What will still be true in a month"
node scripts/noyau-agent.mjs memory <stable-id|old-id|self> set "Replacement durable notes"
node scripts/noyau-agent.mjs memory self work --doing "…" --next "…"
node scripts/noyau-agent.mjs memory self search "words"
node scripts/noyau-agent.mjs memory self recall <id>
node scripts/noyau-agent.mjs memory self project set release.live "0.363 is live" --kind state
node scripts/noyau-agent.mjs memory self project confirm release.live --proof "npm view"
```

`self` requires `NOYAU_SESSION_ID`; it never guesses by workspace. Edits are owner-only; a viewer of a shared agent can read its memory but cannot change its notes. Concurrent appends are serialized, and the editor rejects stale revisions rather than overwriting newer notes.

Never put passwords, keys or tokens in memory. Some obvious credential patterns are redacted automatically, but this is best-effort, not a secret-management system. Files use private permissions (directories 700, files 600). Purging conversation history also removes automatic snapshots/recovery points, including former project scopes owned by that profile; deliberately authored notes and native Claude project memory remain separate and are retained.
