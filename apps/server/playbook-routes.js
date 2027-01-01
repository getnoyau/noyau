// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import express from "express";
import { SVG_SANDBOX } from "./http/headers.js";
import { sendConfined } from "./safe-file.js";
import { cloudflareInventory, verifyAccess } from "./playbook-verify.js";
import { ACCOUNT_FORM, accountPlan, handleCandidates, LANGUAGES, NETWORKS, TONES, validateAccountForm, vaultName } from "../../packages/shared/social-account.js";
import { cleanInstruction, pictureWords } from "./playbook-writing.js";
import { checkHandle } from "./social-signup.js";
import { askedStep } from "./playbooks.js";
import { callbackPage } from "./playbook-oauth.js";

const list = (value) => (Array.isArray(value) ? value : []);
const refuse = (message, statusCode = 403) => Object.assign(new Error(message), { statusCode });

// Pasted values only go to the project vault, then straight to the provider check: nothing is echoed back.
async function saveAndVerify({ vault, scope, token, item, values = {}, files = [], fetchImpl }) {
  const fieldNames = new Set(list(item.fields).map((field) => field.name));
  const fileFields = new Set(list(item.fields).filter((field) => field.file).map((field) => field.name));
  const cleanValues = Object.fromEntries(Object.entries(values || {}).filter(([name, value]) => fieldNames.has(name) && !fileFields.has(name) && typeof value === "string" && value.trim()).map(([name, value]) => [name, value.trim()]));
  const cleanFiles = list(files).filter((file) => fileFields.has(file?.name) && file?.data).map((file) => ({ name: file.name, data: String(file.data), mime: file.mime }));
  const before = await vault.names(scope);
  const holds = (entry) => [...list(entry.secrets), ...list(entry.files)].some((name) => fieldNames.has(name));
  if (Object.keys(cleanValues).length || cleanFiles.length) {
    const target = list(before.entries).find(holds) || list(before.entries).find((entry) => entry.service === item.service);
    await vault.save(scope, token, { id: target?.id, service: target?.service || item.service, values: cleanValues, files: cleanFiles });
  }
  const after = await vault.names(scope);
  const merged = {};
  for (const entry of list(after.entries).filter(holds)) {
    const stored = await vault.verificationValues(scope, token, entry.id);
    for (const name of fieldNames) if (stored[name] !== undefined && merged[name] === undefined) merged[name] = stored[name];
  }
  const result = await verifyAccess(item, merged, { fetchImpl });
  let cloudflare = null;
  if (result.ok && item.verify === "cloudflare") {
    const tokenField = list(item.fields).find((field) => (field.role || "token") === "token");
    cloudflare = await cloudflareInventory(String(merged[tokenField?.name] || ""), { fetchImpl }).catch(() => null);
  }
  // The checked key itself, for a playbook that connects a plugin: it goes there and nowhere else.
  const connect = async (link) => (link && result.ok ? link(merged[list(item.fields)[0].name]) : {});
  return { result, cloudflare, connect };
}

// Revoke = drop the token's names from the project vault; the provider-side revocation stays a link for the founder.
async function dropFromVault({ vault, scope, token, names }) {
  const wanted = new Set(names);
  const current = await vault.names(scope);
  for (const entry of list(current.entries)) {
    const secrets = list(entry.secrets).filter((name) => wanted.has(name));
    const files = list(entry.files).filter((name) => wanted.has(name));
    if (!secrets.length && !files.length) continue;
    const left = list(entry.secrets).length - secrets.length + list(entry.files).length - files.length;
    if (left <= 0) await vault.remove(scope, token, entry.id);
    else await vault.save(scope, token, { id: entry.id, service: entry.service, remove: secrets, removeFiles: files });
  }
}

// A password typed in the form goes straight to the vault, in the browser's "Save to vault" shape; the run only keeps the entry name.
async function saveFormPassword({ vault, scope, token, network, values, password }) {
  const name = vaultName(network, values.brand);
  const plan = accountPlan(network, values);
  const current = (await vault.names(scope)).entries?.find((entry) => entry.service === name);
  await vault.save(scope, token, { id: current?.id, service: name, username: plan.handles[0] || "", url: plan.signupUrl, notes: `${plan.label} account of ${plan.brand}`, values: { password, email: values.email } });
  return name;
}

