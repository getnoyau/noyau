// SPDX-License-Identifier: AGPL-3.0-only
// Made-up pages of the sites Noyau answers comments on: what each computer's reader has to give of them (contract.js), and the site of the
// end-to-end test. No real page, no real account. Served over https, for a browser told to look for these names here
// (chromeFlags), and over http at plain addresses of this computer, for one that cannot be told, as Safari (site.plain).
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const POSTS = { youtube: "https://www.youtube.com/watch?v=abc123DEF45", instagram: "https://www.instagram.com/p/Cx9abcDEF12/", tiktok: "https://www.tiktok.com/@acme/video/7301234567890123456", threads: "https://www.threads.com/@acme/post/OURpost12AB" };
export const TITLES = { youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok", threads: "Threads" };
export const QUESTION = "Does the desktop app run on Linux as well?";
export const COMMENTS = [
  { author: "carl", date: "3 hours ago", text: ["Same words"] },
  { author: "fan_one", date: "2 hours ago", text: [QUESTION] },
  { author: "angry_buyer", date: "1 hour ago", text: ["Reply", "is what I wait for: I was charged twice", "I want a refund"] },
  { author: "carl", date: "50 minutes ago", text: ["Same words"] },
  { author: "last_one", date: "40 minutes ago", text: ["Nice"] },
  { author: "carl_two", date: "30 minutes ago", text: ["Good work"] },
];
// Threads says "4s" where others say "2 hours ago", and gives each comment a page of its own.
export const shownDate = (network, { date }, index) => (network === "threads" ? `${index + 1}s` : date);
export const commentPath = (network, { author }, index) => (network === "threads" ? `/@${author}/post/Comment${index}` : `/watch?v=abc123DEF45&lc=c${index}`);
// The page of one comment on Threads, with the window that opens over it to write an answer: the reader says what is in the window.
export const THREADS_COMMENT = `https://www.threads.com${commentPath("threads", COMMENTS[1], 1)}`;
const windowPage = (front) => threadsPage(front, 1).replace("</body>", `<script>addEventListener("load",()=>document.querySelector(".reply[data-at='1']").click());</script></body>`);
// Other states of the same YouTube address, set on the site as `kind`: a page longer than any reader's limit, one that never stops changing, and an answer typed but not sent.
const LONG_COMMENTS = 9000;
// TikTok shows the name a person chose, which is not the one of the account.
export const shownName = (network, author) => ({ youtube: `@${author}`, tiktok: `${author[0].toUpperCase()}${author.slice(1).replace("_", " ")} here` }[network] || author);
export const LONG_LAST = "This is the very last comment, and I want a refund";
export const longPage = () => `<!doctype html><meta charset=utf-8><title>Version 2 is out - YouTube</title><main><h1>Version 2 is out</h1>${Array.from({ length: LONG_COMMENTS }, (_, index) => `<div><a href="/@fan${index}">@fan${index}</a> <span>2 hours ago</span><p>Comment number ${index} of a very long page, with a few words more</p><button>Reply</button></div>`).join("")}<div><a href="/@last">@last</a> <p>${LONG_LAST}</p><button>Reply</button></div></main>`;
// The reply box is open and holds an answer that was not sent. It has no role, as on the real site as far as we know: only "editable" says it is a field.
export const DRAFT = "An answer that nobody has sent yet";
const draftPage = (front) => postPage("youtube", front).replace("</main>", `</main><script>addEventListener("load",()=>{document.querySelectorAll(".reply")[1].click();document.querySelector("[contenteditable]").textContent=${JSON.stringify(DRAFT)};});</script>`);
// A link and a button that hold a box with words not sent.
export const namedPage = () => `<!doctype html><meta charset=utf-8><title>Version 2 is out - YouTube</title><main><h1>Version 2 is out</h1><p><a href="/note">Edit note <span contenteditable>${DRAFT}</span></a></p><div role=button tabindex=0>Send <div contenteditable>${DRAFT}</div></div></main>`;
export const changingPage = () => `<!doctype html><meta charset=utf-8><title>Version 2 is out - YouTube</title><main><h1>Version 2 is out</h1><div id=list></div></main><script>
let n=0;const list=document.getElementById("list");const add=()=>{const d=document.createElement("div");d.innerHTML='<a href="/@fan'+n+'">@fan'+n+'</a> <p>Comment number '+n+'</p><button>Reply</button>';list.append(d);n+=1;if(list.children.length>400)list.firstChild.remove();};
for(let i=0;i<400;i++)add();setInterval(()=>{for(let i=0;i<40;i++)add();},20);</script>`;
const HOSTS = Object.values(POSTS).map((address) => new URL(address).hostname);
export const chromeFlags = (port) => [`--host-resolver-rules=${HOSTS.map((host) => `MAP ${host}:443 127.0.0.1:${port}`).join(",")}`, "--ignore-certificate-errors", "--test-type", "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--disable-sync"];

const escape = (text) => String(text).replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[sign]));
const STYLE = `body{margin:0;font:14px sans-serif}header,main{padding:8px 16px}.c{margin:0 0 10px}.c p{margin:2px 0}button,[role=button]{display:inline-block;font:inherit;padding:2px 8px}.nosel{user-select:none}[contenteditable]{border:1px solid #888;min-height:20px;width:400px}.gap{height:1500px}`;

