// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";
import { isSensitivePanel } from "./settings-panels.js";

const shows = (title, panel, app = "System Settings") => isSensitivePanel({ app, title, ...(panel === undefined ? {} : { panel }) });

test("the panel's id decides, whatever the title says", () => {
  for (const id of ["privacy", "system", "online-accounts", "sharing", "network"]) assert.equal(shows("Settings", id, "Gnome-control-center"), true, id);
  for (const id of ["display", "sound", "background", "wifi", "bluetooth", "power", "keyboard"]) assert.equal(shows("Settings", id, "Gnome-control-center"), false, id);
  assert.equal(shows("Settings", "privacy", "org.gnome.Settings"), true, "the name Wayland gives");
  assert.equal(isSensitivePanel({ app: "Réglages", appId: "org.gnome.Settings", title: "Réglages", panel: "privacy" }), true);
  assert.equal(shows("Settings", null), true, "a panel that cannot be read asks for the card");
});

const windows = (title, panel) => shows(title, panel, "SystemSettings");

test("Windows Settings without its heading asks for the card: any page may be shown", () => {
  for (const title of ["Settings", "Paramètres", ""]) assert.equal(windows(title), true, title);
  assert.equal(windows("Settings - Accounts - Sign-in options"), true);
  assert.equal(windows("Paramètres - Système - Écran"), false);
});

test("a Windows page whose names are unknown or translated asks for the card", () => {
  for (const names of ["Nieznane_Ustawienie", "Użytkownicy_Dodaj", "ユーザー_追加", "Display_Resolution Nieznane_Ustawienie", "Display", ""]) assert.equal(windows("Ustawienia", names), true, names);
  assert.equal(windows("Ustawienia", "Display_Resolution Display_Scaling"), false);
  assert.equal(windows("Paramètres Comptes", "Display_Resolution"), true, "the heading still counts");
  assert.equal(shows("Settings", "wifi", "Gnome-control-center"), false, "only Windows: GNOME's ids are the same in every language");
});

function fakeDriver(window, extra) {
  const pressed = [];
  return {
    pressed, open: async () => {}, close: () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false,
    pointer: async () => ({ x: 1, y: 1 }), move: async () => {}, button: async () => { pressed.push("button"); }, press: async (key) => { pressed.push(key); }, releaseAll: async () => {},
    isPasswordFocused: async () => false, windows: async () => [window], focusWindow: async () => true, ...extra,
  };
}

test("a click in GNOME Settings is judged by the panel shown, and refused when it cannot be read", async (t) => {
  const window = { id: 3, title: "Settings", app: "Gnome-control-center", x: 0, y: 0, width: 900, height: 600, isActive: true };
  let panel = "display";
  const driver = fakeDriver(window, { settingsPanel: async () => { if (panel instanceof Error) throw panel; return panel; } });
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", driver, mode: "autonomous" }).start();
  t.after(() => session.close());
  await session.act("agent", { type: "press", key: "Enter" });
  assert.deepEqual(driver.pressed, ["Enter"]);
  for (panel of ["privacy", null, new Error("no answer")]) await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), /one-tap confirmation first \(system\)/);
  assert.deepEqual(driver.pressed, ["Enter"], "nothing else was pressed");
});

test("nothing is clicked, typed or shown when the system cannot say which window is in front", async (t) => {
  const window = { id: 3, title: "Notes", app: "notes", x: 0, y: 0, width: 900, height: 600, isActive: true };
  let isReadable = true;
  let field = async () => false;
  const driver = fakeDriver(window, {
    windows: async () => { if (!isReadable) throw new Error("The host did not answer."); return [window]; },
    isPasswordFocused: () => field(), type: async (text) => { driver.pressed.push(text); },
  });
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", driver, mode: "autonomous" }).start();
  t.after(() => session.close());
  isReadable = false;
  for (const action of [{ type: "press", key: "Enter" }, { type: "click", x: 5, y: 5 }]) await assert.rejects(session.act("agent", action), { statusCode: 503 });
  await assert.rejects(session.screenshot(), { statusCode: 503 });
  isReadable = true;
  field = async () => { throw new Error("The host did not answer."); };
  await assert.rejects(session.act("agent", { type: "type", text: "secret" }), { statusCode: 503 });
  assert.deepEqual(driver.pressed, [], "nothing reached the screen");
  field = async () => false;
  await session.act("agent", { type: "press", key: "Enter" });
  assert.deepEqual(driver.pressed, ["Enter"], "it goes on once the system answers");
});
