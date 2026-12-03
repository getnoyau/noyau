// SPDX-License-Identifier: AGPL-3.0-only
// How a member's sandboxed agents reach the engines (SEC-05), chosen by an admin for the instance and per member:
// subscription = the owner's subscription files, read-only in the sandbox (readable by the member, against Anthropic's terms);
// apiKey = Claude through the loopback broker with the instance's Console API key, nothing of the owner's mounted;
// own = nothing shared, the member signs in with their own accounts.
export const MEMBER_ACCESS_MODES = ["subscription", "apiKey", "own"];
const valid = (mode) => MEMBER_ACCESS_MODES.includes(mode);

export function instanceAccess(store) {
  const mode = store.get("memberAccess");
  if (valid(mode)) return mode;
  return store.get("shareSubscriptions") === false ? "own" : "subscription";
}

export function accessOverrides(store) {
  const value = store.get("memberAccessOverrides");
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, mode]) => valid(mode))) : {};
}

export const memberAccess = (store, profileId) => accessOverrides(store)[profileId] || instanceAccess(store);

/** True while at least one member may still read the owner's subscription files (keeps the credential mirror updating). */
export const subscriptionShared = (store) => instanceAccess(store) === "subscription" || Object.values(accessOverrides(store)).includes("subscription");

/**
 * Sharing used to be on by default. An install whose members already rely on it keeps it, pinned; any other install
 * starts with each member on their own accounts, so sharing the owner's subscription is always a deliberate choice.
 * Returns the mode written, or null when the choice was already made.
 */
export async function migrateMemberAccess(store, { hasMembers }) {
  if (valid(store.get("memberAccess"))) return null;
  const mode = store.get("shareSubscriptions") === false ? "own" : (hasMembers() ? "subscription" : "own");
  await store.set("memberAccess", mode);
  await store.set("shareSubscriptions", mode === "subscription");
  return mode;
}

/** Applies an admin change; throws a 400-coded error on an invalid value. */
export async function setMemberAccess(store, { mode, profileId = undefined, apiKeyConfigured = () => false }) {
  if (mode !== null && !valid(mode)) throw Object.assign(new Error("Mode d'accès inconnu."), { statusCode: 400 });
  if (mode === "apiKey" && !apiKeyConfigured()) throw Object.assign(new Error("Enregistre d'abord la clé API Console de l'instance."), { statusCode: 400 });
  if (profileId === undefined) {
    if (mode === null) throw Object.assign(new Error("Mode d'accès inconnu."), { statusCode: 400 });
    await store.set("memberAccess", mode);
    await store.set("shareSubscriptions", mode === "subscription");
    return;
  }
  const overrides = accessOverrides(store);
  if (mode === null) delete overrides[profileId]; else overrides[profileId] = mode;
  await store.set("memberAccessOverrides", overrides);
}
