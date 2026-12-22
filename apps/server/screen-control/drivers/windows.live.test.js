// SPDX-License-Identifier: AGPL-3.0-only
// Real Windows session: NOYAU_WINDOWS_LIVE=1 node --test windows.live.test.js, run in a signed-in desktop session
// (a scheduled task with /IT works, an ssh session does not: it has no screen). Drives a throwaway form.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { windowsDriver } from "./windows.js";

const live = process.platform === "win32" && process.env.NOYAU_WINDOWS_LIVE === "1";
const FORM = fileURLToPath(new URL("./windows-testform.ps1", import.meta.url));
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(read, ms = 8000, describe = () => "") {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out ${describe()}`);
    await pause(150);
  }
}

test("Windows driver, real desktop", { skip: !live }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-win-live-"));
  const out = path.join(dir, "form.json");
  const state = () => { try { return JSON.parse(fs.readFileSync(out, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
  const physical = [];
  const driver = windowsDriver();
  const form = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-File", FORM, out], { stdio: "ignore", windowsHide: false });
  await driver.open((kind) => physical.push(kind));
  after(() => { driver.close(); form.kill(); try { spawn("taskkill", ["/F", "/T", "/PID", String(form.pid)], { stdio: "ignore" }); } catch { /* gone */ } fs.rmSync(dir, { recursive: true, force: true }); });
  await until(state);
  const formWindow = async () => (await until(async () => (await driver.windows()).find((window) => window.title === "NoyauTestForm")));
  const control = async (label) => (await driver.readPage()).controls.find((item) => item.label === label);

  await t.test("a key pressed before any mouse move is not taken for the person's", async () => {
    await driver.press("Control+Shift+F9");
    await driver.type("a");
    await pause(500);
    assert.deepEqual(physical, []);
  });

  await t.test("size, capture, pointer and lock state", async () => {
    const size = await driver.size();
    assert.ok(size.widthPx > 100 && size.heightPx > 100);
    assert.equal(await driver.isLocked(), false);
    const shot = await driver.capture();
    assert.equal(shot.data.length, shot.widthPx * shot.heightPx * 4);
    assert.ok(shot.data.some((byte) => byte !== 0), "the picture is not black");
    const part = await driver.capture({ x: 10, y: 10, width: 50, height: 40 });
    assert.equal(part.data.length, 50 * 40 * 4);
    const point = await driver.pointer();
    assert.ok(point.x >= 0 && point.y >= 0);
  });

  await t.test("windows lists the form with its process and focusWindow brings it front", async () => {
    const window = await formWindow();
    assert.match(window.app, /powershell/i);
    assert.ok(window.width > 300 && window.height > 200);
    assert.equal(await driver.focusWindow(window.id), true);
    assert.equal((await formWindow()).isActive, true);
    assert.equal(await driver.focusWindow(1), false);
  });

  await t.test("focusWindow also works while the Start menu or the taskbar has the focus", async () => {
    for (const keys of [["Meta"], ["Meta", "Escape"], ["Meta+t"], ["Meta"], ["Meta+t"]]) {
      for (const key of keys) { await driver.press(key); await pause(700); }
      const { id } = await formWindow();
      assert.equal(await driver.focusWindow(id), true, keys.join(" then "));
      assert.equal((await formWindow()).isActive, true, keys.join(" then "));
    }
    assert.deepEqual(physical, []);
  });

  await t.test("readPage exposes the controls with their centres and clicking one works", async () => {
    const page = await driver.readPage();
    const labels = page.controls.map((item) => item.label);
    for (const wanted of ["Notes", "Secret", "Agree", "Press me"]) assert.ok(labels.includes(wanted), `${wanted} in ${labels}`);
    const button = await control("Press me");
    assert.equal(button.tag, "button");
    await driver.move({ x: button.x, y: button.y });
    await driver.button("left", true);
    await driver.button("left", false);
    await until(() => state()?.clicks === 1);
    const box = await control("Agree");
    assert.equal(box.checked, false);
    await driver.move({ x: box.x, y: box.y });
    await driver.button("left", true);
    await driver.button("left", false);
    await until(() => state()?.agree === true);
    assert.equal((await control("Agree")).checked, true);
  });

  await t.test("type writes any Unicode into the focused field, keys and chords work", async () => {
    const notes = await control("Notes");
    await driver.move({ x: notes.x, y: notes.y });
    await driver.button("left", true);
    await driver.button("left", false);
    await driver.press("Control+a");
    const text = "Bonjour é€ 17x23 Hello, World! @#%&*()_+ 😀 日本語";
    await driver.type(`${text}\nligne2`, async () => {});
    await until(() => state()?.notes === `${text}\r\nligne2`, 8000, () => JSON.stringify(state()));
    await driver.press("Control+a");
    await driver.press("Delete");
    await until(() => state()?.notes === "", 8000, () => JSON.stringify(state()));
    await driver.press("Shift+a");
    await driver.press("A");
    await driver.press("Enter");
    await driver.press("F2");
    await until(() => state()?.notes === "AA\r\n", 8000, () => JSON.stringify(state()));
    assert.equal(await driver.readValueAt({ x: notes.x, y: notes.y }), "AA\r\n");
    assert.equal(await driver.fieldValue(), "AA\r\n");
  });

  await t.test("a password field is reported and never read", async () => {
    const secret = await control("Secret");
    await driver.move({ x: secret.x, y: secret.y });
    await driver.button("left", true);
    await driver.button("left", false);
    await until(async () => await driver.isPasswordFocused(), 8000, () => "password focus");
    await driver.type("hunter2", async () => { assert.equal(await driver.isPasswordFocused(), true); });
    await until(() => state()?.secret === "hunter2");
    assert.equal(await driver.fieldValue(), null);
    const page = await driver.readPage();
    assert.equal(page.controls.find((item) => item.label === "Secret").type, "password");
    assert.ok(!JSON.stringify(page).includes("hunter2"), "the page never carries the password");
    assert.equal(await driver.readValueAt({ x: secret.x, y: secret.y }), "");
    const notes = await control("Notes");
    await driver.move({ x: notes.x, y: notes.y });
    await driver.button("left", true);
    await driver.button("left", false);
    await until(async () => !(await driver.isPasswordFocused()));
  });

  await t.test("the driver's own input is never reported as the person's", async () => {
    await driver.wheel("down");
    await driver.wheel("up");
    await driver.move({ x: 300, y: 300 });
    await pause(500);
    assert.deepEqual(physical, []);
  });

  await t.test("a held button drags through separate moves", async () => {
    const slider = await control("Slider");
    const left = slider.x - Math.round(slider.width / 2) + 14;
    await driver.move({ x: left, y: slider.y - 10 });
    await driver.button("left", true);
    for (let step = 1; step <= 10; step += 1) { await driver.move({ x: left + step * 25, y: slider.y - 10 }); await pause(30); }
    await driver.button("left", false);
    await until(() => state()?.slider > 30, 4000, () => JSON.stringify(state()));
  });

  await t.test("a Store application shows its real process, and Settings names its panel so the sensitive ones need a card", async () => {
    const { Confirmations } = await import("../confirm.js");
    const front = async (panel, pattern) => {
      spawn("cmd", ["/c", "start", "", panel], { stdio: "ignore" });
      // Windows may open it behind the form: bring it to the front, as the agent does.
      return until(async () => {
        const settings = (await driver.windows()).find((window) => window.app === "SystemSettings");
        if (settings && !settings.isActive) await driver.focusWindow(settings.id);
        return settings?.isActive && pattern.test(settings.title) ? settings : null;
      }, 15_000, () => panel);
    };
    const needed = (window) => new Confirmations().needed({ type: "click" }, window);
    const display = await front("ms-settings:display", /Display/);
    assert.equal(display.app, "SystemSettings");
    assert.equal(needed(display), null);
    for (const [panel, pattern] of [["ms-settings:recovery", /Recovery/], ["ms-settings:otherusers", /Accounts/], ["ms-settings:windowsupdate", /Update/], ["ms-settings:privacy", /Privacy/]]) {
      assert.equal(needed(await front(panel, pattern)), "system", panel);
    }
    await driver.press("Alt+F4");
  });

  await t.test("releaseAll lets go of a held button and key", async () => {
    await driver.button("left", true);
    await driver.releaseAll();
    const point = await driver.pointer();
    assert.ok(point);
    // The next click would double-fire if the button were still down.
    await driver.button("left", true);
    await driver.button("left", false);
  });
});
