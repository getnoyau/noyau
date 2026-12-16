// SPDX-License-Identifier: AGPL-3.0-only
// Guided sign-in job of /api/setup/accounts/:engine/:account/login, for harness pages: link, code, then connected.
const LOGIN = /\/api\/setup\/accounts\/([^/]+)\/([^/]+)\/login(\/input)?$/;

export function mockLogin(url, options = {}, onConnected) {
  const match = String(url).match(LOGIN);
  if (!match) return null;
  (window.logins ||= []).push([options.method || "GET", decodeURIComponent(match[1]), decodeURIComponent(match[2]), ...(options.body && !match[3] ? [JSON.parse(options.body)] : [])]);
  if (options.method === "DELETE") return { ok: true };
  if (match[3]) {
    const body = options.body ? JSON.parse(options.body) : {};
    if (body.code !== "GOOD-CODE") throw new Error("Invalid sign-in code.");
    onConnected?.(decodeURIComponent(match[1]), decodeURIComponent(match[2]));
    return { login: { state: "connected" } };
  }
  return { login: { state: "waiting", url: "https://example.com/sign-in", userCode: "ABCD-1234", needsCode: true } };
}
