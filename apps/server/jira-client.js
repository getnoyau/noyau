// SPDX-License-Identifier: AGPL-3.0-only
// Jira Cloud REST v3 client: the few calls Noyau needs (who am I, projects, issues, create, transitions, comments).
// The site address is typed by the user, so every call re-checks it does not point at the internal network.
import { providerError } from "./git-provider-api.js";
import { guardedFetch } from "./git-url-guard.js";

const TIMEOUT_MS = 20_000;
const ISSUE_FIELDS = ["summary", "status", "issuetype", "assignee", "updated", "created"];
const DETAIL_FIELDS = [...ISSUE_FIELDS, "description", "comment", "project"];
export const JIRA_PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,9}$/;
export const JIRA_ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;

// Atlassian Document Format: one paragraph per line, plain text only.
export function adf(text) {
  const lines = String(text || "").split(/\r?\n/).slice(0, 200);
  return { type: "doc", version: 1, content: lines.map((line) => (line.trim() ? { type: "paragraph", content: [{ type: "text", text: line.slice(0, 2000) }] } : { type: "paragraph", content: [] })) };
}

export function adfToText(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (node.type === "text") return String(node.text || "");
  if (node.type === "hardBreak") return "\n";
  if (node.type === "mention") return String(node.attrs?.text || "");
  if (!Array.isArray(node.content)) return "";
  const block = ["paragraph", "heading", "blockquote", "listItem", "codeBlock"].includes(node.type);
  const inner = node.content.map(adfToText).join(node.type === "doc" ? "\n" : "");
  return block ? `${inner}\n` : inner;
}

function shapeComment(raw) {
  const body = typeof raw?.body === "string" ? raw.body : adfToText(raw?.body).trim();
  return {
    id: String(raw?.id || ""),
    author: String(raw?.author?.displayName || raw?.author?.emailAddress || ""),
    created: raw?.created || null,
    body: body.slice(0, 4000),
    internal: raw?.jsdPublic === false,
  };
}

function shapeIssue(raw, baseUrl, { detailed = false } = {}) {
  const fields = raw?.fields || {};
  const key = String(raw?.key || "");
  const base = {
    key,
    id: String(raw?.id || ""),
    summary: String(fields.summary || "").slice(0, 300),
    status: String(fields.status?.name || ""),
    category: String(fields.status?.statusCategory?.key || "new"),
    type: String(fields.issuetype?.name || ""),
    assignee: fields.assignee?.displayName || null,
    assigneeId: fields.assignee?.accountId || null,
    updated: fields.updated || null,
    created: fields.created || null,
    url: `${baseUrl}/browse/${encodeURIComponent(key)}`,
  };
  if (!detailed) return base;
  const rawComments = Array.isArray(fields.comment?.comments) ? fields.comment.comments : [];
  return {
    ...base,
    description: adfToText(fields.description).trim().slice(0, 8000),
    isServiceDesk: fields.project?.projectTypeKey === "service_desk",
    comments: rawComments.slice(-30).map(shapeComment),
  };
}

const REVIEW_NAME = /review|revue|relecture|test|qa|valid|verif|vérif/i;

// Jira status category (new, indeterminate, done) to a Noyau column; review-like names land in review.
export function noyauStatus(issue, { doing = null, review = "review" } = {}) {
  if (issue.category === "done") return "done";
  if (issue.category === "indeterminate") return REVIEW_NAME.test(issue.status) && review ? review : doing || "todo";
  return "todo";
}

// The transition that takes the issue to the Noyau column, or null when the workflow has none.
export function pickTransition(transitions, target, { review = "review" } = {}) {
  const to = (item) => ({ name: String(item?.to?.name || item?.name || ""), category: String(item?.to?.statusCategory?.key || "") });
  const list = (transitions || []).map((item) => ({ id: String(item.id), ...to(item) }));
  if (target === "done") return list.find((item) => item.category === "done") || null;
  if (target === "todo") return list.find((item) => item.category === "new") || null;
  const progress = list.filter((item) => item.category === "indeterminate");
  if (target === review) return progress.find((item) => REVIEW_NAME.test(item.name)) || null;
  return progress.find((item) => !REVIEW_NAME.test(item.name)) || progress[0] || null;
}

