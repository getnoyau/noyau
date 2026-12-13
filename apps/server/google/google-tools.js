// SPDX-License-Identifier: AGPL-3.0-only
// Agent tool calls on the member's own Google account, with the member's approval before any send, event change or upload.
import crypto from "node:crypto";
import { connectorAccess, googleTool, GOOGLE_TOOLS } from "../../../packages/shared/google-connectors.js";
import { approvalPreview, googleRequest, GOOGLE_HANDLERS } from "./google-api.js";

const APPROVAL_TTL_MS = 30 * 60_000;
const KEPT_PER_PROFILE = 50;
const RESULT_LIMIT = 20_000;

const fail = (message, statusCode = 400, code = undefined) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });

export class GoogleTools {
  constructor({ connect, fetchFn = globalThis.fetch, now = () => Date.now(), onApproval = null }) {
    Object.assign(this, { connect, fetchFn, now, onApproval });
    this.approvals = new Map();
    this.waiters = new Map();
  }

  // Tools this member's agents may call now: connector enabled and its scopes granted.
  available(profileId) {
    const status = this.connect.status(profileId);
    if (!status.account || status.account.needsReconnect) return [];
    return GOOGLE_TOOLS.filter((tool) => this.allowed(tool, status) === null);
  }

  allowed(tool, status) {
    const prefs = status.connectors[tool.connector];
    if (!prefs?.enabled) return `The ${tool.connector} connector is off. The member turns it on in Settings > Connections > Google.`;
    const access = connectorAccess(tool.connector, status.account?.scopes);
    if (tool.write && !prefs.write) return `Writing with ${tool.connector} is not allowed. The member allows it in Settings > Connections > Google.`;
    if (tool.write ? !access.write : !access.read) return `Google has not granted the ${tool.connector} access this needs. The member reconnects in Settings > Connections > Google.`;
    return null;
  }

  // Google's API as this member; the token is only asked for when a request really leaves.
  caller(profileId) {
    return async (url, options) => googleRequest(this.fetchFn, await this.connect.accessToken(profileId), url, options);
  }

  async run(profileId, name, args) {
    const tool = googleTool(name);
    const call = this.caller(profileId);
    const result = await GOOGLE_HANDLERS[name](call, args || {}, { now: this.now });
    await this.connect.touch(profileId, tool.connector);
    return result;
  }

  // agent: { id, name } of the calling agent, shown with the approval and used to find it again from its conversation.
  async call(profileId, name, args = {}, { agent = null } = {}) {
    const tool = googleTool(name);
    if (!tool) throw fail(`Unknown Google tool: ${name}.`, 404);
    const status = this.connect.status(profileId);
    if (!status.account) throw fail("No Google account is connected for this member. Connect one in Settings > Connections > Google.", 409, "google_not_connected");
    const refused = this.allowed(tool, status);
    if (refused) throw fail(refused, 403, "google_not_allowed");
    if (!args || typeof args !== "object" || Array.isArray(args)) throw fail("Arguments must be an object.");
    if (!tool.approval) return { status: "done", result: await this.run(profileId, name, args) };
    return { status: "pending_approval", approval: this.view(await this.request(profileId, tool, args, agent)) };
  }

  async request(profileId, tool, args, agent) {
    const preview = await approvalPreview(this.caller(profileId), tool.name, args);
    this.prune();
    const approval = {
      id: `gapr-${crypto.randomBytes(8).toString("hex")}`, profileId, tool: tool.name, connector: tool.connector, args,
      preview, agent: agent ? { id: agent.id || null, name: agent.name || null } : null,
      status: "pending", createdAt: this.now(), expiresAt: this.now() + APPROVAL_TTL_MS,
    };
    this.approvals.set(approval.id, approval);
    const own = [...this.approvals.values()].filter((item) => item.profileId === profileId);
    for (const old of own.slice(0, Math.max(0, own.length - KEPT_PER_PROFILE))) this.approvals.delete(old.id);
    this.onApproval?.(this.view(approval), profileId);
    return approval;
  }

  prune() {
    for (const approval of this.approvals.values()) {
      if (approval.status === "pending" && approval.expiresAt <= this.now()) this.settle(approval, { status: "expired" });
    }
  }

  // Arguments stay on the server: the view carries the preview only (an upload's content is never echoed back).
  view(approval) {
    const { args: _args, profileId: _profile, ...rest } = approval;
    return rest;
  }

  list(profileId, { sessionId = null } = {}) {
    this.prune();
    return [...this.approvals.values()]
      .filter((item) => item.profileId === profileId && (!sessionId || item.agent?.id === sessionId))
      .sort((a, b) => b.createdAt - a.createdAt).map((item) => this.view(item));
  }

  get(profileId, id) {
    this.prune();
    const approval = this.approvals.get(String(id || ""));
    if (!approval || approval.profileId !== profileId) throw fail("Approval not found.", 404);
    return approval;
  }

  settle(approval, patch) {
    Object.assign(approval, patch, { decidedAt: this.now() });
    for (const resolve of this.waiters.get(approval.id) || []) resolve();
    this.waiters.delete(approval.id);
  }

  async decide(profileId, id, approve) {
    const approval = this.get(profileId, id);
    if (approval.status !== "pending") throw fail(`This request is already ${approval.status}.`, 409);
    if (!approve) {
      this.settle(approval, { status: "denied", args: null });
      return this.view(approval);
    }
    approval.status = "running";
    try {
      const result = await this.run(profileId, approval.tool, approval.args);
      const text = JSON.stringify(result);
      this.settle(approval, { status: "done", result: text.length > RESULT_LIMIT ? { note: "Result too long to keep." } : result, args: null });
    } catch (error) {
      this.settle(approval, { status: "failed", error: error.message, args: null });
    }
    return this.view(approval);
  }

  // Long poll for the agent: returns as soon as the member decides, or after waitMs with the request still pending.
  async wait(profileId, id, waitMs = 0) {
    const approval = this.get(profileId, id);
    if (approval.status === "pending" || approval.status === "running") {
      const delay = Math.min(Math.max(0, Number(waitMs) || 0), 55_000, Math.max(0, approval.expiresAt - this.now()));
      if (delay > 0) {
        await new Promise((resolve) => {
          const done = () => { clearTimeout(timer); resolve(); };
          const timer = setTimeout(done, delay);
          timer.unref?.();
          this.waiters.set(id, [...(this.waiters.get(id) || []), done]);
        });
      }
      this.prune();
    }
    return this.view(approval);
  }
}
