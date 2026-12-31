// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { codexRateWindows, newestRateWindows } from "./usage.js";
import { codexPlanFromRateLimits, readCodexHomePlan } from "./subscription-plan.js";

export function parseCodexRateLimitResponse(message) {
  const result = message?.result;
  const snapshot = result?.rateLimitsByLimitId?.codex || result?.rateLimits;
  return codexRateWindows(snapshot);
}

const isoSeconds = (value) => (Number.isFinite(value) && value > 0 ? new Date(value * 1000).toISOString() : null);

// Free resets OpenAI grants on the account ("Full reset (Weekly + 5 hr)"): same shape as Claude's limit resets.
export function parseCodexLimitResets(result) {
  const credits = (result?.rateLimitResetCredits?.credits || []).filter((credit) => credit?.id && credit.status === "available");
  if (!credits.length) return null;
  return {
    left: credits.length,
    grants: credits.map((credit) => ({ id: credit.id, label: credit.title || "Reset", description: credit.description || "", usableNow: true, left: 1, endsAt: isoSeconds(credit.expiresAt) })),
  };
}

// A request under way when the server stops: its Codex is stopped too instead of being left alone on the machine.
const running = new Set();
process.once("exit", () => { for (const child of running) child.kill?.(); });

// One JSON-RPC request to `codex app-server` after the handshake; resolves its result.
function codexAppServerRequest(binary, method, params, { spawnImpl = spawn, timeout = 10_000, env = undefined, label = "Codex" } = {}) {
  if (!binary) return Promise.reject(new Error("Codex unavailable."));
  return new Promise((resolve, reject) => {
    const child = spawnImpl(binary, ["app-server", "--stdio"], { stdio: ["pipe", "pipe", "pipe"], ...(env ? { env } : {}) });
    running.add(child);
    let output = "";
    let errors = "";
    let settled = false;
    const timer = setTimeout(() => finish(new Error(`${label}: timed out.`)), timeout);
    timer.unref?.();

    function finish(error, result = null) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(child);
      child.kill?.();
      if (error) reject(error);
      else resolve(result);
    }

    function send(message) {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    }

    child.stdin.on("error", () => {});
    child.stderr.on("data", (chunk) => { errors = `${errors}${chunk}`.slice(-1000); });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const lines = output.split(/\r?\n/);
      output = lines.pop() || "";
      for (const line of lines) {
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1 && message.result) {
          send({ method: "initialized" });
          send({ id: 2, method, params });
        }
        if (message.id === 2) {
          if (message.error) return finish(new Error(`${label}: ${message.error.message || "failed"}`));
          return finish(null, message.result);
        }
      }
    });
    child.once("error", (error) => finish(error));
    child.once("close", (code) => {
      if (!settled) finish(new Error(`${label} ended (${code ?? "unknown"}): ${errors.trim() || "no details"}`));
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "noyau", version: "1" } } });
  });
}

// detailed: resolves { windows, plan, limitResets } instead of the windows alone (all read from the same response).
export async function readCodexRateLimits(binary, { detailed = false, ...options } = {}) {
  const result = await codexAppServerRequest(binary, "account/rateLimits/read", null, { ...options, label: "Codex quota check" });
  const windows = parseCodexRateLimitResponse({ result });
  if (!windows.length) throw new Error("Codex quota reading unreadable.");
  return detailed ? { windows, plan: codexPlanFromRateLimits(result), limitResets: parseCodexLimitResets(result) } : windows;
}

// Redeems one reset credit: outcome is reset, nothingToReset, noCredit or alreadyRedeemed.
export async function consumeCodexResetCredit(binary, { creditId = null, idempotencyKey = randomUUID(), ...options } = {}) {
  const result = await codexAppServerRequest(binary, "account/rateLimitResetCredit/consume", { idempotencyKey, ...(creditId ? { creditId } : {}) }, { ...options, timeout: 20_000, label: "Codex reset" });
  return result?.outcome || "unknown";
}

export class CodexQuotaService {
  // home: CODEX_HOME whose auth.json gives the plan when the live reading did not.
  constructor({ store, binary, read = readCodexRateLimits, consume = consumeCodexResetCredit, fallback = async () => [], home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), readPlan = readCodexHomePlan, interval = 5 * 60 * 1000 }) {
    this.store = store;
    this.home = home;
    this.readPlan = readPlan;
    this.binary = binary;
    this.read = read;
    this.consume = consume;
    this.fallback = fallback;
    this.interval = interval;
    this.timer = null;
    this.inFlight = null;
  }

  start() {
    if (this.timer || !this.binary) return;
    this.refresh().catch(() => {});
    this.timer = setInterval(() => this.refresh().catch(() => {}), this.interval);
    this.timer.unref();
  }

  async refresh() {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.refreshNow().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  async refreshNow() {
    let windows;
    let plan = null;
    let limitResets = null;
    let source = "live";
    try {
      const reading = await this.read(this.binary, { detailed: true });
      ({ windows, plan = null, limitResets = null } = Array.isArray(reading) ? { windows: reading } : reading || {});
      const observedAt = new Date().toISOString();
      windows = (windows || []).map((window) => ({ ...window, observedAt }));
    } catch (error) {
      windows = await this.fallback();
      source = "session";
      if (!windows.length) throw error;
      windows = newestRateWindows([...windows, ...(this.store.get?.("codex")?.windows || [])]);
    }
    if (!windows.length) throw new Error("Codex quota reading unreadable.");
    plan ||= await this.readPlan(this.home).catch(() => null);
    // A session-file fallback says nothing about resets: keep the last live count.
    if (source !== "live") limitResets = this.store.get?.("codex")?.limitResets || null;
    const quota = { windows, source, ...(plan ? { plan } : {}), ...(limitResets ? { limitResets } : {}), updatedAt: new Date().toISOString() };
    await this.store.set("codex", quota);
    return quota;
  }

  async useReset(creditId = null) {
    const outcome = await this.consume(this.binary, { creditId });
    const quota = await this.refresh().catch(() => this.store.get?.("codex") || null);
    return { outcome, quota };
  }
}
