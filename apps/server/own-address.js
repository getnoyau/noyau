// SPDX-License-Identifier: AGPL-3.0-only
// Is this address this Noyau itself? An agent never opens it in the person's browser: it would cover the page it works on.
import net from "node:net";
import os from "node:os";

const isLoopback = (host) => host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host) || host === "0.0.0.0";
const portOf = (url) => Number(url.port || (url.protocol === "https:" ? 443 : 80));
const interfaceAddresses = () => Object.values(os.networkInterfaces()).flat().map((item) => item.address);

export const NOYAU_ADDRESS = "This is Noyau's own address, and Noyau is never opened in a browser tab by an agent: the person already has it. To tell or show them something, write it in your conversation (a file: noyau-file put <file>); to have them do something, run ask \"<what to do>\".";

// ports: those this Noyau listens on. names(): the names that reach it without a port. isOwnName(host): every other name of this computer.
export function ownAddress({ ports, names = () => [], isOwnName = () => false, addresses = interfaceAddresses }) {
  return (address) => {
    let url;
    try { url = new URL(address); } catch { return false; }
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    const isNamed = names().some((name) => name === host);
    if (isNamed && !url.port) return true;
    if (!ports.includes(portOf(url))) return false;
    return isNamed || isLoopback(host) || (net.isIP(host) ? addresses().includes(host) : isOwnName(host));
  };
}
