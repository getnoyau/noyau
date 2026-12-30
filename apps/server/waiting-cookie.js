// SPDX-License-Identifier: AGPL-3.0-only
// Hands the waiting request to the page after a single sign-on. Never through the address: a link could then open the real
// waiting screen with somebody else's code. The __Host- prefix keeps other sites of the same domain from setting it.
import { parseCookies } from "./cookies.js";

const NAME = "__Host-noyau_waiting";
const LIFETIME_SECONDS = 600;
const line = (value, maxAge) => `${NAME}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;

export const handOver = (response, waiting) => response.append("Set-Cookie", line(encodeURIComponent(JSON.stringify(waiting)), LIFETIME_SECONDS));

/** Read once: the cookie goes away with the answer. */
export function takeOver(request, response) {
  const value = parseCookies(request.headers.cookie)[NAME];
  if (!value) return null;
  response.append("Set-Cookie", line("", 0));
  try { const waiting = JSON.parse(value); return waiting?.status === "approval" ? waiting : null; } catch { return null; }
}
