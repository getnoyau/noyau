// SPDX-License-Identifier: AGPL-3.0-only
// Sign-ins from home and from the Internet on a real server. "Internet" is a public address told by the last proxy.
import { hasTmux, request, startServer } from "./real-server.js";

export const PASSWORD = "motdepasse-test-1";
export const NET = { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
export const PHONE = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/604.1" };
export const cookiesOf = (response) => [].concat(response.headers["set-cookie"] || []).map((line) => line.split(";")[0]);
export const cookieOf = (response, name) => cookiesOf(response).find((pair) => pair.startsWith(`${name}=`));
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const options = { skip: !hasTmux && "tmux missing", timeout: 180_000 };

export async function setup(t, extra) {
  const server = await startServer(t, extra);
  const call = (method, url, { from = {}, token = "", cookie, json } = {}) => request(server.port, token, method, url, { json, headers: { ...from, ...(cookie ? { cookie } : {}) } });
  const signIn = (from, { identifier = "sam", password = PASSWORD, cookie } = {}) => call("POST", "/api/auth", { from: { ...PHONE, ...from }, cookie, json: { identifier, password } });
  const poll = (waiting, from = NET) => call("POST", "/api/auth/device-approval", { from, json: { request: waiting.data.request } });
  const waitingFor = async (who) => { await pause(30); return (await who("GET", "/api/auth/device-requests")).data.requests; };
  const answer = (who, id, approve) => who("POST", "/api/auth/device-requests/answer", { json: { id, approve } });
  return { ...server, call, signIn, poll, waitingFor, answer };
}
