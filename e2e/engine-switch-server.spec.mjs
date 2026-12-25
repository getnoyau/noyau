// SPDX-License-Identifier: AGPL-3.0-only
// A real server moves an agent from Claude to Codex (both fake CLIs): what the new engine receives, and the way back when it does not start.
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { TOKEN, startIsolatedNoyau } from "./isolated-noyau.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Each launch is written down with its arguments; "codex-dies" makes Codex stop at once.
const cli = (name) => `#!/usr/bin/env node
const fs = require("node:fs"); const path = require("node:path");
if (process.argv.includes("--version")) { console.log("9.9.9"); process.exit(0); }
// Noyau also asks Codex for its models and quota: only the agent's own terminal counts.
if ("${name}" === "codex" && !process.argv.includes("--no-alt-screen")) process.exit(1);
fs.appendFileSync(path.join(process.env.HOME, "${name}-launches.jsonl"), JSON.stringify(process.argv.slice(2)) + "\\n");
if ("${name}" === "codex" && fs.existsSync(path.join(process.env.HOME, "codex-dies"))) {
  // Shows its interface first, as a CLI does when its sign-in is refused a moment later.
  console.log("codex ready\\n\\n› Ask Codex\\n  ? for shortcuts · 100% context left");
  setTimeout(() => process.exit(1), 2500);
} else console.log("${name} ready\\n\\n> ");
process.stdin.resume(); setInterval(() => {}, 1000);
`;
const REPLY = `Here is the plan:\n\n| step | state |\n|---|---|\n${Array.from({ length: 30 }, (_, index) => `| ${index} | to do |`).join("\n")}\n\nLAST LINE OF THE REPLY`;

let noyau;
let api;
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ playwright }) => {
  noyau = await startIsolatedNoyau({ claudeScript: cli("claude"), files: { "fake-codex": cli("codex") } });
  await noyau.halt();
  noyau.env.CODEX_BIN = path.join(noyau.directory, "fake-codex");
  await noyau.start();
  api = await playwright.request.newContext({ baseURL: noyau.url, ignoreHTTPSErrors: true, extraHTTPHeaders: { authorization: `Bearer ${TOKEN}` } });
});
test.afterAll(async () => { await api?.dispose(); await noyau?.stop(); });

