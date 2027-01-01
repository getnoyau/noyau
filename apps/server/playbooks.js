// SPDX-License-Identifier: AGPL-3.0-only
// Playbook engine: catalog of declarative goals (playbooks/*.json) and per-project runs with resumable state.
// Facts (vault names, repo files, agents, automations, Cloudflare) are injected so the engine stays testable.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SessionStore } from "./session-store.js";
import { momentMethods } from "./playbook-moments.js";
import { checkpointMethods, TIMINGS } from "./playbook-checkpoints.js";
import { AUTONOMY_EXCEPTION, SCREEN_RULES } from "./screen-control/rules.js";
import { projectFacts } from "./social-prefill.js";
import { accessService } from "../../packages/shared/access-services.js";
import { accountPlan, NETWORKS, prefillAccount, validateAccountForm, vaultName } from "../../packages/shared/social-account.js";
import { agentSetupPending, blockingCounts, catalogCard, catalogOrder, gateOf, GATES, isOver, ownerOf, pick, plan, ready, runView, STEP_STATES, validatePlaybook } from "../../packages/shared/playbook-plan.js";
import { BROWSER_CHOICES, browserUse, needsBrowser, NO_BROWSER, SCREEN_BROWSER_RULES } from "./playbook-browser.js";
import { httpError as fail } from "./http-error.js";

// Founder decision (2026-12-10): agents answer cookie banners and accept sign-up terms on their own.
export const CONSENT_RULE = `Cookie banners and sign-up terms are yours: refuse the optional cookies when one click does it ("Reject all", "Only necessary"), otherwise accept, and tick the sign-up terms yourself, without asking. Only captchas, SMS or e-mail codes, phone, face or ID checks and sign-in passwords are the founder's: hand over with noyau-browser ask "<what to do>" and wait. ${AUTONOMY_EXCEPTION}`;

export { applies, blockingCounts, catalogOrder, depths, plan, validatePlaybook } from "../../packages/shared/playbook-plan.js";

export const CHROME_RULES = "Browser: noyau-browser is your only browser, and it is the founder's own Chrome on this computer, never the isolated Chromium: start with noyau-browser open <url> --chrome; read, click, type, upload, fill-secret and ask then act in that tab, which the founder watches live. Noyau decides how Chrome is driven; use the controls exactly as read prints them (a selector, or @x,y); on the real screen you may also name a control by its visible text (click \"Create channel\", type \"Email\" ..., select \"Country\" \"France\", wait-text \"Welcome\"). Signing in to an existing account: fill the identifier and the password yourself with fill-secret from the vault, then noyau-browser confirm sign-in \"<which account>\" and click Sign in once it is approved. A page in another Chrome window is found for you. Never ask the founder for what you can retry or find yourself: ask is for a captcha, a code or a face/ID check. Never drive Chrome with other browser tools (Claude in Chrome, Chrome MCP) for this playbook: the founder cannot watch those from the run. If it answers that no Chrome is connected, stop and tell the founder to turn on Computer control, or to connect it in Settings > Chrome for agents; never switch browsers on your own. Sites open without an Allow; only if the founder turned on \"Ask before an agent opens a new site\" does a site \"not allowed yet\" need their Allow, which they give from the run in Noyau (even away from this PC) or in the Noyau panel in Chrome: then ask for it with noyau-browser ask and wait.";
// Chrome stays first: the real screen only for what no page shows, and only for agents the founder allowed.
const SCREEN_FALLBACK = `What a page cannot show you (a native file picker, a system dialog or permission prompt, another app): run noyau-screen status. If it says enabled, use noyau-screen for that dialog only, then go back to noyau-browser. ${SCREEN_RULES} If it says off, hand that dialog to the founder with noyau-browser ask; never work around it.`;
const RUN_STATES = ["active", "paused", "done", "removed"];
const MAX_NOTE = 1000;
const MAX_QUESTION = 500;
const MAX_OPTION = 60;
const MAX_OPTIONS = 6;
const MAX_ANSWER_TEXT = 1000;
// Without --options the founder gets Yes / No in their interface language.
const YES_NO = { fr: ["Oui", "Non"], es: ["Sí", "No"], de: ["Ja", "Nein"], en: ["Yes", "No"] };
export const NUDGE_MESSAGE = "[Noyau] The founder asks you to continue this run: re-read the steps with noyau-playbook and do the next one; write step notes in the founder's language.";

// A playbook that writes into the project: an account's images, or a step proved by a file.
const needsFolder = (book) => Boolean(book.form) || [...list(book.steps), ...list(book.prerequisites)].some((item) => list(item.detect?.files).length);
export const NO_FOLDER = "This project has no folder: the playbook writes its files there. Choose one on the run's screen, then start the agents.";
const ACCOUNT_EXISTS = {
  fr: ["Ce compte existe-t-il déjà, connecté dans le navigateur, sans mot de passe à créer ?", "Oui, il existe déjà", "Non, à créer"],
  es: ["¿Esta cuenta ya existe, con la sesión abierta en el navegador, sin contraseña que crear?", "Sí, ya existe", "No, hay que crearla"],
  de: ["Gibt es dieses Konto schon, im Browser angemeldet, ohne neues Passwort?", "Ja, es besteht", "Nein, neu anlegen"],
  en: ["Does this account already exist, signed in in the browser, with no password to create?", "Yes, it exists", "No, create it"],
};
const clean = (value, max) => String(value ?? "").trim().slice(0, max);
const list = (value) => (Array.isArray(value) ? value : []);

// The step an agent's browser ask belongs to: the agent step it marked "doing" last, else its first ready open step.
export function askedStep(steps, ask) {
  if (!ask) return null;
  const open = list(steps).filter((step) => step.kind !== "access" && step.owner !== "founder" && !["done", "skipped"].includes(step.state));
  const doing = open.filter((step) => step.state === "doing").sort((a, b) => (b.at || 0) - (a.at || 0));
  return (doing[0] || open.find((step) => step.ready) || null)?.id || null;
}

// The logo picked for the project, when the avatar renderer can read it (inside the project folder).
function ownLogo(project) {
  if (!project?.logoPath || !project.rootPath) return null;
  const relative = path.relative(path.resolve(project.rootPath), path.resolve(project.logoPath));
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative.split(path.sep).join("/") : null;
}

// facts = { secrets: Set(names filled), files: Set(paths present), agents: [{ name, description }], automations: Set(keys), cloudflare: { zones, workers, d1 } | null }
export function detectStep(detect, facts) {
  if (!detect) return false;
  const checks = [];
  if (list(detect.secrets).length) checks.push(detect.secrets.every((name) => facts.secrets.has(name)));
  if (list(detect.files).length) checks.push(detect.files.some((file) => facts.files.has(file)));
  if (detect.agent) checks.push(Boolean(matchAgent(facts.agents, detect.agent)));
  if (detect.automation) checks.push(facts.automations.has(detect.automation));
  if (detect.credential) checks.push(Boolean(facts.credential));
  if (list(detect.urls).length) checks.push(detect.urls.every((url) => facts.urls?.has(url)));
  if (detect.chrome) checks.push(Boolean(facts.chrome));
  if (detect.comments) checks.push(Boolean(facts.comments?.[detect.comments]));
  if (detect.plugin) checks.push(Boolean(facts.plugins?.has(detect.plugin)));
  if (detect.connected) checks.push(Boolean(facts.connected));
  if (detect.account) checks.push(Boolean(facts.account?.ready));
  if (detect.cloudflare) {
    const cf = facts.cloudflare;
    const want = detect.cloudflare;
    checks.push(Boolean(cf) && (!want.zone || cf.zones.includes(want.zone)) && (!want.worker || cf.workers.includes(want.worker)) && (!want.d1 || cf.d1.includes(want.d1)));
  }
  return checks.length > 0 && checks.every(Boolean);
}

function matchAgent(agents, words) {
  const terms = list(Array.isArray(words) ? words : [words]).map((word) => String(word).toLowerCase()).filter(Boolean);
  if (!terms.length) return null;
  return list(agents).find((agent) => {
    const haystack = `${agent.name || ""} ${agent.description || ""}`.toLowerCase();
    return terms.some((term) => haystack.includes(term));
  }) || null;
}

// A network's login in the vault: "INSTAGRAM_ATLAS", "Instagram" or "instagram.com", with its password filled.
const loginsNamed = (entries, network) => list(entries).filter((entry) => new RegExp(`^${network}(?![a-z0-9])`, "i").test(entry.service || "") && list(entry.secrets).includes("password") && !list(entry.missing).includes("password"));

function accessPresent(item, secrets) {
  return list(item.fields).filter((field) => !field.optional).every((field) => secrets.has(field.name));
}

const CATALOG_MARKS = new Set(["hidden", "done"]);
const OPEN_REREAD_MS = 60_000;

