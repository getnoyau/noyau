// SPDX-License-Identifier: AGPL-3.0-only
// Connections that outlive the check made when they opened: sockets and event streams. Signing a device out must also cut
// the terminal or the live screen it still has open, so each one is kept with the request, and credential, that opened it.
import { HOURLY, swallow } from "../observability.js";

const RECHECK_INTERVAL_MS = 2_000;
const EVENT_STREAM = /^text\/event-stream/i;
const SESSION_PATH = /^\/api\/sessions\/([a-zA-Z0-9_-]+)\//;

/** What identifies the credential of a request, for a connection opened later on its behalf (native socket tickets). */
export const credentialOf = ({ rawSessionToken = null, loginSessionId = null, masterAuthenticated = false }) => ({ rawSessionToken, loginSessionId, masterAuthenticated });

export class LiveConnections {
  /** isAllowed(request): whether the credential and the account that opened the connection still hold. */
  constructor({ isAllowed, sessionVisible = () => true, intervalMs = RECHECK_INTERVAL_MS }) {
    this.isAllowed = isAllowed;
    this.sessionVisible = sessionVisible;
    this.entries = new Set();
    this.trackStreams = this.trackStreams.bind(this);
    setInterval(() => this.sweep(), intervalMs).unref();
  }

  /** isOpen: false while there is nothing to cut yet. Returns the function that forgets the connection. */
  add(request, close, { isOpen = () => true, isVisible = () => true } = {}) {
    const entry = { request, close, isOpen, isVisible };
    this.entries.add(entry);
    return () => this.entries.delete(entry);
  }

  sweep() {
    // Each entry on its own: this runs from a bare timer, where one exception would stop the server.
    const failed = swallow("auth.live-connections", { repeatMs: HOURLY });
    for (const entry of [...this.entries]) {
      // A check that fails counts as refused.
      try { if (!entry.isOpen() || (this.isAllowed(entry.request) && entry.isVisible())) continue; } catch (error) { failed(error); }
      this.entries.delete(entry);
      try { entry.close(); } catch (error) { failed(error); }
    }
  }

  // Middleware, after the session check. Only event streams are cut: the answer to the sign-out itself must still go out.
  trackStreams(request, response, next) {
    const agentId = SESSION_PATH.exec(String(request.originalUrl || "").split("?")[0])?.[1];
    const forget = this.add(request, () => response.destroy(), {
      isOpen: () => response.headersSent && EVENT_STREAM.test(String(response.getHeader("content-type") || "")),
      isVisible: () => !agentId || this.sessionVisible(request.profile.id, agentId),
    });
    response.once("close", forget);
    next();
  }
}
