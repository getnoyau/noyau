// SPDX-License-Identifier: AGPL-3.0-only
// Demo mission browser: the checkout agent tests the Atlas payment page in its own browser.
// Same routes and shapes as apps/server/routes (mission browser); the page frame is drawn on a canvas, no image ships with the app.
import { LOCALE } from "../i18n.js";
import { COMMENT_NETWORKS } from "../../../../packages/shared/comment-networks.js";
import { localized } from "./demo-english.js";

const PROJECT_NETWORKS = ["reddit", "facebook", "linkedin", "tiktok", "youtube", "x", "instagram", "threads"];
const AGENT = "demo-atlas-checkout";
const WIDTH = 1280, HEIGHT = 800;
const euros = (amount) => new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR" }).format(amount);
const URL_SHOWN = "http://localhost:5173/checkout";

// The Atlas checkout page the agent is testing, as a JPEG data string (base64), or null outside a browser.
let cachedFrame, pageCanvas;
export function checkoutFrame(texts) {
  if (cachedFrame !== undefined) return cachedFrame;
  if (typeof document === "undefined") return (cachedFrame = null);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH; canvas.height = HEIGHT;
  const g = canvas.getContext("2d");
  if (!g) return (cachedFrame = null);
  const font = (size, weight = 400) => `${weight} ${size}px Inter, system-ui, sans-serif`;
  const box = (x, y, w, h, r, fill, stroke) => { g.beginPath(); g.roundRect(x, y, w, h, r); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); } };
  const text = (value, x, y, size, weight, color, align = "left") => { g.font = font(size, weight); g.fillStyle = color; g.textAlign = align; g.fillText(value, x, y); };
  g.fillStyle = "#f6f5f2"; g.fillRect(0, 0, WIDTH, HEIGHT);
  // Header
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, WIDTH, 72);
  g.fillStyle = "#e7e4de"; g.fillRect(0, 72, WIDTH, 1);
  box(48, 20, 32, 32, 9, "#5b4bdb");
  text("A", 64, 43, 19, 700, "#ffffff", "center");
  text("Atlas", 92, 43, 20, 700, "#1d1b26");
  text(texts.secure, WIDTH - 48, 43, 15, 500, "#5f5b6b", "right");
  // Order summary
  text(texts.title, 96, 140, 34, 700, "#1d1b26");
  text(texts.step, 96, 172, 16, 400, "#6b6777");
  box(96, 204, 560, 300, 18, "#ffffff", "#e7e4de");
  const rows = [[texts.item1, euros(89)], [texts.item2, euros(24)], [texts.shipping, euros(0)]];
  rows.forEach(([label, price], index) => {
    const y = 252 + index * 56;
    box(124, y - 28, 40, 40, 10, ["#ece9ff", "#e6f4ea", "#f2f0ec"][index]);
    text(label, 182, y - 2, 17, 500, "#1d1b26");
    text(price, 628, y - 2, 17, 600, "#1d1b26", "right");
  });
  g.fillStyle = "#e7e4de"; g.fillRect(124, 430, 504, 1);
  text(texts.total, 124, 470, 19, 700, "#1d1b26");
  text(euros(113), 628, 470, 22, 700, "#1d1b26", "right");
  // Payment
  box(704, 120, 480, 560, 18, "#ffffff", "#e7e4de");
  text(texts.pay, 736, 170, 21, 700, "#1d1b26");
  box(736, 196, 416, 56, 12, "#000000");
  text("Apple Pay", 944, 232, 20, 600, "#ffffff", "center");
  box(736, 266, 416, 56, 12, "#ffffff", "#c9c5bd");
  text("Google Pay", 944, 302, 20, 600, "#3c4043", "center");
  text(texts.or, 944, 356, 14, 500, "#8a8695", "center");
  [[texts.card, "4242 4242 4242 4242"], [texts.expiry, "12 / 28"]].forEach(([label, value], index) => {
    const y = 380 + index * 92;
    text(label, 736, y + 6, 14, 600, "#5f5b6b");
    box(736, y + 18, 416, 50, 10, "#fbfaf8", index ? "#c9c5bd" : "#5b4bdb");
    text(value, 756, y + 50, 17, 500, "#1d1b26");
  });
  box(736, 584, 416, 60, 14, "#5b4bdb");
  text(texts.cta, 944, 622, 19, 700, "#ffffff", "center");
  // The agent's pointer on the Apple Pay button.
  g.fillStyle = "#1d1b26"; g.beginPath(); g.moveTo(1010, 228); g.lineTo(1010, 254); g.lineTo(1017, 247); g.lineTo(1023, 260); g.lineTo(1027, 258); g.lineTo(1021, 245); g.lineTo(1031, 245); g.closePath(); g.fill();
  pageCanvas = canvas;
  const url = canvas.toDataURL("image/jpeg", 0.82);
  return (cachedFrame = url.slice(url.indexOf(",") + 1));
}

const WALLET_BOX = { x: 736, y: 196, width: 416, height: 126 };
// The wallet buttons cut out of the page frame, as a data URL (null outside a browser).
let cachedCrop;
function walletCrop() {
  if (cachedCrop !== undefined) return cachedCrop;
  if (!checkoutFrame(localized(TEXTS)) || !pageCanvas) return (cachedCrop = null);
  const canvas = document.createElement("canvas");
  canvas.width = WALLET_BOX.width; canvas.height = WALLET_BOX.height;
  canvas.getContext("2d").drawImage(pageCanvas, -WALLET_BOX.x, -WALLET_BOX.y);
  return (cachedCrop = canvas.toDataURL("image/jpeg", 0.85));
}

