# Automatic full suites on the CI machine

Every push of a branch to the private repo runs the full suites on the CI machine, a LAN desktop reached over ssh. The result goes to the agent working on that branch and to the integrator.

## Setup

The machine stays out of the repo (exported publicly): `~/.config/noyau/suites.json` on this server holds `host` (`user@address`), `name` (shown in summaries), `sshKey` and `integrator` (agent id). `NOYAU_SUITES_CONFIG` points elsewhere. The CI user needs node in `~/ci-node/bin`, lingering enabled and Playwright's system libraries.

## Flow

1. `scripts/suites.mjs watch` (user unit `noyau-suites-poll.service` on this server) runs `git ls-remote origin` every minute.
2. A branch whose head moved: the commit, and the current main, are pushed into `~/noyau-suites/repo.git` on the CI machine (through a bare mirror in `~/.local/state/noyau-suites/mirror.git`), then queued.
3. `scripts/suites-runner.mjs serve` (user unit `noyau-suites.service` on the CI machine) runs one job at a time in a fresh worktree.
4. The next poll reads finished runs and sends the summary with `scripts/noyau-agent.mjs send`.

## Queue rules

| Rule | Detail |
|---|---|
| One job at a time | The runner never starts a second job. |
| Machine lock | Each job holds `~/.suite.lock` (flock) on the CI machine, shared with the integrator's manual runs: they queue instead of overlapping. A manual run waiting for the lock goes first: within 10 s the runner stops its job, releases the lock and queues the job again (waiters are read from `/proc/locks`). |
| Newest push wins | A newer push of a branch drops its queued job and cancels its running job. |
| Skipped by the poller | A head already contained in main or in a live `integrate/*` branch (the integrator tests the stack together), and `integrate/*` branches (the integrator runs them under the lock himself) unless queued by hand with `enqueue`. |
| Dropped by the runner | A queued or running job whose branch was deleted on origin or whose commit is now in main or in a live `integrate/*` branch (jobs queued by hand excepted). Checked on every new request, before taking a job, before each step and every 10 s while it runs. The poller sends origin's heads and main (`sync-refs`) on each poll, before queuing, and pushes the `integrate/*` heads to the CI repo; "deleted" and "stacked" are only trusted from a list under 10 min old. |
| Order | `integrate/*` jobs queued by hand first, then branches in push order. main runs only when nothing else waits (the integrator runs the full suite before pushing it): a branch job drops a queued main and stops a running one, a main push is not queued while a branch job waits, and a newer main replaces an older one. |
| First poll | Records the current heads and queues main only, so later branches have a main run to compare with. |

## Job steps

| Step | Command | Blocks later steps |
|---|---|---|
| merge main | the branch is tested merged with the latest main (old branch code alone may start outdated, unsafe test servers); a conflict fails the run: rebase on origin/main | yes |
| install | `npm ci` in the clean worktree | yes |
| browsers | `npx playwright install chromium webkit firefox` (no-op when present) | yes |
| build, site build | `npm run build -- --manifest`, `npm run build:site` | yes |
| checks | i18n, colour budget, bundle budget | no |
| unit | `npm test` | no |
| e2e chromium (gating) | `PW_BROWSER=chromium npx playwright test --workers=8` | no |
| site chromium, webkit, firefox (gating) | `e2e/site.spec.mjs` + `e2e/demo-tour.spec.mjs` against a static `dist-site` and a demo vite | no |
| e2e webkit, firefox (report only) | same as e2e chromium with `PW_BROWSER=webkit` / `firefox` | no |

- Ports 4391 (app), 4393 (site), 4394 (demo): apart from the integrator's manual runs on 4381-4384.
- `PW_BROWSER` keeps the config quarantine on (quarantined tests run with retries); branches whose config predates it get `--browser=`.
- `e2e/quarantine.json` of the tested commit is honoured: a quarantined failure is listed but never fails the run. Entries are an array or `{ "tests": [...] }`; each names a test by `id` (`agent-toasts.spec:88`, `e2e/site.spec.mjs` for a whole file) or `title` (substring), with an optional `browser`. Other fields (date, owner, reason, issue) are free.
- Each step kills only the process group it started. After the job, any process still working inside the job's folder (tests leave detached tmux servers) is killed, found by `/proc/<pid>/cwd`, never by name.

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
| `node scripts/suites.mjs poll [--only regex]` | One poll pass. |
| `node scripts/suites.mjs install` | Copy the runner and its unit to the CI machine and restart it (after changing `scripts/suites-*.mjs`). |
| `node scripts/suites.mjs install --local` | Same, plus the poll unit on this server, run from the current checkout (use the main checkout). |

Environment overrides: `NOYAU_SUITES_CONFIG`, `NOYAU_SUITES_STATE` (state dir, e.g. for a test), and on the CI machine `NOYAU_SUITES_ROOT`, `NOYAU_SUITES_WORKERS`.

## Troubleshooting

- `journalctl --user -u noyau-suites` on the CI machine, `journalctl --user -u noyau-suites-poll` here.
- CI machine off: polls fail and are retried; branches that moved meanwhile are queued once it is back.
- Root actions on the CI machine go through the coordinator; never reboot it.
