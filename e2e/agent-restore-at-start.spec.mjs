// SPDX-License-Identifier: AGPL-3.0-only
// A reboot loses tmux: the server starts the agents again by itself, at once and not only at the retry one minute later.
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

const CLI = "#!/bin/sh\n[ \"$1\" = --version ] && echo 2.1.0 && exit\nfor a in \"$@\"; do case \"$a\" in --chrome|--no-chrome) echo \"FLAG $a\";; esac; done\necho READY\nwhile read line; do echo \"GOT $line\"; done\n";

test("agents are back as soon as the server is, and the one that uses the screen has no Claude in Chrome", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: CLI });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
    await noyau.login(context);
    const plain = await noyau.createSession(context, "Plain");
    const onScreen = await noyau.createSession(context, "On screen");
    await noyau.halt();
    await noyau.tmux("kill-server").catch(() => {});
    // Written in the file: a test machine without a screen refuses the switch.
    const file = path.join(noyau.directory, "sessions.json");
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    saved[onScreen].screenControl = true;
    await fs.writeFile(file, JSON.stringify(saved));
    await fs.writeFile(path.join(noyau.directory, "features.json"), JSON.stringify({ computerControl: { enabled: true } }));
    await noyau.start();
    for (const id of [plain, onScreen]) await expect.poll(() => noyau.tmux("capture-pane", "-p", "-t", id).catch(() => ""), { timeout: 10_000 }).toContain("READY");
    const { computer } = await noyau.api(context, "GET", "/api/screen-control");
    const flagOf = async (id) => (await noyau.tmux("capture-pane", "-p", "-t", id)).match(/FLAG (\S+)/)?.[1];
    expect(computer.enabled).toBe(true);
    // Without a screen to drive there is nothing to replace it with.
    expect([await flagOf(plain), await flagOf(onScreen)]).toEqual(["--chrome", computer.available ? "--no-chrome" : "--chrome"]);
    for (const entry of Object.values(JSON.parse(await fs.readFile(file, "utf8")))) expect(entry.restoreError || "").toBe("");
  } finally {
    await noyau.stop();
  }
});
