# Computer-control reliability bench

`bench.mjs` runs ten end-to-end scenarios (two Chrome windows, no Chrome, native select + custom dropdown, multi-step form,
long text in a rich composer, layout shift under the target, vault sign-in with the approval card, captcha hand-off, a person
taking over midway, File > New in a native application) against local fake sites, on whatever desktop it is started on. A run
counts only if its final check passes: the site received everything the scenario had to do, once, without a needless ask to a
person. A failure is reported with its step, its cause and the page shown. Target: 9/10 per scenario.

An OS brings its own runner in `scripts/computer-bench/<os>/` that prepares a desktop, then starts `node bench.mjs [--runs N] [--only name] [--probe]`:

| Env | Meaning |
|---|---|
| `CHROME_BIN` | browser binary (default `google-chrome`) |
| `BENCH_HELPERS` | module exporting `killBrowsers(marker)` and `cleanProfile(directory)` (default `helpers-unix.mjs`; Windows brings its own) |
| `BENCH_PORT` | port of the fake sites (default 4701) |
| `BENCH_NATIVE_APP` | `command\|menu\|entry` of another application for the native scenario (default `native-app.py`, GTK 3, Linux only) |
| `BENCH_OUT` | folder for `bench-results.json` |

The screen driver is `pickDriver()` (drivers/ folder), so the runner must give the process the environment its driver needs. The
driver must implement the optional `chromeWindows()` and `readPage()` (see `apps/server/screen-control/drivers/README.md`).
Linux: `run-bench.sh` (one desktop: Xvfb, jwm, AT-SPI) and `run-bench-chunked.sh` (fresh desktop every 3 runs, because
AT-SPI loses Chrome after about five killed processes in one session).

On Linux the bench starts its throwaway Chrome with `--password-store=basic`: its private session has no password store, and Chrome
would wait 25 s for one at every start. Never use that flag on a person's own Chrome: their saved passwords and cookies can become
unreadable. The first "no Chrome running" run of each group starts without it, as people do.

The second one is `run-chunks.mjs` (options `--out`, `--only`, `--lock`, `--pause`, `--stop-file`). It writes each result at once in
`<out>/runs.jsonl` and the totals in `<out>/report.json`. Started again with the same `--out`, it only does the missing runs. A run
that left no result counts as a failure, and results of two versions are never added up (`BENCH_VERSION` for a copy without Git).
