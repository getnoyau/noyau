// SPDX-License-Identifier: AGPL-3.0-only
// Preloaded with --import in a test server: records every Express route and router mount, dumped as JSON on SIGUSR2.
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../node_modules/express/package.json", import.meta.url));
const Router = require("router");
const routes = new Map();
const mounts = new Map();
let seq = 0;
let gateSeq = null;
// The session check of apps/server/index.js: every route registered on the app before it answers without a session.
const isGate = (fn) => /if \(!authenticated\(request\)\) return/.test(Function.prototype.toString.call(fn));
const list = (map, key) => { if (!map.has(key)) map.set(key, []); return map.get(key); };
const paths = (value) => (Array.isArray(value) ? value.flat(Infinity) : [value]).filter((item) => typeof item === "string");

const route = Router.prototype.route;
Router.prototype.route = function recordRoute(path) {
  const created = route.call(this, path);
  for (const item of paths(path)) list(routes, this).push({ path: item, route: created, seq: seq++ });
  return created;
};
const use = Router.prototype.use;
Router.prototype.use = function recordUse(...args) {
  const path = typeof args[0] === "function" ? "/" : args[0];
  for (const fn of args.flat(Infinity)) {
    if (typeof fn !== "function") continue;
    if (gateSeq === null && isGate(fn)) gateSeq = seq;
    for (const item of paths(path)) list(mounts, this).push({ path: item, child: fn, seq: seq++ });
  }
  return use.apply(this, args);
};

const join = (a, b) => (`${a}/${b}`).replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
function collect(router, prefix, out, seen, order = null) {
  if (seen.has(router)) return;
  seen.add(router);
  for (const { path, route: item, seq: own } of routes.get(router) || []) for (const method of Object.keys(item.methods)) out.push({ method: method.toUpperCase(), path: join(prefix, path), seq: order ?? own });
  for (const { path, child, seq } of mounts.get(router) || []) {
    if (routes.has(child) || mounts.has(child)) collect(child, join(prefix, path), out, new Set(seen), order ?? seq);
    else if (path !== "/") out.push({ method: "USE", path: join(prefix, path), seq: order ?? seq });
  }
}

process.on("SIGUSR2", () => {
  const roots = [...new Set([...routes.keys(), ...mounts.keys()])].filter((router) => ![...mounts.values()].flat().some(({ child }) => child === router));
  const out = [];
  for (const router of roots) collect(router, "", out, new Set());
  const unique = [...new Map(out.map((item) => [`${item.method} ${item.path}`, item])).values()];
  fs.writeFileSync(process.env.NOYAU_ROUTE_DUMP, JSON.stringify({ gateSeq, routes: unique.map((item) => ({ ...item, public: gateSeq !== null && item.seq < gateSeq })) }));
});
