// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const SCRIPT = path.join(import.meta.dirname, "deploy-site.mjs");

// The first thing a deployment does is read its token: this stand-in for cv-secret notes the call and gives nothing.
function deploySite(t, ...args) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-deploy-site-"));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const calls = path.join(bin, "calls");
  fs.writeFileSync(path.join(bin, "cv-secret"), `#!/bin/sh\necho "$@" >> "${calls}"\nexit 1\n`, { mode: 0o755 });
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  return { status, stdout, stderr, hasStarted: fs.existsSync(calls) };
}

test("deploy-site: an unknown option, a stray word or a missing value never starts a deployment", (t) => {
  for (const args of [["--opne"], ["--open", "--dry-run"], ["open"], ["--preview"], ["--preview", "Not Valid"], ["--dist"], ["--dist", ""], ["--open=yes"]]) {
    const result = deploySite(t, ...args);
    assert.notEqual(result.status, 0, args.join(" "));
    assert.equal(result.hasStarted, false, args.join(" "));
  }
  assert.match(deploySite(t, "--opne").stderr, /--opne[\s\S]*Usage:/);
});

test("deploy-site: --help only prints the options", (t) => {
  for (const option of ["--help", "-h"]) {
    const result = deploySite(t, option, "--open");
    assert.deepEqual([result.status, result.hasStarted], [0, false]);
    assert.match(result.stdout, /--open.*--preview.*--dist/);
  }
});

test("deploy-site: the known options still reach the deployment", (t) => {
  for (const args of [[], ["--open"], ["--preview", "premium"]]) assert.equal(deploySite(t, ...args).hasStarted, true, args.join(" "));
});
