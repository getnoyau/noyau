// SPDX-License-Identifier: AGPL-3.0-only
// The founder's rule: computer control is the main way in every feature, Chrome is secondary. A new text or agent instruction
// that brings up Chrome or its extension must name this computer first, or be listed here as a place where only Chrome works.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { NO_BROWSER, SCREEN_BROWSER_RULES } from "./playbook-browser.js";
import { CHROME_RULES } from "./playbooks.js";
import { missingPiece } from "./screen-control/missing-piece.js";

const CHROME = /(?:your|my|ton|mon|votre|deinem?|meinem?|tu|mi) Chrome\b|Chrome[- ](?:extension|for agents)|(?:connect|install)\w* (?:\w+ )?Chrome\b|Noyau (?:for|pour|für|para) Chrome/i;
const COMPUTER = /this computer|computer control|cet ordinateur|cet appareil|contrôle de l'ordinateur|diese[mn]? Computer|Computersteuerung|este ordenador|control del ordenador/i;
// About the Chrome extension itself: its settings and the tab it lends.
const CHROME_ONLY_PREFIXES = ["chromeExtension.", "chromeAgents."];
const CHROME_ONLY_KEYS = new Set([
  "settings.chromeExtension", "signIn.keepChrome", "admin.ownIsolationLostList", "api.anotherAgentUsingChrome",
  "missionBrowser.lentTab", "missionBrowser.continueInChrome", "missionBrowser.openingInChrome", "missionBrowser.handedBackHint",
  "missionBrowser.chromeEndedTitle", "missionBrowser.lentConnecting", "missionBrowser.lentSilent", "missionBrowser.showInChrome", "missionBrowser.lentUnavailable",
  "playbooks.siteNeedsOk", "playbooks.chromeReady", "playbooks.chromeSilent", "playbooks.chromeNeverSeen", "playbooks.chromeMissing", "playbooks.useMyChrome", "playbooks.seeInChrome",
  // The small second way next to "Set up computer control", and what says it will be used.
  "accessCreate.useExtension", "accessCreate.usesExtension", "comments.actionChrome",
  // Comments on the computer drive the person's own Chrome, where the account is signed in: these say where the page opens.
  "comments.wayPreparedHelp", "comments.checkReading", "comments.checkStaysOpen", "comments.checkSignedOutHelp", "comments.checkUnreadableHelp",
]);
const isComputerFirst = (text) => { const chrome = text.search(CHROME); const computer = text.search(COMPUTER); return chrome < 0 || (computer >= 0 && computer < chrome); };

test("no interface text asks for Chrome or its extension ahead of this computer", () => {
  for (const language of ["en", "fr", "de", "es"]) {
    const texts = JSON.parse(fs.readFileSync(new URL(`../web/src/locales/${language}.json`, import.meta.url), "utf8"));
    const offending = Object.entries(texts).filter(([key, text]) => !CHROME_ONLY_KEYS.has(key) && !CHROME_ONLY_PREFIXES.some((prefix) => key.startsWith(prefix)) && !isComputerFirst(text));
    assert.deepEqual(offending, [], `${language}: name computer control first, or list the key with the others where only Chrome works`);
  }
});

test("what agents and pages are told names this computer before Chrome", () => {
  const missing = missingPiece({ availability: { available: true, masterEnabled: false }, isOwner: true, isAllowed: true });
  for (const text of [NO_BROWSER, SCREEN_BROWSER_RULES.replace("No browser extension is used or needed.", ""), missing.message]) assert.ok(isComputerFirst(text), text);
  const lastResort = CHROME_RULES.slice(CHROME_RULES.indexOf("If it answers that no Chrome is connected"));
  assert.ok(lastResort.indexOf("Computer control") < lastResort.indexOf("Chrome for agents"), "the set-up of computer control is offered first");
});
