// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import express from "express";
import { SVG_SANDBOX } from "./http/headers.js";
import { IMAGE_EXTENSIONS } from "./project-logo.js";
import { sendConfined } from "./safe-file.js";
import { DEFAULT_SOURCE, NOYAU_LOGO, generateImages, listSocialAssets, resolveSource } from "./social-assets.js";
import { cloudflareInventory, verifyAccess } from "./playbook-verify.js";
import { accountPlan, handleCandidates, validateAccountForm, vaultName } from "../../packages/shared/social-account.js";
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
  return { result, cloudflare };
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

// Avatar and banner sources: images the asset renderer can read (inside the project folder), and the founder's uploads.
const UPLOAD_TYPES = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/svg+xml": ".svg" };
// Base64 of 3 MB fits the 4 MB JSON body the server allows this route.
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
export const UPLOAD_DIR = ".noyau/social/source";
const toPosix = (value) => value.split(path.sep).join("/");

async function sourceImage(root, source) {
  const value = String(source || "");
  if (root && value) {
    const target = (() => { try { return resolveSource(root, value); } catch { return null; } })();
    if (target && IMAGE_EXTENSIONS.has(path.extname(target).toLowerCase()) && await fs.stat(target).then((stat) => stat.isFile(), () => false)) return { file: target, roots: [root] };
  }
  // The default source falls back to Noyau's own logo, as the renderer does.
  if (value === DEFAULT_SOURCE) return { file: NOYAU_LOGO, roots: [path.dirname(NOYAU_LOGO)] };
  return null;
}

async function saveUpload(root, { name, data, mime }) {
  const ext = UPLOAD_TYPES[String(mime || "")];
  if (!ext) throw refuse("Upload a PNG, JPEG, WebP or SVG image.", 400);
  const bytes = Buffer.from(String(data || ""), "base64");
  if (!bytes.length) throw refuse("The image is empty.", 400);
  if (bytes.length > MAX_UPLOAD_BYTES) throw refuse("The image is over 3 MB.", 413);
  const stem = path.basename(String(name || "logo"), path.extname(String(name || ""))).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "logo";
  const relative = `${UPLOAD_DIR}/${stem}-${crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 8)}${ext}`;
  await fs.mkdir(path.join(root, UPLOAD_DIR), { recursive: true });
  await fs.writeFile(resolveSource(root, relative), bytes);
  return relative;
}

