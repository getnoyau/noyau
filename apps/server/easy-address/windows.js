// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The easy address on Windows, where Noyau runs inside WSL: a line in the Windows hosts file, ports 443 and 80 passed on
// by Windows, and its certificate store, which Edge, Chrome and Firefox all read. For this computer only: Windows would
// hide the address of any other caller. One administrator window does everything, or nothing.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { PROBE_PATH } from "../../../packages/shared/exposure-logic.js";
import { windowsEnv, windowsSide } from "../screen-control/wsl.js";
import { EASY_NAME, EASY_NAMES } from "./certificate.js";

// The person has to read the system window and answer it.
const WINDOW_TIMEOUT_MS = 5 * 60_000;
const ASK_TIMEOUT_MS = 30_000;
const MARK = "# noyau easy address";
const REFUSED = 5;
const EXIT_WORDS = { 3: ["port_taken", "Another program already uses port 443 on this computer. Nothing was changed; the address with a port keeps working."], 4: ["name_taken", "The Windows hosts file already has a line for this name. Nothing was changed."] };
const EXIT_DEFAULT = ["trust_refused", "Windows did not get your agreement, or could not finish. This computer was left as it was."];
const CURL_ERRORS = { 6: "ENOTFOUND", 7: "ECONNREFUSED", 28: "timeout", 60: "certificate not trusted by Windows" };

/** @returns {Promise<{ code: number, stdout: string }>} */
export function runWindows(command, args, { input = "", timeout = ASK_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "ignore"], cwd: "/", env: windowsEnv(), timeout });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (part) => { stdout += part; });
    child.stdin.on("error", () => {});
    child.once("error", () => resolve({ code: 1, stdout: "" }));
    child.once("close", (code) => resolve({ code: code ?? 1, stdout }));
    child.stdin.end(input);
  });
}

const encoded = (script) => Buffer.from(script, "utf16le").toString("base64");
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

/**
 * Starts a script as administrator. It waits in a file any program of the account could rewrite before the person
 * answers, so the administrator side runs it from memory, and only when it still has the digest given here.
 */
export function elevated(script) {
  const body = encoded(script);
  // Modules and programs come from Windows itself: the person's own folders are searched too otherwise.
  const inner = `$env:PSModulePath=[IO.Path]::Combine($PSHOME,'Modules');$t=[IO.File]::ReadAllText('@FILE@').Trim();$h=([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::ASCII.GetBytes($t)))).Replace('-','').ToLower();if($h -ne '${sha256(body)}'){exit 1};Invoke-Expression ([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($t)))`;
  const outer = `$ErrorActionPreference='Stop'
$body=[Console]::In.ReadToEnd().Trim()
$file=[IO.Path]::GetTempFileName()
try {
  [IO.File]::WriteAllText($file,$body,[Text.Encoding]::ASCII)
  $inner=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encoded(inner)}')).Replace('@FILE@',$file.Replace("'","''"))
  $command=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($inner))
  $p=Start-Process -FilePath ([Environment]::GetFolderPath('System')+'\\WindowsPowerShell\\v1.0\\powershell.exe') -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand',$command)
  $code=$p.ExitCode
} catch { $code=${REFUSED} } finally { Remove-Item -Force $file -ErrorAction SilentlyContinue }
exit $code`;
  return { args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded(outer)], input: body };
}

// Shared by both administrator scripts. The hosts file is read byte for byte: its encoding is anybody's guess.
const COMMON = `$ErrorActionPreference='Stop'
$system=[Environment]::GetFolderPath('System')
$hostsFile="$system\\drivers\\etc\\hosts"
$netsh="$system\\netsh.exe"
$latin=[Text.Encoding]::GetEncoding(28591)
$rules='HKLM:\\SYSTEM\\CurrentControlSet\\Services\\PortProxy\\v4tov4\\tcp'
function ReadHosts { if (Test-Path $hostsFile) { $latin.GetString([IO.File]::ReadAllBytes($hostsFile)) } else { '' } }
function WriteHosts($text) { [IO.File]::WriteAllBytes($hostsFile,$latin.GetBytes($text)) }
function Without($text) { [regex]::Replace([regex]::Replace($text,'\\r\\n[^\\r\\n]*${MARK} \\(end\\)\\r\\n',''),'[^\\r\\n]*${MARK}\\r\\n','') }
function Rule($port) { if (Test-Path $rules) { (Get-ItemProperty $rules)."127.0.0.1/$port" } }
function Unproxy($port) { & $netsh interface portproxy delete v4tov4 listenaddress=127.0.0.1 listenport=$port | Out-Null }
$store=New-Object Security.Cryptography.X509Certificates.X509Store('Root','LocalMachine')
$store.Open('ReadWrite')
`;

