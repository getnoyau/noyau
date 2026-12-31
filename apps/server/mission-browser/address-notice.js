// SPDX-License-Identifier: AGPL-3.0-only
// Asks the owner, once for each vault entry, for the address of its sign-in page. The notification opens that entry.
const KEY = "vaultAddressAsked";
const isKept = (askedAtMs, nowMs) => nowMs - askedAtMs < 365 * 24 * 60 * 60_000;

/** askForAddress(agent, { id, service }): true once the owner was asked, now or before. */
export function createAddressNotice({ settings, notify, now = Date.now }) {
  // One at a time: two agents refused together must not ask twice.
  let last = Promise.resolve();
  const ask = async ({ profileId, projectId }, { id, service }) => {
    if (!projectId || !id) return false;
    const asked = settings.get(KEY) || {};
    if (asked[id]) return true;
    await notify(profileId, {
      kind: "agent", title: "A vault entry needs its website address",
      body: `An agent needs "${service}", but the entry has no address, so Noyau typed nothing. Unlock the vault and put the address of its own sign-in page in URL.`,
      tag: `vault-address-${id}`, url: `/?view=projects&project=${encodeURIComponent(projectId)}&tab=vault&entry=${encodeURIComponent(id)}`,
    });
    const nowMs = now();
    await settings.set(KEY, { ...Object.fromEntries(Object.entries(asked).filter(([, atMs]) => isKept(atMs, nowMs))), [id]: nowMs });
    return true;
  };
  return (agent, entry) => {
    const answer = last.then(() => ask(agent, entry));
    last = answer.catch(() => {});
    return answer;
  };
}
