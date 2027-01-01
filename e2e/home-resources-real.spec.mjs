// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// The resources card on a real server: its figures come from this machine, and an agent's processes are one line.
// The agents have their line whatever else runs on the machine, other copies of this test included: their figure counts this server's only.
// The agent keeps 600 MB, far more than an idle one, so that the figure can only be its own.
// Only the agent does: the server also starts this CLI to ask it things ("auth status", "app-server"), and three times 600 MB at once
// took the test machine down to 340 MB and crashed the page of another test.
const CLI = `#!${process.execPath}
if (process.argv.includes("--version")) { console.log("9.9.9 (fake)"); process.exit(0); }
if (!/^[a-z]/.test(process.argv[2] || "")) {
  globalThis.kept = Buffer.alloc(600 * 1024 * 1024, 1);
  require("node:fs").writeFileSync(process.env.HOME + "/agent-rss-mb", String(Math.round(process.memoryUsage().rss / 1024 / 1024)));
}
console.log("? for shortcuts");
process.stdin.resume();
`;

test("real figures, the agents on one line, and the first point of the last hour", async ({ browser }) => {
  test.setTimeout(120_000);
  const noyau = await startIsolatedNoyau({ claudeScript: CLI, env: { NOYAU_MEMORY_GUARD: "on" } });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 }, locale: "en-US" });
    await noyau.login(context);
    await noyau.api(context, "PUT", "/api/setup", { completed: true });
    await noyau.api(context, "POST", "/api/sessions", { name: "Painter", assistant: "claude", cwd: noyau.directory });
    const read = () => noyau.api(context, "GET", "/api/system/resources");
    await expect.poll(async () => (await read()).consumers.find((entry) => entry.kind === "agents")?.rssMb || 0, { timeout: 40_000 }).toBeGreaterThan(550);
    const ownMb = Number(await fs.readFile(path.join(noyau.directory, "agent-rss-mb"), "utf8"));
    await expect.poll(async () => (await read()).memoryHistory.length, { timeout: 40_000 }).toBeGreaterThan(0);
    const snapshot = await read();
    const agents = snapshot.consumers.find((entry) => entry.kind === "agents");
    expect(Math.abs(agents.rssMb - ownMb), `shown ${agents.rssMb} MB, the agent's own ${ownMb} MB`).toBeLessThan(100);
    expect(snapshot.consumers.length).toBeLessThanOrEqual(3);
    expect(Math.abs(snapshot.memoryHistory.at(-1).percent - snapshot.memory.percent)).toBeLessThan(25);

    const page = await context.newPage();
    await page.goto(`${noyau.url}/?lang=en`);
    const card = page.locator(".resources-panel:visible");
    await expect(card.locator(".nyres-consumers")).toContainText("Noyau agents");
    await expect(card.locator(".nyres-tile").nth(1)).toContainText(/\d+%.*(GB|Go) of .*(GB|Go)/);
    expect(await auditUi(page, { scope: ".resources-panel" })).toEqual([]);
    await page.screenshot({ path: shotPath("home-resources-real.png") });
  } finally {
    await noyau.stop();
  }
});
