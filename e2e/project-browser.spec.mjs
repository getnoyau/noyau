// SPDX-License-Identifier: AGPL-3.0-only
// Two projects, each with a browser of its own signed in to its account, answer one after the other on a made-up Instagram, on a real
// screen of their own (Xvfb) with a real Chrome. The person's Chrome is signed in to another account: nothing is ever sent from it.
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { agentToken } from "../apps/server/agent-tokens.js";
import { ACCOUNT_READERS } from "../apps/server/comments/account-readers.js";
import { POSTS, QUESTION, shownName, startSite } from "../apps/server/screen-control/page-contract/site.js";
import { LISTENING_CLI, TOKEN, startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

const exec = promisify(execFile);
const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
test.skip(process.platform !== "linux" || !["Xvfb", "google-chrome", "dbus-daemon", "openssl"].every(has), "needs Xvfb, Chrome, D-Bus and openssl");

const EMAIL = "founder@example.com";
const SCREENSHOT = `import gi, sys
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk
root = Gdk.get_default_root_window()
Gdk.pixbuf_get_from_window(root, 0, 0, root.get_width(), root.get_height()).savev(sys.argv[1], "png", [], [])`;
const ANSWER = "Yes, the desktop app runs on Linux too, with the same features.";

async function startModel() {
  const checked = [];
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    checked.push(body);
    const verdict = Object.fromEntries(["coveredByDocs", "accurate", "helpful", "honestBrandVoice", "safeToAutoAnswer"].map((key) => [key, "yes"]));
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ...verdict, reason: "Covered." }) } }] }));
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  return { checked, url: `http://127.0.0.1:${server.address().port}/v1/chat/completions`, stop: () => server.close() };
}

