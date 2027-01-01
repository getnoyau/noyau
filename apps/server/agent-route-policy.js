// SPDX-License-Identifier: AGPL-3.0-only
// Deny-by-default surface of agent tokens (nya_…): only what the agent CLIs and hooks call.
// Anything else (admin, SSH keys, plugin administration and pages, automations, server/exposure config, file grants, credentials) is refused.
const ID = "[^/]+";
// Express routes these words to their own handlers before /files/:filename.
const FILE_NAME = "(?!(?:sort|trash|folders|move|tell-agent|grant)$)[^/]+";

const rule = (methods, pattern) => ({ methods: new Set(methods.split(" ")), pattern: new RegExp(`^${pattern}$`) });

export const AGENT_ROUTES = [
  // Identity and context (server/agent-context.js, scripts/noyau-file.mjs).
  rule("GET", "/api/agent/self"),
  rule("GET", "/api/profiles"),
  rule("GET", "/api/projects"),
  rule("GET", "/api/sessions"),
  // Turn and context-window hooks of a sandboxed agent; /api/hooks checks the caller is the agent itself.
  rule("POST", "/api/hooks/notify"),
  rule("POST", "/api/hooks/claude-statusline"),
  // scripts/noyau-agent.mjs: list, read, send, create, team, assign, stop, restart, alias, rename, memory, chrome.
  rule("GET", "/api/agent-tools/agents"),
  rule("POST", "/api/agent-tools/agents/create"),
  rule("GET", `/api/agent-tools/agents/${ID}/context`),
  rule("POST", `/api/agent-tools/agents/${ID}/(?:send|assign-project|stop|restart|aliases|name)`),
  rule("GET PUT", `/api/agent-tools/agents/${ID}/memory`),
  rule("GET POST DELETE", `/api/agent-tools/agents/${ID}/memory/(?:notes|usage|compact|history)(?:/${ID})?(?:/restore)?`),
  // Its own memory only (routes/agent-memory.js); answering a constraint request stays with a person.
  rule("PUT", `/api/agent-tools/agents/${ID}/memory/work`),
  rule("GET", `/api/agent-tools/agents/${ID}/memory/(?:search|items/${ID})`),
  rule("GET POST", `/api/agent-tools/agents/${ID}/memory/facts`),
  rule("POST", `/api/agent-tools/agents/${ID}/memory/facts/${ID}/(?:confirm|archive)`),
  rule("POST", "/api/agent-tools/team"),
  rule("POST", "/api/agent-tools/inbox(?:/ack)?"),
  // noyau-agent.mjs engine: the founder lets agents move an agent to another engine (routes/session-migrate.js checks access).
  rule("POST", `/api/sessions/${ID}/migrate`),
  // noyau-agent.mjs models / model: read the real model list, change an agent's model on its current engine.
  rule("GET", "/api/agent-tools/models"),
  rule("POST", `/api/sessions/${ID}/engine-options`),
  rule("POST", "/api/agent-tools/chrome"),
  rule("POST", "/api/agent-tools/claude-design"),
  // Vault: names and injection only, never a value.
  rule("GET", "/api/vault/names"),
  rule("POST", "/api/vault/(?:requests|inject|secrets)"),
  // scripts/noyau-playbook.mjs: its project's runs and its own steps; never the access session.
  rule("GET", "/api/agent/playbooks"),
  rule("POST", `/api/agent/playbooks/${ID}/steps/${ID}`),
  rule("POST", `/api/agent/playbooks/${ID}/steps/${ID}/values`),
  rule("GET", `/api/agent/playbooks/${ID}/connections`),
  // noyau-social.mjs assets: the avatar or banner picked in the run's form (routes: only the source the run holds).
  rule("GET", `/api/agent/playbooks/${ID}/images/(?:avatar|banner)`),
  rule("POST", `/api/agent/playbooks/${ID}/questions`),
  rule("GET DELETE", `/api/agent/playbooks/${ID}/questions/${ID}`),
  rule("POST", `/api/agent/playbooks/${ID}/existing-account`),
  rule("POST", `/api/agent/playbooks/${ID}/access/${ID}/connect`),
  // scripts/noyau-access.mjs: the key it was started to create (access-setup-routes.js checks it is its own); never a value.
  rule("GET", "/api/agent/access-setups"),
  rule("POST", `/api/agent/access-setups/${ID}/(?:check|resume|fail|account|app)`),
  // Its project's "To validate" queue: submit, read comments, mark them applied; deciding stays with the founder.
  rule("GET POST", "/api/agent/reviews"),
  rule("POST", `/api/agent/reviews/${ID}/applied`),
  // scripts/noyau-comments.mjs: rounds and proposed comments of its project; claim/result/prepare only work on enabled modes.
  rule("GET", "/api/agent/comments(?:/incoming)?"),
  rule("POST", "/api/agent/comments/(?:rounds|rounds/end|cards|own-answers|topics|communities)"),
  rule("POST", `/api/agent/comments/cards/${ID}/(?:claim|account|result|prepare|prepared)`),
  rule("POST", `/api/agent/comments/communities/${ID}/verdict`),
  // Shared AI jobs.
  rule("GET", "/api/ai/workers"),
  rule("GET POST", "/api/ai/jobs"),
  rule("GET", `/api/ai/jobs/${ID}`),
  rule("POST", `/api/ai/jobs/${ID}/cancel`),
  rule("GET", `/api/ai/jobs/${ID}/outputs/${ID}`),
  // scripts/noyau-todo.mjs and the todo tracking hook.
  rule("GET POST", "/api/todos"),
  rule("POST", "/api/todos/triage"),
  rule("PATCH", `/api/todos/${ID}`),
  rule("POST", `/api/todos/${ID}/comments`),
  // Project notebooks (the notes routes already hide personal notes from agents).
  rule("GET POST", "/api/notes"),
  rule("GET PATCH", `/api/notes/${ID}`),
  // scripts/noyau-knowledge.mjs.
  rule("GET", "/api/modules"),
  rule("GET", `/api/modules/${ID}/knowledge(?:/(?:content|search|pages))?`),
  // Module trackers (image post ideas…): agents read, add and edit entries and their images; deleting stays with a person.
  rule("GET", `/api/modules/${ID}/tracker`),
  rule("POST", `/api/modules/${ID}/tracker/items`),
  rule("PATCH", `/api/modules/${ID}/tracker/items/${ID}`),
  rule("PUT", `/api/modules/${ID}/tracker/(?:order|tags/${ID})`),
  rule("GET POST", `/api/modules/${ID}/tracker/items/${ID}/image/${ID}`),
  rule("GET POST", `/api/modules/${ID}/tracker/items/${ID}/video/${ID}`),
  rule("PUT", `/api/modules/${ID}/tracker/items/by-key/${ID}`),
  rule("POST", `/api/modules/${ID}/tracker/items/by-key/${ID}/video/${ID}`),
  // scripts/noyau-file.mjs (put/get/list/delete) and noyau-agent.mjs files/putfile; never /grant.
  rule("GET POST", `/api/projects/${ID}/files`),
  rule("POST", `/api/projects/${ID}/files/folders`),
  rule("GET DELETE", `/api/projects/${ID}/files/${FILE_NAME}`),
  // scripts/noyau-file-sort.mjs.
  rule("GET POST", `/api/projects/${ID}/files/sort`),
  rule("GET", `/api/projects/${ID}/files/sort/scan`),
  rule("POST", `/api/projects/${ID}/files/sort/(?:trash|keep|finish)`),
  // scripts/noyau-browser.mjs: the agent's own mission browser (routes/mission-browser.js checks it is its own);
  // taking over, annotating and watching the stream stay with the user.
  rule("GET DELETE", `/api/sessions/${ID}/browser`),
  rule("POST", `/api/sessions/${ID}/browser/(?:open|action|viewport|recordings|recordings/stop|ask|confirm|fill-secret|fill-code|save-secret|upload)`),
  rule("GET", `/api/sessions/${ID}/browser/(?:read|screenshot|annotations|recordings(?:/${ID})?|ask/${ID}|confirm/${ID})`),
  rule("DELETE", `/api/sessions/${ID}/browser/(?:ask|confirm)/${ID}`),
  // scripts/noyau-screen.mjs: only once the owner turned screen control on (routes/screen-control.js checks it);
  // the setting, taking back, giving back and the live view stay with the user.
  rule("GET DELETE", `/api/sessions/${ID}/screen`),
  rule("POST", `/api/sessions/${ID}/screen/(?:action|ask|result)`),
  rule("GET", `/api/sessions/${ID}/screen/(?:screenshot|ask/${ID}|enable-request/${ID})`),
  rule("GET DELETE", `/api/sessions/${ID}/screen/hand-back`),
  rule("POST", `/api/sessions/${ID}/screen/enable-request`),
  rule("POST", `/api/sessions/${ID}/screen/confirm`),
  rule("GET DELETE", `/api/sessions/${ID}/screen/confirm/${ID}`),
  rule("DELETE", `/api/sessions/${ID}/screen/enable-request/${ID}`),
  rule("DELETE", `/api/sessions/${ID}/screen/ask/${ID}`),
  // scripts/noyau-google.mjs: tools on the owner's Google account; linking and approving stay with the member.
  rule("GET", "/api/google/tools"),
  rule("POST", `/api/google/tools/${ID}`),
  rule("GET", `/api/google/calls/${ID}`),
  // noyau-agent.mjs plugins: catalogue plugins once the owner allowed it, and asking to connect a service
  // (plugins/agent-routes.js); the setting, the approval, other sources, uninstalling and plugin pages stay with a person.
  rule("GET", "/api/agent/plugins"),
  rule("POST", `/api/agent/plugins/${ID}/(?:install|update|enable|disable|connect)`),
  rule("GET", `/api/agent/plugin-connections/${ID}`),
  // noyau-agent.mjs changes: asking for a change of its project's settings (routes/change-requests.js). The answer stays with a person.
  rule("GET POST", "/api/agent/changes"),
  rule("GET", `/api/agent/changes/${ID}`),
  // scripts/noyau-board.mjs.
  rule("GET", `/api/projects/${ID}/tracking`),
  rule("GET PUT", `/api/projects/${ID}/tracking/${ID}`),
  rule("PUT", `/api/projects/${ID}/tracking/${ID}/(?:kpis|features)`),
  rule("POST", `/api/projects/${ID}/tracking/${ID}/reports`),
  rule("DELETE", `/api/projects/${ID}/tracking/${ID}/reports/${ID}`),
  rule("GET", `/api/projects/${ID}/tracking/${ID}/files/${ID}`),
  rule("DELETE", `/api/projects/${ID}/tracking/${ID}/features/${ID}`),
];

export function agentRouteAllowed(method, pathname) {
  const verb = method === "HEAD" ? "GET" : String(method || "").toUpperCase();
  const route = String(pathname || "");
  return AGENT_ROUTES.some((entry) => entry.methods.has(verb) && entry.pattern.test(route));
}
