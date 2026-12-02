// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { cloudflareInventory, verifyAccess } from "./playbook-verify.js";

const list = (value) => (Array.isArray(value) ? value : []);
const refuse = (message, statusCode = 403) => Object.assign(new Error(message), { statusCode });

// Pasted values only go to the project vault, then straight to the provider check: nothing is echoed back.
export async function saveAndVerify({ vault, scope, token, item, values = {}, files = [], fetchImpl }) {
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
export async function dropFromVault({ vault, scope, token, names }) {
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

// /api/projects/:id/playbooks… : reading needs project read access; every change is the project owner's, from the interface.
export function playbookRoutes({ playbooks, vault, readProject, ownerProject, vaultScope, vaultToken, cloudflareCache = new Map(), fetchImpl }) {
  const router = express.Router();
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request, response)); }
    catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message }); next(error); }
  };
  const owner = (request) => {
    if (request.apiTokenId || request.agentSessionId) throw refuse("Un jeton API ou d'agent ne peut pas piloter un playbook depuis ces routes.");
    return ownerProject(request);
  };
  const P = "/projects/:id/playbooks";

  router.get("/playbooks", handle(() => ({ playbooks: playbooks.catalog() })));
  router.get(P, handle((request) => ({ runs: playbooks.runs(readProject(request)) })));
  router.get("/projects/:id/todo-founder", handle(async (request) => ({ items: await playbooks.founderTodo(readProject(request)) })));
  router.post(P, handle(async (request, response) => {
    const projectId = owner(request);
    const result = await playbooks.apply(request.profile.id, projectId, String(request.body?.playbookId || ""), { settings: request.body?.settings || {} });
    response.status(result.resumed ? 200 : 201);
    return result;
  }));
  router.get(`${P}/:run`, handle((request) => playbooks.view(playbooks.owned(readProject(request), request.params.run))));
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
  router.post(`${P}/:run/launch`, handle((request) => playbooks.launch(owner(request), request.params.run)));
  router.post(`${P}/:run/steps/:step`, handle((request) => playbooks.setStep(owner(request), request.params.run, request.params.step, { state: request.body?.state, note: request.body?.note, by: "founder" })));
  router.post(`${P}/:run/access/:item`, handle(async (request) => {
    const projectId = owner(request);
    const { item } = playbooks.accessItem(projectId, request.params.run, request.params.item);
    const { result, cloudflare } = await saveAndVerify({ vault, scope: vaultScope(projectId), token: vaultToken(request), item, values: request.body?.values, files: request.body?.files, fetchImpl });
    if (cloudflare) cloudflareCache.set(projectId, cloudflare);
    return { result, run: await playbooks.recordAccess(projectId, request.params.run, item.id, result) };
  }));
  return router;
}

// /api/agent/playbooks… : an agent only sees and moves the steps of its own project's runs.
export function agentPlaybookRoutes({ playbooks, callerProject }) {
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
    return playbooks.setStep(projectId, request.params.run, request.params.step, { state: request.body?.state, note: request.body?.note, by: "agent" });
  }));
  return router;
}
