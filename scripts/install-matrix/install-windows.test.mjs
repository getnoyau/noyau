// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const script = await readFile(new URL("../install.ps1", import.meta.url));

test("Windows PowerShell 5.1 reads the installer as UTF-8", () => {
  assert.deepEqual([...script.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});

test("the logon task uses the token identity, not USERDOMAIN (WORKGROUP over SSH)", () => {
  const text = script.toString("utf8");
  assert.match(text, /-AtLogOn -User \(\[Security\.Principal\.WindowsIdentity\]::GetCurrent\(\)\.Name\)/);
  assert.doesNotMatch(text, /\$env:USERDOMAIN/);
});
