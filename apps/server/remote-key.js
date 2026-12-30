// SPDX-License-Identifier: AGPL-3.0-only
// The access key coming from the Internet: what the refused client reads, what the journal keeps, who may exchange it at home.
import { describeAgent } from "./login-sessions.js";
import { NATIVE_APP_ORIGINS } from "./csrf.js";

export const REMOTE_KEY_REFUSED = "The access key does not work from the Internet. Sign in, or use an API token.";
const REPEAT_MS = 3_600_000;

/** First segments only: an id or a file name in the path is nobody's business. */
export function routeFamily(url) {
  const [first = "", second = ""] = String(url || "").split("?")[0].split("/").filter(Boolean);
  return `/${["api", "ws"].includes(first) && /^[a-z-]+$/.test(second) ? `${first}/${second}` : first.slice(0, 30)}`;
}

export function remoteKeyJournal(record, now = () => Date.now()) {
  const last = new Map();
  return (request) => {
    const details = { route: routeFamily(request.originalUrl || request.url), device: describeAgent(request.headers["user-agent"]) };
    const key = `${details.route}|${details.device}`;
    if (now() - (last.get(key) || -Infinity) < REPEAT_MS) return;
    if (last.size > 200) last.clear();
    last.set(key, now());
    void record(details);
  };
}

/** The app or a page, not the noyau command, a hook or a script: those would open one session per call. */
export function isAppOrPage(request) {
  const { origin, "sec-fetch-site": site, "sec-fetch-dest": destination, "x-noyau-caller": caller, "x-noyau-profile": profile } = request.headers;
  return !caller && Boolean(site || destination || profile || NATIVE_APP_ORIGINS.has(origin));
}
