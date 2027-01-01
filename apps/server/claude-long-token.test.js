// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readToken, saveToken, tokenFile, withToken } from "./claude-long-token.js";

const run = promisify(execFile);
const FAKE = `sk-ant-oat01-${"x".repeat(64)}`;
const ID = "claude-0123456789abcdef01234567";
const LOGIN = path.join(import.meta.dirname, "claude-token-login.js");
// The child sees this as its whole job: exit 0 only when the token is in its environment and not in its arguments.
const CHECK = `process.exit(process.env.CLAUDE_CODE_OAUTH_TOKEN === "sk-ant-oat01-" + "x".repeat(64) && !process.argv.join().includes("sk-ant-") ? 0 : 1)`;

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "setup-token-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, ID);
  await fs.mkdir(dir);
  return { root, dir };
}

/** Runs the reconnection with a stand-in for the Claude CLI, and one for Anthropic's answer. */
async function login(root, dir, cli, { status = 200, codes = [], options = [] } = {}) {
  const bin = path.join(root, "cli"), stub = path.join(root, "stub.mjs");
  await fs.writeFile(bin, `#!/bin/sh\n${cli}\n`, { mode: 0o700 });
  await fs.writeFile(stub, `globalThis.fetch = async () => new Response("{}", { status: ${status}, headers: { "anthropic-organization-id": "org-1" } });`);
  const child = run(process.execPath, ["--import", stub, LOGIN, ...options, bin, "auth", "login"], { env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: dir }, timeout: 15_000 });
  // One code per link shown, as a person would paste them.
  child.child.stdout.on("data", (chunk) => { if (String(chunk).includes("Paste code here:")) child.child.stdin.write(`${codes.shift()}\r`); });
  const { stdout, stderr } = await child;
  assert.ok(!`${stdout}${stderr}`.includes("sk-ant-"), "the token is never shown");
  return stdout;
}
const ISSUES = `printf "sk-ant-"; printf "oat01-"; printf "%064d\\n" 0 | tr 0 x`;
const LINK = "https://claude.ai/oauth/authorize?";

test("reconnection: the token is captured, sealed, and never printed", async (t) => {
  const { root, dir } = await fixture(t);
  const output = await login(root, dir, `[ "$1" = setup-token ] || exit 9\necho "${LINK}abc"\nread code\n[ "$code" = "code#1" ] || exit 3\n${ISSUES}`, { codes: ["code#1"] });
  assert.match(output, /authorize\?abc\nPaste code here:/);
  assert.match(output, / saved/);
  const sealed = await fs.readFile(tokenFile(dir), "utf8");
  assert.ok(!sealed.includes("sk-ant-"));
  assert.equal((await fs.stat(tokenFile(dir))).mode & 0o777, 0o600);
  const token = await readToken(dir);
  assert.equal(token.accessToken, FAKE);
  assert.equal(token.organizationId, "org-1");
  assert.equal(Math.round((token.expiresAt - Date.now()) / 86_400_000), 365);
});

const split = ([file, ...args]) => [file, args];

test("the token reaches Claude Code through its environment only", async (t) => {
  const { dir } = await fixture(t);
  assert.deepEqual(withToken(["claude"], dir), ["claude"], "no token: same command");
  await saveToken(dir, FAKE);
  const command = withToken([process.execPath, "-e", CHECK], dir);
  assert.ok(!command.join(" ").includes(FAKE));
  await run(...split(command), { env: { PATH: process.env.PATH } });
});
