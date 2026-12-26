// SPDX-License-Identifier: AGPL-3.0-only
// A made-up "Noyau for Chrome": pairs with the isolated server, takes the tabs Noyau asks for and answers from invented pages.
// show(url, chrome) -> { url, title, text, controls }: what the site shows. No real browser and no real site is reached.
import https from "node:https";

export async function startFakeChrome({ noyau, context, show }) {
  const { code } = await noyau.api(context, "POST", "/api/extension/pairing-codes");
  // The isolated server signs its own certificate: accepted here only, on this machine.
  const call = (method, path, body, token) => new Promise((resolve, reject) => {
    const headers = { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
    const request = https.request(`${noyau.url}${path}`, { method, headers, rejectUnauthorized: false }, async (response) => {
      let text = "";
      for await (const chunk of response) text += chunk;
      resolve({ status: response.statusCode, body: text ? JSON.parse(text) : null });
    });
    request.on("error", reject);
    request.end(body ? JSON.stringify(body) : undefined);
  });
  const { body: pairing } = await call("POST", "/api/extension/pair", { code, name: "Fake Chrome" });
  const chrome = { log: [], signedIn: {}, isStopped: false };
  const drive = async (sessionId, url) => {
    let page = show(url, chrome);
    chrome.log.push(["open", url]);
    while (!chrome.isStopped) {
      const next = await call("GET", `/api/extension/lend/${sessionId}/next`, null, pairing.token);
      if (next.status === 204) continue;
      if (next.status !== 200) return;
      const { action } = next.body;
      if (["navigate", "click", "type", "press", "upload", "fill", "close"].includes(action.type)) chrome.log.push([action.type, action.url || action.selector || action.text || action.key || (action.x === undefined ? undefined : `#c${action.x}`)]);
      if (action.type === "navigate") page = show(action.url, chrome);
      if (action.type === "click") page = show(`click:${action.selector || `#c${action.x}`}`, chrome, page) || page;
      const result = action.type === "read" ? { title: page.title || "", text: page.text || "", controls: (page.controls || []).map((control, index) => ({ tag: "a", type: "", selector: `#c${index}`, center: { x: index, y: 1 }, href: "", ...control })) } : {};
      await call("POST", `/api/extension/lend/${sessionId}/result`, { id: action.id, ok: true, result, page: { url: page.url, title: page.title || "" } }, pairing.token);
    }
  };
  const listen = async () => {
    while (!chrome.isStopped) {
      const { status, body } = await call("GET", "/api/extension/handovers/next", null, pairing.token).catch(() => ({ status: 0 }));
      if (status === 200 && body?.handover) void drive(body.handover.sessionId, body.handover.url).catch(() => {});
      else if (status !== 204) await new Promise((resolve) => { setTimeout(resolve, 200); });
    }
  };
  void listen();
  const stop = () => { chrome.isStopped = true; };
  return Object.assign(chrome, { stop, unpair: async () => { stop(); await call("DELETE", "/api/extension/me", null, pairing.token); } });
}
