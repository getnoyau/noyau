// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// macOS: Noyau itself listens on ports 443 and 80. Only every address at once is allowed without administrator rights, so
// a Noyau limited to this computer turns the others away here. IPv6 is for this computer alone: Noyau does not serve the
// network over it, and home routers do not hide those addresses from the Internet.
import net from "node:net";

/** A caller on this computer: by loopback, or by one of its own addresses, then the same at both ends. */
export const isFromHere = ({ remoteAddress = "", localAddress = "" }) => /^(::ffff:)?127\.|^::1$/.test(remoteAddress) || (remoteAddress !== "" && remoteAddress === localAddress);

const LOCAL_IPV6 = "::";

export class EasyPorts {
  /** @param {{ onConnection: (socket: net.Socket) => void, isOpenToNetwork: () => boolean, onError?: (error: Error) => void, address?: string }} options */
  constructor({ onConnection, isOpenToNetwork, onError = () => {}, address = "0.0.0.0" }) {
    Object.assign(this, { onConnection, isOpenToNetwork, onError, address });
    /** @type {Map<string, { port: number, server: net.Server }>} */
    this.servers = new Map();
  }

  /** Listens on exactly these ports; one that is refused is tried again at the next sync. */
  sync(ports) {
    for (const [key, { port, server }] of this.servers) if (!ports.includes(port)) { server.close(); this.servers.delete(key); }
    for (const port of ports) for (const host of [/** @type {any} */ (this).address, LOCAL_IPV6]) if (!this.servers.has(`${host} ${port}`)) this.#listen(host, port);
  }

  #listen(host, port) {
    const self = /** @type {any} */ (this);
    const isIpv6 = host === LOCAL_IPV6, key = `${host} ${port}`;
    const server = net.createServer((socket) => {
      if ((isIpv6 || !self.isOpenToNetwork()) && !isFromHere(socket)) return void socket.destroy();
      self.onConnection(socket);
    });
    this.servers.set(key, { port, server });
    // Without IPv6, browsers go on with the IPv4 address: nothing to report.
    server.on("error", (error) => { if (this.servers.get(key)?.server === server) this.servers.delete(key); if (!isIpv6) self.onError(error); });
    server.listen({ port, host, ipv6Only: isIpv6 });
  }
}
