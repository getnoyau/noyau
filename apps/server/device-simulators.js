// SPDX-License-Identifier: AGPL-3.0-only
// Mobile device & simulator control (Android ADB/AVD + iOS simctl on macOS).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { heavySpawn } from "./heavy-process.js";

const execFileAsync = promisify(execFile);

async function runCmd(bin, args, timeout = 8000) {
  try {
    const { stdout } = await execFileAsync(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024 });
    return { ok: true, stdout };
  } catch (error) {
    return { ok: false, error: error.message, stdout: "" };
  }
}

export async function listSimulators() {
  const android = [];
  const avds = [];
  const ios = [];

  const adb = await runCmd("adb", ["devices", "-l"]);
  if (adb.ok) {
    for (const line of adb.stdout.split("\n").slice(1)) {
      const m = line.trim().match(/^(\S+)\s+(device|offline|unauthorized)(.*)$/);
      if (!m) continue;
      const model = /model:(\S+)/.exec(m[3])?.[1]?.replace(/_/g, " ") || m[1];
      android.push({ id: m[1], name: model, state: m[2], kind: "android", emulator: m[1].startsWith("emulator-") });
    }
  }

  const emu = await runCmd("emulator", ["-list-avds"]);
  if (emu.ok) {
    for (const line of emu.stdout.split("\n").map((l) => l.trim()).filter(Boolean)) avds.push({ id: line, name: line, kind: "android" });
  }

  if (process.platform === "darwin") {
    const sim = await runCmd("xcrun", ["simctl", "list", "devices", "--json"]);
    if (sim.ok) {
      try {
        const parsed = JSON.parse(sim.stdout);
        for (const [runtime, list] of Object.entries(parsed.devices || {})) {
          for (const dev of list || []) {
            if (!dev.isAvailable) continue;
            ios.push({ id: dev.udid, name: dev.name, state: dev.state, runtime: runtime.split(".").pop(), kind: "ios" });
          }
        }
      } catch {}
    }
  }

  return { android, avds, ios };
}

export async function bootSimulator({ kind, id }) {
  const cleanId = String(id || "").trim();
  if (!cleanId || /[^\w.-]/.test(cleanId)) throw Object.assign(new Error("Invalid simulator id."), { statusCode: 400 });
  if (kind === "ios") {
    const res = await runCmd("xcrun", ["simctl", "boot", cleanId], 20_000);
    if (!res.ok) throw new Error(res.error || "Failed to boot iOS simulator.");
    return { ok: true };
  }
  if (kind === "android") {
    const child = heavySpawn("emulator")("emulator", ["-avd", cleanId], { detached: true, stdio: "ignore" });
    // Without a listener, a missing emulator would end the server.
    await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    child.unref();
    return { ok: true };
  }
  throw Object.assign(new Error("Unsupported simulator kind."), { statusCode: 400 });
}

export async function stopSimulator({ kind, id }) {
  const cleanId = String(id || "").trim();
  if (!cleanId || /[^\w:.-]/.test(cleanId)) throw Object.assign(new Error("Invalid device id."), { statusCode: 400 });
  if (kind === "ios") {
    const res = await runCmd("xcrun", ["simctl", "shutdown", cleanId], 15_000);
    if (!res.ok) throw new Error(res.error || "Failed to shut down iOS simulator.");
    return { ok: true };
  }
  if (kind === "android") {
    const res = await runCmd("adb", ["-s", cleanId, "emu", "kill"], 10_000);
    if (!res.ok) throw new Error(res.error || "Failed to stop Android emulator.");
    return { ok: true };
  }
  throw Object.assign(new Error("Unsupported simulator kind."), { statusCode: 400 });
}
