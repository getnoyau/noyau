# Merge queue

Finished work reaches `main` without waiting for unfinished work, several branches in one test run when several are ready, without a manual rebase or version bump. The integrator adds the reviewed branches; the queue replays them together, gates the result on the CI machine and pushes.

**Nothing ready waits for something unfinished.** The integrator adds each approved branch as soon as it is approved (`add`; no proof is needed) and starts `run` when none is under way. `run` lands every waiting branch in one gate run, then takes those added meanwhile, until nothing waits. When the gate is red, the queue repeats only what failed, on main and on parts of the batch, to find the branches that cause it. Each of them leaves with its own failures, which its author receives; the others are gated again and land, without anyone starting them. The queue stops, with every branch still waiting, in two cases: main fails the same way on its own, or the failure does not come back. `prove` is optional: it gates branches without landing them, and the next run reuses it when it lands the same tree.

## For a branch

1. Leave `package.json`, `package-lock.json` and `apps/site/changelog.mjs` alone. Add a fragment: `node scripts/changelog-fragments.mjs new --kind patch|minor|major "What changes for users."` (`changelog.d/README.md`).
2. Run the spec of the screen you changed, if it has one, in a light run (`docs/test-vm.md`), and name it with its result.
3. `npm run ready`, on the Mac, on the final commit ("The quick checks", below); push, and send the SHA to the integrator with its last line. Leave the complete `npm test` to the gate, which runs it anyway. Sensitive work (list in `AGENTS.md`, Review) goes to the coordinator first.
   Then `node scripts/integrator-watch.mjs ready <branch>` (below).
4. Merged: your commits are on main under new SHAs and the remote branch is deleted; start the next work from `origin/main`. Ejected: you get the reason; fix, push, ask to be queued again.

A branch older than the queue, which bumped the version itself, needs no change: its version is ignored and its English notes become the fragment.

### The quick checks

`npm run ready`, in the checkout of the branch, everything committed. It checks what the commits change: lint, types, architecture, translations, style and text rules, the unit test files that import a changed file or name a changed function, the rules that read every source (`RULE_TESTS` in `scripts/ready.mjs`: add a new one there), and for the web app a build and its size budget. Two minutes at most, one pass at a time on the machine, at low priority. It runs no browser and no test that starts a Noyau or stops processes: it lists those, and the gate runs them.

The result is kept for the exact commit, in `~/.local/state/noyau-merge-queue/ready/`, for 14 days. `add` and `prove` refuse a commit without a green one and give the command to run: every push needs it again. They read this machine only: a branch written elsewhere is checked here by whoever adds it.

### The proof

`prove <branch>...` replays the branches on main as `run` does, version commit included, then checks the public export's private names here. On the CI machine it builds, then runs two waves, each side by side: first `checks` (translations, bundle budget, colours, lint, types, architecture), `export-checks` (lint, types and architecture on the exported tree) and the unit tests; then every spec, the site build and the unit tests of the export. All in one wave took the machine down to 289 MB and made ten specs fail. A red step stops none of the others: one run names all that is red. A failed build ends the proof there. It uses the gate's own code and machine lock. A proof is optional.

