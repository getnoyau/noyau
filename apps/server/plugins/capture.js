// SPDX-License-Identifier: AGPL-3.0-only
// web:capture: a page opened by Noyau in a throwaway headless Chromium, for sites that only render with their own scripts.
// Every request the page makes goes through `check` (plugin network hosts, public address after DNS) and is fetched by
// Noyau on the pinned address; the browser itself reaches nothing. The plugin sends no script, only the URL and patterns.
import zlib from "node:zlib";
import { withDeadline } from "../deadline.js";
import { killChromium, launchChromium } from "../heavy-chromium.js";
import { MAX_REDIRECTS, nextRedirectHop } from "./capabilities.js";

const CAPTURE_MAX_BYTES = 5 * 1024 * 1024;
const CAPTURE_TIMEOUT_MS = 45_000;
// Past the page's own limit: only a browser that no longer answers gets there.
const FROZEN_GRACE_MS = 5000;
const CLOSE_LIMIT_MS = 3000;
const TRAFFIC_MAX_BYTES = 30 * 1024 * 1024;
const SKIPPED_TYPES = new Set(["image", "media", "font", "websocket", "eventsource", "manifest", "texttrack"]);
const DROPPED_REQUEST_HEADERS = /^(cookie|host|connection|content-length|transfer-encoding|accept-encoding|proxy-.*)$/i;
const DROPPED_RESPONSE_HEADERS = /^(set-cookie|content-encoding|content-length|transfer-encoding|connection|alt-svc|strict-transport-security|report-to|nel)$/i;
const TEXT_TYPES = /^(text\/|application\/(json|ld\+json|xml|xhtml\+xml|javascript)|[^;]*\+json)/i;

