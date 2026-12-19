// SPDX-License-Identifier: AGPL-3.0-only
// TCP proxy whose link can be cut silently, like a dropped VPN or a lost NAT entry: no FIN, no RST, the peers just hear nothing.
import net from "node:net";
import { once } from "node:events";

// isBlackhole: connections opened during the cut never complete, even once it is repaired (a proxy that lost them).
// Otherwise they go through on repair, as TCP sends their first packets again.
export async function flakyLink(port, { isBlackhole = false } = {}) {
  const links = new Set();
  let isCut = false;
  const join = (link) => {
    const { client } = link;
    link.isHeld = false;
    const upstream = net.connect({ host: "127.0.0.1", port });
    link.upstream = upstream;
    upstream.on("error", () => {});
    client.on("data", (chunk) => { if (!link.isDead) upstream.write(chunk); });
    upstream.on("data", (chunk) => { if (!link.isDead) client.write(chunk); });
    upstream.on("close", () => { if (!link.isDead) client.destroy(); });
    client.resume();
  };
  const server = net.createServer((client) => {
    const link = { client, upstream: null, isDead: false, isHeld: isCut };
    links.add(link);
    client.on("error", () => {});
    client.on("close", () => { links.delete(link); link.upstream?.destroy(); });
    if (isCut) client.pause(); else join(link);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: server.address().port,
    cut() { isCut = true; for (const link of links) link.isDead = true; },
    // Connections made before the cut stay dead, as after a network change.
    restore() {
      isCut = false;
      for (const link of links) if (link.isHeld && !link.client.destroyed && !isBlackhole) join(link);
    },
    close() { for (const link of links) { link.client.destroy(); link.upstream?.destroy(); } server.close(); },
  };
}
