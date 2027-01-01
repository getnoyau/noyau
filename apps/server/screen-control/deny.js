// SPDX-License-Identifier: AGPL-3.0-only
// Windows and sites an agent never acts on, even when screen control is on: Noyau itself, terminals (they may run
// agents), password managers and banks. A person does those; the agent asks (`ask`) instead.
const TERMINALS = /(?:^|[._-])terminal(?:-server)?$|xterm|rxvt|konsole|alacritty|kitty|tilix|xfce4-terminal|terminator|terminology|wezterm|ghostty|ptyxis|^kgx$|org\.gnome\.console|blackbox|guake|yakuake|^tilda$|^foot(?:client)?$|^st(?:-256color)?$|cool-retro-term|lxterminal|^co\.zeit\.hyper$|^hyper$|^(?:org\.)?tabby$|x-terminal-emulator|iterm|windowsterminal|^(?:dev\.)?warp(?:$|[._-]|terminal)|^cmd$|powershell|^pwsh$/i;
const PASSWORD_MANAGERS = /1password|bitwarden|keepass|lastpass|dashlane|enpass|proton ?pass|seahorse|passwords and keys|gnome-keyring|keychain access/i;
// Apple's own password managers, by bundle id: their names are translated ("Mots de passe", "Trousseaux d'accès").
const APPLE_PASSWORD_APPS = /^com\.apple\.(?:passwords|keychainaccess)(?:$|\.)/i;
// macOS launchers, by bundle id: they run apps, commands and actions no window rule sees. The Dock and Launchpad too.
const LAUNCHERS = /^(?:com\.apple\.(?:spotlight|apps\.launcher|launchpad\.launcher|dock)|com\.runningwithcrayons\.alfred|com\.raycast\.macos)$/i;
// Apple's tools that run commands, by bundle id: as terminals, but also when the agent opened one itself.
const APPLE_SCRIPT_APPS = /^com\.apple\.(?:scripteditor2|automator|shortcuts)$/i;
const BANKS = /\b(?:bank|banque|banking|paypal|revolut|n26|boursorama|chase|wells fargo|bnp paribas|cr[ée]dit agricole|soci[ée]t[ée] g[ée]n[ée]rale|hsbc|barclays|santander|capital one|credit mutuel|cr[ée]dit mutuel|la banque postale|stripe dashboard)\b/i;
// Noyau never sets document.title: its window is exactly "Noyau" (plus the browser's suffix); any other page that names it is not Noyau.
const NOYAU_TITLE = /^noyau$/i;
const BROWSER_SUFFIX = /\s+[-\u2013\u2014]\s+(?:google chrome|chromium|mozilla firefox|firefox|microsoft edge|brave|opera|vivaldi|safari)\s*$/i;
const HOSTS = /(?:^|\.)(?:paypal\.com|revolut\.com|n26\.com|boursorama\.com|chase\.com|wellsfargo\.com|bnpparibas\.[a-z.]+|hsbc\.[a-z.]+|barclays\.[a-z.]+|santander\.[a-z.]+|capitalone\.com|creditmutuel\.fr|labanquepostale\.fr|1password\.com|bitwarden\.com|lastpass\.com|dashlane\.com|proton\.me|getnoyau\.com)$|bank|banque/i;

export const DENIED_WINDOW = "The window in front, or the one under this point, is off limits for agents (Noyau itself, a terminal, a password manager or a bank). Nothing was done: bring your own page back with open <its address>, or another window with noyau-screen windows then focus <id>; for something only they can do, run ask \"<what to do>\" and let the founder do it.";
export const LAUNCHER_WINDOW = "Spotlight, Alfred, Raycast, the Dock and the list of applications are off limits for agents. Nothing was done: to reach an open window use noyau-screen windows, then focus <id> (it also closes a launcher left open); to show a web page use open <url>. For an application that is not open, run ask \"<which one to open>\".";
export const DENIED_APP = "This application is off limits for agents (Noyau itself, a terminal or a tool that runs commands, a password manager, a bank or a launcher). Nothing was opened: run ask \"<what to do>\" and let the founder do it.";
export const DENIED_SITE = "This site is off limits for agents (a bank, a password manager or Noyau itself). Run ask \"<what to do>\" and let the founder do it.";

// The window in which the desktop asks for the password of its store of saved passwords, known by its program: titles are translated.
const PASSWORD_PROMPTS = /^(?:gcr-prompter|(?:org\.kde\.)?(?:kwalletd\d*|ksecretd))$/i;
export const isPasswordPrompt = (window) => [window?.app, window?.appId].some((name) => PASSWORD_PROMPTS.test(String(name || "")));
export const PASSWORD_ASKED = "This computer itself asks for a password (most often to unlock the saved passwords, which Chrome waits for). Only the person may answer: nothing was done, and never click or type there. Run ask \"Answer the password window of the computer\" once, unless they were already asked.";

// window: { app, appId?, title }. ownTerminal: the agent itself opened this window in this session. -> a short reason or null.
export function deniedWindow(window, { ownTerminal = false } = {}) {
  if (!window) return null;
  const apps = [window.app, window.appId].map((name) => String(name || ""));
  const title = String(window.title || "");
  if (apps.some((name) => LAUNCHERS.test(name))) return "launcher";
  if (apps.some((name) => APPLE_SCRIPT_APPS.test(name))) return "terminal";
  if (!ownTerminal && apps.some((name) => TERMINALS.test(name))) return "terminal";
  if (apps.some((name) => APPLE_PASSWORD_APPS.test(name)) || [...apps, title].some((name) => PASSWORD_MANAGERS.test(name))) return "password manager";
  if (NOYAU_TITLE.test(title.replace(BROWSER_SUFFIX, "").trim())) return "Noyau";
  if (BANKS.test(title)) return "bank";
  return null;
}

export function deniedSite(address) {
  let host = "";
  try { host = new URL(address).hostname.toLowerCase(); } catch { return null; }
  return HOSTS.test(host) ? host : null;
}
