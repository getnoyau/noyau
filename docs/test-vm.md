# Test machine on a Mac

A Linux arm64 virtual machine that runs the heavy tests on the Mac that also runs the live server. It starts with the first connection, stops when nobody uses it, and never starts at boot. Needs Lima 2.3 (`brew install lima`).

| Command | Effect |
|---|---|
| `node scripts/suites-vm.mjs create` | Makes the machine, once, and prints the ssh alias to add. |
| `node scripts/suites-vm.mjs run -- '<command>'` | Starts it if needed, runs the command under the machine's lock, gives its exit code. A command that only reads or copies files (`tar`, `cat`, `ls`...: `isCopy` in `scripts/machine-lock.mjs`) does not wait. |
| `node scripts/suites-vm.mjs start` or `stop` | By hand. A stop also starts again what was paused. |
| `node scripts/suites-vm.mjs status` | State and available memory, as JSON. |

To make it the test machine of the queue, the suites and the skills: add the alias to `~/.ssh/config`, then set `"host": "noyau@noyau-tests"` and `"onDemand": true` in `~/.config/noyau/suites.json`. Nothing else holds an address. The alias goes through `scripts/test-vm/connect.sh`, which finds the installed Node by itself.

This machine has no job queue: `suites.mjs status`, `enqueue`, `cancel`, `results` and `install` say so and start nothing. Nor does it run main at night: the merge gate has already tested every commit of main.

## Before and during a run

- Not started under 14 GB of available memory: it waits up to 15 minutes, then refuses.
- The machine runs at low priority (nice 10), with at most 10 processors and 10 GB (`scripts/test-vm/lima.yaml`).
- What it can take is written in the machine, in `/etc/environment`: 8 e2e workers, and the gate's full e2e in 4 parts with new browsers each (`NOYAU_SUITES_WORKERS`, `NOYAU_SUITES_PARTS`). A selection of specs gets one part per 120 files. The unit tests take 16 files at once (`NOYAU_SUITES_UNIT_WORKERS`), those of the export 5, beside the specs (`NOYAU_SUITES_EXPORT_WORKERS`). Measured on 2027-01-01, three green runs in a row: 232 to 235 s in all, lowest memory 2,281 MB when nothing else runs; with 12 and 3, 305 s.
- Each gate, proof and `suites-vm.mjs run` ends with the lowest memory the machine had left and its highest swap (`memory` in `verdict.json`): a pass also shows its margin. A gate or proof also gives the time of that lowest memory, and `otherRuns`: the folders where something else ran meanwhile, with their highest memory. Processes of the browser tests' own group are not counted there.
- `suites.mjs shell` puts a heavy command (`npm test`, build, install, Playwright, `smoke.mjs`) under the machine's lock by itself, and leaves the others alone.
- With `onDemand`, the queue and the deploy wait up to 20 minutes for it to start.
- Every 2 s a watcher reads memory, swap and the live server's response time. It stops the machine under 3.5 GB available (the live server puts idle agents to sleep under 2.5 GB), on new swap, or when an answer takes over five times its usual time for 30 s. Samples: `~/.lima-tests/samples.jsonl`; reasons: `~/.lima-tests/test-vm.log`.
- It also stops the machine 2 minutes after the last connection, so a killed run leaves nothing. launchd starts the watcher again if it is killed. Work left running without a connection is stopped too.
- `~/.config/noyau/test-vm.json`, optional: `pause` (launchd labels stopped during a run and always started again), `liveUrls` (what must stay fast).

## Who runs when

