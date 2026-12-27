// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { unzipSync } from "fflate";
import { BROWSERS, BrowserInstaller, PRESET_FILE, desktopWithExtension, extensionZip, locate, macLauncherScript, profilesOf, windowsShortcutScript, withExtensionFlags, withoutExtensionFlags } from "./chrome-browsers.js";

const chrome = BROWSERS.find((browser) => browser.id === "chrome");

const chromium = BROWSERS.find((browser) => browser.id === "chromium");
test("flags: the copy is loaded, the switch kept on, other disabled features kept; removed cleanly", () => {
  assert.deepEqual(withExtensionFlags(["--profile-directory=Profile 1", "--load-extension=/old"], "/x"), ["--profile-directory=Profile 1", "--load-extension=/x", "--disable-features=DisableLoadExtensionCommandLineSwitch"]);
  assert.deepEqual(withExtensionFlags(["--disable-features=Foo"], "/x"), ["--disable-features=Foo,DisableLoadExtensionCommandLineSwitch", "--load-extension=/x"]);
  assert.deepEqual(withoutExtensionFlags(["--disable-features=Foo,DisableLoadExtensionCommandLineSwitch", "--load-extension=/x", "--restore-last-session"]), ["--disable-features=Foo", "--restore-last-session"]);
});

test("Linux menu entry: every Exec line starts the browser with the copy, %U stays last", () => {
  const text = "[Desktop Entry]\nName=Google Chrome\nExec=/usr/bin/google-chrome-stable %U\n\n[Desktop Action new-window]\nExec=/usr/bin/google-chrome-stable\n";
  const out = desktopWithExtension(text, "/home/u/.local/share/noyau/chrome-extension/chrome");
  assert.match(out, /^\[Desktop Entry\]\nX-Noyau-Extension=\/home\/u/);
  assert.match(out, /Exec=\/usr\/bin\/google-chrome-stable --load-extension=\/home\/u\/\.local\/share\/noyau\/chrome-extension\/chrome --disable-features=DisableLoadExtensionCommandLineSwitch %U/);
  assert.equal(out.match(/--load-extension=/g).length, 2);
  assert.equal(desktopWithExtension(out, "/y").match(/--load-extension=/g).length, 2, "installing again replaces, never doubles");
  assert.equal(desktopWithExtension(out, "/y").match(/X-Noyau-Extension=/g).length, 1);
});

