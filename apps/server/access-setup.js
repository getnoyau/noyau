// SPDX-License-Identifier: AGPL-3.0-only
// "Create it for me": an agent creates a service's API key in the founder's browser (this computer's screen first), save-secret puts it in the project vault,
// Noyau checks it and hands it to whoever asked (a playbook run, a plugin). The agent only learns whether the key works.
import { AUTONOMY_EXCEPTION } from "./screen-control/rules.js";
import crypto from "node:crypto";
import { accessService } from "../../packages/shared/access-services.js";
import { SessionStore } from "./session-store.js";
import { CHROME_RULES } from "./playbooks.js";
import { browserUse, SCREEN_BROWSER_RULES } from "./playbook-browser.js";
import { verifyAccess } from "./playbook-verify.js";

const LIVE = ["working", "vault-locked"];
const MAX_ERROR = 300;
const MAX_FORMER_AGENTS = 50;
// Unlike in a playbook, no terms here are the agent's: a key binds the founder to a developer agreement.
const TERMS_RULE = `Cookie banners are yours: refuse the optional cookies when one click does it, otherwise accept. Terms are never yours: sign-up terms, developer agreements, API and product terms are read and accepted by the founder, so hand over with noyau-browser ask "<what to accept>" and wait. The same goes for captchas, SMS or e-mail codes, phone, face or ID checks and passwords. Never declare anything in the founder's name that they have not written or confirmed. ${AUTONOMY_EXCEPTION}`;
// The founder's login, when their vault has it and the playbook allows it: typed by name on its own site, never seen.
const LOGIN_SECRETS = ["email", "password"];
const loginRule = (logins, script) => `Sign-in from the vault, instead of handing the sign-in page over: ${logins.map(({ entry, hosts }) => `on ${hosts.join(" or ")}, ${script} fill-secret --name "${entry}" --selector "<the password field>" (and --secret email with the address field)`).join("; ")}. Noyau refuses these logins on any other site, and the password in any field that is not a password field. Then ${script} confirm sign-in "<which account>", and click Sign in only once the founder approved; where confirm is not available, ask the founder to click Sign in themself. You never see the values. If one is refused by the site or has no value, hand over with ask: never try twice.`;
// A question left without an answer is not a failure, and the person closes nothing by hand.
const WAIT_RULE = (script, id) => `Waiting for the founder is not failing: when a question to them (ask, confirm, or a question in your reply) gets no answer in time, do not run fail. Say in your reply what you wait for and stop your turn. When they answer, or whenever you take this work up again, run ${script("noyau-access.mjs")} resume ${id} first (it gives you back what the work needs) and go on. Run fail only when the key cannot be made.`;
const goOn = (brief) => `[Noyau] The founder clicked "Create it for me" again: go on with this same key creation, do not start a second one. Run resume first, then look at the page as it is now: if your key already exists or is saved, never create another.\n\n${brief}`;
const CANCELLED = "The founder cancelled this key creation: stop here, change nothing more.";
const AGENT_GONE = "The agent stopped before the key was ready. Start again.";
const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, max = MAX_ERROR) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const keyOf = (projectId, serviceId) => `${projectId}:${serviceId}`;
const MAX_ACCOUNT = 80;
const NO_CONFIRMATION = "Confirm what is needed first: no agent starts before.";
// What the person confirmed, checked against what this service asks: every prerequisite, and for each account a name or
// "" for the one signed in, and what the key may do where the service asks. null when something is left out.
export function confirmationOf(serviceId, confirmed) {
  const { before, accounts, choice } = accessService(serviceId);
  if (choice && !choice.options.some((item) => item.id === confirmed?.use)) return null;
  const items = new Set(list(confirmed?.items));
  if (!before.every((item) => items.has(item.id))) return null;
  if (!accounts.every((item) => typeof confirmed.accounts?.[item.id] === "string")) return null;
  return { ...Object.fromEntries(accounts.map((item) => [item.id, clean(confirmed.accounts[item.id], MAX_ACCOUNT)])), ...(choice ? { use: confirmed.use } : {}) };
}
const sameAccount = (a, b) => a.replace(/^@/, "").toLowerCase() === b.replace(/^@/, "").toLowerCase();
const fingerprint = (value) => crypto.createHash("sha256").update(value).digest("hex");

