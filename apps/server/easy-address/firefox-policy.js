// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Firefox on Linux only trusts what its policies or its profile say. Policies of a managed computer are never replaced.
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const refused = (reason) => Object.assign(new Error(reason), { code: "firefox_managed" });

function parse(text) {
  let policy;
  try { policy = JSON.parse(text); } catch { throw refused("The Firefox policy file of this computer cannot be read."); }
  const certificates = policy?.policies?.Certificates;
  const isUsable = isObject(policy) && isObject(policy.policies)
    && (certificates === undefined || (isObject(certificates) && (certificates.Install === undefined || Array.isArray(certificates.Install))));
  if (!isUsable) throw refused("The Firefox policy file of this computer has another form than expected.");
  return policy;
}

const print = (policy) => `${JSON.stringify(policy, null, 2)}\n`;

/** @param {string | null} text the current policy file */
export function withAuthority(text, caPath) {
  const policy = text === null ? { policies: {} } : parse(text);
  const certificates = policy.policies.Certificates || {};
  const install = certificates.Install || [];
  if (install.includes(caPath)) return /** @type {string} */ (text);
  policy.policies.Certificates = { ...certificates, Install: [...install, caPath] };
  return print(policy);
}

/** Nothing left in it but the shell `withAuthority` makes. */
export const isEmptyPolicy = (text) => text === print({ policies: {} });

/** Takes only our entry out of the file. */
export function withoutAuthority(text, caPath) {
  const policy = parse(text);
  const certificates = policy.policies.Certificates;
  if (!certificates?.Install?.includes(caPath)) return text;
  certificates.Install = certificates.Install.filter((item) => item !== caPath);
  if (!certificates.Install.length) delete certificates.Install;
  if (!Object.keys(certificates).length) delete policy.policies.Certificates;
  return print(policy);
}
