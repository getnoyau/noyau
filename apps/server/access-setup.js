// SPDX-License-Identifier: AGPL-3.0-only
// "Create it for me": an agent creates a service's API key in the founder's browser (this computer's screen first), save-secret puts it in the project vault,
// Noyau checks it and hands it to whoever asked (a playbook run, a plugin). The agent only learns whether the key works.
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
const TERMS_RULE = "Cookie banners are yours: refuse the optional cookies when one click does it, otherwise accept. Terms are never yours: sign-up terms, developer agreements, API and product terms are read and accepted by the founder, so hand over with noyau-browser ask \"<what to accept>\" and wait. The same goes for captchas, SMS or e-mail codes, phone, face or ID checks and passwords. Never declare anything in the founder's name that they have not written or confirmed.";
// The founder's login, when their vault has it and the playbook allows it: typed by name on its own site, never seen.
const LOGIN_SECRETS = ["email", "password"];
const loginRule = (logins, script) => `Sign-in from the vault, instead of handing the sign-in page over: ${logins.map(({ entry, hosts }) => `on ${hosts.join(" or ")}, ${script} fill-secret --name "${entry}" --selector "<the password field>" (and --secret email with the address field)`).join("; ")}. Noyau refuses these logins on any other site, and the password in any field that is not a password field. Then ${script} confirm sign-in "<which account>", and click Sign in only once the founder approved; where confirm is not available, ask the founder to click Sign in themself. You never see the values. If one is refused by the site or has no value, hand over with ask: never try twice.`;
const AGENT_GONE = "The agent stopped before the key was ready. Start again.";
const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, max = MAX_ERROR) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const keyOf = (projectId, serviceId) => `${projectId}:${serviceId}`;

export class AccessSetupService {
  // deps: project(id), browsers(profileId, projectId) -> { computer, chrome, missing }, probe(), grantScreen(agentId, setupId), releaseScreen(agentId, setupId), startAgent(profileId, { prompt, project, name }), stopAgent(profileId, id), agentAlive(id),
  // deliver(setup, origin, use) -> { ok, error? } where use(consume) gives the key to consume only, notify(setup).
  constructor({ file, vault, vaultScope, deps, fetchImpl, now = () => Date.now(), scriptDir = "scripts" }) {
    this.store = new SessionStore(file);
    Object.assign(this, { vault, vaultScope, deps, fetchImpl, now, scriptDir });
    this.chains = new Map();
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
      id: setup.id, service: setup.service, status: isGone ? "failed" : setup.status, error: isGone ? AGENT_GONE : setup.error, isMissing: Boolean(setup.isMissing), label: setup.label,
      agentId: setup.agentId, origins: setup.origins.map(({ kind, run, plugin }) => ({ kind, ...(run ? { run } : {}), ...(plugin ? { plugin } : {}) })), updatedAt: setup.updatedAt,
    };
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

