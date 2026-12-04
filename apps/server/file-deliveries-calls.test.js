// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { deliveriesFromCalls } from "./file-deliveries.js";

const projects = { "p-atlas": { name: "Atlas" }, "p-orbit": { name: "Orbit" } };
const call = (command, extra = {}) => ({ kind: "command", status: "ok", at: 1000, endedAt: 2000, command, ...extra });

test("put commands of the agent become deliveries, with name and project resolved", () => {
  const found = deliveriesFromCalls([
    call("node /x/scripts/noyau-file.mjs put scripts/coffre.svg coffre-original.svg atlas && node /x/scripts/noyau-file.mjs put /tmp/a.png apercu.png Atlas"),
    call("node scripts/noyau-file.mjs put dist/app.apk orbit"),
    call("node scripts/noyau-file.mjs put \"/tmp/mon rendu.png\""),
  ], { projects, defaultProjectId: "p-orbit" });
  assert.deepEqual(found.map(({ projectId, name }) => `${projectId}/${name}`), ["p-atlas/coffre-original.svg", "p-atlas/apercu.png", "p-orbit/app.apk", "p-orbit/mon rendu.png"]);
  assert.equal(found[0].at, 2000);
});

test("failed puts, other commands and puts without a project are ignored", () => {
  assert.deepEqual(deliveriesFromCalls([
    call("node scripts/noyau-file.mjs put a.png", { status: "error", exitCode: 1 }),
    call("node scripts/noyau-file.mjs list"),
    { kind: "read", command: "node scripts/noyau-file.mjs put a.png" },
  ], { projects, defaultProjectId: "p-atlas" }), []);
  assert.deepEqual(deliveriesFromCalls([call("node scripts/noyau-file.mjs put a.png")], { projects }), []);
});
