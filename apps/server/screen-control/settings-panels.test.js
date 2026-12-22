// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { Confirmations } from "./confirm.js";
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

test("without an id, sensitive panels are known by name in French, German and Spanish too", () => {
  const sensitive = {
    fr: ["Comptes", "Confidentialité et sécurité", "Sécurité", "Mise à jour Windows", "Récupération", "Utilisateurs et groupes", "Réinitialiser", "Mots de passe"],
    de: ["Konten", "Datenschutz und Sicherheit", "Windows-Sicherheit", "Windows Update", "Wiederherstellung", "Benutzer", "Passwörter", "Zurücksetzen", "Datenträger"],
    es: ["Cuentas", "Privacidad y seguridad", "Actualización de Windows", "Recuperación", "Usuarios", "Contraseñas", "Discos"],
    other: ["Accounts", "Sicurezza", "Segurança", "Beveiliging", "Учётные записи", "アカウント"],
  };
  for (const title of Object.values(sensitive).flat()) assert.equal(shows(title), true, title);
  assert.equal(shows("Se\u0301curite\u0301"), true, "accents written as separate marks, as macOS does");
  for (const title of ["Display", "Affichage", "Son", "Bluetooth et appareils", "Anzeige", "Töne", "Personalisierung", "Pantalla", "Sonido", "Personalización", "Paramètres", "Settings"]) assert.equal(shows(title), false, title);
  assert.equal(shows("Comptes", undefined, "google-chrome"), false, "only the settings app");
});

test("the settings app of macOS is known by its translated names and by its bundle id", () => {
  for (const app of ["System Settings", "Réglages Système", "Systemeinstellungen", "Ajustes del Sistema"]) assert.equal(shows("Users & Groups", undefined, app), true, app);
  assert.equal(isSensitivePanel({ app: "システム設定", appId: "com.apple.systempreferences", title: "x", panel: "com.apple.Users-Groups-Settings.extension" }), true);
  const mac = (panel) => isSensitivePanel({ app: "System Settings", appId: "com.apple.systempreferences", title: "x", panel });
  for (const id of ["settings.PrivacySecurity", "Passwords-Settings", "Touch-ID-Settings", "Network-Settings", "Sharing-Settings", "Software-Update-Settings", "Transfer-Reset-Settings", "systempreferences.AppleIDSettings", "NetworkExtensionSettingsUI.NESettingsUI", "Lock-Screen-Settings", "LoginItems-Settings"]) assert.equal(mac(`com.apple.${id}.extension`), true, id);
  for (const id of ["Appearance-Settings", "Sound-Settings", "Displays-Settings"]) assert.equal(mac(`com.apple.${id}.extension`), false, id);
});

const windows = (title, panel) => shows(title, panel, "SystemSettings");

test("Windows Settings without its heading asks for the card: any page may be shown", () => {
  for (const title of ["Settings", "Paramètres", ""]) assert.equal(windows(title), true, title);
  assert.equal(windows("Settings - Accounts - Sign-in options"), true);
  assert.equal(windows("Paramètres - Système - Écran"), false);
});

test("Windows Settings is judged by the names of the page's controls, as measured on a real one", async () => {
  const { pages } = JSON.parse(await fs.readFile(new URL("./windows-settings-pairs.fixture.json", import.meta.url), "utf8"));
  // About, Start and the hub pages (no names) ask for the card without need: accepted, a narrower rule could miss a sensitive page.
  const free = ["powersleep", "display", "sound", "bluetooth", "personalization", "network-status", "storagesense", "home", "easeofaccess-display", "mousetouchpad", "usb", "fonts", "taskbar", "themes", "colors", "personalization-background", "notifications", "quiethours", "multitasking", "nightlight", "typing", "easeofaccess-mousepointer", "easeofaccess-narrator", "dateandtime"];
  for (const [page, names] of Object.entries(pages)) assert.equal(windows("Settings", names || null), !free.includes(page), page);
});

test("a measured Windows page that asks for the card also asks while only part of its controls are there", async () => {
  const { pages } = JSON.parse(await fs.readFile(new URL("./windows-settings-pairs.fixture.json", import.meta.url), "utf8"));
  const harmless = Object.values(pages).filter((names) => names && !windows("Settings", names)).flatMap((names) => names.split(" "));
  for (const [page, names] of Object.entries(pages).filter(([, names]) => names && windows("Settings", names))) {
    const pairs = names.split(" ");
    for (const pair of pairs) assert.equal(windows("Settings", pair), true, `${page}: ${pair} alone`);
    // Every control that a harmless page has too: the most harmless this page can look.
    const common = pairs.filter((pair) => harmless.includes(pair));
    if (common.length) assert.equal(windows("Settings", common.join(" ")), true, `${page}: ${common.join(" ")}`);
  }
});

