// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What must not leave in a system file. A likely secret stops the export; an email address is shown; a home path is
// rewritten to "~" (it names a person, and means nothing on another machine) and shown too.

const SECRETS = [
  /\bsk[-_](?:ant-|proj-|live_|test_)?[A-Za-z0-9_-]{16,}/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+(?=[A-Za-z0-9._~+/-]*\d)[A-Za-z0-9._~+/-]{20,}/i,
  /\bhttps?:\/\/[^/\s:@"'<>]+:[^/\s@"'<>$]{6,}@/i,
  /\bhttps?:\/\/(?:hooks\.slack\.com\/services|(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks)\/\S+/i,
  /\/api\/webhooks\/[A-Za-z0-9_-]{20,}/,
  // NAME_TOKEN=value or password: value, with a value that is not a placeholder or a variable.
  /\b[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*["']?(?![$<{*%[])(?=[^\s"'`]*\d)(?=[^\s"'`]*[A-Za-z])[^\s"'`]{8,}/i,
  // A long random word: capitals, small letters and digits together.
  /\b(?=[A-Za-z0-9_+=-]*[A-Z])(?=[A-Za-z0-9_+=-]*[a-z])(?=[A-Za-z0-9_+=-]*\d)[A-Za-z0-9_+=-]{32,}/,
];
const EMAIL = /\b[A-Za-z0-9._%+-]+@(?!(?:example|noyau)\.(?:com|org|invalid)\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/;
const HOME = /(?:\/(?:Users|home)\/[^/\s"'`:]+|\b[A-Za-z]:\\Users\\[^\\\s"'`]+|\/root\b)/g;

const masked = (found) => `${found.slice(0, 4)}…`;

/**
 * @param {string} value @param {string[]} [known] secrets this Noyau holds (webhook addresses and secrets)
 * @returns {{ text: string, findings: { kind: "secret" | "email" | "homePath", excerpt: string }[] }}
 */
export function scanText(value, known = []) {
  /** @type {{ kind: "secret" | "email" | "homePath", excerpt: string }[]} */
  const findings = [];
  const held = known.find((secret) => secret.length >= 8 && value.includes(secret));
  const match = held || SECRETS.map((pattern) => pattern.exec(value)?.[0]).find(Boolean);
  if (match) findings.push({ kind: "secret", excerpt: masked(match) });
  const email = EMAIL.exec(value)?.[0];
  if (email) findings.push({ kind: "email", excerpt: email });
  const home = value.match(HOME)?.[0];
  if (home) findings.push({ kind: "homePath", excerpt: home });
  return { text: value.replace(HOME, "~"), findings };
}

/** A skill's attached file: text is cleaned like the rest; anything else is only looked through. */
export function scanFile(base64, known = []) {
  const bytes = Buffer.from(base64, "base64");
  const isText = !bytes.includes(0) && Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes);
  const scanned = scanText(bytes.toString(isText ? "utf8" : "latin1"), known);
  return { base64: isText ? Buffer.from(scanned.text, "utf8").toString("base64") : base64, findings: isText ? scanned.findings : scanned.findings.filter((item) => item.kind === "secret") };
}
