// SPDX-License-Identifier: AGPL-3.0-only
// /api/admin/update : nouvelle version de Noyau, réglages de la vérification et mise à jour en un clic.
// Réservé à l'admin connecté lui-même (ni jeton API, ni agent) ; la mise à jour redemande le mot de passe ou une clé d'accès.
import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { installKind } from "./release-update.js";
import { compareSemver } from "./update-check.js";

const fail = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };

export async function readUpdateStatus(dataDir) {
  const status = JSON.parse(await fs.readFile(path.join(dataDir, "update", "status.json"), "utf8").catch(() => "null"));
  // Processus disparu en pleine mise à jour (machine éteinte) : ne bloque pas une nouvelle tentative.
  const stale = status?.state === "running" && (status.pid ? !alive(status.pid) : Date.now() - Date.parse(status.startedAt || 0) > 60_000);
  if (stale) Object.assign(status, { state: "failed", error: status.error || "La mise à jour s'est arrêtée en cours de route." });
  return status;
}

/** Lance update-runner.mjs détaché : il survit au redémarrage du service qu'il provoque. */
export async function spawnRunner({ appDir, dataDir, job, execPath = process.execPath }) {
  const dir = path.join(dataDir, "update");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const jobFile = path.join(dir, `job-${Date.now()}.json`);
  await fs.writeFile(jobFile, JSON.stringify(job), { mode: 0o600 });
  const logFile = await fs.open(path.join(dir, "update.log"), "w", 0o600);
  try {
    const child = spawn(execPath, [path.join(appDir, "server", "update-runner.mjs"), jobFile], { cwd: dir, detached: true, stdio: ["ignore", logFile.fd, logFile.fd], env: { ...process.env, NOYAU_UPDATE_RUNNER: "1" } });
    child.unref();
    return child.pid;
  } finally { await logFile.close(); }
}

