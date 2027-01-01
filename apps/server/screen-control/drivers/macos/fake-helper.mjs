// SPDX-License-Identifier: AGPL-3.0-only
// Stands in for the Swift helper in tests: same protocol, canned answers, every request echoed into the log file.
import fs from "node:fs";
import readline from "node:readline";

const out = (object, bytes) => {
  process.stdout.write(`${JSON.stringify(bytes ? { ...object, bytes: bytes.length } : object)}\n`);
  if (bytes) process.stdout.write(bytes);
};
out({ event: "ready", accessibility: process.env.FAKE_ACCESSIBILITY !== "0", screen: process.env.FAKE_SCREEN !== "0", watching: true, scale: 2 });
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, `${line}\n`);
  const reply = (result, bytes) => out({ id: request.id, ok: true, result }, bytes);
  if (process.env.FAKE_UNREADABLE && ["locked", "passwordFocused", "focusedField", "windows"].includes(request.cmd)) return out({ id: request.id, ok: false, error: "The state could not be read.", code: "unreadable" });
  switch (request.cmd) {
    // The file says how the screen is: "open", "asleep", "locked", or "gone" for a helper that stops when asked.
    case "locked": {
      const state = process.env.FAKE_LOCK ? fs.readFileSync(process.env.FAKE_LOCK, "utf8").trim() : "open";
      if (state === "gone") process.exit(1);
      return reply(state !== "open");
    }
    case "permissions": return reply({ accessibility: process.env.FAKE_ACCESSIBILITY !== "0", screen: process.env.FAKE_SCREEN !== "0", watching: true });
    case "powerChoice": return reply(process.env.FAKE_POWER === "1");
    case "passwordAsked": return reply(process.env.FAKE_PASSWORD_ASKED === "1");
    case "size": if (process.env.FAKE_WATCHLOST) out({ event: "watchLost" }); return reply({ widthPx: 2880, heightPx: 1800, scale: 2 });
    case "banner": return reply(true);
    case "document": return reply({ url: "http://shop.test/", lines: [{ text: "Shop", kind: "text" }], hasGap: false });
    case "capture": {
      const { width = 2880, height = 1800 } = request.region || {};
      return reply({ widthPx: width, heightPx: height }, Buffer.alloc(width * height * 4, 7));
    }
    case "pointer": return reply({ x: 10, y: 20, mask: 0 });
    case "windows": return reply(process.env.FAKE_SAFARI ? [{ id: 6, title: "Page", app: "Safari", appId: "com.apple.Safari", x: 0, y: 0, width: 800, height: 600, isActive: true }] : process.env.FAKE_NO_ACTIVE ? [{ id: 5, title: "Notes", app: "Notes", appId: "com.apple.Notes", x: 0, y: 0, width: 800, height: 600, isActive: false }] : [{ id: 5, title: "Notes", app: "Notes", appId: "com.apple.Notes", x: 0, y: 0, width: 800, height: 600, isActive: true }]);
    case "windowAt": return reply(request.x === 1 ? { id: 5, title: "Notes", app: "Notes", appId: "com.apple.Notes" } : null);
    case "readPage": return reply({ title: "Shop", url: "http://shop.test/", text: "", controls: [], ...(process.env.FAKE_OPEN_LIST ? { hasOpenList: true, controls: [{ tag: "option", type: "", label: "Noyau Shop Paris", x: 5, y: 6, width: 100, height: 20, inBrowserList: true }] } : {}) });
    case "focus": return reply(request.window === 5 ? true : false);
    case "press": return request.combo === "Bogus"
      ? out({ id: request.id, ok: false, error: "Unknown key.", code: "bad-request" })
      : reply(true);
    case "settingsPanel": return reply(request.window === 5 ? { isSettings: true, panel: "com.apple.Wi-Fi-Settings.extension" } : request.window === 6 ? { isSettings: true } : { isSettings: false });
    case "focusedField": return reply({ kind: "line", sites: ["https://pay.example", "https://shop.example"] });
    case "fieldValue": return reply("typed text");
    case "emitInput": out({ event: "input", kind: "stop" }); return reply(true);
    default: return reply(true);
  }
});