// /api/projects/:id/playbooks… : reading needs project read access; every change is the project owner's, from the interface.
// agentBrowser(sessionId) = { name, open, ask } for one of the run's agents, as the conversation shows it.
// playbookEvals = rehearsals ("Run 3 times"); brandImages = playbook-brand-images.js, the images of the brand account form.
export function playbookRoutes({ playbooks, playbookEvals = null, vault, readProject, ownerProject, vaultScope, vaultToken, cloudflareCache = new Map(), fetchImpl, agentBrowser = () => null, brandImages, writer = null, imageAi = null }) {
  const router = express.Router();
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request, response)); }
    catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, ...(error.fields ? { fields: error.fields } : {}) }); next(error); }
  };
  const owner = (request) => {
    if (request.apiTokenId || request.agentSessionId) throw refuse("An API or agent token cannot control a playbook through these routes.");
    return ownerProject(request);
  };
  const P = "/projects/:id/playbooks";

  router.get("/playbooks", handle(() => ({ playbooks: playbooks.catalog() })));
  router.get("/playbooks/attention", handle((request) => playbooks.attention(request.profile.id)));
  router.get(P, handle((request) => ({ runs: playbooks.runs(readProject(request)) })));
  router.get("/projects/:id/todo-founder", handle(async (request) => ({ items: await playbooks.founderTodo(readProject(request)) })));
  router.get(`${P}/marks`, handle(async (request) => { const projectId = readProject(request); return { marks: playbooks.marksOf(projectId), suggested: await playbooks.suggested(projectId) }; }));
  router.put(`${P}/marks/:playbook`, handle(async (request) => ({ marks: await playbooks.setMark(owner(request), request.params.playbook, request.body?.mark ?? null) })));
  // Rehearsals: each launch brief goes to one of the owner's engines k times; the result says whether it held every time.
  router.get(`${P}/evals`, handle((request) => ({ evals: playbookEvals ? playbookEvals.list(readProject(request)) : [] })));
  router.get(`${P}/evals/:playbook`, handle((request) => ({ eval: playbookEvals?.latest(readProject(request), request.params.playbook) || null })));
  router.post(`${P}/evals/:playbook`, handle(async (request) => {
    const projectId = owner(request);
    if (!playbookEvals) throw refuse("Playbook rehearsals are not available.", 503);
    return { eval: await playbookEvals.start(request.profile.id, projectId, request.params.playbook, { trials: request.body?.trials }) };
  }));
  router.get(`${P}/form/:playbook`, handle((request) => playbooks.prefill(readProject(request), request.params.playbook, { language: String(request.query.lang || "") })));
  // Candidates for the typed brand and wishes, each with its public availability where the network allows a check.
  router.get(`${P}/form/:playbook/handles`, handle(async (request) => {
    readProject(request);
    const book = playbooks.book(request.params.playbook);
    if (!book.form) throw refuse("This playbook has no form.", 404);
    const candidates = handleCandidates(book.form.network, { brand: String(request.query.brand || "").slice(0, 40), handles: String(request.query.handles || "").slice(0, 200) }).slice(0, 4);
    return { handles: await Promise.all(candidates.map((handle) => checkHandle(book.form.network, handle, { fetchImpl }))) };
  }));
  const formBook = (playbookId) => {
    const book = playbooks.book(playbookId);
    if (!book.form) throw refuse("This playbook has no form.", 404);
    return book;
  };
  // Candidate sources: the images of the project's folders and shared files, as the form stores them.
  router.get(`${P}/form/:playbook/sources`, handle(async (request) => {
    const projectId = readProject(request);
    formBook(request.params.playbook);
    return brandImages.list(projectId, { offset: Number(request.query.offset) || 0, limit: Number(request.query.limit) || 30, search: String(request.query.search || "").slice(0, 80) });
  }));
  router.get(`${P}/form/:playbook/source`, async (request, response, next) => {
    try {
      const projectId = readProject(request);
      formBook(request.params.playbook);
      const found = await brandImages.locate(projectId, request.query.path);
      if (!found) return response.status(404).end();
      const ext = path.extname(found.file).toLowerCase();
      response.setHeader("Cache-Control", "private, no-cache");
      if (ext === ".svg") response.setHeader("Content-Security-Policy", SVG_SANDBOX);
      await sendConfined(request, response, found.file, found.roots, { type: ext });
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).end();
      next(error);
    }
  });
  router.post(`${P}/form/:playbook/source`, handle(async (request) => {
    const projectId = owner(request);
    formBook(request.params.playbook);
    return { path: await brandImages.saveUpload(projectId, request.body || {}) };
  }));
  // Avatars and banners already made for this project on any network: ready choices for the others.
  router.get(`${P}/form/:playbook/assets`, handle(async (request) => {
    const projectId = readProject(request);
    formBook(request.params.playbook);
    return { assets: await brandImages.made(projectId) };
  }));
  // The bio, written again in the form's language within the network's limit. Nothing is saved: the form decides.
  router.post(`${P}/form/:playbook/bio`, handle(async (request) => {
    const projectId = owner(request);
    const { network } = formBook(request.params.playbook).form;
    const input = request.body || {};
    const language = LANGUAGES.includes(input.language) ? input.language : "en";
    const tone = TONES.includes(input.tone) ? input.tone : "friendly";
    const bioMax = ACCOUNT_FORM.find((field) => field.id === "bio").max;
    return writer.rewriteBio({ profileId: request.profile.id, projectId, brand: input.brand, bio: input.bio, link: input.link, tone, language,
      instruction: input.instruction, network: NETWORKS[network].label, max: Math.min(NETWORKS[network].bioMax, bioMax) });
  }));
  const imageRequest = (request) => {
    const projectId = owner(request);
    const book = formBook(request.params.playbook);
    const kind = request.body?.kind === "avatar" ? "avatar" : "banner";
    const seed = Math.max(1, Math.min(999_999, Math.floor(Number(request.body?.seed)) || 1));
    const input = request.body?.values || {};
    const checked = validateAccountForm({ ...input, email: "form@example.com" });
    const fields = ["brand", "bio", "avatar"].filter((id) => checked.errors[id]);
    if (fields.length) throw Object.assign(refuse(checked.errors[fields[0]], 400), { fields: Object.fromEntries(fields.map((id) => [id, checked.errors[id]])) });
    return { projectId, kind, seed, plan: accountPlan(book.form.network, checked.values) };
  };
  const draw = async (projectId, plan, options) => {
    try {
      const inUse = playbooks.runsOf(projectId).flatMap((run) => [run.inputs?.avatar, run.inputs?.banner]).filter(Boolean);
      return await brandImages.generate(projectId, plan, { ...options, inUse });
    } catch (error) { throw error.statusCode ? error : refuse(error.message, 400); }
  };
  // Three generated variants of an avatar or a banner, from the form's current answers, at this network's size.
  // An instruction, or a banner tagline to write in another language than the bio's, goes through the AI first.
  router.post(`${P}/form/:playbook/generate`, handle(async (request) => {
    const { projectId, kind, seed, plan } = imageRequest(request);
    const instruction = cleanInstruction(request.body?.instruction);
    let design = null;
    let textKept = 0;
    if (instruction || (kind === "banner" && request.body?.translate === true)) {
      try {
        design = await writer.design({ profileId: request.profile.id, kind, brand: plan.brand, bio: plan.bio, language: plan.language, instruction });
      } catch (error) {
        // Without an instruction the template still draws, with the bio's own words.
        if (instruction) throw error;
        textKept = error.statusCode || 503;
      }
    }
    const images = await draw(projectId, plan, { kind, seed, overrides: design?.overrides, tagline: design?.tagline });
    const picture = design?.picture || "";
    return { kind, seed, images, tagline: design?.tagline || "", picture, pictureAvailable: Boolean(picture && await imageAi?.available()), ...(textKept ? { textKept } : {}) };
  }));
  // A new background picture for what the template cannot draw: a shared AI job, then the same template over it.
  router.post(`${P}/form/:playbook/picture`, handle(async (request) => {
    const { projectId, kind } = imageRequest(request);
    const description = pictureWords(request.body?.picture);
    if (!description) throw refuse("Describe the picture.", 400);
    if (!await imageAi?.available()) throw refuse("No image AI is available.", 503);
    const shape = kind === "banner" ? "a wide landscape background" : "a square background";
    return { job: await imageAi.submit({ profileId: request.profile.id, projectId, prompt: `Make ${shape} picture for a brand profile. No text, no letters, no logo. Subject: ${description}` }) };
  }));
  router.post(`${P}/form/:playbook/picture/:job`, handle(async (request) => {
    const { projectId, kind, seed, plan } = imageRequest(request);
    const state = await imageAi.result({ profileId: request.profile.id, projectId, id: request.params.job });
    if (state.status === "failed") throw refuse("The picture could not be made.", 502);
    if (!state.backdrop) return { pending: true };
    const tagline = String(request.body?.tagline || "").trim().slice(0, 64) || undefined;
    return { kind, seed, images: await draw(projectId, plan, { kind, seed, tagline, backdrop: state.backdrop }) };
  }));
  router.post(P, handle(async (request, response) => {
    const projectId = owner(request);
    const playbookId = String(request.body?.playbookId || "");
    const book = playbooks.book(playbookId);
    let inputs = request.body?.inputs;
    let passwordGiven = false;
    if (book.form && inputs && typeof inputs === "object") {
      const checked = validateAccountForm(inputs);
      if (!checked.ok) throw Object.assign(refuse(Object.values(checked.errors)[0], 400), { fields: checked.errors });
      if (checked.secrets.password) await saveFormPassword({ vault, scope: vaultScope(projectId), token: vaultToken(request), network: book.form.network, values: checked.values, password: checked.secrets.password });
      inputs = checked.values;
      passwordGiven = Boolean(checked.secrets.password);
    }
    const result = await playbooks.apply(request.profile.id, projectId, playbookId, { settings: request.body?.settings || {}, inputs, passwordGiven });
    response.status(result.resumed ? 200 : 201);
    return result;
  }));
  router.get(`${P}/:run`, handle((request) => playbooks.show(readProject(request), request.params.run)));
  // The run's agents with a browser: the founder answers an ask from the run itself.
  router.get(`${P}/:run/browser`, handle(async (request) => {
    const view = playbooks.view(playbooks.owned(readProject(request), request.params.run));
    const roles = new Map(list(view.playbook.agents).map((agent) => [agent.role, agent]));
    const agents = [];
    for (const [role, sessionId] of Object.entries(view.agentIds || {})) {
      const found = await Promise.resolve(agentBrowser(sessionId)).catch(() => null);
      if (!found) continue;
      // The agent's current session (an engine switch gives a new one): what the conversation opens.
      agents.push({ sessionId: found.sessionId || sessionId, role, title: roles.get(role)?.title || null, name: found.name || "", status: found.status || null, open: Boolean(found.open), inChrome: Boolean(found.inChrome), takenOver: Boolean(found.takenOver), approval: found.approval || null,
        // The step that waits while the founder holds the browser.
        pausedStepId: found.takenOver ? askedStep(view.steps, { takenOver: true }) : null,
        page: found.page || null, activity: found.activity || null, ask: found.ask ? { ...found.ask, stepId: askedStep(view.steps, found.ask) } : null });
    }
    return { agents };
  }));
  router.patch(`${P}/:run`, handle((request) => playbooks.update(owner(request), request.params.run, request.body || {})));
  router.delete(`${P}/:run`, handle(async (request) => {
    const projectId = owner(request);
    const revokeIds = new Set(list(request.body?.revoke).map(String));
    const result = await playbooks.remove(projectId, request.params.run, { keep: request.body?.keep !== false });
    const names = result.revoke.filter((item) => revokeIds.has(item.id)).flatMap((item) => item.fields);
    if (names.length) await dropFromVault({ vault, scope: vaultScope(projectId), token: vaultToken(request), names });
    return { ...result, dropped: names.length };
  }));
  router.post(`${P}/:run/inventory`, handle(async (request) => {
    const projectId = owner(request);
    return playbooks.serial(projectId, async () => playbooks.view(await playbooks.inventory(playbooks.owned(projectId, request.params.run))));
  }));
  // founderLanguage: the founder's interface language, for the step notes and asks the agents write to them.
  router.post(`${P}/:run/launch`, handle((request) => playbooks.launch(owner(request), request.params.run, { founderLanguage: request.body?.founderLanguage })));
  router.post(`${P}/:run/nudge`, handle((request) => playbooks.nudge(owner(request), request.params.run)));
  router.post(`${P}/:run/steps/:step`, handle((request) => playbooks.setStep(owner(request), request.params.run, request.params.step, { state: request.body?.state, note: request.body?.note, by: "founder" })));
  // One moment done, with what only the person knows (the username they took).
  router.post(`${P}/:run/moments/:moment/done`, handle((request) => playbooks.finishMoment(owner(request), request.params.run, request.params.moment, { answer: request.body?.answer })));
  // A picture the agent made for the person to upload themselves.
  router.get(`${P}/:run/steps/:step/file`, handle((request) => playbooks.preparedFile(owner(request), request.params.run, request.params.step)));
  // An agent's question: one option or the founder's own words; DELETE takes the answer back while the agent has not acted.
  router.post(`${P}/:run/questions/:question/answer`, handle((request) => playbooks.answer(owner(request), request.params.run, request.params.question, { option: request.body?.option, text: request.body?.text })));
  router.delete(`${P}/:run/questions/:question/answer`, handle((request) => playbooks.undoAnswer(owner(request), request.params.run, request.params.question)));
  router.post(`${P}/:run/access/:item`, handle(async (request) => {
    const projectId = owner(request);
    const { item } = playbooks.accessItem(projectId, request.params.run, request.params.item);
    const { result, cloudflare, connect } = await saveAndVerify({ vault, scope: vaultScope(projectId), token: vaultToken(request), item, values: request.body?.values, files: request.body?.files, fetchImpl });
    if (cloudflare) cloudflareCache.set(projectId, cloudflare);
    return { result, run: await playbooks.recordAccess(projectId, request.params.run, item.id, { ...result, ...await connect(playbooks.linker(projectId, request.params.run, item.id)) }) };
  }));
  return router;
}

