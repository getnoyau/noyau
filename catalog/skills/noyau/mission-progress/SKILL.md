---
name: mission-progress
description: Keep a feature list with status and proof for any task longer than one session, so a resume after a context reset or quota pause starts from facts. Use at the start of a long task and after each finished feature.
---

# Mission progress

Keep `progress.json` at the root of your working copy, never committed (add it to `.git/info/exclude`).

```json
{
  "mission": "brief file or task reference",
  "branch": "feat/x",
  "features": [
    { "id": "f1", "title": "What the user gets", "status": "todo", "proof": null }
  ]
}
```

## Rules
- `status`: `todo`, `doing`, `done`, `blocked`. Only `status` and `proof` change after the list is written; add features at the end, never delete one (mark it `blocked` with the reason).
- One feature `doing` at a time.
- `done` needs proof: a passing test name, a pushed commit SHA, or a screenshot name. No proof, not done.
- Commit and push after each `done` feature.

## On start or resume
1. `git log --oneline origin/main..HEAD` and `git status`.
2. Read `progress.json` and the brief.
3. Re-run the proof of the last `done` feature if the tree changed since.
4. Continue with the first `doing`, else the first `todo`.