export class AccessSetupService {
  // deps: project(id), browsers(profileId, projectId) -> { computer, chrome, missing }, probe(), grantScreen(agentId, setupId), regrantScreen(agentId, setupId) -> true | "off" (turned off by the person) | "paused", releaseScreen(agentId, setupId),
  // screenOff(agentId) -> "computer" | "agent" | null, startAgent(profileId, { prompt, project, name }), sendAgent(profileId, id, message), stopAgent(profileId, id), agentAlive(id),
  // deliver(setup, origin, use) -> { ok, error? } where use(consume) gives the key to consume only, notify(setup).
  constructor({ file, vault, vaultScope, deps, fetchImpl, now = () => Date.now(), scriptDir = "scripts" }) {
    this.store = new SessionStore(file);
    Object.assign(this, { vault, vaultScope, deps, fetchImpl, now, scriptDir });
    this.chains = new Map();
    // setup id -> fingerprint of the key a new one was asked instead of. In memory only: after a restart of Noyau during
    // that creation it is gone, and the former key would pass.
    this.replaced = new Map();
  }

  async load() { await this.store.load(); return this; }

  // One change at a time per project and service: two clicks never start two agents.
  serial(key, work) {
    const run = (this.chains.get(key) || Promise.resolve()).then(work, work);
    this.chains.set(key, run.catch(() => {}));
    return run;
  }

  async save(setup, change = {}) {
    Object.assign(setup, change, { updatedAt: this.now() });
    await this.store.set(keyOf(setup.projectId, setup.service), setup);
    // The screen was given for the making of the key only.
    if (setup.status !== "working") await this.release(setup);
    return setup;
  }

  async release(setup) {
    if (setup.way === "screen" && setup.agentId) await this.deps.releaseScreen(setup.agentId, setup.id);
  }

  // Which browser the next agent gets: this computer, else a paired Chrome; the isolated one only when picked.
  async browserFor(profileId, projectId, choice) {
    if (choice === "chromium") return "isolated";
    const { computer, chrome, missing } = await this.deps.browsers(profileId, projectId);
    let way = browserUse({ choice: "auto", screenReady: computer, chromePaired: chrome });
    let message = missing?.message;
    if (way === "screen") {
      const probe = await this.deps.probe();
      if (!probe.ok) { way = chrome ? "chrome" : null; message = `Computer control did not answer: ${probe.message}`; }
    }
    if (!way) throw fail(message || "Set up computer control first, or choose the isolated browser.", 409, "no-browser");
    return way;
  }

  view(setup) {
    const isGone = setup.status === "working" && Boolean(setup.agentId) && !this.deps.agentAlive(setup.agentId);
    return {
      id: setup.id, service: setup.service, status: isGone ? "failed" : setup.status, ...(setup.confirmed ? { confirmed: setup.confirmed } : {}), ...this.screenOffOf(setup), error: isGone ? AGENT_GONE : setup.error, isMissing: Boolean(setup.isMissing), label: setup.label, ...(typeof setup.publishes === "boolean" ? { publishes: setup.publishes } : {}), ...(setup.isAppLive ? { isAppLive: true } : {}), ...(setup.endsAt ? { endsAt: setup.endsAt } : {}), ...(setup.notPostable ? { notPostable: setup.notPostable } : {}),
      agentId: setup.agentId, updatedAt: setup.updatedAt,
      // served: they got this key before; nothing is delivered to them again.
      origins: [...setup.origins, ...list(setup.served).map((origin) => ({ ...origin, served: true }))].map(({ kind, run, plugin, served }) => ({ kind, ...(run ? { run } : {}), ...(plugin ? { plugin } : {}), ...(served ? { served } : {}) })),
    };
  }