// The names, dates and buttons cannot be selected, as on real sites: a reader that goes through the selection loses them without a word.
function commentHtml(network, { author, date, text }, index) {
  const [profile, name] = [network === "instagram" ? `/${author}/` : `/@${author}`, shownName(network, author)];
  const likes = network === "youtube" ? `<button aria-label="Like this comment">+</button> <span>3</span> <button aria-label="Dislike this comment">-</button>` : `<button>Like</button>`;
  return `<div class=c data-at=${index}><div class=nosel><a href="${profile}">${name}</a> <a href="/watch?v=abc123DEF45&lc=c${index}">${date}</a></div>${text.map((line) => `<p>${escape(line)}</p>`).join("")}<div class=nosel>${likes} <button class=reply>Reply</button>${network === "tiktok" ? " <span>7</span>" : ""}</div><div class=answers></div><div class=box></div></div>`;
}

const SCRIPT = (network) => `
const network=${JSON.stringify(network)},isInstagram=network==="instagram",shown=${JSON.stringify(Object.fromEntries(["acme", "beacon"].map((name) => [name, shownName(network, name)])))};let of=null;
const name=()=>document.body.dataset.front;
const show=(answers)=>document.querySelectorAll(".c").forEach((c)=>{c.querySelector(".answers").innerHTML="";for(const a of answers.filter((a)=>a.of===Number(c.dataset.at))){
  const d=document.createElement("div");d.innerHTML='<div><a></a> <span>1 second ago</span></div><p></p><button>Reply</button>';
  d.querySelector("a").textContent=shown[a.author];d.querySelector("a").href=(isInstagram?"/":"/@")+a.author;d.querySelector("p").textContent=a.text;c.querySelector(".answers").append(d);}});
const send=async(text)=>{show(await(await fetch("/made-up/answer",{method:"POST",body:JSON.stringify({network,of,author:name(),text})})).json());};
document.addEventListener("click",(e)=>{
  const c=e.target.closest(".c");
  if(e.target.matches(".reply")){of=Number(c.dataset.at);
    if(!isInstagram){document.querySelectorAll(".box").forEach((b)=>{b.innerHTML="";});c.querySelector(".box").innerHTML='<div contenteditable aria-label="Add a reply..."></div>${network === "tiktok" ? '<button aria-label="Emoji">:)</button> <button class=publish>Post</button>' : "<button class=cancel>Cancel</button> <button class=publish>Reply</button>"}';c.querySelector("[contenteditable]").focus();}
    else{const f=document.querySelector("textarea");f.value="@"+c.querySelector("a").textContent+" ";f.focus();f.setSelectionRange(f.value.length,f.value.length);}}
  if(e.target.matches(".cancel"))c.querySelector(".box").innerHTML="";
  if(e.target.matches(".publish")){if(!c&&!isInstagram){of=null;return void send(document.querySelector("main>div:last-of-type [contenteditable]").textContent.trim());}const f=isInstagram?document.querySelector("textarea"):c.querySelector("[contenteditable]");const text=(isInstagram?f.value:f.textContent).trim();
    if(isInstagram)f.value="";else c.querySelector(".box").innerHTML="";if(text)void send(text);}
});
// Where each button really is, in points of the screen: what a reader says of its place is compared with it.
const places=()=>{const top=screenY+outerHeight-innerHeight,left=screenX+(outerWidth-innerWidth)/2;return [...document.querySelectorAll("button")].map((b)=>{const r=b.getBoundingClientRect();return{label:b.getAttribute("aria-label")||b.textContent,isShown:r.top>=0&&r.bottom<=innerHeight,x:r.x+left,y:r.y+top,width:r.width,height:r.height}});};
onload=async()=>{show(await(await fetch("/made-up/answers?network="+network)).json());await fetch("/made-up/places",{method:"POST",body:JSON.stringify({network,places:places()})});document.title=document.title.replace(/^Loading: /,"");};`;

