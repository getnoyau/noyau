#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// API payload sizes and server times on an isolated Noyau with 500 agents and a 2,000-message transcript (needs a built dist/).
// Example: PERF_PORT=5312 node scripts/perf/payloads.mjs
import fs from "node:fs/promises";
import path from "node:path";
import https from "node:https";
import zlib from "node:zlib";
import { startIsolatedNoyau, TOKEN } from "../../e2e/isolated-noyau.mjs";

const LIVE = 20, STORED = 480, CHAT = 2000, SAMPLES = 9;
const ports = [Number(process.env.PERF_PORT || 5312), Number(process.env.PERF_PORT || 5312) + 1];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stored = Object.fromEntries(Array.from({ length: STORED }, (_, i) => [`idle-agent-${i}`, { profileId: "admin", name: `Idle agent ${i + 1}`, assistant: "claude", createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() }]));
Object.assign(stored["idle-agent-0"], { name: "Long chat", agentSessionId: "long-chat", cwd: "/tmp" });
// Real-sized turns: user prompts of a few lines, assistant answers of ~1.5 KB with tool calls in between.
const answer = (i) => `Answer ${i + 1}: done.\n\n${"I checked the module and updated the tests accordingly, keeping the public API unchanged. ".repeat(12)}\n\n- first point with \`code\`\n- second point\n\n\`\`\`js\nconst value = ${i};\n\`\`\``;
const lines = [];
for (let i = 0; i < CHAT; i++) {
  const timestamp = new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString();
  if (i % 2) {
    lines.push(JSON.stringify({ type: "assistant", timestamp, message: { role: "assistant", content: [{ type: "tool_use", id: `tool-${i}`, name: "Read", input: { file_path: `/tmp/file-${i}.js` } }] } }));
    lines.push(JSON.stringify({ type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tool-${i}`, content: "x".repeat(4000) }] } }));
    lines.push(JSON.stringify({ type: "assistant", timestamp, message: { role: "assistant", content: [{ type: "text", text: answer(i) }] } }));
  } else lines.push(JSON.stringify({ type: "user", timestamp, message: { role: "user", content: `Message ${i + 1}: please continue with the next step of the plan and report back` } }));
}
const transcript = lines.join("\n") + "\n";

function call(method, route, token, body, headers = {}) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const request = https.request({ host: "127.0.0.1", port: ports[0], method, path: route, rejectUnauthorized: false, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { "content-type": "application/json", "content-length": payload.length } : {}), ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const wire = Buffer.concat(chunks);
        const encoding = response.headers["content-encoding"];
        const raw = encoding === "br" ? zlib.brotliDecompressSync(wire) : encoding === "gzip" ? zlib.gunzipSync(wire) : wire;
        const text = raw.toString();
        if (response.statusCode >= 400) return reject(new Error(`${method} ${route} ${response.statusCode} ${text.slice(0, 200)}`));
        resolve({ status: response.statusCode, ms: performance.now() - started, wire: wire.length, raw: raw.length, encoding: encoding || "identity", etag: response.headers.etag, body: text ? JSON.parse(text) : null });
      });
    });
    request.on("error", reject);
    request.end(payload);
  });
}
const median = (values) => { const s = [...values].sort((a, b) => a - b); return Math.round(s[Math.floor(s.length / 2)] * 10) / 10; };
async function sample(route, token, headers) {
  const results = [];
  for (let i = 0; i < SAMPLES; i++) { results.push(await call("GET", route, token, undefined, headers)); await wait(1700); }
  const last = results.at(-1);
  return { medianMs: median(results.map((r) => r.ms)), maxMs: Math.round(Math.max(...results.map((r) => r.ms))), rawBytes: last.raw, wireBytes: last.wire, gzip9Bytes: zlib.gzipSync(Buffer.from(JSON.stringify(last.body)), { level: 9 }).length, encoding: last.encoding, etag: Boolean(last.etag), body: last.body };
}

const server = await startIsolatedNoyau({
  claudeScript: "#!/bin/sh\ni=0\nwhile true; do i=$((i+1)); echo \"line $i: working on the task\"; sleep 1; done\n",
  files: { "sessions.json": JSON.stringify(stored) },
});
// The isolated server always takes free ports: read the one it got.
ports[0] = Number(new URL(server.url).port);
try {
  const token = (await call("POST", "/api/auth", null, { token: TOKEN })).body.token;
  await call("PUT", "/api/setup", token, { completed: true });
  for (const id of Object.keys(stored)) await server.tmux("new-session", "-d", "-s", id, "-c", server.directory, "sleep 86400");
  for (let i = 0; i < LIVE; i++) await call("POST", "/api/sessions", token, { name: `Live agent ${i + 1}`, assistant: "claude", cwd: server.directory });
  await fs.mkdir(path.join(server.directory, ".claude", "projects", "-tmp"), { recursive: true });
  await fs.writeFile(path.join(server.directory, ".claude", "projects", "-tmp", "long-chat.jsonl"), transcript);
  await wait(8000);
  const out = { transcriptBytes: Buffer.byteLength(transcript), transcriptLines: lines.length };
  // Cold conversation first: nothing about this transcript is parsed or cached yet.
  const cold = await call("GET", "/api/sessions/idle-agent-0/conversation", token, undefined, { "accept-encoding": "gzip, br" });
  out.conversationCold = { ms: Math.round(cold.ms), rawBytes: cold.raw, wireBytes: cold.wire, messages: cold.body.messages.length, total: cold.body.total, partial: cold.body.partial, timing: undefined };
  for (const [name, route] of Object.entries({ sessions: "/api/sessions", sessionsLight: "/api/sessions?view=list", projects: "/api/projects", modules: "/api/modules", conversationWarm: "/api/sessions/idle-agent-0/conversation", conversationTail: "/api/sessions/idle-agent-0/conversation?limit=60" })) {
    const result = await sample(route, token, { "accept-encoding": "gzip, br" }).catch((error) => ({ error: error.message }));
    if (result.body?.sessions) { result.sessions = result.body.sessions.length; result.bytesPerSession = Math.round(result.rawBytes / result.body.sessions.length); result.topFields = Object.entries(result.body.sessions.reduce((acc, s) => { for (const [k, v] of Object.entries(s)) acc[k] = (acc[k] || 0) + JSON.stringify(v ?? null).length; return acc; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 12); }
    if (result.body?.messages) result.messages = result.body.messages.length;
    delete result.body;
    out[name] = result;
    if (result.etag) {
      const first = await call("GET", route, token, undefined, { "accept-encoding": "gzip, br" });
      const again = await call("GET", route, token, undefined, { "accept-encoding": "gzip, br", "if-none-match": first.etag });
      result.revalidate = { status: again.status, wireBytes: again.wire, ms: Math.round(again.ms) };
    }
  }
  console.log(JSON.stringify(out, null, 2));
} finally {
  await server.stop();
}