export function updateRoutes({
  checker, profiles, passkeys = null, secret, throttle, audit, appDir, dataDir, implementation, port, host,
  env = process.env, rp, spawnJob = spawnRunner, kind = installKind,
}) {
  const router = express.Router();
  router.use((request, response, next) => (profiles.isAdmin(request.profile?.id) && !request.apiTokenId && !request.agentSessionId ? next() : response.status(403).json({ error: "Réservé aux administrateurs." })));
  const handle = (fn) => async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    try { response.json(await fn(request, response)); } catch (error) { next(error); }
  };
  let kindCache = null;
  const install = async () => (kindCache ||= kind({ appDir, dataDir, env, repo: checker.settings().repo }).catch((error) => ({ kind: "unknown", inPlace: false, command: null, reason: error.message })));
  const view = async () => {
    // Lecture sans attendre GitHub : le minuteur rafraîchit ; seul un tout premier affichage interroge l'API.
    await checker.load();
    const known = checker.state();
    const [state, how, status, service] = await Promise.all([known.checkedAt || !known.settings.enabled ? known : checker.check().catch(() => checker.state()), install(), readUpdateStatus(dataDir), implementation.service.status().catch(() => null)]);
    return { ...state, install: { ...how, service: Boolean(service?.installed) }, status };
  };
  const confirmMethods = (profileId) => ({ password: Boolean(profiles.getPublic(profileId)?.hasPassword), passkeys: passkeys?.list(profileId).length || 0 });

  router.get("/", handle(async (request) => ({ ...(await view()), confirm: confirmMethods(request.profile.id) })));
  router.post("/check", handle(async (request) => {
    await checker.check({ force: true });
    return { ...(await view()), confirm: confirmMethods(request.profile.id) };
  }));
  router.put("/settings", handle(async (request) => {
    const body = request.body || {};
    if (checker.settings().lockedByEnv && body.enabled === true) throw fail(409, "La vérification est coupée par NOYAU_UPDATE_CHECK=0 dans l'environnement du serveur.");
    const settings = await checker.setSettings({ enabled: typeof body.enabled === "boolean" ? body.enabled : undefined, channel: body.channel });
    await audit.record({ actorId: request.profile.id, action: "update.settings", details: { enabled: settings.enabled, channel: settings.channel } });
    return { ...(await view()), confirm: confirmMethods(request.profile.id) };
  }));
  router.post("/confirm/options", handle(async (request) => {
    if (!passkeys || !confirmMethods(request.profile.id).passkeys) throw fail(400, "Aucune clé d'accès sur ce compte.");
    return passkeys.authenticationOptions({ profileId: request.profile.id, rpID: rp(request).rpID });
  }));

  const confirmIdentity = async (request) => {
    const remote = `update:${request.ip || request.socket.remoteAddress || "unknown"}`;
    const retry = throttle.retryAfter(remote);
    if (retry) throw fail(429, "Trop de tentatives. Réessayez plus tard.", { retryAfter: retry });
    const { password, passkey } = request.body || {};
    let ok = false;
    if (typeof password === "string" && password) ok = Boolean(profiles.authenticate(password, request.profile.id, secret));
    else if (passkey && passkeys) {
      const identity = await passkeys.authenticate(passkey, { origin: rp(request).origin }).catch(() => null);
      ok = identity?.profileId === request.profile.id;
    }
    if (!ok) {
      throttle.fail(remote);
      throw fail(401, "Confirmation refusée : mot de passe ou clé d'accès incorrects.", { confirmRequired: true });
    }
    throttle.clear(remote);
  };

  router.post("/apply", async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    try {
      await confirmIdentity(request);
      const state = checker.state();
      const latest = state.latest;
      const wanted = String(request.body?.version || "");
      if (!latest || latest.version !== wanted) throw fail(409, "Cette version n'est plus la dernière annoncée : vérifie à nouveau.");
      if (compareSemver(latest.version, state.current) <= 0) throw fail(409, `Noyau ${state.current} est déjà à jour : pas de retour en arrière.`);
      const how = await install();
      if (!how.inPlace) throw fail(409, how.reason || "Mise à jour en place impossible sur cette installation.");
      const service = await implementation.service.status().catch(() => null);
      if (!service?.installed || !implementation.service.restartCommand?.()) throw fail(409, "Noyau ne tourne pas comme service : lance « noyau update » dans un terminal.");
      const current = await readUpdateStatus(dataDir);
      if (current?.state === "running") throw fail(409, "Une mise à jour est déjà en cours.");
      await audit.record({ actorId: request.profile.id, action: "update.start", details: { from: state.current, to: latest.version } });
      const job = { appDir, dataDir, port, host, actorId: request.profile.id, from: state.current, release: latest };
      // Statut posé avant le lancement : l'écran suit la progression sans attendre le processus, qui le réécrit ensuite.
      const statusFile = path.join(dataDir, "update", "status.json");
      await fs.mkdir(path.dirname(statusFile), { recursive: true, mode: 0o700 });
      await fs.writeFile(statusFile, JSON.stringify({ state: "running", from: state.current, to: latest.version, tag: latest.tag, pid: null, startedAt: new Date().toISOString(), steps: [] }), { mode: 0o600 });
      try { await spawnJob({ appDir, dataDir, job }); } catch (error) {
        await fs.writeFile(statusFile, JSON.stringify({ state: "failed", from: state.current, to: latest.version, error: `Lancement impossible : ${error.message}`, steps: [] }), { mode: 0o600 });
        throw error;
      }
      response.status(202).json({ status: await readUpdateStatus(dataDir) });
    } catch (error) {
      if (error.retryAfter) response.set("Retry-After", String(error.retryAfter));
      if (error.statusCode && error.statusCode < 500) return response.status(error.statusCode).json({ error: error.message, ...(error.confirmRequired ? { confirmRequired: true } : {}) });
      next(error);
    }
  });

  // Suivi léger pendant la mise à jour : le serveur redémarre au milieu, le client réessaie.
  router.get("/status", handle(async () => ({ status: await readUpdateStatus(dataDir) })));
  return router;
}
