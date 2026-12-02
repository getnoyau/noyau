#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// npm test : node --test avec un TMPDIR propre à la passe, supprimé à la fin (les tests laissaient des milliers de dossiers dans /tmp).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-test-run-"));
const result = spawnSync(process.execPath, ["--test", ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, TMPDIR: tmp } });
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(result.status ?? 1);
