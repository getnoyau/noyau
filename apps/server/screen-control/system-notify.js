// SPDX-License-Identifier: AGPL-3.0-only
// The computer's own notification, opener and idle time, asked by the server: no browser and no browser permission.
// Text from an agent never reaches a shell or a script: it goes as an argument or an environment variable.
import { execFile, spawn } from "node:child_process";
import { windowsEnv, windowsSide } from "./wsl.js";

const TIMEOUT_MS = 8000;
const MAX_TEXT = 240;
const LINUX_OPEN_WAIT_MS = 10 * 60_000;
const LINUX_REFUSAL_WAIT_MS = 1500;
const MAC_SCRIPT = ["on run argv", "display notification (item 1 of argv) with title (item 2 of argv) sound name \"Glass\"", "end run"];
const WINDOWS_APP_ID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";
const WINDOWS_TOAST = `$ErrorActionPreference = 'Stop'
# Without it, a failure read on stderr starts with PowerShell's progress records and hides the reason.
$ProgressPreference = 'SilentlyContinue'
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$e = { param($v) [Security.SecurityElement]::Escape([string]$v) }
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast activationType='protocol' launch='$(& $e $env:NOYAU_ALERT_URL)' scenario='reminder'><visual><binding template='ToastGeneric'><text>$(& $e $env:NOYAU_ALERT_TITLE)</text><text>$(& $e $env:NOYAU_ALERT_BODY)</text></binding></visual><actions><action content='Noyau' activationType='protocol' arguments='$(& $e $env:NOYAU_ALERT_URL)'/></actions><audio src='ms-winsoundevent:Notification.Reminder'/></toast>")
$n = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${WINDOWS_APP_ID}')
# No setting at all for an app that has not shown a toast yet: that is not "turned off".
if ($null -ne $n.Setting -and $n.Setting -ne 'Enabled') { throw "notifications are turned off: $($n.Setting)" }
$n.Show((New-Object Windows.UI.Notifications.ToastNotification $xml))`;
const WINDOWS_IDLE = `Add-Type 'using System; using System.Runtime.InteropServices; public struct L { public uint s; public uint t; } public class I { [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref L l); }'
$l = New-Object L; $l.s = 8; if (-not [I]::GetLastInputInfo([ref]$l)) { exit 1 }; [uint32]([Environment]::TickCount - $l.t)`;

