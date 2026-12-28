// SPDX-License-Identifier: AGPL-3.0-only
// The keeper's side of HTTP: the public pairing steps (only while the owner's window is open) and the object store of a
// paired source, which accepts its token and nothing else. Local network and VPN only.
import express from "express";
import { isPeerAddress, PeerError } from "./limits.js";
import { bodyHash } from "./signed.js";

const isLoopback = (value) => /^(::ffff:)?127\.|^::1$/.test(String(value || "").toLowerCase());
// A proxy or a tunnel to the HTTPS port would make the whole Internet look local.
const forwarded = (headers) => Object.keys(headers).some((name) => /^(forwarded$|via$|x-forwarded-|x-real-ip$|cf-)/.test(name));
const START_PER_MINUTE = 20;

export function peerKeeperRoutes({ keeper, member = null, auto = null, address, available = () => true, allowLoopback = false }) {
  const router = express.Router();
  const parser = (limit) => express.json({ limit, verify: (request, _response, raw) => { /** @type {any} */ (request).bodyHash = bodyHash(raw); } });
  const json = parser("1mb");
  // Membership lists carry a sealed key per member and per copy, and several steps at once.
  const lists = parser("16mb");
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

  // What members of a group say to each other. Lists prove themselves by their signature; the rest is a signed request.
  if (member) {
    const group = (method, path, handler, parse = null) => router[method](`/api/peer/v1/group/:groupId${path}`, guard, ...(parse ? [parse] : []), answer(handler));
    group("get", "/state", (request) => member.state(request.params.groupId, request));
    group("put", "/list", (request) => member.receive(request.params.groupId, request.body?.lists), lists);
    group("post", "/repository", (request) => member.openRepository(request.params.groupId, request), json);
    if (auto) group("post", "/election", (request) => auto.receive(request.params.groupId, request), json);
  }

  // Everything under a repository: the pairing token, or a signed request of the group's active machine.
  const repo = (method, path, handler, { write = false, parse = null } = {}) => router[method](`/api/peer/v1/repositories/:id${path}`, guard, ...(parse ? [parse] : []), answer(async (request, response) => {
    const signed = Boolean(request.headers["x-noyau-signature"]);
    const pairing = signed
      // An object arrives as a stream: its hash is what was signed, and the bytes are checked against it as they come.
      // Anywhere else the signature covers the body that was read.
      ? await keeper.authorize(request.params.id, request, method === "put" && path === "/object" ? String(request.headers["x-noyau-sha256"] || "") : /** @type {any} */ (request).bodyHash || bodyHash(""))
      : await keeper.authenticate(/^Noyau-Peer ([\w-]{20,100})$/.exec(request.headers.authorization || "")?.[1], request.params.id);
    const leave = keeper.enter(pairing);
    try {
      if (write && !signed) await keeper.checkEpoch(pairing, Number(request.headers["x-noyau-epoch"]));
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
  repo("post", "/hashes", (pairing, { body }) => keeper.hashes(pairing, Array.isArray(body?.names) ? body.names.slice(0, 2000) : null), { parse: json });
  repo("post", "/lock", (pairing, { body }) => keeper.lock(pairing, body?.owner), { write: true, parse: json });
  repo("delete", "/lock", (pairing, { query }) => keeper.unlock(pairing, String(query.owner || "")));
  repo("put", "/key", (pairing, { body }) => keeper.keepKey(pairing, body?.key), { write: true, parse: json });
  // The pairing enters a group: who this machine is, then the group's first list. Once in, only signed requests count.
  repo("get", "/member", (pairing) => keeper.card(pairing));
  repo("put", "/group", (pairing, { body }) => keeper.join(pairing, body?.list), { write: true, parse: lists });
  return router;
}
