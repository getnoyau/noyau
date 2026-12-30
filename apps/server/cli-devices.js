// SPDX-License-Identifier: AGPL-3.0-only
// `noyau devices`: new devices waiting for an approval, answered by a person at this computer.
const minutesLeft = (expiresAt) => Math.max(1, Math.ceil((expiresAt - Date.now()) / 60_000));

export async function runDevices({ args, port, token, log = console.log, json = false, env = process.env, fetchImpl = fetch }) {
  const [action = "list", ...rest] = args;
  // A guard rail, not a wall: an agent running as this user could read the access key itself.
  if (env.NOYAU_AGENT_TOKEN || env.NOYAU_SANDBOX) { log("Only a person can let a device in: run this command in your own terminal."); return 1; }
  const call = async (method, path, body) => {
    // Plain HTTP stays on this computer; the local certificate would not be trusted here.
    const response = await fetchImpl(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Noyau answered ${response.status}.`);
    return data;
  };
  try {
    if (action === "list") {
      const { requests } = await call("GET", "/api/auth/device-requests");
      if (json) log(JSON.stringify(requests, null, 2));
      else log(requests.length ? requests.map((item) => `${item.code}   ${item.device} · ${item.address} · ${minutesLeft(item.expiresAt)} min left`).join("\n") : "No device is waiting.");
      return 0;
    }
    if (["approve", "refuse"].includes(action) && rest.length) {
      await call("POST", "/api/auth/device-requests/answer", { code: rest.join(""), approve: action === "approve" });
      log(action === "approve" ? "Allowed. The device signs in within a few seconds." : "Refused. Change the password of this account if the request was not yours.");
      return 0;
    }
  } catch (error) { log(error.cause ? "Noyau does not answer on this computer. Start it with: noyau service start" : error.message); return 1; }
  log("Usage: noyau devices [list | approve <code> | refuse <code>]");
  return 1;
}