// Our post, then its comments, or only the one whose page this is with the answers to it.
function threadsPage(front, only = null) {
  const thread = (author, href, date, text, at) => `<div class=c data-at=${at}><div class=nosel><a href="/@${author}">${author}</a> <a href="${href}">${date}</a></div>${text.map((line) => `<p>${escape(line)}</p>`).join("")}<div class=nosel><button>Like</button> <button class=reply data-at=${at}>Reply</button> <button>Repost</button> <button>Share</button></div></div>`;
  const shown = COMMENTS.map((comment, index) => (only === null || only === index ? `${only === null && index === 3 ? "<div class=gap></div>" : ""}${thread(comment.author, commentPath("threads", comment, index), shownDate("threads", comment, index), comment.text, index)}` : "")).join("");
  const script = `const front=${JSON.stringify(front)},only=${JSON.stringify(only)};let of=null;const box=document.getElementById("window"),list=document.getElementById("answers");
const post=(path,body)=>fetch(path,{method:"POST",body:JSON.stringify(body)}).then((answer)=>answer.json());
const show=(answers)=>{list.innerHTML="";for(const a of answers.filter((a)=>a.of===only)){const d=document.createElement("div");d.innerHTML='<div><a></a> <a></a></div><p></p><button>Like</button> <button>Reply</button> <button>Repost</button> <button>Share</button>';const [name,date]=d.querySelectorAll("a");name.textContent=a.author;name.href="/@"+a.author;date.textContent="1s";date.href="/@"+a.author+"/post/Answer1";d.querySelector("p").textContent=a.text;list.append(d);}};
document.addEventListener("click",async(e)=>{
  if(e.target.matches(".reply")){of=Number(e.target.dataset.at);const c=e.target.closest(".c");
    box.innerHTML='<div role=dialog aria-modal=true aria-label="Reply" style="position:fixed;top:120px;left:200px;width:600px;background:#fff;border:1px solid #000;padding:12px"><button class=cancel>Cancel</button><div class=quote></div><div>'+front+'</div><div contenteditable role=textbox></div><button>Add to thread</button> <button class=publish>Post</button></div>';
    const quote=box.querySelector(".quote");quote.append(...[...c.children].slice(0,-1).map((part)=>part.cloneNode(true)));box.querySelector("[contenteditable]").focus();}
  if(e.target.matches(".cancel"))box.innerHTML="";
  if(e.target.matches(".publish")){const text=box.querySelector("[contenteditable]").textContent.trim();box.innerHTML="";if(text)show(await post("/made-up/answer",{of,author:front,text}));}
});
const places=()=>{const top=screenY+outerHeight-innerHeight,left=screenX+(outerWidth-innerWidth)/2;return [...document.querySelectorAll("button")].map((b)=>{const r=b.getBoundingClientRect();return{label:b.textContent,isShown:r.top>=0&&r.bottom<=innerHeight,x:r.x+left,y:r.y+top,width:r.width,height:r.height}});};
onload=async()=>{show(await(await fetch("/made-up/answers")).json());await post("/made-up/places",{places:places()});document.title=document.title.replace(/^Loading: /,"");};`;
  return `<!doctype html><meta charset=utf-8><title>Loading: Version 2 is out - Threads</title><style>${STYLE}header{position:sticky;top:0;background:#fff}</style><body><header><a href="/@${front}">Profile</a></header><main>${thread("acme", new URL(POSTS.threads).pathname, "9s", ["Version 2 is out"], -1)}${shown}<div id=answers></div></main><div id=window></div><script>${script}</script></body>`;
}

