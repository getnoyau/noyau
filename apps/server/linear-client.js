// SPDX-License-Identifier: AGPL-3.0-only
// Linear GraphQL API client for unified issue browsing, creation, transitions, and comments.
// API keys are sealed per profile on disk and never exposed back to the browser.
import fs from "node:fs/promises";
import path from "node:path";
import { cipherKey } from "./secret-box.js";
import { seal, open } from "./vault.js";

const LINEAR_URL = "https://api.linear.app/graphql";
const TIMEOUT_MS = 15_000;

export function linearClient(apiKey, { fetchFn = fetch } = {}) {
  async function gql(query, variables = {}) {
    const response = await fetchFn(LINEAR_URL, {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/json",
        "user-agent": "noyau",
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw Object.assign(new Error(response.status === 401 ? "Linear rejected the API key." : `Linear responded with HTTP ${response.status}.`), { statusCode: response.status === 401 ? 400 : 502 });
    }
    const payload = await response.json();
    if (payload.errors?.length) {
      throw Object.assign(new Error(payload.errors[0].message || "Linear GraphQL error."), { statusCode: 400 });
    }
    return payload.data;
  }

  return {
    async viewer() {
      const data = await gql("{ viewer { id name email } teams(first: 30) { nodes { id key name states { nodes { id name type } } } } }");
      if (!data?.viewer?.id) throw Object.assign(new Error("Unexpected Linear response."), { statusCode: 502 });
      return {
        viewer: { id: data.viewer.id, name: data.viewer.name || data.viewer.email || "Linear user" },
        teams: (data.teams?.nodes || []).map((t) => ({
          id: t.id,
          key: t.key,
          name: t.name,
          states: (t.states?.nodes || []).map((s) => ({ id: s.id, name: s.name, type: s.type })),
        })),
      };
    },
    async issues({ teamId = "", query = "", first = 40 } = {}) {
      const filter = {};
      if (teamId) filter.team = { id: { eq: String(teamId) } };
      if (query) filter.title = { containsIgnoreCase: String(query).slice(0, 80) };
      const data = await gql(
        `query($first: Int!, $filter: IssueFilter) {
          issues(first: $first, filter: $filter, orderBy: updatedAt) {
            nodes { id identifier title description url priority updatedAt state { id name type } assignee { id name } team { id key name } }
          }
        }`,
        { first: Math.min(Math.max(Number(first) || 40, 1), 80), filter: Object.keys(filter).length ? filter : undefined },
      );
      return (data?.issues?.nodes || []).map((item) => ({
        id: item.id,
        key: item.identifier,
        summary: String(item.title || "").slice(0, 300),
        description: String(item.description || "").slice(0, 4000),
        url: item.url,
        priority: item.priority ?? 0,
        updated: item.updatedAt,
        status: item.state?.name || "",
        statusId: item.state?.id || null,
        category: item.state?.type || "unstarted",
        assignee: item.assignee?.name || null,
        teamId: item.team?.id || null,
        teamKey: item.team?.key || "",
      }));
    },
    async create({ teamId, title, description = "" }) {
      const data = await gql(
        `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier title url } } }`,
        { input: { teamId: String(teamId), title: String(title || "").slice(0, 250), description: String(description || "").slice(0, 6000) } },
      );
      if (!data?.issueCreate?.success) throw Object.assign(new Error("Linear could not create the issue."), { statusCode: 400 });
      return data.issueCreate.issue;
    },
    async transition(id, stateId) {
      const data = await gql(
        `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id state { id name type } } } }`,
        { id: String(id), input: { stateId: String(stateId) } },
      );
      if (!data?.issueUpdate?.success) throw Object.assign(new Error("Linear could not update the issue state."), { statusCode: 400 });
      return data.issueUpdate.issue;
    },
    async comment(id, body) {
      const data = await gql(
        `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id createdAt } } }`,
        { input: { issueId: String(id), body: String(body || "").slice(0, 4000) } },
      );
      if (!data?.commentCreate?.success) throw Object.assign(new Error("Linear could not post the comment."), { statusCode: 400 });
      return data.commentCreate.comment;
    },
  };
}

export const linearSecretKey = (signingSecret) => cipherKey("linear-accounts", signingSecret);

export class LinearAccountStore {
  constructor(file, secretKey) {
    this.file = file;
    this.key = linearSecretKey(secretKey);
    this.records = {};
  }

  async load() {
    try { this.records = JSON.parse(await fs.readFile(this.file, "utf8")) || {}; } catch { this.records = {}; }
    return this.records;
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.records, null, 2), { mode: 0o600 });
    await fs.rename(tmp, this.file);
  }

  get(profileId) {
    const rec = this.records[profileId];
    if (!rec) return null;
    return { viewerName: rec.viewerName, teams: rec.teams || [], connectedAt: rec.connectedAt };
  }

  client(profileId) {
    const rec = this.records[profileId];
    if (!rec?.sealedKey) throw Object.assign(new Error("Linear is not connected."), { statusCode: 404 });
    const { apiKey } = open(this.key, rec.sealedKey);
    return linearClient(apiKey);
  }

  async connect(profileId, apiKey) {
    const key = String(apiKey || "").trim();
    if (!key) throw Object.assign(new Error("Linear API key is required."), { statusCode: 400 });
    const info = await linearClient(key).viewer();
    this.records[profileId] = {
      viewerName: info.viewer.name,
      teams: info.teams,
      sealedKey: seal(this.key, { apiKey: key }),
      connectedAt: new Date().toISOString(),
    };
    await this.save();
    return this.get(profileId);
  }

  async remove(profileId) {
    delete this.records[profileId];
    await this.save();
    return true;
  }
}
