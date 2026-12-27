// SPDX-License-Identifier: AGPL-3.0-only
// "Chrome for agents": is this computer's Chrome connected (Noyau for Chrome), and can each engine drive a Chrome
// with its own tool. Each missing piece comes with its one-click fix.
import fs from "node:fs/promises";
import { codexMcpServers } from "./tool-import/codex.js";
import { parseToml } from "./tool-import/toml.js";

export const CLAUDE_IN_CHROME_URL = "https://claude.ai/chrome";
export const CODEX_CHROME_SERVER = "chrome-devtools";
const BROWSER_SERVER = /chrome|browser|playwright|puppeteer/i;
const CODEX_CHROME_TOML = `\n[mcp_servers.${CODEX_CHROME_SERVER}]\ncommand = "npx"\nargs = ["-y", "chrome-devtools-mcp@latest"]\n`;

const readText = (file) => fs.readFile(file, "utf8").catch(() => "");

// The browser MCP server Codex is configured with, if any (by name, command or arguments).
export function codexBrowserServer(tomlText) {
  let config = {};
  try { config = parseToml(tomlText || ""); } catch { return null; }
  return codexMcpServers(config).find((server) => server.enabled !== false && BROWSER_SERVER.test([server.name, server.command, ...(server.args || []), server.url].filter(Boolean).join(" "))) || null;
}

// Whether one Claude account can use Claude in Chrome: "ready", or why not. Only the usual claude.ai sign-in can;
// a long-lived token or another provider cannot. An account nobody checked yet is not called signed out.
export function claudeAccountChrome({ router, connected, checkedAt }, isLongLived) {
  if (router) return "provider";
  if (isLongLived) return "longSignIn";
  return checkedAt && !connected ? "signedOut" : "ready";
}

// installed: { claude, codex, antigravity } booleans; claudeChrome: Claude agents start with --chrome;
// claudeAccounts: [{ id, name, chrome }], the accounts agents run on.
export async function engineChromeStatus({ installed = {}, claudeChrome = true, claudeAccounts = [], codexConfigFile }) {
  const engines = [];
  if (installed.claude) {
    const accounts = claudeChrome ? claudeAccounts : [];
    const isReady = claudeChrome && (!accounts.length || accounts.some((account) => account.chrome === "ready"));
    engines.push({ id: "claude", ready: isReady, via: "Claude in Chrome", action: claudeChrome ? null : { kind: "link", url: CLAUDE_IN_CHROME_URL }, accounts });
  }
  if (installed.codex) {
    const server = codexBrowserServer(await readText(codexConfigFile));
    engines.push({ id: "codex", ready: Boolean(server), via: server ? server.name : "Chrome DevTools MCP", action: server ? null : { kind: "configure" } });
  }
  // Antigravity ships its own browser agent: nothing to set up.
  if (installed.antigravity) engines.push({ id: "antigravity", ready: true, via: "Antigravity browser", action: null });
  return engines;
}

// One click: Codex gets the Chrome DevTools MCP server, appended to its config.toml; an existing browser server is kept.
export async function configureCodexChrome(codexConfigFile) {
  const text = await readText(codexConfigFile);
  if (codexBrowserServer(text)) return { added: false };
  await fs.appendFile(codexConfigFile, `${text && !text.endsWith("\n") ? "\n" : ""}${CODEX_CHROME_TOML}`, { mode: 0o600 });
  return { added: true };
}

export function registerChromeAgentRoutes(app, { lentTabs, pairing, installed, claudeChrome = () => true, claudeAccounts = async () => [], codexConfigFile, isPrimary, installer = null, extensionZip = null, allowedSites = null }) {
  const signedIn = (request, response, next) => {
    if (request.apiTokenId || request.agentSessionId) return response.status(403).json({ error: "Signed-in users only." });
    next();
  };
  app.get("/api/chrome-agents", signedIn, async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const browsers = pairing.list(profileId).filter((token) => !token.expired).map((token) => ({ id: token.id, name: token.name, lastUsedAt: token.lastUsedAt || null }));
      const primary = isPrimary(request);
      const engines = primary ? await engineChromeStatus({ installed, claudeChrome: claudeChrome(), claudeAccounts: await claudeAccounts(profileId), codexConfigFile }) : [];
      // The browsers of the computer running Noyau, for its owner only: installing restarts them.
      const local = primary && installer ? await installer.status(profileId) : [];
      const sites = allowedSites ? await allowedSites.list(profileId) : [];
      const askFirst = allowedSites ? await allowedSites.askFirst(profileId) : false;
      response.set("Cache-Control", "no-store").json({ chrome: { paired: lentTabs.extensionPaired(profileId), online: lentTabs.extensionOnline(profileId), reachable: lentTabs.extensionReachable(profileId), browsers, sites, askFirst }, engines, local });
    } catch (error) { next(error); }
  });
  const owner = (request, response, next) => (isPrimary(request) && installer ? next() : response.status(403).json({ error: "Only the computer owner installs Noyau for Chrome here." }));
  const run = (work) => async (request, response, next) => {
    try { response.json(await work(request)); } catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message }); next(error); }
  };
  app.post("/api/chrome-agents/browsers/:id/install", signedIn, owner, run((request) => installer.install(request.profile.id, request.params.id, { profile: request.body?.profile })));
  app.post("/api/chrome-agents/browsers/:id/update", signedIn, owner, run((request) => installer.update(request.params.id)));
  app.delete("/api/chrome-agents/browsers/:id", signedIn, owner, run((request) => installer.remove(request.profile.id, request.params.id)));
  // A site allowed once for every agent: removed here, the extension stops using it and gives Chrome's access back.
  app.delete("/api/chrome-agents/sites", signedIn, run(async (request) => {
    if (!allowedSites) return { removed: false };
    return allowedSites.remove(request.profile.id, request.body?.site);
  }));
  // "Ask before an agent opens a new site": off by default, agents open sites without an Allow.
  app.put("/api/chrome-agents/ask-first", signedIn, run(async (request) => {
    if (!allowedSites) return { askFirst: false };
    return allowedSites.setAskFirst(request.profile.id, request.body?.askFirst === true);
  }));
  // A browser on another computer: the extension to load unpacked there.
  app.get("/api/chrome-agents/extension.zip", signedIn, async (request, response, next) => {
    try {
      if (!extensionZip) return response.sendStatus(404);
      response.set({ "Content-Type": "application/zip", "Content-Disposition": "attachment; filename=\"noyau-for-chrome.zip\"", "Cache-Control": "no-store" }).send(await extensionZip());
    } catch (error) { next(error); }
  });
  app.post("/api/chrome-agents/codex", signedIn, async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Only the computer owner configures the engines." });
      response.json(await configureCodexChrome(codexConfigFile));
    } catch (error) { next(error); }
  });
}
