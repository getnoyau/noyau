// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The proof a group member puts on a request: who it is, what it asks, of whom, under which epoch.
import crypto from "node:crypto";
import { verify } from "./identity.js";

export const bodyHash = (body) => crypto.createHash("sha256").update(body || "").digest("hex");

/** @typedef {{ method: string, url: string, groupId: string, epoch: number, to: string, body: string }} Asked */

/** @param {import("./identity.js").Identity} identity @param {Asked} asked */
export const proofHeaders = (identity, asked) => ({
  "x-noyau-group": asked.groupId,
  "x-noyau-member": identity.id,
  "x-noyau-epoch": String(asked.epoch),
  "x-noyau-signature": identity.sign({ ...asked, member: identity.id }),
});

/** True when `member` signed exactly this request. `to` is the one asked, so that a proof given to one is no use at another. */
export function proven(headers, member, { method, url, to, body }) {
  return Boolean(member) && headers["x-noyau-member"] === member.id && verify(member.signKey,
    { method, url, groupId: String(headers["x-noyau-group"] || ""), epoch: Number(headers["x-noyau-epoch"]), to, body, member: member.id }, headers["x-noyau-signature"]);
}
