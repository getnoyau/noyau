// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { CodexQuotaService, consumeCodexResetCredit, parseCodexLimitResets, parseCodexRateLimitResponse, readCodexRateLimits } from "./codex-quota.js";

const LIVE_RESPONSE = {
  id: 2,
  result: {
    rateLimits: {
      primary: { usedPercent: 11, windowDurationMins: 300, resetsAt: 1_800_000_000 },
      secondary: { usedPercent: 33, windowDurationMins: 10_080, resetsAt: 1_800_500_000 },
    },
  },
};

test("Codex app-server response exposes remaining quota windows", () => {
  const windows = parseCodexRateLimitResponse(LIVE_RESPONSE);
  assert.deepEqual(windows.map(({ windowMinutes, remainingPercent }) => [windowMinutes, remainingPercent]), [[300, 89], [10_080, 67]]);
});

test("Codex quota refresh persists live app-server response", async () => {
  const saved = {};
  const service = new CodexQuotaService({
    store: { set: async (key, value) => { saved[key] = value; } },
    binary: "/usr/bin/codex",
    readPlan: async () => null,
    read: async () => parseCodexRateLimitResponse(LIVE_RESPONSE),
  });
  await service.refresh();
  assert.equal(saved.codex.windows[0].remainingPercent, 89);
  assert.match(saved.codex.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(saved.codex.source, "live");
});

test("Codex quota refresh falls back to recent session data", async () => {
  const saved = {};
  const service = new CodexQuotaService({
    store: { set: async (key, value) => { saved[key] = value; } },
    binary: "/usr/bin/codex",
    readPlan: async () => null,
    read: async () => { throw new Error("offline"); },
    fallback: async () => parseCodexRateLimitResponse(LIVE_RESPONSE),
  });
  const result = await service.refresh();
  assert.equal(result.source, "session");
  assert.equal(saved.codex.windows[1].remainingPercent, 67);
});

const RESET_CREDITS = { availableCount: 2, credits: [
  { id: "RateLimitResetCredit_a", resetType: "codexRateLimits", status: "available", grantedAt: 1_795_670_463, expiresAt: 1_798_262_463, title: "Full reset (Weekly + 5 hr)", description: "One free reset." },
  { id: "RateLimitResetCredit_b", status: "consumed", title: "Used" },
] };

// Fake `codex app-server`: answers the handshake, then the request with `answer(params)`.
function fakeAppServer(answer, seen = []) {
  return () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    let buffer = "";
    child.stdin.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const message = JSON.parse(line);
        seen.push(message);
        if (message.id === 1) child.stdout.write(`${JSON.stringify({ id: 1, result: {} })}\n`);
        if (message.id === 2) child.stdout.write(`${JSON.stringify({ id: 2, result: answer(message) })}\n`);
      }
    });
    return child;
  };
}

test("only available Codex reset credits count", () => {
  assert.equal(parseCodexLimitResets({}), null);
  assert.deepEqual(parseCodexLimitResets({ rateLimitResetCredits: RESET_CREDITS }), {
    left: 1,
    grants: [{ id: "RateLimitResetCredit_a", label: "Full reset (Weekly + 5 hr)", description: "One free reset.", usableNow: true, left: 1, endsAt: new Date(1_798_262_463_000).toISOString() }],
  });
});

test("the detailed reading carries the reset credits", async () => {
  const reading = await readCodexRateLimits("/usr/bin/codex", { detailed: true, spawnImpl: fakeAppServer(() => ({ ...LIVE_RESPONSE.result, rateLimitResetCredits: RESET_CREDITS })) });
  assert.equal(reading.windows.length, 2);
  assert.equal(reading.limitResets.left, 1);
});

test("consuming a reset sends the credit and an idempotency key", async () => {
  const seen = [];
  const outcome = await consumeCodexResetCredit("/usr/bin/codex", { creditId: "RateLimitResetCredit_a", spawnImpl: fakeAppServer(() => ({ outcome: "reset" }), seen) });
  assert.equal(outcome, "reset");
  const request = seen.find((message) => message.id === 2);
  assert.equal(request.method, "account/rateLimitResetCredit/consume");
  assert.equal(request.params.creditId, "RateLimitResetCredit_a");
  assert.match(request.params.idempotencyKey, /^[0-9a-f-]{36}$/);
});

test("using a reset re-reads the quota; a session fallback keeps the last reset count", async () => {
  const saved = {};
  let live = true;
  const service = new CodexQuotaService({
    store: { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; } },
    binary: "/usr/bin/codex",
    readPlan: async () => null,
    read: async () => { if (!live) throw new Error("offline"); return { windows: parseCodexRateLimitResponse(LIVE_RESPONSE), limitResets: parseCodexLimitResets({ rateLimitResetCredits: RESET_CREDITS }) }; },
    fallback: async () => parseCodexRateLimitResponse(LIVE_RESPONSE),
    consume: async (_, { creditId }) => (creditId === "RateLimitResetCredit_a" ? "reset" : "noCredit"),
  });
  const { outcome, quota } = await service.useReset("RateLimitResetCredit_a");
  assert.equal(outcome, "reset");
  assert.equal(quota.limitResets.left, 1);
  live = false;
  await service.refresh();
  assert.equal(saved.codex.source, "session");
  assert.equal(saved.codex.limitResets.left, 1);
});

test("a session fallback older than the last live reading does not replace it", async () => {
  const saved = {};
  let live = true;
  const inAnHour = Math.floor(Date.now() / 1000) + 3600;
  const windowsAt = (usedPercent) => parseCodexRateLimitResponse({ result: { rateLimits: { primary: { usedPercent, windowDurationMins: 10_080, resetsAt: inAnHour } } } });
  const service = new CodexQuotaService({
    store: { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; } },
    binary: "/usr/bin/codex",
    readPlan: async () => null,
    read: async () => { if (!live) throw new Error("offline"); return windowsAt(62); },
    fallback: async () => windowsAt(43).map((window) => ({ ...window, observedAt: new Date(Date.now() - 3_600_000).toISOString() })),
  });
  await service.refresh();
  live = false;
  await service.refresh();
  assert.equal(saved.codex.windows[0].remainingPercent, 38);
});

test("a server that stops during a reading does not leave its Codex behind", async (t) => {
  // This Codex never answers, and ignores the end of its input.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-codex-left-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const codex = path.join(dir, "codex");
  fs.writeFileSync(codex, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(path.join(dir, "pid"))}, String(process.pid));\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
  const script = `import fs from "node:fs";
import { readCodexRateLimits } from ${JSON.stringify(new URL("./codex-quota.js", import.meta.url).href)};
readCodexRateLimits(${JSON.stringify(codex)}).catch(() => {});
setInterval(() => { if (fs.existsSync(${JSON.stringify(path.join(dir, "pid"))}) && fs.readFileSync(${JSON.stringify(path.join(dir, "pid"))}, "utf8")) process.exit(0); }, 20);`;
  assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 20_000 }).status, 0);
  const pid = Number(fs.readFileSync(path.join(dir, "pid"), "utf8"));
  const isAlive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  t.after(() => { if (isAlive()) process.kill(pid, "SIGKILL"); });
  for (let i = 0; i < 100 && isAlive(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(isAlive(), false);
});
