// SPDX-License-Identifier: AGPL-3.0-only
// On which page an agent may have a vault value typed: the site written in the entry, and no other. The agent picks the entry
// and the page, and what a page says can mislead it, so the server compares the two itself.
import { DENIED_SITE, deniedSite } from "../screen-control/deny.js";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
// The network's own sign-in page, when it is on another domain of the same company.
const SIGN_IN_HOSTS = { "youtube.com": ["accounts.google.com"] };
const IP_ADDRESS = /^(?:\[.*\]|\d{1,3}(?:\.\d{1,3}){3})$/;
export const isPasswordName = (name) => /pass(?:word|phrase|code)?$|^pwd$|mot de passe/i.test(String(name || "").trim());
// Who the account belongs to: the only values an agent has typed in a text box. A key or a code there could be shown or posted.
const IDENTIFIER = /(?:^|[ _.:/-])(?:e-?mail|user ?name|user|login|handle|phone|mobile|identifiant|téléphone)(?:$|[ _.:/-])/i;
const SECRET_WORD = /pass|pwd|pin|key|secret|token|code|otp|recovery|backup|card|cvc|cvv|seed|private/i;
export const isIdentifierName = (name) => IDENTIFIER.test(String(name || "").trim()) && !SECRET_WORD.test(String(name));
export const isTotpName = (name) => /totp|otpauth/i.test(String(name || ""));
export const TOTP_REFUSED = "The two-step secret of an entry is never typed by an agent: hand the code over to the owner with ask.";
export const NO_FIELD = "Name the field to fill: --selector <css>, or the label that read shows.";
export const KEY_AGENT_REPLACES = "This entry already has a password: the agent of a key never replaces one.";
export const REPLACE_LOCKED = "This entry already has a password, and its site is not known while the vault is locked: nothing was generated. For a new account use another entry name, or ask the owner to unlock the vault.";
export const NOT_IN_FRAME = "This field belongs to another page shown inside this one: nothing was typed. Open that site's own page, or hand over with ask.";
export const ADDRESS_LOST = "The address of this page could not be read just before typing, so nothing was typed. Read the page again, or hand over with ask.";

const parse = (address) => { try { return new URL(address); } catch { return null; } };
const plainHost = (host) => host.toLowerCase().replace(/\.$/, "");

// People write "instagram.com" as well as a full address; "www." is the same site as the domain.
export function siteOfEntry(address) {
  const text = String(address || "").trim();
  const url = parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  if (!text || !url || !["http:", "https:"].includes(url.protocol)) return null;
  const host = plainHost(url.hostname);
  // "com" alone would match every site.
  if (!host.includes(".") && !LOOPBACK.has(host)) return null;
  return IP_ADDRESS.test(host) ? host : host.replace(/^www\./, "");
}

const isOn = (host, site) => host === site || (!IP_ADDRESS.test(site) && host.endsWith(`.${site}`));

// The host when the page may get a value of this entry, else null.
export function matchingHost(entryAddress, pageAddress) {
  const site = siteOfEntry(entryAddress);
  const page = parse(String(pageAddress || ""));
  if (!site || !page) return null;
  const host = plainHost(page.hostname);
  if (page.protocol !== "https:" && !(page.protocol === "http:" && LOOPBACK.has(host))) return null;
  return [site, ...(SIGN_IN_HOSTS[site] || [])].some((allowed) => isOn(host, allowed)) ? host : null;
}

// Why nothing of this entry is typed on this page, or null. entry: { service, url }; isAsked: Noyau asked the owner for the missing address (address-notice.js).
export function siteRefusal(entry, pageAddress, { isAsked = false } = {}) {
  if (deniedSite(pageAddress)) return DENIED_SITE;
  const site = siteOfEntry(entry.url);
  if (!site) {
    const missing = `"${entry.service}" has no website address in the vault, so Noyau types nothing of it.`;
    // The page's own address is not suggested: it may be the look-alike this check is for.
    return isAsked ? `${missing} Noyau has asked the owner for it, once: do not ask again, say it in your reply and go on with the rest.`
      : `${missing} Ask the owner once, in these words: "Open the project's Vault, edit ${entry.service}, and put the address of its sign-in page in URL." Then go on with the rest.`;
  }
  return matchingHost(entry.url, pageAddress) ? null : `"${entry.service}" is only typed on ${site}, over https, and this page is somewhere else: nothing was typed. Open the site's own page, or hand over with ask. Only the owner can change the address of an entry.`;
}
