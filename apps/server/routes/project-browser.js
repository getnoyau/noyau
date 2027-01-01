// SPDX-License-Identifier: AGPL-3.0-only
// /api/projects/:id/browser: the project's own Google Chrome. The computer owner's, from the interface only.
import express from "express";
import { ACCOUNT_READERS } from "../comments/account-readers.js";
import { COMMENT_NETWORKS } from "../../../packages/shared/comment-networks.js";
import { isSameName } from "../comments/comment-rules.js";
import { httpError } from "../http-error.js";

const STATE_OF = { match: "connected", otherAccount: "otherAccount", signedOut: "signedOut" };

// One line per network an account can be read on, whether the project comments there or not; the state is from the last check made in this browser.
export function browserAccounts(settings = {}) {
  return Object.keys(ACCOUNT_READERS).map((id) => {
    const one = settings[id] || {};
    const check = one.handle && one.accountCheck && isSameName(id, one.accountCheck.handle, one.handle) ? one.accountCheck : null;
    return { id, label: COMMENT_NETWORKS[id].label, account: one.handle || "", state: STATE_OF[check?.outcome] || "unknown", seen: check?.seen || "", checkedAt: check?.at || null };
  });
}

// What keeps this computer from having one, one thing at a time: Chrome first, then computer control (screen-control/missing-piece.js).
async function whatIsMissing(browsers, computerMissing) {
  if (!browsers.binary) return { code: "chromeUnsupported", action: null, message: "A browser of its own is not available on this computer yet." };
  if (!await browsers.isInstalled()) return { code: "chromeAbsent", action: null, message: "Google Chrome is not installed on this computer." };
  return computerMissing();
}

// computerMissing(): null, or what computer control misses, with isUnavailable when this computer cannot be controlled at all.
export function projectBrowserRoutes({ browsers, ownerProject, projectName, comments, computerMissing }) {
  const router = express.Router();
  const P = "/projects/:id/browser";
  const handler = (work) => async (request, response, next) => {
    try {
      if (request.apiTokenId || request.agentSessionId) throw httpError("A project's browser is set up by a person, from Noyau.", 403);
      const projectId = ownerProject(request);
      await work(request, projectId);
      const isCreated = browsers.has(projectId);
      const missing = await whatIsMissing(browsers, computerMissing);
      response.set("Cache-Control", "no-store").json({
        available: !missing || missing.isUnavailable === false, missing, created: isCreated,
        running: isCreated && (await browsers.running()).has(projectId),
        allPages: isCreated && (await browsers.record(projectId)).allPages === true,
        networks: browserAccounts(comments.state(projectId).networks),
      });
    } catch (error) {
      next(error);
    }
  };
  router.get(P, handler(async () => {}));
  router.post(P, handler(async (_request, projectId) => {
    if (browsers.has(projectId)) return;
    await browsers.create(projectId, { name: projectName(projectId) });
    // What was checked in the person's browser says nothing of this one.
    await comments.forgetAccountChecks(projectId);
  }));
  router.put(P, handler(async (request, projectId) => {
    if (!browsers.has(projectId)) throw httpError("This project has no browser of its own.", 409);
    await browsers.setAllPages(projectId, request.body?.allPages === true);
  }));
  // Opens a site there for the person to sign in: a page Noyau's agents never write in, since none of them opened it.
  router.post(`${P}/open`, handler(async (request, projectId) => {
    const network = String(request.body?.network || "");
    if (network && !ACCOUNT_READERS[network]) throw httpError("Unknown network.", 400);
    await browsers.open(projectId, network ? ACCOUNT_READERS[network].url : "chrome://newtab/");
  }));
  return router;
}
