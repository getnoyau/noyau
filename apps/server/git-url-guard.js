// SPDX-License-Identifier: AGPL-3.0-only
// Outbound URL checks for self-hosted Git servers: https only, no private, loopback or link-local targets unless the admin allows them.
import dns from "node:dns/promises";
import net from "node:net";
import { pinnedHttpsRequest } from "./public-url-fetch.js";

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
]) blocked.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8], ["2001:db8::", 32], ["100::", 64], ["64:ff9b::", 96], ["2002::", 16],
]) blocked.addSubnet(address, prefix, "ipv6");

const LOOPBACK_NAMES = new Set(["localhost", "localhost.localdomain", "ip6-localhost"]);

// IPv4-mapped IPv6 (::ffff:10.0.0.1) is judged as the IPv4 address it carries.
export function isPrivateAddress(address) {
  const value = String(address || "").replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = net.isIP(value);
  if (family === 4) return blocked.check(value, "ipv4");
  if (family === 6) {
    const mapped = value.toLowerCase().match(/^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return blocked.check(mapped[1], "ipv4");
    const hexMapped = value.toLowerCase().match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const high = parseInt(hexMapped[1], 16), low = parseInt(hexMapped[2], 16);
      return blocked.check(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`, "ipv4");
    }
    return blocked.check(value, "ipv6");
  }
  return true;
}

/**
 * Base URL of a self-hosted GitLab: https origin plus an optional path prefix, no credentials, query or fragment.
 * http is accepted only for a loopback host, and only when private targets are allowed.
 */
export function normalizeServerUrl(value, { allowPrivate = false } = {}) {
  let url;
  try { url = new URL(String(value || "").trim()); } catch { throw fail("Invalid server URL."); }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const loopback = LOOPBACK_NAMES.has(host) || (net.isIP(host) === 4 && host.startsWith("127.")) || host === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && allowPrivate)) throw fail("https:// URL required.");
  if (url.username || url.password) throw fail("Put the token in the Token field, not in the URL.");
  if (url.search || url.hash) throw fail("URL must not contain query parameters or a fragment.");
  if (!host || host.length > 253) throw fail("Invalid server URL.");
  const prefix = url.pathname.replace(/\/+$/, "");
  if (prefix && !/^(\/[\w.~-]+){1,5}$/.test(prefix)) throw fail("Invalid server path.");
  return `${url.protocol}//${url.host}${prefix}`;
}

// Resolves the host and refuses it if any of its addresses is internal. A name that cannot be resolved is refused too.
export async function assertPublicHost(hostname, { allowPrivate = false, lookup = dns.lookup } = {}) {
  if (allowPrivate) return;
  const host = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (LOOPBACK_NAMES.has(host) || host.endsWith(".localhost")) throw fail("This server points to the internal network: an administrator must allow it.", 403);
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw fail("This server points to the internal network: an administrator must allow it.", 403);
    return { address: host, family: net.isIP(host) };
  }
  let addresses;
  try { addresses = await lookup(host, { all: true, verbatim: true }); } catch { throw fail("Server not found (DNS).", 502); }
  if (!addresses?.length || addresses.some((entry) => isPrivateAddress(entry.address))) throw fail("This server points to the internal network: an administrator must allow it.", 403);
  return { address: addresses[0].address, family: addresses[0].family || net.isIP(addresses[0].address) };
}

/**
 * Whether a page exists, for an address an agent chose: public HTTPS hosts only, every redirect checked like the first one.
 * Returns the HTTP status; an http address is asked over https. Throws when a hop is refused or does not answer.
 */
export async function publicPageStatus(value, { redirects = 5, signal, lookup, request = pinnedHttpsRequest } = {}) {
  let url = new URL(value);
  for (let hop = 0; ; hop += 1) {
    if (url.protocol === "http:") url = new URL(`https://${url.hostname}${url.pathname}${url.search}`);
    if (url.protocol !== "https:" || url.username || url.password) throw fail("Only public web addresses are accepted.", 400);
    const target = await assertPublicHost(url.hostname, lookup ? { lookup } : {});
    let response;
    try { response = await request(url, { address: target.address, family: target.family, method: "HEAD", signal }); }
    catch (error) { if (error.status) return error.status; throw error; }
    const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (!location) return response.status;
    if (hop >= redirects) throw fail("Too many redirects.", 502);
    url = new URL(location, url);
  }
}

/**
 * fetch for a host the user typed (GitLab, GitHub Enterprise, Jira): the socket connects to the address that was checked,
 * so a second DNS answer (rebinding) cannot send the request, and its token, into the local network.
 * An injected fetchFn (tests) or an admin-allowed private host keeps the plain fetch.
 */
/**
 * @param {string | URL} value
 * @param {RequestInit} [init]
 * @param {{ allowPrivate?: boolean, lookup?: Function, fetchFn?: typeof fetch | null, request?: Function, maxBytes?: number }} [options]
 */
export async function guardedFetch(value, init = {}, { allowPrivate = false, lookup, fetchFn = null, request = pinnedHttpsRequest, maxBytes = 32 * 1024 * 1024 } = {}) {
  const url = new URL(value);
  const target = await assertPublicHost(url.hostname, { allowPrivate, ...(lookup ? { lookup } : {}) });
  if (fetchFn || !target || url.protocol !== "https:") return (fetchFn || fetch)(url.href, init);
  return request(url, { address: target.address, family: target.family, method: init.method || "GET", headers: init.headers || {}, body: init.body, signal: init.signal, maxBytes, tooLarge: "Response too large." });
}
