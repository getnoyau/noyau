# Nightly endurance

The scheduled Linux workflow starts a disposable production-mode server and five fake agents in an isolated home, data directory and tmux socket. After a ten-second warm-up, it samples the server's RSS and open file descriptors every 30 seconds for 30 minutes while polling sessions and checking that the agent panes remain alive. The JSON report is uploaded even when the test fails.

The job fails if RSS increases by more than 256 MiB from the first to the final sample, if descriptors increase by more than 20, or if the least-squares RSS slope over the second half exceeds 3 MiB/minute. These are conservative regression guards, not absolute capacity limits; inspect the samples before changing them. Startup, API, agent, sampling, and cleanup errors also fail the job.

For a local short smoke test, build first and use free, isolated ports (this is not a substitute for the full 30-minute measurement):

```sh
npm run build
PERF_PORT=5380 ENDURANCE_SECONDS=30 ENDURANCE_INTERVAL_SECONDS=10 ENDURANCE_REPORT=/tmp/endurance-report.json node scripts/perf/endurance.mjs
```

Linux, `tmux`, `ss`, and `/proc` are required. The optional `ENDURANCE_AGENTS` changes the fake agent count for experiments. The scheduled job always uses the defaults.
