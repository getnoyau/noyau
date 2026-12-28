// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// One request to another member of the group: its pinned key on every address it has.
import { peerError, peerRequest, PinnedAgent } from "./client.js";
import { PeerError } from "./limits.js";
import { bodyHash, proofHeaders } from "./signed.js";

/**
 * @param {{ addresses: { host: string, port: number }[], pin: string, id?: string }} member
 * @param {string} method @param {string} url
 * @param {{ json?: any, headers?: Record<string, string>, proof?: { identity: import("./identity.js").Identity, groupId: string, epoch: number, to: string } | null, allowed?: (ip: string) => boolean, timeoutMs?: number }} [options]
 */
export async function callMember(member, method, url, { json, headers = {}, proof = null, allowed, timeoutMs = 10_000 } = {}) {
  const body = json === undefined ? null : Buffer.from(JSON.stringify(json));
  const all = { ...headers, ...(body ? { "content-type": "application/json" } : {}), ...(proof ? proofHeaders(proof.identity, { method, url, groupId: proof.groupId, epoch: proof.epoch, to: proof.to, body: bodyHash(body) }) : {}) };
  const agent = new PinnedAgent({ pin: member.pin, allowed });
  let failure = new PeerError(503, "unreachable", "The other Noyau cannot be reached.");
  try {
    for (const address of member.addresses) {
      let response;
      try { response = await peerRequest(agent, address, method, url, { headers: all, body, timeoutMs, maxBytes: 64 * 1024 * 1024 }); } catch (error) { failure = error; continue; }
      if (response.status !== 200) throw peerError(response.status, response.body);
      return response.body.length ? JSON.parse(response.body.toString("utf8")) : {};
    }
    throw failure;
  } finally { agent.destroy(); }
}