| Run | Waits for | Started with |
|---|---|---|
| Proof or gate | The heavy run or the two small runs under way, then up to 3 minutes for each light one | `merge-queue.mjs` |
| Heavy: `npm test`, build, install, Playwright, `smoke.mjs`, any shell script file | Proofs, then its turn, one at a time | `suites.mjs shell`, `suites-vm.mjs run` |
| Small: a heavy run that starts only `npm ci`, builds, `smoke.mjs`, named unit test files (4 at once) and at most 12 named specs with `--workers=1` to `4`. Recognized by itself, nothing to declare | Proofs, then its turn, then one of 2 places; the other small run when it uses the same folder or the same `PW_PORT`, or when less than 5 GB is free | `suites.mjs shell`, `suites-vm.mjs run` |
| Batch: a heavy run that the batch being landed waits for (the iPhone tests of a batch, for one), asked for by the integrator or the coordinator | Proofs and the heavy run under way, then goes before every other heavy run. 60 minutes at most, like them | `suites.mjs shell --batch`, `suites-vm.mjs run --batch --` |
| Light: 1 or 2 Playwright workers, `smoke.mjs`, or unit test files named one by one (`npm test -- a.test.js`; from three files on, with `--test-concurrency=2`), declared with `--light`, 10 minutes at most | Proofs, one of 2 places, 4 GB of available memory in the machine, and the end of a heavy run that tests more than 48 files; its message says which | `suites.mjs shell --light`, `suites-vm.mjs run --light --` |
| Reading files, copying screenshots | Nothing | `suites.mjs shell`, `suites-vm.mjs run` |

To be recognized as small, write the commands out, go once into the run's own folder (`cd ~/ci-mine`), and give Playwright its spec files and its workers. Anything else runs alone: a script file, a whole suite, two folders, a part sent to the background. Without a `PW_PORT`, a small run gets one of its own (4601 or 4602). Runs started by older branches stay alone, on either side.

`node scripts/suites.mjs line` shows what runs, what waits and since when, at once and without starting a stopped machine.

The places are kernel locks in the account's home (`scripts/machine-lock.mjs`): they go with their process, so a killed proof blocks nobody. A run of the merge queue holds one place for all its gates. Ending a command on this side (Ctrl+C, a closed terminal, a killed task) also ends it in the machine, waiting or running. A command that takes `~/.suite.lock` from a script file, or over its own ssh connection, does not let a proof pass.

Two small runs side by side, 01/01/2027, two branches, three runs of each, same results everywhere:

| Runs | Alone | Side by side | Lowest memory left in the machine |
|---|---|---|---|
| 3 specs, 4 workers, beside the same | 24.6 s | 25.0 s | 3,813 MB |
| Build and smoke, beside 3 specs | 6.7 s | 6.7 to 8.3 s | 5,415 MB |
| Six runs asked for together (2 builds with smoke, 3 of specs, 1 proof) | 97 s, longest wait 93 s | 74 s, longest wait 63 s | 5,088 MB |

## Workers

Every app spec in 4 parts, about 2,777 tests, 30/12/2026, machine of 10 GB. The live server answered 95 % of requests within 7 ms in both.

| Workers | Time | Lowest memory left in the machine |
|---|---|---|
| 8 (kept) | 21 min 32 s | 1,780 MB |
| 10 | 19 min 21 s | 888 MB, too close to the end: there is no swap. About 20 idle programs left by earlier tests were still running: measure again now that the clean-up stops them. |

A heavy run is stopped after 60 minutes, with a message and exit code 124: one stuck in a test once held the machine for two and a half hours. A proof or a gate has no such limit.

In a heavy run, `npm ci` is skipped when the folder's last one had the same lock file, `package.json`, options and Node, and no package was added, removed or updated since (a file edited by hand inside a package is not seen). It says so; deleting `node_modules/.noyau-npm-ci` forces it. An option it does not know, or a shell other than bash, installs as usual.

By hand, `npm test` and its run on the export wait for each other (`scripts/run-tests.mjs`). The gate runs them in two waves.

Start a test with `npm test -- <file>`, not `node --test <file>`: the first gives the run a tmux of its own, and Noyau's code refuses the machine's tmux in a test without one.

## Isolation

The machine runs code from every branch, so it must not reach anything of the Mac.

| Barrier | What it stops |
|---|---|
| No shared folder, no port forwarded, no ssh agent | the home folder, the secrets |
| `hostLoopback: false` (Lima) | the ports of the Mac's own address, databases included |
| `scripts/test-vm/host.sb`, a macOS sandbox on the process that carries the network | the Mac under its other addresses, and everything but web ports elsewhere; root inside the machine cannot lift it |
| Firewall inside the machine, test account without sudo | the local network |
| Group `noyau-offline`, under which every Playwright command runs (`e2e/helpers/offline.mjs`) | any real site: specs, browsers and the programs they start only reach the machine itself |

Each start tests the sandbox in both directions and refuses to go on if the Mac can be reached, or the web cannot. Left open: root inside the machine can open web pages (ports 80 and 443) of the local network; the test account cannot.
