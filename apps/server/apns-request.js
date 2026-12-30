// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// One notification to one of Apple's two addresses. The same key works on both, a device token only on its own.
export const APNS_ADDRESSES = { production: "https://api.push.apple.com", sandbox: "https://api.sandbox.push.apple.com" };
const MAX_ANSWER = 1000;

// Apple's reasons are single words; anything else is left out, so an answer can never put a token in the log.
function reasonOf(body) {
  try { const { reason } = JSON.parse(body); return /^[A-Za-z]{1,40}$/.test(reason) ? reason : ""; } catch { return ""; }
}

/**
 * Resolves with Apple's complete answer, rejects when there was none (the notification may then have been accepted).
 * @param {{ connect: (address: string) => import("node:http2").ClientHttp2Session, address: string, token: string, authorization: string, topic: string, body: string, timeoutMs: number }} options
 * @returns {Promise<{ status: number | undefined, reason: string }>}
 */
export function askApple({ connect, address, token, authorization, topic, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const client = connect(address);
    let isSettled = false, answer = "";
    /** @type {number | undefined} */
    let status;
    const finish = (error) => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(timer);
      client.destroy();
      if (error) reject(error); else resolve({ status, reason: reasonOf(answer) });
    };
    const timer = setTimeout(() => finish(new Error("APNs: timed out.")), timeoutMs);
    client.on("error", finish);
    const request = client.request({ ":method": "POST", ":path": `/3/device/${token}`, authorization: `bearer ${authorization}`, "apns-topic": topic, "apns-push-type": "alert", "apns-priority": "10" });
    request.setEncoding("utf8");
    request.on("response", (headers) => { status = headers[":status"]; });
    request.on("data", (chunk) => { if (answer.length < MAX_ANSWER) answer += chunk; });
    request.on("error", finish);
    request.on("end", () => finish(null));
    request.end(body);
  });
}
