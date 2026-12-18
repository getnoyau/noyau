# Merge queue

A reviewed branch reaches `main` without a manual rebase, version bump or suite run. The integrator adds it; the queue replays it, gates it on the CI machine and pushes.

## For a branch

1. Leave `package.json`, `package-lock.json` and `apps/site/changelog.mjs` alone. Add a fragment: `node scripts/changelog-fragments.mjs new --kind patch|minor|major "What changes for users."` (`changelog.d/README.md`).
2. `npm test` and `npm run build` green, push, send the SHA to the integrator.
3. Merged: your commits are on main under new SHAs and the remote branch is deleted; start the next work from `origin/main`. Ejected: you get the reason; fix, push, ask to be queued again.

A branch older than the queue, which bumped the version itself, needs no change: its version is ignored and its English notes become the fragment.

## For the integrator

| Command | Use |
|---|---|
| `node scripts/merge-queue.mjs preview <branch>` | Version, changelog entry, replayed commits and public export check, without pushing or gating. |
| `node scripts/merge-queue.mjs add <branch> --agent <author>` | Queue the reviewed head. A later push is not taken: add it again. |
| `node scripts/merge-queue.mjs run` | Land everything that waits, then exit. `--dry-run` gates the next batch and pushes nothing. |
| `node scripts/merge-queue.mjs watch` | Same, forever. After a stop it waits for the queue to change. |
| `node scripts/merge-queue.mjs status` / `remove <branch>` | Waiting branches and last results / take one out. |

The review stays manual (diff and commit bodies go public), and so do the public push and its CI.

## What a run does

1. **Batch**: the oldest waiting branches, up to 6, one gate run for all. Branches added during a gate form the next batch.
2. **Replay** in the queue's own clone (`~/.local/state/noyau-merge-queue/repo`): each branch's own commits on the latest main, without merge commits or AI trailers, with the repository's hooks (a refused commit refuses the branch). A conflict refuses the branch, unless it may come from another branch of the batch: then it waits for the next round.
3. **Version commit** (`chore: version x.y.z`): highest kind of the fragments, both package files, the changelog entry in English; every fragment in the tree is published and deleted, one that reached main by hand included. The entry is extended until a release translates it.
4. **Public export** of the result, refused on private names, emails or secrets, before anything is pushed.
5. **Gate** on the CI machine under `~/.suite.lock` (an automatic suite gives it up within 10 s): install when the lock file changed, build, checks, `npm test`, lint, types, architecture and `npm test` on the exported tree, then the specs of `scripts/affected-specs.mjs` (without it: a smoke set and the changed specs), and the site specs when the site changed. Failing tests run once more alone, on a fresh port, before they count.
6. **Green**: fast-forward push to main, branches deleted, authors and integrator told. Main moved meanwhile: replay and gate again.
7. **Red**: the batch is split in two until the faulty branches are alone; they are ejected, the others merged. A lone red branch is gated once more unless a named test failed twice, then the failing steps run on main: if main fails the same way, the queue stops and nobody is ejected.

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
- Here, `~/.local/state/noyau-merge-queue/`: `queue/`, `repo/`, `export/`, `history.jsonl` (minutes from queue to main). `NOYAU_MERGE_QUEUE_STATE` points elsewhere.
- CI machine, `~/noyau-merge-queue/`: `repo.git`, `work/` (node_modules kept), `runs/<date>-<sha>/` (logs, last 40). The scripts are copied there on each run.
- Code: `scripts/merge-queue.mjs` (commands), `merge-queue-batch.mjs` (splitting), `merge-queue-git.mjs` (replay), `merge-gate.mjs` (CI machine), `changelog-fragments.mjs`.
