# Computer-control reliability bench

`bench.mjs` runs eight end-to-end scenarios (two Chrome windows, no Chrome, native select + custom dropdown, multi-step form,
long text in a rich composer, layout shift under the target, vault sign-in with the approval card, captcha hand-off) against local fake sites, on whatever desktop it is started on. A run
counts only if its final check passes; target 9/10 per scenario.

An OS brings its own runner in `scripts/computer-bench/<os>/` that prepares a desktop, then starts `node bench.mjs [--runs N] [--only name] [--probe]`:

| Env | Meaning |
|---|---|
| `CHROME_BIN` | browser binary (default `google-chrome`) |
| `BENCH_HELPERS` | module exporting `killBrowsers(marker)` and `cleanProfile(directory)` (default `helpers-unix.mjs`; Windows brings its own) |
| `BENCH_PORT` | port of the fake sites (default 4701) |
| `BENCH_OUT` | folder for `bench-results.json` |

The screen driver is `pickDriver()` (drivers/ folder), so the runner must give the process the environment its driver needs. The
driver must implement the optional `chromeWindows()` and `readPage()` (see `apps/server/screen-control/drivers/README.md`).
Linux: `run-bench.sh` (one desktop: Xvfb, jwm, AT-SPI) and `run-bench-chunked.sh` (fresh desktop every 3 runs, because
AT-SPI loses Chrome after about five killed processes in one session).
