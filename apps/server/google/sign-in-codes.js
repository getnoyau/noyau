// SPDX-License-Identifier: AGPL-3.0-only
// The code a site e-mails during a sign-in that an agent has just started, in the mailbox the owner chose for that project. Only
// this file reads it: the code goes from the message to the page, never to the agent.
import { siteOfEntry } from "../mission-browser/fill-site.js";
import { gmailMessage, gmailMessageIds } from "./google-api.js";

export const SIGN_IN_WINDOW_MS = 15 * 60_000;
// The sender's clock and this computer's are not the same.
const CLOCK_SKEW_MS = 5_000;
const MAX_MESSAGES = 10;
// Sites that write from another domain of their own.
const SENDER_DOMAINS = { "facebook.com": ["facebookmail.com"], "instagram.com": ["facebookmail.com"], "x.com": ["twitter.com"], "reddit.com": ["redditmail.com"], "youtube.com": ["accounts.google.com"], "accounts.google.com": ["google.com"] };
const CODE_WORD = /\bcod(?:e|es|igo|ice)\b|\bcódigo\b|\bpin\b|\botp\b|passcode|one[- ]time|\w*code\b/i;
const RESET = /reset|recover|forgot|change your password|r[ée]initialis|oubli|restablec|recuper|zur[üu]cksetz|vergessen/i;
const SECURITY = /(?:verification|security|confirmation|login|log-in|sign-?in|access|one[- ]time|2fa|authentication)[\s-]+(?:code|pin|link|alert|attempt)|\b(?:otp|passcode|one-time password)\b|\bcode is\b|your .{0,40}\bcode\b|new (?:sign-?in|login)|suspicious (?:sign-?in|login)|(?:reset|recover|change|forgot)\w*.{0,30}password|password.{0,30}(?:reset|chang)|code (?:de |d['’])?(?:v[ée]rification|s[ée]curit[ée]|connexion|confirmation|acc[èe]s)|nouvelle connexion|mot de passe|c[óo]digo de|contrase[ñn]a|inicio de sesi[óo]n|(?:best[äa]tigungs|sicherheits|anmelde|verifizierungs)-?code|passwor[dt].{0,30}zur[üu]ck|neue anmeldung/i;

export const NO_MAILBOX = "No mailbox is chosen for this project's sign-in codes (Settings > Connections > Google). Put the code in the one request you make to the owner.";
export const NO_CODE_YET = "No code has arrived for this sign-in yet. Wait 20 seconds and run fill-code again; after three tries, put it in your one request to the owner.";
export const UNSURE_CODE = "Several codes, or none that can be told apart, arrived for this sign-in: nothing was typed. Put it in your one request to the owner.";
export const SECURITY_MAIL = "This message is about signing in (a code, a link, a password or an alert). While Full autonomy is on, agents do not read those: use noyau-browser fill-code for the code of a sign-in you started.";

/** A code, a sign-in link, a password reset or a sign-in alert. */
export const isSecurityMail = (...texts) => SECURITY.test(texts.join("\n").replace(/\s+/g, " "));

const domainsOf = (site) => [site, ...(SENDER_DOMAINS[site] || [])];
const isOf = (domain, allowed) => allowed.some((item) => domain === item || domain.endsWith(`.${item}`));

// One plain address, whatever name is shown before it.
function addressOf(header) {
  const text = String(header || "").trim();
  const address = (/<([^<>]*)>$/.exec(text)?.[1] ?? text).trim().toLowerCase();
  return /^[^\s@<>,;"]+@[a-z0-9.-]+\.[a-z0-9-]+$/.test(address) ? address : "";
}
const addressesIn = (header) => (String(header || "").toLowerCase().match(/[^\s@<>,;"]+@[a-z0-9.-]+/g) || []);

// Google writes its own verdict above anything the message came with: only the first one counts.
function provenDomain(headers) {
  const verdict = headers.find(({ name }) => name.toLowerCase() === "authentication-results")?.value || "";
  if (!/^\s*mx\.google\.com\s*;/i.test(verdict)) return "";
  return (/\bdmarc=pass\b[^;]*?\bheader\.from=([a-z0-9.-]+)/i.exec(verdict)?.[1] || "").toLowerCase();
}

/** The only code of a message, or null: never a guess. */
export function codeIn(subject, body) {
  const text = `${subject}\n${body}`.replace(/https?:\/\/\S+/gi, " ");
  if (!CODE_WORD.test(text)) return null;
  const found = [...text.matchAll(/(?<![\w.,#/+$€£-]|\d[ -])(?:[A-Z]{1,2}-)?(\d{3}[ -]\d{3}|\d{4,8})(?![\w%/$€£]|[.,: -]\d)/g)].map(([, digits]) => digits.replace(/\D/g, "")).filter((digits) => !/^(?:19|20)\d\d$/.test(digits));
  const codes = [...new Set(found)];
  const six = codes.filter((code) => code.length === 6);
  const [code, ...others] = six.length ? six : codes;
  return code && !others.length ? code : null;
}

export class SignInCodes {
  // caller(profileId) -> Google's API as that member; mailboxOf(profileId, projectId) -> its address when its owner chose it.
  constructor({ caller, mailboxOf, now = Date.now }) {
    Object.assign(this, { caller, mailboxOf, now });
  }

  // entry: { url, addresses }, sinceMs: when this sign-in started.
  async find({ profileId, projectId, entry, sinceMs }) {
    if (!this.mailboxOf(profileId, projectId)) throw refuse(NO_MAILBOX, 409);
    const site = siteOfEntry(entry.url);
    const allowed = domainsOf(site);
    const fromMs = sinceMs - CLOCK_SKEW_MS;
    const call = this.caller(profileId);
    const ids = await gmailMessageIds(call, `after:${Math.floor(fromMs / 1000)} from:(${allowed.join(" OR ")})`, MAX_MESSAGES);
    const messages = (await Promise.all(ids.map((id) => gmailMessage(call, id)))).filter(({ headers, atMs, from, to }) => {
      const sender = addressOf(from).split("@")[1] || "";
      return atMs >= fromMs && atMs <= this.now() + CLOCK_SKEW_MS && isOf(sender, allowed) && isOf(provenDomain(headers), allowed)
        && addressesIn(to).some((address) => entry.addresses.includes(address));
    }).filter(({ subject, body }) => !RESET.test(subject) && CODE_WORD.test(`${subject}\n${body}`));
    if (!messages.length) throw refuse(NO_CODE_YET, 404);
    const codes = new Set(messages.map(({ subject, body }) => codeIn(subject, body)));
    const [code] = codes;
    if (codes.size !== 1 || !code) throw refuse(UNSURE_CODE, 409);
    return code;
  }
}

const refuse = (message, statusCode) => Object.assign(new Error(message), { statusCode });
