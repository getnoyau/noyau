// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { infoPlist, sourceHash } from "../apps/server/screen-control/drivers/macos/app.js";
import { check, checkKept, redact, sign, xcodeTeam } from "./sign-macos-screen-helper.mjs";

const team = (teamID, isFree = 0) => `{\n isFreeProvisioningTeam = ${isFree};\n teamID = ${teamID};\n teamName = "Someone";\n }`;
const xcode = (...teams) => async () => ({ stdout: `{ "someone@example.com" = (\n ${teams.join(",\n ")}\n ); }` });

test("the one paid team of Xcode signs; free teams do not count, and several must be named", async () => {
  assert.equal(await xcodeTeam(xcode(team("ZZZZZ99999", 1), team("ABCDE12345"))), "ABCDE12345");
  await assert.rejects(xcodeTeam(xcode(team("ZZZZZ99999", 1))), /no paid Apple developer team/);
  await assert.rejects(xcodeTeam(xcode(team("ABCDE12345"), team("FGHIJ67890"))), /2 paid teams.*--team/);
  assert.equal(await xcodeTeam(xcode(team("ABCDE12345"), team("FGHIJ67890")), "FGHIJ67890"), "FGHIJ67890");
});

test("neither the account nor the holder's name is printed", () => {
  const text = redact('error: someone.else@example.org cannot use "Developer ID Application: Jane Doe (ABCDE12345)"');
  assert.doesNotMatch(text, /example|Jane/);
  assert.match(text, /<account>.*Developer ID Application: <name> \(ABCDE12345\)/);
});

const details = ({ flags = "0x10000(runtime)", id = "app.noyau.screen-helper", teamId = "ABCDE12345", entitlements = "", archs = "x86_64 arm64" } = {}) => async (command, args) => {
  if (command.endsWith("lipo")) return { stdout: archs };
  if (args[1] === "--entitlements") return { stdout: entitlements };
  return { stdout: "", stderr: `Identifier=${id}\nCodeDirectory v=20500 flags=${flags} hashes=1\nTeamIdentifier=${teamId}\n` };
};
test("a signature that lost or changed something is refused", async () => {
  await checkKept("app", "ABCDE12345", details());
  for (const [change, message] of [[{ flags: "0x0(none)" }, /hardened runtime/], [{ teamId: "FGHIJ67890" }, /team/], [{ id: "x.y" }, /is not app/], [{ entitlements: "<dict><key>a</key></dict>" }, /entitlements/], [{ archs: "arm64" }, /universal/]]) await assert.rejects(checkKept("app", "ABCDE12345", details(change)), message);
});

test("a dry run builds and reads the team, and sends nothing to Apple", async () => {
  const calls = [];
  const lines = [];
  const run = async (command, args) => { calls.push(command.split("/").at(-1)); return command.endsWith("defaults") ? xcode(team("ABCDE12345"))() : { stdout: "", args }; };
  await sign({ team: "ABCDE12345", isDryRun: true, run, build: async () => "app", log: (line) => lines.push(line) });
  assert.deepEqual(calls, ["defaults", "codesign"]);
  assert.match(lines[0], /Nothing was signed with Apple or sent/);
});

test("checking a zip for a release refuses another helper's build and one without the icon", async () => {
  const zip = (hash, hasIcon) => async (command, args) => {
    if (command !== "/usr/bin/ditto") return { stdout: "" };
    const contents = path.join(args.at(-1), "Noyau Screen Helper.app/Contents");
    await fs.mkdir(path.join(contents, "Resources"), { recursive: true });
    await fs.writeFile(path.join(contents, "Info.plist"), infoPlist("app.noyau.screen-helper", hash));
    if (hasIcon) await fs.writeFile(path.join(contents, "Resources/Noyau.icns"), "icon");
    return { stdout: "" };
  };
  await check({ zip: "a.zip", run: zip(sourceHash(), true), log: () => {} });
  // A zip signed from the public tree, where the licence line is part of the file.
  const line = "// SPDX-License-Identifier: AGPL-3.0-only\n";
  const source = fsSync.readFileSync(new URL("../apps/server/screen-control/drivers/macos/helper.swift", import.meta.url), "utf8");
  const published = crypto.createHash("sha256").update(source.startsWith(line) ? source : line + source).digest("hex").slice(0, 12);
  await check({ zip: "a.zip", run: zip(published, true), log: () => {} });
  await assert.rejects(check({ zip: "a.zip", run: zip("older", true), log: () => {} }), /another version of the helper/);
  await assert.rejects(check({ zip: "a.zip", run: zip(sourceHash(), false), log: () => {} }), /no Noyau icon/);
});
