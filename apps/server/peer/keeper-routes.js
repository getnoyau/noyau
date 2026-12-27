// SPDX-License-Identifier: AGPL-3.0-only
// The keeper's side of HTTP: the public pairing steps (only while the owner's window is open) and the object store of a
// paired source, which accepts its token and nothing else. Local network and VPN only.
import express from "express";
import { isPeerAddress, PeerError } from "./limits.js";

const isLoopback = (value) => /^(::ffff:)?127\.|^::1$/.test(String(value || "").toLowerCase());
// A proxy or a tunnel to the HTTPS port would make the whole Internet look local.
const forwarded = (headers) => Object.keys(headers).some((name) => /^(forwarded$|via$|x-forwarded-|x-real-ip$|cf-)/.test(name));
const START_PER_MINUTE = 20;

export function peerKeeperRoutes({ keeper, address, available = () => true, allowLoopback = false }) {
  const router = express.Router();
  const json = express.json({ limit: "1mb" });
  let starts = [];

  const guard = (request, response, next) => {
    response.set("Cache-Control", "no-store");
    const ip = address(request);
    const reason = !available() ? "unavailable" : request.noyauHome ? "relayed" : !request.secure ? "insecure" : (request.headers.origin || request.headers["sec-fetch-mode"]) ? "browser" : forwarded(request.headers) ? "forwarded" : !isPeerAddress(ip) || (!allowLoopback && isLoopback(ip)) ? "not-lan" : null;
    if (reason) return response.status(403).json({ error: "Two Noyau only talk over the local network or a VPN.", code: reason });
    next();
  };
  const answer = (handler) => async (request, response, next) => {
    try {
      const result = await handler(request, response);
      if (!response.headersSent) response.json(result ?? {});
    } catch (error) {
      if (error instanceof PeerError || error.statusCode) return response.status(error.statusCode).json({ error: error.message, code: error.code });
      next(error);
    }
  };

  const pair = (step, handler) => router.post(`/api/peer/v1/pair/${step}`, guard, json, answer(handler));
  pair("start", ({ body }) => {
    const now = Date.now();
    starts = starts.filter((at) => at > now - 60_000);
    if (starts.length >= START_PER_MINUTE) throw new PeerError(429, "busy", "Too many attempts. Try again later.");
    starts.push(now);
    return keeper.start(body || {});
  });
  pair("reveal", ({ body }) => keeper.reveal(body || {}));
  pair("complete", ({ body }) => keeper.complete(body || {}));
  pair("alive", ({ body }) => keeper.alive(body || {}));
  pair("cancel", ({ body }) => keeper.cancel(body || {}));

  // Everything under a repository: the pairing token, for that repository.
  const repo = (method, path, handler, { write = false, parse = null } = {}) => router[method](`/api/peer/v1/repositories/:id${path}`, guard, ...(parse ? [parse] : []), answer(async (request, response) => {
    const token = /^Noyau-Peer ([\w-]{20,100})$/.exec(request.headers.authorization || "")?.[1];
    const pairing = await keeper.authenticate(token, request.params.id);
    const leave = keeper.enter(pairing);
    try {
      if (write) await keeper.checkEpoch(pairing, Number(request.headers["x-noyau-epoch"]));
      return await handler(pairing, request, response);
    } finally { leave(); }
  }));

  repo("get", "", async (pairing) => ({ quotaBytes: pairing.quotaBytes, bytes: (await keeper.used(pairing)).bytes, epoch: pairing.epoch, role: pairing.role, addresses: keeper.addresses() }));
  repo("delete", "", (pairing) => keeper.revoke(pairing.id));
  repo("get", "/object", async (pairing, request, response) => {
    const name = String(request.query.name || "");
    const offset = Number(request.query.offset ?? 0), length = request.query.length === undefined ? null : Number(request.query.length);
    await keeper.used(pairing);
    const bytes = await keeper.read(pairing, name, offset, length);
    if (!bytes) throw new PeerError(404, "absent", "Not there.");
    response.type("application/octet-stream").send(bytes);
  });
  repo("put", "/object", async (pairing, request) => {
    await keeper.put(pairing, String(request.query.name || ""), request, { length: Number(request.headers["content-length"]), hash: String(request.headers["x-noyau-sha256"] || "") });
    return {};
  }, { write: true });
  repo("delete", "/object", (pairing, request) => keeper.remove(pairing, String(request.query.name || "")), { write: true });
  repo("get", "/list", async (pairing, request) => ({ names: await keeper.list(pairing, String(request.query.dir || "")) }));
  repo("get", "/modified", async (pairing, request) => ({ at: await keeper.modified(pairing, String(request.query.name || "")) }));
  repo("post", "/move", (pairing, { body }) => keeper.move(pairing, body?.from, body?.to), { write: true, parse: json });
  repo("post", "/hashes", async (pairing, { body }) => ({ hashes: await keeper.hashes(pairing, Array.isArray(body?.names) ? body.names.slice(0, 2000) : null) }), { parse: json });
  repo("post", "/lock", (pairing, { body }) => keeper.lock(pairing, body?.owner), { write: true, parse: json });
  repo("delete", "/lock", (pairing, { query }) => keeper.unlock(pairing, String(query.owner || "")));
  repo("put", "/key", (pairing, { body }) => keeper.keepKey(pairing, body?.key), { write: true, parse: json });
  return router;
}
