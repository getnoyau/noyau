# Merge queue

Finished work reaches `main` in one batch and one test run, without a manual rebase or version bump. The integrator adds the reviewed branches; the queue replays them together, gates the result on the CI machine and pushes.

**One gate run per wave of work, never one per branch.** Develop everything first, check it in dev (named unit tests, the specs of the change, the real app), review, add every branch, then `run` once. A gate takes 10 to 15 minutes whether it holds one branch or ten: 35 of them in two days cost 7 hours.

## For a branch

1. Leave `package.json`, `package-lock.json` and `apps/site/changelog.mjs` alone. Add a fragment: `node scripts/changelog-fragments.mjs new --kind patch|minor|major "What changes for users."` (`changelog.d/README.md`).
2. Run the specs of the area you touched, in a light run: `node scripts/domain-specs.mjs` lists them from your diff and prints the command. The red proof of the 0.398.0 batch cost about 50 minutes for a failure that these specs show in under three.
3. `npm test` and `npm run build` green, push, and send the SHA to the integrator, who proves the batch (below). Name the area specs you ran and their result. It lands with the rest of the wave; do not ask for a run of its own.
4. Merged: your commits are on main under new SHAs and the remote branch is deleted; start the next work from `origin/main`. Ejected: you get the reason; fix, push, ask to be queued again.

A branch older than the queue, which bumped the version itself, needs no change: its version is ignored and its English notes become the fragment.

### The proof

`prove <branch>...` replays the branches on main as `run` does, version commit included, then first runs the checks that take seconds: the public export's private names here, then on the CI machine the build, `checks` (translations, bundle budget, colours, lint, types, architecture) and `export-checks` (lint, types and architecture on the exported tree). They all run, and one red ends the proof there. Then come the unit tests, of the tree and of the export (about 3 min 20 s each): both run, and one red ends the proof before any spec. Last, it runs once the specs the branches can affect together. It uses the gate's own code and machine lock. Prove the whole batch in one command, once its branches are final; a branch alone is a batch of one.

- The run itself writes the proof there, in `~/noyau-merge-queue/proofs/`: branches and commits, main, tree, lock file, Node, Playwright and browser versions, hash of the gate's own scripts, selected specs, hash of the release list the site was built with, steps with counts, failures and tests that passed only when run again, log folder. One file per branch, one per tree; files over 7 days old are deleted.
- `add` refuses a branch without proof, with the proof of another commit, a red, damaged or edited one, or one with no passed test. Every push needs a new proof.
- Red: every failed spec is listed with the branches whose own changes select it.
- **A failure is told as soon as its second run confirms it**, not with the verdict: 17 minutes earlier in the 0.398.0 batch. The output of `prove` or `run` shows a block that starts with `RED in <step>, confirmed by a second run`: each test, its error, the branches that may cause it with their authors, the log folder. Those authors get the same text as a message, and so does the integrator when someone else runs the command. Noyau refuses a message to the agent that runs it: run it in the background and watch its output for that line. The run goes on, so what passes is kept for the next proof, and it stays red.
- **Reuse.** The gate reads the Git tree of the commit it is about to land and looks for its proof. Same tree (every file, version and changelog included), same main, same environment and selection, green, under 24 h old: it takes the unit tests and the e2e result of the proof and says so; those of the export only when the exported tree is the same too. The gate's scripts come from the caller's checkout: prove and run from the same version of them. An e2e pass or a unit test that fails on a proven tree cancels its proof. Anything missing, unreadable or different runs the e2e in full, and the verdict gives the reason. Build, checks and export checks always run. The changelog holds the date, so a proof does not outlive midnight.
- **Kept per spec.** When the tree is new (a late branch joins, one is fixed or leaves, main moved), a proof or a gate still keeps each spec that an earlier proof ran, if every condition holds: the newest proof that ran it saw it pass, without a second run; same lock file, Node, browsers and gate scripts; under 24 h since it really ran, however many proofs carried it since; and `affected-specs.mjs --direct`, given the two commits, does not select it. Only the others run. The step says how many were kept, and the counts cover both. Not kept: a commit no longer on the machine, a selection that answers `all`, a missing report. With `--direct`, a changed file that selects no spec answers `all` too (translations and playbooks are read without an import), unless `INERT_FILES` lists it: documents, changelog, unit tests, bundle budget, the queue's own scripts. So a commit that only raises the bundle budget keeps the whole e2e. `--full-e2e` keeps nothing.
- **The site** is built and tested only when a file it reads changed: `isSiteInput` in `merge-gate.mjs` lists them, with the documents named by `apps/site/docs/manifest.mjs`. A version, an ADR or an internal document does not count. A new file read by `scripts/build-site.mjs` goes in that list. The demo tour runs without the site when it is the only one selected.
- **Reuse of the site.** The site build and its specs are taken from the same proof, on every condition above and three more: the proof built the site, its site specs are green, and the published releases are the same. The site shows those releases, which no tree holds: the queue reads the list with `gh` and sends it with the gate's scripts, the run builds the site with it, and the proof keeps its hash (names of the releases and their files, not the download counts). A list that is missing, in the proof or in the gate, is a doubt: the site is built and tested again. A site build or site spec that fails on a proven tree cancels its proof, e2e included.
- The gain: the same time in total, failures known before the gate, and a final gate of under a minute when its proof is the same tree. One proof per branch would cost more than the gates themselves (22 of the last 47 branches select over 200 of 329 specs).
- The limit: every agent uses the same account on the CI machine. The checksum catches damage and mistakes, not someone who rewrites a proof on purpose.

## For the integrator

