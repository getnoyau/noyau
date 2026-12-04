// SPDX-License-Identifier: AGPL-3.0-only
// A file the user attached to a message opens in the same preview as the agent's files.
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

test.describe.configure({ timeout: 180_000 });

test("server: an upload is read back as a preview, without leaving the profile folder", async ({ browser }) => {
  const noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    await noyau.login(context);
    const sessionId = await noyau.createSession(context);
    const page = await context.newPage();
    await page.goto(`${noyau.url}/version.json`);
    const result = await page.evaluate(async (id) => {
      const auth = {};
      const form = new FormData(); form.append("sessionId", id); form.append("file", new Blob(["bonjour"], { type: "text/plain" }), "notes.txt");
      const upload = await (await fetch("/api/uploads/file", { method: "POST", headers: auth, body: form })).json();
      const name = upload.path.split("/").pop();
      const read = await fetch(`/api/uploads/files/${name}?inline=1`, { headers: auth });
      const escape = await fetch("/api/uploads/files/..%2F..%2Fconfig.json", { headers: auth });
      return { path: upload.path, status: read.status, body: await read.text(), disposition: read.headers.get("content-disposition"), escape: escape.status };
    }, sessionId);
    expect(result.path).toMatch(/\/uploads\/profiles\/[\w-]+\/[\w.-]+\.txt$/);
    expect(result).toMatchObject({ status: 200, body: "bonjour", escape: 404 });
    expect(result.disposition).toMatch(/^inline/);
    await context.close();
  } finally { await noyau.stop(); }
});

for (const theme of ["noyau", "light"]) {
  test(`conversation: clicking the sent attachment opens the preview, ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => {
      localStorage.setItem("noyau:profile", "alice"); localStorage.setItem("noyau:theme", value);
      window.fixtureMessages = [{ direction: "in", kind: "founder", text: "Regarde ça\nFichier joint : /home/u/.data/uploads/profiles/alice/noyau-agent-m1a2b3c4-d5e6-mx2anitu-e2e364-photo.png", at: Date.now() }];
    }, theme);
    await page.goto("/e2e/agent-conversation.html");
    await page.addStyleTag({ path: "apps/web/src/styles.css" });
    const chip = page.locator(".agent-chat-sent-file button", { hasText: "photo.png" });
    await expect(chip).toBeVisible();
    expect(await auditUi(page, { scope: ".agent-chat-sent-files" })).toEqual([]);
    await chip.click();
    await expect(page.locator(".project-file-preview-modal .ny-modal-head")).toContainText("photo.png");
  });
}
