// SPDX-License-Identifier: AGPL-3.0-only
// "Useful comments" as a setting an agent may ask its owner to change (../change-requests.js). The effect is worked out on a
// copy with the rules of the settings window; nothing here is written before a person allowed that very effect.
import { COMMENT_NETWORKS } from "../../../packages/shared/comment-networks.js";
import { planRequest } from "../../../packages/shared/comment-request.js";
import { changeError as fail, isPlain, nothingToChange, onlyKnown, outdatedEffect } from "../change-input.js";
import { dailyMaxOf, isSameName, ownDailyMaxOf } from "./comment-rules.js";
import { cleanTopics } from "./comment-service.js";

const SWITCHES = ["isOn", "ownAnswersOn"];
const TEXTS = ["mode", "ownMode", "account"];
const NUMBERS = ["dailyMax", "ownDailyMax"];
const API_MODES = new Set(["tap", "auto"]);

function readNetwork(input) {
  if (!isPlain(input)) throw fail("Each network is an object.");
  const { network, ...asked } = input;
  if (!Object.hasOwn(COMMENT_NETWORKS, String(network))) throw fail(`Unknown network. Known: ${Object.keys(COMMENT_NETWORKS).join(", ")}.`);
  onlyKnown(asked, [...SWITCHES, ...TEXTS, ...NUMBERS], "A network");
  for (const key of SWITCHES) if (asked[key] !== undefined && typeof asked[key] !== "boolean") throw fail(`${key} is true or false.`);
  for (const key of TEXTS) if (asked[key] !== undefined && (typeof asked[key] !== "string" || !asked[key].trim())) throw fail(`${key} is a text.`);
  for (const key of NUMBERS) if (asked[key] !== undefined && (!Number.isSafeInteger(asked[key]) || asked[key] < 1)) throw fail(`${key} is a whole number, 1 or more.`);
  if (!Object.values(asked).some((value) => value !== undefined)) throw fail(`Say what to change on ${COMMENT_NETWORKS[network].label}.`);
  return { network, ...asked };
}

const shownOf = (network, settings) => ({
  account: settings?.handle || "",
  isOn: Boolean(settings?.isOn), mode: settings?.mode || "copy", dailyMax: dailyMaxOf(network, settings),
  ownAnswersOn: Boolean(settings?.ownAnswersOn), ownMode: settings?.ownMode || "copy", ownDailyMax: ownDailyMaxOf(settings),
});
const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const ALONE = new Set(["auto", "browserAuto"]);
// Where comments leave without anyone pressing Send, once the playbook runs.
export const publishingAlone = (comments, projectId) => Object.entries(comments.state(projectId).networks).map(([network, settings]) => ({ network, ...shownOf(network, settings) }))
  .map(({ network, account, isOn, mode, dailyMax, ownAnswersOn, ownMode, ownDailyMax }) => ({ network, account, others: isOn && ALONE.has(mode) ? dailyMax : 0, own: ownAnswersOn && ALONE.has(ownMode) ? ownDailyMax : 0 }))
  .filter(({ others, own }) => others || own);

export class CommentChange {
  // listAccounts(projectId, profileId) -> { network: [{ handle, source, verified }] }, the accounts Noyau already knows for that project.
  constructor({ comments, listAccounts }) {
    Object.assign(this, { comments, listAccounts });
  }

  // Throws on anything that is not in the closed list: an agent cannot reach another setting by adding a field.
  read(input) {
    if (!isPlain(input)) throw fail("Give the change to make.");
    onlyKnown(input, ["networks", "topics"], "Useful comments");
    if (input.networks !== undefined && !Array.isArray(input.networks)) throw fail("networks is a list.");
    if (input.topics !== undefined && (!Array.isArray(input.topics) || input.topics.some((topic) => typeof topic !== "string"))) throw fail("topics is a list of texts.");
    const networks = (input.networks || []).map(readNetwork);
    if (new Set(networks.map((item) => item.network)).size !== networks.length) throw fail("Name each network once.");
    if (!networks.length && input.topics === undefined) throw fail("Say which network or which subjects to change.");
    return { networks, topics: input.topics === undefined ? null : cleanTopics(input.topics) };
  }

