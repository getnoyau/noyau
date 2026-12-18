---
name: brief-writer
description: Write a task brief for another agent with a fixed template (goal, context, scope, files, limits, verifiable acceptance criteria, report format). Use before handing work to an agent or re-tasking one.
---

# Brief writer

A brief is the only context the receiving agent gets. Vague briefs cause duplicated work and early "done".

## Where
One Markdown file per brief, in the folder your team uses for briefs (for example `docs/briefs/<short-topic>.md`), under 60 lines. First line: `status: active`. When a brief replaces another, set the old one to `status: superseded by <file>`.

## Template
```markdown
status: active
# Brief: <task in a few words>

## Goal
One or two sentences: the outcome for the user, not the method.

## Context
What the agent cannot find alone: decisions taken, links to earlier work, current commit SHAs, who owns what.

## Scope (branch <type>/<name>)
1. Concrete item, with the file or command it touches.
2. ...

## Files
Paths to read first; paths it may change.

## Limits
What not to touch (other people's areas, production, deploy, merge), effort cap.

## Acceptance (each one checkable)
- Tests that must exist and pass (unit test files, end-to-end specs for visible changes).
- Build and test commands green; version and changelog updated if the project uses them.
- Measurable result (numbers, screenshots).

## Report
Push, then send the commit SHA and a summary (what changed, tests run with counts, what remains) to <who>. No merge, no deploy unless stated.
```

## Checklist before sending
- Every acceptance line can be checked by a command or a file, not an opinion.
- The agent knows how to say "blocked" and to whom.