| Command | Use |
|---|---|
| `node scripts/merge-queue.mjs preview <branch>` | Version, changelog entry, replayed commits and public export check, without pushing or gating. |
| `node scripts/merge-queue.mjs prove <branch>...` | Every reviewed branch of the batch in one command. Red: have the branches fixed, prove again. |
| `node scripts/merge-queue.mjs add <branch> --agent <author>` | Queue the reviewed head, once proven. A later push is not taken: prove and add it again. |
| `node scripts/merge-queue.mjs add <branch> --without-proof "<reason>"` | Integrator only: queue without proof (CI machine down, urgent fix). The reason, the commit and who did it go to `history.jsonl`, and `status` shows them. |
| `node scripts/merge-queue.mjs run` | Once the coordinator says the wave is complete: land everything that waits in one gate run, then exit. `--dry-run` gates the batch and pushes nothing. `--full-e2e` runs the e2e and the site even when a proof covers them, also in a dry run. |
| `node scripts/merge-queue.mjs status` / `remove <branch>` | Waiting branches and last results / take one out. |

The review stays manual (diff and commit bodies go public), and so do the public push and its CI.

## What a run does

1. **Batch**: every waiting branch, one gate run for all. Branches added during a gate wait for the next run.
2. **Replay** in the queue's own clone (`~/.local/state/noyau-merge-queue/repo`): each branch's own commits on the latest main, without merge commits or AI trailers, with the repository's hooks (a refused commit refuses the branch). A conflict refuses the branch, unless it may come from another branch of the batch: then it waits for the next round.
3. **Version commit** (`chore: version x.y.z`): highest kind of the fragments, both package files, the changelog entry in English; every fragment in the tree is published and deleted, one that reached main by hand included. The entry is extended until a release translates it.
4. **Public export** of the result, refused on private names, emails or secrets, before anything is pushed.
5. **Gate** on the CI machine under `~/.suite.lock` (an automatic suite gives it up within 10 s), before every run that agents have waiting (`docs/test-vm.md`): install when the lock file changed, build, checks, `npm test`, lint, types, architecture and `npm test` on the exported tree, then the specs of `scripts/affected-specs.mjs` (without it: a smoke set and the changed specs), and the site specs when the site changed. The e2e specs, the site build and the site specs are taken from the proof of the same tree when there is one. Failing tests run once more alone, on a fresh port, before they count; the files they left (page state, screenshots) are first copied to `<step>-failures/` in the run folder. The gate has its own `TMPDIR`, `/tmp/noyau-gate-<id>`, deleted when it ends or is stopped. Under 5 GB left in `/tmp` (quota included) it does not start: the queue stops with that message, and no branch is ejected or counted as red.
6. **Green**: fast-forward push to main, branches deleted, authors and integrator told. Main moved meanwhile: replay and gate again.
7. **Red**: every step runs to the end, so one run lists every failure. The queue stops and the batch stays queued, never split: fix the failures on the branches concerned (their named tests), prove the batch and add them again, run once more. The gate only runs again by itself when no named test failed twice (a failure of the machine). A lone red branch is compared with main first: if main fails the same way the queue stops, otherwise the branch is ejected.

### Order of the specs

A run that names 12 spec files or fewer gives the tests of each spec to several workers (`splitByTest` in `e2e/ordered-specs.mjs`): 37 s became 20 s with 3 files, 48 s became 35 s with 12. From 24 files, and in a run in parts, whole files are as fast or faster (228 files: 518 s whole, 552 s split), so they stay whole. A spec whose tests share a server, a variable or an order keeps one worker: `orderedSpecs` finds it by reading the files the command names (0.2 s), so nobody has to declare it. What a helper shares behind its back is not seen: give the spec `mode: "serial"` then. `HEAVY_SPECS`, in the same file, also keep one worker: their pages take up to 500 MB each, too much for eight at once.

Playwright starts the files in alphabetical order, so a long file started last leaves the others idle. `e2e/long-specs.mjs` lists the files over 35 s in three lengths; `playwright.config.mjs` runs them first, the longest before the others, in the projects `long-1` to `long-3`. Add a file there when a gate ends on it alone. Do not split files into parallel tests to go faster: each test then loads its own pages and servers. When a test mostly waits, run its cases together instead (`e2e/helpers/side-by-side.mjs`): the waits overlap, and every check stays.

Tried and dropped (2026-12-25, 2891 tests, idle machine, one pass each):

| Setting | e2e | Memory peak | Remark |
|---|---|---|---|
| 1 vite server, 16 workers (kept) | 591 s | 27.9 GB | CPU 64 % busy |
| 4 vite servers, 16 workers | 580 s | 29.2 GB | within the usual variation |
| 4 vite servers, 24 workers | 541 s | 30.7 GB | 8 % faster, CPU over 95 % busy half of the time |
| 1 vite server, 24 workers (older order, 2878 tests) | 602 s | not measured | 4 % under its own reference of 628 s |

### Memory of the workers

A Playwright worker holds about 60 MB of live data however many files it has played, but Node lets the garbage pile up while the machine has memory to spare: measured up to 450 MB each, 3 GB for eight. `e2e/helpers/collect-garbage.mjs`, called by `playwright.config.mjs`, collects it every 10 s. Fewer workers or more parts are not the answer to that growth.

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
- CI machine, `~/noyau-merge-queue/`: `repo.git`, `work/` (node_modules kept, and `.cache`: the site's preview images, named after everything they draw, deleted after a week without use; the nightly run draws them all again), `runs/<date>-<sha>/` (logs, last 40), `proofs/`. The scripts are copied there on each run.
- Code: `scripts/merge-queue.mjs` (commands), `merge-queue-batch.mjs` (batch), `merge-queue-git.mjs` (replay), `merge-gate.mjs` (CI machine), `branch-proof.mjs` (proof), `changelog-fragments.mjs`, `domain-specs.mjs` (specs of an area).
