// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const script = await readFile(new URL("../install.ps1", import.meta.url));

test("Windows PowerShell 5.1 reads the installer as UTF-8", () => {
  assert.deepEqual([...script.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});

test("a failed installer download cannot report success to WSL", () => {
  const command = script.toString("utf8").match(/\$runInstall = "([^"\n]+)"/)?.[1];
  assert.ok(command);
  const failed = spawnSync("bash", ["-c", `curl() { return 22; }; ${command}`], { encoding: "utf8" });
  assert.equal(failed.status, 22);
});

test("unattended installs can pick the engines, and only safe values reach bash", () => {
  const text = script.toString("utf8");
  assert.match(text, /\$env:NOYAU_ENGINES -match '\^\[a-z,\]\+\$'/);
  assert.match(text, /NOYAU_ENGINES='\$Engines' bash -s/);
});

test("the logon task uses the token identity, not USERDOMAIN (WORKGROUP over SSH)", () => {
  const text = script.toString("utf8");
  assert.match(text, /-AtLogOn -User \(\[Security\.Principal\.WindowsIdentity\]::GetCurrent\(\)\.Name\)/);
  assert.doesNotMatch(text, /\$env:USERDOMAIN/);
});

test("matrix isolates host ports, the Compose container and its local registry", async () => {
  const matrix = await readFile(new URL("./run.sh", import.meta.url), "utf8");
  assert.match(matrix, /127\.0\.0\.1:5346:4242/);
  assert.match(matrix, /NOYAU_PORT=5341 NOYAU_HTTPS_PORT=5342/);
  assert.match(matrix, /container_name: noyau-matrix-%s/);
  assert.match(matrix, /--name "noyau-matrix-registry-\$ID"/);
  assert.doesNotMatch(matrix, /127\.0\.0\.1::4242|127\.0\.0\.1:14242/);
});
