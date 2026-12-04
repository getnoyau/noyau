// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { robotsAllows } from "../apps/server/robots.js";

test("robots denies protected routes and honors longest allowed rule and end marker", () => {
  const robots = "User-agent: *\nDisallow: /private/*\nAllow: /private/public\nDisallow: /exact$\n";
  assert.equal(robotsAllows(robots, "/private/a"), false);
  assert.equal(robotsAllows(robots, "/private/public/x"), true);
  assert.equal(robotsAllows(robots, "/exact"), false);
  assert.equal(robotsAllows(robots, "/exactly"), true);
});

test("robots applies the group naming the agent before the wildcard group", () => {
  const robots = "User-agent: *\nDisallow: /\n\nUser-agent: NoyauPluginReader\nAllow: /\n";
  assert.equal(robotsAllows(robots, "/page", "NoyauPluginReader"), true);
  assert.equal(robotsAllows(robots, "/page", "OtherBot"), false);
});
