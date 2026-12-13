// SPDX-License-Identifier: AGPL-3.0-only
// TCP proxy that adds a one-way delay in each direction, to measure flow control as on a real network.
import net from "node:net";
import { once } from "node:events";

function delayed(from, to, delay) {
  const queue = [];
  let timer = null;
  const flush = () => {
    timer = null;
    const now = performance.now();
    while (queue.length && queue[0].at <= now) {
      const { chunk } = queue.shift();
      if (to.destroyed) return;
      if (chunk) to.write(chunk); else to.end();
    }
    if (queue.length) timer = setTimeout(flush, queue[0].at - now);
  };
  const add = (chunk) => { queue.push({ at: performance.now() + delay, chunk }); timer ??= setTimeout(flush, delay); };
  from.on("data", add);
  from.on("end", () => add(null));
}

export async function latencyProxy(port, rttMs) {
  const server = net.createServer({ allowHalfOpen: true }, (client) => {
    const upstream = net.connect({ host: "127.0.0.1", port, allowHalfOpen: true });
    for (const [socket, other] of [[client, upstream], [upstream, client]]) {
      socket.setNoDelay(true);
      socket.on("error", () => {});
      socket.on("close", () => other.destroy());
    }
    delayed(client, upstream, rttMs / 2);
    delayed(upstream, client, rttMs / 2);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { port: server.address().port, close: () => server.close() };
}
