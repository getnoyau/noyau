// SPDX-License-Identifier: AGPL-3.0-only
// Page an OAuth popup lands on: tells the opener window the outcome, then closes itself.
const escape = (text) => String(text).replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "\"": "&quot;" }[ch]));

export function oauthCallbackHtml({ type, ok, title, detail, payload = {} }) {
  const message = JSON.stringify({ type, ok: Boolean(ok), ...payload }).replace(/</g, "\\u003c");
  return `<!doctype html><meta charset="utf-8"><title>${escape(title)}</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;background:#0a0d0c;color:#e5ece8;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{max-width:420px;padding:24px;border:1px solid #26302a;border-radius:14px;background:#111714}h1{margin:0 0 8px;font-size:18px}p{margin:0;color:#9eb0a5;font-size:14px;line-height:1.5}</style>
<div class="card"><h1>${escape(title)}</h1><p>${escape(detail)}</p></div>
<script>try{if(window.opener){window.opener.postMessage(${message}, window.location.origin);setTimeout(()=>window.close(),700);}}catch{}</script>`;
}
