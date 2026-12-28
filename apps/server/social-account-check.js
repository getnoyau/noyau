// SPDX-License-Identifier: AGPL-3.0-only
// Which account a YouTube or Studio page is signed in with, against the run's: a browser with several Google accounts opens
// pages on its default one, which may be another brand's. Read on the page in front, in the account menu when the page alone
// does not say; anything short of evidence is "unknown", never "match".
import { labelsOf, readOwnAccount } from "./comments/account-readers.js";
import { isSameName } from "./comments/comment-rules.js";

// Google names the account on its avatar button: "Google Account: Jane (jane@example.com)". Never read in the page's text,
// where anybody can write an address.
const GOOGLE_ACCOUNT = /(?:google account|compte google|cuenta de google|google-konto)/i;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/u;
const ACCOUNT_MENU = /^(?:account menu|menu du compte|menú de la cuenta|kontomenü|account$|compte$|cuenta$|konto$|google account|compte google|cuenta de google|google-konto)/i;
const SETTLE_MS = 1_500;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const emailsOf = (page) => [...new Set((page.controls || []).map((control) => String(control.label || "")).filter((label) => GOOGLE_ACCOUNT.test(label))
  .map((label) => EMAIL.exec(label)?.[0]?.toLowerCase()).filter(Boolean))];
const handlesIn = (value) => [...String(value).matchAll(/(?:^|\s)@([\w.-]{3,30})(?![\w.@-])/g)].map((match) => match[1].toLowerCase());
const linesOf = (page) => [...String(page.text || "").split("\n"), ...labelsOf(page)].map((line) => line.trim()).filter(Boolean);

// What a page shows. before: the same page before its account menu opened, so that only what the menu added counts.
function seenOn(page, before) {
  const own = readOwnAccount("youtube", page);
  const added = before ? linesOf(page).filter((line) => !new Set(linesOf(before)).has(line)) : [];
  return {
    emails: emailsOf(page),
    handles: [...new Set([...(own.state === "signedIn" ? [own.handle.toLowerCase()] : []), ...added.flatMap(handlesIn)])],
    names: added,
    signedOut: own.state === "signedOut",
  };
}

// account = { email, handles, brand, isCreated } : isCreated once the channel exists, when another channel of the same
// Google account is the wrong one too. -> { state: "match" | "other" | "signedOut" | "unknown", seen }
export function judgeAccount(account, seen) {
  if (seen.signedOut) return { state: "signedOut", seen: "" };
  const wanted = String(account.email || "").toLowerCase();
  if (seen.emails.length === 1 && wanted && seen.emails[0] !== wanted) return { state: "other", seen: seen.emails[0] };
  const channel = seen.handles.find((handle) => account.handles.some((item) => isSameName("youtube", handle, item)));
  if (channel) return { state: "match", seen: `@${channel}` };
  if (account.isCreated && seen.handles.length) return { state: "other", seen: `@${seen.handles[0]}` };
  if (seen.emails.length === 1 && wanted) return { state: "match", seen: seen.emails[0] };
  if (seen.handles.length) return { state: "other", seen: `@${seen.handles[0]}` };
  const brand = String(account.brand || "").trim().toLowerCase();
  const named = brand && seen.names.find((line) => line.toLowerCase() === brand);
  return named ? { state: "match", seen: named } : { state: "unknown", seen: "" };
}

// browser = { read() -> page, click(control), escape() }
export async function checkRunAccount(account, browser, { settleMs = SETTLE_MS } = {}) {
  const page = await browser.read();
  const first = judgeAccount(account, seenOn(page));
  // An address alone says the Google account, not which of its channels is in front: the menu is asked for that.
  if (first.state !== "unknown" && !(account.isCreated && first.state === "match" && !first.seen.startsWith("@"))) return first;
  const menu = (page.controls || []).find((control) => control.selector && ACCOUNT_MENU.test(String(control.label || "").trim()));
  if (!menu) return first;
  await browser.click(menu);
  await pause(settleMs);
  const opened = await browser.read();
  const second = judgeAccount(account, seenOn(opened, page));
  await browser.escape();
  return second.state === "unknown" ? first : second;
}