  find(projectId, id) {
    const setup = Object.values(this.store.all()).find((item) => item.id === id && item.projectId === projectId);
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
  async storedEntry(setup) {
    const { entries } = await this.vault.names(this.vaultScope(setup.projectId));
    const { field, entry: name } = accessService(setup.service);
    const holders = list(entries).filter((entry) => list(entry.secrets).includes(field) && !list(entry.missing).includes(field));
    return holders.find((entry) => entry.service.toLowerCase() === name.toLowerCase()) || holders[0] || null;
  }

  async use(setup, consume, purpose) {
    const entry = await this.storedEntry(setup);
    if (!entry) throw fail("No key in the vault yet: save it with save-secret first.", 404, "no-key");
    return this.vault.useValue(this.vaultScope(setup.projectId), { entry: entry.id || entry.service, name: accessService(setup.service).field, agent: "Noyau", purpose }, consume);
  }

  async verify(setup) {
    const { field, verify } = accessService(setup.service);
    let result = null;
    await this.use(setup, async (value) => { result = await verifyAccess({ verify, fields: [{ name: field }] }, { [field]: value }, { fetchImpl: this.fetchImpl }); }, "access-check");
    return result;
  }

  start(profileId, projectId, serviceId, { origin, browser = "chrome", founderLanguage = null, logins = [] } = {}) {
    const service = accessService(serviceId);
    if (!service) throw fail("Noyau cannot create a key for this service.", 404);
    return this.serial(keyOf(projectId, serviceId), async () => {
      const current = this.store.get(keyOf(projectId, serviceId));
      if (this.isLive(current)) {
        if (!current.origins.some((item) => JSON.stringify(item) === JSON.stringify(origin))) await this.save(current, { origins: [...current.origins, origin] });
        return this.view(current);
      }
      const { initialized, unlocked } = await this.vault.names(this.vaultScope(projectId));
      if (!initialized || !unlocked) throw fail("Unlock this project's vault first: the key goes there.", 423, "vault-locked");
      const at = this.now();
      const setup = {
        id: `acs-${crypto.randomBytes(6).toString("hex")}`, profileId, projectId, service: serviceId, origins: [origin], logins, agentId: null, status: "working", error: null, label: null,
        founderLanguage: /^[a-z]{2}(?:-[A-Z]{2})?$/.test(String(founderLanguage || "")) ? founderLanguage : null, createdAt: at, updatedAt: at,
        formerAgents: [...list(current?.formerAgents), current?.agentId].filter(Boolean).slice(-MAX_FORMER_AGENTS),
      };
      // A key this project already has is used as it is; only one the service refuses is replaced.
      if (await this.storedEntry(setup)) {
        const result = await this.verify(setup);
        if (result.ok) return this.view(await this.finish(setup, result));
        if (!result.refused) throw fail(result.error, 502);
      }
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

  // Checks the key in the vault, then hands it over. Called by the agent, or by the founder once the vault is unlocked.
  check(projectId, id) {
    const { service } = this.find(projectId, id);
    return this.serial(keyOf(projectId, service), async () => {
      const setup = this.find(projectId, id);
      if (setup.status === "connected") return this.view(setup);
      if (!LIVE.includes(setup.status)) throw fail("This key creation is over.", 409);
      let result;
      try { result = await this.verify(setup); }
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

  async finish(setup, { label }) {
    const errors = [];
    for (const origin of setup.origins) {
      const outcome = await this.deps.deliver(setup, origin, (consume) => this.use(setup, consume, "access-connect"), { ok: true, label }).catch((error) => ({ ok: false, error: error.message }));
      if (!outcome.ok) errors.push(clean(outcome.error) || "The key works, but it could not be connected.");
    }
    return this.save(setup, errors.length ? { status: "failed", error: errors.join(" ") } : { status: "connected", error: null, label: clean(label, 120) });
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

  brief(setup) {
    const service = accessService(setup.service);
    const script = (name) => `node ${this.scriptDir}/${name}`;
    const project = clean(this.deps.project(setup.projectId)?.name || setup.projectId, 60);
    return [
      `# Create the ${service.name} API key of the project "${project}"`,
      `The founder clicked "Create it for me": create one API key on ${service.url} and store it in this project's vault. Do nothing else on that account.`,
      "",
      "Steps:",
      ...service.recipe.map((step, index) => `${index + 1}. ${step.replace("<project>", project)}`),
      "",
      `Store it: ${script("noyau-browser.mjs")} save-secret --name "${service.entry}" --secret ${service.field}  (it takes the key shown in the text of the page; if the key is in a field, add --selector "<${setup.way === "screen" ? "the field, as read names it" : "css of the field"}>").`,
      `Then: ${script("noyau-access.mjs")} check ${setup.id}  (Noyau tests the key and connects it). "vault-locked" means the founder has to unlock the vault: they are told, and you are done.`,
      `If you cannot finish: ${script("noyau-access.mjs")} fail ${setup.id} "<reason, in one plain sentence>".`,
      ...(service.needs ? [`If ${service.needs.without}: ${script("noyau-access.mjs")} fail ${setup.id} --missing  (the founder is told and sent to the playbook that creates it).`] : []),
      "",
      { screen: SCREEN_BROWSER_RULES, chrome: CHROME_RULES, isolated: `Browser: the founder chose the isolated browser for this: ${script("noyau-browser.mjs")} open ${service.url} --isolated. It is your only browser.` }[setup.way],
      TERMS_RULE,
      ...(list(setup.logins).length ? [loginRule(setup.logins, script("noyau-browser.mjs"))] : []),
      "Secrets: read masks keys and pictures of the page are off for you. Never try to see, copy, print, type or inject the key, and never put it in a message, a note or a file. If the key could not be saved, delete that key on the page and create another one.",
      "If the site warns about automation, restricts the account, or asks for a payment, a card or an identity check: stop at once, change nothing more there, and end with fail, quoting what it says.",
      "Never add a payment method, buy anything, invite anyone, connect a social account that these steps do not name, or delete a key that you did not create.",
      `Finish with one line: what you created (name and rights), never the key.${setup.founderLanguage ? ` Write what the founder reads in their interface language (${setup.founderLanguage}).` : ""}`,
    ].join("\n");
  }
}
