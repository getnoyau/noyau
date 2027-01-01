// SPDX-License-Identifier: AGPL-3.0-only
// Calls to the screen API shared by noyau-screen.mjs and noyau-desktop-mcp.mjs, with the agent's own token.
const ASK_POLL_MS = 50_000;
const ENABLE_WAIT_MS = 15 * 60_000;
const NEEDS_ENABLE_PREFIX = "Screen control is off. The founder must turn it on";
export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;

export const NOT_ALERTED = "Nobody could be alerted: no notification of this computer, no push, and no Noyau screen open. Say it now in your conversation, with what you need from them.\n";

/** ask "one thing" "another": one card with a numbered list. Words written without quotes are one sentence, as before. */
export function askText(words) {
  const things = words.map((word) => word.trim()).filter(Boolean);
  if (things.length < 2 || things.some((thing) => !/\s/.test(thing))) return things.join(" ");
  return things.map((thing, index) => `${index + 1}. ${thing}`).join("\n");
}

export function screenClient(env = process.env, fetchImpl = fetch) {
  const { NOYAU_AGENT_TOKEN: token, NOYAU_SESSION_ID: sessionId, NOYAU_API_URL: apiBase = "https://127.0.0.1:4242" } = env;
  if (!token || !sessionId) throw new Error("Run this from a Noyau agent (NOYAU_AGENT_TOKEN and NOYAU_SESSION_ID are missing).");

  const warn = (asked) => { if (asked.notAlerted) process.stderr.write(NOT_ALERTED); };

  // Screen control is off: the founder gets an "An agent wants to control this computer" card, and the command goes on
  // once they enable it. A computer with no screen session, or an agent they stopped, fails with a one-line reason.
  async function askToEnable(onWaiting = () => {}) {
    const asked = await call("/enable-request", { method: "POST", skipEnable: true });
    if (asked.status === "enabled") return;
    warn(asked);
    onWaiting();
    const deadline = Date.now() + ENABLE_WAIT_MS;
    while (Date.now() < deadline) {
      const outcome = await call(`/enable-request/${asked.id}?waitMs=${ASK_POLL_MS}`, { skipEnable: true });
      if (outcome.status === "enabled") return;
      if (outcome.status === "denied") throw new Error("The founder declined screen control. Do not look for another way.");
    }
    await call(`/enable-request/${asked.id}`, { method: "DELETE", skipEnable: true }).catch(() => {});
    throw new Error("The founder did not answer the request to control this computer. Ask them in the conversation instead.");
  }

  async function call(pathname, { method = "GET", body, skipEnable = false } = {}) {
    const headers = { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) };
    const response = await fetchImpl(`${apiBase}/api/sessions/${encodeURIComponent(sessionId)}/screen${pathname}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      if (response.status === 403 && !skipEnable && pathname !== "" && String(payload.error || "").startsWith(NEEDS_ENABLE_PREFIX)) {
        await askToEnable(() => process.stderr.write("Waiting for the founder to allow or finish setting up computer control (they were notified)...\n"));
        return call(pathname, { method, body, skipEnable: true });
      }
      throw new Error(payload.error || `Noyau: error ${response.status}`);
    }
    return response.headers.get("content-type")?.startsWith("image/") ? response : response.json();
  }

  // Never costs the agent its picture: what could not be read is told again at the next look.
  async function readHandBack() {
    try {
      const { handBack, atMs } = await call("/hand-back");
      if (handBack) await call(`/hand-back?atMs=${atMs}`, { method: "DELETE" }).catch(() => {});
      return handBack;
    } catch {
      return { note: "The person had the screen, but what they left could not be read. Take another screenshot before you go on." };
    }
  }

  return {
    async status() {
      const { enabled, available, message, keys, open, mode, state, planApproved } = await call("");
      return { enabled, available, ...(message ? { message } : {}), ...(keys ? { keys } : {}), open, controller: state?.controller || null, mode, ...(mode === "supervised" ? { planApproved: (state?.planApproved ?? planApproved) === true } : {}) };
    },
    action: (body) => call("/action", { method: "POST", body }).then(({ step }) => step),
    async screenshot(region) {
      const response = await call(`/screenshot${region ? `?${new URLSearchParams(region)}` : ""}`);
      const data = Buffer.from(await response.arrayBuffer());
      const handBack = response.headers.get("x-hand-back") ? await readHandBack() : null;
      return { data, widthPx: Number(response.headers.get("x-image-width")), heightPx: Number(response.headers.get("x-image-height")), ...(handBack ? { handBack } : {}) };
    },
    // Long-polls until the user gives the screen back; a timeout withdraws the question so no stale card stays.
    async ask(reason, timeoutMs, onWaiting = () => {}) {
      const asked = await call("/ask", { method: "POST", body: { reason } });
      warn(asked);
      onWaiting();
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const outcome = await call(`/ask/${asked.id}?waitMs=${Math.min(ASK_POLL_MS, Math.max(MS_PER_SECOND, deadline - Date.now()))}`);
        if (outcome.status !== "pending") return outcome;
      }
      await call(`/ask/${asked.id}`, { method: "DELETE" }).catch(() => {});
      return { id: asked.id, status: "timeout" };
    },
    // The founder's one-tap approval of an irreversible action; the next action of that kind is then allowed.
    async confirm(kind, summary, timeoutMs, onWaiting = () => {}, short = "", steps = null) {
      const asked = await call("/confirm", { method: "POST", body: { kind, summary, ...(short ? { short } : {}), ...(steps ? { steps } : {}) } });
      if (asked.isWaived) return asked;
      warn(asked);
      onWaiting();
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const outcome = await call(`/confirm/${asked.id}?waitMs=${Math.min(ASK_POLL_MS, Math.max(MS_PER_SECOND, deadline - Date.now()))}`);
        if (outcome.status !== "pending") return outcome;
      }
      await call(`/confirm/${asked.id}`, { method: "DELETE" }).catch(() => {});
      return { id: asked.id, status: "timeout" };
    },
    done: async (summary = "", failed = false, isKeeping = false, why = "") => {
      if (summary) await call("/result", { method: "POST", body: { summary, failed } }).catch(() => {});
      return call(isKeeping ? `?keep=1&why=${encodeURIComponent(why)}` : "", { method: "DELETE" });
    },
  };
}
