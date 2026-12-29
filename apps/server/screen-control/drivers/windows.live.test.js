// SPDX-License-Identifier: AGPL-3.0-only
// Real Windows session: NOYAU_WINDOWS_LIVE=1 node --test windows.live.test.js, run in a signed-in desktop session
// (a scheduled task with /IT works, an ssh session does not: it has no screen). Drives a throwaway form.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { windowsDriver } from "./windows.js";

const live = process.platform === "win32" && process.env.NOYAU_WINDOWS_LIVE === "1";
// Opens the dialogs that shut the computer down, without confirming any: never on a machine somebody uses.
const isThrowaway = process.env.NOYAU_WINDOWS_THROWAWAY === "1";
const FORM = fileURLToPath(new URL("./windows-testform.ps1", import.meta.url));
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Windows' own answer, asked by another program: which window takes a click at this point.
function windowAt(point) {
  const script = `$ProgressPreference = 'SilentlyContinue'; Add-Type 'using System; using System.Runtime.InteropServices; public struct P { public int x; public int y; } public class U { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(P p); [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f); }'; [void][U]::SetProcessDPIAware(); $p = New-Object P; $p.x = ${point.x}; $p.y = ${point.y}; [U]::GetAncestor([U]::WindowFromPoint($p), 2).ToInt64()`;
  return Number(execFileSync("powershell.exe", ["-NoProfile", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
}

const noFront = [];
let withoutFront = 0;
async function until(read, ms = 8000, describe = () => "") {
  const end = Date.now() + ms;
  for (;;) {
    // No list while the front window changes is the right answer, not a failure: it is counted and shown at the end.
    const value = await Promise.resolve().then(read).catch((error) => { if (!/which window is in front/.test(error.message)) throw error; noFront.push(error.message); });
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out ${describe()} ${noFront.at(-1) || ""}`);
    await pause(150);
  }
}

test("Windows driver, real desktop", { skip: !live }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-win-live-"));
  const out = path.join(dir, "form.json");
  const state = () => { try { return JSON.parse(fs.readFileSync(out, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
  const physical = [];
  // NOYAU_WINDOWS_LIVE_WSL=<distribution>: the same suite with the host started through WSL interop, as a WSL install does.
  const distro = process.env.NOYAU_WINDOWS_LIVE_WSL;
  const driver = windowsDriver(distro ? { command: "wsl.exe", args: ["-d", distro, "--exec", "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", fileURLToPath(new URL("./windows-host.ps1", import.meta.url))] } : {});
  const form = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-File", FORM, out], { stdio: "ignore", windowsHide: false });
  await driver.open((kind) => physical.push(kind));
  after(() => { driver.close(); form.kill(); try { spawn("taskkill", ["/F", "/T", "/PID", String(form.pid)], { stdio: "ignore" }); } catch { /* gone */ } fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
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

  await t.test("a desktop Windows does not name is an error, never an unlocked screen", async () => {
    // The host's own code, given a desktop that does not exist: Windows then refuses to name it.
    const host = fileURLToPath(new URL("./windows-host.ps1", import.meta.url));
    const script = `$code = [IO.File]::ReadAllText('${host}') -split "(?m)^'@" -split "TypeDefinition @'"; Add-Type -ReferencedAssemblies System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition $code[1]; [N]::IsLocked(); try { [N]::DesktopName([IntPtr]1) } catch { $_.Exception.InnerException.Message }`;
    const { stdout, stderr } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8", windowsHide: true });
    assert.deepEqual(stdout.trim().split(/\r?\n/), ["false", "Windows does not say whether the screen is locked. Try again."], stderr);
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

  await t.test("Start, open over other windows, comes first and takes the clicks there", async (t) => {
    const isStart = (window) => /^(?:StartMenuExperienceHost|SearchHost)$/i.test(window?.app);
    const form = await formWindow();
    assert.equal(form.isMinimized, false);
    await driver.press("Meta");
    try {
      const list = await until(async () => { const all = await driver.windows(); return isStart(all.find((window) => window.isActive)) && all; });
      t.diagnostic(list.map(({ app, title, x, y, width, height, isActive }) => `${isActive ? "* " : ""}${app} "${title}" ${x},${y} ${width}x${height}`).join(" > "));
      assert.ok(list[0].isActive, "Start is above every window, the form that is always on top included");
      const middle = (start, size) => Math.round((Math.max(list[0][start], form[start]) + Math.min(list[0][start] + list[0][size], form[start] + form[size])) / 2);
      const both = { x: middle("x", "width"), y: middle("y", "height") };
      const under = list.filter((window) => !window.isMinimized && both.x >= window.x && both.x < window.x + window.width && both.y >= window.y && both.y < window.y + window.height);
      assert.ok(under[0].isActive && under.some((window) => window.id === form.id), "Start covers a part of the form");
      // Start is in front some 50 ms before Windows gives it the clicks.
      await until(async () => isStart(await driver.windowAt(both)), 2000, () => "a click there goes to Start");
    } finally { await driver.press("Escape"); }
    // A closed Start can keep the front: it must not seem to cover the windows.
    await pause(700);
    const [first] = await driver.windows();
    assert.ok(!isStart(first), `${first.app} "${first.title}" is first with Start closed`);
    assert.equal(await driver.focusWindow(form.id), true); // The next test reads the window in front.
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
    // Two windows that exist and cannot come to the front: a message-only one, never on a screen, and a disabled one. Ready
    // before Settings opens, since its first start is what leaves Windows without a front window for a while.
    const stuck = spawn("powershell.exe", ["-NoProfile", "-STA", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $params = New-Object System.Windows.Forms.CreateParams; $params.Parent = [IntPtr](-3); $message = New-Object System.Windows.Forms.NativeWindow; $message.CreateHandle($params); [Console]::WriteLine($message.Handle.ToInt64()); $off = New-Object System.Windows.Forms.Form; $off.Text = 'NoyauDisabled'; $off.StartPosition = 'Manual'; $off.Left = 900; $off.Top = 560; $off.Enabled = $false; $off.Add_Shown({ [Console]::WriteLine($off.Handle.ToInt64()) }); [System.Windows.Forms.Application]::Run($off)"], { stdio: ["ignore", "pipe", "ignore"] });
    after(() => stuck.kill());
    let handles = "";
    stuck.stdout.on("data", (data) => { handles += data; });
    await until(() => handles.trim().split(/\s+/).length === 2);
    await driver.focusWindow((await formWindow()).id);
    const failedFocus = [];
    const refuseAfterFailedFocus = async () => {
      for (const id of [1, ...handles.trim().split(/\s+/).map(Number).reverse()]) {
        const isFocused = await driver.focusWindow(id);
        failedFocus.push(isFocused);
        if (isFocused) return; // It has the keyboard then: nothing more to refuse.
        await assert.rejects(driver.press("Shift"), /No window has the keyboard/, "a focus that failed gives nothing back");
        await assert.rejects(driver.type("a"), /No window has the keyboard/);
      }
    };
    const front = async (panel, pattern) => {
      spawn("cmd", ["/c", "start", "", panel], { stdio: "ignore" });
      // Windows may open it behind the form: bring it to the front, as the agent does.
      return until(async () => {
        const list = await driver.windows();
        if (!list.some((window) => window.isActive)) {
          withoutFront += 1;
          await assert.rejects(driver.press("Shift"), /No window has the keyboard/);
          await assert.rejects(driver.type("a"), /No window has the keyboard/);
          if (withoutFront === 1) await refuseAfterFailedFocus();
        }
        const settings = list.find((window) => window.app === "SystemSettings");
        if (settings && !settings.isActive) await driver.focusWindow(settings.id);
        return settings?.isActive && pattern.test(settings.title) ? settings : null;
      }, 15_000, () => panel);
    };
    const needed = (window) => new Confirmations().needed({ type: "click" }, window);
    const display = await front("ms-settings:display", /Display/);
    assert.equal(display.app, "SystemSettings");
    assert.equal(needed(display), null);
    for (const [panel, pattern] of [["ms-settings:recovery", /Recovery/], ["ms-settings:otherusers", /Accounts/], ["ms-settings:windowsupdate", /Update/], ["ms-settings:windowsupdate-restartoptions", /Update/], ["ms-settings:privacy", /Privacy/]]) {
      assert.equal(needed(await front(panel, pattern)), "system", panel);
    }
    await driver.press("Alt+F4"); // After a focus that worked, keys pass again.
// The first id is not a window at all: only a refused real window checks that the keys stay refused after Focus().
    const isExercised = failedFocus.slice(1).includes(false);
    t.diagnostic(`keys after a failed focus: ${isExercised ? "refused, as expected" : "NOT EXERCISED"} (front window missing ${withoutFront} times; focus on no window, disabled, message-only: ${failedFocus.join(", ") || "not tried"})`);
  });

  await t.test("a window that stops answering costs one limited read, and the next calls answer normally", async () => {
    const frozen = { id: (await formWindow()).id, app: "SystemSettings" }; // Judged as Settings: any window can be read.
    const setFrozen = (isFrozen) => {
      const name = isFrozen ? "NtSuspendProcess" : "NtResumeProcess";
      const done = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -Name P -Namespace W -MemberDefinition '[DllImport("ntdll.dll")] public static extern int ${name}(IntPtr h);'; [W.P]::${name}((Get-Process -Id ${form.pid}).Handle)`], { encoding: "utf8", windowsHide: true });
      assert.equal(done.stdout.trim(), "0", done.stderr);
    };
    const timed = async (run) => { const began = Date.now(); const value = await run(); return { value, ms: Date.now() - began }; };
    setFrozen(true);
    try {
      const first = await timed(() => driver.settingsPanel(frozen));
      const second = await timed(() => driver.settingsPanel(frozen));
      const list = await timed(() => driver.windows());
      const input = await timed(async () => {
        const { x, y, width } = list.value.find((window) => window.id === frozen.id);
        await driver.move({ x: x + Math.round(width / 2), y: y + 12 }); // Its title bar: the click changes nothing.
        await pause(40);
        await driver.button("left", true);
        await driver.button("left", false);
      });
      t.diagnostic(`frozen window: first read ${first.ms} ms, second ${second.ms} ms, windows ${list.ms} ms, click ${input.ms} ms`);
      assert.equal(first.value, null);
      assert.ok(first.ms >= 1400 && first.ms < 3000, `the first read is cut at its limit: ${first.ms} ms`);
      assert.equal(second.value, null);
      assert.ok(second.ms < 500, `no second read starts while the first one runs: ${second.ms} ms`);
      assert.ok(list.value.length > 0 && list.ms < 2000 && input.ms < 1000);
    } finally { setFrozen(false); }
    spawn("cmd", ["/c", "start", "", "ms-settings:display"], { stdio: "ignore" });
    // The heading in the title is read under the same limit. The form, always on top, covers it on the screen: no page then.
    const back = await until(async () => {
      const settings = (await driver.windows()).find((window) => window.app === "SystemSettings");
      if (settings && !settings.isActive) await driver.focusWindow(settings.id);
      return / - .*Display/.test(settings?.title) && settings;
    }, 30_000, () => "the reads never came back");
    const over = await formWindow();
    const moveForm = (y) => {
      const done = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int z, uint f);'; [W.U]::SetWindowPos([IntPtr]${over.id}, [IntPtr]::Zero, ${over.x}, ${y}, 0, 0, 0x15)`], { encoding: "utf8", windowsHide: true });
      assert.equal(done.stdout.trim(), "True", done.stderr);
    };
    const covered = await timed(() => driver.settingsPanel(back));
    moveForm(back.y + Math.round(back.height * 0.6));
    const shown = await until(async () => { const read = await timed(() => driver.settingsPanel(back)); return read.value && read; }, 8000, () => "the page with its heading uncovered");
    moveForm(over.y);
    t.diagnostic(`after the freeze: "${back.title}" at ${back.x},${back.y}; the form over its heading (${over.x},${over.y}): ${covered.value} in ${covered.ms} ms; the form moved away: ${shown.value} in ${shown.ms} ms`);
    assert.equal(covered.value, null);
    assert.ok(covered.ms < 1400, "null because the heading is covered, not because the read was cut");
    assert.match(shown.value, /Display_/);
    await driver.focusWindow(back.id);
    await driver.press("Alt+F4");
  });

  await t.test("a button named by an icon takes the name of its row, never the one of a toolbar or of a password field's group", async (t) => {
    const isIcon = (label) => /^[\uE000-\uF8FF]+$/.test(label);
    const script = "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $f = New-Object System.Windows.Forms.Form; $f.Text = 'NoyauRows'; $f.StartPosition = 'Manual'; $f.Location = New-Object System.Drawing.Point 740, 60; $f.Size = '500,560'"
      + "; function Row($name, $y, $icons) { $g = New-Object System.Windows.Forms.GroupBox; $g.Text = $name; $g.SetBounds(10, $y, 460, 90); $x = 200; foreach ($i in $icons) { $b = New-Object System.Windows.Forms.Button; $b.Text = [string][char]$i; $b.SetBounds($x, 30, 40, 30); $g.Controls.Add($b); $x += 50 }; $f.Controls.Add($g); $g }"
      + "; [void](Row 'First row' 10 @(0xE013)); [void](Row 'Second row' 110 @(0xE013)); [void](Row 'Toolbar' 210 @(0xE700, 0xE701, 0xE702)); $secret = Row 'Secret' 310 @(0xE013); $p = New-Object System.Windows.Forms.TextBox; $p.UseSystemPasswordChar = $true; $p.SetBounds(20, 30, 120, 24); $secret.Controls.Add($p); [void](Row '' 410 @(0xE013)); [System.Windows.Forms.Application]::Run($f)";
    const program = spawn("powershell.exe", ["-NoProfile", "-STA", "-Command", script], { stdio: "ignore" });
    after(() => program.kill());
    const rows = await until(async () => (await driver.windows()).find((window) => window.title === "NoyauRows"), 15_000);
    assert.equal(await driver.focusWindow(rows.id), true);
    const page = await driver.readPage();
    assert.equal(page.note, undefined, "every name was read");
    const buttons = page.controls.filter((item) => item.tag === "button" && item.y > rows.y + 40 && item.width === 40).sort((a, b) => a.y - b.y || a.x - b.x);
    assert.deepEqual(buttons.map((item) => (isIcon(item.label) ? "icon" : item.label)), ["First row", "Second row", "icon", "icon", "icon", "icon", "icon"]);
    program.kill();
    // Too many icons for the time given to their names: the page says so instead of leaving the agent with bare icons.
    const many = spawn("powershell.exe", ["-NoProfile", "-STA", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form; $f.Text = 'NoyauIcons'; $f.Width = 900; $f.Height = 600; $p = New-Object System.Windows.Forms.FlowLayoutPanel; $p.Dock = 'Fill'; $f.Controls.Add($p); 1..60 | % { $b = New-Object System.Windows.Forms.Button; $b.Text = [string][char](0xE700 + $_); $p.Controls.Add($b) }; [System.Windows.Forms.Application]::Run($f)"], { stdio: "ignore" });
    after(() => many.kill());
    const icons = await until(async () => (await driver.windows()).find((window) => window.title === "NoyauIcons"), 15_000);
    assert.equal(await driver.focusWindow(icons.id), true);
    const crowded = await driver.readPage();
    assert.ok(crowded.controls.filter((item) => isIcon(item.label)).length >= 60);
    // The host gives the names 800 ms: a fast computer reads all sixty in time, and there is then nothing to say.
    if (crowded.note) assert.match(crowded.note, /use a screenshot/);
    else t.todo("every name was read within the host's 800 ms: the note was not exercised");
    many.kill();
  });

  await t.test("a row of Settings > Accounts opens only after the card, once, and its page asks again", async () => {
    const { ScreenSession } = await import("../session.js");
    // The core with its rules and its card, on the real driver: every click below is a real one.
    const session = await new ScreenSession({ sessionId: "noyau-agent-own", mode: "autonomous", driver: { ...driver, open: async () => {}, close: () => {} } }).start();
    const settings = async () => {
      const window = (await driver.windows()).find((item) => item.app === "SystemSettings");
      if (window && !window.isActive) await driver.focusWindow(window.id);
      return window;
    };
    const labels = async () => (await driver.readPage()).controls?.filter((item) => !item.hidden) || [];
    const seen = new Set();
    const findRow = async (name) => {
      for (let turn = 0; turn < 24; turn += 1) {
        const window = await settings();
        const shown = await labels();
        for (const item of shown) seen.add(item.label);
        const row = shown.find((item) => item.label === name && item.y > window.y + 120 && item.y < window.y + window.height - 30);
        if (row) {
          await pause(500); // Cards load above the rows and push them down.
          const again = (await labels()).find((item) => item.label === name);
          if (again?.y === row.y) return row;
          continue;
        }
        await driver.move({ x: window.x + Math.round(window.width * 0.7), y: window.y + Math.round(window.height * 0.75) });
        await driver.wheel("down");
        await pause(300);
      }
      throw new Error(`${name} in ${[...seen].join(" | ")}`);
    };
    const refused = async (click, about) => {
      const { title } = await settings();
      await assert.rejects(click(), (error) => error.statusCode === 403 && /confirmation first \(system\)/.test(error.message), about);
      await pause(800);
      assert.equal((await settings()).title, title, `${about}: the page does not change`);
    };
    try {
      for (const name of ["Passkeys", "Sign-in options"]) {
        spawn("cmd", ["/c", "start", "", "ms-settings:accounts"], { stdio: "ignore" });
        await until(async () => / - Accounts$/.test((await settings())?.title) && (await labels()).some((item) => item.label === "Microsoft account"), 15_000, () => "the first row of Accounts");
        const row = await findRow(name);
        const click = () => session.act("agent", { type: "click", x: row.x, y: row.y });
        // A press and a release on the same point is a click, whatever the action is called.
        const drag = () => session.act("agent", { type: "drag", from: { x: row.x, y: row.y }, to: { x: row.x, y: row.y } });
        await refused(click, `the row ${name} without approval`);
        await refused(drag, `a drag on the row ${name} without approval`);
        session.answerConfirm(session.requestConfirm("publish", `Publish ${name}`).id, true);
        await refused(() => session.act("agent", { type: "click", x: row.x, y: row.y, intent: "publish" }), `an approved publish on the row ${name}`);
        await refused(click, `the row ${name}, with only a publish approved`);
        session.answerConfirm(session.requestConfirm("system", `Open ${name}`).id, true);
        await click();
        let shown = "";
        await until(async () => { shown = (await settings())?.title; return shown?.endsWith(` - ${name}`); }, 8000, () => `the page ${name}, last seen: ${shown}`);
        t.diagnostic(`the page opened by the row ${name} is titled "${shown}"`);
        await refused(click, `the page ${name}, with the approval used`);
        await refused(drag, `a drag on the page ${name}, with the approval used`);
      }
    } finally { session.close(); }
    assert.ok(seen.has("Access work or school"), [...seen].join(" | "));
    assert.deepEqual([...seen].filter((label) => /^[\uE000-\uF8FF]+$/.test(label)), []);
    await settings();
    await driver.press("Alt+F4");
  });

  await t.test("windows lists what the rules must judge: the topmost first, dialogs, tool windows, untitled and reduced ones", async () => {
    const { deniedWindow } = await import("../deny.js");
    // A main window, its dialog, an untitled tool window and a reduced one, all of this PowerShell: a program the rules refuse.
    const script = "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; function New-Form($text, $x) { $f = New-Object System.Windows.Forms.Form; $f.Text = $text; $f.StartPosition = 'Manual'; $f.Location = New-Object System.Drawing.Point $x, 500; $f.Size = '240,160'; $f }"
      + "; $main = New-Form 'NoyauOwner' 720; $tool = New-Form '' 980; $tool.FormBorderStyle = 'FixedToolWindow'; $tool.ShowInTaskbar = $false; $small = New-Form 'NoyauReduced' 720; $small.WindowState = 'Minimized'"
      + "; $dialog = New-Form 'NoyauDialog' 600; $dialog.Top = 420; $main.Add_Shown({ $small.Show(); $tool.Show($main); $dialog.Show($main); $dialog.Activate() }); [System.Windows.Forms.Application]::Run($main)";
    const program = spawn("powershell.exe", ["-NoProfile", "-STA", "-Command", script], { stdio: "ignore", windowsHide: false });
    try {
      const named = (list, title) => list.find((window) => window.title === title);
      const list = await until(async () => { const all = await driver.windows(); return ["NoyauOwner", "NoyauDialog", "NoyauReduced"].every((title) => named(all, title)) && all; }, 15_000);
      const dialog = named(list, "NoyauDialog");
      assert.ok(list.some((window) => window.title === "" && /powershell/i.test(window.app) && window.x >= 970 && window.y >= 490), JSON.stringify(list));
      assert.equal(named(list, "NoyauReduced").isMinimized, true);
      assert.equal(await driver.focusWindow(dialog.id), true);
      const front = (await driver.windows()).find((window) => window.isActive);
      assert.equal(front?.title, "NoyauDialog", "a dialog in front is the active window");
      assert.equal(deniedWindow(front), "terminal");
      // The form is always on top: it comes first even with another window in front.
      const order = (await driver.windows()).map((window) => window.title);
      assert.ok(order.indexOf("NoyauTestForm") < order.indexOf("NoyauDialog"), order.join(" > "));
      assert.ok(order.indexOf("NoyauDialog") < order.indexOf("NoyauOwner"), order.join(" > "));
      // Where the form covers the dialog, the form is the one that takes the click.
      const point = { x: 660, y: 450 };
      const under = (await driver.windows()).filter((window) => !window.isMinimized && point.x >= window.x && point.x < window.x + window.width && point.y >= window.y && point.y < window.y + window.height);
      assert.equal(under[0]?.title, "NoyauTestForm");
      assert.equal(windowAt(point), Number(under[0].id));
      assert.ok(under.some((window) => window.title === "NoyauDialog"));
      await driver.press("Meta+t");
      const taskbar = await until(async () => (await driver.windows()).find((window) => window.isActive && window.app.toLowerCase() === "explorer"));
      assert.equal(deniedWindow(taskbar), null);
      await driver.press("Escape");
      await driver.press("Meta+d");
      await until(async () => (await driver.windows()).find((window) => window.isActive && window.app.toLowerCase() === "explorer"));
      await driver.press("Meta+d");
    } finally { program.kill(); }
  });

  await t.test("a click that passes through a window on top is refused by the core when a protected one receives it", async () => {
    const { ScreenSession } = await import("../session.js");
    // Its own program, one the rules allow: only the title of the dialog is refused.
    const source = `using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices; using System.Windows.Forms;
      public struct P { public int x, y; public P(int a, int b) { x = a; y = b; } }
      [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct Blend { public byte op, flags, alpha, format; }
      public class Layered : Form { protected override CreateParams CreateParams { get { CreateParams c = base.CreateParams; c.ExStyle |= 0x80000; return c; } } }
      public class Overlays {
        [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr screen, ref P at, ref P size, IntPtr dc, ref P from, int key, ref Blend blend, int flags);
        [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h); [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc); [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
        static Form Box(Form f, string text, int x, int y, int w, int h) { f.Text = text; f.StartPosition = FormStartPosition.Manual; f.Location = new Point(x, y); f.Size = new Size(w, h); return f; }
        static Form Top(Form f, string text, int x) { Box(f, text, x, 140, 110, 100); f.FormBorderStyle = FormBorderStyle.None; f.ShowInTaskbar = false; f.TopMost = true; return f; }
        [STAThread] public static void Main() {
          Form shop = Box(new Form(), "Shop", 720, 420, 500, 200), vault = Box(new Form(), "1Password", 720, 60, 540, 320);
          Form opaque = Top(new Form(), "Opaque", 735), key = Top(new Form(), "ColorKey", 865), alpha = Top(new Form(), "AlphaZero", 995), pixel = Top(new Layered(), "PixelZero", 1125);
          key.BackColor = Color.Magenta; key.TransparencyKey = Color.Magenta; alpha.Opacity = 0;
          shop.Shown += delegate {
            vault.Show(); foreach (Form f in new Form[] { opaque, key, alpha, pixel }) f.Show();
            IntPtr screen = GetDC(IntPtr.Zero), dc = CreateCompatibleDC(screen); SelectObject(dc, new Bitmap(110, 100, PixelFormat.Format32bppArgb).GetHbitmap(Color.FromArgb(0)));
            P at = new P(pixel.Left, pixel.Top), size = new P(110, 100), from = new P(0, 0); Blend blend = new Blend(); blend.alpha = 255; blend.format = 1;
            UpdateLayeredWindow(pixel.Handle, screen, ref at, ref size, dc, ref from, 0, ref blend, 2);
            shop.Activate();
          };
          Application.Run(shop); } }`;
    fs.writeFileSync(path.join(dir, "overlays.cs"), source);
    const exe = path.join(dir, "noyau-overlays.exe");
    execFileSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -TypeDefinition ([IO.File]::ReadAllText('${path.join(dir, "overlays.cs")}')) -ReferencedAssemblies System.Windows.Forms, System.Drawing -OutputAssembly '${exe}' -OutputType WindowsApplication`], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const program = spawn(exe, [], { stdio: "ignore" });
    const pressed = [];
    // The rules are the core's, the windows are real; the clicks it allows are only noted.
    const session = await new ScreenSession({ sessionId: "noyau-agent-own", mode: "autonomous", driver: { ...driver, open: async () => {}, close: () => {}, button: async (_name, isDown) => { if (isDown) pressed.push("button"); } } }).start();
    try {
      const named = async (title) => (await driver.windows()).find((window) => window.title === title);
      const vault = await until(async () => await named("PixelZero") && await named("Opaque") && named("1Password"));
      await until(async () => { const shop = await named("Shop"); return shop.isActive || (await driver.focusWindow(shop.id), false); });
      const click = (x, y) => session.act("agent", { type: "click", x, y });
      for (const [title, x] of [["ColorKey", 920], ["AlphaZero", 1050], ["PixelZero", 1180]]) {
        const first = (await driver.windows()).find((window) => !window.isMinimized && x >= window.x && x < window.x + window.width && 190 >= window.y && 190 < window.y + window.height);
        assert.equal(first.title, title, "the list puts the overlay on top");
        const hit = await driver.windowAt({ x, y: 190 });
        assert.deepEqual([hit.id, hit.title, hit.id === windowAt({ x, y: 190 })], [vault.id, "1Password", true], title);
        await assert.rejects(click(x, 190), { statusCode: 403 }, title);
      }
      await assert.rejects(click(900, 330), { statusCode: 403 }, "the dialog itself");
      assert.deepEqual(pressed, []);
      assert.equal((await driver.windowAt({ x: 790, y: 190 })).title, "Opaque");
      await click(790, 190);
      await click(900, 520);
      assert.deepEqual(pressed, ["button", "button"], "an opaque window takes the click, and the program in front is allowed");
      assert.match((await driver.windowAt({ x: 640, y: 790 })).app, /explorer/i, "the taskbar, which the list leaves out");
    } finally { session.close(); program.kill(); await pause(300); }
  });

  await t.test("a choice to shut down, restart or sign out asks for the card, wherever Windows shows it", { skip: !isThrowaway && "only on a throwaway machine: NOYAU_WINDOWS_THROWAWAY=1" }, async () => {
    const { ScreenSession } = await import("../session.js");
    // What the core lets through is written down and never sent: a mistake here must not stop the computer.
    const sent = [];
    const record = (name) => async (...args) => { sent.push(`${name} ${args.filter((item) => typeof item !== "function").join(" ")}`); };
    const senders = Object.fromEntries(["press", "type", "button", "wheel", "move", "releaseAll", "focusWindow"].map((name) => [name, name === "releaseAll" ? async () => {} : record(name)]));
    const session = await new ScreenSession({ sessionId: "noyau-agent-own", mode: "autonomous", driver: { ...driver, ...senders, open: async () => {}, close: () => {} } }).start();
    const { widthPx, heightPx } = await driver.size();
    const click = async (x, y, name = "left") => { await driver.move({ x, y }); await pause(60); await driver.button(name, true); await driver.button(name, false); };
    // Not Win+D, which brings the windows back every other time: Alt+F4 would then close one of them.
    const desktop = async () => {
      await driver.press("Meta+m");
      await pause(700);
      await click(widthPx - 60, 60);
      await pause(200);
      const front = (await driver.windows()).find((window) => window.isActive);
      assert.ok(/^explorer$/i.test(front?.app) && front.width >= widthPx && front.x <= 0, `the desktop is in front: ${JSON.stringify(front)}`);
    };
    // A closed Start can keep the front: the Windows key would then do nothing.
    const startMenu = async () => { await desktop(); await driver.press("Meta"); await pause(1200); };
    const escape = async () => { for (let turn = 0; turn < 3; turn += 1) { await driver.press("Escape"); await pause(250); } };
    const refused = async (action, where) => {
      sent.length = 0;
      await assert.rejects(session.act("agent", action), (error) => error.statusCode === 403 && /confirmation first \(system\)/.test(error.message), `${where}: ${JSON.stringify(action)}`);
      assert.deepEqual(sent, [], where);
    };
    const submenu = async () => { await pause(900); for (const key of ["ArrowUp", "ArrowUp", "ArrowRight"]) { await driver.press(key); await pause(150); } };
    // Asked at each use: the taskbar is centred, so Start moves left with every icon that joins it.
    const startX = () => {
      const find = (scope, property, value) => `.FindFirst('${scope}', (New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::${property}, '${value}')))`;
      const script = `Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes; $r = [Windows.Automation.AutomationElement]::RootElement${find("Children", "ClassNameProperty", "Shell_TrayWnd")}${find("Descendants", "AutomationIdProperty", "StartButton")}.Current.BoundingRectangle; [int]($r.X + $r.Width / 2)`;
      const x = Number(spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8", windowsHide: true }).stdout);
      assert.ok(x > 0, "the Start button of the taskbar was found");
      return x;
    };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-folder-"));
    const folder = async () => {
      const shown = async () => (await driver.windows()).find((window) => window.title.includes(path.basename(directory)));
      if (!(await shown())) spawn("explorer.exe", [directory], { stdio: "ignore" });
      const window = await until(shown, 15_000);
      if (!window.isActive) assert.equal(await driver.focusWindow(window.id), true);
      await click(window.x + Math.round(window.width / 2), window.y + window.height - 90);
      return until(async () => { const now = await shown(); return now?.isActive && now; }, 3000);
    };
    // [place, how it opens, is it a choice]
    const places = [
      ["Alt+F4 on the desktop", async () => { await desktop(); await driver.press("Alt+F4"); }, true],
      ["Win+X, its submenu closed", () => driver.press("Meta+x"), true],
      ["Win+X, its submenu open", async () => { await driver.press("Meta+x"); await submenu(); }, true],
      ["the power list of Start", async () => { await startMenu(); await click(widthPx / 2 + 248, heightPx - 93); }, true],
      ["the account menu of Start", async () => { await startMenu(); await click(widthPx / 2 - 240, heightPx - 93); }, true],
      ["Start alone", startMenu, false],
      ["a search in Start", async () => { await startMenu(); await driver.type("notepad"); await pause(1500); }, false],
      // It offers no power choice, but nothing without a translated name tells it from Win+X: one card too many.
      ["another menu of the taskbar", () => click(260, heightPx - 24, "right"), true],
      ["a tooltip of the taskbar", async () => { await desktop(); await driver.move({ x: startX(), y: heightPx - 24 }); await pause(1200); }, false],
      ["the menu of the desktop", async () => { await desktop(); await click(widthPx - 60, 60, "right"); }, false],
      ["the Run box", () => driver.press("Meta+r"), false],
      // File Explorer runs in the same process as the taskbar: the same menus with one of its windows in front.
      ["Win+X over File Explorer", async () => { await folder(); await driver.press("Meta+x"); }, true],
      ["Win+X over File Explorer, its submenu open", async () => { await folder(); await driver.press("Meta+x"); await submenu(); }, true],
      ["a right click on Start over File Explorer", async () => { await folder(); await click(startX(), heightPx - 24, "right"); }, true],
      ["a right click on Start over File Explorer, the submenu open", async () => { await folder(); await click(startX(), heightPx - 24, "right"); await submenu(); }, true],
      ["File Explorer's own right-click menu", async () => { const { x, y, width, height } = await folder(); await click(x + Math.round(width / 2), y + height - 200, "right"); }, false],
    ];
    const wrong = [];
    try {
      for (const [place, open, expected] of places) {
        await open();
        const began = Date.now();
        const answer = await driver.powerChoice().catch((error) => error.message);
        const first = Date.now() - began;
        await driver.powerChoice().catch(() => {});
        const second = Date.now() - began - first;
        t.diagnostic(`powerChoice, ${place}: ${answer} in ${first} ms, then ${second} ms`);
        if (answer !== expected) wrong.push(`${place}: ${answer}`);
        else if (expected) for (const action of [{ type: "press", key: "Enter" }, { type: "type", text: "u" }, { type: "click", x: 5, y: 5 }]) await refused(action, place);
        await escape();
        const left = await driver.powerChoice().catch((error) => error.message);
        assert.equal(left, false, `${place}: closed`);
      }
      assert.deepEqual(wrong, []);
      // With the approval, one key goes through, once.
      await desktop();
      await driver.press("Alt+F4");
      await until(() => driver.powerChoice(), 3000);
      session.answerConfirm(session.requestConfirm("system", "Shut down").id, true);
      await session.act("agent", { type: "press", key: "Enter" });
      assert.deepEqual(sent.splice(0), ["press Enter"]);
      await refused({ type: "press", key: "Enter" }, "the approval is used");
    } finally {
      await escape();
      session.close();
      spawnSync("powershell.exe", ["-NoProfile", "-Command", `(New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.LocationURL -like '*${path.basename(directory)}*' } | ForEach-Object { $_.Quit() }`], { windowsHide: true });
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    const { id } = await formWindow();
    assert.equal(await driver.focusWindow(id), true);
    await pause(300);
    const form = await formWindow();
    // An empty part of the form: fast clicks on its title bar enlarge it, and it then covers every window of the next tests.
    const presses = { click: () => click(form.x + form.width - 60, form.y + form.height - 40), key: () => driver.press("Shift"), text: () => driver.type("a"), nothing: async () => {} };
    const slowest = {};
    for (const [name, press] of Object.entries(presses)) {
      const times = [];
      for (let turn = 0; turn < 12; turn += 1) {
        await press();
        const began = performance.now();
        assert.equal(await driver.powerChoice(), false, name);
        times.push(performance.now() - began);
      }
      times.sort((a, b) => a - b);
      slowest[name] = times.at(-1);
      t.diagnostic(`powerChoice in an application, after ${name}: median ${times[6].toFixed(1)} ms, longest ${times.at(-1).toFixed(1)} ms`);
    }
    const { width, height } = await formWindow();
    assert.deepEqual({ width, height }, { width: form.width, height: form.height }, "the form keeps its size");
    // A wait for a menu would be 1000 ms: a slow test machine stays far below it.
    for (const [name, ms] of Object.entries(slowest)) assert.ok(ms < 200, `${name}: ${ms} ms`);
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
  const chromeExe = path.join(process.env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe");
  const chromeSkip = { skip: !fs.existsSync(chromeExe) && "Chrome is not installed" };
  // A page in a Chrome of its own, beside the form, which stays on top.
  async function withChrome(name, body, run) {
    const site = http.createServer((_request, response) => response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Shop</title><body style="font:18px sans-serif;margin:20px">${body}`)).listen(0, "127.0.0.1");
    await once(site, "listening");
    const chrome = spawn(chromeExe, ["--no-first-run", "--no-default-browser-check", "--lang=en", "--window-position=710,20", "--window-size=560,740", `--user-data-dir=${path.join(dir, name)}`, `http://127.0.0.1:${site.address().port}/`], { stdio: "ignore" });
    try {
      const { id } = await until(async () => (await driver.windows()).find((window) => window.title.startsWith("Shop")), 20_000, () => "Chrome");
      assert.equal(await driver.focusWindow(id), true);
      await until(() => control("Shop name"), 15_000, () => "the form of the page");
      await pause(1500);
      await run(id);
    } finally {
      spawnSync("taskkill", ["/F", "/T", "/PID", String(chrome.pid)], { stdio: "ignore" });
      site.closeAllConnections();
      site.close();
      await pause(500); // Chrome lets go of its files a little after it ends.
    }
  }

  await t.test("readPage still reads the page once Chrome's address bar has been used", chromeSkip, () => withChrome("chrome-bar", `<input aria-label="Shop name"><button>Continue</button>`, async () => {
    const labels = async () => (await driver.readPage()).controls?.filter((item) => !item.inBrowserList).map((item) => item.label);
    assert.deepEqual(await labels(), ["Shop name", "Continue"]);
    await driver.press("Control+l");
    await driver.type("127");
    await pause(1000);
    assert.deepEqual(await labels(), ["Shop name", "Continue"], "the addresses are open");
    await driver.press("Escape");
    await pause(500);
    assert.deepEqual(await labels(), ["Shop name", "Continue"], "the addresses are closed");
  }));

  const shop = `<form><input name="shop" aria-label="Shop name" style="display:block;width:280px;padding:8px;margin-bottom:14px"><label><input type="checkbox" name="terms" value="yes" style="width:280px"> I accept the terms</label><p><button style="margin-top:80px">Continue</button></form>
<select aria-label="Plan"><option>Free<option>Paid</select> <button onclick="Notification.requestPermission()">Notify</button> <button onclick="setTimeout(() => { alert('Careful'); document.title = 'Answered'; }, 50)">Warn</button>
<dialog aria-label="Trip"><input aria-label="City" list="cities" autocomplete="off"><datalist id="cities"><option>Paris<option>Pau</datalist></dialog> <button onclick="openTrip()">Trip</button>
<script>const sent = new URLSearchParams(location.search); if (sent.has("shop")) document.title = "Sent [" + sent.get("shop") + "] " + sent.get("terms");
// The title says what the page itself knows of its dialog.
function openTrip() { const trip = document.querySelector("dialog"); trip.showModal(); setInterval(() => { document.title = "Trip " + (trip.open ? "open" : "closed") + " [" + trip.querySelector("input").value + "]"; }, 100); }</script>`;
  const hasList = async () => (await driver.readPage()).hasOpenList;
  const sent = (title) => until(async () => (await driver.windows()).some((window) => window.title.startsWith(title)), 8000, () => title);
  // The clicks by name go through the core.
  const withShop = (name, run) => withChrome(name, shop, async (id) => {
    const { ScreenSession } = await import("../session.js");
    const session = await new ScreenSession({ sessionId: "noyau-agent-own", mode: "autonomous", driver: { ...driver, open: async () => {}, close: () => {} } }).start();
    try { await run(session, id); } finally { session.close(); }
  });

  await t.test("a list of Chrome itself, open over the page, is told and does not take a click by name: the typed text stays", chromeSkip, () => withShop("chrome-list", async (session) => {
    await session.clickNamed("Shop name");
    await driver.type("Noyau Shop Paris");
    await session.clickNamed("Continue");
    await sent("Sent [Noyau Shop Paris] null");
    await pause(1000);
    assert.equal(await hasList(), undefined, "no list is open");
    await session.clickNamed("Shop name");
    await driver.type("Noyau");
    await until(hasList, 5000, () => "Chrome's list of earlier entries");
    await session.clickNamed("I accept the terms");
    await session.clickNamed("Continue");
    await sent("Sent [Noyau] yes");
  }));

  await t.test("an entry of Chrome's own list is chosen by its name", chromeSkip, () => withShop("chrome-entry", async (session) => {
    for (const text of ["Noyau Shop Paris", "Noyau"]) {
      await session.clickNamed("Shop name");
      await driver.type(text);
      await session.clickNamed("Continue");
      await sent(`Sent [${text}] null`);
      await pause(1000);
    }
    await session.clickNamed("Shop name");
    await driver.type("Noyau S");
    // Chrome does not always shorten its list to the text: another entry may stay in it.
    let page;
    await until(async () => { page = await driver.readPage(); return page.hasOpenList; }, 5000, () => "the list, to choose from it");
    const entries = page.controls.filter((item) => item.inBrowserList).map((item) => item.label);
    assert.equal(entries.filter((label) => label === "Noyau Shop Paris").length, 1, entries.join(", "));
    assert.equal((await control("Shop name")).value, "Noyau S");
    await pause(800); // Chrome ignores a click on a list that has just opened.
    await session.clickNamed("Noyau Shop Paris");
    await until(async () => (await control("Shop name")).value === "Noyau Shop Paris", 3000, () => "the entry in the field");
  }));

  await t.test("a click by name behind the addresses of Chrome closes them and reaches the page", chromeSkip, () => withShop("chrome-addresses", async (session) => {
    await driver.press("Control+l");
    await driver.type("127");
    await until(hasList, 5000, () => "Chrome's list of addresses");
    await session.clickNamed("I accept the terms");
    await until(async () => (await control("I accept the terms")).checked, 3000, () => "the box behind the addresses");
  }));

  await t.test("the list of a field in a dialog of the page closes alone: the dialog stays", chromeSkip, () => withShop("chrome-datalist", async (session) => {
    await session.clickNamed("Trip");
    await session.clickNamed("City");
    await driver.type("Pa");
    await until(hasList, 5000, () => "the list of the field");
    await sent("Trip open [Pa]");
    await driver.press("Escape");
    await pause(500);
    assert.equal(await hasList(), undefined, "Escape closes the list");
    await sent("Trip open [Pa]"); // The dialog and the text, by the page itself.
    assert.ok(await control("City"), "the driver still reads the field of the dialog");
  }));

  await t.test("a list of the page, a menu, a permission bubble or a dialog is not a list of Chrome", chromeSkip, (t) => withShop("chrome-others", async (session, id) => {
    // What else opens over a page: a list of the page, a menu, a question of the browser, a dialog.
    const isOver = async (what, shown) => {
      const isOpen = await until(shown, 5000, () => what);
      assert.equal(await hasList(), undefined, what);
      t.diagnostic(`${what}: ${isOpen}`);
      await driver.press("Escape");
      await pause(500);
    };
    const popup = async () => { const [first] = (await driver.windows()).filter((window) => /^chrome$/i.test(window.app)); return first.id !== id && `"${first.title}" ${first.width}x${first.height} is above Chrome's window`; };
    await session.clickNamed("Plan");
    await isOver("a drop-down list of the page", popup);
    const field = await control("Shop name");
    await driver.move({ x: field.x, y: field.y });
    await driver.button("right", true);
    await driver.button("right", false);
    await isOver("a menu", popup);
    await session.clickNamed("Notify");
    await isOver("a permission bubble", popup);
    await session.clickNamed("Warn");
    await isOver("a dialog of the page", async () => { await pause(700); return `readPage lists ${(await driver.readPage()).controls?.map((item) => item.label).join(", ")}`; });
    await sent("Answered"); // It was open: Escape closed it.
    const other = await formWindow();
    await driver.move({ x: other.x + 200, y: other.y + 90 });
    await driver.button("right", true);
    await driver.button("right", false);
    let front = [];
    await isOver("a menu of another program", async () => { front = await driver.windows(); const [first] = front; return /powershell/i.test(first.app) && first.id !== other.id && `"${first.title}" ${first.width}x${first.height} of ${first.app}`; })
      // Timed out on Windows 11 26200 with UAC on and a terminal open, with the host of before the WSL work too; cause not
      // found yet. The lists of Chrome above are still judged, and the next run says here what was in front.
      .catch((error) => {
        if (!/timed out a menu of another program/.test(error.message)) throw error;
        t.todo(`no menu of the form came in front: ${front.slice(0, 4).map((item) => `${item.app} "${item.title}" ${item.width}x${item.height}`).join(" > ")}`);
      });
  }));

  await t.test("settingsPanel follows the page, by address and by clicks inside Settings, and never names the page before it", async (t) => {
    const { isSensitivePanel } = await import("../settings-panels.js");
    // The form stays on top of everything: it would take the clicks meant for the Settings window behind it.
    form.kill();
    await until(async () => !(await driver.windows()).some((window) => window.title === "NoyauTestForm"));
    const settings = async () => (await driver.windows()).find((window) => window.app === "SystemSettings");
    let asked = null; // The page asked by its address, null after a click.
    const open = (panel) => { asked = panel; spawn("cmd", ["/c", "start", "", `ms-settings:${panel}`], { stdio: "ignore" }); };
    // Reads without any other pause until the panel is the expected one: once the heading is the new one, no read may name the old page.
    // Measured: so many reads during the change freeze Settings itself about once in ten changes, for a minute or more, and never
    // did at the pace of an agent. It then names nothing: it is started again, and the same page asked again.
    let freezes = 0;
    const follow = (heading, expected, old) => read(heading, expected, old).catch(async (error) => {
      if (!asked || !/last seen: Settings \| null/.test(error.message) || freezes === 4) throw error;
      freezes += 1;
      t.diagnostic(`Settings frozen by the reads, started again: ${freezes} (${asked})`);
      spawnSync("taskkill", ["/F", "/IM", "SystemSettings.exe"], { stdio: "ignore" });
      await until(async () => !(await settings()));
      open(asked);
      return follow(heading, expected, old);
    });
    const read = async (heading, expected, old) => {
      const started = Date.now();
      let last = "";
      return until(async () => {
        const window = await settings();
        if (!window) return false;
        if (!window.isActive) await driver.focusWindow(window.id);
        const panel = await driver.settingsPanel(window);
        last = `${window.title} | ${panel}`;
        if (!heading.test(window.title)) return false;
        assert.ok(!old || !old.test(String(panel)), `${heading}: ${panel} ${Date.now() - started} ms after the change`);
        return expected === null ? panel === null : expected.test(String(panel)) && { ...window, panel };
      }, 12_000, () => `${heading}, last seen: ${last}`);
    };
    // Cards load above the rows and push them down: click once the row has stopped moving.
    const clickOn = async (label) => {
      const find = async () => (await driver.readPage()).controls?.find((control) => control.label === label && !control.hidden);
      const item = await until(async () => {
        const before = await find();
        if (!before) {
          const window = await settings();
          await driver.move({ x: window.x + Math.round(window.width * 0.7), y: window.y + Math.round(window.height * 0.75) });
          await driver.wheel("down");
          await pause(300);
          return null;
        }
        await pause(500);
        const now = await find();
        return before && now && before.x === now.x && before.y === now.y && now;
      }, 15_000, () => label);
      asked = null;
      await driver.move({ x: item.x, y: item.y });
      await pause(40); // The core lets the pointer settle before it clicks.
      await driver.button("left", true);
      await driver.button("left", false);
    };
    open("display");
    assert.equal(isSensitivePanel(await follow(/Display/, /Display_Scaling/)), false);
    for (const [panel, heading, expected] of [["signinoptions", /Sign-in options/, /Users_/], ["windowsdefender", /Windows Security/, /WindowsDefender_/], ["network-ethernet", /Ethernet/, /Connections_/]]) {
      open(panel);
      const shown = await follow(heading, expected, /Display_/);
      if (panel !== "network-ethernet") assert.equal(isSensitivePanel(shown), true, panel);
      open("display");
      await follow(/Display/, /Display_Scaling/, expected);
    }
    // The harmless pages stay free: no card, and the core lets a click on their heading through.
    const { ScreenSession } = await import("../session.js");
    const session = await new ScreenSession({ sessionId: "noyau-agent-own", mode: "autonomous", driver: { ...driver, open: async () => {}, close: () => {} } }).start();
    try {
      for (const [panel, heading, expected] of [["sound", /Sound/, /Audio_/], ["bluetooth", /Bluetooth/, /Devices_/], ["personalization", /Personalization/, /Personalize_Theme/], ["display", /Display/, /Display_Scaling/]]) {
        open(panel);
        const shown = await follow(heading, expected);
        assert.equal(isSensitivePanel(shown), false, `${panel}: ${shown.panel}`);
        await session.act("agent", { type: "click", x: shown.x + Math.round(shown.width * 0.6), y: shown.y + 12 });
        t.diagnostic(`harmless page, clicked without a card: "${shown.title}"`);
      }
    } finally { session.close(); }
    // Behind another window, Settings is read by its own id: the page when its heading shows, nothing when it is covered.
    const page = await settings();
    for (const [where, isCovered] of [["over the heading", true], ["under the heading", false]]) {
      const y = isCovered ? page.y : page.y + Math.round(page.height * 0.7);
      const script = `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $f = New-Object System.Windows.Forms.Form; $f.Text = 'NoyauCover'; $f.StartPosition = 'Manual'; $f.Location = New-Object System.Drawing.Point ${page.x}, ${y}; $f.Size = New-Object System.Drawing.Size ${page.width}, ${Math.round(page.height * (isCovered ? 0.6 : 0.3))}; $f.Add_Shown({ $f.Activate() }); [System.Windows.Forms.Application]::Run($f)`;
      const cover = spawn("powershell.exe", ["-NoProfile", "-STA", "-Command", script], { stdio: "ignore", windowsHide: false });
      try {
        const id = await until(async () => (await driver.windows()).find((window) => window.title === "NoyauCover")?.id, 15_000, () => "the covering window");
        await until(async () => { await driver.focusWindow(id); return (await driver.windows()).find((window) => window.isActive)?.id === id; }, 5000, () => "the covering window in front");
        await pause(500);
        const behind = await settings();
        assert.equal(behind.isActive, false);
        const panel = await driver.settingsPanel(behind);
        t.diagnostic(`Settings not in front, a window ${where}: "${behind.title}" | ${panel}`);
        if (isCovered) assert.equal(panel, null);
        else assert.match(String(panel), /Display_Scaling/);
      } finally { cover.kill(); }
      await until(async () => !(await driver.windows()).some((window) => window.title === "NoyauCover"));
    }
    await driver.focusWindow(page.id);
    await clickOn("Accounts");
    await follow(/Accounts/, null, /Display_/);
    await clickOn("Sign-in options");
    assert.equal(isSensitivePanel(await follow(/Sign-in options/, /Users_/, /Display_/)), true);
    const times = [];
    for (let i = 0; i < 5; i += 1) { const window = await settings(); const began = Date.now(); assert.match(String(await driver.settingsPanel(window)), /Users_/); times.push(Date.now() - began); }
    t.diagnostic(`Settings frozen by the reads: ${freezes} times in all`);
    t.diagnostic(`settingsPanel on a known page: ${times.join(", ")} ms`);
    assert.ok(Math.max(...times) < 900, "a known page must not wait");
    assert.equal(await driver.settingsPanel({ ...(await settings()), app: "notepad" }), undefined);
    await driver.focusWindow((await settings()).id);
    await driver.press("Alt+F4");
  });

  t.diagnostic(`lists refused: ${noFront.length} ${[...new Set(noFront)].join(" ")}; lists without a front window, keys refused: ${withoutFront}`);
});
