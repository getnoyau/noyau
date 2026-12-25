// SPDX-License-Identifier: AGPL-3.0-only
// The system picks the port. One that holds `text` is given back: a test that looks for this text everywhere would find
// it in its own server's address.
export async function listenWithout(server, text) {
  for (;;) {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); }); });
    const { port } = server.address();
    if (!String(port).includes(text)) return port;
    await new Promise((resolve) => server.close(resolve));
  }
}