export class PlaybookService {
  // deps: project(id), vaultNames(projectId), agents(projectId), automations(profileId), createAutomation, setAutomationEnabled, removeAutomation,
  // startAgent(profileId, input), sendAgent(profileId, id, message), stopAgent(profileId, id), cloudflare(projectId), pendingReviews(projectId),
  // pluginReady(plugin, profileId), offerKey({ plugin, service, profileId, projectId }, value) -> { ok, error }, pluginQuery({ plugin, query, profileId, projectId })
  constructor({ file, catalogDir, deps = {}, now = () => Date.now(), scriptPath = "scripts/noyau-playbook.mjs", timings = {} }) {
    this.store = new SessionStore(file);
    // Per project: playbookId -> "hidden" | "done", how the founder sorted the catalog.
    this.marks = new SessionStore(file.replace(/\.json$/, "") + "-marks.json");
    Object.assign(this, { catalogDir, deps, now, scriptPath, timings: { ...TIMINGS, ...timings } });
    this.books = new Map();
    this.chains = new Map();
    // Question id -> callbacks of agents waiting on its answer (noyau-playbook ask --wait).
    this.waiters = new Map();
  }

  async load() {
    await this.store.load();
    await this.marks.load();
    await this.loadCatalog();
  }

  async loadCatalog() {
    const names = (await fs.readdir(this.catalogDir).catch(() => [])).filter((name) => name.endsWith(".json")).sort();
    const books = new Map();
    for (const name of names) {
      const book = JSON.parse(await fs.readFile(path.join(this.catalogDir, name), "utf8"));
      books.set(book.id, validatePlaybook(book, name.replace(/\.json$/, "")));
    }
    this.books = books;
    return books;
  }

  catalog() {
    return catalogOrder(this.books.values()).map(catalogCard);
  }

  book(id) {
    const book = this.books.get(id);
    if (!book) throw fail("Playbook not found.", 404);
    return book;
  }

  // One run at a time per project: concurrent applies of the same playbook cannot create two runs.
  serial(key, work) {
    const run = (this.chains.get(key) || Promise.resolve()).then(work, work);
    this.chains.set(key, run.catch(() => {}));
    return run;
  }

  marksOf(projectId) {
    return { ...(this.marks.get(projectId) || {}) };
  }

  async setMark(projectId, playbookId, mark) {
    this.book(playbookId);
    if (mark !== null && !CATALOG_MARKS.has(mark)) throw fail("Unknown mark.", 400);
    const marks = this.marksOf(projectId);
    if (mark) marks[playbookId] = mark; else delete marks[playbookId];
    await this.marks.set(projectId, marks);
    return marks;
  }

  runsOf(projectId) {
    return Object.values(this.store.all()).filter((run) => run.projectId === projectId && run.status !== "removed").sort((a, b) => a.startedAt - b.startedAt);
  }