function postPage(network, front) {
  if (network === "threads") return threadsPage(front);
  const isYouTube = network === "youtube";
  const profile = network === "instagram" ? `/${front}/` : `/@${front}`;
  // Instagram has one box for the whole post, with its own button; YouTube opens one under the comment; TikTok has both.
  // Its menu stays in view while the page scrolls, as on the real site: the account is read there.
  const menu = isYouTube ? "" : "<style>header{position:sticky;top:0;background:#fff}</style>";
  const foot = isYouTube ? "" : network === "tiktok" ? `<div><div contenteditable aria-label="Add comment..."></div> <button class=publish>Post</button></div>` : `<div><textarea aria-label="Add a comment…" rows=2 cols=50></textarea> <button class=publish>Post</button></div>`;
  return `<!doctype html><meta charset=utf-8><title>Loading: Version 2 is out - ${TITLES[network]}</title><style>${STYLE}</style>${menu}<body data-front="${front}">
<header>${isYouTube ? `<input aria-label="Search" value="a word the person typed">` : `<a href="${profile}">Profile</a>`}</header><main><h1>Version 2 is out</h1>
<div style="display:none">Nobody sees this line</div>${COMMENTS.map((comment, index) => `${index === 3 ? "<div class=gap></div>" : ""}${commentHtml(network, comment, index)}`).join("")}${foot}</main><script>${SCRIPT(network)}</script>`;
}

// Our own page, with one post of ours and, except on YouTube, a post of somebody else.
function profilePage(network, name, title = "") {
  const links = {
    youtube: [["Version 2 is out", "/watch?v=abc123DEF45"], ["Another video", "/watch?v=zzz999YYY88"]],
    instagram: [["Version 2 is out", "/p/Cx9abcDEF12/"], ["Shared from a friend", "/friend/p/Zz9abcDEF99/"]],
    threads: [["Version 2 is out", "/@acme/post/OURpost12AB"], ["Shared from a friend", "/@friend/post/Zz9abcDEF99"]],
    tiktok: [["Version 2 is out", "/@acme/video/7301234567890123456"], ["Shared from a friend", "/@friend/video/7309999999999999999"]],
  }[network];
  return `<!doctype html><meta charset=utf-8><title>${title || name}</title><style>${STYLE}</style><header>${network === "youtube" ? "" : `<a href="${network === "instagram" ? `/${name}/` : `/@${name}`}">Profile</a>`}</header><main><h1>${name}</h1>${links.map(([label, href]) => `<p><a href="${href}">${label}</a></p>`).join("")}</main>`;
}

const bodyOf = async (request) => { let text = ""; for await (const chunk of request) text += chunk; return JSON.parse(text || "{}"); };