const ok = async (response) => { expect(response.ok(), `${response.url()} ${response.status()} ${await response.text()}`).toBe(true); return response.json(); };
const launches = async (name) => (await fs.readFile(path.join(noyau.directory, `${name}-launches.jsonl`), "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
const hasJournal = (id) => fs.access(path.join(noyau.directory, "engine-switches", `${id}.json`)).then(() => true, () => false);
const sessionOf = async (id) => (await ok(await api.get("/api/sessions"))).sessions.find((session) => session.id === id);

async function agentWithConversation(name) {
  const { session } = await ok(await api.post("/api/sessions", { data: { name, assistant: "claude", cwd: noyau.directory } }));
  const thread = crypto.randomUUID();
  const folder = path.join(noyau.directory, ".claude", "projects", noyau.directory.replace(/[^a-zA-Z0-9]/g, "-"));
  await fs.mkdir(folder, { recursive: true });
  const line = (type, content, second) => JSON.stringify({ type, uuid: crypto.randomUUID(), sessionId: thread, timestamp: new Date(Date.UTC(2026, 11, 25, 8, 0, second)).toISOString(), message: { role: type, content, ...(type === "assistant" ? { stop_reason: "end_turn" } : {}) } });
  await fs.writeFile(path.join(folder, `${thread}.jsonl`), `${[line("user", "Build the memory of the project", 1), line("assistant", [{ type: "text", text: REPLY }], 2)].join("\n")}\n`);
  await ok(await api.post("/api/hooks/notify", { data: { source: "claude", sessionId: session.id, event: { hook_event_name: "SessionStart", source: "startup", session_id: thread, transcript_path: path.join(folder, `${thread}.jsonl`) } } }));
  return { id: session.id, thread };
}

test("Codex receives the whole last exchange and the work card, and the conversation stays on screen", async ({ browser }) => {
  const { id } = await agentWithConversation("Atlas");
  await ok(await api.put(`/api/agent-tools/agents/${id}/memory/work`, { data: { doing: "phase one" } }));
  const { additionalContext } = await ok(await api.post("/api/hooks/notify", { data: { source: "claude", sessionId: id, event: { hook_event_name: "SessionStart", source: "compact", session_id: (await sessionOf(id)).agentSessionId } } }));
  expect(additionalContext).toContain("Doing: phase one");

  await ok(await api.post(`/api/sessions/${id}/migrate`, { data: { assistant: "codex", target: "codex" } }));
  await expect.poll(async () => (await launches("codex")).length).toBe(1);
  const prompt = (await launches("codex"))[0].at(-1);
  for (const text of [REPLY, "Build the memory of the project", "Doing: phase one", 'you ARE "Atlas"']) expect(prompt).toContain(text);
  expect((await sessionOf(id)).assistant).toBe("codex");
  const { messages, contextEvents } = await ok(await api.get(`/api/sessions/${id}/conversation`));
  expect(messages.map((message) => message.text)).toEqual(["Build the memory of the project", REPLY]);
  const { packet } = contextEvents.at(-1);
  expect(packet).toMatchObject({ included: 2, omitted: 0, shortened: 0 });
  // A signed-in person reads what was sent and what another engine would receive; the machine key, which agents can read, does not.
  expect((await api.get(`/api/sessions/${id}/handovers/${packet.id}`)).status()).toBe(403);
  const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: noyau.url });
  try {
    await noyau.login(context);
    const sent = await ok(await context.request.get(`/api/sessions/${id}/handovers/${packet.id}`));
    expect(prompt).toContain(sent.prompt);
    const preview = await ok(await context.request.get(`/api/sessions/${id}/memory-preview?moment=launch`));
    expect(preview.parts.map((part) => part.title)).toContain("Work in progress");
  } finally { await context.close(); }
});

test("a new engine that does not start gives the agent back to the old one, on its conversation", async ({ browser }) => {
  await fs.writeFile(path.join(noyau.directory, "codex-dies"), "");
  const { id, thread } = await agentWithConversation("Nova");
  const resumed = async () => (await launches("claude")).filter((args) => args[args.indexOf("--resume") + 1] === thread).length;
  await ok(await api.post(`/api/sessions/${id}/migrate`, { data: { assistant: "codex", target: "codex" } }));
  await expect.poll(async () => (await sessionOf(id))?.assistant, { timeout: 20_000 }).toBe("claude");
  await expect.poll(resumed, { timeout: 20_000 }).toBe(1);
  await expect.poll(() => hasJournal(id)).toBe(false);

  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
  await noyau.login(context);
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?session=${id}`);
  await expect(page.getByText(/Codex n’a pas démarré ici\s: l’agent continue sur Claude/)).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: shotPath("engine-switch-failed.png") });
  expect(await resumed()).toBe(1);
  await context.close();
});

test("a server stopped in the middle of a switch gives the agent its old engine back at the next start", async () => {
  const { id, thread } = await agentWithConversation("Vega");
  const resumed = async () => (await launches("claude")).filter((args) => args[args.indexOf("--resume") + 1] === thread).length;
  const metadata = JSON.parse(await fs.readFile(path.join(noyau.directory, "sessions.json"), "utf8"))[id];
  await noyau.halt();
  // What the stop leaves behind: the terminal already runs another process, the record still names the old engine.
  await fs.writeFile(path.join(noyau.directory, "engine-switches", `${id}.json`), JSON.stringify({ id, stage: "prepared", at: new Date().toISOString(), target: "codex", metadata, history: [], panePid: "1" }));
  await noyau.start();
  await expect.poll(resumed, { timeout: 20_000 }).toBe(1);
  expect((await sessionOf(id)).assistant).toBe("claude");
  expect(await hasJournal(id)).toBe(false);
});
