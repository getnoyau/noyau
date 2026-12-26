// SPDX-License-Identifier: AGPL-3.0-only
// Reads which account the person's Chrome is signed in with on a site. It opens pages and, to see the accounts already signed in,
// the site's own account menu. It never types, never signs in, never picks an account.
import { SITE_SWITCHERS } from "../../../packages/shared/comment-networks.js";
import { ACCOUNT_READERS, isInSwitcher, readOwnAccount } from "./account-readers.js";
import { isSameName } from "./comment-rules.js";

const LOOKS = 5;
const LOOK_EVERY_MS = 1_500;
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

async function hasInSwitcher(network, browser, own, wanted, { looks = LOOKS, everyMs = LOOK_EVERY_MS } = {}) {
  const { switcher } = ACCOUNT_READERS[network];
  if (!switcher || !SITE_SWITCHERS.has(network)) return false;
  if (switcher.url) await browser.goto(switcher.url);
  let isOpened = !switcher.opens;
  for (let look = 0; look < looks; look += 1) {
    if (look) await pause(everyMs);
    const page = await browser.read();
    if (isOpened && isInSwitcher(network, page, wanted)) return true;
    if (isOpened) continue;
    const menu = page.controls.find((control) => switcher.opens(own)(String(control.label || "").trim()));
    if (menu) { await browser.click(menu); isOpened = true; }
  }
  return false;
}

// wanted: the project's account, or "" when none is chosen yet. -> { outcome, seen, inSwitcher }
export async function checkAccount({ network, wanted = "", browser, timing = {} }) {
  await browser.goto(ACCOUNT_READERS[network].url);
  const own = await readAccount(network, browser, timing);
  if (own.state !== "signedIn") return { outcome: own.state, seen: "", inSwitcher: false };
  if (!wanted || isSameName(network, own.handle, wanted)) return { outcome: "match", seen: own.handle, inSwitcher: false };
  return { outcome: "otherAccount", seen: own.handle, inSwitcher: await hasInSwitcher(network, browser, own.handle, wanted, timing) };
}
