// SPDX-License-Identifier: AGPL-3.0-only
// Real isolated server: a member on the Console key mode gets a broker capability, never the owner's credential files.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { bwrapAvailable } from "./sandbox.js";
import { hasTmux, startServer } from "./test-support/real-server.js";

const exec = promisify(execFile);
// Test-only value in the Console key format; never a real key.
const KEY = `sk-ant-api03-${"t".repeat(36)}wxyz`;

test("mode clé API : l'agent d'un membre reçoit une capacité du courtier, sans les identifiants du propriétaire, révoquée au changement de mode", { skip: (!hasTmux && "tmux absent") || (!bwrapAvailable() && "bwrap indisponible"), timeout: 180_000 }, async (t) => {
  let fakeClaude;
  const server = await startServer(t, {
    async prepare({ dir, data }) {
      fakeClaude = path.join(dir, "claude");
      await fs.writeFile(fakeClaude, "#!/bin/sh\nexec sh\n", { mode: 0o755 });
      await fs.mkdir(path.join(dir, "home", ".claude"), { recursive: true });
      await fs.writeFile(path.join(dir, "home", ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "owner-test-token" } }), { mode: 0o600 });
      await fs.writeFile(path.join(dir, "home", ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, oauthAccount: { emailAddress: "owner@example.test" } }));
      const profiles = JSON.parse(await fs.readFile(path.join(data, "profiles.json"), "utf8"));
      profiles.sam.grants = { agents: true };
      await fs.writeFile(path.join(data, "profiles.json"), JSON.stringify(profiles));
    },
    env: { get CLAUDE_BIN() { return fakeClaude; } },
  });
  assert.equal((await server.alex("PUT", "/api/admin/settings", { json: { apiKey: KEY, memberAccess: "apiKey" } })).status, 200);
  const tmux = async (...args) => (await exec("tmux", args, { env: { PATH: process.env.PATH, TMUX_TMPDIR: path.join(server.dir, "tmux") } })).stdout;
  const created = await server.sam("POST", "/api/sessions", { json: { name: "Agent Sam", assistant: "claude" } });
  assert.equal(created.status < 300, true, JSON.stringify(created.data));
  const id = created.data.session?.id || created.data.id;
  let mark = 0;
  const probe = async (command) => {
    mark += 1;
    await tmux("send-keys", "-t", `=${id}:0.0`, "-l", `${command}; echo FIN-${mark}-$((6*7))`);
    await tmux("send-keys", "-t", `=${id}:0.0`, "Enter");
    let screen = "";
    for (let i = 0; i < 60 && !screen.includes(`FIN-${mark}-42`); i += 1) { await new Promise((resolve) => setTimeout(resolve, 250)); screen = await tmux("capture-pane", "-p", "-J", "-S", "-200", "-t", `=${id}:0.0`); }
    return screen;
  };
  for (let i = 0; i < 40 && !(await tmux("capture-pane", "-p", "-t", `=${id}:0.0`).catch(() => "")).trim(); i += 1) await new Promise((resolve) => setTimeout(resolve, 250));
  const call = `curl -s -o /dev/null -w "HTTP-%{http_code}\\n" -H "authorization: Bearer $ANTHROPIC_AUTH_TOKEN" "$ANTHROPIC_BASE_URL/v1/models"`;
  const screen = await probe(`echo "BASE-$ANTHROPIC_BASE_URL"; echo "CAP-$(printf %s "$ANTHROPIC_AUTH_TOKEN" | cut -c1-4)"; test -r "$HOME/.claude/.credentials.json" && echo CREDS-VISIBLE || echo CREDS-HIDDEN; grep -c owner@example.test "$HOME/.claude.json" || true; ${call}`);
  assert.match(screen, /^BASE-http:\/\/127\.0\.0\.1:\d+$/m, screen);
  assert.match(screen, /^CAP-nyb_$/m, screen);
  assert.match(screen, /^CREDS-HIDDEN$/m, screen);
  assert.match(screen, /^0$/m, "the owner's account identity is not seeded");
  assert.match(screen, /^HTTP-404$/m, "a valid capability, refused route");
  assert.equal((await server.alex("PUT", "/api/admin/settings", { json: { memberAccessOverride: { profileId: "sam", mode: "own" } } })).status, 200);
  assert.match(await probe(call), /^HTTP-401$/m, "switching the member's mode revokes access at once");
});