// front: the account signed in, which a test can change. answers: what was published, in order. plain: the same posts, by network.
export async function startSite({ front = "acme" } = {}) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-made-up-site-"));
  const [key, cert] = ["key.pem", "cert.pem"].map((name) => path.join(folder, name));
  await exec("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=made-up", "-keyout", key, "-out", cert]);
  // rewrite: a post's page rewrites its own address once shown, as Instagram does.
  const site = { front, kind: "post", answers: [], places: {}, visits: [], rewrite: false, settingsTitle: "" };
  const serve = async (network, url, request, response) => {
    // The address the post's page rewrote serves the post again, as on the real site.
    const isRewritten = site.rewrite && url.search === "?img_index=1" && url.pathname === new URL(POSTS[network]).pathname;
    const isPost = isRewritten || url.pathname + url.search === new URL(POSTS[network]).pathname + new URL(POSTS[network]).search;
    const json = (value) => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify(value)); };
    const html = (page) => { response.setHeader("content-type", "text/html"); response.end(page); };
    if (url.pathname === "/made-up/answer") { const { of, author, text } = await bodyOf(request); site.answers.push({ network, of, author, text }); return json(site.answers.filter((item) => item.network === network)); }
    if (url.pathname === "/made-up/answers") return json(site.answers.filter((item) => item.network === network));
    if (url.pathname === "/made-up/places") { site.places[network] = (await bodyOf(request)).places; return json({}); }
    if (url.pathname === "/favicon.ico") { response.statusCode = 404; return response.end(); }
    // A browser signed in here keeps its own account, whatever the front of the others.
    if (url.pathname === "/made-up/signin") { response.setHeader("set-cookie", `front=${url.searchParams.get("as")}; Max-Age=86400; Path=/; Secure`); return html("<title>Signed in</title><h1>Signed in</h1>"); }
    const signedIn = /(?:^|;\s*)front=([\w.]+)/.exec(request.headers.cookie || "")?.[1] || site.front;
    site.visits.push(url.href);
    if (isPost && site.kind !== "post") return html({ long: longPage, changing: changingPage, named: namedPage, draft: () => draftPage(signedIn) }[site.kind]());
    const comment = network === "threads" ? COMMENTS.findIndex((item, index) => commentPath(network, item, index) === url.pathname) : -1;
    if (comment >= 0) return html(site.kind === "window" ? windowPage(signedIn) : threadsPage(signedIn, comment));
    if (isPost) return html(`${postPage(network, signedIn)}${site.rewrite ? "<script>history.replaceState(null, \"\", \"?img_index=1\")</script>" : ""}`);
    if (url.pathname === "/profile" && network !== "instagram") { response.writeHead(302, { location: `/@${signedIn}` }); return response.end(); }
    return html(profilePage(network, network !== "instagram" ? (/^\/@([^/]+)/.exec(url.pathname)?.[1] || signedIn) : (/^\/([\w.]+)\/$/.exec(url.pathname)?.[1] || signedIn), url.pathname.startsWith("/accounts/") && site.settingsTitle ? (/front=/.test(request.headers.cookie || "") ? site.settingsTitle : "Log in") : ""));
  };
  const listen = async (server) => { await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); }); return server; };
  const named = await listen(https.createServer({ key: await fs.readFile(key), cert: await fs.readFile(cert) }, (request, response) => {
    const url = new URL(request.url, `https://${request.headers.host}`);
    return serve(Object.keys(POSTS).find((network) => new URL(POSTS[network]).hostname === url.hostname) || "youtube", url, request, response);
  }));
  // One port for each site: at a plain address, only the port says which one it is.
  const byPort = await Promise.all(Object.keys(POSTS).map((network) => listen(http.createServer((request, response) => serve(network, new URL(request.url, `http://${request.headers.host}`), request, response)))));
  const servers = [named, ...byPort];
  const { port } = named.address();
  const plain = Object.fromEntries(Object.entries(POSTS).map(([network, address], index) => { const { pathname, search } = new URL(address); return [network, `http://127.0.0.1:${byPort[index].address().port}${pathname}${search}`]; }));
  return Object.assign(site, {
    port, plain, flags: chromeFlags(port),
    stop: async () => { await Promise.all(servers.map((server) => { server.closeAllConnections(); return new Promise((resolve) => { server.close(resolve); }); })); await fs.rm(folder, { recursive: true, force: true }); },
  });
}
