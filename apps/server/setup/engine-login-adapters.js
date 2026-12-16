// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { CLAUDE_ACCOUNT_PROVIDER_ENV } from "../claude-account-env.js";
import { parseCodexLoginStatus } from "../codex-accounts.js";
import { ghStatus } from "../git-hosting.js";
import { SETUP_AGENTS, agentsStatus, findBinary } from "../setup-status.js";
import { readCodexHomePlan } from "../subscription-plan.js";
import { shellQuote } from "../tmux-commands.js";

const execFileAsync = promisify(execFile);
// No browser opens on the server: the sign-in link shows in the assistant instead.
const LOGIN_ENV = "BROWSER=true NO_BROWSER=true";
const CLAUDE_UNSET = CLAUDE_ACCOUNT_PROVIDER_ENV.map((key) => `-u ${key}`).join(" ");
// Settings accounts sign in for about a year; the machine's own ~/.claude keeps its ordinary sign-in.
const TOKEN_LOGIN = path.resolve(import.meta.dirname, "../claude-token-login.js");
const CODEX_STATUS_TIMEOUT_MS = 20_000;
const CODEX_STATUS_MAX_BYTES = 256 * 1024;
const MAIN_ACCOUNT = { id: "main", name: "Compte principal", main: true };
// Accounts added before they had an owner are the primary profile's.
const ownedBy = (account, profileId, primary) => (account.profileId ? account.profileId === profileId : primary);

// An engine installed after startup (the assistant's "Install" button) is looked up again at sign-in time.
async function engineBin(known, name) {
  if (known && path.isAbsolute(known)) return known;
  return (await findBinary(name)) || name;
}

async function codexLoginOutput(binary) {
  const env = { ...process.env };
  delete env.CODEX_HOME;
  try {
    const { stdout, stderr } = await execFileAsync(binary, ["login", "status"], { env, timeout: CODEX_STATUS_TIMEOUT_MS, maxBuffer: CODEX_STATUS_MAX_BYTES });
    return `${stdout}\n${stderr}`;
  } catch (error) {
    return `${error.stdout || ""}\n${error.stderr || ""}`;
  }
}

// Per-engine accounts for the setup assistant: list, check, and the command a hidden tmux terminal runs to sign in.
export function createEngineLoginAdapters({ antigravityBinary, claudeAccounts, claudeBinary, codexAccounts, codexBinary, engineProviders, providerState, store }) {
  const singleAccount = (agent) => ({
    multi: false,
    list: async () => [MAIN_ACCOUNT],
    connected: async () => {
      const custom = engineProviders.entry(agent.id) && !engineProviders.entry(agent.id).builtin;
      if (custom) await engineProviders.check(agent.id).catch(() => {});
      const [state] = await agentsStatus({ providers: engineProviders, agents: [agent] });
      const plan = state?.signedIn ? engineProviders.entry(agent.id) && engineProviders.state.get(agent.id)?.auth?.plan || null : null;
      return { connected: Boolean(state?.signedIn), plan };
    },
    loginCommand: async () => {
      if (agent.id === "antigravity") {
        const bin = await engineBin(antigravityBinary, "agy");
        return path.isAbsolute(bin) ? `${LOGIN_ENV} ${shellQuote(bin)}` : null;
      }
      const login = SETUP_AGENTS.find((item) => item.id === agent.id)?.login;
      const bin = engineProviders.binary(agent.id);
      if (!login || !bin) return null;
      const [, ...args] = login.split(/\s+/);
      return `${LOGIN_ENV} ${shellQuote(bin)} ${args.map(shellQuote).join(" ")}`.trim();
    },
  });

  const claude = {
    multi: true,
    list: async ({ profileId = null, primary = true } = {}) => {
      const accounts = [MAIN_ACCOUNT];
      for (const account of claudeAccounts.list()) {
        if (!account.router && ownedBy(account, profileId, primary)) accounts.push({ id: account.id, name: account.name });
      }
      return accounts;
    },
    connected: async (id) => {
      const state = await claudeAccounts.inspect(id === "main" ? null : id);
      return { connected: state.connected, plan: state.plan };
    },
    // keepChrome: Claude in Chrome only works with the ordinary sign-in, which the helper then runs directly.
    loginCommand: async (id, { keepChrome = false } = {}) => {
      const bin = shellQuote(await engineBin(claudeBinary, "claude"));
      const dir = id === "main" ? "-u CLAUDE_CONFIG_DIR" : `CLAUDE_CONFIG_DIR=${shellQuote(claudeAccounts.directory(id))}`;
      const accountName = id && id !== "main" ? String(claudeAccounts.list().find((item) => item.id === id)?.name || "").trim() : "";
      const emailArg = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(accountName) ? ` --email ${shellQuote(accountName)}` : "";
      const helper = id === "main" ? "" : `${shellQuote(process.execPath)} ${shellQuote(TOKEN_LOGIN)} ${keepChrome ? "--ordinary " : ""}`;
      return `${LOGIN_ENV} env ${CLAUDE_UNSET} ${dir} ${helper}${bin} auth login --claudeai${emailArg}`;
    },
    add: (name, profileId) => claudeAccounts.add(name, profileId),
    remove: async (id) => {
      await claudeAccounts.remove(id, store.all());
      await providerState.remove(`claude-account:${id}`);
    },
  };

  const codex = {
    multi: true,
    list: async ({ profileId = null, primary = true } = {}) => [MAIN_ACCOUNT, ...codexAccounts.list().filter((account) => ownedBy(account, profileId, primary)).map(({ id, name }) => ({ id, name }))],
    connected: async (id) => {
      if (id !== "main") {
        const state = await codexAccounts.inspect(id);
        return { connected: state.connected, plan: state.plan || null };
      }
      const text = await codexLoginOutput(await engineBin(codexBinary, "codex"));
      const connected = parseCodexLoginStatus(text).connected;
      if (!connected) return { connected, plan: null };
      const plan = providerState.get("codex")?.plan || await readCodexHomePlan(path.join(os.homedir(), ".codex")).catch(() => null);
      return { connected, plan };
    },
    loginCommand: async (id) => {
      const bin = shellQuote(await engineBin(codexBinary, "codex"));
      const home = id === "main" ? "env -u CODEX_HOME" : `CODEX_HOME=${shellQuote(codexAccounts.homeFor(id))}`;
      return `${LOGIN_ENV} ${home} ${bin} login --device-auth`;
    },
    add: (name, profileId) => codexAccounts.add(name, profileId),
    remove: (id) => codexAccounts.remove(id, store.all()),
  };

  const adapters = {};
  for (const agent of SETUP_AGENTS) {
    if (agent.id !== "claude" && agent.id !== "codex") adapters[agent.id] = singleAccount(agent);
  }
  adapters.claude = claude;
  adapters.codex = codex;
  // GitHub CLI (pull requests, checks): device sign-in with a one-time code, from a button instead of `gh auth login`.
  adapters.github = {
    multi: false,
    list: async () => [MAIN_ACCOUNT],
    connected: async () => ({ connected: (await ghStatus().catch(() => null))?.authenticated === true, plan: null }),
    loginCommand: async () => {
      const bin = await findBinary("gh");
      return bin ? `${LOGIN_ENV} ${shellQuote(bin)} auth login --hostname github.com --git-protocol https --web` : null;
    },
  };
  return adapters;
}
