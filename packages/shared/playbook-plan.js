// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Pure playbook logic shared by the server engine and the browser demo: validation, the quiz-shaped plan, the run view.
import { accessService, publicService } from "./access-services.js";
import { ACCOUNT_FORM, NETWORKS } from "./social-account.js";
import { hasMoments, momentsView, openLink, validateMoments } from "./playbook-moments.js";

export const STEP_STATES = ["todo", "doing", "waiting", "failed", "done", "skipped"];
// What a step's detect can check (apps/server/playbooks.js detectStep): an unknown key would never pass, so it is refused.
export const DETECT_KEYS = ["secrets", "files", "urls", "agent", "automation", "credential", "chrome", "account", "cloudflare", "comments", "plugin", "connected"];
export const GATES = ["auto", "approve", "manual"];
const KINDS = ["access", "manual", "founder", "auto"];
const LEVELS = ["full", "skeleton"];
const PANELS = ["comments"];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Same rule as a skill folder name (apps/server/skills-manager.js SKILL_NAME).
const SKILL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const list = (value) => (Array.isArray(value) ? value : []);
// Providers the server can run an authorization-code exchange for (apps/server/playbook-oauth.js).
export const OAUTH_PROVIDERS = ["google", "instagram", "tiktok"];

// An access an agent creates itself (its setup step) is not the founder's while that step is open: they paste it only if the agent's step was dropped.
export function agentSetupPending(run, item) {
  return Boolean(item.setup) && !["done", "skipped"].includes(run?.steps?.[item.setup]?.state);
}