const MAX_WAIT_MS = 50_000;

// The provider sends the founder's tab here: no session needed, the one-time state is the proof.
export function playbookOAuthCallback({ oauth }) {
  return async (request, response) => {
    response.set("Cache-Control", "no-store").type("html");
    try {
      const { service } = await oauth.finish({ state: request.query.state, code: request.query.code, error: request.query.error });
      response.send(callbackPage({ ok: true, message: `${service} is connected: the keys are in your project vault. You can close this tab.` }));
    } catch (error) {
      response.status(error.statusCode || 500).send(callbackPage({ ok: false, message: error.statusCode ? error.message : "Something went wrong: ask the agent for a new link." }));
    }
  };
}

// /api/agent/playbooks… : an agent only sees and moves the steps of its own project's runs.
// oauth (playbook-oauth.js) and vaultScope(projectId): an agent asks for the authorization URL of an access it set up.
export function agentPlaybookRoutes({ playbooks, callerProject, oauth = null, brandImages = null, vaultScope = (projectId) => `project-${projectId}` }) {
  const router = express.Router();
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request)); }
    catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message }); next(error); }
  };
  router.get("/", handle((request) => {
    const { projectId } = callerProject(request);
    const runs = playbooks.runs(projectId).filter((run) => run.status !== "removed");
    return { runs: request.query.run ? runs.filter((run) => run.id === request.query.run) : runs };
  }));
  // The avatar or banner picked in the run's form: it may live in the shared files or in another agent's folder.
  router.get("/:run/images/:kind", handle(async (request) => {
    const { projectId } = callerProject(request);
    const { inputs } = playbooks.owned(projectId, request.params.run);
    const source = ["avatar", "banner"].includes(request.params.kind) ? inputs?.[request.params.kind] : null;
    const found = source ? await brandImages?.read(projectId, source) : null;
    if (!found) throw refuse("This image is no longer in the project. Ask the founder to pick another one.", 404);
    return { name: found.name, data: found.bytes.toString("base64") };
  }));
  router.post("/:run/steps/:step", handle((request) => {
    const { projectId } = callerProject(request);
    return playbooks.setStep(projectId, request.params.run, request.params.step, { state: request.body?.state, note: request.body?.note, proof: request.body?.proof, by: "agent" });
  }));
  // Values the person will copy or find in their link: words only, checked against the recipe.
  router.post("/:run/steps/:step/values", handle((request) => playbooks.prepare(callerProject(request).projectId, request.params.run, request.params.step, request.body?.values)));
  router.get("/:run/connections", handle((request) => playbooks.connections(callerProject(request).projectId, request.params.run)));
  router.post("/:run/questions", handle(async (request) => {
    const { projectId, agentId } = callerProject(request);
    const { question } = await playbooks.ask(projectId, request.params.run, { question: request.body?.question, options: request.body?.options, stepId: request.body?.stepId, agentId });
    return question;
  }));
  router.delete("/:run/questions/:question", handle((request) => playbooks.withdraw(callerProject(request).projectId, request.params.run, request.params.question)));
  router.post("/:run/existing-account", handle(async (request) => {
    const { projectId, agentId } = callerProject(request);
    return (await playbooks.askExistingAccount(projectId, request.params.run, { agentId })).question;
  }));
  router.post("/:run/access/:item/connect", handle(async (request) => {
    const { projectId, agentId } = callerProject(request);
    if (!oauth) throw refuse("OAuth connections are not available on this server.", 503);
    const { item } = playbooks.accessItem(projectId, request.params.run, request.params.item);
    return oauth.start({ scope: vaultScope(projectId), projectId, runId: request.params.run, item, agent: agentId || null });
  }));
  // waitMs: long poll until the founder answers, capped so proxies keep the request open.
  router.get("/:run/questions/:question", handle((request) => {
    const { projectId } = callerProject(request);
    return playbooks.questionStatus(projectId, request.params.run, request.params.question, { waitMs: Math.min(MAX_WAIT_MS, Math.max(0, Number(request.query.waitMs) || 0)) });
  }));
  return router;
}