// Two projects, each with its browser signed in to its account, then what one test does with them.
async function withTwoProjects(browser, info, run) {
  test.setTimeout(300_000);
  const processes = [];
  const start = async (command, args, stream) => {
    const child = spawn(command, args, { env: { ...process.env, XDG_RUNTIME_DIR: info.outputPath("runtime") }, stdio: ["ignore", stream === 1 ? "pipe" : "ignore", "ignore", "pipe"] });
    processes.push(child);
    return String((await once(child.stdio[stream], "data"))[0]).trim();
  };
  const display = `:${await start("Xvfb", ["-displayfd", "3", "-screen", "0", "1280x900x24", "-nolisten", "tcp"], 3)}`;
  const manager = spawn("python3", [path.resolve("e2e/helpers/tiny-window-manager.py")], { env: { ...process.env, DISPLAY: display }, stdio: ["ignore", "pipe", "inherit"] });
  processes.push(manager);
  await once(manager.stdout, "data");
  // A bus of its own that starts the accessibility service: pages are read through it. Chrome is told not to wait for a keyring.
  const runtime = info.outputPath("runtime");
  await fs.mkdir(runtime, { recursive: true, mode: 0o700 });
  const bus = await start("dbus-daemon", ["--session", "--nofork", "--print-address"], 1);
  const [model, site] = [await startModel(), await startSite({ front: "personal" })];
  site.rewrite = true;
  // As on the real site, its settings page does not share the profile's title.
  site.settingsTitle = "Edit profile";
  // What is free on the machine at that moment is not what this spec looks at: other specs run beside it.
  const noyau = await startIsolatedNoyau({ claudeScript: LISTENING_CLI, env: { NOYAU_PROJECT_BROWSER_MIN_FREE_MB: "0", DISPLAY: display, XDG_RUNTIME_DIR: runtime, XAUTHORITY: "/dev/null", XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: null, DBUS_SESSION_BUS_ADDRESS: bus, GTK_USE_PORTAL: "0", NOYAU_LLM_PROXY_URL: model.url } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  const shoot = (name) => exec("python3", ["-c", SCREENSHOT, info.outputPath(`${name}.png`)], { env: { ...process.env, DISPLAY: display } }).catch(() => {});
  try {
    // The person's Chrome, which finds the made-up sites on this machine.
    const wrapper = path.join(noyau.directory, "bin/google-chrome");
    await fs.writeFile(wrapper, `#!/bin/sh\nexec /usr/bin/google-chrome ${site.flags.map((flag) => `'${flag}'`).join(" ")} --window-position=0,0 --window-size=1200,860 "$@"\n`, { mode: 0o700 });
    // The other way to open a page leads to the same Chrome: the system's own would reach the real sites.
    await fs.writeFile(path.join(noyau.directory, "bin/xdg-open"), `#!/bin/sh\nexec '${wrapper}' "$@"\n`, { mode: 0o700 });
    const chromeDir = path.join(noyau.directory, ".config/google-chrome");
    await fs.mkdir(path.join(chromeDir, "Default"), { recursive: true });
    await fs.writeFile(path.join(chromeDir, "First Run"), "");
    await fs.writeFile(path.join(chromeDir, "Local State"), JSON.stringify({ browser: { last_whats_new_version: 9999 }, profile: { info_cache: { Default: { name: "Founder", user_name: EMAIL } } } }));
    await fs.writeFile(path.join(noyau.directory, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: EMAIL } }));
    await fs.writeFile(path.join(noyau.directory, "README.md"), "The Acme desktop app runs on Linux, macOS and Windows.");
    await noyau.login(context);
    await noyau.api(context, "PUT", "/api/screen-control/enabled", { enabled: true });
    const signingKey = (await fs.readFile(path.join(noyau.directory, "signing-key"), "utf8").catch(() => TOKEN)).trim();
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);

    // A project, its agent, its own browser signed in to its account, and its answers allowed in Noyau.
    const prepare = async (name, handle) => {
      const rootPath = path.join(noyau.directory, name);
      await fs.mkdir(rootPath, { recursive: true });
      await fs.writeFile(path.join(rootPath, "README.md"), `The ${name} desktop app runs on Linux, macOS and Windows.`);
      const { project } = await noyau.api(context, "POST", "/api/projects", { name, rootPath });
      const base = `/api/projects/${project.id}`;
      expect((await noyau.api(context, "PUT", `${base}/screen/enabled`, { enabled: true })).enabled).toBe(true);
      expect((await noyau.api(context, "POST", `${base}/browser`, {})).created).toBe(true);
      // Its own tab on the project page, at its address: every network can be signed in to before the project comments anywhere.
      await page.goto(`${noyau.url}/?view=projects&project=${project.id}&tab=browser`);
      for (const network of Object.keys(ACCOUNT_READERS)) await expect(page.getByTestId(`project-browser-${network}`)).toBeEnabled();
      const signIn = async (who) => {
        await noyau.api(context, "POST", `${base}/browser/open`, { network: "instagram" });
        await expect.poll(() => site.visits.length).toBeGreaterThan(0);
        // What the person does in that window: sign in, then close it.
        await exec(wrapper, [`--user-data-dir=${path.join(noyau.directory, "project-browsers", project.id)}`, `https://www.instagram.com/made-up/signin?as=${who}`], { env: { ...process.env, DISPLAY: display, XDG_RUNTIME_DIR: runtime }, timeout: 20_000 }).catch(() => {});
      };
      await signIn(handle);
      const { run } = await noyau.api(context, "POST", `${base}/playbooks`, { playbookId: "useful-comments" });
      await noyau.api(context, "POST", `${base}/playbooks/${run.id}/launch`, { founderLanguage: "fr" });
      const agentId = Object.values((await noyau.api(context, "GET", `${base}/playbooks/${run.id}`)).agentIds)[0];
      await noyau.api(context, "PUT", `/api/sessions/${agentId}/screen/mode`, { mode: "autonomous" });
      await noyau.api(context, "PUT", `${base}/comments/networks/instagram`, { isOn: false, handle });
      await page.goto(`${noyau.url}/?view=playbooks&project=${project.id}&run=${run.id}`);
      const networks = page.getByTestId("comment-networks");
      await networks.getByRole("switch", { name: "Instagram", exact: true }).click();
      await networks.getByRole("checkbox", { name: "Commenter les posts d’autres comptes" }).uncheck();
      await networks.getByRole("checkbox", { name: "Répondre aux commentaires sous nos propres posts" }).check();
      await networks.getByRole("button", { name: /Copier/ }).click();
      await page.getByRole("option", { name: /ordinateur/ }).click();
      await networks.getByRole("checkbox", { name: /j’autorise Noyau à répondre seul/ }).check();
      await networks.getByRole("button", { name: "Activer" }).click();
      await expect.poll(async () => (await noyau.api(context, "GET", `${base}/comments`)).networks.find(({ id }) => id === "instagram").ownMode).toBe("browserAuto");
      // The section itself, at a desk and on a phone.
      const section = page.getByTestId("project-browser");
      for (const [width, theme] of [[1280, "dark"], [390, "light"]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate((next) => { document.documentElement.dataset.theme = next; }, theme);
        await section.evaluate((node) => node.scrollIntoView({ block: "center" }));
        await expect.poll(() => auditUi(page, { scope: '[data-testid="project-browser"]' }), { message: `${name} ${width}` }).toEqual([]);
        await section.screenshot({ path: info.outputPath(`${name}-browser-${width}.png`) });
      }
      await page.setViewportSize({ width: 1280, height: 900 });
      const cli = (script) => (...args) => exec(process.execPath, [path.resolve(`scripts/${script}`), ...args], {
        cwd: rootPath, env: { ...process.env, NOYAU_DATA_DIR: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: agentId, NOYAU_AGENT_TOKEN: agentToken(signingKey, agentId), NODE_TLS_REJECT_UNAUTHORIZED: "0" },
      }).then(({ stdout }) => stdout, (error) => `REFUSED ${error.stderr || error.stdout || error.message}`);
      return { base, signIn, comments: cli("noyau-comments.mjs"), onComputer: cli("noyau-browser.mjs"), onScreen: cli("noyau-screen.mjs") };
    };

    const isDone = async (step) => { const said = await step; expect(said).not.toContain("REFUSED"); return said; };
    const claim = async ({ comments, onComputer }, author, incoming, text) => {
      await isDone(comments("start"));
      await isDone(comments("incoming"));
      await isDone(onComputer("open", POSTS.instagram));
      const prepared = await isDone(comments("answer", "--network", "instagram", "--url", POSTS.instagram, "--author", shownName("instagram", author), "--title", "Version 2 is out", "--incoming", incoming, "--text", text));
      const cardId = /ca_\w+/.exec(prepared)?.[0];
      return { cardId, prepared, said: await comments("claim", cardId) };
    };
    const answerOne = async (project, author, incoming, text) => {
      const { cardId, prepared, said } = await claim(project, author, incoming, text);
      expect(said, prepared).toContain("Our own post, proved by the server");
      await isDone(project.onComputer("open", /^(?:Post URL|Open this address.*?): (https\S+)$/m.exec(said)[1]));
      await isDone(project.onComputer("click", "Reply"));
      const read = await isDone(project.onComputer("read"));
      const place = /@\d+,\d+/.exec(read.split("\n").findLast((line) => line.includes("Add a comment…") && /@\d+,\d+/.test(line)) || "")?.[0];
      expect(place, read).toBeTruthy();
      await isDone(project.onComputer("type", place, text));
      await isDone(project.onComputer("click", "Post"));
      expect(await isDone(project.comments("result", cardId, "sent"))).toContain("sent");
      await isDone(project.onScreen("done"));
    };
    const openPages = async () => JSON.parse(await fs.readFile(path.join(noyau.directory, "screen-control/windows.json"), "utf8")).windows.map(({ url }) => new URL(url).pathname);

    await run({ openPages, first: await prepare("acme", "acme"), second: await prepare("beacon", "beacon"), answerOne, claim, site, shoot });
  } catch (error) {
    await shoot("failure");
    throw error;
  } finally {
    await context.close();
    // The project browsers first, and gone: one still writing would keep the server's folder from being removed.
    const ours = `user-data-dir=${noyau.directory}/`;
    await exec("pkill", ["-f", ours]).catch(() => {});
    await expect.poll(() => exec("pgrep", ["-f", ours]).then(() => "running", () => "gone"), { timeout: 15_000 }).toBe("gone");
    await noyau.stop();
    model.stop();
    await site.stop();
    for (const child of processes.reverse()) child.kill();
  }
}

// Each on a screen of its own, side by side.
test.describe.configure({ mode: "parallel" });
test("a project answers from its own browser and account, beside two others signed in elsewhere", async ({ browser }, info) => {
  await withTwoProjects(browser, info, async ({ first, answerOne, site, shoot, openPages }) => {
    await answerOne(first, "fan_one", QUESTION, ANSWER);
    expect(site.answers.map(({ author }) => author)).toEqual(["acme"]);
    // Done: no page the agent opened stays, the post it typed in included.
    await expect.poll(openPages, { message: "pages that stayed open" }).toEqual([]);
    await shoot("answered");
  });
});

test("another account in the project's browser sends nothing", async ({ browser }, info) => {
  await withTwoProjects(browser, info, async ({ second, claim, site }) => {
    await second.signIn("stranger");
    const wrong = await claim(second, "carl_two", "Good work", "Thank you, the next version is on its way.");
    expect(wrong.said).toContain("This project's browser is signed in to Instagram as stranger");
    expect(site.answers).toEqual([]);
  });
});