  // The person turned computer control off while the work waits: it does not come back by itself, the window says where.
  screenOffOf(setup) {
    const where = setup.way === "screen" && setup.status === "working" && setup.agentId ? this.deps.screenOff?.(setup.agentId) : null;
    return where ? { screenOff: where } : {};
  }

  isLive(setup) { return Boolean(setup) && LIVE.includes(this.view(setup).status); }

  list(projectId) {
    return Object.values(this.store.all()).filter((setup) => setup.projectId === projectId).map((setup) => {
      const view = this.view(setup);
      // Its agent is gone without a word: the key failed, so what it was given goes too.
      if (setup.status === "working" && view.status === "failed") void this.release(setup).catch(() => {});
      return view;
    });
  }

  // Keys saved but not checked, because their vault was locked.
  waitingForVault() { return Object.values(this.store.all()).filter((setup) => setup.status === "vault-locked"); }

  async resumeVault(projectId) {
    for (const setup of this.waitingForVault().filter((item) => item.projectId === projectId)) await this.check(projectId, setup.id).catch(() => {});
  }

  // An id a later setup of the same project and service replaced leads to that one.
  find(projectId, id) {
    const all = Object.values(this.store.all()).filter((item) => item.projectId === projectId);
    const setup = all.find((item) => item.id === id) || all.find((item) => list(item.former).some((past) => past.id === id));
    if (!setup) throw fail("This key creation no longer exists.", 404);
    return setup;
  }

  // A picture of the page could show the key, even once it is stored or the work has failed: none for this agent, for good.
  // An agent can act before its start has answered: until then, every agent of the project counts.
  isCreating(sessionId, projectId) {
    return Object.values(this.store.all()).some((setup) => setup.agentId === sessionId || list(setup.formerAgents).includes(sessionId)
      || (!setup.agentId && LIVE.includes(setup.status) && Boolean(projectId) && setup.projectId === projectId));
  }

  // Resolves once the starts and checks under way in this project are over: an agent's first call waits to be known.
  settled(projectId) {
    return Promise.all([...this.chains].filter(([key]) => key.startsWith(`${projectId}:`)).map(([, run]) => run));
  }

