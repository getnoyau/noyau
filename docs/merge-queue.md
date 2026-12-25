# Merge queue

Finished work reaches `main` in one batch and one test run, without a manual rebase or version bump. The integrator adds the reviewed branches; the queue replays them together, gates the result on the CI machine and pushes.

**One gate run per wave of work, never one per branch.** Develop everything first, check it in dev (named unit tests, the specs of the change, the real app), review, add every branch, then `run` once. A gate takes 10 to 15 minutes whether it holds one branch or ten: 35 of them in two days cost 7 hours.

## For a branch

1. Leave `package.json`, `package-lock.json` and `apps/site/changelog.mjs` alone. Add a fragment: `node scripts/changelog-fragments.mjs new --kind patch|minor|major "What changes for users."` (`changelog.d/README.md`).
2. `npm test` and `npm run build` green, push, then `node scripts/merge-queue.mjs prove <branch>` (below) and send the SHA to the integrator. It lands with the rest of the wave; do not ask for a run of its own.
3. Merged: your commits are on main under new SHAs and the remote branch is deleted; start the next work from `origin/main`. Ejected: you get the reason; fix, push, ask to be queued again.

A branch older than the queue, which bumped the version itself, needs no change: its version is ignored and its English notes become the fragment.

### The proof

`prove <branch>` runs the specs `scripts/affected-specs.mjs` selects for the branch's head on origin, on the CI machine, with the gate's own code (install, build, `e2e`, and the site specs when selected), under the same machine lock: it waits for a gate, and never overlaps one. It is not a gate: no unit tests, checks or export.

- The run writes `~/noyau-merge-queue/proofs/<branch>.json` there: branch, commit, base, specs, steps with their counts and failures, log folder. The newest run of a branch replaces the previous one.
- `add` reads it and refuses a branch without proof, with the proof of another commit, with a failed spec (named in the message) or with no passed test. Every push needs a new proof, so prove once, on the final commit.
- A wide change selects most specs (278 of 329 for one shared settings component) and its proof takes about as long as the e2e step of a gate.

## For the integrator

| Command | Use |
|---|---|
| `node scripts/merge-queue.mjs preview <branch>` | Version, changelog entry, replayed commits and public export check, without pushing or gating. |
| `node scripts/merge-queue.mjs add <branch> --agent <author>` | Queue the reviewed head, once proven. A later push is not taken: prove and add it again. |
| `node scripts/merge-queue.mjs add <branch> --without-proof "<reason>"` | Integrator only: queue without proof (CI machine down, urgent fix). The reason, the commit and who did it go to `history.jsonl`, and `status` shows them. |
| `node scripts/merge-queue.mjs run` | Once the coordinator says the wave is complete: land everything that waits in one gate run, then exit. `--dry-run` gates the batch and pushes nothing. |
| `node scripts/merge-queue.mjs status` / `remove <branch>` | Waiting branches and last results / take one out. |

The review stays manual (diff and commit bodies go public), and so do the public push and its CI.

## What a run does

1. **Batch**: every waiting branch, one gate run for all. Branches added during a gate wait for the next run.
2. **Replay** in the queue's own clone (`~/.local/state/noyau-merge-queue/repo`): each branch's own commits on the latest main, without merge commits or AI trailers, with the repository's hooks (a refused commit refuses the branch). A conflict refuses the branch, unless it may come from another branch of the batch: then it waits for the next round.
3. **Version commit** (`chore: version x.y.z`): highest kind of the fragments, both package files, the changelog entry in English; every fragment in the tree is published and deleted, one that reached main by hand included. The entry is extended until a release translates it.
4. **Public export** of the result, refused on private names, emails or secrets, before anything is pushed.
5. **Gate** on the CI machine under `~/.suite.lock` (an automatic suite gives it up within 10 s): install when the lock file changed, build, checks, `npm test`, lint, types, architecture and `npm test` on the exported tree, then the specs of `scripts/affected-specs.mjs` (without it: a smoke set and the changed specs), and the site specs when the site changed. Failing tests run once more alone, on a fresh port, before they count. The gate has its own `TMPDIR`, `/tmp/noyau-gate-<id>`, deleted when it ends or is stopped. Under 5 GB left in `/tmp` (quota included) it does not start: the queue stops with that message, and no branch is ejected or counted as red.
6. **Green**: fast-forward push to main, branches deleted, authors and integrator told. Main moved meanwhile: replay and gate again.
7. **Red**: every step runs to the end, so one run lists every failure. The queue stops and the batch stays queued, never split: fix the failures on the branches concerned (their named tests, then a new proof), add them again, run once more. The gate only runs again by itself when no named test failed twice (a failure of the machine). A lone red branch is compared with main first: if main fails the same way the queue stops, otherwise the branch is ejected.

### Order of the specs

Playwright starts the files in alphabetical order and gives one file to one worker, so a long file started last leaves the others idle. `e2e/long-specs.mjs` lists the files over 50 s; `playwright.config.mjs` runs them first, in the project `long`. Add a file there when a gate ends on it alone. Do not split files into parallel tests to go faster: each test then loads its own pages and servers.

## By hand

A branch or release merged without the queue must not put a new entry above the open (English-only) one: fold the waiting `changelog.d` fragments and the open entry into the newest entry first, and delete the fragments. `test/changelog.test.js` fails on an English-only entry that is not the newest, and the queue stops on it.

## Files merged by rule

| File | Rule |
|---|---|
| `package.json`, `package-lock.json` | normal merge, the version line aside |
| `e2e/ui-matrix-known/*.json` | findings removed by either side are gone |
| `catalog/skills/**` | pins follow the replayed commits, so the index must be rebuilt and signed. Only with `catalogKey` (path of the signing key) in the config; otherwise the branch is left to the integrator |

## Setup and state

- Config: the file of the automatic suites (`docs/auto-suites.md`, Setup), plus the optional `catalogKey`.
- Here, `~/.local/state/noyau-merge-queue/`: `queue/`, `repo/`, `export/`, `history.jsonl` (minutes from queue to main, branches queued without proof). `NOYAU_MERGE_QUEUE_STATE` points elsewhere.
- CI machine, `~/noyau-merge-queue/`: `repo.git`, `work/` (node_modules kept), `runs/<date>-<sha>/` (logs, last 40), `proofs/`. The scripts are copied there on each run.
- Code: `scripts/merge-queue.mjs` (commands), `merge-queue-batch.mjs` (batch), `merge-queue-git.mjs` (replay), `merge-gate.mjs` (CI machine), `branch-proof.mjs` (proof), `changelog-fragments.mjs`.