// Throws on a malformed playbook: a broken catalog file must fail tests, not a founder's run.
export function validatePlaybook(book, fileId = book?.id) {
  if (!book || typeof book !== "object") throw new Error(`${fileId}: not an object`);
  if (!ID.test(book.id || "") || book.id !== fileId) throw new Error(`${fileId}: id must match the file name`);
  // English is the source text; other languages fall back to it until a release translates them.
  if (!book.title?.en) throw new Error(`${book.id}: title needs en`);
  if (book.form !== undefined && !(book.form?.kind === "social-account" && Object.hasOwn(NETWORKS, book.form.network))) throw new Error(`${book.id}: unknown form ${JSON.stringify(book.form)}`);
  if (book.category !== undefined && !CATEGORIES.includes(book.category)) throw new Error(`${book.id}: unknown category ${book.category}`);
  if (book.level !== undefined && !LEVELS.includes(book.level)) throw new Error(`${book.id}: level must be ${LEVELS.join(" or ")}`);
  if (book.cover !== undefined && !/^[a-z0-9-]+\.(webp|png|jpg)$/.test(book.cover)) throw new Error(`${book.id}: cover must be a file name in playbooks/covers`);
  // panel: a playbook that goes on every day has its own tab in the run.
  if (book.panel !== undefined && !PANELS.includes(book.panel)) throw new Error(`${book.id}: unknown panel ${book.panel}`);
  const steps = list(book.steps);
  if (!steps.length) throw new Error(`${book.id}: no steps`);
  const ids = new Set();
  for (const step of steps) {
    if (!ID.test(step.id || "") || ids.has(step.id)) throw new Error(`${book.id}: bad or duplicate step id ${step.id}`);
    if (!KINDS.includes(step.kind)) throw new Error(`${book.id}/${step.id}: unknown kind ${step.kind}`);
    for (const key of Object.keys(step.detect || {})) if (!DETECT_KEYS.includes(key)) throw new Error(`${book.id}/${step.id}: detect.${key} is not a known check (${DETECT_KEYS.join(", ")})`);
    if (step.detect !== undefined && !Object.keys(step.detect).length) throw new Error(`${book.id}/${step.id}: detect is empty`);
    if (step.check !== undefined && !["text", "proof"].includes(step.check)) throw new Error(`${book.id}/${step.id}: check is "text" (closed on words) or "proof" (closed with a URL, file or vault proof); use detect for a check the runner makes itself`);
    if (step.gate && !GATES.includes(step.gate)) throw new Error(`${book.id}/${step.id}: unknown gate ${step.gate}`);
    if (!step.title?.en) throw new Error(`${book.id}/${step.id}: title needs en`);
    ids.add(step.id);
  }
  const accessIds = new Set();
  for (const item of list(book.access)) {
    if (!ID.test(item.id || "") || accessIds.has(item.id)) throw new Error(`${book.id}: bad or duplicate access id ${item.id}`);
    if (!item.service || !list(item.fields).length) throw new Error(`${book.id}/${item.id}: access needs service and fields`);
    accessIds.add(item.id);
    if (item.oauth !== undefined && !OAUTH_PROVIDERS.includes(item.oauth?.provider)) throw new Error(`${book.id}/${item.id}: unknown oauth provider ${item.oauth?.provider}`);
  }
  // create: a service whose key an agent can make in the founder's Chrome ("Create it for me"), next to pasting it by hand.
  for (const item of list(book.access)) {
    if (item.create === undefined) continue;
    const service = accessService(item.create);
    if (!service) throw new Error(`${book.id}/${item.id}: create names an unknown service ${JSON.stringify(item.create)}`);
    if (item.setup !== undefined) throw new Error(`${book.id}/${item.id}: create and setup exclude each other`);
    if (list(item.fields).filter((field) => !field.optional).map((field) => field.name).join() !== service.field) throw new Error(`${book.id}/${item.id}: create gives ${service.field} only`);
    if (item.verify !== service.verify) throw new Error(`${book.id}/${item.id}: create needs verify "${service.verify}"`);
  }
  // vaultLogin: the agent that creates this key may type the network's login from the vault, by name, once the founder agreed.
  for (const item of list(book.access)) if (item.vaultLogin !== undefined && !accessService(item.create)?.signIn) throw new Error(`${book.id}/${item.id}: vaultLogin needs create, with a service that has a sign-in`);
  if (book.connects !== undefined && !(ID.test(book.connects?.plugin || "") && book.connects.name && ID.test(book.connects.query || ""))) throw new Error(`${book.id}: connects needs plugin, name and query`);
  if (book.suggest !== undefined && !(list(book.suggest?.accounts).length && book.suggest.accounts.every((network) => Object.hasOwn(NETWORKS, network)))) throw new Error(`${book.id}: suggest.accounts must name known networks`);
  if (book.account !== undefined && (!ID.test(book.account || "") || book.account === book.id)) throw new Error(`${book.id}: account must name an account playbook`);
  for (const item of list(book.access)) {
    if (item.setup === undefined) continue;
    const setup = steps.find((step) => step.id === item.setup);
    if (!setup || setup.kind !== "auto" || setup.access !== item.id) throw new Error(`${book.id}/${item.id}: setup must be an auto step tied to this access`);
  }
  for (const step of steps) {
    for (const need of list(step.needs)) if (!ids.has(need)) throw new Error(`${book.id}/${step.id}: unknown need ${need}`);
    if (step.access && !accessIds.has(step.access)) throw new Error(`${book.id}/${step.id}: unknown access ${step.access}`);
  }
  const stageIds = new Set(list(book.stages).map((stage) => stage.id));
  for (const stage of list(book.stages)) if (!ID.test(stage.id || "") || !stage.title?.en) throw new Error(`${book.id}: stage needs id and en title`);
  const settings = new Map(list(book.settings).map((setting) => [setting.id, setting]));
  for (const setting of list(book.settings)) {
    if (!isQuestion(setting)) continue;
    const options = list(setting.options).map((option) => option.id);
    if (setting.type === "multi" && !list(setting.recommend).length) throw new Error(`${book.id}/${setting.id}: recommend at least one option`);
    if (setting.recommend !== undefined && ![setting.recommend].flat().every((id) => options.includes(id))) throw new Error(`${book.id}/${setting.id}: recommend is not an option`);
  }
  const checkWhen = (owner, when) => {
    for (const [id, values] of Object.entries(when || {})) {
      const setting = settings.get(id);
      if (!setting) throw new Error(`${owner}: when refers to unknown setting ${id}`);
      if (isQuestion(setting)) for (const value of list(values)) if (!list(setting.options).some((option) => option.id === value)) throw new Error(`${owner}: when ${id} has unknown option ${value}`);
    }
  };
  for (const step of steps) {
    if (step.stage && !stageIds.has(step.stage)) throw new Error(`${book.id}/${step.id}: unknown stage ${step.stage}`);
    checkWhen(`${book.id}/${step.id}`, step.when);
  }
  for (const item of list(book.access)) checkWhen(`${book.id}/${item.id}`, item.when);
  const skillNames = new Set();
  for (const skill of list(book.skills)) {
    if (!SKILL.test(skill.name || "") || skill.name.includes("..") || skillNames.has(skill.name)) throw new Error(`${book.id}: bad or duplicate skill ${skill.name}`);
    if (!skill.why?.en) throw new Error(`${book.id}/skill ${skill.name}: why needs en`);
    if (skill.step && !ids.has(skill.step)) throw new Error(`${book.id}/skill ${skill.name}: unknown step ${skill.step}`);
    if (skill.source !== undefined && !/^https:\/\//.test(skill.source)) throw new Error(`${book.id}/skill ${skill.name}: source must be an https link`);
    checkWhen(`${book.id}/skill ${skill.name}`, skill.when);
    skillNames.add(skill.name);
  }
  depths(steps); // throws on a cycle
  validateMoments(book, ids, plan(book, defaultSettings(book)).steps);
  return book;
}

// The quiz asks these: "choice" takes one option, "multi" one or more (its answer is a list).
export const isQuestion = (setting) => (setting.type === "choice" || setting.type === "multi") && list(setting.options).length > 0;

// A step or token kept by the quiz answers. when = { setting: [allowed values] }; a missing answer keeps it, one ticked option is enough.
export function applies(when, settings = {}) {
  return Object.entries(when || {}).every(([id, values]) => settings[id] === undefined || [settings[id]].flat().some((value) => list(values).includes(value)));
}

// The playbook as the answers shape it: dropped steps vanish from needs, so the rest still chains.
export function plan(book, settings = {}) {
  const access = list(book.access).filter((item) => applies(item.when, settings));
  const accessIds = new Set(access.map((item) => item.id));
  // A step tied to a dropped access goes too, before needs are trimmed, or its dependents would wait forever.
  const kept = list(book.steps).filter((step) => applies(step.when, settings) && (!step.access || accessIds.has(step.access)));
  const ids = new Set(kept.map((step) => step.id));
  const steps = kept.map((step) => ({ ...step, needs: list(step.needs).filter((need) => ids.has(need)) }));
  return { steps, access };
}

export function defaultSettings(book) {
  const out = {};
  for (const setting of list(book.settings)) out[setting.id] = setting.recommend ?? setting.default;
  return out;
}

// Phase of each step: longest chain of needs before it. Same depth, other lane = runs in parallel.
export function depths(steps) {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const memo = new Map();
  const visit = (id, trail) => {
    if (memo.has(id)) return memo.get(id);
    if (trail.has(id)) throw new Error(`cycle through ${id}`);
    trail.add(id);
    const depth = Math.max(-1, ...list(byId.get(id)?.needs).map((need) => visit(need, trail))) + 1;
    trail.delete(id);
    memo.set(id, depth);
    return depth;
  };
  for (const step of steps) visit(step.id, new Set());
  return memo;
}

// How many steps wait on this one, directly or not: the founder's list is sorted by it.
export function blockingCounts(steps) {
  const dependents = new Map(steps.map((step) => [step.id, []]));
  for (const step of steps) for (const need of list(step.needs)) dependents.get(need)?.push(step.id);
  const counts = new Map();
  for (const step of steps) {
    const seen = new Set();
    const stack = [...dependents.get(step.id)];
    while (stack.length) { const id = stack.pop(); if (seen.has(id)) continue; seen.add(id); stack.push(...dependents.get(id)); }
    counts.set(step.id, seen.size);
  }
  return counts;
}

const CATEGORIES = ["launch", "sell", "content", "support", "grow", "build"];

// The form asked before launch, if the playbook has one. Fields carry no values: the server prefills them per project.
export function formView(book) {
  if (book.form?.kind !== "social-account") return null;
  return { kind: book.form.kind, network: book.form.network, label: NETWORKS[book.form.network].label, fields: ACCOUNT_FORM };
}

// Catalog metadata shown on the cards.
function storeFields(book) {
  return {
    id: book.id, version: book.version || 1, icon: book.icon || "flag", level: book.level || "full",
    category: CATEGORIES.includes(book.category) ? book.category : "build", duration: book.duration || null,
    cover: typeof book.cover === "string" ? book.cover : null, services: list(book.services).map((service) => String(service)),
    author: book.author || "Noyau", license: book.license || "MIT", ...(book.panel ? { panel: book.panel } : {}),
  };
}

export function pick(text, lang = "fr") {
  if (!text) return "";
  if (typeof text === "string") return text;
  return text[lang] || text.fr || text.en || "";
}

export function gateOf(run, step) {
  return run.gates?.[step.id] || step.gate || (step.kind === "auto" ? "auto" : "manual");
}

export function ready(run, step) {
  return list(step.needs).every((need) => ["done", "skipped"].includes(run.steps?.[need]?.state));
}

// Who acts next: the founder for access, manual, founder steps and any step whose gate is "manual"; agents for the rest.
export function ownerOf(run, step) {
  if (step.kind !== "auto") return "founder";
  return gateOf(run, step) === "manual" ? "founder" : "agent";
}

// Founder time, in minutes: a step may carry its own estimate; otherwise a hand step is 5, an approval 1, a token to paste 3.
export const MINUTES = { hand: 5, approve: 1, token: 3 };
export const stepMinutes = (step) => (step.kind === "access" || step.later ? 0 : Number.isFinite(step.minutes) ? step.minutes : step.kind === "manual" || step.kind === "founder" ? MINUTES.hand : step.gate === "approve" ? MINUTES.approve : 0);

const publicStep = ({ id, title, detail, tips, kind, stage, gate, lane, needs, when, url, copy, access, minutes, later }) => ({ id, title, detail, tips, kind, stage, gate, lane, needs, when, url, copy, access, minutes: stepMinutes({ kind, gate, minutes, later }), ...(later ? { later } : {}) });
const publicAccess = (item) => ({ id: item.id, service: item.service, title: item.title, url: item.url, scopes: list(item.scopes), help: item.help, tips: item.tips || null, when: item.when || null, revokeUrl: item.revokeUrl || null, verify: item.verify || "present", optional: Boolean(item.optional), create: item.create ? publicService(accessService(item.create)) : null, fields: list(item.fields).map(({ name, label, role, file, optional, multiline }) => ({ name, label, role, file: Boolean(file), optional: Boolean(optional), multiline: Boolean(multiline) })) });

// A step the person may do any day, or never: the run does not wait for it.
export const isOver = (run, steps) => steps.every((step) => step.later || ["done", "skipped"].includes(run.steps?.[step.id]?.state));

// What a set of answers leaves: steps kept and actions on the founder (tokens, manual and founder steps, approvals).
export function planCounts(book, settings) {
  const { steps, access } = plan(book, settings);
  // A before-launch form is one action, and so is the browser hand-over it implies (captcha, terms, codes).
  const formActions = book.form ? 2 : 0;
  const inMoments = new Set(hasMoments(book) ? book.moments.map((moment) => moment.step) : []);
  const mine = steps.filter((step) => inMoments.has(step.id) || ((step.kind === "manual" || step.kind === "founder") && !step.later));
  return { steps: steps.length, founderActions: mine.length + access.filter((item) => !item.setup).length + formActions, approvals: steps.filter((step) => step.gate === "approve").length,
    founderMinutes: steps.reduce((sum, step) => sum + stepMinutes(step), 0) + access.filter((item) => !item.setup).length * MINUTES.token + formActions * 3 };
}

// Catalog order: complete playbooks before outlines, then by id, the same on the server and in the demo.
export function catalogOrder(books) {
  return [...books].sort((a, b) => Number(a.level === "skeleton") - Number(b.level === "skeleton") || a.id.localeCompare(b.id));
}

// Store card plus everything the detail page previews; counts use the recommended answers.
export function catalogCard(book) {
  const { steps, access } = plan(book, defaultSettings(book));
  return {
    ...storeFields(book), title: book.title, summary: book.summary, goal: book.goal, done: book.done, warnings: list(book.warnings), stack: list(book.stack), skills: list(book.skills),
    steps: steps.length, access: access.length,
    // Access steps are counted through their items: one paste per token.
    ...planCounts(book, defaultSettings(book)),
    stages: list(book.stages).map(({ id, title }) => ({ id, title })), settings: list(book.settings), prerequisites: list(book.prerequisites), form: formView(book),
    ...(hasMoments(book) ? { moments: book.moments } : {}),
    preview: { steps: list(book.steps).map(publicStep), access: list(book.access).map(publicAccess) },
  };
}

export function runView(book, run) {
    const shaped = plan(book, run.settings);
    const depth = depths(shaped.steps);
    const blocking = blockingCounts(shaped.steps);
    const steps = shaped.steps.map((step) => ({
      ...step, phase: depth.get(step.id), blocking: blocking.get(step.id), gate: gateOf(run, step), owner: ownerOf(run, step),
      // The founder may drop a step their answers made optional, or one no later step needs.
      skippable: step.kind !== "access" && (Boolean(step.when) || Boolean(step.optional) || blocking.get(step.id) === 0),
      ready: ready(run, step), ...(run.steps?.[step.id] || { state: "todo", by: null, at: null, note: "" }),
      ...(step.prepare ? { url: openLink(step, run.steps?.[step.id]?.prepared) } : {}),
    }));
    const moments = momentsView(book, steps);
    const needed = steps.filter((step) => !step.later);
    // A moment an agent opens (a sign-in it hands over) is the person's too.
    const isMine = (step) => step.kind !== "access" && !step.later && (step.owner === "founder" || moments.some((moment) => moment.step === step.id));
    const finished = (step) => ["done", "skipped"].includes(step.state);
    const done = needed.filter(finished).length;
    // optional while an agent sets it up: the launch does not wait for it, the founder's list does not show it.
    const accessView = shaped.access.map((item) => ({ ...publicAccess(item), ...run.access?.[item.id], ...(agentSetupPending(run, item) ? { optional: true, setupStep: item.setup } : {}) }));
    const accessOk = (item) => (item.present && !item.pending && item.ok !== false) || Boolean(item.setupStep);
    // Founder actions left: every token still to paste, every step that waits on the founder (approvals included).
    // An agent's question is the founder's to answer, like a step: newest first.
    const questions = list(run.questions).map((item) => ({ ...item })).sort((a, b) => Number(Boolean(a.answer)) - Number(Boolean(b.answer)) || (b.askedAt || 0) - (a.askedAt || 0));
    const founderLeft = accessView.filter((item) => !accessOk(item)).length
      + steps.filter((step) => !finished(step) && (isMine(step) || (step.kind !== "access" && step.state === "waiting" && step.gate === "approve"))).length
      + questions.filter((item) => !item.answer).length;
    const founderTotal = accessView.filter((item) => !item.setupStep).length + steps.filter((step) => isMine(step) || (step.kind !== "access" && step.gate === "approve")).length + questions.length;
    const stageList = list(book.stages).length ? list(book.stages) : [{ id: "all", title: book.title }];
    const stageOf = (step) => (list(book.stages).length ? step.stage || stageList[0].id : "all");
    const stages = stageList.map((stage) => {
      const mine = needed.filter((step) => stageOf(step) === stage.id);
      const open = mine.filter((step) => !finished(step));
      const next = open.find((step) => step.ready) || open[0] || null;
      return { id: stage.id, title: stage.title, total: mine.length, done: mine.length - open.length, complete: open.length === 0,
        next: next ? { id: next.id, title: next.title, who: next.state === "waiting" && next.gate === "approve" ? "founder" : next.owner, ready: next.ready } : null };
    }).filter((stage) => stage.total > 0);
    const current = stages.find((stage) => !stage.complete) || null;
    return {
      id: run.id, playbookId: run.playbookId, projectId: run.projectId, status: run.status, settings: run.settings, startedAt: run.startedAt, updatedAt: run.updatedAt,
      inventoryAt: run.inventoryAt || null, launchedAt: run.launchedAt || null, created: run.created, agentIds: run.agentIds,
      progress: { done, total: needed.length, percent: needed.length ? Math.round((done / needed.length) * 100) : 100 },
      founder: { left: founderLeft, total: founderTotal, minutes: steps.filter((step) => !finished(step)).reduce((sum, step) => sum + stepMinutes(step), 0) + accessView.filter((item) => !accessOk(item)).length * MINUTES.token }, stages, currentStage: current?.id || null,
      checkpoint: run.checkpoint || null, stuck: Boolean(run.stuck), agentDown: Boolean(run.agentDown), quizAt: run.quizAt || null, inputs: run.inputs || null, credential: run.credential || null, account: run.account || null, browser: run.browser || (book.form ? "auto" : null), prerequisites: list(book.prerequisites).map((item) => ({ ...item, met: Boolean(run.prereqs?.[item.id]) })),
      hidden: book.steps.length - steps.length,
      playbook: { ...storeFields(book), title: book.title, summary: book.summary, goal: book.goal, done: book.done, stack: list(book.stack), warnings: list(book.warnings), settings: list(book.settings), form: formView(book), connects: book.connects ? { plugin: book.connects.plugin, name: book.connects.name } : null, agents: list(book.agents).map(({ role, title }) => ({ role, title })) },
      access: accessView,
      // Accounts the project has and the answers leave out: proposed, never added by themselves.
      ready: list(book.settings).filter((setting) => setting.type === "multi" && run.settings?.[setting.id])
        .flatMap((setting) => list(run.readyNetworks).filter((id) => !list(run.settings[setting.id]).includes(id) && list(setting.options).some((option) => option.id === id))
          .map((id) => ({ setting: setting.id, ...list(setting.options).find((option) => option.id === id) }))),
      questions,
      ...(moments.length ? { moments, momentsWhy: book.momentsWhy || null, updatedFrom: run.updatedFrom || null } : {}),
      steps,
    };
  }
