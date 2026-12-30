// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Administration > Remote access: the easy address. Changing it is for an administrator in person, on this computer, who
// confirms their identity; the computer then asks for its own password in its own window.
import express from "express";
import { fromThisComputer } from "../routes/presence.js";
import { listensOnLan } from "../server-config.js";
import { DESKTOP_ROOT, noDesktopReason } from "./desktop.js";
import { changesOf, disable, easyState, enable, prepare, runAsRoot, stateAfterEnable, whyUnavailable } from "./index.js";
import { describe } from "./certificate.js";
import { readJournal, removeEasyFiles } from "./journal.js";

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const REFUSED = "This computer did not give its agreement. It was left as it was.";
const asDesktopRoot = (script) => runAsRoot(script, { command: DESKTOP_ROOT }).catch((error) => { throw Object.assign(new Error(REFUSED), { code: error.code }); });

/**
 * @param {{
 *   dataDir: string, instanceId: string, config: any, system: any, profiles: { isAdmin(id?: string): boolean },
 *   identity: { methods(id: string): any, passkeyOptions(request: any): Promise<any>, confirm(request: any): Promise<void> },
 *   audit: { record(entry: any): Promise<any> }, asRoot?: (script: string) => Promise<any>, whyNoDesktop?: () => Promise<string | null>,
 *   isHere?: (request: any) => boolean, state?: typeof easyState, stateAfter?: typeof stateAfterEnable, findName?: () => Promise<string>,
 * }} deps
 */
export function easyAddressRoutes({ dataDir, instanceId, config, system, profiles, identity, audit, asRoot = asDesktopRoot, whyNoDesktop = system.whyNoDesktop || noDesktopReason, isHere = fromThisComputer, state = easyState, stateAfter = stateAfterEnable, findName }) {
  const router = express.Router();
  const isOpenToNetwork = () => listensOnLan(config.host) && !system.isLocalOnly;
  // One change at a time. The page asks how it goes: the person may take minutes to answer the system window.
  /** @type {{ action: string, isRunning: boolean, error?: string, notes?: string[] } | null} */
  let job = null;
  const handle = (run) => async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    try { response.json(await run(request)); } catch (error) {
      if (error.retryAfter) response.set("Retry-After", String(error.retryAfter));
      if (error.statusCode && error.statusCode < 500) return response.status(error.statusCode).json({ error: error.message, ...(error.confirmRequired ? { confirmRequired: true } : {}) });
      next(error);
    }
  };
  const adminOnly = (request, response, next) => (profiles.isAdmin(request.profile?.id) && !request.apiTokenId && !request.agentSessionId ? next() : response.status(403).json({ error: "Administrators only." }));

  const view = async (request) => {
    const [current, unsupported, noDesktop] = await Promise.all([state({ dataDir, instanceId, system }), whyUnavailable({ system, config }), whyNoDesktop()]);
    const here = isHere(request);
    return { ...current, unsupported, isOffered: system.isOffered !== false, isHere: here, canAsk: here && !noDesktop, isOpenToNetwork: isOpenToNetwork(), isLocalOnly: Boolean(system.isLocalOnly), command: `noyau easy-address ${current.state === "off" ? "enable" : "disable"}`, repairCommand: "noyau easy-address enable", confirm: identity.methods(request.profile.id), job };
  };

  /** Runs in the background; `job` tells the page. */
  const start = (action, actorId, work) => {
    job = { action, isRunning: true };
    void work().then((notes) => { job = { action, isRunning: false, notes }; }, (error) => { job = { action, isRunning: false, error: error.message }; })
      .then(() => audit.record({ actorId, action: `easy-address.${action}`, details: { ok: !job?.error } }))
      .catch(() => {});
  };
  const allowed = async (request) => {
    if (!isHere(request)) throw fail(403, "Open Noyau on the computer that runs it to change its easy address.");
    if (await whyNoDesktop()) throw fail(409, "This computer cannot show its password window. Run the command in a terminal.");
    if (job?.isRunning) throw fail(409, "A change is already in progress.");
    await identity.confirm(request);
    // Asked again: the confirmation above took time.
    if (job?.isRunning) throw fail(409, "A change is already in progress.");
  };

  // Any account: what its other devices need to trust.
  router.get("/device", handle(async () => {
    const journal = await readJournal(dataDir);
    const certificate = journal && isOpenToNetwork() ? await describe(dataDir, journal.name) : null;
    return certificate ? { url: `https://${certificate.name}`, label: certificate.label, fingerprint: certificate.fingerprint } : { url: null };
  }));

  router.use(adminOnly);
  router.get("/", handle(view));
  /** What switching it on would change, for the person to read before agreeing. */
  router.post("/preview", handle(async () => {
    if (job?.isRunning) throw fail(409, "A change is already in progress.");
    try {
      const prepared = await prepare({ dataDir, system, config, findName });
      if (!prepared.journal) await removeEasyFiles(dataDir);
      return { name: prepared.certificate.name, changes: changesOf(prepared), warnings: prepared.plan.warnings };
    } catch (error) {
      // A reason to read (port taken, name taken), not a failure of the page.
      if (["unsupported", "port_taken", "name_taken", "authority_refused"].includes(error.code)) return { blocked: error.message };
      throw error;
    }
  }));
  router.post("/confirm/options", handle((request) => identity.passkeyOptions(request)));
  router.post("/enable", handle(async (request) => {
    await allowed(request);
    // The name shown with the list of changes; `prepare` refuses any other kind of name.
    const name = String(request.body?.name || "");
    start("enable", request.profile.id, async () => {
      try {
        const prepared = await prepare({ dataDir, system, config, name, findName });
        await enable({ dataDir, system, prepared, asRoot });
        await stateAfter({ dataDir, instanceId, system });
        return prepared.plan.after || [];
      } catch (error) {
        if (!(await readJournal(dataDir))) await removeEasyFiles(dataDir);
        throw error;
      }
    });
    return view(request);
  }));
  router.post("/disable", handle(async (request) => {
    await allowed(request);
    start("disable", request.profile.id, async () => {
      const result = await disable({ dataDir, system, asRoot });
      return result?.left.length ? [`The certificate “Noyau ${result.name}” is still in: ${result.left.join(", ")}. Remove it in that browser's certificate settings.`] : [];
    });
    return view(request);
  }));
  return router;
}