test("macOS and Windows: a launcher and the shortcuts carry the same flags", () => {
  assert.match(macLauncherScript("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Users/u/x"), /^#!\/bin\/sh\nexec '\/Applications\/Google Chrome\.app\/Contents\/MacOS\/Google Chrome' '--load-extension=\/Users\/u\/x' '--disable-features=DisableLoadExtensionCommandLineSwitch' "\$@"/);
  const script = windowsShortcutScript("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Users\\u\\noyau");
  assert.match(script, /TargetPath -ne 'C:\\Program Files\\Google\\Chrome\\Application\\chrome\.exe'/);
  assert.match(script, /--load-extension=C:\\Users\\u\\noyau --disable-features=DisableLoadExtensionCommandLineSwitch/);
  assert.doesNotMatch(windowsShortcutScript("C:\\c.exe", "C:\\n", { remove: true }), /--load-extension=C:/);
});

test("detection: each platform's paths, profiles with the last used first", async () => {
  const has = (paths) => async (file) => paths.includes(file);
  assert.deepEqual(await locate(chrome, { platform: "linux", home: "/home/u", has: has(["/opt/google/chrome/chrome"]) }), { exe: "/opt/google/chrome/chrome", dataDir: "/home/u/.config/google-chrome" });
  assert.equal((await locate(chrome, { platform: "darwin", home: "/Users/u", has: has(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]) })).dataDir, "/Users/u/Library/Application Support/Google/Chrome");
  const win = await locate(chrome, { platform: "win32", env: { ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, has: has(["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]) });
  assert.equal(win.dataDir, "C:\\Users\\u\\AppData\\Local\\Google\\Chrome\\User Data");
  assert.equal(await locate(chrome, { platform: "linux", home: "/home/u", has: has([]) }), null);
  const read = async () => ({ profile: { last_used: "Profile 1", info_cache: { Default: { name: "Sam" }, "Profile 1": { name: "work" } } } });
  assert.deepEqual(await profilesOf("/x", { read }), [{ dir: "Profile 1", name: "work" }, { dir: "Default", name: "Sam" }]);
  assert.deepEqual(await profilesOf("/x", { read: async () => null }), [{ dir: "Default", name: "Default" }]);
});

test("installer: copy, preset key, menu entry, restart; status; remove revokes and restores", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-installer-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, "source");
  await fs.mkdir(path.join(source, "src"), { recursive: true });
  await fs.mkdir(path.join(source, "icons"), { recursive: true });
  await fs.writeFile(path.join(source, "manifest.json"), JSON.stringify({ name: "Noyau for Chrome", version: "0.4.0" }));
  await fs.writeFile(path.join(source, "src", "background.js"), "//");
  const tokens = [];
  const revoked = [];
  const apiTokens = { createExtension: async (profileId, { name }) => { const token = { id: `t${tokens.length + 1}`, token: `nyk_t${tokens.length + 1}_s`, name, profileId }; tokens.push(token); return token; } };
  const pairing = { list: () => tokens.filter((token) => !revoked.includes(token.id)).map((token) => ({ id: token.id, lastUsedAt: token.used ? 1 : null })), revoke: async (profileId, id) => { revoked.push(id); return true; } };
  const online = new Set();
  const restarts = [];
  const persisted = [];
  const installer = new BrowserInstaller({
    pairing, apiTokens, lentTabs: { tokenOnline: (id) => online.has(id) }, serverOrigin: "https://127.0.0.1:4242", root: path.join(dir, "copies"), source,
    restart: async (browser, where, options) => { restarts.push([browser.id, options.profile, options.extensionDir ? "with" : "without"]); },
    persist: { add: async (browser) => { if (!persisted.includes(browser.id)) persisted.push(browser.id); return ["launcher"]; }, remove: async (browser) => { persisted.splice(persisted.indexOf(browser.id), 1); } },
  });
  installer.detect = async () => [{ browser: chromium, where: { exe: "/usr/bin/chromium", dataDir: "/x" }, profiles: [{ dir: "Default", name: "Sam" }, { dir: "Profile 1", name: "work" }] }];

  assert.deepEqual((await installer.status("alex"))[0], { id: "chromium", name: "Chromium", profiles: [{ dir: "Default", name: "Sam" }, { dir: "Profile 1", name: "work" }], installed: false, pending: false, version: null, latest: "0.4.0", profile: null, manual: false, connected: false, paired: false });
  assert.deepEqual(await installer.install("alex", "chromium", { profile: "Profile 1" }), { installed: false, pending: true, browser: "chromium", profile: "Profile 1" });
  const copy = path.join(dir, "copies", "chromium");
  assert.equal(JSON.parse(await fs.readFile(path.join(copy, "manifest.json"), "utf8")).version, "0.4.0");
  const preset = JSON.parse(await fs.readFile(path.join(copy, PRESET_FILE), "utf8"));
  assert.deepEqual([preset.origin, preset.tokenId, preset.token], ["https://127.0.0.1:4242", "t1", "nyk_t1_s"]);
  assert.equal((await fs.stat(path.join(copy, PRESET_FILE))).mode & 0o077, 0, "the key file is the user's only");
  assert.deepEqual([persisted, restarts], [["chromium"], [["chromium", "Profile 1", "with"]]]);

  let [status] = await installer.status("alex");
  assert.deepEqual([status.installed, status.pending, status.version, status.paired, status.connected, status.profile], [false, true, "0.4.0", true, false, "Profile 1"], "nothing is called installed before the extension answered");
  tokens[0].used = true;
  online.add("t1");
  [status] = await installer.status("alex");
  assert.deepEqual([status.installed, status.pending, status.connected], [true, false, true]);
  await assert.rejects(fs.stat(path.join(copy, PRESET_FILE)), "the key file goes once the extension used it");

  await installer.install("alex", "chromium", {});
  assert.deepEqual(revoked, ["t1"], "a new install replaces the key");
  await installer.remove("alex", "chromium");
  assert.deepEqual(revoked, ["t1", "t2"]);
  assert.deepEqual(persisted, []);
  assert.deepEqual(restarts.at(-1), ["chromium", "Default", "without"]);
  await assert.rejects(fs.stat(copy));
  await assert.rejects(installer.install("alex", "brave"), /not installed/);
});

test("zip for another computer: the shipped files under one folder", async () => {
  const files = Object.keys(unzipSync(new Uint8Array(await extensionZip())));
  assert.ok(files.includes("noyau-for-chrome/manifest.json"));
  assert.ok(files.includes("noyau-for-chrome/src/background.js"));
  assert.equal(files.some((file) => file.includes("/test/") || file.includes(PRESET_FILE)), false);
});

test("Google Chrome ignores the launch flag: the folder to load by hand, no launcher, no restart, installed only once it answers", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-installer-manual-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, "source");
  await fs.mkdir(path.join(source, "src"), { recursive: true });
  await fs.mkdir(path.join(source, "icons"), { recursive: true });
  await fs.writeFile(path.join(source, "manifest.json"), JSON.stringify({ name: "Noyau for Chrome", version: "0.4.0" }));
  const done = [];
  const used = new Set();
  const installer = new BrowserInstaller({
    pairing: { list: () => [{ id: "k1", ...(used.has("k1") ? { lastUsedAt: 5 } : {}) }], revoke: async () => true },
    apiTokens: { createExtension: async () => ({ id: "k1", token: "nyk_k1_s" }) },
    lentTabs: { tokenOnline: (id) => used.has(id) }, serverOrigin: "https://127.0.0.1:4242", root: path.join(dir, "copies"), source,
    restart: async () => { done.push("restart"); },
    persist: { add: async () => { done.push("launcher"); return ["x"]; }, remove: async () => { done.push("unlaunch"); } },
  });
  installer.detect = async () => [{ browser: chrome, where: { exe: "/x/chrome", dataDir: "/x" }, profiles: [{ dir: "Default", name: "Sam" }] }];
  const folder = path.join(dir, "copies", "chrome");
  assert.deepEqual(await installer.install("alex", "chrome", {}), { installed: false, pending: true, browser: "chrome", profile: "Default", manual: true, folder });
  assert.deepEqual(done, []);
  let [status] = await installer.status("alex");
  assert.deepEqual([status.installed, status.pending, status.manual, status.folder], [false, true, true, folder]);
  used.add("k1");
  [status] = await installer.status("alex");
  assert.deepEqual([status.installed, status.pending, status.folder], [true, false, undefined]);
  await installer.remove("alex", "chrome");
  assert.deepEqual(done, []);
});
