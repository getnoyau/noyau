// SPDX-License-Identifier: AGPL-3.0-only
// Reads which account the person's Chrome is signed in with on a site, and for a claimed comment chooses the project's one among those
// already signed in, in the site's own account menu. It never types and never signs in.
import { AUTO_SWITCHERS, SITE_SWITCHERS } from "../../../packages/shared/comment-networks.js";
import { ACCOUNT_READERS, isInSwitcher, labelsOf, readOwnAccount, switcherControl } from "./account-readers.js";
import { isSameName } from "./comment-rules.js";

const LOOKS = 5;
const LOOK_EVERY_MS = 1_500;
const SWITCH_SETTLE_MS = 3_000;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// A page still loading reads as unclear: looked at again a few times before saying so.
export async function readAccount(network, browser, { looks = LOOKS, everyMs = LOOK_EVERY_MS } = {}) {
  let found = { state: "unreadable" };
  for (let look = 0; look < looks; look += 1) {
    if (look) await pause(everyMs);
    const page = await browser.read();
    if (page.captcha) return { state: "unreadable" };
    found = readOwnAccount(network, page);
    if (found.state !== "unreadable") return found;
  }
  return found;
}

// Opens the site's account menu and gives what find(page, before) sees there, or null. before: the labels shown before it opened.
async function lookInSwitcher(network, browser, own, find, { looks = LOOKS, everyMs = LOOK_EVERY_MS } = {}) {
  const { switcher } = ACCOUNT_READERS[network];
  if (!switcher || !SITE_SWITCHERS.has(network)) return null;
  if (switcher.url) await browser.goto(switcher.url);
  let isOpened = !switcher.opens;
  let before = null;
  for (let look = 0; look < looks; look += 1) {
    if (look) await pause(everyMs);
    const page = await browser.read();
    if (page.captcha) return null;
    const found = isOpened ? find(page, before) : null;
    if (found) return found;
    if (isOpened) continue;
    const menu = page.controls.find((control) => switcher.opens(own)(String(control.label || "").trim()));
    if (menu) { before = labelsOf(page); await browser.click(menu); isOpened = true; }
  }
  return null;
}
const hasInSwitcher = async (network, browser, own, wanted, timing) => Boolean(await lookInSwitcher(network, browser, own, (page, before) => isInSwitcher(network, page, wanted, before), timing));

// wanted: the project's account, or "" when none is chosen yet. -> { outcome, seen, inSwitcher }
export async function checkAccount({ network, wanted = "", browser, timing = {} }) {
  await browser.goto(ACCOUNT_READERS[network].url);
  const own = await readAccount(network, browser, timing);
  if (own.state !== "signedIn") return { outcome: own.state, seen: "", inSwitcher: false };
  if (!wanted || isSameName(network, own.handle, wanted)) return { outcome: "match", seen: own.handle, inSwitcher: false };
  return { outcome: "otherAccount", seen: own.handle, inSwitcher: await hasInSwitcher(network, browser, own.handle, wanted, timing) };
}

// The project's account in front, chosen among those already signed in. earlier: the account to give back, "" when nothing changed.
// Whatever was clicked, only a new reading says which account is there. canSwitch false: the person has not allowed it, so it is only read.
export async function useAccount({ network, wanted, browser, canSwitch = true, remember = async () => {}, from = "", timing = {} }) {
  await browser.goto(ACCOUNT_READERS[network].url);
  const own = await readAccount(network, browser, timing);
  if (own.state !== "signedIn") return { outcome: own.state, seen: "", inSwitcher: false, earlier: "" };
  if (isSameName(network, own.handle, wanted)) return { outcome: "match", seen: own.handle, inSwitcher: false, earlier: "" };
  // Giving an account back: the person chose another one meanwhile, so theirs stays.
  if (from && !isSameName(network, own.handle, from)) return { outcome: "match", seen: own.handle, inSwitcher: false, earlier: "" };
  const other = { outcome: "otherAccount", seen: own.handle, inSwitcher: false, earlier: "" };
  if (!canSwitch || !AUTO_SWITCHERS.has(network)) return other;
  const choice = await lookInSwitcher(network, browser, own.handle, (page, before) => switcherControl(network, page, wanted, before), timing);
  if (!choice) return other;
  await remember(own.handle);
  await browser.click(choice);
  await pause(timing.settleMs ?? SWITCH_SETTLE_MS);
  await browser.goto(ACCOUNT_READERS[network].url);
  const now = await readAccount(network, browser, timing);
  if (now.state !== "signedIn") return { outcome: now.state, seen: "", inSwitcher: true, earlier: own.handle };
  if (isSameName(network, now.handle, wanted)) return { outcome: "match", seen: now.handle, inSwitcher: true, earlier: own.handle };
  return { outcome: "otherAccount", seen: now.handle, inSwitcher: true, earlier: isSameName(network, now.handle, own.handle) ? "" : own.handle };
}