- The run itself writes the proof there, in `~/noyau-merge-queue/proofs/`: branches and commits, main, tree, lock file, Node, Playwright and browser versions, hash of the gate's own scripts, hash of the release list the site was built with, steps with counts, failures and tests that passed only when run again, log folder. One file per branch, one per tree; files over 7 days old are deleted.
- Red: every failed test is listed, with its error.
- **A failure is told as soon as its second run confirms it**, not with the verdict. The output of `prove` or `run` shows a block that starts with `RED in <step>, confirmed by a second run`: each test, its error, the branches of the batch with their authors, the log folder. Those authors get the same text as a message, and so does the integrator when someone else runs the command. Noyau refuses a message to the agent that runs it: run it in the background and watch its output for that line. The run goes on to name every other failure, and it stays red.
- **Reuse.** The gate reads the Git tree of the commit it is about to land and looks for its proof. Same tree (every file, version and changelog included), same main, same environment, green, under 24 h old: it takes the unit tests and the e2e result of the proof and says so; those of the export only when the exported tree is the same too. The gate's scripts come from the caller's checkout: prove and run from the same version of them. An e2e pass or a unit test that fails on a proven tree cancels its proof. Anything missing, unreadable or different runs the e2e in full, and the verdict gives the reason. Build, checks and export checks always run. The changelog holds the date, so a proof does not outlive midnight.
- **The site** is built and tested only when a file it reads changed: `isSiteInput` in `merge-gate.mjs` lists them, with the documents named by `apps/site/docs/manifest.mjs`. A version, an ADR or an internal document does not count. A new file read by `scripts/build-site.mjs` goes in that list.
- **Reuse of the site.** The site build and its specs are taken from the same proof, on every condition above and three more: the proof built the site, its site specs are green, and the published releases are the same. The site shows those releases, which no tree holds: the queue reads the list with `gh` and sends it with the gate's scripts, the run builds the site with it, and the proof keeps its hash (names of the releases and their files, not the download counts). A list that is missing, in the proof or in the gate, is a doubt: the site is built and tested again. A site build or site spec that fails on a proven tree cancels its proof, e2e included.
- The gain: the same time in total, failures known before the gate, and a final gate of under a minute when its proof is the same tree. Branches that are ready together share one proof.
- The limit: every agent uses the same account on the CI machine. The checksum catches damage and mistakes, not someone who rewrites a proof on purpose.

## For the integrator

| Command | Use |
|---|---|
| `node scripts/merge-queue.mjs preview <branch>` | Version, changelog entry, replayed commits and public export check, without pushing or gating. |
| `node scripts/merge-queue.mjs prove <branch>...` | Optional: gate these branches together without landing them. |
| `node scripts/merge-queue.mjs add <branch> --agent <author>` | Queue the approved head, once `npm run ready` is green on it. A later push is not taken: add it again. A run under way takes it next. |
| `node scripts/merge-queue.mjs run` | When none is under way: land every waiting branch, then those added meanwhile, until nothing waits. `--dry-run` gates the batch and pushes nothing. `--full-e2e` runs the e2e and the site even when a proof covers them, also in a dry run. |
| `node scripts/merge-queue.mjs status` / `remove <branch>` | Waiting branches and last results / take one out. |

### When the integrator does not answer

`suites.mjs watch`, a permanent service, looks every minute at two delays: a branch marked `ready` or queued while the CI machine runs no proof and no gate, and a version on main that is not in service. In service means that the live folder is on main and that no file the server loads changed since its process started: an interface needs no restart, and a version of texts alone is never late. An installation is not late either within an hour of the last restart when it needs one, nor for 15 minutes after `integrator-watch.mjs hold`, which announces a vault session. A reading that fails alerts nobody. After 10 minutes the coordinator gets a message and may run the queue and install in the integrator's place. After 20 the founder gets a question in the Missions view, board `integration`, which does not go through the agents' messages. Each is told once. `~/.config/noyau/suites.json` names the coordinator: `"coordinator": "<agent id>"`.

The review stays manual (diff and commit bodies go public), and so do the public push and its CI.

## What a run does