const numbers = (targets) => targets.map(([from, to]) => [Number(from), Number(to)]).filter(([from, to]) => [80, 443].includes(from) && Number.isInteger(to) && to > 0 && to < 65536);

/** @param {{ name: string, ca: string, targets: [number, number][] }} change Windows itself says which ports are already ours. */
export function enableScript({ name, ca, targets }) {
  if (!EASY_NAME.test(name)) throw new Error(`Not an easy address: ${name}`);
  const der = new crypto.X509Certificate(ca).raw.toString("base64");
  return `${COMMON}$cert=New-Object Security.Cryptography.X509Certificates.X509Certificate2(,[Convert]::FromBase64String('${der}'))
$targets=@(${numbers(targets).map(([from, to]) => `'${from} ${to}'`).join(",")})
$before=ReadHosts
$text=Without $before
$held=@(443,80 | Where-Object { $text -cne $before -and (Rule $_) })
foreach ($line in $text -split "\\r?\\n") { if ((($line -replace '#.*','').Trim() -split '\\s+' | Select-Object -Skip 1) -contains '${name}') { exit 4 } }
foreach ($pair in $targets) { $from,$to=$pair -split ' '; if ($held -notcontains $from -and (Get-NetTCPConnection -State Listen -LocalPort $from -ErrorAction SilentlyContinue)) { exit 3 } }
$hadCert=$store.Certificates.Contains($cert)
try {
  $store.Add($cert)
  foreach ($pair in $targets) { $from,$to=$pair -split ' '; & $netsh interface portproxy add v4tov4 listenaddress=127.0.0.1 listenport=$from connectaddress=127.0.0.1 connectport=$to | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'portproxy' } }
  foreach ($pair in $targets) { $from,$to=$pair -split ' '; $ok=$false; for ($i=0; $i -lt 20 -and -not $ok; $i++) { $ok=[bool](Get-NetTCPConnection -State Listen -LocalPort $from -ErrorAction SilentlyContinue); if (-not $ok) { Start-Sleep -Milliseconds 250 } }; if (-not $ok) { throw 'not listening' } }
  $line="127.0.0.1\`t${name}\`t${MARK}"
  if ($text -and -not $text.EndsWith("\`n")) { WriteHosts ($text+"\`r\`n"+$line+" (end)\`r\`n") } else { WriteHosts ($text+$line+"\`r\`n") }
} catch {
  WriteHosts $before
  foreach ($pair in $targets) { $from,$to=$pair -split ' '; if ($held -notcontains $from) { Unproxy $from } }
  if (-not $hadCert) { $store.Remove($cert) }
  exit 1
}
exit 0`;
}

/** @param {{ thumbprint: string, targets: [number, number][] }} change A rule somebody pointed elsewhere since is left alone. */
export function disableScript({ thumbprint, targets }) {
  if (thumbprint && !/^[0-9A-F]{40}$/.test(thumbprint)) throw new Error("Unexpected certificate fingerprint.");
  return `${COMMON}$text=ReadHosts
$without=Without $text
if ($without -cne $text) { WriteHosts $without }
${numbers(targets).map(([from, to]) => `if ((Rule ${from}) -eq '127.0.0.1/${to}') { Unproxy ${from} }`).join("\n")}
foreach ($cert in @($store.Certificates | Where-Object { $_.Thumbprint -eq '${thumbprint}' -and $_.Subject -cmatch '^CN=Noyau noyau(-[2-9])?\\.local [0-9a-f]{6}$' })) { $store.Remove($cert) }
exit 0`;
}

const LISTENING = "$p=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 80,443 } | ForEach-Object { $_.LocalPort } | Sort-Object -Unique); 'ports:' + ($p -join ',')";

/** The one switch: while false, the panel, the installer and the command do not offer it on Windows. Switching off still works. */
export const IS_WINDOWS_OFFERED = false;
export const NOT_ON_WINDOWS = "The easy address is not available on Windows yet.";

