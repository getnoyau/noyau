// SPDX-License-Identifier: AGPL-3.0-only
// The banner on a real Windows desktop: NOYAU_WINDOWS_LIVE=1 node --test windows-banner.live.test.js, run in a signed-in
// desktop session (see windows.live.test.js). Covers the top of the screen with a throwaway window that records its clicks.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { windowsDriver } from "./windows.js";

const live = process.platform === "win32" && process.env.NOYAU_WINDOWS_LIVE === "1";
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const encoded = (script) => ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];

// Asked by another program: every banner window on the screen, and which window has the keyboard.
const PROBE = `$ProgressPreference = 'SilentlyContinue'; Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class U {
  [StructLayout(LayoutKind.Sequential)] struct R { public int left, top, right, bottom; }
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr p, IntPtr a, string c, string t);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static string Probe() {
    SetProcessDPIAware(); var found = new List<string>(); IntPtr h = IntPtr.Zero;
    while ((h = FindWindowExW(IntPtr.Zero, h, null, "Noyau screen control")) != IntPtr.Zero) {
      R r; GetWindowRect(h, out r);
      found.Add("{\\"left\\":" + r.left + ",\\"top\\":" + r.top + ",\\"right\\":" + r.right + ",\\"bottom\\":" + r.bottom + ",\\"visible\\":" + (IsWindowVisible(h) ? "true" : "false") + ",\\"style\\":" + GetWindowLongW(h, -20) + "}");
    }
    return "{\\"banners\\":[" + string.Join(",", found) + "],\\"front\\":" + GetForegroundWindow().ToInt64() + ",\\"screenWidth\\":" + GetSystemMetrics(0) + "}";
  }
}
'@; [U]::Probe()`;
const probe = () => JSON.parse(execFileSync("powershell.exe", encoded(PROBE), { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));

async function until(read, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve().then(read).catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await pause(200);
  }
}

test("Windows banner, real desktop", { skip: !live }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-banner-live-"));
  const clicks = path.join(dir, "clicks.txt");
  const target = spawn("powershell.exe", encoded(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $f = New-Object System.Windows.Forms.Form; $f.Text = 'NoyauBannerTarget'; $f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.Location = New-Object System.Drawing.Point 0, 0; $f.Size = New-Object System.Drawing.Size ([System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width), 300; $f.BackColor = [System.Drawing.Color]::FromArgb(0, 255, 0); $f.TopMost = $true; $f.Add_MouseDown({ param($s, $e) [IO.File]::AppendAllText('${clicks}', "$($e.X),$($e.Y);") }); $f.Add_Shown({ $f.Activate() }); [System.Windows.Forms.Application]::Run($f)`), { stdio: "ignore" });
  const driver = windowsDriver();
  after(() => { driver.close(); target.kill(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  await driver.open(() => {});
  const targetWindow = await until(async () => (await driver.windows()).find((window) => window.title === "NoyauBannerTarget"), "the window under the banner");
  await until(async () => { await driver.focusWindow(targetWindow.id); return probe().front === targetWindow.id; }, "the window under the banner in front");

  driver.banner({ name: "Ada" });
  const shown = await until(() => { const seen = probe(); return seen.banners.length === 1 && seen.banners[0].visible && seen; }, "the banner");
  const [banner] = shown.banners;
  t.diagnostic(`banner at ${banner.left},${banner.top}-${banner.right},${banner.bottom} on a screen ${shown.screenWidth} wide, style 0x${banner.style.toString(16)}`);
  // Topmost, tool window, layered, never activated, clicks pass.
  for (const bit of [0x8, 0x80, 0x80000, 0x08000000, 0x20]) assert.ok(banner.style & bit, `style 0x${bit.toString(16)}`);
  assert.ok(Math.abs((banner.left + banner.right) / 2 - shown.screenWidth / 2) <= 1 && banner.top < 40, "top centre");
  assert.equal(shown.front, targetWindow.id, "the banner takes no focus");
  const middle = { x: Math.round((banner.left + banner.right) / 2), y: Math.round((banner.top + banner.bottom) / 2) };

  await t.test("it is in neither windows() nor windowAt, and the agent's picture shows what is under it", async () => {
    assert.ok((await driver.windows()).every((window) => window.title !== "Noyau screen control"));
    assert.equal((await driver.windowAt(middle)).title, "NoyauBannerTarget");
    assert.doesNotMatch(await driver.readValueAt(middle), /controlling|Noyau screen/);
    const picture = await driver.capture({ x: middle.x, y: middle.y, width: 1, height: 1 });
    assert.deepEqual([...picture.data.subarray(0, 3)], [0, 255, 0]);
  });

  await t.test("a click in the middle of the banner reaches the window under it", async () => {
    await driver.move(middle);
    await driver.button("left", true);
    await driver.button("left", false);
    await until(() => fs.existsSync(clicks) && fs.readFileSync(clicks, "utf8") === `${middle.x},${middle.y};`, "the click under the banner");
    assert.equal(probe().front, targetWindow.id);
  });

  await t.test("it follows the name, goes down on null, and ends with the driver and with a killed server", async () => {
    driver.banner({ name: "A much longer agent name" });
    await until(() => { const { banners } = probe(); return banners.length === 1 && banners[0].right - banners[0].left > banner.right - banner.left; }, "the longer name");
    driver.banner(null);
    await until(() => probe().banners.length === 0, "the banner taken down");
    driver.banner({ name: "Ada" });
    await until(() => probe().banners.length === 1, "the banner again");
    driver.close();
    await until(() => probe().banners.length === 0, "gone with the driver");
    const server = spawn(process.execPath, ["--input-type=module", "-e", `import { windowsDriver } from ${JSON.stringify(new URL("./windows.js", import.meta.url).href)}; const driver = windowsDriver(); await driver.open(() => {}); driver.banner({ name: "Ada" }); console.log("up"); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
    after(() => server.kill("SIGKILL"));
    await once(server.stdout, "data");
    await until(() => probe().banners.length === 1, "the banner of the other server");
    server.kill("SIGKILL");
    await until(() => probe().banners.length === 0, "gone with a killed server");
  });
});