// /api/projects/:id/playbooks… : reading needs project read access; every change is the project owner's, from the interface.
// agentBrowser(sessionId) = { name, open, ask } for one of the run's agents, as the conversation shows it.
// playbookEvals = rehearsals ("Run 3 times"); projectRoot(projectId) = the project folder; listImages(roots, { offset, limit, search }) = the project logo service's listing.
export function playbookRoutes({ playbooks, playbookEvals = null, vault, readProject, ownerProject, vaultScope, vaultToken, cloudflareCache = new Map(), fetchImpl, agentBrowser = () => null, projectRoot = () => null, listImages = async () => ({ images: [], hasMore: false }) }) {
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
  router.get(`${P}/marks`, handle((request) => ({ marks: playbooks.marksOf(readProject(request)) })));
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
  // Candidate sources: the project folder's images, as paths relative to it (what the form stores).
  router.get(`${P}/form/:playbook/sources`, handle(async (request) => {
    const projectId = readProject(request);
    formBook(request.params.playbook);
    const root = projectRoot(projectId);
    if (!root) return { images: [], hasMore: false };
    const reply = await listImages([root], { offset: Number(request.query.offset) || 0, limit: Math.min(60, Number(request.query.limit) || 30), search: String(request.query.search || "").slice(0, 80) });
    const images = list(reply.images).map((image) => ({ path: toPosix(path.relative(root, image.path)), name: image.name, relativePath: toPosix(path.relative(root, image.path)) }))
      .filter((image) => image.path && !image.path.startsWith(".."));
    return { images, hasMore: Boolean(reply.hasMore) };
  }));
  router.get(`${P}/form/:playbook/source`, async (request, response, next) => {
    try {
      const projectId = readProject(request);
      formBook(request.params.playbook);
      const found = await sourceImage(projectRoot(projectId), request.query.path);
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
    const root = projectRoot(projectId);
    if (!root) throw refuse("This project has no folder to keep the image in.", 409);
    return { path: await saveUpload(root, request.body || {}) };
  }));
  // Avatars and banners already made for this project on any network: ready choices for the others.
  router.get(`${P}/form/:playbook/assets`, handle(async (request) => {
    const projectId = readProject(request);
    formBook(request.params.playbook);
    const root = projectRoot(projectId);
    return { assets: root ? await listSocialAssets(root) : [] };
  }));
  // Three generated variants of an avatar or a banner, from the form's current answers, at this network's size.
  router.post(`${P}/form/:playbook/generate`, handle(async (request) => {
    const projectId = owner(request);
    const book = formBook(request.params.playbook);
    const root = projectRoot(projectId);
    if (!root) throw refuse("This project has no folder to keep the image in.", 409);
    const kind = request.body?.kind === "avatar" ? "avatar" : "banner";
    const seed = Math.max(1, Math.min(999_999, Math.floor(Number(request.body?.seed)) || 1));
    const input = request.body?.values || {};
    const checked = validateAccountForm({ ...input, email: "form@example.com" });
    const fields = ["brand", "bio", "avatar"].filter((id) => checked.errors[id]);
    if (fields.length) throw Object.assign(refuse(checked.errors[fields[0]], 400), { fields: Object.fromEntries(fields.map((id) => [id, checked.errors[id]])) });
    const plan = accountPlan(book.form.network, checked.values);
    try {
      const images = await generateImages(plan, { projectRoot: root, kind, seed });
      return { kind, seed, images: images.map(({ variant, path: relative, width, height }) => ({ variant, path: relative, width, height })) };
    } catch (error) { throw error.statusCode ? error : refuse(error.message, 400); }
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
  router.get(`${P}/:run`, handle((request) => playbooks.view(playbooks.owned(readProject(request), request.params.run))));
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
  // An agent's question: one option or the founder's own words; DELETE takes the answer back while the agent has not acted.
  router.post(`${P}/:run/questions/:question/answer`, handle((request) => playbooks.answer(owner(request), request.params.run, request.params.question, { option: request.body?.option, text: request.body?.text })));
  router.delete(`${P}/:run/questions/:question/answer`, handle((request) => playbooks.undoAnswer(owner(request), request.params.run, request.params.question)));
  router.post(`${P}/:run/access/:item`, handle(async (request) => {
    const projectId = owner(request);
    const { item } = playbooks.accessItem(projectId, request.params.run, request.params.item);
    const { result, cloudflare } = await saveAndVerify({ vault, scope: vaultScope(projectId), token: vaultToken(request), item, values: request.body?.values, files: request.body?.files, fetchImpl });
    if (cloudflare) cloudflareCache.set(projectId, cloudflare);
    return { result, run: await playbooks.recordAccess(projectId, request.params.run, item.id, result) };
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
export function agentPlaybookRoutes({ playbooks, callerProject, oauth = null, vaultScope = (projectId) => `project-${projectId}` }) {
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
  router.post("/:run/steps/:step", handle((request) => {
    const { projectId } = callerProject(request);
    return playbooks.setStep(projectId, request.params.run, request.params.step, { state: request.body?.state, note: request.body?.note, proof: request.body?.proof, by: "agent" });
  }));
  router.post("/:run/questions", handle(async (request) => {
    const { projectId, agentId } = callerProject(request);
    const { question } = await playbooks.ask(projectId, request.params.run, { question: request.body?.question, options: request.body?.options, stepId: request.body?.stepId, agentId });
    return question;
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