/** @param {{ windows?: any, run?: typeof runWindows, isOffered?: boolean }} options */
export function windowsSystem({ windows = windowsSide(), run = runWindows, isOffered = IS_WINDOWS_OFFERED } = {}) {
  const ask = async (script) => (await run(windows.powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded(script)])).stdout.replaceAll("\r", "").trim();
  const asAdministrator = async (script) => { const { args, input } = elevated(script); return (await run(windows.powershell, args, { input, timeout: WINDOW_TIMEOUT_MS })).code; };
  const isTrusted = async (thumbprint) => (await ask(`$s=New-Object Security.Cryptography.X509Certificates.X509Store('Root','LocalMachine'); $s.Open('ReadOnly'); [bool]($s.Certificates | Where-Object { $_.Thumbprint -eq '${thumbprint}' })`)) !== "False";
  const thumbprintOf = (ca) => new crypto.X509Certificate(ca).fingerprint.replaceAll(":", "");
  return {
    isLocalOnly: true,
    isOffered,
    // Windows shows its own window, whatever session Noyau runs in.
    whyNoDesktop: async () => null,
    unsupported: async () => (!isOffered ? NOT_ON_WINDOWS : windows?.isOn ? null : "Noyau cannot start Windows programs from this Linux distribution (WSL interoperability is off)."),

    async plan({ name, port, httpsPort, held = [] }) {
      const answer = await ask(LISTENING);
      if (!answer.startsWith("ports:")) throw new Error("Windows did not say which ports are used. Nothing was changed.");
      const taken = answer.slice("ports:".length).split(",").map(Number).filter((item) => !held.includes(item));
      // Windows would take the port away from the other program without a word.
      if (taken.includes(443)) throw Object.assign(new Error(EXIT_WORDS[3][1]), { code: "port_taken" });
      const isHttpTaken = taken.includes(80);
      /** @type {[number, number][]} */
      const targets = [[443, httpsPort], ...(isHttpTaken ? [] : /** @type {[number, number][]} */ ([[80, port]]))];
      return { files: [], userFiles: [], packages: [], prepare: [], start: [], stop: [], ports: targets.map(([from]) => from), targets,
        warnings: isHttpTaken ? ["Another program uses port 80: type https:// in front of the address."] : [],
        changes: [`the Windows hosts file gets a line for ${name}`, `Windows passes ports ${targets.map(([from]) => from).join(" and ")} of this computer on to Noyau`],
        notes: ["Windows will ask once for an administrator's agreement."] };
    },

    async trust({ name, ca }, plan) {
      const code = await asAdministrator(enableScript({ name, ca, targets: plan.targets }));
      if (code) { const [reason, words] = EXIT_WORDS[code] || EXIT_DEFAULT; throw Object.assign(new Error(words), { code: reason }); }
      return { done: ["Windows"], failed: [] };
    },

    async distrust({ ca, targets = [] }) {
      const thumbprint = ca ? thumbprintOf(ca) : "";
      if (await asAdministrator(disableScript({ thumbprint, targets }))) throw Object.assign(new Error("Windows did not get your agreement: the easy address is still on."), { code: "trust_refused" });
      return !thumbprint || await isTrusted(thumbprint) ? ["Windows"] : [];
    },

    /** The first name nobody answers to, as Windows sees the network: from inside WSL it is out of sight. */
    async findName() {
      for (const name of EASY_NAMES) if (await ask(`try { [Net.Dns]::GetHostAddresses('${name}') | Out-Null; 'taken' } catch { 'free' }`) === "free") return name;
      throw new Error("Every easy name is already used on this network.");
    },

    // Asked from Windows, with its own certificate store: the browsers there will get the same answer.
    lookup: async () => ({ address: "127.0.0.1" }),
    async ask({ name }) {
      const { code, stdout } = await run(`${windows.system32}/curl.exe`, ["-s", "--ssl-no-revoke", "--noproxy", "*", "--max-time", "5", `https://${name}${PROBE_PATH}`]);
      if (code) return { error: CURL_ERRORS[code] || `curl ${code}` };
      try { return { instance: JSON.parse(stdout).instance }; } catch { return { error: "not_noyau" }; }
    },

    undo: async () => ({ files: [], left: [] }),
    missingDirs: async () => [],
    ownDirs: () => [],
    stop: [],
  };
}