const TEXTS = {
  secure: "Paiement sécurisé", title: "Paiement", step: "Étape 3 sur 3 · Livraison le jeudi 10 décembre", item1: "Bottines en cuir, taille 39", item2: "Crème imperméabilisante",
  shipping: "Livraison standard", total: "Total", pay: "Payer en un geste", or: "ou par carte", card: "Numéro de carte", expiry: "Expiration", cta: "Payer 113,00 €",
};

export function createBrowserDemo({ now = () => Date.now() } = {}) {
  const open = new Set([AGENT]);
  const at = now();
  const steps = () => localized([
    { atMs: 1_200, actor: "agent", action: "navigate", text: URL_SHOWN },
    { atMs: 4_800, actor: "agent", action: "click", selector: "button.wallet-apple", text: "Apple Pay" },
    { atMs: 9_100, actor: "agent", action: "type", selector: "#card-number", text: "4242 4242 4242 4242" },
  ]);
  const recording = () => localized({ id: "rec-demo-checkout", title: "Paiement sur iPhone", startedAtMs: at - 12 * 60_000, endedAtMs: at - 12 * 60_000 + 42_000, stepCount: 3, frameCount: 1, hasVideo: false });
  const state = (id) => ({ url: URL_SHOWN, title: "Atlas", controller: "agent", viewport: "desktop", widthPx: WIDTH, heightPx: HEIGHT, recording: null, steps: id === AGENT ? steps() : [], annotationCount: 0 });
  // The project's own Chrome, drawn from what the person does in the demo: none is started.
  const chromes = new Map();
  const projectChrome = (method, projectId, isOpening, parsed) => {
    if (method === "POST" && !isOpening) chromes.set(projectId, { allPages: false, running: false });
    const chrome = chromes.get(projectId);
    if (chrome && isOpening) chrome.running = true;
    if (chrome && method === "PUT") chrome.allPages = parsed.allPages === true;
    return { available: true, missing: null, created: Boolean(chrome), running: false, allPages: false, ...chrome, networks: PROJECT_NETWORKS.map((id) => ({ id, label: COMMENT_NETWORKS[id].label, account: "", state: "unknown", seen: "", checkedAt: null })) };
  };
  const route = (method, url, parsed = {}) => {
    const { pathname } = new URL(url, "http://demo.local");
    const project = pathname.match(/^\/api\/projects\/([^/]+)\/browser(\/open)?$/);
    if (project) return projectChrome(method, project[1], Boolean(project[2]), parsed);
    const match = pathname.match(/^\/api\/sessions\/([^/]+)\/(browser|dev-servers)(\/.*)?$/);
    if (!match) return undefined;
    const id = decodeURIComponent(match[1]);
    const rest = match[3] || "";
    if (match[2] === "dev-servers") return { servers: id === AGENT ? [{ port: 5173, url: "http://localhost:5173", label: "vite" }] : [] };
    if (method === "GET" && !rest) return { open: open.has(id), state: open.has(id) ? state(id) : null, recordings: id === AGENT ? [recording()] : [] };
    if (method === "DELETE" && !rest) { open.delete(id); return { closed: true }; }
    if (rest === "/open") { open.add(id); return state(id); }
    if (rest === "/control") return { ...state(id), controller: parsed.controller === "user" ? "user" : "agent" };
    if (rest === "/action") return { step: { actor: "user", action: parsed.type }, state: state(id) };
    if (rest === "/viewport") return { ...state(id), viewport: parsed.viewport || "desktop" };
    // The founder points at the wallet buttons: the annotation carries the element and its crop, like the server's.
    if (rest === "/annotations") return method === "GET" ? { annotations: [] } : { id: `ann-demo-${now()}`, kind: parsed.kind || "point", url: URL_SHOWN, box: WALLET_BOX, element: { selector: "button.wallet-apple", tag: "button", text: "Apple Pay" }, note: "", imagePath: null, imageUrl: walletCrop() };
    if (rest === "/recordings") return method === "GET" ? { recordings: [recording()] } : { id: "rec-demo-live", startedAtMs: now(), stepCount: 0 };
    if (rest === "/recordings/stop") return recording();
    if (rest === `/recordings/${recording().id}`) return { ...recording(), frames: [{ name: "000000.jpg", offsetMs: 0 }], steps: steps() };
    return undefined;
  };
  // Event stream and recorded frames: raw responses, like the server's.
  route.response = (method, pathname) => {
    const match = pathname.match(/^\/api\/sessions\/([^/]+)\/browser\/(stream|recordings\/[^/]+\/frames\/\d+)$/);
    if (!match || method !== "GET") return null;
    const id = decodeURIComponent(match[1]);
    const frame = checkoutFrame(localized(TEXTS));
    if (match[2] !== "stream") return frame ? new Response(Uint8Array.from(atob(frame), (char) => char.charCodeAt(0)), { headers: { "Content-Type": "image/jpeg" } }) : new Response(null, { status: 404 });
    if (!open.has(id)) return new Response(JSON.stringify({ error: "Browser not open." }), { status: 404, headers: { "Content-Type": "application/json" } });
    const events = [["state", state(id)], ...(frame ? [["frame", { data: frame, widthPx: WIDTH, heightPx: HEIGHT }]] : []), ...state(id).steps.map((step) => ["step", step])];
    const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
    // Held open like the server's stream, so the panel does not reconnect in a loop.
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(body)); } });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  };
  return route;
}