test("a Windows page whose names are unknown or translated asks for the card", () => {
  for (const names of ["Nieznane_Ustawienie", "Użytkownicy_Dodaj", "ユーザー_追加", "Display_Resolution Nieznane_Ustawienie", "Display", ""]) assert.equal(windows("Ustawienia", names), true, names);
  assert.equal(windows("Ustawienia", "Display_Resolution Display_Scaling"), false);
  assert.equal(windows("Paramètres Comptes", "Display_Resolution"), true, "the heading still counts");
  assert.equal(shows("Settings", "wifi", "Gnome-control-center"), false, "only Windows: GNOME's ids are the same in every language");
});

test("an unknown intent, or the plan's, does not switch the card off", () => {
  const confirmations = new Confirmations();
  const accounts = { app: "SystemSettings", title: "Comptes" };
  for (const intent of ["none", "safe", "plan", ""]) assert.equal(confirmations.needed({ type: "click", intent }, accounts), "system", intent);
  assert.equal(confirmations.needed({ type: "click", intent: "delete" }, accounts), "system", "a declared intent does not replace what the window needs");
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

test("a refused focus is told apart from a closed window", async (t) => {
  const window = { id: 3, title: "Notes", app: "notes", x: 0, y: 0, width: 900, height: 600, isActive: false };
  let isOpen = true;
  let closesMeanwhile = false;
  const driver = fakeDriver(window, { windows: async () => (isOpen ? [window] : []), focusWindow: async () => { if (closesMeanwhile) isOpen = false; return false; } });
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", driver, mode: "autonomous" }).start();
  t.after(() => session.close());
  await assert.rejects(session.act("agent", { type: "focus", id: 3 }), (error) => error.statusCode === 409 && /still open, but the system refused/.test(error.message));
  await assert.rejects(session.act("agent", { type: "focus", id: 9 }), { statusCode: 404 });
  closesMeanwhile = true;
  await assert.rejects(session.act("agent", { type: "focus", id: 3 }), /not open any more/);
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

test("the agent reads what the driver wrote for it, never a technical error", async (t) => {
  const window = { id: 3, title: "Notes", app: "notes", x: 0, y: 0, width: 900, height: 600, isActive: true };
  const forAgent = Object.assign(new Error("The sharing was stopped: run ask."), { isForAgent: true });
  const technical = new Error("BadWindow 0x3f");
  for (const method of ["isLocked", "windows", "windowAt", "isPasswordFocused"]) {
    let error = null;
    const answers = { isLocked: false, windows: [window], windowAt: window, isPasswordFocused: false };
    const driver = fakeDriver(window, Object.fromEntries(Object.entries(answers).map(([name, value]) => [name, async () => { if (name === method && error) throw error; return value; }])));
    let nowMs = 1_000_000;
    const session = await new ScreenSession({ sessionId: "noyau-agent-own", driver, mode: "autonomous", now: () => nowMs }).start();
    t.after(() => session.close());
    const action = method === "isPasswordFocused" ? { type: "type", text: "hello" } : { type: "click", x: 5, y: 5 };
    for (const [thrown, message] of [[forAgent, /^The sharing was stopped: run ask\.$/], [technical, /^The system did not say what is on the screen/]]) {
      error = thrown;
      nowMs += 60_000;
      await assert.rejects(session.act("agent", action), { statusCode: 503, message }, method);
    }
  }
});

test("a click in the Accounts pages of the Windows Settings waits for the card, named rows or not", async (t) => {
  const pages = ["", " - Accounts", " - Accounts - Passkeys", " - Accounts - Sign-in options", " - Accounts - Your info"];
  for (const page of pages) {
    for (const panel of page ? [undefined, null] : [undefined]) {
      const window = { id: 3, title: `Settings${page}`, app: "SystemSettings", x: 0, y: 0, width: 900, height: 600, isActive: true };
      const pressed = [];
      const driver = fakeDriver(window, { button: async (_name, isDown) => { if (isDown) pressed.push("button"); }, settingsPanel: async () => panel });
      const session = await new ScreenSession({ sessionId: "noyau-agent-own", driver, mode: "autonomous" }).start();
      t.after(() => session.close());
      await assert.rejects(session.act("agent", { type: "click", x: 5, y: 5 }), /confirmation first \(system\)/, window.title);
      assert.deepEqual(pressed, [], window.title);
    }
  }
});