  // The live run an agent works for: a browser ask from that agent then opens the run.
  runOfAgent(sessionId) {
    if (!sessionId) return null;
    return Object.values(this.store.all())
      .filter((run) => (run.status === "active" || run.status === "paused") && Object.values(run.agentIds || {}).includes(sessionId))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0] || null;
  }

  // The agents and rounds that read what other people post (the comments playbook), removed runs included: their
  // conversations keep it.
  commentWork() {
    const runs = Object.values(this.store.all()).filter((run) => this.books.get(run.playbookId)?.panel === "comments");
    return {
      agentIds: runs.flatMap((run) => Object.values(run.agentIds || {})),
      automationIds: runs.flatMap((run) => list(run.created).filter((item) => item.kind === "automation").map((item) => item.id)),
    };
  }

  owned(projectId, runId) {
    const run = this.store.get(runId);
    if (!run || run.projectId !== projectId || run.status === "removed") throw fail("Playbook not found in this project.", 404);
    return run;
  }

  async save(run) {
    await this.dropStaleQuestions(run);
    if (["done", "removed"].includes(run.status) && run.screenGrants) await this.endScreen(run);
    run.updatedAt = this.now();
    await this.store.set(run.id, run);
    return run;
  }

  // A question about a step that has been closed since it was asked no longer matters.
  async dropStaleQuestions(run) {
    const stale = list(run.questions).filter((question) => {
      const step = question.stepId ? run.steps?.[question.stepId] : null;
      // afterClose: asked about a step already closed, knowing that.
      return !question.answer && !question.afterClose && ["done", "skipped"].includes(step?.state);
    });
    for (const question of stale) await this.removeQuestion(run, question);
  }

  // Off every screen and the inbox; the id is kept so that an agent waiting on it is told rather than left with "not found".
  async removeQuestion(run, question) {
    run.questions = list(run.questions).filter((item) => item !== question);
    run.withdrawn = [...list(run.withdrawn), { id: question.id, stepId: question.stepId, question: question.question, options: question.options }].slice(-20);
    // Whoever still holds the question itself (its alert on the computer) sees that nobody waits on it any more.
    question.withdrawn = true;
    this.wake(question.id);
    await Promise.resolve(this.deps.clearQuestion?.(run, question.id)).catch(() => {});
  }

  // The agent takes back a question it no longer needs answered.
  async withdraw(projectId, runId, questionId) {
    return this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      const gone = list(run.withdrawn).find((item) => item.id === questionId);
      if (gone) return { ...gone, answer: null, withdrawn: true };
      const question = this.question(run, questionId);
      if (question.answer) throw fail("This question already has an answer.", 409);
      if (question.kind === "failure") throw fail("Noyau asked this question about a failed step: only the founder answers it.", 403);
      await this.removeQuestion(run, question);
      await this.save(run);
      return { ...run.withdrawn.at(-1), answer: null, withdrawn: true };
    });
  }

  // An agent finds the account already there: the founder says so, and then no password is asked or generated.
  async askExistingAccount(projectId, runId, { agentId } = {}) {
    const run = this.owned(projectId, runId);
    if (!this.book(run.playbookId).form) throw fail("This playbook creates no account.", 409);
    const [question, yes, no] = ACCOUNT_EXISTS[String(run.founderLanguage || "").slice(0, 2)] || ACCOUNT_EXISTS.en;
    return this.ask(projectId, runId, { question, options: [yes, no], agentId, kind: "account" });
  }

  // The project's folder for a playbook that needs one, and what to propose when it has none: where its other agents work.
  folderOf(run, book) {
    const folder = this.deps.project?.(run.projectId)?.rootPath;
    if (folder) return { path: path.resolve(folder), proposals: [] };
    if (!needsFolder(book)) return null;
    const own = path.isAbsolute(this.scriptPath) ? path.dirname(path.dirname(this.scriptPath)) : null;
    // Noyau's own folder is where an agent without a project folder starts: never a proposal.
    const proposals = list(this.deps.brandImages?.roots(run.projectId)).filter((root) => root !== own).slice(0, 4);
    return { path: null, proposals };
  }

  // Idempotent: an active or paused run of the same playbook is resumed, never duplicated.
  // inputs = the before-launch form answers (book.form). Secrets in them never reach the run: the route stores them in the vault.
  async apply(profileId, projectId, playbookId, { settings = {}, inputs, passwordGiven = false } = {}) {
    const book = this.book(playbookId);
    // Resuming needs no answers; a new run of a playbook with a form cannot start without them.
    const form = book.form && inputs !== undefined ? this.checkForm(book, inputs, passwordGiven) : null;
    return this.serial(projectId, () => this.applyNow(profileId, projectId, book, settings, form));
  }

  openRun(projectId, playbookId) { return this.runsOf(projectId).find((run) => run.playbookId === playbookId && run.status !== "done") || null; }

  newRun(profileId, projectId, book, settings) {
    const at = this.now();
    return {
      id: `pbr-${crypto.randomBytes(6).toString("hex")}`, playbookId: book.id, version: book.version || 1, projectId, profileId, status: "active",
      settings: this.cleanSettings(book, settings), gates: {}, steps: Object.fromEntries(book.steps.map((step) => [step.id, { state: "todo", by: null, at: null, note: "" }])),
      access: {}, created: [], agentIds: {}, startedAt: at, updatedAt: at, quizAt: Object.keys(settings || {}).length ? at : null, prereqs: {},
    };
  }

  // Inside serial() only.
  async applyNow(profileId, projectId, book, settings, form = null) {
    const existing = this.openRun(projectId, book.id);
    if (existing) {
      if (form) Object.assign(existing, form);
      if (existing.status === "paused") await this.setPaused(existing, false);
      if (Object.keys(settings || {}).length) { existing.settings = this.cleanSettings(book, settings, existing.settings); existing.quizAt = this.now(); }
      await this.inventory(existing);
      return { run: this.view(existing), resumed: true };
    }
    if (book.form && !form) throw fail("Fill in the form before starting this playbook.");
    const run = { ...this.newRun(profileId, projectId, book, settings), ...(form || {}) };
    await this.inventory(run);
    return { run: this.view(run), resumed: false };
  }

  // Form values for this project, as a proposal: the answers given for another network of this project first (minus the password),
  // else Noyau's preset on the Noyau project, else what the repository says (README, site or repo link, logo).
  async prefill(projectId, playbookId, { language } = {}) {
    const book = this.book(playbookId);
    if (!book.form) throw fail("This playbook has no form.", 404);
    const project = this.deps.project?.(projectId) || {};
    const images = this.deps.brandImages;
    const facts = await projectFacts(project.rootPath || images?.roots(projectId)[0]).catch(() => ({}));
    const logo = images ? await images.defaultSource(projectId) : ownLogo(project) || facts.logo;
    const proposal = prefillAccount({ name: project.name, url: project.url || project.website || facts.url, description: project.description || facts.description, logo }, { language });
    const previous = Object.values(this.store.all()).filter((run) => run.projectId === projectId && run.inputs).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const same = previous.find((run) => run.playbookId === playbookId);
    const remembered = same?.inputs || previous[0]?.inputs || null;
    const values = remembered ? { ...proposal, ...remembered } : proposal;
    // Whether the account exists is said for one network only.
    if (!same) delete values.account;
    const found = images ? await images.locate(projectId, proposal.avatar) : null;
    if (remembered && images) {
      // An earlier answer that is gone, or that fell back to Noyau's logo, gives way to the project's own.
      const kept = await images.locate(projectId, values.avatar);
      if (!kept || kept.isNoyauLogo) values.avatar = proposal.avatar;
      if (values.banner && !await images.locate(projectId, values.banner)) values.banner = "";
    }
    return { values, proposal: { avatar: proposal.avatar, isNoyauLogo: images ? Boolean(found?.isNoyauLogo) : !logo }, vaultName: vaultName(book.form.network, values.brand), from: remembered ? { playbookId: (same || previous[0]).playbookId } : null };
  }

  checkForm(book, inputs, passwordGiven = false) {
    const { values, secrets, errors, ok } = validateAccountForm(inputs || {});
    if (!ok) throw Object.assign(fail(Object.values(errors)[0]), { fields: errors });
    const source = secrets.password || passwordGiven ? "founder" : values.account === "existing" ? "existing" : "generate";
    return { inputs: values, credential: { name: vaultName(book.form.network, values.brand), source } };
  }

  cleanSettings(book, input = {}, previous = {}) {
    const out = { ...previous };
    for (const setting of list(book.settings)) {
      const fallback = setting.recommend ?? setting.default;
      const value = Object.hasOwn(input, setting.id) ? input[setting.id] : out[setting.id] ?? fallback;
      if (setting.type === "multi") {
        const ticked = list(setting.options).map((option) => option.id).filter((id) => list(value).includes(id));
        out[setting.id] = ticked.length ? ticked : list(fallback);
      } else if (setting.type === "choice") out[setting.id] = list(setting.options).some((option) => option.id === value) ? value : fallback;
      else if (setting.type === "number") out[setting.id] = Math.min(setting.max ?? 1e6, Math.max(setting.min ?? 0, Number(value) || setting.default || 0));
      else if (setting.type === "list") out[setting.id] = list(value).map((item) => clean(item, 80)).filter(Boolean).slice(0, 50);
      else out[setting.id] = clean(value, 500);
    }
    return out;
  }

  async facts(run) {
    const project = this.deps.project?.(run.projectId) || null;
    const book = this.book(run.playbookId);
    const vault = await Promise.resolve(this.deps.vaultNames?.(run.projectId)).catch(() => null);
    const secrets = new Set();
    const usable = new Set();
    for (const entry of list(vault?.entries)) {
      for (const name of list(entry.secrets)) if (!list(entry.missing).includes(name)) { secrets.add(name); if (!list(entry.waiting).includes(name)) usable.add(name); }
      for (const name of list(entry.files)) secrets.add(name);
    }
    const files = new Set();
    const wanted = new Set([...book.steps, ...list(book.prerequisites)].flatMap((item) => list(item.detect?.files)));
    if (project?.rootPath) {
      const root = path.resolve(project.rootPath);
      await Promise.all([...wanted].map(async (file) => {
        const target = path.resolve(root, file);
        if (target !== root && !target.startsWith(root + path.sep)) return;
        if (await fs.stat(target).then(() => true, () => false)) files.add(file);
      }));
    }
    const agents = list(await Promise.resolve(this.deps.agents?.(run.projectId)).catch(() => []));
    const automations = new Set(run.created.filter((item) => item.kind === "automation" && item.live !== false).map((item) => item.key));
    const cloudflare = [...book.steps, ...list(book.prerequisites)].some((item) => item.detect?.cloudflare) ? await Promise.resolve(this.deps.cloudflare?.(run.projectId)).catch(() => null) : null;
    // fill-secret --generate (or the browser "Save to vault" sheet) names the entry after the account (service = INSTAGRAM_NOYAU) and hold a password value.
    const credential = Boolean(run.credential?.name) && list(vault?.entries).some((entry) => entry.service === run.credential.name && list(entry.secrets).includes("password") && !list(entry.missing).includes("password"));
    const account = book.account ? await this.linkedAccount(run, vault) : null;
    const urls = await this.urlFacts(book);
    const plugins = new Set([...book.steps, ...list(book.prerequisites)].map((item) => item.detect?.plugin).filter((id) => id && this.deps.pluginReady?.(id, run.profileId)));
    const connected = plan(book, run.settings).access.filter((item) => item.create).every((item) => run.access[item.id]?.linked);
    const waiting = new Set([...secrets].filter((name) => !usable.has(name)));
    return { hasFolder: Boolean(project?.rootPath), secrets, waiting, files, agents, automations, cloudflare, credential, chrome: this.chromeReady(run), account, urls, plugins, connected, entries: list(vault?.entries), comments: this.deps.commentFacts?.(run.projectId) || null };
  }

  // The vault login an agent may type for a network: the one of its account playbook, else the only one with its name. Two are the founder's to tell apart.
  loginOf(projectId, network, entries) {
    const named = loginsNamed(entries, network);
    const made = this.runsOf(projectId).filter((run) => this.books.get(run.playbookId)?.form?.network === network).map((run) => run.credential?.name);
    return (named.find((entry) => made.includes(entry.service)) || (named.length === 1 ? named[0] : null))?.service || null;
  }

  // [{ network, entry, hosts }]: the logins the agent creating this access's key may type, each on its own site.
  loginsFor(projectId, item, entries) {
    if (!item.vaultLogin) return [];
    return Object.entries(accessService(item.create).signIn).map(([network, hosts]) => ({ network, entry: this.loginOf(projectId, network, entries), hosts })).filter((login) => login.entry);
  }

  async accessLogins(projectId, runId, accessId) {
    const vault = await this.deps.vaultNames?.(projectId);
    return this.loginsFor(projectId, this.accessItem(projectId, runId, accessId).item, list(vault?.entries));
  }

  // Networks a question of this playbook offers and the project already has an account on: made by its account playbook, or its login saved.
  readyNetworks(run, book, entries) {
    const options = list(book.settings).filter((setting) => setting.type === "multi").flatMap((setting) => list(setting.options).map((option) => option.id));
    if (!options.length) return [];
    const made = (network) => this.runsOf(run.projectId).some((item) => this.books.get(item.playbookId)?.form?.network === network && (item.status === "done" || item.steps?.signup?.state === "done"));
    return options.filter((network) => NETWORKS[network] && (made(network) || loginsNamed(entries, network).length > 0));
  }

  // A run being opened: what the vault and the other playbooks gained since it was last read shows without "Check again".
  async show(projectId, runId) {
    const run = this.owned(projectId, runId);
    if (run.status !== "removed" && this.now() - (run.inventoryAt || 0) > OPEN_REREAD_MS) await this.serial(projectId, () => this.inventory(run));
    return this.view(run);
  }

  // The vault changed (a deposit, an unlock): the open runs of the project read it again.
  vaultChanged(projectId) {
    return this.serial(projectId, async () => {
      for (const run of this.runsOf(projectId).filter((item) => item.status !== "done")) await this.inventory(run);
    });
  }

  // Playbooks to show first: this project has one of their accounts (made by a playbook, or its login in the vault) and none of their keys.
  async suggested(projectId) {
    const books = [...this.books.values()].filter((book) => book.suggest);
    if (!books.length) return [];
    const runs = this.runsOf(projectId);
    const entries = list((await Promise.resolve(this.deps.vaultNames?.(projectId)).catch(() => null))?.entries);
    const secrets = new Set(entries.flatMap((entry) => list(entry.secrets).filter((name) => !list(entry.missing).includes(name))));
    const hasAccount = (network) => loginsNamed(entries, network).length > 0 || runs.some((run) => run.status === "done" && this.books.get(run.playbookId)?.form?.network === network);
    return books.filter((book) => !runs.some((run) => run.playbookId === book.id) && !list(book.access).some((item) => accessPresent(item, secrets)) && book.suggest.accounts.some(hasAccount)).map((book) => book.id);
  }

  // Gives a checked key to the plugin this playbook connects, for this project only. null: nothing to connect here.
  linker(projectId, runId, accessId) {
    const { run, item } = this.accessItem(projectId, runId, accessId);
    const { connects } = this.book(run.playbookId);
    if (!connects || !item.create) return null;
    return async (value) => {
      const { ok, error, code } = await Promise.resolve(this.deps.offerKey?.({ plugin: connects.plugin, service: item.create, profileId: run.profileId, projectId }, value)).catch(() => null) || {};
      return { linked: Boolean(ok), linkError: ok ? null : clean(error, 300) || null, linkCode: ok ? null : code || null };
    };
  }

  // The plugin of this playbook did not take the key of this access.
  needsLink(projectId, runId, accessId) {
    const run = this.runsOf(projectId).find((item) => item.id === runId);
    return run?.access[accessId]?.linked === false;
  }

  // The founder allowed an agent's connection request: the runs that wait for this key in this plugin have it.
  keyConnected({ projectId, plugin, service }) {
    return this.serial(projectId, async () => {
      for (const run of this.runsOf(projectId).filter((item) => this.books.get(item.playbookId)?.connects?.plugin === plugin)) {
        const item = list(this.book(run.playbookId).access).find((entry) => entry.create === service);
        if (!item || !run.access[item.id]?.present) continue;
        Object.assign(run.access[item.id], { linked: true, linkError: null, linkCode: null });
        await this.inventory(run);
      }
    });
  }

  // What an agent needs to finish and check the connection: names and facts, never a value.
  async connections(projectId, runId) {
    const run = this.owned(projectId, runId);
    const book = this.book(run.playbookId);
    if (!book.connects) throw fail("This playbook connects no plugin.", 404);
    const { plugin, name, query } = book.connects;
    const { entries } = await this.facts(run);
    const keys = plan(book, run.settings).access.filter((item) => item.create).map((item) => {
      const { field } = accessService(item.create);
      const { ok = null, label = null, linked = false, linkError = null } = run.access[item.id] || {};
      const holder = entries.find((entry) => list(entry.secrets).includes(field) && !list(entry.missing).includes(field));
      return { service: item.create, title: item.service, entry: holder?.service || null, field, ok, label, linked, linkError };
    });
    const isReady = Boolean(this.deps.pluginReady?.(plugin, run.profileId));
    const read = isReady ? await Promise.resolve(this.deps.pluginQuery?.({ plugin, query, profileId: run.profileId, projectId })).catch((error) => ({ error: clean(error.message, 200) })) : null;
    return { plugin, name, isReady, keys, accounts: list(read?.accounts), error: read?.error || null };
  }

  // The brand account an account playbook (book.account) made for this project: its run, its vault login, its images.
  // Ready once that run is done or its login is in the vault; a content playbook then never asks for the account again.
  async linkedAccount(run, vault = undefined) {
    const book = this.book(run.playbookId);
    const accountBook = book.account ? this.books.get(book.account) : null;
    const network = accountBook?.form?.network;
    if (!network) return null;
    const runs = this.runsOf(run.projectId).filter((item) => item.playbookId === accountBook.id && item.inputs);
    const source = runs.find((item) => item.status === "done") || runs.at(-1) || null;
    const names = vault === undefined ? await Promise.resolve(this.deps.vaultNames?.(run.projectId)).catch(() => null) : vault;
    const entries = list(names?.entries);
    const prefix = `${network.toUpperCase()}_`;
    const login = entries.find((entry) => entry.service === source?.credential?.name) || entries.find((entry) => String(entry.service || "").toUpperCase().startsWith(prefix));
    const project = this.deps.project?.(run.projectId) || null;
    const folder = path.join(".noyau", "social", network);
    const roots = this.deps.brandImages?.roots(run.projectId) || [project?.rootPath].filter(Boolean);
    const images = (await Promise.all(roots.map((root) => fs.stat(path.join(root, folder)).then((stat) => stat.isDirectory(), () => false)))).some(Boolean);
    const made = source ? accountPlan(network, source.inputs) : null;
    const report = source ? Object.values(source.steps || {}).filter((step) => step.state === "done" && step.note).sort((a, b) => (b.at || 0) - (a.at || 0))[0]?.note || "" : "";
    return {
      network, label: NETWORKS[network]?.label || network, playbookId: accountBook.id, runId: source?.id || null, status: source?.status || null,
      brand: made?.brand || null, handles: made?.handles || [], profileUrl: made?.profileUrl || null, login: login?.service || null,
      images: images ? folder : null, report: clean(report, 300), ready: source?.status === "done" || Boolean(login),
    };
  }

  // Before asking anything: what already exists is checked off. Never undoes a step a person or an agent did.
  async inventory(run) {
    this.upgrade(run, this.book(run.playbookId));
    await this.takeStock(run);
    await this.save(run);
    return run;
  }

  // On the given run only: nothing is saved, and no agent is told anything.
  async takeStock(run) {
    const book = this.book(run.playbookId);
    const facts = await this.facts(run);
    const at = this.now();
    const shaped = plan(book, run.settings);
    if (facts.account) run.account = facts.account;
    run.prereqs = Object.fromEntries(list(book.prerequisites).map((item) => [item.id, Boolean(run.confirmed?.[item.id] || detectStep(item.detect, facts))]));
    for (const item of list(book.access)) {
      const present = accessPresent(item, facts.secrets);
      const current = run.access[item.id] || {};
      // A token that just appeared is unchecked (null), not failed; a failed check stays failed until re-verified.
      // In the vault's inbox: saved, and unusable until the founder unlocks.
      const pending = present && list(item.fields).some((field) => !field.optional && facts.waiting.has(field.name));
      run.access[item.id] = { ...current, present, pending, ok: present && current.present ? current.ok ?? null : null, ...(item.vaultLogin ? { logins: this.loginsFor(run.projectId, item, facts.entries).map((login) => login.entry) } : {}) };
    }
    const isKeptElsewhere = run.credential?.source === "existing";
    for (const step of book.steps) {
      const state = run.steps[step.id] ||= { state: "todo", by: null, at: null, note: "" };
      // The founder's existing account: there is no login to put in the vault.
      if (step.detect?.credential && state.state !== "done") {
        if (isKeptElsewhere && !facts.credential) { if (state.state !== "skipped") Object.assign(state, { state: "skipped", by: "founder", at, elsewhere: true }); continue; }
        if (state.elsewhere) { Object.assign(state, { state: "todo", by: null, at: null }); delete state.elsewhere; }
      }
      if (state.state === "done" || state.state === "skipped") continue;
      const accessDone = step.access ? run.access[step.access]?.present && !run.access[step.access].pending && run.access[step.access].ok !== false : false;
      if (accessDone || detectStep(step.detect, facts)) Object.assign(state, { state: "done", by: "inventory", at });
    }
    run.inventoryAt = at;
    run.readyNetworks = this.readyNetworks(run, book, facts.entries);
    if (isOver(run, shaped.steps) && run.status === "active") run.status = "done";
    return run;
  }

  detects(detect, facts) { return detectStep(detect, facts); }

  gateOf(run, step) { return gateOf(run, step); }

  ready(run, step) { return ready(run, step); }

  owner(run, step) { return ownerOf(run, step); }

  // The browser is checked live: a setting or a pairing made in Settings shows at once, with no inventory in between.
  view(run) {
    const book = this.book(run.playbookId);
    const chrome = list(book.prerequisites).filter((item) => item.detect?.chrome);
    const view = chrome.length ? runView(book, { ...run, prereqs: { ...run.prereqs, ...Object.fromEntries(chrome.map((item) => [item.id, this.chromeReady(run)])) } }) : runView(book, run);
    const folder = this.folderOf(run, book);
    if (folder) view.folder = folder;
    if (chrome.length) Object.assign(view, this.browserState(run));
    // A site an agent of the run waits to have allowed in Chrome is the founder's turn too.
    const sites = run.status === "active" || run.status === "paused" ? list(this.deps.sitesWaiting?.(run)) : [];
    return sites.length ? { ...view, founder: { ...view.founder, left: (view.founder?.left || 0) + sites.length, sites } } : view;
  }

  browserUse(run) {
    return browserUse({ choice: run.browser, screenReady: Boolean(this.deps.screen?.status(run.profileId).ready), chromePaired: Boolean(this.deps.chromeConnected?.(run.profileId, run.projectId)) });
  }

  // What the start screen says: the browser that will be used, and when there is none, why.
  browserState(run) {
    const use = this.browserUse(run);
    const screen = this.deps.screen?.status(run.profileId) || { ready: false };
    const state = { browserUse: use, chromePaired: Boolean(this.deps.chromeConnected?.(run.profileId, run.projectId)) };
    if (!screen.ready) state.screenBlocked = { reason: screen.reason || "unavailable", message: screen.message || "" };
    const holder = use === "screen" && run.status === "active" ? this.deps.screen.holder?.() : null;
    if (holder && !Object.values(run.agentIds || {}).includes(holder.sessionId)) state.screenWaits = { name: holder.name };
    // A paired browser that no longer answers is named on the card.
    const silent = use ? null : this.deps.chromeSilent?.(run.profileId);
    if (silent) state.chromeSilent = { name: silent.name, seenAt: silent.seenAt };
    return state;
  }

  chromeReady(run) {
    return Boolean(this.browserUse(run));
  }

  // Launch's own check: full control must really answer now, else the paired Chrome takes over, else it is refused.
  async launchBrowser(run, book) {
    let use = this.browserUse(run);
    let message = "";
    if (use === "screen") {
      const probe = await this.deps.screen.probe();
      if (!probe.ok) {
        message = `Computer control did not answer: ${probe.message} `;
        use = this.deps.chromeConnected?.(run.profileId, run.projectId) ? "chrome" : null;
      }
    }
    if (!use && needsBrowser(book)) throw Object.assign(fail(`${message}${this.deps.chromeSilent?.(run.profileId)?.notice || NO_BROWSER}`, 409), { code: "no-browser" });
    return use;
  }

  // The rules of the browser this run was launched with.
  browserRules(run) {
    return (run.launchMode || this.browserUse(run)) === "screen" ? SCREEN_BROWSER_RULES : `${CHROME_RULES}\n${SCREEN_FALLBACK}`;
  }

  /** The project's latest run of the playbook that owns this panel, or null. */
  panelRun(projectId, panel) {
    return this.runsOf(projectId).filter((run) => run.status !== "removed" && this.books.get(run.playbookId)?.panel === panel).sort((a, b) => b.startedAt - a.startedAt)[0] || null;
  }

  /** What waits on this profile across its runs in progress: the sidebar's Playbooks badge. */
  attention(profileId) {
    const runs = Object.values(this.store.all()).filter((run) => run.profileId === profileId && ["active", "paused"].includes(run.status));
    return { left: runs.reduce((sum, run) => { try { return sum + (this.view(run).founder?.left || 0); } catch { return sum; } }, 0), runs: runs.length };
  }

  runs(projectId) {
    return this.runsOf(projectId).map((run) => this.view(run));
  }

  async setStep(projectId, runId, stepId, { state, note, by = "founder", proof } = {}) {
    if (!STEP_STATES.includes(state)) throw fail("Unknown step state.");
    return this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      const book = this.book(run.playbookId);
      const shaped = plan(book, run.settings);
      const step = shaped.steps.find((item) => item.id === stepId);
      if (!step) throw fail("Step not found (or removed by your answers).", 404);
      if (run.status !== "active" && by === "agent") throw fail("This playbook is paused. Wait for it to resume.", 409);
      // An agent cannot close a step it does not own, nor skip the founder's validation.
      if (by === "agent") {
        if (this.owner(run, step) !== "agent") throw fail("This step belongs to the founder: it is in their \"For you to do\" list.", 403);
        if (state === "done" && this.gateOf(run, step) === "approve") state = "waiting";
        if (state === "skipped") throw fail("Only the founder can skip a step.", 403);
      }
      const before = run.steps[stepId]?.state || "todo";
      // A step is done only when its check passes: the agent proves it, the founder's word is theirs to give.
      let proved = null;
      if (by === "agent" && state === "done") {
        this.assertValuesGiven(run, shaped.steps, stepId);
        proved = await this.verifyProof(run, step, proof ?? note, await this.facts(run));
        if (!proved.ok) throw fail(`Not done: ${proved.reason}. Fix it, or report the step as failed.`, 409);
      }
      if (by === "agent") this.markActed(run);
      Object.assign(run.steps[stepId] ||= {}, { state, by, at: this.now(), note: note === undefined ? run.steps[stepId]?.note || "" : clean(note, MAX_NOTE) });
      if (proved) run.steps[stepId].proof = { kind: proved.kind, ...(proved.value ? { value: clean(proved.value, 300) } : {}) };
      if (state === "failed") await this.recordFailure(run, step, note);
      else if (state === "done" || state === "todo") Object.assign(run.steps[stepId], { attempts: 0, hint: undefined, checkFail: undefined });
      if (isOver(run, shaped.steps)) run.status = "done";
      else if (run.status === "done") run.status = "active";
      await this.save(run);
      // A step the founder drops (or takes back) changes the agent's plan: it hears it in its conversation.
      if (by === "founder" && (state === "skipped") !== (before === "skipped")) {
        const title = `"${pick(step.title, String(run.founderLanguage || "en").slice(0, 2))}" (${step.id})`;
        void this.tellAgents(run, state === "skipped"
          ? `[Noyau] The founder skipped the step ${title} of run ${run.id}: do not do it. Re-read the steps with noyau-playbook and go on with the next one.`
          : `[Noyau] The founder put the step ${title} of run ${run.id} back: do it when its turn comes (noyau-playbook status ${run.id}).`);
      }
      return this.view(run);
    });
  }

  async update(projectId, runId, input = {}) {
    return this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      const book = this.book(run.playbookId);
      if (input.gates && typeof input.gates === "object") {
        for (const [stepId, gate] of Object.entries(input.gates)) {
          const step = book.steps.find((item) => item.id === stepId);
          if (!step || step.kind !== "auto") throw fail(`Step "${stepId}" cannot be configured.`);
          if (!GATES.includes(gate)) throw fail("Unknown setting (auto, approve, manual).");
          run.gates[stepId] = gate;
        }
      }
      // Replaying the quiz keeps every step state: a step that comes back finds its progress intact.
      if (input.settings && typeof input.settings === "object") {
        const before = JSON.stringify(run.settings || {});
        run.settings = this.cleanSettings(book, input.settings, run.settings); run.quizAt = this.now();
        if (run.launchedAt && JSON.stringify(run.settings) !== before) void this.tellAgents(run, `[Noyau] The founder changed their answers for run ${run.id}: steps may have been added or removed. Re-read the steps with noyau-playbook status ${run.id} before going on.`);
      }
      if (input.prerequisites && typeof input.prerequisites === "object") {
        run.confirmed ||= {};
        for (const [id, met] of Object.entries(input.prerequisites)) if (list(book.prerequisites).some((item) => item.id === id)) run.confirmed[id] = Boolean(met);
      }
      if (BROWSER_CHOICES.includes(input.browser)) {
        if (input.browser === "auto") delete run.browser; else run.browser = input.browser;
      }
      if (input.status === "paused" || input.status === "active") await this.setPaused(run, input.status === "paused");
      if (run.status === "done" && !isOver(run, plan(book, run.settings).steps)) run.status = "active";
      await this.inventory(run);
      return this.view(run);
    });
  }

  // An agent that moves on after an answer has acted on it: the founder can no longer take it back.
  markActed(run) {
    for (const question of list(run.questions)) if (question.answer && !question.actedAt) question.actedAt = this.now();
  }

  defaultOptions(run) {
    return YES_NO[String(run.founderLanguage || "").slice(0, 2)] || YES_NO.en;
  }

  question(run, questionId) {
    const question = list(run.questions).find((item) => item.id === questionId);
    if (!question) throw fail("Question not found in this run.", 404);
    return question;
  }

  // A yes/no or a choice for the founder: a card on the run, a notification, an answer the agent can wait on.
  // Asking the same open question again returns it instead of a duplicate.
  async ask(projectId, runId, { question, options, stepId, agentId, kind } = {}) {
    const text = clean(question, MAX_QUESTION);
    if (!text) throw fail("Write the question for the founder.");
    const choices = [...new Set(list(options).map((option) => clean(option, MAX_OPTION)).filter(Boolean))].slice(0, MAX_OPTIONS);
    if (list(options).length && choices.length < 2) throw fail("Give at least two options, or none for yes / no.");
    const result = await this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      if (run.status !== "active") throw fail("This playbook is paused. Wait for it to resume.", 409);
      const step = stepId ? plan(this.book(run.playbookId), run.settings).steps.find((item) => item.id === stepId) : null;
      if (stepId && !step) throw fail("Step not found (or removed by your answers).", 404);
      run.questions ||= [];
      const open = run.questions.find((item) => !item.answer && item.question === text && (item.stepId || null) === (stepId || null));
      if (open) return { question: open, run, created: false };
      this.markActed(run);
      const item = { id: `pbq-${crypto.randomBytes(5).toString("hex")}`, stepId: stepId || null, question: text, options: choices.length ? choices : this.defaultOptions(run), by: agentId || null, askedAt: this.now(), answer: null, actedAt: null, ...(kind ? { kind } : {}), ...(step && ["done", "skipped"].includes(run.steps[step.id]?.state) ? { afterClose: true } : {}) };
      run.questions.push(item);
      await this.save(run);
      return { question: item, run, created: true };
    });
    if (result.created) await Promise.resolve(this.deps.notifyQuestion?.(result.run, result.question)).catch(() => {});
    return { question: result.question, run: this.view(result.run) };
  }

  // The agent's side: the question with its answer, waiting up to waitMs for one.
  async questionStatus(projectId, runId, questionId, { waitMs = 0 } = {}) {
    const current = () => {
      const run = this.owned(projectId, runId);
      const gone = list(run.withdrawn).find((item) => item.id === questionId);
      return gone ? { ...gone, answer: null, withdrawn: true } : this.question(run, questionId);
    };
    const question = current();
    if (question.answer || question.withdrawn || waitMs <= 0) return question;
    await new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.waiters.get(questionId)?.delete(done); resolve(); };
      const timer = setTimeout(done, waitMs);
      if (!this.waiters.has(questionId)) this.waiters.set(questionId, new Set());
      this.waiters.get(questionId).add(done);
    });
    return current();
  }

  wake(questionId) {
    for (const done of [...(this.waiters.get(questionId) || [])]) done();
    this.waiters.delete(questionId);
  }

  // The founder's answer: an option, or their own words. It goes to the agent's conversation at once.
  async answer(projectId, runId, questionId, { option, text } = {}) {
    const { run, question } = await this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      const question = this.question(run, questionId);
      if (question.answer) throw fail("This question already has an answer.", 409);
      const chosen = clean(option, MAX_OPTION);
      const words = clean(text, MAX_ANSWER_TEXT);
      if (chosen && !question.options.includes(chosen)) throw fail("Unknown option.");
      if (!chosen && !words) throw fail("Pick an option or write an answer.");
      question.answer = { option: chosen || null, text: words || null, at: this.now() };
      question.actedAt = null;
      await this.save(run);
      if (question.kind === "failure") await this.settleFailure(run, question, question.answer);
      if (question.kind === "account" && question.answer.option === question.options[0] && run.credential) {
        question.previousSource = run.credential.source;
        run.credential.source = "existing";
        await this.inventory(run);
      }
      return { run, question };
    });
    this.wake(questionId);
    this.deps.onAnswered?.(run, question);
    const said = question.answer.option ? `'${question.answer.option}'${question.answer.text ? ` (${question.answer.text})` : ""}` : `'${question.answer.text}'`;
    void this.tellAsker(run, question, `[Noyau] The founder answered ${said} to: ${question.question}`);
    return this.view(run);
  }

  // Taking an answer back is possible until the agent moved on (a step, a new question).
  async undoAnswer(projectId, runId, questionId) {
    const { run, question, previous } = await this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      const question = this.question(run, questionId);
      if (!question.answer) throw fail("This question has no answer to take back.", 409);
      if (question.actedAt) throw fail("The agent has already acted on this answer.", 409);
      const previous = question.answer;
      question.answer = null;
      if (question.previousSource) {
        run.credential.source = question.previousSource;
        delete question.previousSource;
        await this.inventory(run);
      } else await this.save(run);
      return { run, question, previous };
    });
    void this.tellAsker(run, question, `[Noyau] The founder took back their answer '${previous.option || previous.text}' to: ${question.question}\nDo not act on it. Wait for the new answer: node ${this.scriptPath} question ${run.id} ${question.id} --wait`);
    return this.view(run);
  }

  // The agent that asked, else every agent of the run.
  async tellAsker(run, question, message) {
    if (question.by) {
      try { await this.deps.sendAgent?.(run.profileId, question.by, message); return 1; } catch { /* agent gone: the others hear it */ }
    }
    return this.tellAgents(run, message);
  }

  // One message to each of the run's agents; an agent that cannot be reached is skipped. Returns how many got it.
  async tellAgents(run, message) {
    let sent = 0;
    for (const id of new Set(Object.values(run.agentIds || {}))) {
      try { await this.deps.sendAgent?.(run.profileId, id, message); sent += 1; } catch { /* stopped or removed agent */ }
    }
    return sent;
  }

  // "Resume agent": an idle run agent is asked to pick the run back up.
  async nudge(projectId, runId) {
    const run = this.owned(projectId, runId);
    if (run.status === "paused") throw fail("This playbook is paused: resume it first.", 409);
    if (!Object.keys(run.agentIds || {}).length) throw fail("No agent works on this playbook yet: start the agents first.", 409);
    const sent = await this.tellAgents(run, NUDGE_MESSAGE);
    if (!sent) throw fail("The agent could not be reached. Open its conversation to restart it.", 502);
    return { sent, run: this.view(run) };
  }

  // Pause: the run's automations stop firing and agents get no new brief. Resume re-enables only what the run created.
  async setPaused(run, paused) {
    if (!RUN_STATES.includes(run.status) || run.status === "removed") return;
    if (run.status === "done" && !paused) return;
    run.status = paused ? "paused" : "active";
    for (const item of run.created.filter((entry) => entry.kind === "automation" && entry.live !== false)) {
      await Promise.resolve(this.deps.setAutomationEnabled?.(run.profileId, item.id, !paused)).catch(() => {});
    }
  }

  async remove(projectId, runId, { keep = true } = {}) {
    return this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      const removed = [];
      if (!keep) {
        for (const item of run.created) {
          if (item.kind === "automation" && item.live !== false) { await Promise.resolve(this.deps.removeAutomation?.(run.profileId, item.id)).catch(() => {}); removed.push(item); }
          if (item.kind === "agent") { await Promise.resolve(this.deps.stopAgent?.(run.profileId, item.id)).catch(() => {}); removed.push(item); }
        }
      } else {
        for (const item of run.created.filter((entry) => entry.kind === "automation" && entry.live !== false)) await Promise.resolve(this.deps.setAutomationEnabled?.(run.profileId, item.id, false)).catch(() => {});
      }
      run.status = "removed";
      run.removedAt = this.now();
      run.kept = Boolean(keep);
      await this.save(run);
      const book = this.book(run.playbookId);
      return { ok: true, removed, revoke: list(book.access).filter((item) => run.access[item.id]?.present).map((item) => ({ id: item.id, service: item.service, revokeUrl: item.revokeUrl || null, fields: list(item.fields).filter((field) => !field.shared).map((field) => field.name) })) };
    });
  }

  async recordAccess(projectId, runId, accessId, result) {
    return this.serial(projectId, async () => {
      const run = this.owned(projectId, runId);
      const item = list(this.book(run.playbookId).access).find((entry) => entry.id === accessId);
      if (!item) throw fail("Access not found in this playbook.", 404);
      run.access[accessId] = { present: true, ok: Boolean(result.ok), label: result.ok ? clean(result.label, 200) : null, error: result.ok ? null : clean(result.error, 300), formatOnly: Boolean(result.formatOnly), checkedAt: this.now(), ...(result.linked === undefined ? {} : { linked: result.linked, linkError: result.linkError || null, linkCode: result.linkCode || null }) };
      await this.save(run);
      await this.inventory(run);
      return this.view(run);
    });
  }

  accessItem(projectId, runId, accessId) {
    const run = this.owned(projectId, runId);
    const item = list(this.book(run.playbookId).access).find((entry) => entry.id === accessId);
    if (!item) throw fail("Access not found in this playbook.", 404);
    return { run, item };
  }

  // Sends the brief to the first of these agents that can be written to; null when none can.
  // onScreen: an agent is given the screen just before its brief, and only the one that takes it keeps it. One the person
  // stopped is passed over.
  async briefFirst(run, agents, brief, onScreen = false) {
    for (const agent of agents) {
      const grant = onScreen ? await this.deps.screen.allow(agent.id, run.id) : null;
      if (onScreen && !grant) continue;
      try {
        await this.deps.sendAgent?.(run.profileId, agent.id, brief);
        if (grant?.given) this.recordScreen(run, agent.id);
        return agent;
      } catch (error) {
        if (grant?.given) await this.deps.screen.takeBack(agent.id, run.id);
        if (![403, 404].includes(error?.statusCode)) throw error;
      }
    }
    return null;
  }

  recordScreen(run, agentId) {
    run.screenGrants = [...new Set([...list(run.screenGrants), agentId])];
  }

  // What Launch gave ends with the run. An agent another run still has on the screen keeps it until that one ends.
  async endScreen(run) {
    const granted = list(run.screenGrants);
    delete run.screenGrants;
    for (const id of granted) {
      const heir = Object.values(this.store.all()).find((other) => other.id !== run.id && ["active", "paused"].includes(other.status) && other.launchMode === "screen" && Object.values(other.agentIds || {}).includes(id));
      if (!heir) await this.deps.screen?.takeBack(id, run.id);
      else if (await this.deps.screen?.handOver(id, run.id, heir.id)) {
        this.recordScreen(heir, id);
        await this.store.set(heir.id, heir);
      }
    }
  }

  missingAccess(run, book) {
    return plan(book, run.settings).access.filter((item) => !item.optional && !agentSetupPending(run, item) && !(run.access[item.id]?.present && run.access[item.id]?.ok !== false));
  }

  lacksFolder(book, project) { return needsFolder(book) && !project?.rootPath; }

  // Its agents work in the person's browser, or on this computer's screen.
  opensBrowser(run, book) { return needsBrowser(book) || plan(book, run.settings).access.some((item) => item.setup && agentSetupPending(run, item)); }

  // The agents a role's brief is offered to, in order: the one already on this run, else the one whose name fits.
  candidatesFor(run, role, agents) {
    const recorded = run.agentIds[role.role];
    const candidates = agents.filter((agent) => recorded && (agent.id === recorded || agent.sessionId === recorded));
    for (const agent of agents) if (!candidates.includes(agent) && matchAgent([agent], role.match)) candidates.push(agent);
    return candidates;
  }

  // Team and automations, once the access session is complete. Idempotent: an agent or automation already recorded is reused.
  async launch(projectId, runId, options = {}) { return this.serial(projectId, () => this.launchNow(projectId, runId, options)); }

  // Inside serial() only.
  async launchNow(projectId, runId, { founderLanguage } = {}) {
    const run = this.owned(projectId, runId);
    if (/^[a-z]{2}(?:-[A-Z]{2})?$/.test(String(founderLanguage || ""))) run.founderLanguage = founderLanguage;
    if (run.status !== "active") throw fail("Reprends le playbook avant de le lancer.", 409);
    const book = this.book(run.playbookId);
    const project = this.deps.project?.(projectId) || null;
    const missing = this.missingAccess(run, book);
    if (missing.length) throw fail(`Access session incomplete: ${missing.map((item) => item.service).join(", ")}.`, 409);
    if (this.lacksFolder(book, project)) throw Object.assign(fail(NO_FOLDER, 409), { code: "no-folder" });
    const usesBrowser = this.opensBrowser(run, book);
    if (usesBrowser) run.launchMode = await this.launchBrowser(run, book);
    // Full control: the agents this launch briefs or starts, and only these, may use the screen until the run ends.
    const onScreen = usesBrowser && run.launchMode === "screen";
    const agents = list(await Promise.resolve(this.deps.agents?.(projectId)).catch(() => []));
    const briefed = [];
    for (const role of list(book.agents)) {
      const brief = this.brief(run, book, role);
      // A stopped agent, or another member's, stays listed: the next one is tried.
      const reused = await this.briefFirst(run, this.candidatesFor(run, role, agents), brief, onScreen);
      if (reused) {
        run.agentIds[role.role] = reused.id;
        briefed.push({ role: role.role, id: reused.id, name: reused.name, reused: true });
        continue;
      }
      const name = clean(role.name || `${pick(book.title)} · ${pick(role.title) || role.role}`, 60);
      const started = await this.deps.startAgent?.(run.profileId, { prompt: brief, project: projectId, name, ...(onScreen ? { screenControl: true } : {}) });
      const id = started?.thread?.id;
      if (id) {
        if (onScreen) {
          await this.deps.screen.mark(id, run.id);
          this.recordScreen(run, id);
        }
        run.agentIds[role.role] = id;
        run.created.push({ kind: "agent", id, key: role.role, label: name, at: this.now() });
        briefed.push({ role: role.role, id, name, reused: false });
      }
    }
    const existing = new Set(list(await Promise.resolve(this.deps.automations?.(run.profileId)).catch(() => [])).map((task) => task.id));
    for (const auto of list(book.automations)) {
      const recorded = run.created.find((item) => item.kind === "automation" && item.key === auto.key && item.live !== false);
      if (recorded && existing.has(recorded.id)) continue;
      if (recorded) recorded.live = false;
      const created = await this.deps.createAutomation?.(run.profileId, {
        name: clean(`${pick(auto.name)} · ${pick(book.title)}`, 80),
        prompt: `${pick(auto.prompt)}\n\n${this.footer(run)}`,
        trigger: auto.trigger, destination: { mode: "continue", project: project?.id || projectId, assistant: auto.assistant || "claude", supervised: auto.supervised !== false },
      });
      if (created?.task?.id) run.created.push({ kind: "automation", id: created.task.id, key: auto.key, label: created.task.name, at: this.now() });
    }
    run.launchedAt = this.now();
    await this.save(run);
    await this.inventory(run);
    return { run: this.view(run), briefed };
  }

  // Launch briefs of a fresh run that is never saved: what a rehearsal hands to an engine, with the steps each role must cover.
  // A playbook with a sign-up form is refused: its brief only makes sense with the founder's answers and a real account.
  rehearsal(profileId, projectId, playbookId) {
    const book = this.book(playbookId);
    if (book.form) throw fail("This playbook signs up an account: it cannot be rehearsed.", 409);
    const run = { id: "pbr-rehearsal", playbookId, version: book.version || 1, projectId, profileId, status: "rehearsal", settings: this.cleanSettings(book, {}), gates: {}, steps: {}, access: {}, created: [], agentIds: {}, prereqs: {} };
    for (const step of book.steps) run.steps[step.id] = { state: "todo", by: null, at: null, note: "" };
    const view = this.view(run);
    return list(book.agents).map((role) => ({
      role: role.role,
      brief: this.brief(run, book, role),
      steps: this.roleSteps(view, role).map((step) => ({ id: step.id, approve: step.gate === "approve" })),
    })).filter((item) => item.steps.length);
  }

  footer(run) {
    return [
      `Playbook ${run.playbookId} (run ${run.id}).`,
      ...(run.founderLanguage ? [`Write step notes, proofs, questions, options and noyau-browser ask messages in the founder's interface language (${run.founderLanguage}), short and plain.`] : []),
      `State and steps: node ${this.scriptPath} status ${run.id}`,
      ...(this.books.get(run.playbookId)?.panel === "comments" ? [`Comments: node ${path.join(path.dirname(this.scriptPath), "noyau-comments.mjs")} help`] : []),
      `Close a step: node ${this.scriptPath} step ${run.id} <step> done "<what you did>" [--proof <https url | file:<path> | vault:<NAME>>] (doing, waiting, failed, done). A step is done only when its check passes: Noyau verifies the proof and refuses otherwise. If a step fails, report it with "failed" and the reason, try another way, and report again: the second failure asks the founder one question. After a crash or a restart, resume at the first step that is not done; never redo a verified step.`,
      `Any yes/no or choice for the founder (accept a policy, pick a category, confirm a step): node ${this.scriptPath} ask --run ${run.id} [--step <step>] --question "…" [--option "A" --option "B"] --wait. Never put a question only in a step note: the founder gets no button and no notification for it. A question that no longer matters is taken back: node ${this.scriptPath} withdraw ${run.id} <question id>.`,
      `"Founder approval" step: submit the content with node ${this.scriptPath} review --run ${run.id} --step <step> --title "…" [--text-file f] [--kind image --file <project file>], then use comments and applied for their feedback.`,
      "Never ask for a token: they are in the project's Vault (noyau-agent.mjs vault list / inject). Never display them.",
    ].join("\n");
  }

  // Open agent steps of a role, as the role's brief lists them.
  roleSteps(view, role) {
    return view.steps.filter((step) => step.owner === "agent" && (!list(role.steps).length || role.steps.includes(step.id)) && !["done", "skipped"].includes(step.state));
  }

  brief(run, book, role) {
    const view = this.view(run);
    const mine = this.roleSteps(view, role);
    const folder = this.deps.project?.(run.projectId)?.rootPath;
    const lines = [
      `# ${pick(book.title)} — ${pick(role.title) || role.role}`,
      pick(role.prompt) || "",
      ...(folder ? [`Project folder: ${folder}. Images, files and file: proofs belong there, whatever folder you started in.`] : []),
      `Objectif : ${pick(book.goal)}`,
      `Fini quand : ${pick(book.done)}`,
      "",
      "Steps to carry out (in phase order; same phase = in parallel):",
      ...mine.map((step) => `- [${step.id}] phase ${step.phase + 1}${step.gate === "approve" ? " · validation du fondateur" : ""} : ${pick(step.title)}${step.brief || step.detail ? ` — ${pick(step.brief || step.detail)}` : ""}`),
      "",
      ...(book.form ? [this.accountBrief(run, book)] : [
        ...(book.account ? [this.linkedAccountBrief(run, book)] : []),
        ...this.setupBrief(run, book, mine),
        `Rules: complete what exists without replacing it; a step already done stays done; official APIs only; ${CONSENT_RULE} Payment, publishing and signing stay with the founder (prepare them, do not do them).`,
      ]),
      ...this.momentsBrief(run, book),
      this.footer(run),
    ];
    return lines.filter((line) => line !== undefined).join("\n");
  }

  // The account the account playbook made: reused as is, never created or asked for again.
  linkedAccountBrief(run, book) {
    const account = run.account;
    if (!account?.ready) {
      const label = account?.label || this.books.get(book.account)?.form?.network || book.account;
      return `Brand account: no ${label} account recorded for this project yet. Never create one yourself and never ask for its password: ask the founder (noyau-playbook ask) to run the "${book.account}" playbook first, or to confirm an existing account in this run's prerequisites.`;
    }
    return [
      `Brand account: reuse the ${account.label} account${account.brand ? ` of "${account.brand}"` : ""} made by the ${account.playbookId} playbook${account.runId ? ` (run ${account.runId}, ${account.status})` : ""}${account.handles.length ? `, handle @${account.handles[0]}` : ""}${account.profileUrl ? `, ${account.profileUrl}` : ""}. Never create another account and never ask the founder for it again.`,
      account.login ? `Sign in with the vault entry ${account.login}: noyau-browser fill-secret --name ${account.login} (and --secret email for the login e-mail when the form asks it). You never see the values.` : "Its login is not in the vault: if a sign-in is needed, hand the browser to the founder with noyau-browser ask.",
      ...(account.images ? [`Avatar and banner already made: ${account.images} in the project.`] : []),
      ...(account.report ? [`Last note of that run: ${account.report}`] : []),
    ].join("\n");
  }

  // Access items an agent creates in the founder's Chrome (item.setup): the recipe, the vault capture and the OAuth hand-off.
  setupBrief(run, book, mine) {
    const steps = new Set(mine.map((step) => step.id));
    const items = plan(book, run.settings).access.filter((item) => item.setup && steps.has(item.setup) && agentSetupPending(run, item));
    if (!items.length) return [];
    const redirect = this.deps.oauthRedirect?.() || null;
    return [
      "Publishing access: you create it yourself, nothing is asked of the founder but sign-ins, codes, captchas and accepting terms.",
      this.browserRules(run),
      ...items.map((item) => [
        `- ${item.service} (step ${item.setup}, vault entry "${item.service}"): ${list(item.scopes).map((scope) => pick(scope, "en")).join("; ")}.`,
        `  Each key the console shows goes straight to the vault: node ${this.scriptPath.replace(/noyau-playbook\.mjs$/, "noyau-browser.mjs")} save-secret --name "${item.service}" --secret <FIELD> --selector "<css of the field or text>" with FIELD among ${list(item.fields).filter((field) => !item.oauth || ["clientId", "clientSecret"].includes(field.role)).map((field) => field.name).join(", ")}. Never read or print a secret.`,
        item.oauth ? `  Then: node ${this.scriptPath} connect ${run.id} ${item.id} prints an authorization URL: open it in the same browser tab; the founder approves with the brand account; Noyau exchanges the code and stores the tokens itself.${redirect ? ` Redirect URI to register in the app: ${redirect}` : ""}` : null,
      ].filter(Boolean).join("\n")),
      "When the access shows present (noyau-playbook status), mark the setup step done with what was created (project, app, client names), never a key.",
    ];
  }

  accountBrief(run, book) {
    const account = accountPlan(book.form.network, run.inputs || {});
    const social = this.scriptPath.replace(/noyau-playbook\.mjs$/, "noyau-social.mjs");
    return [
      `Account: ${account.label} for "${account.brand}", e-mail ${account.email}, language ${account.language}, tone ${account.tone}.`,
      `Handle candidates in order: ${account.handles.map((handle) => `@${handle}`).join(", ") || "none valid, ask the founder"}.`,
      `Bio (max ${account.bioMax} characters): ${account.bio || "write one from the project"}${account.link ? ` · Link: ${account.link}` : ""}.`,
      run.credential?.source === "existing"
        ? "The account already exists and is signed in in the browser; its password is kept by the founder, elsewhere. Create nothing, never run signup, never generate, ask or store a password. For the signup step, check that the account on screen is this brand's and close it with its public URL. Signed out: hand the browser to the founder with noyau-browser ask."
        : `Vault entry for the login: ${run.credential?.name} (${run.credential?.source === "founder" ? "the founder gave the password: fill it with noyau-browser fill-secret --name " + run.credential?.name : "generated: noyau-browser fill-secret --generate --name " + run.credential?.name + ", which saves it to the vault before typing it"}). You never see the value. If you find the account already exists, do not create a password: node ${this.scriptPath} existing-account ${run.id} --wait asks the founder.`,
      `Full plan: node ${social} plan ${run.id} · images: node ${social} assets ${run.id} (refine: node ${social} ${account.assets.banner ? "banner" : "avatar"} ${run.id} --variant 1-3, design brief: node ${social} spec) · handle check: node ${social} check-handle ${book.form.network} <handle> · assisted sign-up: node ${social} signup ${run.id}`,
      run.browser === "chromium"
        ? "Browser: the founder chose the isolated mission browser for this run: noyau-browser open <url> --isolated."
        : this.browserRules(run),
      `Everything published on the account (name, description, posts, trailer, approval drafts) is written in the account's language (${account.language}): translate the bio above if it is in another one. Only notes and questions to the founder use their language.`,
      ...(book.form.network === "youtube" ? [`This browser may hold several Google accounts, and pages open on its default one, which may be another brand's. Before creating, changing or publishing anything, and again after every navigation to YouTube Studio, run node ${social} account ${run.id}: go on only on "match". On "other", switch in the page's account menu to the run's account (${account.email}) and check again. On "unknown", open https://www.youtube.com/profile and check again; still not "match": ask the founder which account is in front.`] : []),
      `Rules: one account for this brand on this network, never more; work only in that browser, which the founder can watch; ${CONSENT_RULE} Never solve a captcha, never use a captcha solver.`,
      "Finish with a summary: profile URL, handle, what was set (bio, avatar, banner, link, category, privacy) and what is left.",
    ].join("\n");
  }

  // One list per project, every live run together, sorted by how much each item blocks.
  async founderTodo(projectId) {
    const items = [];
    const reviews = list(await Promise.resolve(this.deps.pendingReviews?.(projectId)).catch(() => []));
    // A step waiting for approval with its content in the queue shows once, as that review.
    const linked = new Map(reviews.filter((review) => review.runId && review.stepId).map((review) => [`${review.runId}:${review.stepId}`, review]));
    const shown = new Set();
    for (const run of this.runsOf(projectId).filter((entry) => entry.status === "active" || entry.status === "paused")) {
      const book = this.book(run.playbookId);
      const shaped = plan(book, run.settings);
      const blocking = blockingCounts(shaped.steps);
      const order = new Map(shaped.steps.map((step, index) => [step.id, index]));
      const accessBlocks = (accessId) => shaped.steps.filter((step) => step.access === accessId).reduce((sum, step) => sum + 1 + blocking.get(step.id), 0);
      for (const item of shaped.access) {
        const state = run.access[item.id] || {};
        if ((state.present && state.ok !== false) || agentSetupPending(run, item)) continue;
        items.push({ kind: "access", runId: run.id, playbookId: book.id, playbook: book.title, id: item.id, title: item.title || { fr: item.service, en: item.service }, service: item.service, url: item.url, error: state.error || null, blocking: accessBlocks(item.id) || 1, order: -1, paused: run.status === "paused" });
      }
      for (const question of list(run.questions).filter((item) => !item.answer)) {
        items.push({ kind: "question", runId: run.id, playbookId: book.id, playbook: book.title, id: question.id, stepId: question.stepId, title: { fr: question.question, en: question.question }, options: question.options,
          blocking: 1 + (question.stepId ? blocking.get(question.stepId) || 0 : 0), order: -2, ready: true, paused: run.status === "paused" });
      }
      for (const step of shaped.steps) {
        const state = run.steps[step.id];
        if (!state || ["done", "skipped"].includes(state.state) || step.kind === "access" || step.later) continue;
        const waitingApproval = state.state === "waiting" && this.gateOf(run, step) === "approve";
        if (this.owner(run, step) !== "founder" && !waitingApproval) continue;
        const review = waitingApproval ? linked.get(`${run.id}:${step.id}`) : null;
        if (review) {
          shown.add(review.id);
          items.push({ kind: "review", id: review.id, runId: run.id, stepId: step.id, playbookId: book.id, playbook: book.title, title: { fr: review.title, en: review.title }, blocking: blocking.get(step.id), order: order.get(step.id), ready: true, paused: run.status === "paused" });
          continue;
        }
        items.push({ kind: waitingApproval ? "approve" : step.kind === "auto" ? "manual" : step.kind, runId: run.id, playbookId: book.id, playbook: book.title, id: step.id, title: step.title, detail: step.detail, tips: step.tips || null, stage: step.stage || null, url: step.url, copy: step.copy, ready: this.ready(run, step), blocking: blocking.get(step.id), order: order.get(step.id), paused: run.status === "paused" });
      }
    }
    const commentRun = this.panelRun(projectId, "comments");
    const waitingComments = commentRun?.status === "paused" ? 0 : this.deps.waitingComments?.(projectId) || 0;
    if (commentRun && waitingComments) items.push({ kind: "comments", id: "comments", runId: commentRun.id, title: { en: waitingComments === 1 ? "1 comment is ready to send" : `${waitingComments} comments are ready to send` }, playbook: this.book(commentRun.playbookId).title, blocking: 0, order: 0, ready: true });
    for (const review of reviews.filter((entry) => !shown.has(entry.id))) items.push({ kind: "review", id: review.id, runId: review.runId || null, stepId: review.stepId || null, title: { fr: review.title, en: review.title }, blocking: 0, order: 0, ready: true });
    // An agent's question first: that agent waits on the answer right now.
    return items.sort((a, b) => Number(b.kind === "question") - Number(a.kind === "question") || Number(Boolean(b.ready ?? true)) - Number(Boolean(a.ready ?? true)) || b.blocking - a.blocking || a.order - b.order);
  }
}

Object.assign(PlaybookService.prototype, checkpointMethods, momentMethods);