  // What the project has today, and what may be asked.
  async describe(projectId, profileId) {
    const state = this.comments.state(projectId);
    const accounts = await this.listAccounts(projectId, profileId);
    return {
      playbook: this.comments.runStatus(projectId), topics: state.topics,
      networks: Object.entries(COMMENT_NETWORKS).map(([network, offered]) => ({
        network, ...shownOf(network, state.networks[network]), modes: offered.modes.filter((mode) => this.comments.readyModes.includes(mode)), ownModes: offered.ownModes, accounts: (accounts[network] || []).map(({ handle }) => handle),
      })),
    };
  }

  async plan(projectId, args, { profileId }) {
    const accounts = await this.accountsFor(projectId, profileId, args);
    return this.draft(this.comments.state(projectId), projectId, args, accounts, "");
  }

  // isExpected(effect): false when it is no longer what the person read. Judged inside the change, so nothing moves in between.
  async apply(projectId, args, { profileId, by, isExpected }) {
    const accounts = await this.accountsFor(projectId, profileId, args);
    const isProgress = await this.comments.change(projectId, (state) => {
      const effect = this.draft(state, projectId, args, accounts, by);
      if (!isExpected(effect)) throw outdatedEffect(effect);
      return Boolean(effect.topics) || effect.networks.some(({ before, after }) => (after.isOn && !before.isOn) || (after.ownAnswersOn && !before.ownAnswersOn));
    });
    if (isProgress) await this.comments.deps.onProgress?.(projectId);
  }

  accountsFor(projectId, profileId, { networks }) {
    return networks.some(({ account }) => account !== undefined) ? this.listAccounts(projectId, profileId) : {};
  }

  // Changes the given copy, and returns what that does.
  draft(state, projectId, { networks, topics }, accounts, by) {
    const effect = { runStatus: this.comments.runStatus(projectId), networks: networks.map((item) => this.draftNetwork(state, projectId, item, accounts, by)), topics: null };
    if (topics && !isSame(topics, state.topics)) {
      effect.topics = { before: [...state.topics], after: topics };
      Object.assign(state, { topics, topicsByPerson: true });
    }
    if (!effect.topics && effect.networks.every(({ before, after }) => isSame(before, after))) throw nothingToChange("Nothing would change: these settings are already like this.");
    return effect;
  }

  draftNetwork(state, projectId, { network, account, ...change }, accounts, by) {
    const before = shownOf(network, state.networks[network]);
    const known = account === undefined ? null : this.knownAccount(network, account, before.account, accounts[network] || []);
    const isNewAccount = Boolean(known) && !isSameName(network, before.account, known.handle);
    const { asksOthers, asksOwn } = planRequest({ network: before, change, isNewAccount, dailyMax: change.dailyMax ?? before.dailyMax, ownDailyMax: change.ownDailyMax ?? before.ownDailyMax });
    const mode = change.mode ?? before.mode;
    this.comments.applyNetwork(state, projectId, network, {
      ...change, ...(isNewAccount ? { handle: known.handle } : {}),
      ...(asksOthers ? { [mode === "auto" ? "confirmConsent" : "confirmRisk"]: true } : {}), ...(asksOwn ? { confirmOwnConsent: true } : {}),
    }, by);
    const after = shownOf(network, state.networks[network]);
    const usesApi = (after.isOn && API_MODES.has(after.mode)) || (after.ownAnswersOn && API_MODES.has(after.ownMode));
    return {
      network, before, after, asksOthers, asksOwn, isNewAccount, isAccountVerified: !isNewAccount || known.verified,
      needsApi: usesApi && !this.comments.senders[network]?.status(projectId).connected,
    };
  }

  // Never a name the agent makes up: the account already set, or one Noyau found for this project.
  knownAccount(network, account, current, candidates) {
    if (current && isSameName(network, account, current)) return { handle: current, verified: true };
    const found = candidates.find(({ handle }) => isSameName(network, handle, account));
    if (found) return { handle: found.handle, verified: found.verified };
    const names = candidates.map(({ handle }) => handle).join(", ");
    throw fail(`Noyau does not know this ${COMMENT_NETWORKS[network].label} account in this project. ${names ? `It knows: ${names}.` : "Your owner enters it in Useful comments."}`, 409, "unknown-account");
  }
}
