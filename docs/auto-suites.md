# Automatic suites on the CI machine

This page is about a test machine that is always on. One that starts for each run (`onDemand`, `docs/test-vm.md`) has none of it: no nightly run and no job queue.

The full suite runs on main each night at 02:00 (local time of the CI machine, a LAN desktop reached over ssh) as a safety net only: it never gates a release. Branches queued by hand also run it. Pushed branches are not tested here: the merge gate tests them all in one run (`docs/merge-queue.md`), and a second run of the same code only made it wait. The result goes to the agent working on the branch and to the integrator.

## Affected specs

`scripts/affected-specs.mjs --base <sha> [--head <ref>] [--explain] [--no-smoke]` compares `base...head` and prints one spec per line on stdout, or the single line `all` for the full suite; reasons on stderr. The runner and the merge queue use it.

| Change | Specs |
|---|---|
| A dependency in `package.json` or `package-lock.json` (beyond the version) | the specs reaching a file that imports it (bare `import`, `require`, CSS `@import`; unit test files left out), plus the smoke set; `PACKAGE_HINTS` narrows packages the whole app loads to the specs naming their place (`@xterm/*`: "terminal") |
| Build tooling (`vite`, `@vitejs/*`, `eslint`, `typescript`, `stylelint`, `@types/*`...), `vite.config.js`, other `package.json` fields | the smoke set: build, checks (bundle budget included) and unit tests run on every branch anyway |
| `@playwright/test` | the smoke set, on every project of the Playwright config |
| Transitive packages changed in the lockfile only | the smoke set |
| `playwright.config.mjs`, `apps/web/index.html`, boot scripts, theme tokens (`design/tokens.css`, `themes.css`, `theme-*.css`), `e2e/quarantine.mjs` | all |
| An e2e helper or data file used by more than a quarter of the specs, or named by none | all |
| A spec, or its `-snapshots/` | that spec |
| A module (JS, JSX, CSS) | the specs whose dependencies hold it, from the static import graph (below) |
| `apps/server/**`, `packages/**` | the specs on a real isolated server (`e2e/isolated-noyau.mjs`) |
| `apps/site/**`, `scripts/build-site*` | `e2e/site.spec.mjs` |
| Anything else (docs, scripts, unit tests) | none beyond the smoke set |

- A spec depends on its own imports, the test pages it opens (`/e2e/x.html` and their imports, lazy ones included), and, when it opens the app (`goto("/...")`, a server URL or an isolated server), the app from `apps/web/index.html`: eager modules and lazy modules, except the views of `VIEW_HINTS` (admin, settings, notes, missions, plans, playbooks, files, skills, map, todos, projects, sharing, workflows, new agent dialog), followed only when the spec names them (`view=notes`, or a word such as "note").
- Smoke set, always run: `a11y-smoke`, `login-screen`, `home-empty`. Dependency and build changes add it even with `--no-smoke`.
- A wide change (app shell, shared CSS) still selects most app specs: that is the honest answer of the graph.

## Setup

The machine stays out of the repo (exported publicly): `~/.config/noyau/suites.json` on this server holds `host` (`user@address`), `name` (shown in summaries), `sshKey` and `integrator` (agent id). `onDemand: true` is for a machine started for each run (`docs/test-vm.md`): the poll then leaves it alone, so there is no nightly run. `NOYAU_SUITES_CONFIG` points elsewhere. The CI user needs node in `~/ci-node/bin`, lingering enabled and Playwright's system libraries.

## Flow

1. `scripts/suites.mjs watch` (user unit `noyau-suites-poll.service` on this server) runs `git ls-remote origin` every minute.
2. The current main is pushed into `~/noyau-suites/repo.git` on the CI machine (through a bare mirror in `~/.local/state/noyau-suites/mirror.git`) for the nightly run; `enqueue` pushes a branch the same way.
3. `scripts/suites-runner.mjs serve` (user unit `noyau-suites.service` on the CI machine) runs one job at a time in a fresh worktree.
4. The next poll reads finished runs and sends the summary with `scripts/noyau-agent.mjs send`.

## Queue rules

| Rule | Detail |
|---|---|
| One job at a time | The runner never starts a second job. |
| Scope | The nightly run and jobs queued by hand run the full suite. |
| Nightly | From 02:00 to 06:00 local time, once a day, the runner queues main at its last polled head (`isNightly`). It runs before branches, and branch pushes neither drop nor stop it. |
| Machine lock | Each job holds `~/.suite.lock` (flock) on the CI machine, shared with the integrator's manual runs: they queue instead of overlapping. A manual run waiting for the lock goes first: within 10 s the runner stops its job, releases the lock and queues it again (waiters are read from `/proc/locks`). The job keeps its worktree and resumes at the step it stopped in, finished steps skipped. A Playwright step keeps the results of the spec files it had finished (`scripts/suites-reporter.mjs`, `<step>-finished.jsonl` in the run folder) and runs only the others. It gives way every time, so a nightly run resumed in the morning never holds up a merge. |
| Newest push wins | A newer push of a branch drops its queued job and cancels its running job. |
| Never queued by the poller | Pushes, of a branch or of main: `enqueue <branch>` runs one now. |
| Dropped by the runner | A queued or running job whose branch was deleted on origin or whose commit is now in main or in a live `integrate/*` branch (jobs queued by hand excepted). Checked on every new request, before taking a job, before each step and every 10 s while it runs. The poller sends origin's heads and main (`sync-refs`) on each poll, before queuing, and pushes the `integrate/*` heads to the CI repo; "deleted" and "stacked" are only trusted from a list under 10 min old. |
| Order | The nightly run and `integrate/*` jobs first, then branches in the order they were queued, main last. |

## Job steps

