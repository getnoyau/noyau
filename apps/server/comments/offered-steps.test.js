// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { COMMENT_NETWORKS, OWN_ON_COMPUTER } from "../../../packages/shared/comment-networks.js";
import { UNAVAILABLE } from "../screen-control/drivers.js";
import { CommentService } from "./comment-service.js";
import { createHelperPermissions, missingPiece } from "../screen-control/missing-piece.js";
import { setupOf } from "./setup-state.js";

const NOW = Date.parse("2026-12-28T09:00:00Z");
const can = { available: true, reason: null, message: "", masterEnabled: true };
const cannot = (reason) => ({ available: false, reason, message: UNAVAILABLE[reason], masterEnabled: true });
const ask = (extra = {}) => missingPiece({ availability: can, isOwner: true, isAllowed: true, permissions: { screen: true, accessibility: true, input: true }, ...extra });
const PIECES = {
  screenHelper: ask({ availability: cannot("macos-helper") }),
  screenPermission: ask({ permissions: { screen: false, accessibility: true } }),
  screenOff: ask({ availability: { ...can, masterEnabled: false } }),
  screenNotAllowed: ask({ isAllowed: false }),
  screenUnavailable: ask({ availability: cannot("no-display") }),
  screenNotOwner: ask({ isOwner: false }),
};

test("Instagram on the computer never answers Chrome when the computer is what is missing", () => {
  for (const [code, missing] of Object.entries(PIECES)) {
    const setup = setupOf({ network: "instagram", settings: { isOn: true, handle: "acme", mode: "browserAuto" }, runStatus: "active", missing, now: NOW });
    assert.deepEqual([setup.state, setup.code, setup.action], ["todo", code, missing.action]);
    assert.doesNotMatch(setup.message, /chrome/i);
  }
});

test("no step offered on any network, in any mode, is refused by the server", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-comment-steps-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const connected = { status: () => ({ connected: true, handle: "acme", updatedAt: NOW }) };
  const none = { status: () => ({ connected: false }) };
  let offers = 0;
  for (const sender of [none, connected]) {
    const deps = { runStatus: () => "active", chromeWay: () => null, computerMissing: () => PIECES.screenHelper };
    const comments = new CommentService({ file: path.join(dir, `${sender === none}.json`), senders: Object.fromEntries(Object.keys(COMMENT_NETWORKS).map((id) => [id, sender])), now: () => NOW, deps });
    await comments.load();
    const setup = (network) => comments.view("p1").networks.find(({ id }) => id === network).setup;
    const consents = { confirmRisk: true, confirmConsent: true, confirmOwnConsent: true };
    for (const [network, { modes, ownModes }] of Object.entries(COMMENT_NETWORKS)) {
      for (const mode of modes) for (const ownMode of [null, ...ownModes]) {
        const start = { isOn: true, handle: "acme", mode, ...(ownModes.length ? { ownAnswersOn: Boolean(ownMode), ownMode: ownMode || "copy" } : {}), ...consents };
        await comments.setNetwork("p1", network, start);
        const { others, own } = setup(network).kinds;
        const steps = [others.action, others.alsoAction];
        const isOffered = steps.includes("useComputer");
        assert.equal(isOffered, network !== "x" && modes.includes("browserAuto") && ["copy", "tap", "auto"].includes(mode), `${network} ${mode}`);
        if (isOffered) {
          offers += 1;
          await assert.rejects(comments.setNetwork("p1", network, { mode: "browserAuto", isOn: true }), { code: "riskNotConfirmed" }, "the person reads the risk first");
          assert.equal(comments.view("p1").networks.find(({ id }) => id === network).mode, mode, "nothing switches by itself");
          await comments.setNetwork("p1", network, { mode: "browserAuto", isOn: true, confirmRisk: true });
          assert.deepEqual([setup(network).code, setup(network).action], ["screenHelper", "computer"]);
          await comments.setNetwork("p1", network, start);
        }
        const isOwnOffered = [own?.action, own?.alsoAction].includes("useComputer");
        assert.equal(isOwnOffered, OWN_ON_COMPUTER.has(network) && ["copy", "tap", "auto"].includes(ownMode), `${network} ${ownMode}: only where the server accepts it`);
        if (isOwnOffered) {
          await assert.rejects(comments.setNetwork("p1", network, { ownMode: "browserAuto" }), { code: "consentNotConfirmed" });
          await comments.setNetwork("p1", network, { ownMode: "browserAuto", confirmOwnConsent: true });
          await comments.setNetwork("p1", network, start);
        }
        if (own?.action === "byHand") await comments.setNetwork("p1", network, { ownMode: "copy" });
      }
    }
  }
  assert.ok(offers > 20);
});

test("a permission withdrawn later takes 'Ready' away, and one given again brings it back", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-comment-withdrawn-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const clock = { now: NOW };
  let screen = true;
  const helper = createHelperPermissions({ now: () => clock.now, status: async () => ({ installed: true, permissions: { screen, accessibility: true, input: true } }) });
  const missing = () => ask({ permissions: helper.current() });
  const comments = new CommentService({ file: path.join(dir, "comments.json"), now: () => clock.now, deps: { runStatus: () => "active", chromeWay: () => (missing() ? null : "screen"), computerMissing: missing, refreshComputer: () => helper.refresh(), checkAccount: async () => ({ outcome: "match", seen: "acme", inSwitcher: false }) } });
  await comments.load();
  const look = async () => { await comments.refreshComputer("p1"); const { state, code, action } = comments.view("p1").networks.find(({ id }) => id === "instagram").setup; return [state, code, action]; };
  await comments.setNetwork("p1", "instagram", { isOn: true, handle: "acme", mode: "browserAuto", confirmRisk: true });
  await comments.checkNetwork("p1", "instagram");
  assert.deepEqual(await look(), ["ready", "signedIn", null]);
  screen = false;
  clock.now += 5 * 60_000;
  assert.deepEqual(await look(), ["todo", "screenPermission", "computer"], "the check of the account is still recent, and no longer enough");
  await assert.rejects(comments.checkNetwork("p1", "instagram"), { code: "screenPermission", statusCode: 409 });
  screen = true;
  clock.now += 15_000;
  assert.deepEqual(await look(), ["ready", "signedIn", null]);
});
