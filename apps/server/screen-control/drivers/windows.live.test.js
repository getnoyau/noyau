// SPDX-License-Identifier: AGPL-3.0-only
// Real Windows session: NOYAU_WINDOWS_LIVE=1 node --test windows.live.test.js, run in a signed-in desktop session
// (a scheduled task with /IT works, an ssh session does not: it has no screen). Drives a throwaway form.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { windowsDriver } from "./windows.js";

const live = process.platform === "win32" && process.env.NOYAU_WINDOWS_LIVE === "1";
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
    // Windows of this program that cannot come to the front: one never shown, one disabled. Ready before Settings opens, since
    // its first start is what leaves Windows without a front window for a while.
    const stuck = spawn("powershell.exe", ["-NoProfile", "-STA", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $hidden = New-Object System.Windows.Forms.Form; [Console]::WriteLine($hidden.Handle.ToInt64()); $off = New-Object System.Windows.Forms.Form; $off.Text = 'NoyauDisabled'; $off.StartPosition = 'Manual'; $off.Left = 900; $off.Top = 560; $off.Enabled = $false; $off.Add_Shown({ [Console]::WriteLine($off.Handle.ToInt64()) }); [System.Windows.Forms.Application]::Run($off)"], { stdio: ["ignore", "pipe", "ignore"] });
    after(() => stuck.kill());
    let handles = "";
    stuck.stdout.on("data", (data) => { handles += data; });
    await until(() => handles.trim().split(/\s+/).length === 2);
    await driver.focusWindow((await formWindow()).id);
    const failedFocus = [];
    const refuseAfterFailedFocus = async () => {
      for (const id of [1, ...handles.trim().split(/\s+/).map(Number)]) {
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
    for (const [panel, pattern] of [["ms-settings:recovery", /Recovery/], ["ms-settings:otherusers", /Accounts/], ["ms-settings:windowsupdate", /Update/], ["ms-settings:privacy", /Privacy/]]) {
      assert.equal(needed(await front(panel, pattern)), "system", panel);
    }
    await driver.press("Alt+F4"); // After a focus that worked, keys pass again.
// The first id is not a window at all: only a refused real window checks that the keys stay refused after Focus().
    const isExercised = failedFocus.slice(1).includes(false);
    t.diagnostic(`keys after a failed focus: ${isExercised ? "refused, as expected" : "NOT EXERCISED"} (front window missing ${withoutFront} times; focus on no window, hidden, disabled: ${failedFocus.join(", ") || "not tried"})`);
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

  await t.test("releaseAll lets go of a held button and key", async () => {
    await driver.button("left", true);
    await driver.releaseAll();
    const point = await driver.pointer();
    assert.ok(point);
    // The next click would double-fire if the button were still down.
    await driver.button("left", true);
    await driver.button("left", false);
  });
  t.diagnostic(`lists refused: ${noFront.length} ${[...new Set(noFront)].join(" ")}; lists without a front window, keys refused: ${withoutFront}`);
});
