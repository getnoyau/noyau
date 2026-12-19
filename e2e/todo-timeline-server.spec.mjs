// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

const IDLE_CLI = "#!/bin/sh\n[ \"$1\" = --version ] && echo 2.1.0 && exit\nwhile read line; do :; done\n";

test("on a real server, a bar moved on the timeline keeps its dates after a reload", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: IDLE_CLI });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", timezoneId: "Europe/Paris", viewport: { width: 1280, height: 900 } });
  try {
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const folder = (await noyau.api(context, "POST", "/api/todos/folders", { name: "Roadmap" })).folders.find((item) => item.name === "Roadmap");
    const { todo } = await noyau.api(context, "POST", "/api/todos", { text: "Mobile order", folderId: folder.id, startDate: "2026-11-16", dueDate: "2026-12-13" });
    const { todo: undated } = await noyau.api(context, "POST", "/api/todos", { text: "Gift cards", folderId: folder.id });
    expect(todo).toMatchObject({ startDate: "2026-11-16", dueDate: "2026-12-13" });
    expect(undated.startDate).toBeUndefined();
    const route = `/api/todos/${todo.id}`;
    const saved = async () => {
      const task = (await noyau.api(context, "GET", "/api/todos")).todos.find((item) => item.id === todo.id);
      return [task.startDate || null, task.dueDate || null];
    };

    await expect(noyau.api(context, "PATCH", route, { startDate: "2026-12-20" })).rejects.toThrow(/PATCH .* 4\d\d/);
    expect(await saved()).toEqual(["2026-11-16", "2026-12-13"]);

    const page = await context.newPage();
    await page.goto(`${noyau.url}/?view=todos`);
    await page.locator(".todo-folder-card").filter({ hasText: "Roadmap" }).first().click();
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    const bar = page.locator(".nytl-bar").filter({ hasText: "Mobile order" });
    await bar.focus();
    await page.keyboard.press("PageDown");
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(saved).toEqual(["2026-11-23", "2026-12-21"]);
    await page.reload();
    await expect(bar).toHaveAttribute("aria-label", /Nov 23 – Dec 21/, { timeout: 20_000 });

    // Another view knows only the due date: moved before the start, it takes the start with it.
    await noyau.api(context, "PATCH", route, { dueDate: "2026-11-20" });
    expect(await saved()).toEqual(["2026-11-20", "2026-11-20"]);
    await noyau.api(context, "PATCH", route, { startDate: null });
    expect(await saved()).toEqual([null, "2026-11-20"]);
    const files = (await fs.readdir(noyau.directory, { recursive: true })).filter((name) => name.endsWith(".md"));
    const texts = await Promise.all(files.map((name) => fs.readFile(path.join(noyau.directory, name), "utf8").catch(() => "")));
    expect(texts.filter((text) => text.includes("Mobile order")).length).toBeGreaterThan(0);
    expect(texts.join("\n")).not.toContain("startDate");
  } finally {
    await context.close();
    await noyau.stop();
  }
});