const oneLine = (text) => [...String(text ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim()].slice(0, MAX_TEXT).join("");
const webUrl = (url) => (/^https?:\/\/[^\s'"<>`]+$/.test(String(url)) ? String(url) : "");
// What a Windows program started from WSL receives of this environment.
const WSL_PASSED = ["NOYAU_ALERT_TITLE", "NOYAU_ALERT_BODY", "NOYAU_ALERT_URL"];
const powershell = (script) => ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];

const run = (command, args, options = {}) => new Promise((resolve, reject) => {
  execFile(command, args, { timeout: TIMEOUT_MS, windowsHide: true, ...options }, (error, stdout, stderr) => (error ? reject(new Error(oneLine(stderr) || error.message)) : resolve(String(stdout))));
});

export function systemNotifier({ platform: system = process.platform, env = process.env, exec = run, start = spawn, helper = null, wsl = system === "linux" ? windowsSide({ env }) : null } = {}) {
  let linuxHasActions = null;
  // Under WSL the person looks at Windows: a Linux notification would reach nobody.
  const platform = wsl?.isOn ? "win32" : system;
  const powershellPath = wsl?.isOn ? wsl.powershell : "powershell.exe";
  const rundll32Path = wsl?.isOn ? wsl.rundll32 : "rundll32.exe";
  const windows = (extra = {}) => (wsl?.isOn ? { ...windowsEnv(env), ...extra, WSLENV: [env.WSLENV, ...WSL_PASSED].filter(Boolean).join(":") } : { ...env, ...extra });

  async function open(url) {
    const address = webUrl(url);
    if (!address) throw new Error("Not a web address.");
    if (platform === "darwin") await exec("/usr/bin/open", [address], { env });
    else if (platform === "win32") await exec(rundll32Path, ["url.dll,FileProtocolHandler", address], { env: windows() });
    else await exec("xdg-open", [address], { env });
  }

  // notify-send that can wait for a click stays running until the notification is closed: only an early failure is a failure.
  function linuxClickable(args, url) {
    return new Promise((resolve, reject) => {
      const child = start("notify-send", ["--wait", "--action=default=Noyau", ...args], { env, stdio: ["ignore", "pipe", "pipe"], timeout: LINUX_OPEN_WAIT_MS });
      let out = "";
      let problem = "";
      const shown = setTimeout(resolve, LINUX_REFUSAL_WAIT_MS);
      shown.unref?.();
      child.stdout?.on("data", (data) => { out += data; });
      child.stderr?.on("data", (data) => { problem += data; });
      child.on("error", (error) => { clearTimeout(shown); reject(error); });
      child.on("close", (code) => {
        clearTimeout(shown);
        if (code) return reject(new Error(oneLine(problem) || `notify-send ${code}`));
        if (out.trim() === "default") open(url).catch(() => {});
        return resolve();
      });
      child.unref?.();
    });
  }

  async function send({ title, body, url }) {
    const [head, text, address] = [oneLine(title), oneLine(body), webUrl(url)];
    if (platform === "darwin") return exec("/usr/bin/osascript", [...MAC_SCRIPT.flatMap((line) => ["-e", line]), "--", text, head], { env });
    if (platform === "win32") return exec(powershellPath, powershell(WINDOWS_TOAST), { env: windows({ NOYAU_ALERT_TITLE: head, NOYAU_ALERT_BODY: text, NOYAU_ALERT_URL: address }) });
    // Notification servers read the body as markup.
    const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const args = ["--app-name=Noyau", "--urgency=critical", "--hint=string:sound-name:message-new-instant", "--", head, safe];
    linuxHasActions ??= /--action\b/.test(await exec("notify-send", ["--help"], { env }));
    return linuxHasActions && address ? linuxClickable(args, address) : exec("notify-send", args, { env });
  }

  return {
    open,
    // Never rejects: a channel that does not work is something to say, with its reason.
    async notify(message) {
      // Refused to Noyau's helper is the person's answer: it is not reached under another name.
      const own = await helper?.notify(message);
      if (own?.ok) return { ok: true };
      if (own?.reason === "denied") return { ok: false, reason: "denied" };
      try {
        await send(message);
        // Nobody answered macOS's question about Noyau's helper yet: what goes out under a script's name may show nowhere, and
        // a click on it does not open Noyau. Sent all the same, never counted on.
        return own?.reason === "notDetermined" ? { ok: false, reason: "notDetermined" } : { ok: true };
      } catch (error) {
        return { ok: false, reason: error.code === "ENOENT" ? "missing" : oneLine(error.message) };
      }
    },
    // Only the helper can take a notification back.
    async dismiss(key) {
      await helper?.dismiss(key);
    },
    // How long the person has not touched the computer; null when the system does not say.
    async idleMs() {
      const own = await helper?.idleMs();
      if (Number.isFinite(own)) return own;
      try {
        if (platform === "darwin") {
          const found = /"HIDIdleTime" = (\d+)/.exec(await exec("/usr/sbin/ioreg", ["-c", "IOHIDSystem"], { env, maxBuffer: 4 * 1024 * 1024 }));
          return found ? Number(found[1]) / 1e6 : null;
        }
        const out = platform === "win32"
          ? await exec(powershellPath, powershell(WINDOWS_IDLE), { env: windows() })
          : await exec("gdbus", ["call", "--session", "--dest", "org.gnome.Mutter.IdleMonitor", "--object-path", "/org/gnome/Mutter/IdleMonitor/Core", "--method", "org.gnome.Mutter.IdleMonitor.GetIdletime"], { env }).catch(() => exec("xprintidle", [], { env }));
        const found = /(\d+)\D*$/.exec(out.trim());
        return found ? Number(found[1]) : null;
      } catch {
        return null;
      }
    },
  };
}
