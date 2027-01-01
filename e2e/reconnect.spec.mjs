// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { flakyLink } from "./helpers/flaky-link.mjs";
import { sideBySide } from "./helpers/side-by-side.mjs";

// After any outage the page comes back by itself, without a reload, once the server answers.
const BACK_WITHIN_MS = 10_000;
test.describe.configure({ timeout: 300_000 });

const OUTAGES = [
  { name: "server stalled for two minutes", seconds: 120, break: ({ noyau }) => noyau.pause(), repair: ({ noyau }) => noyau.resume() },
  { name: "link cut without a close", seconds: 40, break: ({ link }) => link.cut(), repair: ({ link }) => link.restore() },
  { name: "server restarted", seconds: 20, break: ({ noyau }) => noyau.halt(), repair: ({ noyau }) => noyau.start(), isSlowRepair: true },
  { name: "tab frozen while the link is lost", seconds: 30,
    break: async ({ link, cdp }) => { link.cut(); await cdp.send("Page.setWebLifecycleState", { state: "frozen" }); },
    repair: async ({ link, cdp }) => { link.restore(); await cdp.send("Page.setWebLifecycleState", { state: "active" }); } },
];

// Each outage has its own server, link and page. They last as long as real ones, side by side.
test("reconnects alone after each kind of outage", async ({ browser }) => {
  await sideBySide(OUTAGES, async (outage) => {
    const noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
    const link = await flakyLink(Number(new URL(noyau.url).port), { isBlackhole: process.env.LINK_BLACKHOLE === "1" });
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
    try {
      await noyau.login(context);
      await noyau.api(context, "PUT", "/api/setup", { completed: true });
      const session = await noyau.createSession(context, "Reconnect");
      await context.addInitScript(() => {
        const Native = window.WebSocket;
        window.__sockets = [];
        window.WebSocket = class extends Native {
          constructor(...args) {
            super(...args);
            const entry = { kind: new URL(args[0], location.href).pathname.split("/")[2], socket: this, heardAt: 0 };
            window.__sockets.push(entry);
            this.addEventListener("message", () => { entry.heardAt = Date.now(); });
          }
        };
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      let loads = 0; let readAt = 0;
      page.on("load", () => { loads += 1; });
      page.on("response", (response) => { if (response.ok() && response.url().endsWith("/api/sessions")) readAt = Date.now(); });
      await page.goto(`https://127.0.0.1:${link.port}/?session=${session}`);
      const heardSince = (since) => page.evaluate((at) => window.__sockets.filter((item) => item.socket.readyState === 1 && item.heardAt >= at).map((item) => item.kind).sort(), since);
      await expect.poll(() => heardSince(0), { timeout: 30_000 }).toEqual(["session-changes", "terminal"]);
      await page.waitForTimeout(3_000);

      await outage.break({ noyau, link, cdp });
      await page.waitForTimeout(outage.seconds * 1000);
      let backAt = Date.now();
      await outage.repair({ noyau, link, cdp });
      if (outage.isSlowRepair) backAt = Date.now();
      await expect.poll(async () => [...await heardSince(backAt), readAt >= backAt && "sessions"], { timeout: BACK_WITHIN_MS, intervals: [200] }).toEqual(["session-changes", "terminal", "sessions"]);
      test.info().annotations.push({ type: "back", description: `${outage.name}: ${Date.now() - backAt} ms` });
      console.log(`${outage.name}: back after ${Date.now() - backAt} ms`);

      // One socket of each kind, however many attempts the outage took.
      await page.waitForTimeout(6_000);
      expect(await page.evaluate(() => window.__sockets.filter((item) => item.socket.readyState <= 1).map((item) => item.kind).sort())).toEqual(["session-changes", "terminal"]);
      expect(loads).toBe(1);
      await expect(page.locator(".nysl")).toHaveCount(0);
    } finally {
      await context.close(); link.close(); await noyau.stop();
    }
  }, (outage) => outage.name);
});