// "*" stays inside one path segment, "**" crosses them; matched on origin + path, query ignored.
export function capturePatterns(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > 10) throw Object.assign(new Error("responses : 10 motifs au plus."), { statusCode: 400 });
  return list.map((item) => {
    const text = String(item || "");
    if (!/^https:\/\/[^/*]+\//.test(text) || text.length > 300) throw Object.assign(new Error(`Invalid pattern: "${text.slice(0, 80)}" (e.g. https://api.example.com/**/products).`), { statusCode: 400 });
    const source = text.split(/(\*\*|\*)/).map((part) => (part === "**" ? ".*" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))).join("");
    return new RegExp(`^${source}$`);
  });
}

function decode(buffer, encoding) {
  const kind = String(encoding || "").trim().toLowerCase();
  if (kind === "gzip" || kind === "x-gzip") return zlib.gunzipSync(buffer, { maxOutputLength: CAPTURE_MAX_BYTES * 2 });
  if (kind === "br") return zlib.brotliDecompressSync(buffer, { maxOutputLength: CAPTURE_MAX_BYTES * 2 });
  if (kind === "deflate") return zlib.inflateSync(buffer, { maxOutputLength: CAPTURE_MAX_BYTES * 2 });
  return buffer;
}

async function defaultLaunch() {
  try { await import("playwright"); } catch {
    throw Object.assign(new Error("Capture unavailable: Chromium (playwright) is not installed on this server."), { statusCode: 503, code: "capture-unavailable" });
  }
  // No user data dir: a fresh profile per launch. The dead proxy catches anything that would bypass interception.
  return launchChromium({ proxy: { server: "http://127.0.0.1:9", bypass: "<-loopback>" }, args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-background-networking", "--disable-sync", "--no-first-run", "--disable-features=DnsOverHttps"] });
}

/**
 * @param {object} options
 * @param {string} options.url page to open
 * @param {RegExp[]} options.patterns responses to keep
 * @param {boolean} [options.html] also return the final document
 * @param {(target: URL) => Promise<string>} options.check validates one request, returns the pinned address
 * @param {(target: URL, init: object) => Promise<Response>} options.fetchPinned
 */
export async function capturePage({ url, patterns = [], html = false, check, fetchPinned, launch = defaultLaunch, kill = killChromium, timeoutMs = CAPTURE_TIMEOUT_MS, graceMs = FROZEN_GRACE_MS, maxBytes = CAPTURE_MAX_BYTES }) {
  let start;
  try { start = new URL(String(url)); } catch { throw Object.assign(new Error("Invalid URL."), { statusCode: 400 }); }
  await check(start);
  const deadline = AbortSignal.timeout(timeoutMs);
  const responses = [];
  const state = { kept: 0, traffic: 0, blocked: 0, truncated: false, status: null };
  const browser = await launch();
  let page;
  const capture = async () => {
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false, ignoreHTTPSErrors: false, locale: "fr-FR" });
    await context.routeWebSocket?.(/.*/, (socket) => socket.close());
    await context.route("**/*", async (route) => {
      const request = route.request();
      let target;
      try { target = new URL(request.url()); } catch { state.blocked += 1; return route.abort("blockedbyclient"); }
      if (SKIPPED_TYPES.has(request.resourceType()) || deadline.aborted) return route.abort("blockedbyclient");
      try {
        let headers = Object.fromEntries(Object.entries(await request.allHeaders()).filter(([name]) => !DROPPED_REQUEST_HEADERS.test(name) && !name.startsWith(":")));
        headers["accept-encoding"] = "gzip, deflate, br";
        // Redirects are followed here, each hop checked: a redirect handed to Chromium would leave interception.
        let method = request.method(), payload = request.postDataBuffer() ?? undefined, response;
        for (let hop = 0; ; hop += 1) {
          const address = await check(target);
          response = await fetchPinned(target, { address, method, headers, body: payload, signal: deadline, maxBytes: CAPTURE_MAX_BYTES, tooLarge: "Response too large." });
          const step = nextRedirectHop(response, target, method, payload, headers);
          if (!step) break;
          if (hop >= MAX_REDIRECTS) throw new Error("Too many redirects.");
          ({ target, method, payload, headers } = step);
        }
        const body = decode(Buffer.from(await response.arrayBuffer()), response.headers.get("content-encoding"));
        state.traffic += body.length;
        if (state.traffic > TRAFFIC_MAX_BYTES) { state.truncated = true; return route.abort("blockedbyclient"); }
        if (request.isNavigationRequest() && request.frame() === page?.mainFrame() && state.status === null) state.status = response.status;
        const type = response.headers.get("content-type") || "";
        const where = `${target.origin}${target.pathname}`;
        if (response.status >= 200 && response.status < 300 && patterns.some((pattern) => pattern.test(where))) {
          if (!TEXT_TYPES.test(type) || state.kept + body.length > maxBytes) state.truncated = true;
          else { state.kept += body.length; responses.push({ url: target.href, status: response.status, contentType: type, body: body.toString("utf8") }); }
        }
        const sent = {};
        response.headers.forEach((value, name) => { if (!DROPPED_RESPONSE_HEADERS.test(name)) sent[name] = value; });
        return route.fulfill({ status: response.status, headers: sent, body });
      } catch {
        state.blocked += 1;
        return route.abort("blockedbyclient").catch(() => {});
      }
    });
    page = await context.newPage();
    page.on("popup", (popup) => popup.close().catch(() => {}));
    const begun = Date.now();
    const left = () => Math.max(1, timeoutMs - 500 - (Date.now() - begun));
    try {
      await page.goto(start.href, { waitUntil: "load", timeout: left() });
      await page.waitForLoadState("networkidle", { timeout: left() }).catch(() => {});
    } catch (error) {
      if (!responses.length && state.status === null) throw Object.assign(new Error(deadline.aborted || /timeout/i.test(String(error?.message)) ? "Page took too long to load (at most 45 s)." : "Page unreachable from the isolated browser."), { statusCode: 502 });
    }
    let document;
    if (html) {
      document = await page.content().catch(() => "");
      if (Buffer.byteLength(document) > maxBytes - state.kept) { document = ""; state.truncated = true; }
    }
    return { url: page.url(), status: state.status, responses, ...(html ? { html: document } : {}), blocked: state.blocked, truncated: state.truncated };
  };
  try {
    return await withDeadline(capture(), timeoutMs + graceMs, "The capture browser does not answer.");
  } finally {
    await withDeadline(browser.close(), CLOSE_LIMIT_MS).catch(() => kill(browser));
  }
}
