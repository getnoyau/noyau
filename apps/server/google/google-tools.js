// SPDX-License-Identifier: AGPL-3.0-only
// Agent tool calls on the member's own Google account, with the member's approval before any send, event change or upload.
import { ApprovalQueue } from "../approval-queue.js";
import { connectorAccess, googleTool, GOOGLE_TOOLS } from "../../../packages/shared/google-connectors.js";
import { SECURITY_MAIL, isSecurityMail } from "./sign-in-codes.js";
import { approvalPreview, googleRequest, GOOGLE_HANDLERS } from "./google-api.js";

const RESULT_LIMIT = 20_000;

const fail = (message, statusCode = 400, code = undefined) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });

export class GoogleTools extends ApprovalQueue {
  // isUnattended(agentId): this agent works under "Full autonomy", where codes, links and alerts of a sign-in are kept from it.
  constructor({ connect, fetchFn = globalThis.fetch, now, onApproval, isUnattended = () => false }) {
    super({ prefix: "gapr", now, onApproval });
    Object.assign(this, { connect, fetchFn, isUnattended });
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
    if (!tool.approval) return { status: "done", result: this.withoutSecurityMail(name, await this.run(profileId, name, args), agent) };
    return { status: "pending_approval", approval: this.view(await this.request(profileId, tool, args, agent)) };
  }

  withoutSecurityMail(name, result, agent) {
    if (!agent?.id || !name.startsWith("gmail_") || !this.isUnattended(agent.id)) return result;
    if (name === "gmail_read" && isSecurityMail(result.subject, result.body)) throw fail(SECURITY_MAIL, 403, "google_security_mail");
    if (name !== "gmail_search") return result;
    const messages = result.messages.filter(({ subject, snippet }) => !isSecurityMail(subject, snippet));
    const withheld = result.messages.length - messages.length;
    return withheld ? { total: messages.length, messages, withheld, note: SECURITY_MAIL } : result;
  }

  async request(profileId, tool, args, agent) {
    const preview = await approvalPreview(this.caller(profileId), tool.name, args);
    return this.add(profileId, { tool: tool.name, connector: tool.connector, args, preview, agent: agent ? { id: agent.id || null, name: agent.name || null } : null });
  }

  async perform(approval) {
    const result = await this.run(approval.profileId, approval.tool, approval.args);
    return { result: JSON.stringify(result).length > RESULT_LIMIT ? { note: "Result too long to keep." } : result };
  }
}