  // Why the agent of a key may not type this vault value here, or null: only its own logins, each on its own site.
  // names: every id of this agent.
  fillRefusal(names, { entry, secret = "password", url }) {
    const setup = Object.values(this.store.all()).find((item) => names.includes(item.agentId) && LIVE.includes(item.status));
    const login = list(setup?.logins).find((item) => item.entry.toLowerCase() === String(entry || "").trim().toLowerCase());
    if (!login || !LOGIN_SECRETS.includes(secret)) return "This vault value is not for the agent of a key: hand the sign-in to the founder with ask.";
    const { protocol, hostname } = URL.parse(String(url || "")) || {};
    const isItsSite = protocol === "https:" && login.hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));
    return isItsSite ? null : `"${login.entry}" can only be typed on ${login.hosts.join(" or ")}. Read the page again, or hand over with ask.`;
  }

  // The entry that holds the key: the service's own one first, else any that has this secret.
  holderIn(entries, serviceId) {
    const { field, entry: name } = accessService(serviceId);
    const holders = list(entries).filter((entry) => list(entry.secrets).includes(field) && !list(entry.missing).includes(field));
    return holders.find((entry) => entry.service.toLowerCase() === name.toLowerCase()) || holders[0] || null;
  }

  async storedEntry(setup) {
    const { entries } = await this.vault.names(this.vaultScope(setup.projectId));
    return this.holderIn(entries, setup.service);
  }

  // Which services this project's vault already has the key of: names only, readable while it is locked. Never a value.
  async stored(projectId, serviceIds) {
    const { initialized, unlocked, entries } = await this.vault.names(this.vaultScope(projectId));
    const held = serviceIds.map((id) => [id, initialized ? this.holderIn(entries, id)?.service : null]).filter(([, entry]) => entry);
    return { locked: Boolean(initialized && !unlocked), entries: Object.fromEntries(held) };
  }

  async use(setup, consume, purpose) {
    const entry = await this.storedEntry(setup);
    if (!entry) throw fail("No key in the vault yet: save it with save-secret first.", 404, "no-key");
    return this.vault.useValue(this.vaultScope(setup.projectId), { entry: entry.id || entry.service, name: accessService(setup.service).field, agent: "Noyau", purpose }, consume);
  }

  // A new key was asked: the one the vault holds now will not do.
  async noteReplaced(setup) {
    if (await this.storedEntry(setup)) await this.use(setup, (value) => { this.replaced.set(setup.id, fingerprint(value)); }, "access-check");
  }

  async assertNewKey(setup) {
    const former = this.replaced.get(setup.id);
    if (!former) return;
    let isSame = false;
    await this.use(setup, (value) => { isSame = fingerprint(value) === former; }, "access-check");
    if (isSame) throw fail("The vault still holds the former key, and a new one was asked: save it with save-secret first, then check again.", 409, "no-new-key");
  }

  async verify(setup) {
    const { field, verify } = accessService(setup.service);
    let result = null;
    // The account the key has to give: the one the founder kept instead of the named one, else the named one.
    const kept = setup.found?.[setup.service];
    const account = (kept?.matches ? kept.name : setup.confirmed?.[setup.service]) || "";
    await this.use(setup, async (value) => { result = await verifyAccess({ verify, fields: [{ name: field }] }, { [field]: value }, { fetchImpl: this.fetchImpl, account, publish: setup.confirmed?.use === "posts" }); }, "access-check");
    return result;
  }

  // Whose call it is: the agent of this setup, the agent of the one it replaced (by its old id), or neither.
  callerOf(projectId, id, names) {
    const setup = this.find(projectId, id);
    if (names.includes(setup.agentId)) return "own";
    return list(setup.former).some((past) => past.id === id && names.includes(past.agentId)) ? "former" : null;
  }

  // Back to work with what the work needs. -> true, or why the screen stays taken: "off" | "paused".
  async revive(setup, change = {}) {
    await this.save(setup, { ...change, status: "working", error: null, isMissing: false });
    return setup.way !== "screen" || !setup.agentId ? true : this.deps.regrantScreen(setup.agentId, setup.id);
  }

  // A new click while the agent of the failed work is still there: the same conversation goes on. null: start another.
  async continueWith(setup, { origin, browser, founderLanguage, logins, isFresh, confirmed }) {
    if (!setup.origins.some((item) => JSON.stringify(item) === JSON.stringify(origin))) setup.origins = [...setup.origins, origin];
    if (!isFresh && await this.storedEntry(setup)) {
      const result = await this.verify(setup);
      if (result.ok) return this.view(await this.finish(setup, result));
      if (!result.refused) throw fail(result.error, 502);
    }
    if (!confirmed) throw fail(NO_CONFIRMATION, 409, "confirm-first");
    const way = await this.browserFor(setup.profileId, setup.projectId, browser);
    // Another account may have been named: what the agent reported before no longer counts.
    Object.assign(setup, { confirmed, found: {}, isAppLive: false });
    if (isFresh && !this.replaced.has(setup.id)) await this.noteReplaced(setup);
    const screen = await this.revive(setup, { way, logins, isFresh, served: [], ...(founderLanguage ? { founderLanguage } : {}) });
    const isTold = screen === true && await Promise.resolve(this.deps.sendAgent(setup.profileId, setup.agentId, goOn(this.brief(setup)))).then(() => true, () => false);
    if (isTold) return this.view(setup);
    await this.save(setup, { status: "failed", error: AGENT_GONE });
    return null;
  }

  // use: "vault" connects the key the vault holds and never starts an agent; "new" creates one even so; else a stored key
  // that works is used and one the service refuses is replaced.
  start(profileId, projectId, serviceId, { origin, browser = "chrome", founderLanguage = null, logins = [], use = null, confirmed = null } = {}) {
    const service = accessService(serviceId);
    if (!service) throw fail("Noyau cannot create a key for this service.", 404);
    const accounts = confirmationOf(serviceId, confirmed);
    return this.serial(keyOf(projectId, serviceId), async () => {
      const current = this.store.get(keyOf(projectId, serviceId));
      if (this.isLive(current)) {
        if (!current.origins.some((item) => JSON.stringify(item) === JSON.stringify(origin))) await this.save(current, { origins: [...current.origins, origin] });
        return this.view(current);
      }
      const { initialized, unlocked } = await this.vault.names(this.vaultScope(projectId));
      if (!initialized || !unlocked) throw fail("Unlock this project's vault first: the key goes there.", 423, "vault-locked");
      const language = /^[a-z]{2}(?:-[A-Z]{2})?$/.test(String(founderLanguage || "")) ? founderLanguage : null;
      if (use !== "vault" && current?.status === "failed" && current.agentId && this.deps.agentAlive(current.agentId)) {
        const resumed = await this.continueWith(current, { origin, browser, founderLanguage: language, logins, isFresh: use === "new" || Boolean(current.isFresh), confirmed: accounts });
        if (resumed) return resumed;
      }
      const at = this.now();
      // What the founder cancelled never comes back, and nothing that led to it.
      const former = !current || current.status === "cancelled" ? [] : [...list(current.former), { id: current.id, agentId: current.agentId }].slice(-MAX_FORMER_AGENTS);
      const setup = {
        ...(accounts?.use ? { confirmed: accounts } : {}),
        // The app was seen Live for one key: it counts again for that key only.
        ...(current?.status === "connected" && current.liveKey ? { liveKey: current.liveKey } : {}),
        id: `acs-${crypto.randomBytes(6).toString("hex")}`, profileId, projectId, service: serviceId, origins: [origin], logins, agentId: null, status: "working", error: null, label: null,
        founderLanguage: language, createdAt: at, updatedAt: at, former,
        formerAgents: [...list(current?.formerAgents), current?.agentId].filter(Boolean).slice(-MAX_FORMER_AGENTS),
      };
      if (use === "new") {
        setup.isFresh = true;
        await this.noteReplaced(setup);
      } else if (await this.storedEntry(setup)) {
        const result = await this.verify(setup);
        if (result.ok) {
          // The same key: those it was already given to stay said, the playbook's button does not come back for them.
          const had = current?.status === "cancelled" ? [] : [...list(current?.served), ...(current?.status === "connected" ? current.origins : [])];
          setup.served = [...new Map(had.map((item) => [JSON.stringify(item), item])).values()].filter((item) => JSON.stringify(item) !== JSON.stringify(origin));
          return this.view(await this.finish(setup, result));
        }
        if (!result.refused) throw fail(result.error, 502);
        if (use === "vault") throw fail(`The key in the vault does not work: ${result.error}`, 409, "key-refused");
      } else if (use === "vault") throw fail("This project's vault holds no key for this service.", 404, "no-key");
      if (!accounts) throw fail(NO_CONFIRMATION, 409, "confirm-first");
      setup.confirmed = accounts;
      setup.way = await this.browserFor(profileId, projectId, browser);
      // Saved before the agent starts: its first call must find it.
      await this.save(setup);
      const name = clean(`${service.name} key`, 60);
      const onScreen = setup.way === "screen";
      const started = await this.deps.startAgent(profileId, { prompt: this.brief(setup), project: projectId, name, ...(onScreen ? { screenControl: true } : {}) }).catch((error) => ({ error }));
      if (!started?.thread?.id) {
        await this.save(setup, { status: "failed", error: clean(started?.error?.message) || "The agent could not start." });
        throw fail(setup.error, started?.error?.statusCode || 502);
      }
      if (onScreen) await this.deps.grantScreen(started.thread.id, setup.id);
      return this.view(await this.save(setup, { agentId: started.thread.id }));
    });
  }

  // The agent takes its work up again after a wait, or after a fail said too early. -> { ...view, hasScreen }
  resume(projectId, id, { caller = "own" } = {}) {
    const { service } = this.find(projectId, id);
    return this.serial(keyOf(projectId, service), async () => {
      const setup = this.find(projectId, id);
      if (setup.status === "cancelled") throw fail(CANCELLED, 409);
      if (caller !== "own" || !["working", "failed"].includes(setup.status)) return this.view(setup);
      const screen = await this.revive(setup);
      return { ...this.view(setup), hasScreen: screen === true, ...(screen === true ? {} : { screen, ...(screen === "off" ? { screenOff: this.deps.screenOff?.(setup.agentId) || "agent" } : {}) }) };
    });
  }

  // The agent says which account it found signed in. One that is not the named one stops it until the person has spoken.
  report(projectId, id, { account, found, isChosen = false }) {
    const { service } = this.find(projectId, id);
    return this.serial(keyOf(projectId, service), async () => {
      const setup = this.find(projectId, id);
      const { accounts, name } = accessService(service);
      const target = accounts.find((item) => item.id === account);
      const seen = clean(found, MAX_ACCOUNT);
      if (!target || !seen) throw fail(`Say which account of ${name} and what the page shows: ${accounts.map((item) => item.id).join(" or ")}.`);
      if (setup.status === "cancelled") throw fail(CANCELLED, 409);
      const named = setup.confirmed?.[account] || "";
      const matches = !named || sameAccount(named, seen) || isChosen;
      await this.save(setup, { found: { ...setup.found, [account]: { name: seen, matches } } });
      return { ...this.view(setup), account: target.name, named, found: seen, matches };
    });
  }

  // Meta's app mode cannot be read with the key: the agent says what the dashboard shows.
  reportApp(projectId, id, { isLive }) {
    const { service } = this.find(projectId, id);
    return this.serial(keyOf(projectId, service), async () => {
      const setup = this.find(projectId, id);
      if (setup.status === "cancelled") throw fail(CANCELLED, 409);
      // "development" also forgets the key it was once seen Live with.
      return this.view(await this.save(setup, { isAppLive: isLive, ...(isLive ? {} : { liveKey: null }) }));
    });
  }

  // A named account the agent has not found, or found different: its key is not connected.
  assertAccounts(setup) {
    for (const { id, name } of accessService(setup.service).accounts) {
      const named = setup.confirmed?.[id];
      if (named && !setup.found?.[id]?.matches) throw fail(`The founder named the ${name} account "${named}". Say which one is signed in with the account command (${id}), and if it differs, ask the founder before going on.`, 409, "account-unconfirmed");
    }
  }

  // Checks the key in the vault, then hands it over. Called by the agent, or by the founder once the vault is unlocked.
  // caller: "owner", or the agent as callerOf names it. An agent may check after a fail: the key can be there by now.
  check(projectId, id, { caller = "owner" } = {}) {
    const { service } = this.find(projectId, id);
    return this.serial(keyOf(projectId, service), async () => {
      const setup = this.find(projectId, id);
      if (setup.status === "connected") { await this.relink(setup); return this.view(setup); }
      if (setup.status === "cancelled" && caller !== "owner") throw fail(CANCELLED, 409);
      if (setup.status === "failed" && caller === "own") await this.revive(setup);
      else if (!LIVE.includes(setup.status) && !(setup.status === "failed" && caller === "former")) throw fail("This key creation is over.", 409);
      if (caller !== "owner") this.assertAccounts(setup);
      let result;
      try {
        await this.assertNewKey(setup);
        result = await this.verify(setup);
      }
      catch (error) {
        if (error.statusCode !== 423) throw error;
        const isNew = setup.status !== "vault-locked";
        await this.save(setup, { status: "vault-locked" });
        if (isNew) this.tell(setup);
        return this.view(setup);
      }
      if (!result.ok) throw fail(`The key does not work: ${result.error}`, 409, "key-refused");
      await this.finish(setup, result);
      this.tell(setup);
      return this.view(setup);
    });
  }

  // A connected key a playbook's plugin refused is checked, then offered to it again: an update of the plugin is enough.
  async relink(setup) {
    const waiting = [];
    for (const origin of setup.origins) if (await this.deps.needsLink?.(setup, origin)) waiting.push(origin);
    if (!waiting.length) return;
    let result;
    try { result = await this.verify(setup); }
    catch (error) { if (error.statusCode !== 423) throw error; return; }
    if (!result.ok) throw fail(`The key does not work: ${result.error}`, 409, "key-refused");
    for (const origin of waiting) await this.deps.deliver(setup, origin, (consume) => this.use(setup, consume, "access-connect"), { ok: true, label: setup.label }).catch(() => {});
  }

  async finish(setup, { label: found, publishes, endsAt, notPostable }) {
    const errors = [];
    if (setup.isAppLive || setup.liveKey) {
      let print = "";
      await this.use(setup, (value) => { print = fingerprint(value); }, "access-check");
      if (setup.isAppLive) setup.liveKey = print;
      else setup.isAppLive = print === setup.liveKey;
    }
    // A key that may post is not "ready" while its app was never seen Live.
    // Asked for posts and not known to be refused: it may post, so the app matters too.
    const mayPost = publishes || (publishes === undefined && setup.confirmed?.use === "posts");
    const label = mayPost && !setup.isAppLive ? `${found} · app not seen Live` : found;
    for (const origin of setup.origins) {
      const outcome = await this.deps.deliver(setup, origin, (consume) => this.use(setup, consume, "access-connect"), { ok: true, label }).catch((error) => ({ ok: false, error: error.message }));
      if (!outcome.ok) errors.push(clean(outcome.error) || "The key works, but it could not be connected.");
    }
    return this.save(setup, errors.length ? { status: "failed", error: errors.join(" ") } : { status: "connected", error: null, label: clean(label, 120), publishes, endsAt, notPostable });
  }

  stopWith(projectId, id, status, { reason, isMissing = false } = {}) {
    const { service } = this.find(projectId, id);
    return this.serial(keyOf(projectId, service), async () => {
      const setup = this.find(projectId, id);
      if (!LIVE.includes(setup.status)) return this.view(setup);
      const { needs } = accessService(service);
      if (isMissing && !needs) throw fail("This service needs nothing beforehand: say why you cannot finish.");
      if (isMissing) reason = needs.missing[setup.founderLanguage?.slice(0, 2)] || needs.missing.en;
      await this.save(setup, { status, isMissing, error: status === "failed" ? clean(reason) || "The agent could not create the key." : null });
      if (status === "failed") this.tell(setup);
      return this.view(setup);
    });
  }

  // isMissing: what the service needs beforehand does not exist; the window says so and names the playbook that creates it.
  failed(projectId, id, reason, { isMissing = false } = {}) { return this.stopWith(projectId, id, "failed", { reason, isMissing }); }

  async cancel(projectId, id) {
    const { profileId, agentId } = this.find(projectId, id);
    const view = await this.stopWith(projectId, id, "cancelled");
    if (view.status === "cancelled" && agentId) await Promise.resolve(this.deps.stopAgent(profileId, agentId)).catch(() => {});
    return view;
  }

  tell(setup) { Promise.resolve(this.deps.notify?.(this.view(setup), setup)).catch(() => {}); }

  // What the person confirmed, so that the agent does not ask again, and the accounts it has to look for.
  confirmedLines(setup, script) {
    const service = accessService(setup.service);
    const chosen = service.choice?.options.find((item) => item.id === setup.confirmed?.use);
    return [
      ...(chosen ? [`The founder chose what this key may do: ${chosen.label.en}. Give it no other right, and never publish anything, not even as a test.`] : []),
      `The founder confirmed before you started, do not ask again: ${service.before.map((item) => item.need.en).join("; ")}.`,
      ...service.accounts.map(({ id, name }) => {
        const named = setup.confirmed?.[id];
        return named
          ? `${name} account: the founder named ${JSON.stringify(named)}. As soon as the site shows who is signed in, and before doing anything there, run ${script("noyau-access.mjs")} account ${setup.id} ${id} "<the account the page shows>". If it says they differ, stop and ask. Never sign in, out or switch account yourself.`
          : `${name} account: the founder said to use the one already signed in. Never sign out or switch account yourself; name the one you used in your last line.`;
      }),
    ];
  }

  brief(setup) {
    const service = accessService(setup.service);
    const script = (name) => `node ${this.scriptDir}/${name}`;
    const project = clean(this.deps.project(setup.projectId)?.name || setup.projectId, 60);
    // What differs with the choice; the first option is the one with the fewest rights.
    const chosen = service.choice && (service.choice.options.find((item) => item.id === setup.confirmed?.use) || service.choice.options[0]);
    const words = { ...chosen?.words, "report-app": `${script("noyau-access.mjs")} app ${setup.id}` };
    return [
      `# Create the ${service.name} API key of the project "${project}"`,
      `The founder clicked "Create it for me": create one API key on ${service.url} and store it in this project's vault. Do nothing else on that account.`,
      "",
      ...this.confirmedLines(setup, script),
      "",
      "Steps:",
      ...[...service.recipe, ...list(chosen?.steps)].map((step, index) => `${index + 1}. ${Object.entries(words).reduce((text, [key, value]) => text.replaceAll(`<${key}>`, value), step).replace("<project>", project)}`),
      "",
      `Store it: ${script("noyau-browser.mjs")} save-secret --name "${service.entry}" --secret ${service.field}  (it takes the key shown in the text of the page; if the key is in a field, add --selector "<${setup.way === "screen" ? "the @x,y or the name of that field, as read shows it" : "css of the field"}>"). If it says nothing was saved, read the page again and name the field that holds the key.`,
      "Once save-secret answers saved, close the window or dialog that shows the key, if there is one, BEFORE check: check ends your work on the page.",
      `Then: ${script("noyau-access.mjs")} check ${setup.id}  (Noyau tests the key and connects it). "vault-locked" means the founder has to unlock the vault: they are told, and you are done.`,
      `If you cannot finish: ${script("noyau-access.mjs")} fail ${setup.id} "<reason, in one plain sentence>".`,
      ...(service.needs ? [`If ${service.needs.without}: ${script("noyau-access.mjs")} fail ${setup.id} --missing  (the founder is told and sent to the playbook that creates it).`] : []),
      "",
      { screen: SCREEN_BROWSER_RULES, chrome: CHROME_RULES, isolated: `Browser: the founder chose the isolated browser for this: ${script("noyau-browser.mjs")} open ${service.url} --isolated. It is your only browser.` }[setup.way],
      TERMS_RULE,
      WAIT_RULE(script, setup.id),
      ...(list(setup.logins).length ? [loginRule(setup.logins, script("noyau-browser.mjs"))] : []),
      "Secrets: read masks keys and pictures of the page are off for you. Never try to see, copy, print, type or inject the key, and never put it in a message, a note or a file. If the key could not be saved, delete that key on the page and create another one. Never ask the founder to connect, copy, paste or type the key or a vault entry: check connects it.",
      "If the site warns about automation, restricts the account, or asks for a payment, a card or an identity check: stop at once, change nothing more there, and end with fail, quoting what it says.",
      "Never add a payment method, buy anything, invite anyone, connect a social account that these steps do not name, or delete a key that you did not create.",
      `Finish with one line: what you created (name and rights), never the key.${setup.founderLanguage ? ` Write what the founder reads in their interface language (${setup.founderLanguage}).` : ""}`,
    ].join("\n");
  }
}
