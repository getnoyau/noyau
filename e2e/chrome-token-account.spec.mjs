// SPDX-License-Identifier: AGPL-3.0-only
// Claude in Chrome needs the usual Claude sign-in: an account on a long-lived token starts without it and is told what to use instead.
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { saveToken } from "../apps/server/claude-long-token.js";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

const CLI = "#!/bin/sh\n[ \"$1\" = --version ] && echo 2.1.0 && exit\nprintf '%s\\n' \"$@\" > \"$HOME/args-$NOYAU_SESSION_ID.txt\"\necho READY\nwhile read line; do echo \"GOT $line\"; done\n";

async function accountFolder(directory, id) {
  for (const entry of await fs.readdir(directory, { recursive: true, withFileTypes: true })) if (entry.isDirectory() && entry.name === id) return path.join(entry.parentPath, entry.name);
  throw new Error(`No folder for account ${id}`);
}

test("a long-lived sign-in starts without Claude in Chrome and gets the reason, the usual one keeps it", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: CLI });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
    await noyau.login(context);
    // One account, before and after its token: with two, Noyau chooses which one a new agent runs on.
    const { account } = await noyau.api(context, "POST", "/api/claude-accounts", { name: "Work" });
    const start = async (name) => {
      const id = await noyau.createSession(context, name);
      const file = path.join(noyau.directory, `args-${id}.txt`);
      await expect.poll(() => fs.readFile(file, "utf8").catch(() => ""), { timeout: 15_000 }).toContain("[noyau:memory]");
      return { id, args: await fs.readFile(file, "utf8") };
    };
    const chrome = async () => {
      const { engines } = await noyau.api(context, "GET", "/api/chrome-agents");
      return engines.find((engine) => engine.id === "claude").accounts.find((entry) => entry.id === account.id).chrome;
    };
    const usual = await start("Usual");
    expect(["ready", "signedOut"], "never blamed on its kind of sign-in").toContain(await chrome());
    await saveToken(await accountFolder(noyau.directory, account.id), "dummy-token");
    expect(await chrome()).toBe("longSignIn");
    const token = await start("Token");

    expect(token.args.split("\n")).not.toContain("--chrome");
    expect(token.args).toContain("Claude in Chrome does not work with this Claude account's long-lived sign-in");
    expect(token.args).not.toContain("chrome --wait");
    expect(usual.args.split("\n")).toContain("--chrome");
    expect(usual.args).toContain("chrome --wait");

    const answer = await noyau.api(context, "POST", "/api/agent-tools/chrome", { callerSessionId: token.id, action: "acquire" });
    expect([answer.ok, answer.isUnsupported]).toEqual([false, true]);
    expect(answer.next.join(" ")).toContain("noyau-browser open <url> --chrome");
  } finally {
    await noyau.stop();
  }
});
