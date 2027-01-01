// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { paneCurrentTool, statusDetails } from "../apps/server/agent-status.js";

test("the server reports a tool name only, never its arguments, and when the state began", () => {
  const pane = "⏺ Read(src/app.js)\n  ⎿ Read 20 lines\n⏺ Bash(curl -H 'Authorization: Bearer abc' https://x)\n  ⎿ Running…\n✻ Working… (12s · esc to interrupt)";
  assert.equal(paneCurrentTool(pane), "Bash");
  assert.equal(paneCurrentTool("nothing here"), null);
  const at = "2026-12-03T09:48:00.000Z";
  const details = statusDetails({ state: "working", label: "Travail" }, { agentState: "working", agentStateUpdatedAt: at }, pane);
  assert.deepEqual(details, { state: "working", label: "Travail", since: at, tool: "Bash" });
  assert.equal(JSON.stringify(details).includes("Bearer"), false);
  assert.deepEqual(statusDetails({ state: "waiting" }, { agentState: "working", agentStateUpdatedAt: at }, pane), { state: "waiting" });
  assert.deepEqual(statusDetails({ state: "available" }, {}, pane), { state: "available" });
});

test("the widget demo build is never part of the shipped app, and the widgets draw no stock icons", () => {
  const ios = new URL("../apps/mobile/ios/App/", import.meta.url);
  const project = readFileSync(new URL("App.xcodeproj/project.pbxproj", ios), "utf8");
  assert.equal(project.includes("NOYAU_WIDGET_DEMO"), false);
  assert.match(readFileSync(new URL("App/AppDelegate.swift", ios), "utf8"), /#if !targetEnvironment\(simulator\)\n#error/);
  const widgets = new URL("NoyauWidgetExtension/", ios);
  for (const name of readdirSync(widgets).filter((file) => file.endsWith(".swift"))) {
    assert.doesNotMatch(readFileSync(new URL(name, widgets), "utf8"), /bolt|hourglass/, name);
  }
});
