// SPDX-License-Identifier: AGPL-3.0-only
// The accounts Social follows in a project, as a change an agent may ask its owner for (change-requests.js). Social works the effect
// out and applies it; Noyau only takes a closed format from it, so that no text of the plugin or of the agent reaches the card.
import { PAID_SOCIAL_SERVICES, SOCIAL_NETWORKS, SOCIAL_ORIGINS, SOCIAL_SERVICES } from "../../packages/shared/social-accounts.js";
import { changeError as fail, isPlain, nothingToChange, onlyKnown, outdatedEffect } from "./change-input.js";

const PLUGIN_ID = "noyau-social";
const CHANGE_ID = "accounts";
const ACCOUNTS_MAX = 50;
// As asked, a profile link included; then as Social writes it, the only form a card shows.
const ASKED_HANDLE = /^[^\s\p{C}]{1,200}$/u;
const HANDLE = /^[\p{L}\p{M}\p{N}_.%/-]{1,120}$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isDay = (value) => DAY.test(value) && !Number.isNaN(Date.parse(value));
const isNetwork = (value) => typeof value === "string" && Object.hasOwn(SOCIAL_NETWORKS, value);
const isHandle = (value) => typeof value === "string" && HANDLE.test(value);
// null: no service does it.
const ADDED = {
  network: isNetwork, handle: isHandle, origin: (value) => SOCIAL_ORIGINS.includes(value),
  paidBy: (value) => value === null || PAID_SOCIAL_SERVICES.includes(value),
  // "unknown": a connected service did not answer.
  publishesBy: (value) => value === null || value === "unknown" || (typeof value === "string" && Object.hasOwn(SOCIAL_SERVICES, value)),
};
const REMOVED = {
  network: isNetwork, handle: isHandle, figuresSince: (value) => value === null || (typeof value === "string" && isDay(value)),
  typedDays: isCount, plannedPosts: isCount, comments: (value) => typeof value === "boolean",
};

const REFUSALS = {
  handle: () => fail("One of these handles is not valid on its network."),
  full: () => fail(`A project holds ${ACCOUNTS_MAX} accounts at most in Social.`, 409, "too-many-accounts"),
  present: () => nothingToChange("One of these accounts is already followed in this project. Ask only for what changes."),
  absent: () => nothingToChange("One of these accounts is not in this project's Social. Ask only for what changes."),
};
const refusalOf = (body, otherwise) => (Object.hasOwn(REFUSALS, String(body?.code)) ? REFUSALS[body.code]() : fail(otherwise, 502, "plugin-failed"));

function readAccounts(input, field) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw fail(`${field} is a list of accounts.`);
  if (input.length > ACCOUNTS_MAX) throw fail(`Name ${ACCOUNTS_MAX} accounts at most.`);
  return input.map((item) => {
    if (!isPlain(item)) throw fail("Each account is an object.");
    onlyKnown(item, ["network", "handle"], "An account");
    if (!isNetwork(item.network)) throw fail(`Unknown network. Known: ${Object.keys(SOCIAL_NETWORKS).join(", ")}.`);
    if (typeof item.handle !== "string" || !ASKED_HANDLE.test(item.handle)) throw fail("Give the handle of each account.");
    return { network: item.network, handle: item.handle };
  });
}

// Exactly these fields with these values, for the accounts asked and in their order.
function readEffect(body, asked) {
  const isExact = (item, fields) => isPlain(item) && Object.keys(item).length === Object.keys(fields).length && Object.entries(fields).every(([name, isValid]) => Object.hasOwn(item, name) && isValid(item[name]));
  const read = (list, fields, wanted) => {
    if (!Array.isArray(list) || list.length !== wanted.length || !list.every((item, index) => isExact(item, fields) && item.network === wanted[index].network)) throw fail("Social answered something Noyau cannot show. Update Social, then ask again.", 502, "invalid-plan");
    return list.map((item) => Object.fromEntries(Object.keys(fields).map((name) => [name, item[name]])));
  };
  return { add: read(body?.add, ADDED, asked.add), remove: read(body?.remove, REMOVED, asked.remove) };
}

export class SocialChange {
  // listAccounts(projectId, profileId) -> [{ network, handle }], what this person's Social follows in the project.
  constructor({ plugins, isAdmin, listAccounts }) {
    Object.assign(this, { plugins, isAdmin, listAccounts });
  }

  read(input) {
    if (!isPlain(input)) throw fail("Give the accounts to add or to remove.");
    onlyKnown(input, ["add", "remove"], "Social");
    const args = { add: readAccounts(input.add, "add"), remove: readAccounts(input.remove, "remove") };
    const all = [...args.add, ...args.remove];
    if (!all.length) throw fail("Give the accounts to add or to remove.");
    if (new Set(all.map(({ network, handle }) => `${network}:${handle.replace(/^@/, "").toLowerCase()}`)).size !== all.length) throw fail("Name each account once.");
    return args;
  }

  async describe(projectId, profileId) {
    const manifest = this.plugins.entry(PLUGIN_ID)?.manifest;
    const isAvailable = Boolean(manifest?.contributes.changes?.some(({ id }) => id === CHANGE_ID)) && this.plugins.state(PLUGIN_ID)?.source?.kind === "registry" && this.plugins.availableTo(PLUGIN_ID, { admin: this.isAdmin(profileId) });
    return { isAvailable, networks: Object.keys(SOCIAL_NETWORKS), accounts: (await this.listAccounts(projectId, profileId)).map(({ network, handle }) => ({ network, handle })) };
  }

  async plan(projectId, args, { profileId }) {
    const { isDone, body } = await this.call("plan", { project: projectId, ...args }, profileId);
    if (!isDone) throw refusalOf(body, "Social could not work out this change. Try again later.");
    return readEffect(body, args);
  }

  // Social compares with what the person read under its own lock. It applies the same or less, and answers "outdated" with the new effect otherwise.
  async apply(projectId, args, { profileId, shown, isExpected }) {
    if (!isExpected(shown)) throw outdatedEffect(shown);
    const { isDone, body } = await this.call("apply", { project: projectId, ...args, shown }, profileId);
    if (isDone) return;
    if (body?.code === "outdated") throw outdatedEffect(readEffect(body.effect, args));
    // With several accounts, one already done says nothing of the others.
    if (["present", "absent"].includes(body?.code) && args.add.length + args.remove.length > 1) throw fail("One of these accounts changed in Social meanwhile: nothing was applied. Ask again.", 409, "changed-meanwhile");
    throw refusalOf(body, "Social did not confirm this change. Look at its accounts before asking again.");
  }

  // Only the code of an answer is read: its text is the plugin's.
  async call(step, body, profileId) {
    try {
      const reply = await this.plugins.callChange(PLUGIN_ID, CHANGE_ID, step, body, { profileId, admin: this.isAdmin(profileId) });
      const isDone = reply?.status === undefined || (reply.status >= 200 && reply.status < 300);
      return { isDone, body: reply?.body };
    } catch (error) {
      if (error.code === "plugin-disabled") throw fail("Social is not installed, or not available to your owner.", 409, "not-available");
      if (["not-catalogue", "not-available"].includes(error.code)) throw error;
      return { isDone: false, body: null };
    }
  }
}
