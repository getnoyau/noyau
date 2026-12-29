// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

const APPS = {
  notes: [{ name: "Notes", bundleId: "com.apple.Notes", path: "/a/Notes.app", aliases: ["Notes"] }],
  calculette: [{ name: "Calculator", bundleId: "com.apple.calculator", path: "/a/Calculator.app", aliases: ["Calculator"] }],
  // Asked for under an innocent name: what is found decides.
  helper: [{ name: "Terminal", bundleId: "com.apple.Terminal", path: "/a/Terminal.app", aliases: ["Terminal", "helper"] }],
  "mots de passe": [{ name: "Passwords", bundleId: "com.apple.Passwords", path: "/a/Passwords.app", aliases: [] }],
  "script editor": [{ name: "Script Editor", bundleId: "com.apple.ScriptEditor2", path: "/a/Script Editor.app", aliases: [] }],
  spotlight: [{ name: "Spotlight", bundleId: "com.apple.Spotlight", path: "/a/Spotlight.app", aliases: [] }],
  noyau: [{ name: "Noyau", bundleId: "com.example.wrapper", path: "/a/Noyau.app", aliases: [] }],
  bank: [{ name: "My Bank", bundleId: "com.example.money", path: "/a/My Bank.app", aliases: [] }],
  applet: [{ name: "Tidy", bundleId: "com.apple.automator.Tidy", path: "/a/Tidy.app", aliases: [], isScript: true }],
  firefox: [{ name: "Firefox", bundleId: "org.mozilla.firefox", path: "/a/Firefox.app", aliases: [] }],
  twice: [{ name: "Twice", bundleId: "a.one", path: "/a/1.app", aliases: [] }, { name: "Twice", bundleId: "a.two", path: "/b/2.app", aliases: [] }],
};

async function setup({ mode = "autonomous" } = {}) {
  const opened = [];
  const driver = {
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, isPasswordFocused: async () => false,
    pointer: async () => ({ x: 1, y: 1 }), releaseAll: async () => {}, close: () => {},
    capture: async () => ({ widthPx: 64, heightPx: 36, data: Buffer.alloc(64 * 36 * 4) }),
    windows: async () => [{ id: 1, title: "Untitled", app: "TextEdit", x: 0, y: 0, width: 800, height: 600, isActive: true }],
    findApps: async (name) => APPS[name.toLowerCase()] || [],
    openApp: async (app) => { opened.push(app.path); },
  };
  const session = new ScreenSession({ sessionId: "s", driver, mode, openPage: async (url, browser) => { opened.push(`${url} in ${browser?.name || "default"}`); return url; } });
  await session.start();
  return { session, opened, driver };
}

test("an application is opened by the path of what was found", async () => {
  const { session, opened } = await setup();
  await session.act("agent", { type: "open-app", name: "Notes" });
  await session.act("agent", { type: "open-app", name: "Calculette" });
  assert.deepEqual(opened, ["/a/Notes.app", "/a/Calculator.app"]);
  await session.close();
});

test("off-limits applications are refused on what was found, whatever was typed, and nothing is opened", async () => {
  const { session, opened } = await setup();
  for (const name of ["helper", "Mots de passe", "Script Editor", "Spotlight", "Noyau", "bank", "applet"]) {
    await assert.rejects(session.act("agent", { type: "open-app", name }), { statusCode: 403 }, name);
  }
  await assert.rejects(session.act("agent", { type: "open-app", name: "nothing" }), { statusCode: 404 });
  await assert.rejects(session.act("agent", { type: "open-app", name: "twice" }), { statusCode: 409 });
  assert.deepEqual(opened, []);
  await session.close();
});

test("a page opens in the browser named, and only in a browser", async () => {
  const { session, opened } = await setup();
  await session.act("agent", { type: "open", url: "https://example.com/" });
  await session.act("agent", { type: "open", url: "https://example.com/", browser: "Firefox" });
  await assert.rejects(session.act("agent", { type: "open", url: "https://example.com/", browser: "Notes" }), { statusCode: 400 });
  assert.deepEqual(opened, ["https://example.com/ in default", "https://example.com/ in Firefox"]);
  await session.close();
});

test("on a Windows screen an opened page is to be checked, since Windows answers done either way", async () => {
  const { session, driver } = await setup();
  assert.equal((await session.act("agent", { type: "open", url: "https://example.com/" })).hint, undefined);
  driver.id = "windows";
  assert.match((await session.act("agent", { type: "open", url: "https://example.com/" })).hint, /take a screenshot/);
  await session.close();
});

test("a system without it says so", async () => {
  const { session, driver } = await setup();
  delete driver.findApps;
  await assert.rejects(session.act("agent", { type: "open-app", name: "Notes" }), { statusCode: 503 });
  await session.close();
});

test("in Supervised mode an application is not started before the founder approved the plan", async () => {
  const { session, opened } = await setup({ mode: "supervised" });
  await assert.rejects(session.act("agent", { type: "open-app", name: "Notes" }), { statusCode: 409 });
  assert.deepEqual(opened, []);
  await session.close();
});

test("Hyper and Tabby are terminals too", async () => {
  const { deniedWindow } = await import("./deny.js");
  for (const [app, appId] of [["Hyper", "co.zeit.hyper"], ["Tabby", "org.tabby"]]) assert.equal(deniedWindow({ app, appId, title: app }), "terminal", app);
});
