// SPDX-License-Identifier: AGPL-3.0-only
// The helper holds the screen permissions: no release may hold a way to make it serve another program than the Noyau service.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { LABEL } from "../../../platform/service-launchd.js";

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const source = fs.readFileSync(file("./helper.swift"), "utf8");

test("the shipped helper has one build, and it serves the launchd service only", () => {
  assert.doesNotMatch(source, /^\s*#(?:if|elseif|else)\b/m, "no conditional compilation");
  assert.equal(/^let serviceLabel = "([^"]+)"$/m.exec(source)?.[1], LABEL);
  const isServed = /^func isServed\(.*?\n}\n/ms.exec(source)[0];
  assert.deepEqual(isServed.match(/return [^}\n]+/g).map((line) => line.trim()), ["return false", "return false", "return pid == servicePid() && startedWithoutDebugSignal(pid)"]);
  // Who is served comes from nothing the starter of the app chooses.
  assert.doesNotMatch(source.slice(source.indexOf("let serviceLabel")), /CommandLine|environment\[|getenv/);
});

test("build.sh fails when given a compile option", () => {
  const out = path.join(os.tmpdir(), `noyau-helper-refused-${process.pid}`);
  for (const options of [["-D", "NOYAU_ANY_PEER"], ["-DANY"]]) {
    const result = spawnSync("sh", [file("./build.sh"), out, ...options], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no compile option/);
  }
  assert.equal(fs.existsSync(out), false);
});

const hasSwift = process.platform === "darwin" && spawnSync("xcrun", ["-f", "swiftc"]).status === 0;

test("the helper tells a server started without the debug signal from one that any process can open", { skip: !hasSwift && "needs a Mac with swiftc", timeout: 120_000 }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-helper-args-"));
  const children = [];
  t.after(() => { for (const child of children) child.kill(); fs.rmSync(folder, { recursive: true, force: true }); });
  const check = /^func startedWithoutDebugSignal\(.*?\n}\n/ms.exec(source)[0];
  fs.writeFileSync(path.join(folder, "main.swift"), `import Foundation\n${check}print(startedWithoutDebugSignal(pid_t(CommandLine.arguments[1])!))\n`);
  const built = spawnSync("swiftc", ["-o", path.join(folder, "check"), path.join(folder, "main.swift")], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const script = path.join(folder, "server.js");
  fs.writeFileSync(script, "setTimeout(() => {}, 60_000);");
  const answer = async (args) => {
    const child = spawn(process.execPath, args, { stdio: "ignore" });
    children.push(child);
    await new Promise((resolve) => { child.once("spawn", resolve); });
    return spawnSync(path.join(folder, "check"), [String(child.pid)], { encoding: "utf8" }).stdout.trim();
  };
  assert.equal(await answer(["--disable-sigusr1", script]), "true");
  assert.equal(await answer([script]), "false");
  assert.equal(await answer([script, "--disable-sigusr1"]), "false", "an argument of the script is not an option of Node");
});

test("a notification opens a web address and nothing else", { skip: !hasSwift && "needs a Mac with swiftc", timeout: 120_000 }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-helper-url-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const check = /^func webAddress\(.*?\n}\n/ms.exec(source)[0];
  fs.writeFileSync(path.join(folder, "main.swift"), `import Foundation\n${check}for value in CommandLine.arguments.dropFirst() { print(webAddress(value) != nil) }\n`);
  const built = spawnSync("swiftc", ["-o", path.join(folder, "check"), path.join(folder, "main.swift")], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const answers = (values) => spawnSync(path.join(folder, "check"), values, { encoding: "utf8" }).stdout.trim().split("\n");
  assert.deepEqual(answers(["http://127.0.0.1:4380/?agent=a", "HTTPS://noyau.example/x"]), ["true", "true"]);
  assert.deepEqual(answers(["file:///Applications/Utilities/Terminal.app", "x-apple.systempreferences:com.apple.preference.security", "javascript:alert(1)", "http:///nohost", "", `http://x/${"a".repeat(2100)}`]), Array(6).fill("false"));
});

test("no field of a request is called id: that is the request's own number", () => {
  assert.doesNotMatch(source, /request\["id"\]/);
});
