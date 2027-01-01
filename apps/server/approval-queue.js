// SPDX-License-Identifier: AGPL-3.0-only
// Requests an agent makes and only its owner decides: one use, 30 minutes by default, kept in memory so a restart forgets them.
import crypto from "node:crypto";
import { httpError as fail } from "./http-error.js";

const APPROVAL_TTL_MS = 30 * 60_000;
const KEPT_PER_PROFILE = 50;
const MAX_WAIT_MS = 55_000;

export class ApprovalQueue {
  constructor({ prefix, ttlMs = APPROVAL_TTL_MS, now = () => Date.now(), onApproval = null }) {
    Object.assign(this, { prefix, ttlMs, now, onApproval });
    this.approvals = new Map();
    this.waiters = new Map();
  }

  // What an approval does. Its return value is merged into the request. An error with `keepPending` leaves it open to another try.
  async perform(_approval) { throw new Error("perform() is missing."); }

  // `args` stay on the server: no view ever carries them.
  add(profileId, fields) {
    this.prune();
    const approval = {
      id: `${this.prefix}-${crypto.randomBytes(8).toString("hex")}`, profileId, ...fields,
      status: "pending", createdAt: this.now(), expiresAt: this.now() + this.ttlMs,
    };
    this.approvals.set(approval.id, approval);
    const own = [...this.approvals.values()].filter((item) => item.profileId === profileId);
    for (const old of own.slice(0, Math.max(0, own.length - KEPT_PER_PROFILE))) this.approvals.delete(old.id);
    this.onApproval?.(this.view(approval), profileId);
    return approval;
  }

  prune() {
    for (const approval of this.approvals.values()) {
      if (approval.status === "pending" && approval.expiresAt <= this.now()) this.settle(approval, { status: "expired", args: null });
    }
  }

  view(approval) {
    const { args: _args, profileId: _profile, ...rest } = approval;
    return rest;
  }

  list(profileId, { sessionId = null } = {}) {
    this.prune();
    return [...this.approvals.values()]
      .filter((item) => item.profileId === profileId && (!sessionId || item.agent?.id === sessionId))
      .sort((a, b) => b.createdAt - a.createdAt).map((item) => this.view(item));
  }

  get(profileId, id) {
    this.prune();
    const approval = this.approvals.get(String(id || ""));
    if (!approval || approval.profileId !== profileId) throw fail("Approval not found.", 404);
    return approval;
  }

  settle(approval, patch) {
    Object.assign(approval, patch, { decidedAt: this.now() });
    for (const resolve of this.waiters.get(approval.id) || []) resolve();
    this.waiters.delete(approval.id);
  }

  async decide(profileId, id, approve) {
    const approval = this.get(profileId, id);
    if (approval.status !== "pending") throw fail(`This request is already ${approval.status}.`, 409);
    if (!approve) {
      this.settle(approval, { status: "denied", args: null });
      return this.view(approval);
    }
    approval.status = "running";
    try {
      this.settle(approval, { status: "done", ...await this.perform(approval), args: null });
    } catch (error) {
      if (error.keepPending) {
        approval.status = "pending";
        throw error;
      }
      this.settle(approval, { status: "failed", error: error.message, args: null });
    }
    return this.view(approval);
  }

  // Long poll for the agent: returns as soon as the owner decides, or after waitMs with the request still pending.
  async wait(profileId, id, waitMs = 0) {
    const approval = this.get(profileId, id);
    if (approval.status === "pending" || approval.status === "running") {
      const delay = Math.min(Math.max(0, Number(waitMs) || 0), MAX_WAIT_MS, Math.max(0, approval.expiresAt - this.now()));
      if (delay > 0) {
        await new Promise((resolve) => {
          const done = () => { clearTimeout(timer); resolve(); };
          const timer = setTimeout(done, delay);
          timer.unref?.();
          this.waiters.set(id, [...(this.waiters.get(id) || []), done]);
        });
      }
      this.prune();
    }
    return this.view(approval);
  }
}
