// SPDX-License-Identifier: AGPL-3.0-only
// Two projects, two accounts, one made-up Chrome: the agent's own commands on a real isolated Noyau. No real site and no real browser is driven.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { operateInTab } from "../apps/chrome-extension/src/lend.js";
import { agentToken } from "../apps/server/agent-tokens.js";
import { startFakeChrome } from "./helpers/fake-chrome.mjs";
import { TOKEN, startIsolatedNoyau } from "./isolated-noyau.mjs";

const exec = promisify(execFile);
const AGENT = "#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' \"$line\" >> \"$HOME/agent-input.log\"; done\n";
const TEXTS = ["Running each agent in its own worktree stopped the merge conflicts for us, even with five at once.", "Try a lock file around the test suite: two parallel runs were fighting for the same port on our side."];

// A made-up X: a menu with the accounts signed in, and one in front.
const site = { front: "personal", signedIn: ["personal", "acme", "beacon"] };
function show(url, _chrome, page) {
  const base = [{ tag: "a", label: "Profile", href: `https://x.com/${site.front}` }, { tag: "button", label: `Account menu @${site.front}` }];
  if (!url.startsWith("click:")) return { url, controls: [...base, { tag: "div", label: "Post text" }, { tag: "button", label: "Reply" }] };
  const control = page.controls[Number(url.slice("click:#c".length))];
  if (/^Account menu/.test(control?.label)) return { ...page, controls: [...base, ...site.signedIn.filter((name) => name !== site.front).map((name) => ({ tag: "button", label: `Brand @${name}` }))] };
  const chosen = /^Brand @(\w+)$/.exec(control?.label || "")?.[1];
  if (chosen) site.front = chosen;
  return page;
}

