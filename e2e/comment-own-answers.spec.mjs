// SPDX-License-Identifier: AGPL-3.0-only
// Answers under our own posts from the person's computer, without an API: the settings in Noyau, then the agent's own commands on a real
// screen of their own (Xvfb), with a real Chrome on made-up YouTube, Instagram, TikTok and Threads pages. No real site and no account is reached.
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { agentToken } from "../apps/server/agent-tokens.js";
import { COMMENTS, POSTS, QUESTION, TITLES, commentPath, shownName, startSite } from "../apps/server/screen-control/page-contract/site.js";
import { TOKEN, startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

const exec = promisify(execFile);
const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
test.skip(process.platform !== "linux" || !["Xvfb", "google-chrome", "dbus-daemon", "openssl"].every(has), "needs Xvfb, Chrome, D-Bus and openssl");

const EMAIL = "founder@example.com";
const AGENT = "#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' \"$line\" >> \"$HOME/agent-input.log\"; done\n";
const SCREENSHOT = `import gi, sys
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk
root = Gdk.get_default_root_window()
Gdk.pixbuf_get_from_window(root, 0, 0, root.get_width(), root.get_height()).savev(sys.argv[1], "png", [], [])`;
const ANSWER = "Yes, the desktop app runs on Linux too, with the same features.";
const THANKS = "Thank you, the next version is on its way.";
const at = (author) => COMMENTS.findIndex((comment) => comment.author === author);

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

// Each on a screen of its own, side by side.
test.describe.configure({ mode: "parallel" });
for (const network of Object.keys(POSTS)) test(`own answers on the screen, ${network}: allowed in Noyau, under the right comment, once, and held back by a Stop or another account`, async ({ browser }, info) => {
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
  const [model, site] = [await startModel(), await startSite()];
  const noyau = await startIsolatedNoyau({ claudeScript: AGENT, env: { DISPLAY: display, XDG_RUNTIME_DIR: runtime, XAUTHORITY: "/dev/null", XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: null, DBUS_SESSION_BUS_ADDRESS: bus, GTK_USE_PORTAL: "0", NOYAU_LLM_PROXY_URL: model.url } });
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
    const { project } = await noyau.api(context, "POST", "/api/projects", { name: "Acme", rootPath: noyau.directory });
    const base = `/api/projects/${project.id}`;
    expect((await noyau.api(context, "PUT", `${base}/screen/enabled`, { enabled: true })).enabled).toBe(true);
    const { run } = await noyau.api(context, "POST", `${base}/playbooks`, { playbookId: "useful-comments" });
    await noyau.api(context, "POST", `${base}/playbooks/${run.id}/launch`, { founderLanguage: "fr" });
    const agentId = Object.values((await noyau.api(context, "GET", `${base}/playbooks/${run.id}`)).agentIds)[0];
    await noyau.api(context, "PUT", `/api/sessions/${agentId}/screen/mode`, { mode: "autonomous" });
    const signingKey = (await fs.readFile(path.join(noyau.directory, "signing-key"), "utf8").catch(() => TOKEN)).trim();
    const cli = (script) => (...args) => exec(process.execPath, [path.resolve(`scripts/${script}`), ...args], {
      cwd: noyau.directory, env: { ...process.env, NOYAU_DATA_DIR: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: agentId, NOYAU_AGENT_TOKEN: agentToken(signingKey, agentId), NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    }).then(({ stdout }) => stdout, (error) => `REFUSED ${error.stderr || error.stdout || error.message}`);
    const [comments, onComputer, onScreen] = [cli("noyau-comments.mjs"), cli("noyau-browser.mjs"), cli("noyau-screen.mjs")];
    const isDone = async (step) => { const said = await step; expect(said).not.toContain("REFUSED"); return said; };
    const cardOf = async (id) => { const view = await noyau.api(context, "GET", `${base}/comments`); return view.queue.find((item) => item.id === id) || (await noyau.api(context, "GET", `${base}/comments/log`)).items.find((item) => item.id === id); };

    // The person allows it, network by network, in Noyau's own page.
    await noyau.api(context, "PUT", `${base}/comments/networks/${network}`, { isOn: false, handle: "acme" });
    const loggedSince = Date.now();
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`${noyau.url}/?view=playbooks&project=${project.id}&run=${run.id}`);
    const networks = page.getByTestId("comment-networks");
    {
      const label = TITLES[network];
      await page.setViewportSize({ width: 1280, height: 900 });
      await networks.getByRole("switch", { name: label, exact: true }).click();
      await networks.getByRole("checkbox", { name: "Commenter les posts d’autres comptes" }).uncheck();
      await networks.getByRole("checkbox", { name: "Répondre aux commentaires sous nos propres posts" }).check();
      await networks.getByRole("button", { name: /Copier/ }).click();
      await page.getByRole("option", { name: /ordinateur/ }).click();
      const consent = networks.getByRole("checkbox", { name: /j’autorise Noyau à répondre seul/ });
      await networks.getByRole("button", { name: "Activer" }).click();
      await expect(networks.getByRole("alert")).toBeVisible();
      for (const [width, theme] of [[1280, "dark"], [390, "light"]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate((next) => { document.documentElement.dataset.theme = next; }, theme);
        // The colours of the theme take a moment to change.
        await expect.poll(() => auditUi(page, { scope: ".pb-run" }), { message: `${label} ${width}` }).toEqual([]);
        await consent.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath(`${label.toLowerCase()}-consent-${width}.png`) });
      }
      await consent.check();
      await networks.getByRole("button", { name: "Activer" }).click();
      await expect.poll(async () => (await noyau.api(context, "GET", `${base}/comments`)).networks.find(({ id }) => id === label.toLowerCase()).ownMode).toBe("browserAuto");
    }

    await isDone(comments("start"));
    expect(await isDone(comments("incoming"))).toContain({ youtube: "https://www.youtube.com/@acme/videos", instagram: "https://www.instagram.com/acme/", tiktok: "https://www.tiktok.com/@acme", threads: "https://www.threads.com/@acme" }[network]);
    const answer = (network, author, incoming, text) => comments("answer", "--network", network, "--url", POSTS[network], "--author", shownName(network, author), "--title", "Version 2 is out", "--incoming", incoming, "--text", text);
    const placeOf = async (network, label) => {
      const said = await isDone(onComputer("read"));
      const line = said.split("\n").findLast((item) => item.includes(label) && /@\d+,\d+/.test(item));
      expect(line, `${network}: ${label} in\n${said}`).toBeTruthy();
      return /@\d+,\d+/.exec(line)[0];
    };
    // The mouse and the keyboard of the real screen go around the page tools: refused on these pages, where only looking stays.
    const isScreenRefused = async (when) => {
      for (const step of [["click", "600", "400"], ["click", "Reply"], ["type", "Hello"], ["press", "Enter"]]) expect(await onScreen(...step), `${when}: ${step.join(" ")}`).toContain("Claim the answer first");
      await isDone(onScreen("scroll", "100"));
    };
    const publish = { youtube: "Reply", instagram: "Post", tiktok: "Post", threads: "Post" };
    const box = { youtube: "Add a reply...", instagram: "Add a comment…", tiktok: "Add a reply..." };
    // The box of Threads has no name: it is the only field of the page.
    const windowBox = async () => { const said = await isDone(onComputer("read")); const place = said.split("\n").findLast((item) => /^\d+\. \[input\b.*@\d+,\d+/.test(item)); expect(place, said).toBeTruthy(); return /@\d+,\d+/.exec(place)[0]; };
    const claimAndType = async (network, author, incoming, text) => {
      const cardId = /ca_\w+/.exec(await isDone(answer(network, author, incoming, text)))?.[0];
      const claimed = await isDone(comments("claim", cardId));
      expect(claimed).toContain("Our own post, proved by the server");
      // On Threads the answer is given on the page of the comment, at the address the server read.
      const address = /^(?:Post URL|Open this address.*?): (https\S+)$/m.exec(claimed)[1];
      if (network === "threads") expect(address).toBe(`https://www.threads.com${commentPath(network, COMMENTS[at(author)], at(author))}`);
      await isDone(onComputer("open", address));
      if (author === "last_one" && network !== "threads") await isDone(onComputer("scroll", "3000"));
      // Every comment has a button with that name: the server clicks the one of this comment.
      await isDone(onComputer("click", "Reply"));
      await isDone(onComputer("type", network === "threads" ? await windowBox() : await placeOf(network, box[network]), text));
      return cardId;
    };

    {
      // On Threads a comment older than Noyau's log waits for a person: the made-up ones say 6 seconds at most.
      if (network === "threads") await expect.poll(() => Date.now() - loggedSince, { timeout: 15_000 }).toBeGreaterThan(8_000);
      await isDone(onComputer("open", POSTS[network]));
      await isScreenRefused("before a claim");
      expect(await answer(network, "fan_one", "Something nobody wrote", ANSWER)).toContain("parentUnreadable");
      expect(await answer(network, "carl", "Same words", ANSWER)).toContain("severalAlike");
      const before = model.checked.length;
      expect(await answer(network, "angry_buyer", COMMENTS[at("angry_buyer")].text.join("\n"), ANSWER)).toContain("Waiting for a person (refund)");
      expect(model.checked).toHaveLength(before);

      const sent = await claimAndType(network, "fan_one", QUESTION, ANSWER);
      await shoot(`${network}-typed`);
      expect(site.answers.filter((item) => item.network === network)).toEqual([]);
      const banner = page.getByTestId("comment-action-banner");
      await expect(banner, "the screen has its own sign until the 3 seconds").toHaveCount(0);
      const pressing = onComputer("click", publish[network]);
      await expect(banner).toHaveAttribute("data-pending", "true");
      await expect(banner).toContainText("une réponse de acme");
      await page.screenshot({ path: info.outputPath(`${network}-banner-390.png`) });
      if (network === "youtube") expect(await auditUi(page, { scope: ".nyds-banner--comment" })).toEqual([]);
      await isDone(pressing);
      await shoot(`${network}-sent`);
      expect(await isDone(comments("result", sent, "sent"))).toContain("sent");
      const text = network === "instagram" ? `@fan_one ${ANSWER}` : ANSWER;
      expect(site.answers.filter((item) => item.network === network)).toEqual([{ network, of: at("fan_one"), author: "acme", text }]);
      expect(await answer(network, "fan_one", QUESTION, ANSWER)).toContain("already answered");
      expect((await cardOf(sent)).status).toBe("sent");
    }

    // Stop, from Noyau, within the 3 seconds: nothing leaves, and the agent cannot press afterwards.
    await isDone(onComputer("open", POSTS[network]));
    const stopped = await claimAndType(network, "last_one", "Nice", THANKS);
    const pressing = onComputer("click", publish[network]);
    await expect(page.getByTestId("comment-action-banner")).toHaveAttribute("data-pending", "true");
    await page.getByTestId("comment-action-stop").click();
    expect(await pressing).toContain("REFUSED");
    expect(await onComputer("click", publish[network])).toContain("REFUSED");
    expect(await onComputer("press", "Enter")).toContain("REFUSED");
    await isScreenRefused("after a Stop, the text still in the box");
    expect(await cardOf(stopped)).toMatchObject({ status: "ready", fallbackCode: "stoppedByPerson" });
    expect(site.answers).toHaveLength(1);

    // Another account in front: the server reads it, and nothing is typed.
    site.front = "beacon";
    await isDone(onComputer("open", POSTS[network]));
    const other = /ca_\w+/.exec(await answer(network, "carl_two", "Good work", THANKS))?.[0];
    expect(other).toBeTruthy();
    expect(await comments("claim", other)).toContain("REFUSED");
    expect(site.answers).toHaveLength(1);
  } catch (error) {
    await shoot("failure");
    throw error;
  } finally {
    await context.close();
    await noyau.stop();
    model.stop();
    await site.stop();
    for (const child of processes.reverse()) child.kill();
  }
});
