// SPDX-License-Identifier: AGPL-3.0-only
// Which browser a playbook run uses, and what its agents are told about it. One rule for the start screen and for Launch:
// full computer control first, a paired Chrome else, the isolated browser only when the person picked it.
import { SCREEN_RULES } from "./screen-control/rules.js";

export const BROWSER_CHOICES = ["auto", "chrome", "chromium"];

// -> "screen" | "chrome" | "isolated" | null (nothing can open a page).
export function browserUse({ choice, screenReady, chromePaired }) {
  if (choice === "chromium") return "isolated";
  if (choice === "chrome" && chromePaired) return "chrome";
  if (screenReady) return "screen";
  return chromePaired ? "chrome" : null;
}

export const needsBrowser = (book) => (book.prerequisites || []).some((item) => item.detect?.chrome);

export const NO_BROWSER = "Turn on Computer control (Settings > Computer control), connect your Chrome (Settings > Chrome for agents), or choose the isolated browser.";

export const SCREEN_BROWSER_RULES = [
  "Browser: you drive this computer's real screen, in the person's default browser (Chrome, Firefox, Safari or any other). No browser extension is used or needed.",
  "noyau-browser is your browser command and acts on that screen: start with noyau-browser open <url>, then read, click, type, select, wait-text, fill-secret, confirm and ask. Name a control by its visible text or by the @x,y that read shows, or click x y from a screenshot.",
  "After each step read the page or take a screenshot and check the result before the next one.",
  "To choose a file: click the page's own upload control, then in the system file picker use noyau-screen (status says which keys), type the file's full path and press Enter; take a screenshot, and if the picker is still open with the file selected, press its Select or Open button. noyau-browser upload does not work here.",
  "Signing in to an existing account: fill the identifier and the password yourself with noyau-browser fill-secret from the vault, run noyau-browser confirm sign-in \"<which account>\" and click Sign in once it is approved.",
  "Only one agent uses the screen at a time. If it answers that another agent has it, write in the step note that you are waiting for the screen, wait a minute and try again.",
  "Never use another browser tool (Claude in Chrome, a Chrome MCP) and never switch browser or profile on your own. If noyau-screen status says off, stop and tell the person to turn on Computer control.",
  SCREEN_RULES,
].join(" ");
