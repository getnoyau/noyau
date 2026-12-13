// SPDX-License-Identifier: AGPL-3.0-only
// User files served on the app origin, malformed cookies before authentication, agent tokens on terminal sockets.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import https from "node:https";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { ATLAS, ORBIT, hasTmux, startServer } from "./test-support/real-server.js";

function upgrade(port, sessionId, headers, route = `/ws/terminal/${sessionId}`) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: "127.0.0.1", port, path: route, rejectUnauthorized: false,
      headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), origin: `https://127.0.0.1:${port}`, host: `127.0.0.1:${port}`, ...headers },
    });
    req.on("upgrade", (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    req.on("response", (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", (error) => (error.code === "ECONNRESET" ? resolve(0) : reject(error)));
    req.end();
  });
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script href="payload.ecma"/></svg>';

test("user content, malformed cookies and agent terminal sockets", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t, {
    async prepare({ dir, data }) {
      const files = path.join(data, "project-files", ATLAS);
      await fs.mkdir(files, { recursive: true });
      await fs.writeFile(path.join(files, "evil.svg"), SVG);
      await fs.writeFile(path.join(files, "payload.ecma"), "fetch('/api/profiles')");
      await fs.writeFile(path.join(files, "page.html"), "<script>alert(1)</script>");
      await fs.writeFile(path.join(files, "doc.pdf"), "%PDF-1.4\n");
      const atlasRoot = path.join(dir, "atlas");
      await fs.mkdir(atlasRoot, { recursive: true });
      await fs.writeFile(path.join(atlasRoot, "logo.svg"), SVG);
      const projects = JSON.parse(await fs.readFile(path.join(data, "projects.json"), "utf8"));
      projects[ATLAS].rootPath = atlasRoot;
      await fs.writeFile(path.join(data, "projects.json"), JSON.stringify(projects));
    },
  });
  const { port, master, alex, anyone, dir } = server;

  await t.test("project files: no script type, always sandboxed except PDF", async () => {
    const file = (name, query = "") => alex("GET", `/api/projects/${ATLAS}/files/${name}${query}`);
    const script = await file("payload.ecma");
    assert.equal(script.status, 200);
    assert.equal(script.headers["content-type"], "text/plain; charset=utf-8");
    assert.match(script.headers["content-security-policy"], /sandbox/);
    for (const query of ["", "?inline=1"]) {
      const svg = await file("evil.svg", query);
      assert.equal(svg.headers["content-type"], "image/svg+xml");
      assert.match(svg.headers["content-security-policy"], /(^|;)\s*sandbox\s*(;|$)/, query);
      const html = await file("page.html", query);
      assert.match(html.headers["content-security-policy"], /(^|;)\s*sandbox\s*(;|$)/, query);
    }
    const pdf = await file("doc.pdf", "?inline=1");
    assert.equal(pdf.headers["content-type"], "application/pdf");
  });

  await t.test("image-file serves an SVG in the logo sandbox", async () => {
    const logo = await alex("GET", `/api/projects/${ATLAS}/image-file?path=${encodeURIComponent(path.join(dir, "atlas", "logo.svg"))}`);
    assert.equal(logo.status, 200);
    assert.equal(logo.headers["content-security-policy"], "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  });

  await t.test("a malformed cookie neither crashes the server nor authenticates", async () => {
    assert.equal((await anyone("")("GET", "/api/profiles", { headers: { cookie: "a=%" } })).status, 401);
    for (const cookie of ["a=%", "%=%; noyau_session=%E0%A4%A"]) assert.notEqual(await upgrade(port, "alex-agent", { cookie }), 101, cookie);
    assert.equal((await alex("GET", "/api/profiles")).status, 200, "the server is still up");
  });

  await t.test("an agent token never opens a terminal socket, even its own session's", async () => {
    const created = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Terminal", projectId: ORBIT } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const id = created.data.session.id;
    assert.equal(await upgrade(port, id, { authorization: `Bearer ${master}` }), 101, "the owner opens it");
    const token = agentToken(master, id);
    assert.equal((await anyone(token)("GET", "/api/profiles")).status, 200, "the agent token itself is valid");
    assert.notEqual(await upgrade(port, id, { authorization: `Bearer ${token}` }), 101);
    assert.notEqual(await upgrade(port, id, { authorization: `Bearer ${token}` }, "/ws/voice"), 101, "nor the microphone socket");
  });

  await t.test("agent workspace files are served sandboxed and never as a script", async () => {
    for (const [name, content] of [["app.js", "fetch('/api/profiles')"], ["page.html", "<script src='app.js'></script>"], ["art.svg", SVG]]) await fs.writeFile(path.join(dir, name), content);
    const file = (name) => alex("GET", `/api/sessions/alex-agent/workspace-file?path=${name}`);
    for (const name of ["app.js", "page.html", "art.svg"]) {
      const answer = await file(name);
      assert.equal(answer.status, 200, name);
      assert.match(answer.headers["content-security-policy"], /(^|;)\s*sandbox\s*(;|$)/, name);
      assert.doesNotMatch(answer.headers["content-type"], /javascript/, name);
      assert.equal(answer.headers["x-content-type-options"], "nosniff");
    }
    assert.equal((await file("art.svg")).headers["content-type"], "image/svg+xml");
  });
});
