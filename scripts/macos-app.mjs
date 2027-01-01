// SPDX-License-Identifier: AGPL-3.0-only
// The application "Noyau" on this Mac: under it, macOS asks for permissions once, as "Noyau".
//   node scripts/macos-app.mjs on --zip <notarized zip> [--restart]
//   node scripts/macos-app.mjs off [--restart]     back to starting Node directly
import path from "node:path";
import { restart, turnOff, turnOn } from "../apps/server/macos-app/install.js";

const [action, ...args] = process.argv.slice(2);
const zipAt = args.indexOf("--zip");
const isRestart = args.includes("--restart");

try {
  if (process.platform !== "darwin") throw new Error("This is for macOS only.");
  if (action === "on") {
    await turnOn({ zip: zipAt < 0 ? "" : path.resolve(args[zipAt + 1] || "") });
    // Loaded again in every case: an earlier "on" without --restart left launchd with the old file.
    if (isRestart) await restart({ isFileChanged: true });
    console.log(isRestart ? "Noyau restarted under its application." : "Installed. Run again with --restart to use it now.");
  } else if (action === "off") {
    await turnOff();
    if (isRestart) await restart({});
    console.log(isRestart ? "Noyau restarted with Node directly." : "Off. Node starts directly at the next restart.");
  } else throw new Error("Usage: node scripts/macos-app.mjs on [--zip <file>] [--restart] | off [--restart]");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
