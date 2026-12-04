#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Launchers written by earlier installers call this path: the CLI now lives in apps/server/bin.
import { main } from "../apps/server/bin/noyau.mjs";

main().then((code) => { if (code !== null) process.exitCode = code; }, (error) => { console.error(`noyau : ${error.message}`); process.exitCode = 1; });