test("two projects comment from one Chrome: each with its account, one after the other, and the first account comes back", async ({ browser }) => {
  test.setTimeout(120_000);
  const noyau = await startIsolatedNoyau({ claudeScript: AGENT });
  let chrome;
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
    await noyau.login(context);
    const signingKey = (await fs.readFile(path.join(noyau.directory, "signing-key"), "utf8").catch(() => TOKEN)).trim();
    const run = (script, agentId, args) => exec(process.execPath, [path.resolve(`scripts/${script}`), ...args], {
      cwd: noyau.directory, env: { ...process.env, NOYAU_DATA_DIR: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: agentId, NOYAU_AGENT_TOKEN: agentToken(signingKey, agentId), NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    }).then(({ stdout }) => stdout, (error) => `REFUSED ${error.stderr || error.stdout || error.message}`);
    const comments = (agentId, ...args) => run("noyau-comments.mjs", agentId, args);
    const chromeOf = (agentId, ...args) => run("noyau-browser.mjs", agentId, args);
    const start = async (name, handle, number) => {
      const { project } = await noyau.api(context, "POST", "/api/projects", { name, rootPath: noyau.directory });
      const base = `/api/projects/${project.id}`;
      const { run: playbook } = await noyau.api(context, "POST", `${base}/playbooks`, { playbookId: "useful-comments" });
      await noyau.api(context, "POST", `${base}/playbooks/${playbook.id}/launch`, { founderLanguage: "en" });
      const agentId = Object.values((await noyau.api(context, "GET", `${base}/playbooks/${playbook.id}`)).agentIds)[0];
      await noyau.api(context, "PUT", `${base}/comments/networks/x`, { isOn: true, handle, mode: "browserAuto", confirmRisk: true, confirmSwitch: true });
      await comments(agentId, "start");
      const url = `https://x.com/someone/status/${number}`;
      const said = await comments(agentId, "propose", "--network", "x", "--url", url, "--author", `author${number}`, "--title", "How do you run several agents?", "--published", new Date(Date.now() - 3_600_000).toISOString(), "--score", "90", "--reason", "A real question", "--text", TEXTS[number - 1]);
      const cardId = /cc_\w+/.exec(said)?.[0];
      expect(cardId, said).toBeTruthy();
      return { agentId, cardId, url, text: TEXTS[number - 1], view: () => noyau.api(context, "GET", `${base}/comments`) };
    };
    const acme = await start("Acme", "acme", 1);
    const beacon = await start("Beacon", "beacon", 2);
    chrome = await startFakeChrome({ noyau, context, show });

    // Both have the site open before anybody claims: a tab left open must not become a way around.
    for (const who of [acme, beacon]) await chromeOf(who.agentId, "open", who.url, "--chrome");
    const claims = await Promise.all([acme, beacon].map((who) => comments(who.agentId, "claim", who.cardId)));
    expect(claims.filter((said) => said.startsWith("Claimed")), claims.join("\n")).toHaveLength(1);
    expect(claims.find((said) => said.startsWith("REFUSED"))).toContain("Another comment is using this site");
    const [first, second, handle] = claims[0].startsWith("Claimed") ? [acme, beacon, "acme"] : [beacon, acme, "beacon"];
    expect(site.front).toBe(handle);
    expect((await second.view()).queue[0].status).toBe("ready");

    // The holder: refused until the server read the account, before the text and again before Send. The other one stays out.
    expect(await chromeOf(second.agentId, "open", second.url, "--chrome")).toContain("in use by another comment");
    for (const step of [["click", "#c3"], ["press", "Enter"], ["type", "#c2", second.text]]) expect(await chromeOf(second.agentId, ...step), step[0]).toContain("in use by another comment");
    await chromeOf(first.agentId, "open", first.url, "--chrome");
    expect(await chromeOf(first.agentId, "press", "h")).toContain("no key is pressed before");
    expect(await chromeOf(first.agentId, "type", "#c2", first.text)).toContain("Read the account first");
    expect(await comments(first.agentId, "account", first.cardId)).toContain(`Right account: ${handle}`);
    expect(await chromeOf(first.agentId, "type", "#c2", first.text)).not.toContain("REFUSED");
    expect(await chromeOf(first.agentId, "click", "#c3")).toContain("Read the account first");
    expect(await comments(first.agentId, "account", first.cardId)).toContain("Right account");
    expect(await chromeOf(first.agentId, "click", "#c3")).not.toContain("REFUSED");
    expect(await comments(first.agentId, "result", first.cardId, "sent")).toContain("sent");
    expect(site.front, "the earlier account is back").toBe("personal");

    // The second one's turn. Somebody changes the account after the text is typed: nothing is sent, the comment waits.
    expect(await comments(second.agentId, "claim", second.cardId)).toContain("Claimed");
    await chromeOf(second.agentId, "open", second.url, "--chrome");
    await comments(second.agentId, "account", second.cardId);
    await chromeOf(second.agentId, "type", "#c2", second.text);
    site.front = "personal";
    const clicks = chrome.log.filter(([kind]) => kind === "click").length;
    expect(await comments(second.agentId, "account", second.cardId)).toContain("Nothing is sent");
    expect(await chromeOf(second.agentId, "click", "#c3")).toContain("nothing is sent");
    expect(chrome.log.filter(([kind]) => kind === "click")).toHaveLength(clicks);
    expect(await comments(second.agentId, "result", second.cardId, "notSent")).toContain("ready");
    const { queue, networks } = await second.view();
    expect([queue[0].status, networks.find(({ id }) => id === "x").setup.state]).toEqual(["ready", "todo"]);
    expect(chrome.log.filter(([kind]) => kind === "type").map(([, target]) => target)).toEqual(["#c2", "#c2"]);
    await context.close();
  } finally {
    chrome?.stop();
    await noyau.stop();
  }
});

test("Noyau for Chrome says which controls are inside an open menu, and a click by place reaches exactly the one chosen", async ({ page }) => {
  await page.setContent(`<main><button data-testid="UserCell" onclick="document.title='followed'">Follow @acme</button><a href="https://x.com/acme">@acme</a></main>
    <div role="menu"><button data-testid="UserCell" onclick="document.title='switched'">Acme @acme</button></div>`);
  const { result } = await page.evaluate(operateInTab, { type: "read" });
  expect(result.controls.map(({ label, inMenu }) => [label, inMenu === true])).toEqual([["Follow @acme", false], ["@acme", false], ["Acme @acme", true]]);
  const { x, y } = result.controls[2].center;
  await page.evaluate(operateInTab, { type: "click", x, y });
  expect(await page.title()).toBe("switched");
});
