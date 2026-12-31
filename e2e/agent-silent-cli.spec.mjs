// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Every other spec uses a fake CLI that shows its interface at once. Here it never does: the creation waits for it (watchLaunch in
// apps/server/tmux.js), then gives the agent as started, without an error.
test("an agent whose CLI shows nothing is created once the wait for its interface ends", async ({ browser }) => {
  test.setTimeout(120_000);
  const noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\n[ \"$1\" = --version ] && { echo \"9.9.9 (fake)\"; exit 0; }\nexec cat\n" });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    await noyau.login(context);
    const startedAt = Date.now();
    const { agent, launchError } = await noyau.api(context, "POST", "/api/agent-tools/agents/create", { name: "Silent", assistant: "claude", engineStrict: true, cwd: noyau.directory });
    expect(Date.now() - startedAt).toBeGreaterThan(14_000);
    expect(launchError ?? null).toBeNull();
    const { sessions } = await noyau.api(context, "GET", "/api/sessions");
    expect(sessions.find((session) => session.id === agent.sessionId)).toMatchObject({ name: "Silent", assistant: "claude" });
  } finally { await noyau.stop(); }
});
