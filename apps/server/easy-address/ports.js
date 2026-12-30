// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// macOS: Noyau itself listens on ports 443 and 80. Only every address at once is allowed without administrator rights, so
// a Noyau limited to this computer turns the others away here.
import net from "node:net";

const isLoopback = (address = "") => /^(::ffff:)?127\.|^::1$/.test(address);

export class EasyPorts {
  /** @param {{ onConnection: (socket: net.Socket) => void, isOpenToNetwork: () => boolean, onError?: (error: Error) => void, address?: string }} options */
  constructor({ onConnection, isOpenToNetwork, onError = () => {}, address = "0.0.0.0" }) {
    Object.assign(this, { onConnection, isOpenToNetwork, onError, address });
    /** @type {Map<number, net.Server>} */
    this.servers = new Map();
  }

  /** Listens on exactly these ports; one that is refused is tried again at the next sync. */
  sync(ports) {
    for (const [port, server] of this.servers) if (!ports.includes(port)) { server.close(); this.servers.delete(port); }
    for (const port of ports) if (!this.servers.has(port)) this.#listen(port);
  }

  #listen(port) {
    const self = /** @type {any} */ (this);
    const server = net.createServer((socket) => {
      if (!self.isOpenToNetwork() && !isLoopback(socket.remoteAddress)) return void socket.destroy();
      self.onConnection(socket);
    });
    this.servers.set(port, server);
    server.on("error", (error) => { if (this.servers.get(port) === server) this.servers.delete(port); self.onError(error); });
    server.listen(port, self.address);
  }
}