1. **Batch**: every waiting branch, one gate run for all. Branches added during a gate go in the next one, which starts by itself.
2. **Replay** in the queue's own clone (`~/.local/state/noyau-merge-queue/repo`): each branch's own commits on the latest main, without merge commits or AI trailers, with the repository's hooks (a refused commit refuses the branch). The result is compared with a three-way merge of the same branch: another content (a change made inside a merge commit, a wrong base) refuses the branch. A conflict refuses the branch, unless it may come from another branch of the batch: then it waits for the next round.
3. **Version commit** (`chore: version x.y.z`): highest kind of the fragments, both package files, the changelog entry in English; every fragment in the tree is published and deleted, one that reached main by hand included. The entry is extended until a release translates it.
4. **Public export** of the result, refused on private names, emails or secrets, before anything is pushed.
5. **Gate** on the CI machine under `~/.suite.lock` (an automatic suite gives it up within 10 s), before every run that agents have waiting (`docs/test-vm.md`). The whole command keeps that place from its first gate to its last, the search for a red branch included: one ssh connection (`gate-session.mjs` here, `gate-line.mjs` there) gates the trees one after another. The lock goes with the connection, so a run that dies frees the machine, and so does one that asks for nothing for 3 minutes; its next gate then waits for a place again. Each gate: install when the lock file changed, build, then side by side checks, `npm test`, lint, types and architecture on the exported tree, then every spec beside `npm test` on the exported tree. `site.spec.mjs` comes last, when the site changed. There is no choice of specs by change: the suite is short enough to run whole. Only a batch that touches nothing but `docs/` and `changelog.d/` runs no spec. The e2e specs, the site build and the site specs are taken from the proof of the same tree when there is one. Failing tests run once more alone, on a fresh port, before they count; the files they left (page state, screenshots) are first copied to `<step>-failures/` in the run folder. The gate has its own `TMPDIR`, `/tmp/noyau-gate-<id>`, deleted when it ends or is stopped. Under 5 GB left in `/tmp` (quota included) it does not start: the queue stops with that message, and no branch is ejected or counted as red.
6. **Green**: fast-forward push to main, branches deleted, authors and integrator told. Main moved meanwhile: replay and gate again.
7. **Red**: every step runs to the end, so one run lists every failure. The queue then finds the branches that cause it, as told at the top: each leaves with its own failures, and the others land. Its author fixes them, runs `npm run ready`, pushes and asks to be queued again.

### Time limit

A version takes 5 minutes at most on the CI machine, from the start of the run to its verdict (founder, 2027-01-01): 1 min 30 s for the build, the checks and the unit tests, 3 minutes for the specs. `BUDGET_S` in `branch-proof.mjs` holds these limits. Each step shows its duration, and a run past a limit says `OVER THE TIME LIMIT` in the output of `prove` and `run` and in the integrator's message. It does not turn the run red: shorten, split or delete a test then. Do not add workers beyond what the machine's memory holds, rerun until green, or lower a delay that is part of a check.

### Order of the specs

A run that names 12 spec files or fewer gives the tests of each spec to several workers (`splitByTest` in `e2e/ordered-specs.mjs`): 37 s became 20 s with 3 files, 48 s became 35 s with 12. From 24 files, and in a run in parts, whole files are as fast or faster (228 files: 518 s whole, 552 s split), so they stay whole. A spec whose tests share a server, a variable or an order keeps one worker: `orderedSpecs` finds it by reading the files the command names (0.2 s), so nobody has to declare it. What a helper shares behind its back is not seen: give the spec `mode: "serial"` then.

Playwright starts the files in alphabetical order, so a long file started last leaves the others idle. `e2e/long-specs.mjs` lists the files over 20 s in three lengths; `playwright.config.mjs` runs them first, the longest before the others, in the projects `long-1` to `long-3`. Add a file there when a gate ends on it alone. Do not split files into parallel tests to go faster: each test then loads its own pages and servers. When a test mostly waits, run its cases together instead (`e2e/helpers/side-by-side.mjs`): the waits overlap, and every check stays.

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
| `catalog/skills/**` | pins follow the replayed commits, so the index must be rebuilt and signed. Only with `catalogKey` (path of the signing key) in the config; otherwise the branch is left to the integrator |

## Setup and state

- Config: the file of the automatic suites (`docs/auto-suites.md`, Setup), plus the optional `catalogKey`.
- Here, `~/.local/state/noyau-merge-queue/`: `queue/`, `repo/`, `export/`, `history.jsonl` (minutes from queue to main, branches queued without proof). `NOYAU_MERGE_QUEUE_STATE` points elsewhere.
- CI machine, `~/noyau-merge-queue/`: `repo.git`, `work/` (node_modules kept, and `.cache`: the site's preview images, named after everything they draw, deleted after a week without use; the nightly run draws them all again), `runs/<date>-<sha>/` (logs, last 40), `proofs/`. The scripts are copied there on each run.
- Code: `scripts/merge-queue.mjs` (commands), `merge-queue-batch.mjs` (batch), `merge-queue-git.mjs` (replay), `gate-session.mjs` and `gate-line.mjs` (the connection to the CI machine), `merge-gate.mjs` (CI machine), `branch-proof.mjs` (proof), `changelog-fragments.mjs`.
