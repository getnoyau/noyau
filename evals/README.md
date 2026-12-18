# Eval sets

Each folder holds 30 anonymised real cases for one LLM feature (`cases.json`, plus diffs for task review).
Cases are graded by code; a case with a `rubric` is also graded by a model when `--grader` is given.

| Set | Feature (production code path) | Graded by code |
|---|---|---|
| `todo-triage` | founder prompt to task (`apps/server/todo-triage.js`, duplicate match of `todos/prompt-triage.js`) | follow, duplicate ref, type; title by model |
| `task-autoclose` | final reply closes delivered tasks (`apps/server/todo-autoclose.js`) | no false close, nothing delivered missed |
| `task-review` | second-model review of a diff (`apps/server/task-review.js`) | verdict, blocker located in the right file; finding by model |

## Run

Runs spend quota (local model, LLM proxy or an engine account): they are not part of `npm test`.

```bash
node scripts/eval.mjs todo-triage --trials 3            # local model from .data (or --data-dir)
node scripts/eval.mjs task-autoclose --llm-url <url>    # default NOYAU_LLM_PROXY_URL or the local proxy
node scripts/eval.mjs task-review --engine claude --grader claude
node scripts/eval.mjs task-review --case regression-48e8c5a2 --json /tmp/review.json
```

The report gives **pass@1** (share of passing trials) and **pass^k** (share of cases that pass every one of their k trials: the constant success rate), then one line per case (`✓✗✓`) with the first failure's reason.

## Adding cases

- Real history only, anonymised: no names, hosts, customers, e-mails, keys or other projects.
- `task-review`: `regression-<sha>` reverts a shipped fix (expect `changes` in the fixed file); `clean-<sha>` is a change that shipped without follow-up fix (expect `approve`).
- Keep 30 cases per set; `apps/server/evals/eval-runner.test.js` checks every set loads and grades.
