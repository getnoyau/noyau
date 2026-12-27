// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import ToolImportPanel from "../apps/web/src/tool-import-panel.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";

const repo = (name) => `/home/alex/code/${name}`;
const item = (kind, key, name, status, sources, detail = "") => ({ id: `${kind}:${key}`, kind, tool: "timon", sources, name, status, detail, selected: status === "new" && kind !== "agents", data: {} });
const preview = {
  tools: [
    { tool: "timon", label: "Timon", root: "/home/alex/.timon", counts: { projects: 2, agents: 2, mcpServers: 2, skills: 1, automations: 2 },
      reconnect: [{ key: "env:GITHUB_TOKEN", label: "GITHUB_TOKEN", reason: "secret" }, { key: "login:claude:Work", label: "claude · Work", reason: "signIn" }, { key: "webhook:r2", label: "Deploy hook", reason: "webhook" }],
      notImported: [{ key: "history", label: "missions", reason: "history" }, { key: "global-instructions", label: "global-instructions.md", reason: "noMatch" }] },
    { tool: "t3code", label: "T3 Code", root: "/home/alex/.t3/userdata", counts: { projects: 2, agents: 2, mcpServers: 3, skills: 0, automations: 2 }, reconnect: [{ key: "secrets", label: "secrets/ (3)", reason: "secret" }], notImported: [{ key: "keybindings", label: "keybindings.json", reason: "noMatch" }] },
    { tool: "claude-code", label: "Claude Code", root: "/home/alex/.claude", counts: { projects: 3, agents: 0, mcpServers: 2, skills: 4, automations: 0 }, reconnect: [], notImported: [{ key: "CLAUDE.md", label: "CLAUDE.md", reason: "native" }] },
  ],
  items: [
    item("projects", repo("billing-api"), "Billing API", "new", ["Timon", "T3 Code", "Claude Code"], repo("billing-api")),
    item("projects", repo("web"), "Web app with a rather long name to check truncation on phones", "new", ["T3 Code"], repo("web/apps/customer-portal/frontend")),
    item("projects", repo("docs"), "docs", "exists", ["Claude Code"], repo("docs")),
    item("agents", "timon:coder", "API coder", "new", ["Timon"], "claude · opus"),
    item("agents", "t3code:t1", "Fix login flow", "new", ["T3 Code"], "codex · gpt-5.5"),
    item("mcpServers", "github", "github", "new", ["Timon"], "npx -y @modelcontextprotocol/server-github"),
    item("mcpServers", "memory|a", "memory", "exists", ["Claude Code"], "npx -y @modelcontextprotocol/server-memory"),
    item("mcpServers", "memory|b", "memory", "conflict", ["Codex"], "uvx mcp-server-memory"),
    item("skills", "release-notes", "release-notes", "new", ["Timon"], "Draft release notes from merged pull requests."),
    item("automations", "timon:r1", "Morning triage", "new", ["Timon"], "0 9 * * 1-5"),
    item("automations", "t3code:s2", "PR review", "new", ["T3 Code"], "webhook"),
  ],
};
window.apiCalls = [];
window.scanDelay = 0;
async function api(url, options = {}) {
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method: options.method || "GET", body });
  if (url === "/api/admin/import/tools") {
    if (window.scanDelay) await new Promise((resolve) => setTimeout(resolve, window.scanDelay));
    return window.emptyScan ? { tools: [], items: [] } : preview;
  }
  if (url === "/api/admin/import/tools/apply") {
    // A skill with rights of its own: the server asks before importing anything.
    if (window.skillRights && !body.rights) {
      throw Object.assign(new Error("This skill asks for rights of its own."), { body: { code: "skill-rights", skills: [{ name: "release-notes", readable: true, hidden: [".mcp.json"], asks: [{ kind: "tools", detail: "Bash(git push *)" }, { kind: "commands", detail: "git log --oneline" }] }] } });
    }
    const chosen = preview.items.filter((entry) => body.ids.includes(entry.id));
    return {
      created: chosen.filter((entry) => entry.name !== "github").map((entry) => ({ id: entry.id, kind: entry.kind, name: entry.name })),
      skipped: [],
      failed: chosen.filter((entry) => entry.name === "github").map((entry) => ({ id: entry.id, kind: entry.kind, name: entry.name, error: "MCP server name is required." })),
    };
  }
  throw new Error(`Unexpected ${url}`);
}
window.views = [];
createRoot(document.getElementById("root")).render(<section className="settings-section"><ToolImportPanel api={api} onOpenView={(view) => window.views.push(view)} /></section>);
