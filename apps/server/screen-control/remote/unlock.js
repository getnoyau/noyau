// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The fresh confirmation before the screen: a ticket for one sign-in, good while it is used and gone after 15 minutes without.
import crypto from "node:crypto";

export const TICKET_MS = 15 * 60_000;

export function createUnlockTickets({ now = Date.now, ttlMs = TICKET_MS } = {}) {
  const tickets = new Map();
  const sweep = () => { for (const [ticket, entry] of tickets) if (entry.untilMs <= now()) tickets.delete(ticket); };
  return {
    issue({ profileId, loginId }) {
      sweep();
      const ticket = crypto.randomBytes(24).toString("base64url");
      tickets.set(ticket, { profileId, loginId, untilMs: now() + ttlMs });
      return ticket;
    },
    use(ticket, { profileId, loginId }) {
      sweep();
      const entry = tickets.get(String(ticket || ""));
      if (!entry || entry.profileId !== profileId || entry.loginId !== loginId) return false;
      entry.untilMs = now() + ttlMs;
      return true;
    },
  };
}
