// SPDX-License-Identifier: AGPL-3.0-only
// Secret access requests: in a project that protects secrets, an agent asks through the "To review" queue;
// once the owner approves, the agent restarts without the secret rules for a limited time.
import express from "express";
import { SECRET_ACCESS_COMMAND } from "./agent-guardrails.js";

export const SECRET_ACCESS_PURPOSE = "secret-access";
export const SECRET_ACCESS_MS = 60 * 60_000;
const MAX_REASON_CHARS = 1_000;

const refuse = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

/** POST /api/agent/secret-access { reason }: a pending card in the project's queue and a notification to its owner. */
export function secretAccessRoutes({ reviews, callerProject, secretsProtected, notify }) {
  const router = express.Router();
  router.post("/api/agent/secret-access", async (request, response) => {
    try {
      const { projectId, agentId, name } = callerProject(request);
      if (!secretsProtected(agentId)) return response.json({ status: "open", message: "Secrets are not protected for this agent: no request needed." });
      const reason = String(request.body?.reason || "").trim().slice(0, MAX_REASON_CHARS);
      if (!reason) throw refuse(`Say why you need the secrets: ${SECRET_ACCESS_COMMAND}`);
      const pending = reviews.pending(projectId).find((item) => item.purpose === SECRET_ACCESS_PURPOSE && item.createdBy?.agentId === agentId);
      const item = await reviews.submit(projectId, { ...(pending ? { id: pending.id } : {}), title: `${name} asks to read secrets`, text: reason }, { agentId, name }, { purpose: SECRET_ACCESS_PURPOSE });
      notify({ projectId, agentId, item });
      response.status(pending ? 200 : 201).json({ status: "pending", id: item.id, message: "Request sent to the project owner. Noyau tells you in this conversation when they decide." });
    } catch (error) {
      response.status(error.statusCode || 500).json({ error: error.message });
    }
  });
  return router;
}

/**
 * The owner decided a secret access card. Approved: the agent gets a time-limited grant and restarts on its
 * conversation (its settings are written at launch). Either way the agent is told.
 */
export async function applySecretAccessDecision({ item, store, restart, send, now = Date.now() }) {
  if (item?.purpose !== SECRET_ACCESS_PURPOSE) return false;
  const agentId = item.createdBy?.agentId;
  const agent = agentId ? store.get(agentId) : null;
  if (!agent) return true;
  if (item.status !== "approved") {
    await send(agentId, "The project owner refused access to secrets. Continue without them, or explain why you need them in a new request.");
    return true;
  }
  const until = now + SECRET_ACCESS_MS;
  await store.set(agentId, { ...agent, secretAccessUntil: until });
  await restart(agentId);
  await send(agentId, `The project owner granted access to secrets until ${new Date(until).toISOString()}. You were restarted on the same conversation so the rules no longer block you.`);
  return true;
}