const TYPE_NAMES = { bug: ["Bug"], feature: ["Story", "Feature", "Task", "Tâche"], chore: ["Task", "Tâche", "Chore"] };
export function noyauType(name) {
  if (/bug|anomal/i.test(name)) return "bug";
  if (/story|feature|epic|évolution|evolution|improvement|amélioration/i.test(name)) return "feature";
  return name ? "chore" : null;
}

export function jiraClient({ baseUrl, email, token, fetchFn = null, allowPrivate = false, lookup } = {}) {
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;

  async function send(apiPath, { method = "GET", body } = {}) {
    const url = new URL(`${baseUrl}/rest/api/3${apiPath}`);
    const headers = { authorization: auth, accept: "application/json", "user-agent": "noyau" };
    if (body !== undefined) headers["content-type"] = "application/json";
    let response;
    try {
      response = await guardedFetch(url.href, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) }, { allowPrivate, lookup, fetchFn });
    } catch (error) {
      if (error?.statusCode) throw error;
      throw providerError("Jira is currently unreachable.", 502);
    }
    if (response.ok) {
      const text = response.status === 204 ? "" : await response.text();
      return text.trim() ? JSON.parse(text) : null;
    }
    let message = "";
    try { const data = await response.json(); message = [...(data?.errorMessages || []), ...Object.values(data?.errors || {})].join(", ") || String(data?.message || ""); } catch {}
    message = message.replace(/[\r\n]+/g, " ").slice(0, 200);
    const status = response.status;
    if (status === 401) throw providerError("Token rejected by Jira: check the email address and API token.", 400, { publicCode: "jira-token-rejected" });
    if (status === 429) throw providerError("Jira rate limit reached: try again in a few minutes.", 429, { rateLimited: true });
    if (status === 403) throw providerError(`Jira refused access: the account lacks the required permission.${message ? ` (${message})` : ""}`, 403);
    if (status === 404) throw providerError("Not found on Jira (or the account does not have access).", 404);
    if (status >= 300 && status < 400) throw providerError("Jira responded with a redirect, refused for security.", 502);
    if (status >= 400 && status < 500) throw providerError(`Jira rejected the request${message ? `: ${message}` : "."}`, 400);
    throw providerError(`Jira responded with ${status}.`, 502);
  }

  const projectKey = (value) => {
    const key = String(value || "").trim().toUpperCase();
    if (!JIRA_PROJECT_KEY.test(key)) throw providerError("Invalid Jira project key.");
    return key;
  };
  const issueKey = (value) => {
    const key = String(value || "").trim().toUpperCase();
    if (!JIRA_ISSUE_KEY.test(key)) throw providerError("Invalid Jira issue key.");
    return key;
  };

  return {
    async myself() {
      const me = await send("/myself");
      if (!me?.accountId) throw providerError("Unexpected Jira response.", 502);
      return { accountId: String(me.accountId), displayName: String(me.displayName || me.emailAddress || "").slice(0, 80) };
    },
    async projects({ search = "" } = {}) {
      const query = new URLSearchParams({ maxResults: "50", orderBy: "name" });
      if (search) query.set("query", String(search).slice(0, 80));
      const data = await send(`/project/search?${query}`);
      return (data?.values || []).filter((item) => JIRA_PROJECT_KEY.test(item?.key)).map((item) => ({ key: item.key, name: String(item.name || item.key).slice(0, 120) }));
    },
    // Open issues, plus those closed in the last 30 days so a close done in Jira reaches Noyau.
    async issues(key, { max = 100 } = {}) {
      const jql = `project = "${projectKey(key)}" AND (statusCategory != Done OR updated >= -30d) ORDER BY updated DESC`;
      const data = await send("/search/jql", { method: "POST", body: { jql, fields: ISSUE_FIELDS, maxResults: Math.min(Math.max(Number(max) || 100, 1), 100) } });
      return (data?.issues || []).filter((item) => JIRA_ISSUE_KEY.test(item?.key)).map((item) => shapeIssue(item, baseUrl));
    },
    async search({ query = "", max = 40 } = {}) {
      const q = String(query || "").trim().slice(0, 120);
      const safe = q.replace(/["\\]/g, " ").trim();
      const jql = JIRA_ISSUE_KEY.test(q.toUpperCase())
        ? `key = "${q.toUpperCase()}"`
        : safe
          ? `text ~ "${safe}" AND (statusCategory != Done OR updated >= -30d) ORDER BY updated DESC`
          : "statusCategory != Done ORDER BY updated DESC";
      const data = await send("/search/jql", { method: "POST", body: { jql, fields: ISSUE_FIELDS, maxResults: Math.min(Math.max(Number(max) || 40, 1), 100) } });
      return (data?.issues || []).filter((item) => JIRA_ISSUE_KEY.test(item?.key)).map((item) => shapeIssue(item, baseUrl));
    },
    async issue(key) {
      return shapeIssue(await send(`/issue/${issueKey(key)}?fields=${ISSUE_FIELDS.join(",")}`), baseUrl);
    },
    async issueDetail(key) {
      const k = issueKey(key);
      const [raw, transitions] = await Promise.all([
        send(`/issue/${k}?fields=${DETAIL_FIELDS.join(",")}`),
        send(`/issue/${k}/transitions`).then((data) => data?.transitions || [], () => []),
      ]);
      return {
        issue: shapeIssue(raw, baseUrl, { detailed: true }),
        transitions: transitions.map((item) => ({
          id: String(item.id),
          name: String(item.name || item.to?.name || ""),
          to: String(item.to?.name || item.name || ""),
          category: String(item.to?.statusCategory?.key || ""),
        })),
      };
    },
    async assignees(key, { query = "" } = {}) {
      const params = new URLSearchParams({ issueKey: issueKey(key), maxResults: "25" });
      if (query) params.set("query", String(query).slice(0, 80));
      const data = await send(`/user/assignable/search?${params}`);
      return (Array.isArray(data) ? data : [])
        .filter((user) => user?.accountId)
        .map((user) => ({ accountId: String(user.accountId), displayName: String(user.displayName || user.emailAddress || user.accountId).slice(0, 120) }));
    },
    async assign(key, accountId) {
      await send(`/issue/${issueKey(key)}/assignee`, { method: "PUT", body: { accountId: accountId ? String(accountId) : null } });
    },
    async create(key, { summary, type = "feature", description = "" }) {
      const project = projectKey(key);
      const meta = await send(`/issue/createmeta/${project}/issuetypes`);
      const types = meta?.issueTypes || meta?.values || [];
      const usable = types.filter((item) => !item.subtask);
      const wanted = TYPE_NAMES[type] || TYPE_NAMES.feature;
      const issueType = wanted.map((name) => usable.find((item) => String(item.name).toLowerCase() === name.toLowerCase())).find(Boolean) || usable[0];
      if (!issueType) throw providerError("No issue type available in this Jira project.", 400);
      const fields = { project: { key: project }, summary: String(summary || "").replace(/[\r\n]+/g, " ").slice(0, 250), issuetype: { id: String(issueType.id) } };
      if (description) fields.description = adf(description);
      const created = await send("/issue", { method: "POST", body: { fields } });
      if (!JIRA_ISSUE_KEY.test(created?.key)) throw providerError("Unexpected Jira response.", 502);
      return { key: created.key, url: `${baseUrl}/browse/${created.key}`, type: noyauType(issueType.name) };
    },
    async transitions(key) {
      return (await send(`/issue/${issueKey(key)}/transitions`))?.transitions || [];
    },
    async transition(key, id) {
      await send(`/issue/${issueKey(key)}/transitions`, { method: "POST", body: { transition: { id: String(id) } } });
    },
    async comment(key, text, { internal } = {}) {
      const body = { body: adf(text) };
      if (typeof internal === "boolean") {
        body.properties = [{ key: "sd.public.comment", value: { internal } }];
      }
      await send(`/issue/${issueKey(key)}/comment`, { method: "POST", body });
    },
  };
}
