// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { mcpSignInPending } from "./mcp-oauth.js";

test("mcpSignInPending detects MCP local OAuth redirects and ignores Codex OpenAI login and old scrollback", () => {
  assert.equal(
    mcpSignInPending("Open https://mcp.example.com/oauth?redirect_uri=http%3A%2F%2Flocalhost%3A4321%2Fcallback"),
    true,
  );
  assert.equal(
    mcpSignInPending("https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&originator=codex-tui"),
    false,
  );
  assert.equal(
    mcpSignInPending("redirect_uri=http://localhost:4321/callback in prose"),
    false,
  );
  assert.equal(
    mcpSignInPending("https://mcp.example.com/oauth?redirect_uri=http://localhost:4321/callback\n" + "done\n".repeat(25)),
    false,
  );
});
