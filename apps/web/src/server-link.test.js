// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { abortStaleReads, askVersion, boundedRequest, createServerProbe, restartReads } from "./server-link.js";
import { isNetworkFailure } from "./network-error.js";

const hang = (signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

test("a read that never answers ends as a network failure", async () => {
  await assert.rejects(boundedRequest(hang, { timeoutMs: 5 }), isNetworkFailure);
  const read = boundedRequest(hang);
  abortStaleReads({ olderThanMs: 60_000 });
  abortStaleReads({ olderThanMs: 0 });
  await assert.rejects(read, isNetworkFailure);
});

test("a read pending when the link returns is asked again", async () => {
  let asked = 0;
  const read = boundedRequest((signal) => (++asked < 3 ? hang(signal) : Promise.resolve("answer")));
  restartReads(); await new Promise(setImmediate);
  assert.equal(asked, 1, "the browser first drops the dead connection");
  await new Promise((resolve) => setTimeout(resolve, 300)); restartReads();
  assert.equal(await read, "answer");
  assert.equal(asked, 3);
});

test("a write is not cut with the stale reads, and the caller's own abort keeps its name", async () => {
  const controller = new AbortController();
  let isSettled = false;
  const write = boundedRequest(hang, { signal: controller.signal, isRead: false });
  write.catch(() => {}).finally(() => { isSettled = true; });
  abortStaleReads({ olderThanMs: 0 }); restartReads();
  await new Promise(setImmediate);
  assert.equal(isSettled, false);
  controller.abort();
  await assert.rejects(write, { name: "AbortError" });
});

test("the probe asks faster while the server is away, then says it is back once", async () => {
  let isDown = true; let at = 0; const plans = []; const events = [];
  const probe = createServerProbe({
    ask: async () => { if (isDown) throw new Error("down"); return "answer"; },
    onLost: () => events.push("lost"), onBack: () => events.push("back"), onAnswer: (value) => events.push(value), abortReads: () => events.push("abort"),
    now: () => at, setTimer: (_fn, ms) => { plans.push(ms); return 1; }, clearTimer: () => {}, isHidden: () => false,
  });
  for (const time of [1, 1_001, 4_001, 13_001]) { at = time; assert.equal(await probe.check(), false); }
  assert.deepEqual(plans, [1_000, 3_000, 3_000, 3_000]);
  assert.deepEqual(events, ["abort", "abort", "abort", "lost"], "a short restart does not raise the banner");
  isDown = false;
  await probe.check(); await probe.check();
  assert.deepEqual(events.slice(4), ["back", "answer", "answer"]);
  assert.equal(plans.at(-1), 10_000);
});

test("checks asked at the same time share one request", async () => {
  let asked = 0;
  const probe = createServerProbe({ ask: async () => { asked += 1; }, onAnswer: () => {}, setTimer: () => 1, clearTimer: () => {}, isHidden: () => false });
  await Promise.all([probe.check(), probe.check(), probe.check()]);
  assert.equal(asked, 1);
});

test("a portal's page in place of the version is not an answer; an error or JSON is", async () => {
  const answer = (body, type, status = 200) => async () => new Response(body, { status, headers: { "Content-Type": type } });
  await assert.rejects(askVersion(answer("<title>Sign in</title>", "text/html")), /Failed to fetch/);
  assert.equal((await askVersion(answer("{}", "application/json; charset=utf-8"))).status, 200);
  assert.equal((await askVersion(answer("Bad gateway", "text/html", 502))).status, 502);
});
