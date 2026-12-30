// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Where a request really comes from: "home" (this computer, the local network, a VPN) or the Internet. Anything unclear is
// the Internet: a wrong "home" would skip the approval of new devices, a wrong "Internet" only asks for one more step.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { EXPOSED_MODES } from "../../packages/shared/exposure-logic.js";
import { isPeerAddress } from "./peer/limits.js";

const FORWARDING = /^(?:forwarded$|via$|x-forwarded-|x-real-ip$|cf-|true-client-ip$|tailscale-funnel-)/;
const VISITOR_HEADERS = ["cf-connecting-ip", "true-client-ip", "x-real-ip"];

const plain = (value) => String(value || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/^::ffff:(?=\d+\.)/, "").replace(/%.*$/, "");
const isLoopback = (ip) => /^127\./.test(ip) || ip === "::1";

/** First four groups of an IPv6 address: devices of one home share them, also with public addresses. */
function network64(ip) {
  if (!net.isIPv6(ip)) return null;
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail === undefined ? [] : tail.split(":").filter(Boolean);
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map((group) => Number.parseInt(group || "0", 16).toString(16)).join(":");
}

/** Default gateway of this machine or container (Linux). Behind Docker or some routers, Internet visitors all carry its address. */
export function defaultGateway(read = () => fs.readFileSync("/proc/net/route", "utf8")) {
  try {
    const line = read().split("\n").slice(1).map((row) => row.trim().split(/\s+/)).find((row) => row[1] === "00000000" && row[2] !== "00000000");
    return line ? line[2].match(/../g).reverse().map((byte) => Number.parseInt(byte, 16)).join(".") : null;
  } catch { return null; }
}

/** Address to show for a visitor: the last hop outside home, also when no proxy was declared in the settings. */
export function visitorAddress(request, fallback) {
  const hops = String(request.headers?.["x-forwarded-for"] || "").split(",").map(plain).filter((ip) => net.isIP(ip));
  return isPeerAddress(plain(fallback)) ? hops.findLast((ip) => !isPeerAddress(ip)) || fallback : fallback;
}

/**
 * @param {{ isRelayed: (request: any) => boolean, exposure?: string, behindProxy?: boolean, trusts?: (address: string) => boolean,
 *   gateway?: string | null, interfaces?: () => ReturnType<typeof os.networkInterfaces> }} deps
 * @returns {(request: any) => boolean} true when the request comes from the Internet; takes Express and raw upgrade requests.
 */
export function createInternetCheck({ isRelayed, exposure = "local", behindProxy = false, trusts = () => false, gateway = defaultGateway(), interfaces = os.networkInterfaces }) {
  const isExposed = EXPOSED_MODES.has(exposure);
  const ownNetworks = () => new Set(Object.values(interfaces()).flat()
    .filter((item) => item && !item.internal && item.family === "IPv6" && !/^f[cde]/i.test(item.address)).map((item) => network64(plain(item.address))));
  const isHome = (value) => {
    const ip = plain(value);
    if (!net.isIP(ip)) return false;
    return isPeerAddress(ip) || (net.isIPv6(ip) && ownNetworks().has(network64(ip)));
  };

  return (request) => {
    if (request.noyauHome || isRelayed(request)) return true;
    const socketAddress = plain(request.socket?.remoteAddress);
    if (!isHome(socketAddress)) return true;
    if (isExposed && gateway && socketAddress === gateway) return true;
    const headers = request.headers || {};
    const isForwarded = Object.keys(headers).some((name) => FORWARDING.test(name));
    if (!isForwarded) {
      // A trusted proxy that names no visitor hides who it is. On loopback, a proxy with default settings speaks HTTP/1.0.
      if (behindProxy && !isLoopback(socketAddress) && trusts(socketAddress)) return true;
      return behindProxy && request.httpVersion === "1.0";
    }
    // Every hop must be at home: a visitor can add entries of their own but cannot remove the one of the last proxy.
    const hops = String(headers["x-forwarded-for"] || "").split(",").map((item) => item.trim()).filter(Boolean);
    const named = VISITOR_HEADERS.map((name) => headers[name]).filter(Boolean);
    if (headers["tailscale-funnel-request"] || !hops.length) return true;
    return ![...hops, ...named].every(isHome);
  };
}
