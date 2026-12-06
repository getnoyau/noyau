// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { effectivePermissionMode, permissionArgs, permissionModeOf, resolvePermissionMode, supportedPermissionModes } from "./permission-modes.js";

test("old session: yolo means full access", () => {
  assert.equal(permissionModeOf({ yolo: true }), "full");
  assert.equal(permissionModeOf({ yolo: false }), "supervised");
  assert.equal(permissionModeOf({ yolo: true, permissionMode: "auto" }), "auto");
  assert.equal(permissionModeOf({ permissionMode: "n'importe" }), "supervised");
});

test("arguments par moteur", () => {
  assert.deepEqual(permissionArgs("claude", "accept-edits"), ["--permission-mode", "acceptEdits"]);
  assert.deepEqual(permissionArgs("codex", "auto"), ["--approve-for-me"]);
  assert.deepEqual(permissionArgs("codex", "supervised"), ["-s", "read-only", "-a", "on-request"]);
  assert.deepEqual(permissionArgs("antigravity", "auto"), ["--mode", "auto"]);
  assert.deepEqual(permissionArgs("claude", "full"), []);
  assert.deepEqual(permissionArgs("kiro", "auto"), []);
});

test("an engine without the mode falls back to supervised", () => {
  assert.deepEqual(supportedPermissionModes("kiro"), ["supervised", "full"]);
  assert.deepEqual(supportedPermissionModes("kiro", { yolo: false }), ["supervised"]);
  assert.equal(effectivePermissionMode("kiro", "auto"), "supervised");
  assert.equal(effectivePermissionMode("kiro", "full", { yolo: false }), "supervised");
  assert.equal(effectivePermissionMode("codex", "accept-edits"), "accept-edits");
});

test("mode of a new session", () => {
  assert.equal(resolvePermissionMode({ permissionMode: "auto", yolo: true, projectDefault: "supervised" }), "auto");
  assert.equal(resolvePermissionMode({ yolo: false, projectDefault: "full" }), "supervised");
  assert.equal(resolvePermissionMode({ projectDefault: "accept-edits" }), "accept-edits");
  assert.equal(resolvePermissionMode({}), "full");
});

test("new Claude threads default to native Auto without changing explicit or legacy modes", () => {
  assert.equal(resolvePermissionMode({ assistant: "claude", fallback: "supervised" }), "auto");
  assert.deepEqual(permissionArgs("claude", "auto"), ["--permission-mode", "auto"]);
  assert.equal(resolvePermissionMode({ assistant: "codex", fallback: "supervised" }), "supervised");
  assert.equal(resolvePermissionMode({ assistant: "claude", projectDefault: "accept-edits" }), "accept-edits");
  assert.equal(resolvePermissionMode({ assistant: "claude", yolo: true }), "full");
});
