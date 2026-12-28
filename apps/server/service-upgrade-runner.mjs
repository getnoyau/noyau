// SPDX-License-Identifier: AGPL-3.0-only
// Runs apart from the server it restarts (see platform/service-upgrade.js). Usage: node service-upgrade-runner.mjs <JSON task>.
import { upgradeService } from "./platform/service-upgrade.js";
import { versionProbe } from "./release-update.js";

const job = JSON.parse(process.argv[2]);
const state = await upgradeService({ ...job, probe: versionProbe({ port: job.port, host: job.host }) });
process.exitCode = state === "done" ? 0 : 1;
