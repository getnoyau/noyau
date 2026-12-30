// SPDX-License-Identifier: AGPL-3.0-only
// macOS opens a permission window the first time a program reads the Desktop, Documents, Downloads, a disk or another
// application's data. Noyau's own scans leave those places alone until the person has allowed them; asking what is
// allowed never opens a window (a preflight, through the scripting tool macOS ships).
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ALL_FILES = "SystemPolicyAllFiles";
const AREAS = [
  { id: "desktop", services: ["SystemPolicyDesktopFolder"], at: (home) => [path.join(home, "Desktop")] },
  { id: "documents", services: ["SystemPolicyDocumentsFolder"], at: (home) => [path.join(home, "Documents")] },
  { id: "downloads", services: ["SystemPolicyDownloadsFolder"], at: (home) => [path.join(home, "Downloads")] },
  { id: "disks", services: ["SystemPolicyNetworkVolumes", "SystemPolicyRemovableVolumes"], at: () => ["/Volumes"] },
  { id: "app-data", services: ["SystemPolicyAppData"], at: (home) => ["Containers", "Group Containers"].map((name) => path.join(home, "Library", name)) },
  // No service to ask about: left alone unless everything is allowed.
  { id: "icloud", services: [], at: (home) => [path.join(home, "Library/Mobile Documents")] },
];
export const FOLDER_IDS = ["desktop", "documents", "downloads"];
const STATES = ["granted", "denied", "not-asked"];

const PREFLIGHT = `function run(names) {
  ObjC.import("Foundation");
  $.NSBundle.bundleWithPath("/System/Library/PrivateFrameworks/TCC.framework").load;
  ObjC.bindFunction("TCCAccessPreflight", ["int", ["id", "id"]]);
  return JSON.stringify(names.map(function (name) { return $.TCCAccessPreflight($("kTCCService" + name), $()); }));
}`;

// -> the state of each service, for whatever macOS holds responsible for this server.
export async function preflight(services, run = execFileAsync) {
  const { stdout } = await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", PREFLIGHT, ...services], { timeout: 15_000 });
  return JSON.parse(stdout).map((answer) => STATES[answer] || "unknown");
}

export function createFolderAccess({ platform = process.platform, home = os.homedir(), probe = preflight } = {}) {
  const services = [ALL_FILES, ...new Set(AREAS.flatMap((area) => area.services))];
  let answers = new Map();
  const areas = AREAS.map((area) => ({ ...area, roots: area.at(home).map((root) => root.toLowerCase()) }));
  // Mac volumes ignore case by default, so the comparison does too.
  const areaOf = (file) => {
    const wanted = path.resolve(file).toLowerCase();
    return areas.find((area) => area.roots.some((root) => wanted === root || wanted.startsWith(`${root}/`))) || null;
  };
  const stateOfArea = (area) => {
    if (answers.get(ALL_FILES) === "granted") return "granted";
    const states = area.services.map((service) => answers.get(service) || "unknown");
    if (states.includes("granted")) return "granted";
    return !states.length || states.includes("unknown") ? "unknown" : states[0];
  };
  // Only a known refusal, or a question macOS has yet to put, holds a folder. An answer that cannot be read changes
  // nothing: a backup must never leave a folder out on a guess.
  const isRefused = (area) => ["denied", "not-asked"].includes(stateOfArea(area));
  return {
    async refresh() {
      if (platform !== "darwin") return;
      try {
        const states = await probe(services);
        answers = new Map(services.map((service, index) => [service, states[index]]));
      } catch {
        answers = new Map();
      }
    },
    areaOf: (file) => areaOf(file)?.id || null,
    state: (id) => stateOfArea(areas.find((area) => area.id === id)),
    // Whether reading this now could open a window: the question every scan of Noyau asks first.
    isHeld(file) {
      if (platform !== "darwin" || !file) return false;
      const area = areaOf(file);
      return Boolean(area) && isRefused(area);
    },
    // Before leaving something out for good: asked again, the person may have answered a moment ago.
    async confirmHeld(file) {
      if (!this.isHeld(file)) return false;
      await this.refresh();
      return this.isHeld(file);
    },
    // Names a whole-disk walk skips. By name, so a little more than needed: better than a window.
    heldNames() {
      if (platform !== "darwin") return [];
      return areas.filter(isRefused).flatMap((area) => area.at(home).map((root) => path.basename(root)));
    },
  };
}

export const folderAccess = createFolderAccess();
