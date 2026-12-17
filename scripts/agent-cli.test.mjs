// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const module = path.join(path.dirname(fileURLToPath(import.meta.url)), "agent-cli.mjs");
const run = promisify(execFile);
// Imports agent-cli (with -e, argv has no script path), opens a TLS connection (the moment Node warns), then prints what the CLI would.
const probe = `import { print } from ${JSON.stringify(module)}; import tls from "node:tls";
tls.connect({ port: 9, host: "127.0.0.1" }).on("error", () => {}).destroy();
print({ argv: process.argv.slice(1), env: process.env.NODE_TLS_REJECT_UNAUTHORIZED, nested: { ok: true } });
process.emitWarning("other warnings still show");`;

test("agent CLIs keep TLS verification off for the local server, drop only its warning, and print compact JSON with --json", async () => {
  const pretty = await run(process.execPath, ["--input-type=module", "-e", probe, "--", "list"]);
  assert.doesNotMatch(pretty.stderr, /NODE_TLS_REJECT_UNAUTHORIZED/);
  assert.match(pretty.stderr, /other warnings still show/);
  assert.deepEqual(JSON.parse(pretty.stdout), { argv: ["list"], env: "0", nested: { ok: true } });
  assert.match(pretty.stdout, /\n  "argv"/);
  const compact = await run(process.execPath, ["--input-type=module", "-e", probe, "--", "list", "--json"]);
  assert.equal(compact.stdout, '{"argv":["list"],"env":"0","nested":{"ok":true}}\n');
});
