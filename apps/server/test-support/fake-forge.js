// SPDX-License-Identifier: AGPL-3.0-only
// Local stand-in for a GitLab or GitHub Enterprise server: smart-HTTP git through git http-backend plus a few REST routes, all behind one token.
// GitLab: REST under /api/v4 with PRIVATE-TOKEN, git user oauth2. GitHub Enterprise: REST under /api/v3 and GraphQL at /api/graphql
// ("POST /graphql" in the routes) with a Bearer token, git user x-access-token.
import { spawn } from "node:child_process";
import http from "node:http";

export async function startForge(t, { root, token, api = {}, flavor = "gitlab" }) {
  const github = flavor === "github";
  const gitUser = github ? "x-access-token" : "oauth2";
  const basic = `Basic ${Buffer.from(`${gitUser}:${token}`).toString("base64")}`;
  const apiPath = (pathname) => {
    if (github) return pathname === "/api/graphql" ? "/graphql" : pathname.startsWith("/api/v3/") ? pathname.slice("/api/v3".length) : null;
    return pathname.startsWith("/api/v4/") ? pathname.slice("/api/v4".length) : null;
  };
  const authorized = (request) => (github ? request.headers.authorization === `Bearer ${token}` : request.headers["private-token"] === token);
  const seen = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://forge");
    seen.push({ method: request.method, path: url.pathname, authorization: request.headers.authorization || null, privateToken: request.headers["private-token"] || null });
    const route = apiPath(url.pathname);
    if (route) {
      if (!authorized(request)) { response.writeHead(401, { "content-type": "application/json" }); return response.end('{"message":"401 Unauthorized"}'); }
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        const handler = api[`${request.method} ${route}`];
        const out = handler ? handler({ url, body: body ? JSON.parse(body) : null }) : { status: 404, json: { message: "404 Not Found" } };
        const status = out?.status || 200;
        const headers = { "content-type": out?.text !== undefined ? "text/plain" : "application/json", ...(out?.headers || {}) };
        response.writeHead(status, headers);
        response.end(out?.text !== undefined ? out.text : JSON.stringify(out?.json ?? out));
      });
      return;
    }
    if (request.headers.authorization !== basic) {
      response.writeHead(401, { "www-authenticate": 'Basic realm="forge"' });
      return response.end();
    }
    const child = spawn("git", ["http-backend"], { env: {
      PATH: process.env.PATH, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", REMOTE_USER: gitUser, REMOTE_ADDR: "127.0.0.1",
      REQUEST_METHOD: request.method, PATH_INFO: decodeURIComponent(url.pathname), QUERY_STRING: url.search.slice(1),
      CONTENT_TYPE: request.headers["content-type"] || "", HTTP_CONTENT_ENCODING: request.headers["content-encoding"] || "",
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    } });
    request.pipe(child.stdin);
    let buffer = Buffer.alloc(0), headersDone = false;
    child.stdout.on("data", (chunk) => {
      if (headersDone) return response.write(chunk);
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const headers = {};
      let status = 200;
      for (const line of buffer.subarray(0, end).toString().split("\r\n")) {
        const [key, ...rest] = line.split(":");
        if (key.toLowerCase() === "status") status = Number(rest.join(":").trim().split(" ")[0]);
        else headers[key] = rest.join(":").trim();
      }
      response.writeHead(status, headers);
      headersDone = true;
      response.write(buffer.subarray(end + 4));
    });
    child.stdout.on("end", () => response.end());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }));
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}
