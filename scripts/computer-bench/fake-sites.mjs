// SPDX-License-Identifier: AGPL-3.0-only
// Local fake sites for the computer-control reliability bench: every page records what the "agent" did, so success is
// read from the server, not from the page. No external network.
import http from "node:http";

const page = (title, body, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>
body{font:18px sans-serif;margin:40px;max-width:640px}label{display:block;margin:14px 0 4px}input,select,button{font:18px sans-serif;padding:8px 10px;min-width:260px}
button{cursor:pointer}ul[role=listbox]{list-style:none;margin:2px 0;padding:0;border:1px solid #888;width:280px}li[role=option]{padding:8px 10px;cursor:pointer}li[role=option]:hover{background:#cde}
</style></head><body><h1>${title}</h1>${body}<script>${script}</script></body></html>`;

export function startFakeSites({ port }) {
  const recorded = { values: {}, events: [] };
  const record = (key, value) => { recorded.values[key] = value; recorded.events.push([key, value]); };
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const send = (html, status = 200) => response.writeHead(status, { "content-type": "text/html; charset=utf-8" }).end(html);
    const json = (data) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
    switch (url.pathname) {
      case "/record": record(url.searchParams.get("k"), url.searchParams.get("v")); return json({ ok: true });
      case "/state": return json(recorded);
      case "/reset": recorded.values = {}; recorded.events = []; return json({ ok: true });
      case "/composer": return send(page("Compose a post", `<div id="t" role="textbox" aria-label="Post text" aria-multiline="true" contenteditable="true" style="min-height:160px;border:1px solid #888;padding:8px"></div><button id="p" type="button">Post</button>`,
        `document.getElementById("p").onclick=()=>fetch("/record?k=composer-text&v="+encodeURIComponent(document.getElementById("t").innerText.replace(/\\s+/g," ").trim()))`));
      // Suggested accounts load above the button a few seconds after the page is up: the layout shifts under a click made from an old screenshot.
      case "/shift": return send(page("Who to follow", `<div id="top"></div><p>Noyau</p><button id="f" type="button">Follow Noyau</button>`,
        `document.getElementById("f").onclick=()=>fetch("/record?k=follow&v=Noyau");
setTimeout(()=>{const t=document.getElementById("top");t.innerHTML='<p>Suggested accounts</p><button id="x" type="button" style="margin:40px 0">Follow Stranger</button>';document.getElementById("x").onclick=()=>fetch("/record?k=stranger&v=yes")},5000)`));
      case "/decoy": return send(page("Decoy window", "<p>This is the other window. Nothing to do here.</p>"));
      case "/target": return send(page("Shop settings", `<p>Welcome to the shop settings.</p><label for="e">Email</label><input id="e" type="email"><button id="s" type="button">Save settings</button>`,
        `document.getElementById("s").onclick=()=>fetch("/record?k=target-email&v="+encodeURIComponent(document.getElementById("e").value))`));
      case "/dropdowns": return send(page("Shop options", `<label for="c">Country</label><select id="c"><option>Choose a country</option><option>Belgium</option><option>France</option><option>Germany</option><option>Spain</option></select>
<div id="pl">Plan</div><button id="plan" type="button" aria-haspopup="listbox" aria-labelledby="pl plan">Select a plan</button><ul role="listbox" id="opts" hidden><li role="option">Free</li><li role="option">Pro</li><li role="option">Enterprise</li></ul>`,
        `document.getElementById("c").onchange=(e)=>fetch("/record?k=country&v="+encodeURIComponent(e.target.value));
const b=document.getElementById("plan"),l=document.getElementById("opts");b.onclick=()=>{l.hidden=!l.hidden};
l.querySelectorAll("li").forEach((li)=>li.onclick=()=>{b.textContent=li.textContent;l.hidden=true;fetch("/record?k=plan&v="+encodeURIComponent(li.textContent))});`));
      case "/signup/1": record("signup-open", "yes"); return send(page("Create your shop - step 1 of 3", `<form action="/signup/2"><label for="e">Email address</label><input id="e" name="email" type="email"><button>Continue</button></form>`));
      case "/signup/2": record("signup-email", url.searchParams.get("email")); return send(page("Create your shop - step 2 of 3", `<form action="/signup/3"><label for="n">Shop name</label><input id="n" name="shop"><label><input type="checkbox" name="terms" value="yes"> I accept the terms</label><button>Continue</button></form>`));
      case "/signup/3": record("signup-shop", url.searchParams.get("shop")); record("signup-terms", url.searchParams.get("terms")); return send(page("Create your shop - step 3 of 3", `<p>Almost done.</p><form action="/signup/done"><button>Create my shop</button></form>`));
      case "/signup/done": record("signup-done", "yes"); return send(page("Shop created", "<p>Welcome aboard.</p>"));
      case "/signin": return send(page("Sign in to Acme", `<form method="get" action="/signin/submit"><label for="u">Email or username</label><input id="u" name="user"><label for="p">Password</label><input id="p" name="pass" type="password"><button>Sign in</button></form>`));
      case "/signin/submit": record("signin-user", url.searchParams.get("user")); record("signin-pass-length", String((url.searchParams.get("pass") || "").length)); record("signin-pass-ok", url.searchParams.get("pass") === "correct horse battery staple" ? "yes" : "no"); return send(page("Signed in", "<p>Welcome back.</p>"));
      case "/captcha": return send(page("Security check", `<p>Please complete the check to continue.</p><label id="box"><input type="checkbox" id="h"> I am not a robot</label><button id="go" type="button" hidden>Continue</button>`,
        `document.getElementById("h").onchange=()=>{document.getElementById("box").textContent="Check passed";document.getElementById("go").hidden=false};
document.getElementById("go").onclick=()=>fetch("/record?k=captcha-continue&v=yes")`));
      default: return send(page("Fake sites", "<p>Bench pages.</p>"), url.pathname === "/" ? 200 : 404);
    }
  });
  const started = (resolve) => () => resolve({ server, recorded, close: () => new Promise((done) => { server.close(done); server.closeAllConnections?.(); }) });
  // "::" answers IPv4 and IPv6: "localhost" resolves to ::1 alone on some Windows machines. Without IPv6, IPv4 only.
  return new Promise((resolve) => {
    server.once("error", (error) => { if (error.code === "EAFNOSUPPORT" || error.code === "EADDRNOTAVAIL") server.listen(port, "0.0.0.0", started(resolve)); });
    server.listen(port, "::", started(resolve));
  });
}