| Step | Command | Blocks later steps |
|---|---|---|
| merge main | the branch is tested merged with the latest main (old branch code alone may start outdated, unsafe test servers); a conflict fails the run: rebase on origin/main | yes |
| affected specs | branches only: `scripts/affected-specs.mjs --base <main>` on the merged tree, saved as `affected-specs.txt` in the run folder | no |
| install | `npm ci` in the clean worktree | yes |
| browsers | `npx playwright install chromium webkit firefox` (no-op when present) | yes |
| build, site build | `npm run build -- --manifest`, `npm run build:site` | yes |
| checks | the public CI job's checks: typecheck, lint, check:architecture, i18n-check, lint:css, lint:text, bundle budget; each runs (an npm script missing from the tested tree is skipped) and `checks.txt` shows every failure | no |
| unit | `npm test` | no |
| e2e chromium (gating) | `PW_BROWSER=chromium npx playwright test --workers=8` | no |
| site chromium, webkit, firefox (gating) | `e2e/site.spec.mjs` + `e2e/demo-tour.spec.mjs` against a static `dist-site` and a demo vite | no |
| e2e webkit, firefox (report only) | same as e2e chromium with `PW_BROWSER=webkit` / `firefox` | no |

On a branch: browsers is Chromium only, site build and the site step run only for a selected site spec, e2e chromium gets the spec list, WebKit and Firefox are skipped.

- Ports: each job takes the first three free ports of 4390-4399 (app, site, demo), read with `ss -ltnp` once it holds the lock. The integrator's manual runs use 4381-4384, agents' own servers 4500-4599.
- A port another process holds (checked before each e2e step, or Playwright's "is already used") fails the step as a CI machine error naming the pid, command and folder; with no other failure the run is `ERROR`, not `FAIL`, and the summary says to queue the branch again.
- `PW_BROWSER` keeps the config quarantine on (quarantined tests run with retries); branches whose config predates it get `--browser=`.
- `e2e/quarantine.json` of the tested commit is honoured: a quarantined failure is listed but never fails the run. Entries are an array or `{ "tests": [...] }`; each names a test by `id` (`agent-toasts.spec:88`, `e2e/site.spec.mjs` for a whole file) or `title` (substring), with an optional `browser`. Other fields (date, owner, reason, issue) are free.
- Each step kills only the process group it started. After the job, any process still working inside the job's folder (tests leave detached tmux servers) is killed, found by `/proc/<pid>/cwd`, never by name.
- Temp files: each job has its own `TMPDIR`, `/tmp/noyau-suites-<id>` (`scripts/suites-tmp.mjs`), given to every step and server. When the job ends, is cancelled or yields, the processes that use it are killed and it is deleted before the lock is released. A folder left by a crash is deleted when the runner starts or takes a job, only if its owner is dead and nothing uses it; nothing else in `/tmp` is ever deleted.
- Space: under 5 GB left in `/tmp`, counting this account's quota (which `df` does not show), the job does not start and the run is `ERROR` with the space left, not `FAIL`. If the space or the quota cannot be read, the runner logs it and goes on.

## Resource limits (CI machine unit)

`Nice=15`, `IOSchedulingClass=idle`, `CPUQuota=1600%` (16 of 32 cores), `MemoryHigh=20G`, `MemoryMax=24G`. No root needed.

## Result

- Gate: install, build, site build, checks, unit, Chromium e2e and the site specs in all three browsers. PASS only when they all pass.
- Report only: the full WebKit and Firefox e2e runs are not green on main yet (Chromium-only APIs such as CDP sessions and the `clipboard-write` permission, layout checks). They never fail a run; a branch's summary lists only their failures that the latest main run does not have, and counts the others. The latest main run is the baseline.

- Summary: status, duration, one line per step with counts, failing tests (marked "also on main" when the latest main run fails them too, up to 15), quarantined count, log path.
- Logs: `<name>:~/noyau-suites/runs/<id>/` (one file per step, Playwright JSON, `result.json`). The last 60 runs are kept.
- Recipients: agents whose working directory is a worktree of the branch (`git worktree list` + `noyau-agent.mjs list`), plus the integrator from the config. main goes to the integrator only. Cancelled runs are not reported.

## Commands

| Command | Use |
|---|---|
| `node scripts/suites.mjs status` | One line: running job and step, queue, last result. `--json` for details. |
| `node scripts/suites.mjs enqueue <branch> [sha]` | Queue a branch by hand (integrate/* included). |
| `node scripts/suites.mjs cancel <branch\|all>` | Drop a branch's queued job and stop it if it runs; `all` empties the queue and stops the running job. |
| `node scripts/suites.mjs results [count]` | Recent results as JSON. |
| `node scripts/suites.mjs poll` | One poll pass. |
| `node scripts/suites.mjs install` | Copy the runner and its unit to the CI machine and restart it (after changing `scripts/suites-*.mjs`). |
| `node scripts/suites.mjs install --local` | Same, plus the poll unit on this server, run from the current checkout (use the main checkout). |

Environment overrides: `NOYAU_SUITES_CONFIG`, `NOYAU_SUITES_STATE` (state dir, e.g. for a test), and on the CI machine `NOYAU_SUITES_ROOT`, `NOYAU_SUITES_LOCK`, `NOYAU_SUITES_WORKERS`, `NOYAU_MIN_TMP_GB` (space needed in `/tmp`, 5 by default, 0 to turn the check off).

## Troubleshooting

- `journalctl --user -u noyau-suites` on the CI machine, `journalctl --user -u noyau-suites-poll` here.
- CI machine off: polls fail and are retried; the nightly run starts at the next 02:00.
- Root actions on the CI machine go through the coordinator; never reboot it.
