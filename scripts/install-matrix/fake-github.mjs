// SPDX-License-Identifier: AGPL-3.0-only
// Faux GitHub pour le banc d'installation : sert le dépôt d'essai sous les vrais noms (github.com, raw.githubusercontent.com,
// codeload.github.com, api.github.com) en HTTPS avec une autorité locale, pour rejouer les commandes publiques à l'identique.
// Tout autre chemin (nvm, autres dépôts) est relayé vers le vrai GitHub, résolu par un DNS public.
// Usage : node fake-github.mjs <dossier contenant noyau.git> <cert.pem> <key.pem>   (variable REPO, défaut getnoyau/noyau)
import { execFile, spawn } from "node:child_process";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const [root, certFile, keyFile] = process.argv.slice(2).map((value) => path.resolve(value));
const REPO = process.env.REPO || "getnoyau/noyau";
const GIT_DIR = path.join(root, "noyau.git");
const resolver = new dns.promises.Resolver();
resolver.setServers(["1.1.1.1", "8.8.8.8"]);

const git = (args, encoding = "utf8") => new Promise((resolve, reject) => execFile("git", ["--git-dir", GIT_DIR, ...args], { encoding, maxBuffer: 1 << 28 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));
const send = (response, status, body, type = "application/json") => { response.writeHead(status, { "content-type": type }); response.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const semver = (tag) => tag.match(/^v?(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number) || null;

async function releases() {
  const tags = (await git(["tag", "--list"])).split("\n").filter((tag) => semver(tag));
  tags.sort((a, b) => { const [x, y] = [semver(a), semver(b)]; return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; });
  return tags.map((tag) => ({ tag_name: tag, name: tag, body: `Noyau ${tag} (banc d'installation)`, html_url: `https://github.com/${REPO}/releases/tag/${tag}`, draft: false, prerelease: false, published_at: "2026-11-28T00:00:00Z" }));
}

function gitBackend(request, response, pathInfo) {
  const cgi = spawn("git", ["http-backend"], {
    env: { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: pathInfo, QUERY_STRING: new URL(request.url, "http://x").search.slice(1), REQUEST_METHOD: request.method, CONTENT_TYPE: request.headers["content-type"] || "", CONTENT_LENGTH: request.headers["content-length"] || "", HTTP_CONTENT_ENCODING: request.headers["content-encoding"] || "", GIT_PROTOCOL: request.headers["git-protocol"] || "", REMOTE_ADDR: request.socket.remoteAddress || "" },
  });
  request.pipe(cgi.stdin);
  let head = Buffer.alloc(0), sent = false;
  cgi.stdout.on("data", (chunk) => {
    if (sent) return response.write(chunk);
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf("\r\n\r\n");
    if (end < 0) return;
    let status = 200;
    for (const line of head.subarray(0, end).toString().split("\r\n")) {
      const [name, ...rest] = line.split(":");
      if (name.toLowerCase() === "status") status = Number.parseInt(rest.join(":"), 10);
      else response.setHeader(name, rest.join(":").trim());
    }
    response.writeHead(status);
    sent = true;
    response.write(head.subarray(end + 4));
  });
  cgi.stdout.on("end", () => response.end());
  cgi.on("error", () => send(response, 500, "git http-backend"));
}

async function upstream(request, response, host) {
  try {
    const [address] = await resolver.resolve4(host);
    const forward = https.request({ host: address, servername: host, port: 443, method: request.method, path: request.url, headers: { ...request.headers, host } }, (answer) => {
      response.writeHead(answer.statusCode, answer.headers);
      answer.pipe(response);
    });
    forward.on("error", (error) => send(response, 502, `relais ${host} : ${error.message}`, "text/plain"));
    request.pipe(forward);
  } catch (error) { send(response, 502, `relais ${host} : ${error.message}`, "text/plain"); }
}

async function handle(request, response) {
  const host = String(request.headers.host || "").replace(/:\d+$/, "");
  const url = new URL(request.url, `https://${host}`);
  const own = `/${REPO}`;
  const log = (what) => console.log(`${request.method} ${host}${url.pathname} -> ${what}`);
  try {
    if (host === "raw.githubusercontent.com" && url.pathname.startsWith(`${own}/`)) {
      const [ref, ...file] = url.pathname.slice(own.length + 1).split("/");
      const body = await git(["show", `${ref}:${file.join("/")}`], "buffer").catch(() => null);
      log(body ? "dépôt" : "404");
      return body ? send(response, 200, body, "text/plain; charset=utf-8") : send(response, 404, "404: Not Found", "text/plain");
    }
    if (host === "github.com" && (url.pathname === own || url.pathname.startsWith(`${own}/`) || url.pathname.startsWith(`${own}.git`))) {
      const rest = url.pathname.slice(own.length).replace(/^\.git/, "");
      log("git");
      return gitBackend(request, response, `/noyau.git${rest}`);
    }
    if (host === "codeload.github.com" && url.pathname.startsWith(`${own}/tar.gz/`)) {
      const ref = decodeURIComponent(url.pathname.slice(`${own}/tar.gz/`.length));
      const sha = (await git(["rev-parse", "--verify", `${ref}^{commit}`]).catch(() => "")).trim();
      log(sha ? `archive ${sha.slice(0, 12)}` : "404");
      if (!sha) return send(response, 404, "404: Not Found", "text/plain");
      return send(response, 200, await git(["archive", "--format=tar.gz", `--prefix=noyau-${sha.slice(0, 7)}/`, sha], "buffer"), "application/x-gzip");
    }
    if (host === "api.github.com" && url.pathname.startsWith(`/repos/${REPO}/`)) {
      const rest = url.pathname.slice(`/repos/${REPO}`.length);
      const all = await releases();
      log(`api ${rest}`);
      if (rest === "/releases/latest") return all[0] ? send(response, 200, all[0]) : send(response, 404, { message: "Not Found" });
      if (rest === "/releases") return send(response, 200, all);
      const tag = rest.match(/^\/git\/ref\/tags\/(.+)$/)?.[1];
      if (tag) {
        const sha = (await git(["rev-parse", "--verify", `refs/tags/${decodeURIComponent(tag)}^{commit}`]).catch(() => "")).trim();
        return sha ? send(response, 200, { ref: `refs/tags/${tag}`, object: { type: "commit", sha } }) : send(response, 404, { message: "Not Found" });
      }
      return send(response, 404, { message: "Not Found" });
    }
    log("relais");
    return upstream(request, response, host);
  } catch (error) {
    send(response, 500, String(error.message || error), "text/plain");
  }
}

https.createServer({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }, handle).listen(443, () => console.log(`faux GitHub : ${GIT_DIR} (${REPO}) sur 443`));
http.createServer(handle).listen(80);
